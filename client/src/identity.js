const LEGACY_IDENTITY_KEY = 'prontofix_device_identity_v1';
const DEVICE_ID_REGEX = /^\d{9}$/;
const DB_NAME = 'prontofix-secure-identity';
const DB_STORE = 'identities';
const CURRENT_RECORD_KEY = 'current';

function desktopIdentity() {
  return typeof window !== 'undefined' ? window.prontofixDesktop?.identity : null;
}

function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i += 1) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

function base64ToBytes(value) {
  return Uint8Array.from(atob(value), char => char.charCodeAt(0));
}

function publicIdentity(record) {
  return {
    deviceId: record.deviceId,
    publicKeySpki: record.publicKeySpki,
    createdAt: record.createdAt
  };
}

export function hasCryptoSubtle() {
  return Boolean(desktopIdentity() || (typeof window !== 'undefined' && window.crypto?.subtle && window.indexedDB));
}

export function generateRandomDeviceId() {
  const values = new Uint32Array(1);
  window.crypto.getRandomValues(values);
  return (100000000 + (values[0] % 900000000)).toString();
}

function openDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(DB_STORE)) request.result.createObjectStore(DB_STORE);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error('IDENTITY_DATABASE_BLOCKED'));
  });
}

async function readRecord() {
  const db = await openDatabase();
  try {
    return await new Promise((resolve, reject) => {
      const request = db.transaction(DB_STORE, 'readonly').objectStore(DB_STORE).get(CURRENT_RECORD_KEY);
      request.onsuccess = () => resolve(request.result || null);
      request.onerror = () => reject(request.error);
    });
  } finally {
    db.close();
  }
}

async function writeRecord(record) {
  const db = await openDatabase();
  try {
    await new Promise((resolve, reject) => {
      const transaction = db.transaction(DB_STORE, 'readwrite');
      transaction.objectStore(DB_STORE).put(record, CURRENT_RECORD_KEY);
      transaction.oncomplete = resolve;
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error || new Error('IDENTITY_WRITE_ABORTED'));
    });
  } finally {
    db.close();
  }
}

async function validateRecord(record) {
  if (!record || !DEVICE_ID_REGEX.test(record.deviceId) || typeof record.publicKeySpki !== 'string' || !record.privateKey) return false;
  try {
    const publicKey = await window.crypto.subtle.importKey('spki', base64ToBytes(record.publicKeySpki), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
    const payload = new TextEncoder().encode(`validation:${record.deviceId}`);
    const signature = await window.crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, record.privateKey, payload);
    return window.crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, publicKey, signature, payload);
  } catch {
    return false;
  }
}

async function createBrowserIdentity() {
  const keyPair = await window.crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify']);
  const record = {
    deviceId: generateRandomDeviceId(),
    publicKeySpki: arrayBufferToBase64(await window.crypto.subtle.exportKey('spki', keyPair.publicKey)),
    privateKey: keyPair.privateKey,
    createdAt: Date.now()
  };
  await writeRecord(record);
  return publicIdentity(record);
}

async function migrateLegacyIdentity() {
  const raw = localStorage.getItem(LEGACY_IDENTITY_KEY);
  if (!raw) return null;
  try {
    const legacy = JSON.parse(raw);
    if (!DEVICE_ID_REGEX.test(legacy.deviceId) || typeof legacy.publicKeySpki !== 'string' || !legacy.privateKeyJwk) return null;
    const privateKey = await window.crypto.subtle.importKey('jwk', legacy.privateKeyJwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
    const record = {
      deviceId: legacy.deviceId,
      publicKeySpki: legacy.publicKeySpki,
      privateKey,
      createdAt: legacy.createdAt || Date.now()
    };
    if (!(await validateRecord(record))) return null;
    await writeRecord(record);
    localStorage.removeItem(LEGACY_IDENTITY_KEY);
    return publicIdentity(record);
  } catch {
    return null;
  }
}

export async function getOrCreateIdentity() {
  const desktop = desktopIdentity();
  if (desktop) {
    if (!(await desktop.available())) return null;
    return (await desktop.get()) || desktop.regenerate();
  }
  if (!hasCryptoSubtle()) return null;
  const migrated = await migrateLegacyIdentity();
  if (migrated) return migrated;
  const existing = await readRecord();
  if (await validateRecord(existing)) return publicIdentity(existing);
  return createBrowserIdentity();
}

export async function regenerateIdentity() {
  const desktop = desktopIdentity();
  if (desktop) {
    if (!(await desktop.available())) return null;
    return desktop.regenerate();
  }
  if (!hasCryptoSubtle()) return null;
  return createBrowserIdentity();
}

export async function signAuthChallenge(identity, nonce) {
  if (!identity || typeof nonce !== 'string') return null;
  const desktop = desktopIdentity();
  if (desktop) return desktop.sign(nonce);
  if (!hasCryptoSubtle()) return null;
  const record = await readRecord();
  if (!(await validateRecord(record)) || record.deviceId !== identity.deviceId) return null;
  const signature = await window.crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    record.privateKey,
    new TextEncoder().encode(`${nonce}:${record.deviceId}`)
  );
  return arrayBufferToBase64(signature);
}
