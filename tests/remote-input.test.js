const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const {
  createRemoteInputController, detectBackend, resolveCaptureTarget, sanitizeInputEvent
} = require('../electron/remote-input.js');

test('sanitizeInputEvent clamps move coordinates and rejects invalid payloads', () => {
  assert.deepEqual(sanitizeInputEvent({ kind: 'move', x: 0.5, y: 0.25 }), { kind: 'move', x: 0.5, y: 0.25 });
  assert.deepEqual(sanitizeInputEvent({ kind: 'move', x: -3, y: 9 }), { kind: 'move', x: 0, y: 1 });
  assert.equal(sanitizeInputEvent({ kind: 'move', x: NaN, y: 0.5 }), null);
  assert.equal(sanitizeInputEvent({ kind: 'exec', cmd: 'id' }), null);
  assert.equal(sanitizeInputEvent(null), null);
});

test('sanitizeInputEvent validates mouse buttons, wheel, keyboard and release', () => {
  assert.deepEqual(sanitizeInputEvent({ kind: 'down', button: 0 }), { kind: 'down', button: 0 });
  assert.deepEqual(sanitizeInputEvent({ kind: 'up', button: 2 }), { kind: 'up', button: 2 });
  assert.equal(sanitizeInputEvent({ kind: 'down', button: 9 }), null);
  assert.equal(sanitizeInputEvent({ kind: 'down', button: 1.5 }), null);

  assert.deepEqual(sanitizeInputEvent({ kind: 'wheel', dx: 0, dy: 120 }), { kind: 'wheel', dx: 0, dy: 120 });
  assert.deepEqual(sanitizeInputEvent({ kind: 'wheel', dx: -9999, dy: 5000 }), { kind: 'wheel', dx: -1000, dy: 1000 });
  assert.equal(sanitizeInputEvent({ kind: 'wheel', dx: 0, dy: 0 }), null);

  assert.deepEqual(
    sanitizeInputEvent({ kind: 'keydown', key: 'a', code: 'KeyA' }),
    { kind: 'keydown', key: 'a', code: 'KeyA' }
  );
  assert.equal(sanitizeInputEvent({ kind: 'keydown', key: '', code: '' }), null);
  assert.deepEqual(sanitizeInputEvent({ kind: 'release' }), { kind: 'release' });
});

test('detectBackend identifies current environment and windows correctly', () => {
  assert.deepEqual(detectBackend({}, 'win32'), { available: true, backend: 'windows-sendinput' });
  const local = detectBackend(process.env, process.platform);
  if (process.platform === 'linux' && (process.env.WAYLAND_DISPLAY || process.env.XDG_SESSION_TYPE === 'wayland')) {
    assert.equal(local.backend, 'wayland-portal');
    assert.equal(local.available, true);
  }
});

test('linux python remote input helpers compile cleanly and map keysyms accurately', () => {
  if (process.platform !== 'linux') return;
  const scripts = [
    path.join(__dirname, '../electron/wayland-remote-input.py'),
    path.join(__dirname, '../electron/x11-remote-input.py')
  ];
  for (const scriptPath of scripts) {
    const check = spawnSync('python3', ['-m', 'py_compile', scriptPath], { encoding: 'utf8' });
    assert.equal(check.status, 0, check.stderr);
  }

  const keyCheck = spawnSync('python3', [
    '-c',
    `import importlib.util, sys
spec = importlib.util.spec_from_file_location('wl', sys.argv[1])
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)
assert mod.dom_key_to_keysym('Enter', 'Enter') == 0xFF0D
assert mod.dom_key_to_keysym('a', 'KeyA') == ord('a')
assert mod.dom_key_to_keysym('ñ', 'Semicolon') == ord('ñ')
assert mod.dom_key_to_keysym('€', 'Digit5') == (0x01000000 | ord('€'))
assert mod.dom_key_to_keysym('Control', 'ControlLeft') == 0xFFE3
assert mod.dom_key_to_keysym('Shift', 'ShiftRight') == 0xFFE2
print('OK')`,
    scripts[0]
  ], { encoding: 'utf8' });
  assert.equal(keyCheck.status, 0, keyCheck.stderr);
  assert.equal(keyCheck.stdout.trim(), 'OK');
});

const PRIMARY = { id: 1, rect: { x: 0, y: 0, width: 1920, height: 1080 } };
const LEFT_4K = { id: 2, rect: { x: -3840, y: -200, width: 3840, height: 2160 } };

// Same conversion the helpers apply: virtual desktop origin + normalized position.
function toPixel(region, x, y, displays) {
  const left = Math.min(...displays.map(d => d.rect.x));
  const top = Math.min(...displays.map(d => d.rect.y));
  const right = Math.max(...displays.map(d => d.rect.x + d.rect.width));
  const bottom = Math.max(...displays.map(d => d.rect.y + d.rect.height));
  return {
    x: left + Math.round((region.x + x * region.width) * (right - left - 1)),
    y: top + Math.round((region.y + y * region.height) * (bottom - top - 1))
  };
}

test('shared screen corners map to the pixels of that monitor, including negative coordinates', () => {
  const displays = [PRIMARY, LEFT_4K];
  for (const { id, rect } of displays) {
    const target = resolveCaptureTarget({ source: { id: 'screen:0:0', display_id: String(id) }, displays, platform: 'win32' });
    assert.equal(target.blocked, '');
    assert.deepEqual(toPixel(target.region, 0, 0, displays), { x: rect.x, y: rect.y });
    assert.deepEqual(toPixel(target.region, 1, 1, displays), { x: rect.x + rect.width - 1, y: rect.y + rect.height - 1 });
  }
});

test('capture target is blocked for windows and for monitors that cannot be identified', () => {
  const displays = [PRIMARY, LEFT_4K];
  const resolve = (source, options) => resolveCaptureTarget({ source, displays, platform: 'win32', ...options });
  assert.equal(resolve({ id: 'window:12:0', display_id: '' }).blocked, 'windowShared');
  assert.equal(resolve({ id: 'screen:0:0', display_id: '' }).blocked, 'displayUnknown');
  assert.equal(resolve({ id: 'screen:0:0', display_id: '99' }).blocked, 'displayUnknown');
  assert.equal(resolve(null).blocked, 'displayUnknown');

  const full = { x: 0, y: 0, width: 1, height: 1 };
  assert.deepEqual(resolve({ id: 'screen:0:0', display_id: '' }, { displays: [PRIMARY] }).region, full);
  // X11 without per-monitor capture exposes the whole desktop as a single source.
  assert.deepEqual(resolve({ id: 'screen:0:0', display_id: '' }, { platform: 'linux', screenSourceCount: 1 }).region, full);
});

function createFakeHelper() {
  const proc = new EventEmitter();
  const stream = () => Object.assign(new EventEmitter(), { setEncoding() {} });
  proc.written = [];
  proc.stdout = stream();
  proc.stderr = stream();
  proc.stdin = { destroyed: false, write: line => proc.written.push(JSON.parse(line)), end() {} };
  proc.kill = () => { proc.killed = true; };
  return proc;
}

function createController(backend) {
  const helpers = [];
  const states = [];
  const controller = createRemoteInputController({
    capability: { available: true, backend },
    onStateChange: state => states.push(state),
    spawnProcess: () => {
      const proc = createFakeHelper();
      helpers.push(proc);
      setImmediate(() => proc.stdout.emit('data', '{"type":"ready"}\n'));
      return proc;
    }
  });
  return { controller, helpers, states };
}

for (const backend of ['windows-sendinput', 'x11-xtest']) {
  test(`${backend}: pointer moves are limited to the shared monitor`, async () => {
    const { controller, helpers } = createController(backend);
    controller.setCaptureTarget({ blocked: '', region: { x: 0.5, y: 0, width: 0.5, height: 0.5 } });
    assert.equal((await controller.enable()).ok, true);
    controller.inject({ kind: 'move', x: 0.5, y: 1 });
    controller.inject({ kind: 'down', button: 0 });
    assert.deepEqual(helpers[0].written, [{ kind: 'move', x: 0.75, y: 0.5 }, { kind: 'down', button: 0 }]);
  });

  test(`${backend}: control cannot start without a known screen and stops when a window is shared`, async () => {
    const { controller, helpers, states } = createController(backend);
    assert.deepEqual(await controller.enable(), { ok: false, error: 'displayUnknown', backend });
    assert.equal(helpers.length, 0);

    controller.setCaptureTarget({ blocked: '', region: { x: 0, y: 0, width: 1, height: 1 } });
    await controller.enable();
    controller.setCaptureTarget({ blocked: 'windowShared', region: null });
    assert.equal(states.at(-1).blocked, 'windowShared');
    assert.equal(states.at(-1).enabled, false);
    assert.equal(controller.inject({ kind: 'down', button: 0 }), false);
    assert.equal((await controller.enable()).error, 'windowShared');
  });
}

test('wayland portal keeps choosing its own monitor', async () => {
  const { controller, helpers } = createController('wayland-portal');
  assert.equal(controller.usesCaptureTarget(), false);
  controller.setCaptureTarget({ blocked: 'windowShared', region: null });
  assert.equal((await controller.enable()).ok, true);
  controller.inject({ kind: 'move', x: 0.5, y: 0.5 });
  assert.deepEqual(helpers[0].written, [{ kind: 'move', x: 0.5, y: 0.5 }]);
});
