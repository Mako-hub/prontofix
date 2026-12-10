const CONTACTS_STORAGE_KEY = 'prontofix_contacts_v1';
const RECENTS_STORAGE_KEY = 'prontofix_recents_v1';
const TRASH_STORAGE_KEY = 'prontofix_contacts_trash_v1';
const ROOM_ID_REGEX = /^\d{9}$/;
const MAX_CONTACTS = 500;
const MAX_RECENTS = 20;
const MAX_TRASH = 100;
const VALID_OS = new Set(['windows', 'linux', 'macos', 'android']);

export function normalizeOs(value) {
  if (typeof value !== 'string') return '';
  const clean = value.trim().toLowerCase();
  return VALID_OS.has(clean) ? clean : '';
}

export function detectLocalOs() {
  if (typeof navigator === 'undefined') return '';
  const platform = (
    navigator.userAgentData?.platform ||
    navigator.platform ||
    navigator.userAgent ||
    ''
  ).toLowerCase();

  if (platform.includes('android')) return 'android';
  if (platform.includes('win')) return 'windows';
  if (platform.includes('mac') || platform.includes('darwin')) return 'macos';
  if (platform.includes('linux') || platform.includes('x11')) return 'linux';
  return '';
}

export function formatDeviceId(id) {
  const clean = String(id || '').replace(/\D/g, '');
  if (clean.length !== 9) return id || '';
  return `${clean.slice(0, 3)} ${clean.slice(3, 6)} ${clean.slice(6, 9)}`;
}

export function sanitizeContact(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const id = typeof raw.id === 'string' ? raw.id.replace(/\s+/g, '').trim() : '';
  if (!ROOM_ID_REGEX.test(id)) return null;

  const alias = typeof raw.alias === 'string' ? raw.alias.trim().slice(0, 50) : '';
  if (!alias) return null;

  let tags = [];
  if (Array.isArray(raw.tags)) {
    tags = raw.tags
      .filter((t) => typeof t === 'string')
      .map((t) => t.trim().slice(0, 20))
      .filter(Boolean);
  } else if (typeof raw.tags === 'string') {
    tags = raw.tags
      .split(',')
      .map((t) => t.trim().slice(0, 20))
      .filter(Boolean);
  }
  tags = Array.from(new Set(tags)).slice(0, 5);

  const note = typeof raw.note === 'string' ? raw.note.trim().slice(0, 140) : '';
  const deviceName = typeof raw.deviceName === 'string' ? raw.deviceName.trim().slice(0, 60) : '';
  const os = normalizeOs(raw.os);
  const favorite = Boolean(raw.favorite);
  const autoSaved = Boolean(raw.autoSaved);
  const lastConnected = typeof raw.lastConnected === 'number' && Number.isFinite(raw.lastConnected)
    ? raw.lastConnected
    : null;
  const createdAt = typeof raw.createdAt === 'number' && Number.isFinite(raw.createdAt)
    ? raw.createdAt
    : Date.now();
  const deletedAt = typeof raw.deletedAt === 'number' && Number.isFinite(raw.deletedAt)
    ? raw.deletedAt
    : null;

  return { id, alias, deviceName, os, tags, note, favorite, autoSaved, lastConnected, createdAt, deletedAt };
}

export function upsertUsedContact(contacts, { id, os = '', timestamp = Date.now() } = {}) {
  const cleanId = typeof id === 'string' ? id.replace(/\s+/g, '').trim() : '';
  if (!ROOM_ID_REGEX.test(cleanId)) return contacts;

  const normalizedOs = normalizeOs(os);
  const ts = typeof timestamp === 'number' && Number.isFinite(timestamp) ? timestamp : Date.now();
  const existing = contacts.find((contact) => contact.id === cleanId);

  if (existing) {
    return contacts.map((contact) =>
      contact.id === cleanId
        ? { ...contact, os: normalizedOs || contact.os || '', lastConnected: ts }
        : contact
    );
  }

  const created = sanitizeContact({
    id: cleanId,
    alias: formatDeviceId(cleanId),
    deviceName: '',
    os: normalizedOs,
    tags: [],
    note: '',
    favorite: false,
    autoSaved: true,
    lastConnected: ts,
    createdAt: ts,
    deletedAt: null
  });
  if (!created) return contacts;
  return [created, ...contacts].slice(0, MAX_CONTACTS);
}

export function loadContacts() {
  try {
    const raw = localStorage.getItem(CONTACTS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const seen = new Set();
    const result = [];
    for (const item of parsed) {
      const clean = sanitizeContact(item);
      if (clean && !seen.has(clean.id)) {
        seen.add(clean.id);
        result.push(clean);
      }
      if (result.length >= MAX_CONTACTS) break;
    }
    return result;
  } catch {
    return [];
  }
}

export function saveContacts(contacts) {
  const sanitized = contacts.map(sanitizeContact).filter(Boolean).slice(0, MAX_CONTACTS);
  localStorage.setItem(CONTACTS_STORAGE_KEY, JSON.stringify(sanitized));
  return sanitized;
}

export function loadRecents() {
  try {
    const raw = localStorage.getItem(RECENTS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const unique = new Map();
    for (const item of parsed) {
      if (!item || typeof item.id !== 'string' || !ROOM_ID_REGEX.test(item.id)) continue;
      unique.set(item.id, {
        id: item.id,
        os: normalizeOs(item.os),
        lastConnected: Number.isFinite(item.lastConnected) ? item.lastConnected : Date.now()
      });
      if (unique.size >= MAX_RECENTS) break;
    }
    return [...unique.values()];
  } catch {
    return [];
  }
}

export function saveRecents(recents) {
  const trimmed = recents.slice(0, MAX_RECENTS);
  localStorage.setItem(RECENTS_STORAGE_KEY, JSON.stringify(trimmed));
  return trimmed;
}

export function loadTrash() {
  try {
    const raw = localStorage.getItem(TRASH_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const unique = new Map();
    for (const item of parsed) {
      const clean = sanitizeContact(item);
      if (clean && !unique.has(clean.id)) unique.set(clean.id, clean);
      if (unique.size >= MAX_TRASH) break;
    }
    return [...unique.values()];
  } catch {
    return [];
  }
}

export function saveTrash(items) {
  const sanitized = items.map(sanitizeContact).filter(Boolean).slice(0, MAX_TRASH);
  localStorage.setItem(TRASH_STORAGE_KEY, JSON.stringify(sanitized));
  return sanitized;
}

export function exportContactsPayload(contacts) {
  return JSON.stringify(
    {
      app: 'ProntoFix',
      version: 2,
      exportedAt: new Date().toISOString(),
      contacts: contacts.map(({ id, alias, deviceName, os, tags, note, favorite, autoSaved, createdAt, lastConnected }) => ({
        id,
        alias,
        deviceName,
        os,
        tags,
        note,
        favorite,
        autoSaved: Boolean(autoSaved),
        createdAt,
        lastConnected
      }))
    },
    null,
    2
  );
}

export function parseImportedContactsDetailed(jsonText) {
  if (typeof jsonText !== 'string' || jsonText.length > 512 * 1024) throw new Error('Invalid file size');
  const parsed = JSON.parse(jsonText);
  if (parsed?.app && parsed.app !== 'ProntoFix') throw new Error('Invalid application');
  if (parsed?.version && (!Number.isInteger(parsed.version) || parsed.version < 1 || parsed.version > 2)) throw new Error('Unsupported version');
  const list = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.contacts) ? parsed.contacts : null;
  if (!list) throw new Error('Invalid contacts format');

  const valid = [];
  const seen = new Set();
  let invalid = 0;
  for (const item of list) {
    const clean = sanitizeContact(item);
    if (clean && !seen.has(clean.id)) {
      seen.add(clean.id);
      valid.push(clean);
    } else {
      invalid += 1;
    }
  }
  return { contacts: valid, total: list.length, invalid };
}

export function parseImportedContacts(jsonText) {
  return parseImportedContactsDetailed(jsonText).contacts;
}
