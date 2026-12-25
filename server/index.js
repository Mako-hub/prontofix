const express = require('express');
const http = require('http');
const https = require('https');
const fs = require('fs');
const os = require('os');
const crypto = require('crypto');
const util = require('util');
const { Server } = require('socket.io');
const path = require('path');

const scryptAsync = util.promisify(crypto.scrypt);
const ROOM_ID_REGEX = /^\d{9}$/;
const VALID_OS = new Set(['windows', 'linux', 'macos', 'android']);
const MAX_VIEWERS_PER_SESSION = 1;
const SESSION_TTL_MS = 2 * 60 * 60 * 1000;
const MAX_ACTIVE_SESSIONS = 500;
const MAX_IDENTITIES = 10000;
const MAX_CONNECTIONS_PER_IP = 10;
const MAX_STATUS_IDS_PER_QUERY = 50;

function normalizeOs(value) {
  if (typeof value !== 'string') return '';
  const clean = value.trim().toLowerCase();
  return VALID_OS.has(clean) ? clean : '';
}

function createRateLimiter({ windowMs, blockMs, maxAttempts, maxEntries = 10000 }) {
  const entries = new Map();

  function prune(now) {
    for (const [key, entry] of entries) {
      if (now - entry.windowStart > windowMs && now > entry.blockedUntil) entries.delete(key);
    }
    while (entries.size > maxEntries) entries.delete(entries.keys().next().value);
  }

  return {
    isBlocked(key) {
      const now = Date.now();
      const entry = entries.get(key);
      if (!entry) return false;
      if (entry.blockedUntil > now) return true;
      if (now - entry.windowStart > windowMs) {
        entries.delete(key);
        return false;
      }
      return false;
    },
    record(key) {
      const now = Date.now();
      prune(now);
      let entry = entries.get(key);
      if (!entry || now - entry.windowStart > windowMs) {
        entry = { count: 0, windowStart: now, blockedUntil: 0 };
        entries.set(key, entry);
      }
      entry.count += 1;
      if (entry.count >= maxAttempts) entry.blockedUntil = now + blockMs;
    },
    clear(key) {
      entries.delete(key);
    },
    prune
  };
}

function createKdfLimiter(maxConcurrent = 2, maxQueue = 24) {
  let active = 0;
  const queue = [];

  function drain() {
    while (active < maxConcurrent && queue.length > 0) {
      const { task, resolve, reject } = queue.shift();
      active += 1;
      Promise.resolve()
        .then(task)
        .then(resolve, reject)
        .finally(() => {
          active -= 1;
          drain();
        });
    }
  }

  return function runKdf(task) {
    return new Promise((resolve, reject) => {
      if (queue.length >= maxQueue) {
        reject(new Error('KDF_QUEUE_FULL'));
        return;
      }
      queue.push({
        task,
        resolve,
        reject
      });
      drain();
    });
  };
}

async function startServer(options = {}) {
  const requestedPort = options.port ?? (Number(process.env.PORT) || 3000);
  const host = options.host || process.env.HOST || '127.0.0.1';
  const dataDir = options.dataDir || process.env.PRONTOFIX_DATA_DIR || path.join(os.homedir(), '.prontofix');
  const identitiesFile = path.join(dataDir, 'identities.json');

  const app = express();
  app.disable('x-powered-by');

  let server;
  let isTls = false;
  const tlsCertPath = options.tlsCertPath || process.env.TLS_CERT_PATH;
  const tlsKeyPath = options.tlsKeyPath || process.env.TLS_KEY_PATH;
  if (tlsCertPath || tlsKeyPath) {
    if (!tlsCertPath || !tlsKeyPath) throw new Error('Both TLS_CERT_PATH and TLS_KEY_PATH are required');
    server = https.createServer({
      cert: await fs.promises.readFile(tlsCertPath),
      key: await fs.promises.readFile(tlsKeyPath),
      minVersion: 'TLSv1.2'
    }, app);
    isTls = true;
  } else {
    server = http.createServer(app);
  }

  server.headersTimeout = 10000;
  server.requestTimeout = 30000;
  server.keepAliveTimeout = 5000;

  const trustProxy = options.trustProxy ?? (process.env.TRUST_PROXY === 'true' || process.env.TRUST_PROXY === '1');
  const allowDesktopClients = options.allowDesktopClients ?? (process.env.ALLOW_DESKTOP_CLIENTS !== 'false');
  if (trustProxy) app.set('trust proxy', 1);

  function buildIceServers() {
    const defaults = [
      { urls: 'stun:stun.l.google.com:19302' },
      { urls: 'stun:stun1.l.google.com:19302' },
      { urls: 'stun:stun.cloudflare.com:3478' }
    ];
    const rawJson = options.iceServersJson || process.env.ICE_SERVERS_JSON;
    if (rawJson) {
      try {
        const parsed = JSON.parse(rawJson);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      } catch {}
    }
    const turnUrls = String(options.turnUrls || process.env.TURN_URLS || process.env.TURN_URL || '')
      .split(',')
      .map(value => value.trim())
      .filter(Boolean);
    if (turnUrls.length > 0) {
      const turnEntry = { urls: turnUrls };
      const username = options.turnUsername || process.env.TURN_USERNAME || '';
      const credential = options.turnCredential || process.env.TURN_CREDENTIAL || '';
      if (username) turnEntry.username = username;
      if (credential) turnEntry.credential = credential;
      return [...defaults, turnEntry];
    }
    return defaults;
  }

  const staticIceServers = buildIceServers();
  const cfTurnKeyId = String(options.turnKeyId || process.env.TURN_KEY_ID || process.env.CF_TURN_KEY_ID || '').trim();
  const cfTurnApiToken = String(options.turnKeyApiToken || process.env.TURN_KEY_API_TOKEN || process.env.CF_TURN_API_TOKEN || '').trim();
  const cfTurnTtl = Math.max(300, Math.min(86400, Number(options.turnKeyTtl || process.env.TURN_KEY_TTL) || 14400));
  const cfTurnEndpoint = options.cfTurnEndpoint || 'https://rtc.live.cloudflare.com';
  const hasCloudflareTurn = Boolean(cfTurnKeyId && cfTurnApiToken);
  const iceConfigLimiter = createRateLimiter({ windowMs: 600000, blockMs: 600000, maxAttempts: 40 });
  let cachedCloudflareIce = null;
  let cachedCloudflareUntil = 0;

  async function resolveIceServers() {
    if (!hasCloudflareTurn) return staticIceServers;
    const now = Date.now();
    if (cachedCloudflareIce && now < cachedCloudflareUntil) return cachedCloudflareIce;
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 6000);
      const res = await fetch(
        `${cfTurnEndpoint}/v1/turn/keys/${encodeURIComponent(cfTurnKeyId)}/credentials/generate-ice-servers`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${cfTurnApiToken}`,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({ ttl: cfTurnTtl }),
          signal: controller.signal
        }
      );
      clearTimeout(timer);
      if (!res.ok) throw new Error(`CF_TURN_HTTP_${res.status}`);
      const data = await res.json();
      const cfServers = Array.isArray(data?.iceServers)
        ? data.iceServers
        : (data?.iceServers ? [data.iceServers] : []);
      if (cfServers.length > 0) {
        const merged = [...cfServers, ...staticIceServers.filter(entry => {
          const list = Array.isArray(entry.urls) ? entry.urls : [entry.urls];
          return list.some(url => typeof url === 'string' && /^stun:/i.test(url));
        })];
        cachedCloudflareIce = merged;
        cachedCloudflareUntil = now + Math.min(15 * 60 * 1000, Math.floor((cfTurnTtl * 1000) / 4));
        return merged;
      }
    } catch (error) {
      console.error('Cloudflare TURN credential generation failed:', error.message);
    }
    return staticIceServers;
  }

  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Permissions-Policy', 'geolocation=(), microphone=(), camera=(), usb=()');
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self' https: http://localhost:* http://127.0.0.1:* ws: wss:; media-src 'self' blob: mediastream:; object-src 'none'; base-uri 'self'; frame-ancestors 'none'");
    if (isTls) res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    next();
  });

  const explicitAllowedOrigins = new Set((options.allowedOrigins || process.env.ALLOWED_ORIGINS || '')
    .split(',').map(value => value.trim()).filter(Boolean));

  function isLoopbackHost(hostname) {
    return ['localhost', '127.0.0.1', '::1', '[::1]'].includes(hostname);
  }

  function isPrivateLanHost(hostname) {
    if (isLoopbackHost(hostname)) return true;
    const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(hostname);
    if (!match || match.slice(1).some(part => Number(part) > 255)) return false;
    const a = Number(match[1]);
    const b = Number(match[2]);
    return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
  }

  function currentPort() {
    const address = server.address();
    return address && typeof address === 'object' ? address.port : requestedPort;
  }

  function isAllowedOrigin(origin, req) {
    if (!origin || explicitAllowedOrigins.has(origin)) return true;
    try {
      const parsed = new URL(origin);
      if (!['http:', 'https:'].includes(parsed.protocol)) return false;
      if (req?.headers) {
        const forwardedHost = trustProxy ? String(req.headers['x-forwarded-host'] || '').split(',')[0].trim() : '';
        const requestHost = forwardedHost || String(req.headers.host || '').trim();
        if (requestHost && parsed.host.toLowerCase() === requestHost.toLowerCase()) return true;
      }
      if (allowDesktopClients && parsed.protocol === 'http:' && isLoopbackHost(parsed.hostname)) return true;
      const effectivePort = parsed.port ? Number(parsed.port) : parsed.protocol === 'https:' ? 443 : 80;
      return isPrivateLanHost(parsed.hostname) && [currentPort(), 5173].includes(effectivePort);
    } catch {
      return false;
    }
  }

  function getClientIp(handshake) {
    if (trustProxy && handshake?.headers?.['x-forwarded-for']) {
      const forwarded = String(handshake.headers['x-forwarded-for']).split(',')[0].trim();
      if (forwarded) return forwarded;
    }
    return handshake?.address || 'unknown';
  }

  const io = new Server(server, {
    maxHttpBufferSize: 100000,
    cors: {
      origin(origin, callback) {
        callback(null, true);
      },
      methods: ['GET', 'POST']
    },
    allowRequest(req, callback) {
      const allowed = isAllowedOrigin(req.headers.origin, req);
      callback(allowed ? null : 'Origin not allowed', allowed);
    }
  });

  function applyApiCors(req, res) {
    const origin = req.headers.origin;
    if (origin && isAllowedOrigin(origin, req)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
    }
    res.setHeader('Cache-Control', 'no-store');
  }

  const hasStaticTurn = staticIceServers.some(entry => {
    const list = Array.isArray(entry.urls) ? entry.urls : [entry.urls];
    return list.some(url => typeof url === 'string' && /^turns?:/i.test(url));
  });

  app.get('/health', (req, res) => {
    applyApiCors(req, res);
    res.json({
      ok: true,
      service: 'prontofix',
      activeSessions: activeSessions.size,
      hasTurn: hasCloudflareTurn || hasStaticTurn,
      turnProvider: hasCloudflareTurn ? 'cloudflare' : (hasStaticTurn ? 'custom' : 'none')
    });
  });

  app.get('/api/ice-config', async (req, res) => {
    applyApiCors(req, res);
    if (req.headers.origin && !isAllowedOrigin(req.headers.origin, req)) {
      res.status(403).json({ error: 'Origin not allowed' });
      return;
    }
    const ip = req.ip || req.socket?.remoteAddress || 'unknown';
    if (iceConfigLimiter.isBlocked(ip)) {
      res.status(429).json({ iceServers: staticIceServers });
      return;
    }
    iceConfigLimiter.record(ip);
    const resolved = await resolveIceServers();
    res.json({ iceServers: resolved });
  });

  app.use(express.static(path.join(__dirname, '../client/dist'), {
    setHeaders(res, filePath) {
      if (filePath.endsWith('index.html')) res.setHeader('Cache-Control', 'no-store');
      else if (/\.[a-f0-9]{8,}\./i.test(path.basename(filePath))) {
        res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      }
    }
  }));
  app.get('*', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.sendFile(path.join(__dirname, '../client/dist/index.html'));
  });

  const activeSessions = new Map();
  const registeredIdentities = new Map();
  const ephemeralAssignments = new Map();
  const connectionsByIp = new Map();
  const identityFailureLimiter = createRateLimiter({ windowMs: 60000, blockMs: 60000, maxAttempts: 5 });
  const joinLimiter = createRateLimiter({ windowMs: 60000, blockMs: 60000, maxAttempts: 5 });
  const registrationLimiter = createRateLimiter({ windowMs: 3600000, blockMs: 3600000, maxAttempts: 20 });
  const statusLimiter = createRateLimiter({ windowMs: 60000, blockMs: 60000, maxAttempts: 20 });
  const runKdf = createKdfLimiter(2, 24);
  let persistenceChain = Promise.resolve();
  let sessionGeneration = 0;

  function serializeIdentity(identity) {
    return {
      publicKeySpki: identity.publicKeySpki,
      os: identity.os || '',
      permSalt: identity.permSalt || null,
      permHash: identity.permHash ? identity.permHash.toString('hex') : null,
      createdAt: identity.createdAt,
      updatedAt: identity.updatedAt || identity.createdAt
    };
  }

  async function loadIdentities() {
    if (!fs.existsSync(identitiesFile)) return;
    const parsed = JSON.parse(await fs.promises.readFile(identitiesFile, 'utf8'));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Invalid identity registry');
    for (const [roomId, entry] of Object.entries(parsed)) {
      if (!ROOM_ID_REGEX.test(roomId) || !entry || typeof entry.publicKeySpki !== 'string') {
        throw new Error('Invalid identity registry entry');
      }
      registeredIdentities.set(roomId, {
        publicKeySpki: entry.publicKeySpki,
        os: normalizeOs(entry.os),
        permSalt: entry.permSalt || null,
        permHash: entry.permHash ? Buffer.from(entry.permHash, 'hex') : null,
        createdAt: Number.isFinite(entry.createdAt) ? entry.createdAt : Date.now(),
        updatedAt: Number.isFinite(entry.updatedAt) ? entry.updatedAt : Date.now()
      });
      if (registeredIdentities.size >= MAX_IDENTITIES) break;
    }
  }

  function persistIdentities() {
    const snapshot = Object.fromEntries([...registeredIdentities].map(([id, identity]) => [id, serializeIdentity(identity)]));
    persistenceChain = persistenceChain.catch(() => {}).then(async () => {
      await fs.promises.mkdir(dataDir, { recursive: true, mode: 0o700 });
      const tempFile = `${identitiesFile}.${process.pid}.tmp`;
      await fs.promises.writeFile(tempFile, JSON.stringify(snapshot, null, 2), { mode: 0o600 });
      await fs.promises.rename(tempFile, identitiesFile);
    });
    return persistenceChain;
  }

  function generateUniqueRoomId() {
    for (let i = 0; i < 100; i += 1) {
      const id = crypto.randomInt(100000000, 1000000000).toString();
      if (!activeSessions.has(id) && !registeredIdentities.has(id) && !ephemeralAssignments.has(id)) return id;
    }
    throw new Error('Unable to allocate room ID');
  }

  function verifyDeviceChallenge(roomId, publicKeySpki, signatureBase64, nonce) {
    if (!ROOM_ID_REGEX.test(roomId) || typeof publicKeySpki !== 'string' || publicKeySpki.length > 512 ||
      typeof signatureBase64 !== 'string' || signatureBase64.length > 256 || typeof nonce !== 'string' || nonce.length < 16) return false;
    try {
      const key = crypto.createPublicKey({ key: Buffer.from(publicKeySpki, 'base64'), format: 'der', type: 'spki' });
      if (key.asymmetricKeyType !== 'ec' || key.asymmetricKeyDetails?.namedCurve !== 'prime256v1') return false;
      return crypto.verify('sha256', Buffer.from(`${nonce}:${roomId}`), { key, dsaEncoding: 'ieee-p1363' }, Buffer.from(signatureBase64, 'base64'));
    } catch {
      return false;
    }
  }

  function hashPassword(password, salt) {
    return runKdf(() => scryptAsync(password, salt, 32));
  }

  async function verifyPassword(password, salt, expectedHash) {
    const candidate = await hashPassword(password, salt);
    return candidate.length === expectedHash.length && crypto.timingSafeEqual(candidate, expectedHash);
  }

  function canHost(socket, roomId) {
    if (socket.data.assignedRoomId !== roomId) return false;
    const identity = registeredIdentities.get(roomId);
    if (identity) {
      return socket.data.isPermanentIdentity && identity.publicKeySpki === socket.data.publicKeySpki;
    }
    return ephemeralAssignments.get(roomId) === socket.id;
  }

  function isValidSdp(sdp, type) {
    return sdp && sdp.type === type && typeof sdp.sdp === 'string' && sdp.sdp.length > 0 && sdp.sdp.length <= 65536;
  }

  function isValidIce(candidate) {
    return candidate && typeof candidate.candidate === 'string' && candidate.candidate.length <= 4096;
  }

  function isAuthorizedSignal(socket, targetId, type) {
    if (typeof targetId !== 'string') return false;
    const hosted = activeSessions.get(socket.data.hostedRoomId);
    if (hosted && hosted.hostId === socket.id && hosted.authorizedViewers.has(targetId)) {
      return type === 'offer' || type === 'ice-candidate';
    }
    const joined = activeSessions.get(socket.data.joinedRoomId);
    if (joined && joined.hostId === targetId && joined.authorizedViewers.has(socket.id)) {
      return type === 'answer' || type === 'ice-candidate';
    }
    return false;
  }

  function allowSignal(socket) {
    const now = Date.now();
    if (!socket.data.signalWindowStart || now - socket.data.signalWindowStart > 10000) {
      socket.data.signalWindowStart = now;
      socket.data.signalCount = 0;
    }
    socket.data.signalCount += 1;
    return socket.data.signalCount <= 60;
  }

  function detachViewer(roomId, viewerId, reason) {
    const viewer = io.sockets.sockets.get(viewerId);
    if (viewer) {
      viewer.leave(roomId);
      if (viewer.data.joinedRoomId === roomId) viewer.data.joinedRoomId = null;
      viewer.data.operationEpoch += 1;
      viewer.emit('session-ended', { code: reason, message: reason === 'host_rejected' ? 'Host rejected the connection.' : 'Session ended.' });
    }
  }

  function endHostedSession(socket, reason = 'host_ended') {
    const roomId = socket.data.hostedRoomId;
    if (!roomId) return;
    const session = activeSessions.get(roomId);
    if (session && session.hostId === socket.id) {
      for (const viewerId of session.authorizedViewers) detachViewer(roomId, viewerId, reason);
      activeSessions.delete(roomId);
    }
    socket.leave(roomId);
    socket.data.hostedRoomId = null;
  }

  function leaveJoinedSession(socket) {
    const roomId = socket.data.joinedRoomId;
    if (!roomId) return;
    const session = activeSessions.get(roomId);
    if (session) {
      session.authorizedViewers.delete(socket.id);
      io.to(session.hostId).emit('viewer-disconnected', { viewerId: socket.id });
    }
    socket.leave(roomId);
    socket.data.joinedRoomId = null;
  }

  function rotateEphemeralId(socket) {
    if (socket.data.isPermanentIdentity || !socket.connected) return;
    const previous = socket.data.assignedRoomId;
    if (ephemeralAssignments.get(previous) === socket.id) ephemeralAssignments.delete(previous);
    const next = generateUniqueRoomId();
    ephemeralAssignments.set(next, socket.id);
    socket.data.assignedRoomId = next;
    socket.emit('assign-room-id', { roomId: next });
  }

  function cleanupSocket(socket, rotate = false) {
    endHostedSession(socket);
    leaveJoinedSession(socket);
    if (rotate) rotateEphemeralId(socket);
  }

  function sendError(socket, code, message, requestId) {
    socket.emit('join-error', { code, message, requestId });
  }

  io.use((socket, next) => {
    const ip = getClientIp(socket.handshake);
    const count = connectionsByIp.get(ip) || 0;
    if (count >= MAX_CONNECTIONS_PER_IP) return next(new Error('Too many concurrent connections'));
    connectionsByIp.set(ip, count + 1);
    socket.data.clientIp = ip;
    next();
  });

  const cleanupTimer = setInterval(() => {
    const now = Date.now();
    for (const [roomId, session] of activeSessions) {
      if (now - session.createdAt <= SESSION_TTL_MS) continue;
      const hostSocket = io.sockets.sockets.get(session.hostId);
      if (hostSocket) {
        hostSocket.data.operationEpoch += 1;
        endHostedSession(hostSocket, 'session_expired');
        rotateEphemeralId(hostSocket);
        hostSocket.emit('session-ended', { code: 'session_expired', message: 'Session expired.' });
      } else {
        for (const viewerId of session.authorizedViewers) detachViewer(roomId, viewerId, 'session_expired');
        activeSessions.delete(roomId);
      }
    }
    identityFailureLimiter.prune(now);
    joinLimiter.prune(now);
    registrationLimiter.prune(now);
    statusLimiter.prune(now);
  }, 60000);
  cleanupTimer.unref();

  io.on('connection', socket => {
    const clientIp = socket.data.clientIp || getClientIp(socket.handshake);
    const assignedRoomId = generateUniqueRoomId();
    ephemeralAssignments.set(assignedRoomId, socket.id);
    socket.data.assignedRoomId = assignedRoomId;
    socket.data.isPermanentIdentity = false;
    socket.data.publicKeySpki = null;
    socket.data.authNonce = crypto.randomBytes(32).toString('base64');
    socket.data.hostedRoomId = null;
    socket.data.joinedRoomId = null;
    socket.data.operationEpoch = 0;
    socket.data.pendingKdf = false;
    socket.data.lastChallengeAt = 0;
    socket.data.lastStatusCheck = 0;

    socket.emit('assign-room-id', { roomId: assignedRoomId });
    socket.emit('auth-challenge', { nonce: socket.data.authNonce });

    socket.on('request-auth-challenge', () => {
      const now = Date.now();
      if (now - socket.data.lastChallengeAt < 1000) return;
      socket.data.lastChallengeAt = now;
      socket.data.authNonce = crypto.randomBytes(32).toString('base64');
      socket.emit('auth-challenge', { nonce: socket.data.authNonce });
    });

    socket.on('register-device', async payload => {
      try {
        if (!payload || typeof payload !== 'object') return;
        const roomId = typeof payload.roomId === 'string' ? payload.roomId.trim() : '';
        const publicKeySpki = typeof payload.publicKeySpki === 'string' ? payload.publicKeySpki : '';
        const signature = typeof payload.signature === 'string' ? payload.signature : '';
        const deviceOs = normalizeOs(payload.os);

        if (identityFailureLimiter.isBlocked(clientIp)) {
          socket.emit('device-register-rejected', { reason: 'rate-limited' });
          return;
        }
        if (!verifyDeviceChallenge(roomId, publicKeySpki, signature, socket.data.authNonce)) {
          identityFailureLimiter.record(clientIp);
          socket.emit('device-register-rejected', { reason: 'invalid-signature' });
          return;
        }

        const existing = registeredIdentities.get(roomId);
        if (existing && existing.publicKeySpki !== publicKeySpki) {
          socket.emit('device-register-rejected', { reason: 'id-taken' });
          return;
        }
        if (!existing && (activeSessions.has(roomId) || (ephemeralAssignments.has(roomId) && ephemeralAssignments.get(roomId) !== socket.id))) {
          socket.emit('device-register-rejected', { reason: 'id-unavailable' });
          return;
        }
        if (!existing) {
          if (registeredIdentities.size >= MAX_IDENTITIES || registrationLimiter.isBlocked(clientIp)) {
            socket.emit('device-register-rejected', { reason: 'registry-full' });
            return;
          }
          registrationLimiter.record(clientIp);
        }

        const now = Date.now();
        const identity = existing || { publicKeySpki, os: deviceOs, permSalt: null, permHash: null, createdAt: now };
        identity.os = deviceOs || identity.os || '';
        identity.updatedAt = now;
        registeredIdentities.set(roomId, identity);
        try {
          await persistIdentities();
        } catch (error) {
          if (!existing) registeredIdentities.delete(roomId);
          throw error;
        }

        if (!socket.connected) return;
        const previous = socket.data.assignedRoomId;
        if (ephemeralAssignments.get(previous) === socket.id) ephemeralAssignments.delete(previous);
        ephemeralAssignments.delete(roomId);
        socket.data.assignedRoomId = roomId;
        socket.data.publicKeySpki = publicKeySpki;
        socket.data.isPermanentIdentity = true;
        socket.data.deviceOs = identity.os;
        socket.data.authNonce = crypto.randomBytes(32).toString('base64');
        socket.emit('device-registered', { roomId, hasPermanentPin: Boolean(identity.permHash) });
      } catch (error) {
        console.error('register-device error:', error.message);
        if (socket.connected) socket.emit('device-register-rejected', { reason: 'persistence-error' });
      }
    });

    socket.on('check-online-status', payload => {
      if (!socket.data.isPermanentIdentity || !payload || !Array.isArray(payload.roomIds)) return;
      if (statusLimiter.isBlocked(clientIp)) return;
      statusLimiter.record(clientIp);
      const statuses = {};
      const ids = [...new Set(payload.roomIds)].slice(0, MAX_STATUS_IDS_PER_QUERY);
      for (const id of ids) {
        if (typeof id !== 'string' || !ROOM_ID_REGEX.test(id)) continue;
        const session = activeSessions.get(id);
        const identity = registeredIdentities.get(id);
        const related = socket.data.hostedRoomId === id || socket.data.joinedRoomId === id;
        statuses[id] = {
          online: Boolean(session),
          os: session?.hostOs || identity?.os || '',
          requiresPassword: related ? Boolean(session && (session.passwordHash || session.permHash)) : false
        };
      }
      socket.emit('online-status', { requestId: payload.requestId, statuses });
    });

    socket.on('host-start', async payload => {
      const requestId = typeof payload?.requestId === 'string' ? payload.requestId.slice(0, 64) : null;
      if (socket.data.pendingKdf) {
        sendError(socket, 'busy', 'Another security operation is pending.', requestId);
        return;
      }
      const epoch = ++socket.data.operationEpoch;
      try {
        if (!payload || typeof payload !== 'object') return;
        const roomId = socket.data.assignedRoomId;
        if (!canHost(socket, roomId)) {
          sendError(socket, 'session_unavailable', 'Session ID unavailable.', requestId);
          return;
        }
        const password = typeof payload.password === 'string' ? payload.password : '';
        const permanentPassword = typeof payload.permanentPassword === 'string' ? payload.permanentPassword : '';
        if (password.length > 128 || permanentPassword.length > 128) {
          sendError(socket, 'invalid_configuration', 'Invalid session configuration.', requestId);
          return;
        }
        if (activeSessions.size >= MAX_ACTIVE_SESSIONS && !activeSessions.has(roomId)) {
          sendError(socket, 'server_full', 'Server session limit reached.', requestId);
          return;
        }

        socket.data.pendingKdf = true;
        const salt = password ? crypto.randomBytes(16).toString('hex') : null;
        const passwordHash = password ? await hashPassword(password, salt) : null;
        const identity = registeredIdentities.get(roomId);
        let permSalt = identity?.permSalt || null;
        let permHash = identity?.permHash || null;
        if (permanentPassword) {
          permSalt = crypto.randomBytes(16).toString('hex');
          permHash = await hashPassword(permanentPassword, permSalt);
        }

        if (!socket.connected || socket.data.operationEpoch !== epoch || !canHost(socket, roomId)) return;
        const existing = activeSessions.get(roomId);
        if (existing && existing.hostId !== socket.id) {
          sendError(socket, 'session_unavailable', 'Session ID unavailable.', requestId);
          return;
        }

        if (permanentPassword && identity) {
          identity.permSalt = permSalt;
          identity.permHash = permHash;
          identity.updatedAt = Date.now();
          await persistIdentities();
          if (!socket.connected || socket.data.operationEpoch !== epoch) return;
        }

        endHostedSession(socket, 'session_replaced');
        activeSessions.set(roomId, {
          generation: ++sessionGeneration,
          hostId: socket.id,
          hostOs: normalizeOs(payload.os) || socket.data.deviceOs || '',
          salt,
          passwordHash,
          permSalt,
          permHash,
          authorizedViewers: new Set(),
          createdAt: Date.now()
        });
        socket.data.hostedRoomId = roomId;
        socket.join(roomId);
        socket.emit('session-started', { roomId, requestId, hasPermanentPin: Boolean(permHash) });
      } catch (error) {
        if (socket.connected) sendError(socket, error.message === 'KDF_QUEUE_FULL' ? 'busy' : 'server_error', 'Unable to start session.', requestId);
      } finally {
        socket.data.pendingKdf = false;
      }
    });

    socket.on('viewer-join', async payload => {
      const requestId = typeof payload?.requestId === 'string' ? payload.requestId.slice(0, 64) : null;
      if (socket.data.pendingKdf) {
        sendError(socket, 'busy', 'Another security operation is pending.', requestId);
        return;
      }
      const epoch = ++socket.data.operationEpoch;
      try {
        if (!payload || typeof payload !== 'object') return;
        const roomId = typeof payload.roomId === 'string' ? payload.roomId.trim() : '';
        const password = typeof payload.password === 'string' ? payload.password : '';
        const ipRoomKey = `${clientIp}:${roomId}`;
        const roomKey = `room:${roomId}`;
        if (joinLimiter.isBlocked(ipRoomKey) || joinLimiter.isBlocked(roomKey)) {
          sendError(socket, 'rate_limited', 'Too many attempts. Please wait a minute.', requestId);
          return;
        }
        joinLimiter.record(ipRoomKey);
        joinLimiter.record(roomKey);

        const session = activeSessions.get(roomId);
        if (!ROOM_ID_REGEX.test(roomId) || password.length > 128 || !session || session.hostId === socket.id) {
          sendError(socket, 'invalid_credentials', 'Invalid session code or password.', requestId);
          return;
        }

        const operationStillValid = () => socket.connected && socket.data.operationEpoch === epoch && activeSessions.get(roomId) === session;
        socket.data.pendingKdf = true;
        let valid = !(session.passwordHash || session.permHash);
        if (password && session.passwordHash) {
          valid = await verifyPassword(password, session.salt, session.passwordHash);
          if (!operationStillValid()) return;
        }
        if (!valid && password && session.permHash) {
          valid = await verifyPassword(password, session.permSalt, session.permHash);
          if (!operationStillValid()) return;
        }
        if (!operationStillValid()) return;
        if (!valid) {
          sendError(socket, 'invalid_credentials', 'Invalid session code or password.', requestId);
          return;
        }
        if (session.authorizedViewers.size >= MAX_VIEWERS_PER_SESSION) {
          sendError(socket, 'invalid_credentials', 'Invalid session code or password.', requestId);
          return;
        }

        joinLimiter.clear(ipRoomKey);
        cleanupSocket(socket, false);
        session.authorizedViewers.add(socket.id);
        socket.data.joinedRoomId = roomId;
        socket.join(roomId);
        socket.emit('join-success', { requestId, roomId, hostId: session.hostId, hostOs: session.hostOs || '' });
        io.to(session.hostId).emit('viewer-connected', {
      viewerId: socket.id,
      viewerRoomId: socket.data.isPermanentIdentity ? socket.data.assignedRoomId : '',
      viewerOs: socket.data.deviceOs || ''
    });
      } catch (error) {
        if (socket.connected) sendError(socket, error.message === 'KDF_QUEUE_FULL' ? 'busy' : 'server_error', 'Unable to join session.', requestId);
      } finally {
        socket.data.pendingKdf = false;
      }
    });

    socket.on('viewer-reject', payload => {
      const session = activeSessions.get(socket.data.hostedRoomId);
      if (!session || session.hostId !== socket.id || typeof payload?.viewerId !== 'string') return;
      const viewerId = payload.viewerId;
      if (!session.authorizedViewers.has(viewerId)) return;
      session.authorizedViewers.delete(viewerId);
      detachViewer(socket.data.hostedRoomId, viewerId, 'host_rejected');
    });

    socket.on('offer', payload => {
      if (allowSignal(socket) && isValidSdp(payload?.sdp, 'offer') && isAuthorizedSignal(socket, payload.target, 'offer')) {
        io.to(payload.target).emit('offer', { sender: socket.id, sdp: payload.sdp });
      }
    });
    socket.on('answer', payload => {
      if (allowSignal(socket) && isValidSdp(payload?.sdp, 'answer') && isAuthorizedSignal(socket, payload.target, 'answer')) {
        io.to(payload.target).emit('answer', { sender: socket.id, sdp: payload.sdp });
      }
    });
    socket.on('ice-candidate', payload => {
      if (allowSignal(socket) && isValidIce(payload?.candidate) && isAuthorizedSignal(socket, payload.target, 'ice-candidate')) {
        io.to(payload.target).emit('ice-candidate', { sender: socket.id, candidate: payload.candidate });
      }
    });

    socket.on('clear-permanent-pin', async () => {
      try {
        const roomId = socket.data.assignedRoomId;
        if (!socket.data.isPermanentIdentity || !canHost(socket, roomId)) return;
        const identity = registeredIdentities.get(roomId);
        if (!identity) return;
        identity.permSalt = null;
        identity.permHash = null;
        identity.updatedAt = Date.now();
        await persistIdentities();
        const session = activeSessions.get(roomId);
        if (session && session.hostId === socket.id) {
          session.permSalt = null;
          session.permHash = null;
        }
        socket.emit('permanent-pin-cleared');
      } catch (error) {
        sendError(socket, 'server_error', 'Unable to clear permanent PIN.');
      }
    });

    socket.on('leave-session', () => {
      socket.data.operationEpoch += 1;
      cleanupSocket(socket, true);
    });

    socket.on('disconnect', () => {
      socket.data.operationEpoch += 1;
      cleanupSocket(socket, false);
      const previous = socket.data.assignedRoomId;
      if (ephemeralAssignments.get(previous) === socket.id) ephemeralAssignments.delete(previous);
      const remaining = (connectionsByIp.get(clientIp) || 1) - 1;
      if (remaining <= 0) connectionsByIp.delete(clientIp);
      else connectionsByIp.set(clientIp, remaining);
    });
  });

  await loadIdentities();

  await new Promise((resolve, reject) => {
    const onError = error => reject(error);
    server.once('error', onError);
    server.listen(requestedPort, host, () => {
      server.off('error', onError);
      resolve();
    });
  });

  const port = currentPort();
  const origin = `${isTls ? 'https' : 'http'}://${host.includes(':') ? `[${host}]` : host}:${port}`;

  return {
    app,
    io,
    server,
    host,
    port,
    origin,
    activeSessions,
    registeredIdentities,
    async close() {
      clearInterval(cleanupTimer);
      for (const socket of io.sockets.sockets.values()) socket.disconnect(true);
      await new Promise(resolve => io.close(resolve));
      if (server.listening) await new Promise(resolve => server.close(resolve));
    }
  };
}

if (require.main === module) {
  startServer().then(({ origin }) => {
    console.log(`ProntoFix server running on ${origin}`);
  }).catch(error => {
    console.error(`ProntoFix server failed to start: ${error.message}`);
    process.exitCode = 1;
  });
}

module.exports = { startServer };
