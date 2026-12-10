import test from 'node:test';
import assert from 'node:assert/strict';
import {
  sanitizeContact,
  upsertUsedContact,
  exportContactsPayload,
  parseImportedContactsDetailed,
  loadRecents,
  loadTrash
} from '../src/contacts.js';

const storage = new Map();
globalThis.localStorage = {
  getItem: key => storage.has(key) ? storage.get(key) : null,
  setItem: (key, value) => storage.set(key, String(value)),
  removeItem: key => storage.delete(key)
};

test('contact sanitizer validates ID, alias, OS and bounded fields', () => {
  const valid = sanitizeContact({
    id: '123 456 789',
    alias: 'Linux Office',
    deviceName: 'mako@cachyos',
    os: 'LINUX',
    tags: ['Work', 'Work', 'Linux'],
    note: 'test',
    favorite: true
  });
  assert.equal(valid.id, '123456789');
  assert.equal(valid.os, 'linux');
  assert.deepEqual(valid.tags, ['Work', 'Linux']);
  assert.equal(sanitizeContact({ id: 'bad', alias: '' }), null);
  assert.equal(sanitizeContact({ id: '123456789', alias: 'x', os: 'other' }).os, '');
});

test('contact export/import preserves timestamps and validates schema', () => {
  const contact = sanitizeContact({ id: '123456789', alias: 'Host', createdAt: 111, lastConnected: 222 });
  const exported = exportContactsPayload([contact]);
  const imported = parseImportedContactsDetailed(exported);
  assert.equal(imported.contacts[0].createdAt, 111);
  assert.equal(imported.contacts[0].lastConnected, 222);
  assert.equal(imported.invalid, 0);
  assert.throws(() => parseImportedContactsDetailed(JSON.stringify({ app: 'Other', contacts: [] })));
  assert.throws(() => parseImportedContactsDetailed(JSON.stringify({ app: 'ProntoFix', version: 99, contacts: [] })));
});

test('import reports invalid and duplicate records instead of pretending success', () => {
  const result = parseImportedContactsDetailed(JSON.stringify({
    contacts: [
      { id: 'bad', alias: '' },
      { id: '123456789', alias: 'One' },
      { id: '123456789', alias: 'Duplicate' }
    ]
  }));
  assert.equal(result.contacts.length, 1);
  assert.equal(result.invalid, 2);
  assert.equal(result.total, 3);
});

test('recents and trash loading deduplicates IDs and normalizes timestamps', () => {
  storage.set('prontofix_recents_v1', JSON.stringify([
    { id: '123456789', lastConnected: Number.NaN },
    { id: '123456789', lastConnected: 200 },
    { id: 'invalid', lastConnected: 100 }
  ]));
  const recents = loadRecents();
  assert.equal(recents.length, 1);
  assert.equal(recents[0].lastConnected, 200);

  storage.set('prontofix_contacts_trash_v1', JSON.stringify([
    { id: '123456789', alias: 'One', deletedAt: 100 },
    { id: '123456789', alias: 'Duplicate', deletedAt: 200 }
  ]));
  assert.equal(loadTrash().length, 1);
});

test('upsertUsedContact auto-saves new IDs and updates existing contacts without overwriting custom alias', () => {
  const initial = upsertUsedContact([], { id: '123 456 789', os: '', timestamp: 1000 });
  assert.equal(initial.length, 1);
  assert.equal(initial[0].id, '123456789');
  assert.equal(initial[0].alias, '123 456 789');
  assert.equal(initial[0].autoSaved, true);
  assert.equal(initial[0].os, '');
  assert.equal(initial[0].lastConnected, 1000);

  const enriched = upsertUsedContact(initial, { id: '123456789', os: 'WINDOWS', timestamp: 2000 });
  assert.equal(enriched.length, 1);
  assert.equal(enriched[0].os, 'windows');
  assert.equal(enriched[0].lastConnected, 2000);
  assert.equal(enriched[0].autoSaved, true);

  const renamed = [{ ...enriched[0], alias: 'PC Recepción', autoSaved: false }];
  const reconnected = upsertUsedContact(renamed, { id: '123456789', os: '', timestamp: 3000 });
  assert.equal(reconnected.length, 1);
  assert.equal(reconnected[0].alias, 'PC Recepción');
  assert.equal(reconnected[0].autoSaved, false);
  assert.equal(reconnected[0].os, 'windows');
  assert.equal(reconnected[0].lastConnected, 3000);

  assert.deepEqual(upsertUsedContact(reconnected, { id: 'invalid' }), reconnected);
});
