const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const path = require('node:path');
const { sanitizeInputEvent, detectBackend } = require('../electron/remote-input.js');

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
