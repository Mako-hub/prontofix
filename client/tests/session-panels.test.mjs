import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const CLIENT_DIR = fileURLToPath(new URL('..', import.meta.url));

async function loadRenderer() {
  const result = await build({
    stdin: {
      contents: `
        import React from 'react';
        import { renderToStaticMarkup } from 'react-dom/server';
        import App from './src/App.jsx';
        export const renderApp = () => renderToStaticMarkup(React.createElement(App));`,
      resolveDir: CLIENT_DIR
    },
    bundle: true,
    write: false,
    platform: 'node',
    format: 'cjs',
    jsx: 'automatic',
    define: { 'import.meta.env.VITE_SIGNALING_URL': '""' },
    plugins: [{
      name: 'session-stub',
      setup(api) {
        api.onResolve({ filter: /^\.\/useRemoteSession$/ }, args => ({ path: args.path, namespace: 'stub' }));
        api.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({
          contents: `
            export const normalizeServerUrl = value => value || '';
            export default () => globalThis.__fakeSession;`
        }));
      }
    }]
  });
  const module = { exports: {} };
  new Function('module', 'exports', 'require', result.outputFiles[0].text)(module, module.exports, createRequire(import.meta.url));
  return module.exports.renderApp;
}

const renderApp = await loadRenderer();

function renderSession(overrides) {
  globalThis.__fakeSession = {
    mode: 'host', roomId: '123456789', rtcState: 'connected', dataChannelOpen: true,
    messages: [], transfers: [], activeServerOrigin: 'http://127.0.0.1:3000', ...overrides
  };
  return renderApp();
}

const hasToggle = (html, name) => html.includes(`data-session-toggle="${name}"`);

for (const mode of ['host', 'viewer']) {
  test(`${mode} can open chat and files during a session`, () => {
    const html = renderSession({ mode });
    assert.ok(hasToggle(html, 'chat'));
    assert.ok(hasToggle(html, 'files'));
  });
}

test('host sees how many messages and files were received', () => {
  const html = renderSession({
    messages: [{ id: 'a', sender: 'peer', text: 'hola' }, { id: 'b', sender: 'peer', text: 'sigo' }],
    transfers: [
      { id: 'c', name: 'in.txt', size: 1, received: 1, direction: 'received', status: 'complete' },
      { id: 'd', name: 'out.txt', size: 1, sent: 1, direction: 'sent', status: 'complete' }
    ]
  });
  assert.match(html, /data-session-badge="chat"[^>]*>2</);
  assert.match(html, /data-session-badge="files"[^>]*>1</);
});

test('host without a connected viewer does not see session tools', () => {
  const html = renderSession({ dataChannelOpen: false });
  assert.ok(!hasToggle(html, 'chat'));
  assert.ok(!hasToggle(html, 'files'));
});

test('host can still reach received files after the viewer leaves', () => {
  const html = renderSession({
    dataChannelOpen: false,
    transfers: [{ id: 'a', name: 'in.txt', size: 1, received: 1, direction: 'received', status: 'complete' }]
  });
  assert.ok(hasToggle(html, 'files'));
});

test('host is told to share the full screen when control is blocked', () => {
  const blocked = renderSession({ localControlSupported: true, localControlBlocked: 'windowShared' });
  assert.ok(blocked.includes('data-control-blocked="windowShared"'));
  assert.ok(!renderSession({ localControlSupported: true, localControlBlocked: '' }).includes('data-control-blocked'));
});
