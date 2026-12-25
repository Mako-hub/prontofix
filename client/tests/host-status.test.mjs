import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const CLIENT_DIR = fileURLToPath(new URL('..', import.meta.url));

async function loadHostStatus() {
  const result = await build({
    stdin: {
      contents: `
        import App, { getHostStatus } from './src/App.jsx';
        export { getHostStatus };`,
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
  return module.exports.getHostStatus;
}

const getHostStatus = await loadHostStatus();

const base = { pendingViewerId: null, rtcState: 'idle', hostViewerLeft: false, hostControlEnabled: false };

test('host status: request when there is a pending viewer', () => {
  assert.deepEqual(getHostStatus({ ...base, pendingViewerId: 'v1' }), { kind: 'request', control: false });
});

test('host status: choosing when capturing', () => {
  assert.deepEqual(getHostStatus({ ...base, rtcState: 'capturing' }), { kind: 'choosing', control: false });
});

test('host status: connected without control', () => {
  assert.deepEqual(getHostStatus({ ...base, rtcState: 'connected' }), { kind: 'connected', control: false });
});

test('host status: connected with control', () => {
  assert.deepEqual(getHostStatus({ ...base, rtcState: 'connected', hostControlEnabled: true }), { kind: 'connected', control: true });
});

test('host status: reconnecting when disconnected', () => {
  assert.deepEqual(getHostStatus({ ...base, rtcState: 'disconnected' }), { kind: 'reconnecting', control: false });
});

test('host status: connecting', () => {
  assert.deepEqual(getHostStatus({ ...base, rtcState: 'connecting' }), { kind: 'connecting', control: false });
});

test('host status: left when an accepted viewer left', () => {
  assert.deepEqual(getHostStatus({ ...base, hostViewerLeft: true }), { kind: 'left', control: false });
});

test('host status: waiting by default', () => {
  assert.deepEqual(getHostStatus(base), { kind: 'waiting', control: false });
});

test('host status: request takes priority over connected', () => {
  assert.deepEqual(getHostStatus({ ...base, pendingViewerId: 'v1', rtcState: 'connected' }), { kind: 'request', control: false });
});
