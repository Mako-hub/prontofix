import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveObjectURL } from 'node:buffer';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const HOOK_PATH = fileURLToPath(new URL('../src/useRemoteSession.js', import.meta.url));

const STUBS = {
  react: 'export const { useState, useRef, useEffect, useCallback } = globalThis.__hookRuntime;',
  'socket.io-client': 'export const io = () => globalThis.__fakeSocket;',
  './identity': `
    export const getOrCreateIdentity = async () => null;
    export const regenerateIdentity = async () => null;
    export const signAuthChallenge = async () => null;
    export const generateRandomDeviceId = () => '123456789';
    export const hasCryptoSubtle = () => false;`
};

async function loadHook() {
  const result = await build({
    entryPoints: [HOOK_PATH],
    bundle: true,
    write: false,
    format: 'esm',
    plugins: [{
      name: 'stubs',
      setup(api) {
        api.onResolve({ filter: /.*/ }, args => (args.path in STUBS ? { path: args.path, namespace: 'stub' } : null));
        api.onLoad({ filter: /.*/, namespace: 'stub' }, args => ({ contents: STUBS[args.path], loader: 'js' }));
      }
    }]
  });
  const encoded = Buffer.from(result.outputFiles[0].text).toString('base64');
  return (await import(`data:text/javascript;base64,${encoded}`)).default;
}

// Minimal hook runtime: enough state, ref and effect semantics to run the real hook without a DOM.
function createHookRuntime() {
  const slots = [];
  let index = 0;
  let dirty = false;
  let effects = [];
  const slot = init => {
    const position = index;
    index += 1;
    if (!(position in slots)) slots[position] = init();
    return slots[position];
  };
  const api = {
    useState(initial) {
      const state = slot(() => {
        const created = { value: typeof initial === 'function' ? initial() : initial };
        created.set = next => {
          const value = typeof next === 'function' ? next(created.value) : next;
          if (Object.is(value, created.value)) return;
          created.value = value;
          dirty = true;
        };
        return created;
      });
      return [state.value, state.set];
    },
    useRef: initial => slot(() => ({ current: initial })),
    useCallback: callback => callback,
    useEffect(run, deps) {
      const entry = slot(() => ({ deps: null }));
      const changed = !deps || !entry.deps || deps.some((dep, i) => !Object.is(dep, entry.deps[i]));
      if (changed) effects.push({ entry, run, deps });
    }
  };
  function render(hook, props) {
    let result;
    do {
      dirty = false;
      index = 0;
      effects = [];
      result = hook(props);
      for (const { entry, run, deps } of effects) {
        entry.cleanup?.();
        entry.deps = deps;
        entry.cleanup = run();
      }
    } while (dirty);
    return result;
  }
  return { api, render };
}

const hook = await (async () => {
  globalThis.__hookRuntime = {
    useState: (...args) => globalThis.__activeRuntime.useState(...args),
    useRef: (...args) => globalThis.__activeRuntime.useRef(...args),
    useEffect: (...args) => globalThis.__activeRuntime.useEffect(...args),
    useCallback: (...args) => globalThis.__activeRuntime.useCallback(...args)
  };
  return loadHook();
})();

const flush = () => new Promise(resolve => setImmediate(resolve));

async function startHost(t) {
  const runtime = createHookRuntime();
  const handlers = new Map();
  const pendingEnables = [];
  const calls = { disable: 0 };
  const native = {};
  const originalFetch = globalThis.fetch;
  globalThis.__activeRuntime = runtime.api;
  globalThis.__fakeSocket = {
    connected: true,
    on: (event, handler) => handlers.set(event, handler),
    emit() {},
    removeAllListeners() {},
    disconnect() {}
  };
  globalThis.fetch = async () => ({ ok: false });
  globalThis.window = {
    location: { origin: 'http://127.0.0.1:3000' },
    prontofixDesktop: {
      remoteInput: {
        status: async () => ({ available: true, enabled: false, backend: 'test' }),
        enable: () => new Promise(resolve => pendingEnables.push(resolve)),
        disable: async () => { calls.disable += 1; },
        onStateChange: listener => { native.notify = listener; return () => {}; }
      }
    }
  };
  t.after(() => {
    globalThis.fetch = originalFetch;
    delete globalThis.window;
  });

  const props = { t: {}, setErrorMsg() {} };
  const render = async () => {
    await flush();
    return runtime.render(hook, props);
  };
  await render();
  handlers.get('session-started')({ roomId: '123456789' });
  const session = await render();
  assert.equal(session.mode, 'host');
  assert.equal(session.localControlSupported, true);
  return { render, handlers, pendingEnables, calls, native };
}

test('remote control stays off when the viewer leaves while activation is pending', async t => {
  const { render, handlers, pendingEnables, calls } = await startHost(t);
  const activation = (await render()).enableHostControl();
  assert.equal((await render()).hostControlPending, true);

  handlers.get('viewer-disconnected')({ viewerId: 'viewer-1' });
  assert.ok(calls.disable > 0, 'pending native activation must be cancelled');
  pendingEnables[0]({ ok: true, backend: 'test' });

  assert.equal(await activation, false);
  const session = await render();
  assert.equal(session.hostControlEnabled, false);
  assert.equal(session.hostControlPending, false);
});

test('a stale activation result does not affect a newer activation', async t => {
  const { render, handlers, pendingEnables } = await startHost(t);
  const stale = (await render()).enableHostControl();
  handlers.get('viewer-disconnected')({ viewerId: 'viewer-1' });
  const current = (await render()).enableHostControl();

  pendingEnables[0]({ ok: false, error: 'EXITED_null' });
  assert.equal(await stale, false);
  assert.equal((await render()).hostControlPending, true);

  pendingEnables[1]({ ok: true, backend: 'test' });
  assert.equal(await current, true);
  const session = await render();
  assert.equal(session.hostControlEnabled, true);
  assert.equal(session.hostControlPending, false);
});

test('remote control is enabled when the viewer is still connected', async t => {
  const { render, pendingEnables } = await startHost(t);
  const activation = (await render()).enableHostControl();
  pendingEnables[0]({ ok: true, backend: 'test' });

  assert.equal(await activation, true);
  assert.equal((await render()).hostControlEnabled, true);
});

class FakePeerConnection {
  createDataChannel() {
    this.sent = [];
    this.channel = { readyState: 'open', send: data => this.sent.push(data), close() {} };
    FakePeerConnection.last = this;
    return this.channel;
  }
  addTrack() {}
  async createOffer() { return { type: 'offer', sdp: 'test' }; }
  async setLocalDescription() {}
  close() {}
}

function stubScreenCapture(t) {
  const track = { stop() {} };
  globalThis.RTCPeerConnection = FakePeerConnection;
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: { getDisplayMedia: async () => ({ getTracks: () => [track], getVideoTracks: () => [track] }) }
  });
  t.after(() => {
    delete globalThis.RTCPeerConnection;
    delete navigator.mediaDevices;
  });
}

async function connectViewer({ render, handlers }, viewerId) {
  handlers.get('viewer-connected')({ viewerId });
  (await render()).acceptViewer();
  await render();
  const { channel } = FakePeerConnection.last;
  channel.onopen();
  await render();
  return {
    send: message => channel.onmessage({ data: JSON.stringify(message) }),
    sendBytes: bytes => channel.onmessage({ data: bytes.buffer })
  };
}

function sendFile(viewer, id) {
  viewer.send({ type: 'file-meta', id, name: `${id}.txt`, mime: 'text/plain', size: 3 });
  viewer.sendBytes(new Uint8Array([97, 98, 99]));
  viewer.send({ type: 'file-end', id });
}

test('received files stay downloadable after the viewer leaves and until the host ends the session', async t => {
  stubScreenCapture(t);
  const host = await startHost(t);
  const viewer = await connectViewer(host, 'viewer-1');
  sendFile(viewer, 'done');
  viewer.send({ type: 'file-meta', id: 'partial', name: 'partial.txt', size: 10 });

  // No render in between: the file may complete right before the viewer leaves.
  host.handlers.get('viewer-disconnected')({ viewerId: 'viewer-1' });
  const waiting = await host.render();
  assert.deepEqual(waiting.transfers.map(item => item.id), ['done']);
  const { url } = waiting.transfers[0];
  assert.equal(await resolveObjectURL(url).text(), 'abc');

  await connectViewer(host, 'viewer-2');
  assert.deepEqual((await host.render()).transfers.map(item => item.id), ['done']);

  (await host.render()).resetSession();
  assert.deepEqual((await host.render()).transfers, []);
  assert.equal(resolveObjectURL(url), undefined, 'ending the session must release the file');
});

test('chat is cleared when another viewer is accepted, not when the previous one leaves', async t => {
  stubScreenCapture(t);
  const host = await startHost(t);
  const viewer = await connectViewer(host, 'viewer-1');
  viewer.send({ type: 'chat', id: 'm1', text: 'hola' });

  host.handlers.get('viewer-disconnected')({ viewerId: 'viewer-1' });
  assert.equal((await host.render()).messages.length, 1);
  host.handlers.get('viewer-connected')({ viewerId: 'viewer-2' });
  assert.equal((await host.render()).messages.length, 1);

  const next = await connectViewer(host, 'viewer-2');
  assert.deepEqual((await host.render()).messages, []);
  next.send({ type: 'chat', id: 'm2', text: 'soy otro' });
  assert.deepEqual((await host.render()).messages.map(item => item.text), ['soy otro']);
});

test('sharing a window keeps the session view-only and tells the viewer', async t => {
  stubScreenCapture(t);
  const host = await startHost(t);
  host.native.notify({ available: true, enabled: false, backend: 'test', blocked: 'windowShared' });
  const viewer = await connectViewer(host, 'viewer-1');
  const session = await host.render();
  assert.equal(session.localControlBlocked, 'windowShared');

  const status = () => JSON.parse(FakePeerConnection.last.sent.at(-1));
  assert.equal(status().supported, false);
  viewer.send({ type: 'control-request' });
  assert.equal((await host.render()).controlRequestPending, false);
  assert.equal(await session.enableHostControl(), false);
  assert.equal(host.pendingEnables.length, 0);
});
