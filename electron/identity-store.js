const { safeStorage } = require('electron');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

function createIdentityStore(app) {
  const identityFile = path.join(app.getPath('userData'), 'device-identity.dat');

  function generateIdentity() {
    const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    return {
      deviceId: crypto.randomInt(100000000, 1000000000).toString(),
      publicKeySpki: publicKey.export({ format: 'der', type: 'spki' }).toString('base64'),
      privateKeyJwk: privateKey.export({ format: 'jwk' }),
      createdAt: Date.now()
    };
  }

  async function writeIdentity(identity) {
    if (!(await safeStorage.isAsyncEncryptionAvailable())) throw new Error('SECURE_STORAGE_UNAVAILABLE');
    const encrypted = await safeStorage.encryptStringAsync(JSON.stringify(identity));
    await fs.promises.mkdir(path.dirname(identityFile), { recursive: true });
    const tempFile = `${identityFile}.${process.pid}.tmp`;
    await fs.promises.writeFile(tempFile, encrypted, { mode: 0o600 });
    await fs.promises.rename(tempFile, identityFile);
  }

  async function readIdentity() {
    const encrypted = await fs.promises.readFile(identityFile);
    const decrypted = await safeStorage.decryptStringAsync(encrypted);
    const identity = JSON.parse(decrypted.result);
    if (!/^\d{9}$/.test(identity.deviceId) || typeof identity.publicKeySpki !== 'string' || !identity.privateKeyJwk) {
      throw new Error('INVALID_DEVICE_IDENTITY');
    }
    const derivedPublic = crypto.createPublicKey({ key: identity.privateKeyJwk, format: 'jwk' })
      .export({ format: 'der', type: 'spki' }).toString('base64');
    if (derivedPublic !== identity.publicKeySpki) throw new Error('IDENTITY_KEY_MISMATCH');
    return identity;
  }

  function publicIdentity(identity) {
    return {
      deviceId: identity.deviceId,
      publicKeySpki: identity.publicKeySpki,
      createdAt: identity.createdAt
    };
  }

  return {
    async isAvailable() {
      return safeStorage.isAsyncEncryptionAvailable();
    },
    async get() {
      if (!fs.existsSync(identityFile)) return null;
      return publicIdentity(await readIdentity());
    },
    async regenerate() {
      const identity = generateIdentity();
      await writeIdentity(identity);
      return publicIdentity(identity);
    },
    async sign(nonce) {
      if (typeof nonce !== 'string' || nonce.length < 16 || nonce.length > 256) throw new Error('INVALID_NONCE');
      const identity = await readIdentity();
      const privateKey = crypto.createPrivateKey({ key: identity.privateKeyJwk, format: 'jwk' });
      return crypto.sign('sha256', Buffer.from(`${nonce}:${identity.deviceId}`), {
        key: privateKey,
        dsaEncoding: 'ieee-p1363'
      }).toString('base64');
    }
  };
}

module.exports = { createIdentityStore };
