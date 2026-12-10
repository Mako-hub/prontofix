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

test('WAN server exposes health and TURN ICE config and allows desktop origins while blocking untrusted web origins', async t => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'prontofix-test-wan-'));
  const runtime = await startServer({
    host: '127.0.0.1',
    port: 0,
    dataDir,
    turnUrls: 'turn:relay.example.com:3478,turns:relay.example.com:443?transport=tcp',
    turnUsername: 'pfuser',
    turnCredential: 'pfpass'
  });
  const sockets = [];
  t.after(async () => {
    sockets.forEach(socket => socket.close());
    await runtime.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  const healthRes = await fetch(`${runtime.origin}/health`, {
    headers: { Origin: 'http://127.0.0.1:3000' }
  });
  assert.equal(healthRes.status, 200);
  assert.equal(healthRes.headers.get('access-control-allow-origin'), 'http://127.0.0.1:3000');
  const health = await healthRes.json();
  assert.equal(health.ok, true);
  assert.equal(health.hasTurn, true);

  const iceRes = await fetch(`${runtime.origin}/api/ice-config`, {
    headers: { Origin: 'http://127.0.0.1:3000' }
  });
  assert.equal(iceRes.status, 200);
  const ice = await iceRes.json();
  assert.ok(Array.isArray(ice.iceServers));
  assert.ok(ice.iceServers.some(s => Array.isArray(s.urls) && s.urls.includes('turn:relay.example.com:3478') && s.username === 'pfuser'));

  // Desktop client on loopback port 3000 connecting to server on another port must succeed
  const desktopSocket = io(runtime.origin, {
    reconnection: false,
    transports: ['websocket'],
    extraHeaders: { Origin: 'http://127.0.0.1:3000' }
  });
  sockets.push(desktopSocket);
  const assigned = await waitFor(desktopSocket, 'assign-room-id');
  assert.match(assigned.roomId, /^\d{9}$/);

  // Untrusted third-party web origin must still be rejected
  const evilSocket = io(runtime.origin, {
    reconnection: false,
    transports: ['websocket'],
    extraHeaders: { Origin: 'https://evil.example' }
  });
  sockets.push(evilSocket);
  await assert.rejects(
    new Promise((resolve, reject) => {
      evilSocket.once('connect', () => resolve());
      evilSocket.once('connect_error', err => reject(err));
    })
  );
});

test('Cloudflare TURN integration fetches and caches short-lived ICE servers', async t => {
  const http = require('http');
  let cfCalls = 0;
  const mockCf = http.createServer((req, res) => {
    cfCalls += 1;
    assert.equal(req.method, 'POST');
    assert.equal(req.url, '/v1/turn/keys/test-key-id/credentials/generate-ice-servers');
    assert.equal(req.headers.authorization, 'Bearer test-secret-token');
    res.writeHead(201, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      iceServers: [
        { urls: ['stun:stun.cloudflare.com:3478'] },
        {
          urls: ['turns:turn.cloudflare.com:443?transport=tcp'],
          username: 'cf-temp-user',
          credential: 'cf-temp-pass'
        }
      ]
    }));
  });
  await new Promise(resolve => mockCf.listen(0, '127.0.0.1', resolve));
  const cfPort = mockCf.address().port;

  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'prontofix-test-cf-'));
  const runtime = await startServer({
    host: '127.0.0.1',
    port: 0,
    dataDir,
    turnKeyId: 'test-key-id',
    turnKeyApiToken: 'test-secret-token',
    cfTurnEndpoint: `http://127.0.0.1:${cfPort}`
  });
  t.after(async () => {
    await runtime.close();
    await new Promise(resolve => mockCf.close(resolve));
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  const health = await (await fetch(`${runtime.origin}/health`)).json();
  assert.equal(health.hasTurn, true);
  assert.equal(health.turnProvider, 'cloudflare');

  const first = await (await fetch(`${runtime.origin}/api/ice-config`)).json();
  const second = await (await fetch(`${runtime.origin}/api/ice-config`)).json();
  assert.equal(cfCalls, 1);
  assert.ok(first.iceServers.some(s => s.username === 'cf-temp-user' && s.credential === 'cf-temp-pass'));
  assert.ok(second.iceServers.some(s => s.username === 'cf-temp-user'));

  const blocked = await fetch(`${runtime.origin}/api/ice-config`, {
    headers: { Origin: 'https://evil.example' }
  });
  assert.equal(blocked.status, 403);
});
