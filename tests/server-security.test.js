const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { io } = require('../client/node_modules/socket.io-client');
const { startServer } = require('../server/index.js');

function waitFor(socket, event, timeout = 5000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Timeout waiting for ${event}`)), timeout);
    socket.once(event, payload => {
      clearTimeout(timer);
      resolve(payload);
    });
  });
}

function connect(runtime, sockets) {
  const socket = io(runtime.origin, { reconnection: false, transports: ['websocket'] });
  sockets.push(socket);
  return socket;
}

async function startEphemeralHost(runtime, sockets, password = '') {
  const socket = connect(runtime, sockets);
  const assigned = await waitFor(socket, 'assign-room-id');
  const started = waitFor(socket, 'session-started');
  socket.emit('host-start', { requestId: '1', roomId: assigned.roomId, password, os: 'linux' });
  await started;
  return { socket, roomId: assigned.roomId };
}

function makeKeypair() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  return {
    spki: publicKey.export({ format: 'der', type: 'spki' }).toString('base64'),
    privateKey
  };
}

function sign(privateKey, nonce, roomId) {
  return crypto.sign('sha256', Buffer.from(`${nonce}:${roomId}`), {
    key: privateKey,
    dsaEncoding: 'ieee-p1363'
  }).toString('base64');
}

async function register(socket, roomId, keypair, os = 'linux') {
  const challengePromise = waitFor(socket, 'auth-challenge');
  socket.emit('request-auth-challenge');
  const challenge = await challengePromise;
  const registered = waitFor(socket, 'device-registered');
  const rejected = waitFor(socket, 'device-register-rejected').then(error => { throw new Error(error.reason); });
  socket.emit('register-device', {
    roomId,
    publicKeySpki: keypair.spki,
    signature: sign(keypair.privateKey, challenge.nonce, roomId),
    os
  });
  return Promise.race([registered, rejected]);
}

async function createFixture(t) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'prontofix-test-'));
  const runtime = await startServer({ host: '127.0.0.1', port: 0, dataDir });
  const sockets = [];
  t.after(async () => {
    sockets.forEach(socket => socket.close());
    await runtime.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
  });
  return { runtime, sockets, dataDir };
}

test('active ephemeral room cannot be permanently claimed by another key', async t => {
  const { runtime, sockets } = await createFixture(t);
  const victim = await startEphemeralHost(runtime, sockets);
  const attacker = connect(runtime, sockets);
  const challenge = await waitFor(attacker, 'auth-challenge');
  const keypair = makeKeypair();
  const rejection = waitFor(attacker, 'device-register-rejected');
  attacker.emit('register-device', {
    roomId: victim.roomId,
    publicKeySpki: keypair.spki,
    signature: sign(keypair.privateKey, challenge.nonce, victim.roomId),
    os: 'windows'
  });
  const result = await rejection;
  assert.equal(result.reason, 'id-unavailable');

  victim.socket.emit('leave-session');
  await new Promise(resolve => setTimeout(resolve, 50));
  const viewer = connect(runtime, sockets);
  const error = waitFor(viewer, 'join-error');
  viewer.emit('viewer-join', { requestId: '2', roomId: victim.roomId, password: '' });
  assert.equal((await error).code, 'invalid_credentials');
});

test('successful unrelated join does not reset target room brute-force protection', async t => {
  const { runtime, sockets } = await createFixture(t);
  const target = await startEphemeralHost(runtime, sockets, 'secret');
  const own = await startEphemeralHost(runtime, sockets);
  const guesser = connect(runtime, sockets);

  for (let index = 0; index < 4; index += 1) {
    const error = waitFor(guesser, 'join-error');
    guesser.emit('viewer-join', { requestId: String(index), roomId: target.roomId, password: `bad-${index}` });
    assert.equal((await error).code, 'invalid_credentials');
  }

  const joined = waitFor(guesser, 'join-success');
  guesser.emit('viewer-join', { requestId: 'own', roomId: own.roomId, password: '' });
  await joined;
  guesser.emit('leave-session');

  const fifth = waitFor(guesser, 'join-error');
  guesser.emit('viewer-join', { requestId: '5', roomId: target.roomId, password: 'bad-5' });
  assert.equal((await fifth).code, 'invalid_credentials');

  const sixth = waitFor(guesser, 'join-error');
  guesser.emit('viewer-join', { requestId: '6', roomId: target.roomId, password: 'bad-6' });
  assert.equal((await sixth).code, 'rate_limited');
});

test('concurrent passworded host-start calls are throttled without cancelling the first valid request', async t => {
  const { runtime, sockets } = await createFixture(t);
  const host = connect(runtime, sockets);
  const assigned = await waitFor(host, 'assign-room-id');
  let started = 0;
  let busy = 0;
  host.on('session-started', () => { started += 1; });
  host.on('join-error', payload => { if (payload.code === 'busy') busy += 1; });
  for (let index = 0; index < 6; index += 1) {
    host.emit('host-start', {
      requestId: String(index + 1),
      password: `session-${index}`,
      permanentPassword: `permanent-${index}`,
      os: 'windows'
    });
  }
  await new Promise(resolve => setTimeout(resolve, 1200));
  assert.equal(started, 1);
  assert.equal(busy, 5);
  assert.equal(assigned.roomId.length, 9);
});

test('permanent PIN remains required after leaving and rehosting with blank client fields', async t => {
  const { runtime, sockets } = await createFixture(t);
  const host = connect(runtime, sockets);
  const assigned = await waitFor(host, 'assign-room-id');
  const keypair = makeKeypair();
  await register(host, assigned.roomId, keypair);

  let started = waitFor(host, 'session-started');
  host.emit('host-start', { requestId: '1', password: '', permanentPassword: 'LongTermPin!', os: 'linux' });
  await started;
  host.emit('leave-session');
  await new Promise(resolve => setTimeout(resolve, 50));

  started = waitFor(host, 'session-started');
  host.emit('host-start', { requestId: '2', password: '', permanentPassword: '', os: 'linux' });
  await started;

  const viewer = connect(runtime, sockets);
  const joined = waitFor(viewer, 'join-success');
  viewer.emit('viewer-join', { requestId: '3', roomId: assigned.roomId, password: 'LongTermPin!' });
  const result = await joined;
  assert.equal(result.hostOs, 'linux');
});

test('occupied port rejects startup instead of trusting an existing service', async t => {
  const { runtime } = await createFixture(t);
  const otherDir = fs.mkdtempSync(path.join(os.tmpdir(), 'prontofix-test-port-'));
  try {
    await assert.rejects(
      startServer({ host: '127.0.0.1', port: runtime.port, dataDir: otherDir }),
      /EADDRINUSE/
    );
  } finally {
    fs.rmSync(otherDir, { recursive: true, force: true });
  }
});
