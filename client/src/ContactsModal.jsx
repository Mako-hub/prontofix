import React, { useState, useMemo, useRef, useId } from 'react';
import {
  Users, Star, Clock, Search, Plus, Pencil, Trash2, RotateCcw,
  Download, Upload, ArrowRight, Lock, Key, Tag, X, Check, Monitor, Terminal, Smartphone
} from 'lucide-react';
import {
  formatDeviceId,
  sanitizeContact,
  exportContactsPayload,
  parseImportedContactsDetailed
} from './contacts';

const OS_META = {
  windows: {
    label: 'Windows',
    badgeClass: 'bg-sky-500/10 text-sky-300 border-sky-500/25',
    icon: (
      <svg className="w-3 h-3 fill-current" viewBox="0 0 24 24" aria-hidden="true">
        <path d="M3 5.55 10.35 4.5v7.1H3V5.55zm0 12.9 7.35 1.05v-7.05H3v6zm8.35 1.2L21 21v-8.55h-9.65v7.2zm0-15.3v7.25H21V3l-9.65 1.35z" />
      </svg>
    )
  },
  linux: {
    label: 'Linux',
    badgeClass: 'bg-amber-500/10 text-amber-300 border-amber-500/25',
    icon: <Terminal className="w-3 h-3" />
  },
  macos: {
    label: 'macOS',
    badgeClass: 'bg-slate-500/15 text-slate-200 border-slate-500/30',
    icon: <Monitor className="w-3 h-3" />
  },
  android: {
    label: 'Android',
    badgeClass: 'bg-emerald-500/10 text-emerald-300 border-emerald-500/25',
    icon: <Smartphone className="w-3 h-3" />
  }
};

const TAG_DOT_COLORS = [
  'bg-amber-400',
  'bg-sky-400',
  'bg-emerald-400',
  'bg-violet-400',
  'bg-rose-400',
  'bg-cyan-400',
  'bg-orange-400',
  'bg-pink-400'
];

function getTagDotColor(tag) {
  let hash = 0;
  for (let i = 0; i < tag.length; i++) {
    hash = (hash * 31 + tag.charCodeAt(i)) >>> 0;
  }
  return TAG_DOT_COLORS[hash % TAG_DOT_COLORS.length];
}

function OsBadge({ os }) {
  const meta = OS_META[os];
  if (!meta) return null;
  return (
    <span
      className={`inline-flex items-center space-x-1 text-xs font-semibold px-2 py-0.5 rounded-full border ${meta.badgeClass}`}
    >
      {meta.icon}
      <span>{meta.label}</span>
    </span>
  );
}

export default function ContactsModal({
  t,
  contacts,
  recents,
  trash,
  onlineStatuses,
  onSaveContact,
  onDeleteContact,
  onRestoreContact,
  onDeleteForever,
  onEmptyTrash,
  onToggleFavorite,
  onImportContacts,
  onConnect,
  onClose
}) {
  const [activeTab, setActiveTab] = useState('all'); // 'all' | 'favorites' | 'recents' | 'trash'
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedTags, setSelectedTags] = useState([]);
  const [editingForm, setEditingForm] = useState(null);
  const [formError, setFormError] = useState('');
  const [feedback, setFeedback] = useState(null);
  const fileInputRef = useRef(null);
  const aliasId = useId();
  const codeId = useId();
  const osId = useId();
  const deviceNameId = useId();
  const tagsId = useId();
  const noteId = useId();
  const searchId = useId();

  useEffect(() => {
    const onKeyDown = (e) => {
      if (e.key !== 'Escape') return;
      if (editingForm) { setEditingForm(null); return; }
      onClose();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [editingForm, onClose]);

  const contactsById = useMemo(() => {
    const map = new Map();
    for (const c of contacts) map.set(c.id, c);
    return map;
  }, [contacts]);

  const getStatusInfo = (id) => {
    const raw = onlineStatuses[id];
    if (raw && typeof raw === 'object') {
      return {
        online: Boolean(raw.online),
        os: raw.os || '',
        requiresPassword: Boolean(raw.requiresPassword)
      };
    }
    return { online: Boolean(raw), os: '', requiresPassword: false };
  };

  const allTags = useMemo(() => {
    const set = new Set();
    for (const c of contacts) {
      for (const tag of c.tags) set.add(tag);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [contacts]);

  const favoritesCount = useMemo(
    () => contacts.filter((c) => c.favorite).length,
    [contacts]
  );

  const toggleTagFilter = (tag) => {
    setSelectedTags((prev) =>
      prev.includes(tag) ? prev.filter((item) => item !== tag) : [...prev, tag]
    );
  };

  const filteredContacts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = contacts.filter((c) => {
      if (activeTab === 'favorites' && !c.favorite) return false;
      if (selectedTags.length > 0 && !selectedTags.every((tag) => c.tags.includes(tag))) {
        return false;
      }
      if (!q) return true;
      const liveOs = getStatusInfo(c.id).os || c.os || '';
      return (
        c.alias.toLowerCase().includes(q) ||
        (c.deviceName && c.deviceName.toLowerCase().includes(q)) ||
        c.id.includes(q.replace(/\s+/g, '')) ||
        c.note.toLowerCase().includes(q) ||
        liveOs.toLowerCase().includes(q) ||
        c.tags.some((tag) => tag.toLowerCase().includes(q))
      );
    });

    return [...list].sort((a, b) => {
      if (a.favorite !== b.favorite) return a.favorite ? -1 : 1;
      const aOnline = getStatusInfo(a.id).online;
      const bOnline = getStatusInfo(b.id).online;
      if (aOnline !== bOnline) return aOnline ? -1 : 1;
      return (b.lastConnected || b.createdAt) - (a.lastConnected || a.createdAt);
    });
  }, [contacts, activeTab, selectedTags, searchQuery, onlineStatuses]);

  const filteredRecents = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return recents;
    return recents.filter((r) => {
      const saved = contactsById.get(r.id);
      const os = getStatusInfo(r.id).os || r.os || saved?.os || '';
      return (
        r.id.includes(q.replace(/\s+/g, '')) ||
        os.toLowerCase().includes(q) ||
        (saved && saved.alias.toLowerCase().includes(q))
      );
    });
  }, [recents, searchQuery, contactsById, onlineStatuses]);

  const filteredTrash = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return trash;
    return trash.filter(
      (c) =>
        c.alias.toLowerCase().includes(q) ||
        c.id.includes(q.replace(/\s+/g, '')) ||
        (c.deviceName && c.deviceName.toLowerCase().includes(q))
    );
  }, [trash, searchQuery]);

  const showToast = (type, text) => {
    setFeedback({ type, text });
    setTimeout(() => setFeedback(null), 3000);
  };

  const runContactAction = (action, id) => {
    const result = action(id);
    if (result?.ok === false) showToast('err', t[result.code] || t.storageError);
  };

  const openNewForm = (prefillId = '', prefillOs = '') => {
    setFormError('');
    setEditingForm({
      originalId: null,
      id: prefillId,
      alias: '',
      deviceName: '',
      os: prefillOs,
      tags: '',
      note: '',
      favorite: false
    });
  };

  const isUnnamedAutoContact = (contact) =>
    Boolean(contact?.autoSaved && contact.alias === formatDeviceId(contact.id));

  const openEditForm = (contact) => {
    setFormError('');
    setEditingForm({
      originalId: contact.id,
      id: contact.id,
      alias: isUnnamedAutoContact(contact) ? '' : contact.alias,
      deviceName: contact.deviceName || '',
      os: contact.os || getStatusInfo(contact.id).os || '',
      tags: contact.tags.join(', '),
      note: contact.note,
      favorite: contact.favorite
    });
  };

  const handleSubmitForm = (e) => {
    e.preventDefault();
    if (!editingForm) return;
    const clean = sanitizeContact({
      id: editingForm.id,
      alias: editingForm.alias,
      deviceName: editingForm.deviceName,
      os: editingForm.os,
      tags: editingForm.tags,
      note: editingForm.note,
      favorite: editingForm.favorite,
      autoSaved: false
    });
    if (!clean) {
      setFormError(t.contactValidationError);
      return;
    }
    const result = onSaveContact(clean, editingForm.originalId);
    if (result?.ok === false) {
      setFormError(t[result.code] || t.storageError);
      return;
    }
    setEditingForm(null);
    setFormError('');
  };

  const handleExport = () => {
    const json = exportContactsPayload(contacts);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'prontofix-contacts.json';
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  const handleImportFile = (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > 512 * 1024) {
      showToast('err', t.importError);
      return;
    }

    const reader = new FileReader();
    reader.onerror = () => showToast('err', t.importError);
    reader.onload = () => {
      try {
        const imported = parseImportedContactsDetailed(String(reader.result || ''));
        if (imported.contacts.length === 0) {
          showToast('err', t.importError);
          return;
        }
        const result = onImportContacts(imported.contacts);
        if (!result?.ok) {
          showToast('err', t[result?.code] || t.importError);
          return;
        }
        showToast('ok', t.importResult.replace('{added}', String(result.added || 0)).replace('{updated}', String(result.updated || 0)).replace('{skipped}', String((result.skipped || 0) + imported.invalid)));
      } catch {
        showToast('err', t.importError);
      }
    };
    reader.readAsText(file);
  };

  const formatDate = (ts) => {
    if (!ts) return '';
    try {
      return new Date(ts).toLocaleDateString(undefined, {
        day: '2-digit',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit'
      });
    } catch {
      return '';
    }
  };

  return (
    <div className="fixed inset-0 bg-slate-950/80 backdrop-blur-md flex items-center justify-center z-50 p-4" role="dialog" aria-modal="true" aria-label={t.contactsTitle}>
      <div className="bg-slate-900 border border-slate-800 rounded-3xl max-w-3xl w-full max-h-[86vh] shadow-2xl flex flex-col overflow-hidden relative">
        {/* Ambient corner glow */}
        <div className="absolute -top-20 -right-20 w-56 h-56 bg-amber-500/10 rounded-full blur-3xl pointer-events-none"></div>

        {/* Header */}
        <div className="px-6 py-5 border-b border-slate-800/90 flex items-center justify-between gap-3 relative z-10">
          <div className="flex items-center space-x-3">
            <div className="w-10 h-10 rounded-xl bg-amber-500/10 border border-amber-500/20 flex items-center justify-center text-amber-400 shadow-inner">
              <Users className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-black text-white leading-tight">{t.contactsTitle}</h3>
              <p className="text-xs text-slate-400">{t.contactsSubtitle}</p>
            </div>
          </div>

          <div className="flex items-center space-x-2">
            <button
              onClick={handleExport}
              disabled={contacts.length === 0}
              className="px-2.5 py-2 bg-slate-950 hover:bg-slate-800 disabled:opacity-40 border border-slate-800 rounded-xl text-slate-300 hover:text-white text-xs font-semibold flex items-center space-x-1.5 transition-all"
              title={t.exportBtn}
            >
              <Download className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">{t.exportBtn}</span>
            </button>

            <button
              onClick={() => fileInputRef.current?.click()}
              className="px-2.5 py-2 bg-slate-950 hover:bg-slate-800 border border-slate-800 rounded-xl text-slate-300 hover:text-white text-xs font-semibold flex items-center space-x-1.5 transition-all"
              title={t.importBtn}
            >
              <Upload className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">{t.importBtn}</span>
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept="application/json,.json"
              className="hidden"
              onChange={handleImportFile}
            />

            <button
              onClick={() => openNewForm('', '')}
              className="px-3 py-2 bg-gradient-to-r from-amber-500 to-orange-600 hover:from-amber-400 hover:to-orange-500 text-slate-950 rounded-xl text-xs font-black flex items-center space-x-1 shadow-md shadow-amber-500/20 transition-all"
            >
              <Plus className="w-3.5 h-3.5 stroke-[2.5]" />
              <span>{t.newContactBtn}</span>
            </button>

            <button
              onClick={onClose}
              className="p-1.5 min-w-6 min-h-6 text-slate-400 hover:text-white hover:bg-slate-800 rounded-xl transition-colors"
              title={t.closeBtn}
              aria-label={t.closeBtn}
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Toast feedback */}
        {feedback && (
          <div
            className={`mx-6 mt-3 px-4 py-2.5 rounded-2xl text-xs font-semibold flex items-center space-x-2 border ${
              feedback.type === 'ok'
                ? 'bg-emerald-950/50 border-emerald-800/60 text-emerald-300'
                : 'bg-red-950/50 border-red-800/60 text-red-300'
            }`}
          >
            <Check className="w-3.5 h-3.5" />
            <span>{feedback.text}</span>
          </div>
        )}

        {/* Inline Add / Edit Contact Form */}
        {editingForm ? (
          <form onSubmit={handleSubmitForm} className="p-6 space-y-4 overflow-y-auto flex-1">
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-bold text-white">
                {editingForm.originalId ? t.editContactTitle : t.addContactTitle}
              </h4>
              <button
                type="button"
                onClick={() => setEditingForm(null)}
                className="text-xs text-slate-400 hover:text-white"
              >
                {t.cancelBtn}
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label htmlFor={aliasId} className="block text-xs font-bold uppercase tracking-wider text-slate-300 mb-1.5">
                  {t.aliasLabel}
                </label>
                <input
                  id={aliasId}
                  type="text"
                  maxLength={50}
                  placeholder={t.aliasPlaceholder}
                  value={editingForm.alias}
                  onChange={(e) => setEditingForm({ ...editingForm, alias: e.target.value })}
                  className="w-full bg-slate-950 border border-slate-800 rounded-2xl px-4 py-3 text-xs text-white placeholder-slate-400 focus:outline-none focus:border-amber-500 transition-colors"
                  autoFocus
                />
              </div>

              <div>
                <label htmlFor={codeId} className="block text-xs font-bold uppercase tracking-wider text-slate-300 mb-1.5">
                  {t.codeLabel}
                </label>
                <input
                  id={codeId}
                  type="text"
                  maxLength={11}
                  placeholder={t.codePlaceholder}
                  value={editingForm.id}
                  onChange={(e) =>
                    setEditingForm({ ...editingForm, id: e.target.value.replace(/[^\d\s]/g, '') })
                  }
                  className="w-full bg-slate-950 border border-slate-800 rounded-2xl px-4 py-3 font-mono text-xs font-bold text-amber-400 placeholder-slate-400 focus:outline-none focus:border-amber-500 transition-colors"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label htmlFor={osId} className="block text-xs font-bold uppercase tracking-wider text-slate-300 mb-1.5">
                  {t.osLabel}
                </label>
                <select
                  id={osId}
                  value={editingForm.os}
                  onChange={(e) => setEditingForm({ ...editingForm, os: e.target.value })}
                  className="w-full bg-slate-950 border border-slate-800 rounded-2xl px-4 py-3 text-xs text-white focus:outline-none focus:border-amber-500 transition-colors cursor-pointer"
                >
                  <option value="">{t.osAuto}</option>
                  <option value="windows">Windows</option>
                  <option value="linux">Linux</option>
                  <option value="macos">macOS</option>
                  <option value="android">Android</option>
                </select>
              </div>

              <div>
                <label htmlFor={deviceNameId} className="block text-xs font-bold uppercase tracking-wider text-slate-300 mb-1.5">
                  {t.deviceNameLabel}
                </label>
                <input
                  id={deviceNameId}
                  type="text"
                  maxLength={60}
                  placeholder={t.deviceNamePlaceholder}
                  value={editingForm.deviceName}
                  onChange={(e) => setEditingForm({ ...editingForm, deviceName: e.target.value })}
                  className="w-full bg-slate-950 border border-slate-800 rounded-2xl px-4 py-3 font-mono text-xs text-white placeholder-slate-400 focus:outline-none focus:border-amber-500 transition-colors"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label htmlFor={tagsId} className="block text-xs font-bold uppercase tracking-wider text-slate-300 mb-1.5">
                  {t.tagsLabel}
                </label>
                <input
                  id={tagsId}
                  type="text"
                  maxLength={100}
                  placeholder={t.tagsPlaceholder}
                  value={editingForm.tags}
                  onChange={(e) => setEditingForm({ ...editingForm, tags: e.target.value })}
                  className="w-full bg-slate-950 border border-slate-800 rounded-2xl px-4 py-3 text-xs text-white placeholder-slate-400 focus:outline-none focus:border-amber-500 transition-colors"
                />
              </div>

              <div>
                <label htmlFor={noteId} className="block text-xs font-bold uppercase tracking-wider text-slate-300 mb-1.5">
                  {t.noteLabel}
                </label>
                <input
                  id={noteId}
                  type="text"
                  maxLength={140}
                  placeholder={t.notePlaceholder}
                  value={editingForm.note}
                  onChange={(e) => setEditingForm({ ...editingForm, note: e.target.value })}
                  className="w-full bg-slate-950 border border-slate-800 rounded-2xl px-4 py-3 text-xs text-white placeholder-slate-400 focus:outline-none focus:border-amber-500 transition-colors"
                />
              </div>
            </div>

            <button
              type="button"
              aria-pressed={editingForm.favorite}
              onClick={() => setEditingForm({ ...editingForm, favorite: !editingForm.favorite })}
              className={`w-full py-2.5 px-4 rounded-2xl border text-xs font-bold flex items-center justify-between transition-all ${
                editingForm.favorite
                  ? 'bg-amber-500/10 border-amber-500/40 text-amber-300'
                  : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-slate-200'
              }`}
            >
              <span className="flex items-center space-x-2">
                <Star className={`w-4 h-4 ${editingForm.favorite ? 'fill-amber-400 text-amber-400' : ''}`} />
                <span>{t.favoriteLabel}</span>
              </span>
              <span>{editingForm.favorite ? t.yesLabel : t.noLabel}</span>
            </button>

            {formError && (
              <div className="p-3 bg-red-950/40 border border-red-800/60 rounded-2xl text-xs text-red-400">
                {formError}
              </div>
            )}

            <div className="flex items-center justify-end space-x-2.5 pt-2">
              <button
                type="button"
                onClick={() => setEditingForm(null)}
                className="px-4 py-2.5 bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold rounded-xl text-xs transition-colors"
              >
                {t.cancelBtn}
              </button>
              <button
                type="submit"
                className="px-5 py-2.5 bg-gradient-to-r from-amber-500 to-orange-600 hover:from-amber-400 hover:to-orange-500 text-slate-950 font-black rounded-xl text-xs shadow-lg shadow-amber-500/20 transition-all"
              >
                {t.saveContactBtn}
              </button>
            </div>
          </form>
        ) : (
          <>
            {/* Tabs + Search Bar */}
            <div className="px-6 pt-4 pb-3 space-y-3 border-b border-slate-800/70">
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                <div className="flex items-center flex-wrap bg-slate-950 border border-slate-800 p-1 rounded-2xl text-xs gap-0.5">
                  <button
                    onClick={() => setActiveTab('all')}
                    className={`px-3 py-1.5 rounded-xl font-bold transition-all flex items-center space-x-1.5 ${
                      activeTab === 'all'
                        ? 'bg-slate-800 text-white shadow-sm'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    <span>{t.tabContacts}</span>
                    <span className="text-xs text-slate-400 font-mono">({contacts.length})</span>
                  </button>
                  <button
                    onClick={() => setActiveTab('favorites')}
                    className={`px-3 py-1.5 rounded-xl font-bold transition-all flex items-center space-x-1.5 ${
                      activeTab === 'favorites'
                        ? 'bg-amber-500/15 text-amber-300 shadow-sm'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    <Star className="w-3 h-3 fill-current" />
                    <span>{t.tabFavorites}</span>
                    <span className="text-xs font-mono opacity-75">({favoritesCount})</span>
                  </button>
                  <button
                    onClick={() => setActiveTab('recents')}
                    className={`px-3 py-1.5 rounded-xl font-bold transition-all flex items-center space-x-1.5 ${
                      activeTab === 'recents'
                        ? 'bg-indigo-500/15 text-indigo-300 shadow-sm'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    <Clock className="w-3 h-3" />
                    <span>{t.tabRecents}</span>
                    <span className="text-xs font-mono opacity-75">({recents.length})</span>
                  </button>
                  <button
                    onClick={() => setActiveTab('trash')}
                    className={`px-3 py-1.5 rounded-xl font-bold transition-all flex items-center space-x-1.5 ${
                      activeTab === 'trash'
                        ? 'bg-red-500/15 text-red-300 shadow-sm'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    <Trash2 className="w-3 h-3" />
                    <span>{t.tabTrash}</span>
                    {trash.length > 0 && (
                      <span className="text-xs font-mono opacity-75">({trash.length})</span>
                    )}
                  </button>
                </div>

                <div className="relative flex-1 md:max-w-xs">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id={searchId}
                    type="text"
                    aria-label={t.searchContactsPlaceholder}
                    placeholder={t.searchContactsPlaceholder}
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl pl-9 pr-3 py-2 text-xs text-slate-100 placeholder-slate-500 focus:outline-none focus:border-amber-500 transition-colors"
                  />
                </div>
              </div>

              {/* Multi-tag color-dot filter bar */}
              {(activeTab === 'all' || activeTab === 'favorites') && allTags.length > 0 && (
                <div className="flex items-center flex-wrap gap-1.5">
                  <Tag className="w-3 h-3 text-slate-400 mr-1" />
                  <button
                    onClick={() => setSelectedTags([])}
                    className={`px-2.5 py-1 rounded-lg text-xs font-bold transition-all border ${
                      selectedTags.length === 0
                        ? 'bg-amber-500 border-amber-400 text-slate-950'
                        : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {t.allTags}
                  </button>
                  {allTags.map((tag) => {
                    const active = selectedTags.includes(tag);
                    return (
                      <button
                        key={tag}
                        onClick={() => toggleTagFilter(tag)}
                        className={`px-2.5 py-1 rounded-lg text-xs font-bold transition-all border inline-flex items-center space-x-1.5 ${
                          active
                            ? 'bg-slate-800 border-amber-400/60 text-white shadow-sm'
                            : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        <span className={`w-2 h-2 rounded-full ${getTagDotColor(tag)}`} />
                        <span>{tag}</span>
                        {active && <X className="w-2.5 h-2.5 text-amber-400" />}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* List Area */}
            <div className="flex-1 overflow-y-auto p-6 space-y-3">
              {activeTab === 'trash' ? (
                filteredTrash.length === 0 ? (
                  <div className="py-16 text-center">
                    <Trash2 className="w-10 h-10 text-slate-700 mx-auto mb-3" />
                    <p className="text-xs text-slate-400">{t.emptyTrashText}</p>
                  </div>
                ) : (
                  <>
                    <div className="flex justify-end pb-1">
                      <button
                        onClick={() => { if (window.confirm(t.emptyTrashConfirm || t.emptyTrashBtn)) runContactAction(onEmptyTrash); }}
                        className="px-3 py-1.5 bg-red-950/50 hover:bg-red-900/60 border border-red-800/60 text-red-300 rounded-xl text-xs font-bold transition-all"
                      >
                        {t.emptyTrashBtn}
                      </button>
                    </div>
                    {filteredTrash.map((item) => (
                      <div
                        key={item.id}
                        className="bg-slate-950/70 border border-slate-800/80 rounded-2xl p-4 flex items-center justify-between gap-4 opacity-90"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center space-x-2 flex-wrap gap-y-1">
                            <span className="text-sm font-bold text-slate-200 truncate">
                              {item.alias}
                            </span>
                            <OsBadge os={item.os} />
                          </div>
                          <div className="text-xs font-mono text-slate-400 mt-0.5 flex items-center space-x-2">
                            <span>{formatDeviceId(item.id)}</span>
                            {item.deviceName && (
                              <>
                                <span>•</span>
                                <span className="text-slate-400">{item.deviceName}</span>
                              </>
                            )}
                          </div>
                        </div>
                        <div className="flex items-center space-x-2 flex-shrink-0">
                          <button
                            onClick={() => runContactAction(onRestoreContact, item.id)}
                            className="px-3 py-2 bg-emerald-950/60 hover:bg-emerald-900/70 border border-emerald-800/60 text-emerald-300 rounded-xl text-xs font-bold flex items-center space-x-1.5 transition-all"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                            <span>{t.restoreBtn}</span>
                          </button>
                          <button
                            onClick={() => { if (window.confirm(t.deleteForeverConfirm || t.deleteForeverBtn)) runContactAction(onDeleteForever, item.id); }}
                            className="px-3 py-2 bg-slate-900 hover:bg-red-950/60 border border-slate-800 hover:border-red-800/60 text-slate-400 hover:text-red-400 rounded-xl text-xs font-bold transition-all"
                          >
                            {t.deleteForeverBtn}
                          </button>
                        </div>
                      </div>
                    ))}
                  </>
                )
              ) : activeTab === 'recents' ? (
                filteredRecents.length === 0 ? (
                  <div className="py-16 text-center">
                    <Clock className="w-10 h-10 text-slate-700 mx-auto mb-3" />
                    <p className="text-xs text-slate-400">{t.emptyRecents}</p>
                  </div>
                ) : (
                  filteredRecents.map((item) => {
                    const saved = contactsById.get(item.id);
                    const unnamedSaved = isUnnamedAutoContact(saved);
                    const status = getStatusInfo(item.id);
                    const resolvedOs = status.os || item.os || saved?.os || '';
                    return (
                      <div
                        key={item.id}
                        className="bg-slate-950/90 border border-slate-800/90 hover:border-indigo-500/40 rounded-2xl p-4 flex items-center justify-between gap-4 transition-all"
                      >
                        <div className="flex items-center space-x-3.5 min-w-0">
                          <div className="relative flex-shrink-0">
                            <div className="w-10 h-10 rounded-xl bg-indigo-500/10 border border-indigo-500/20 flex items-center justify-center text-indigo-300 font-bold text-xs">
                              {saved && !unnamedSaved ? saved.alias.slice(0, 2).toUpperCase() : '#'}
                            </div>
                            <span
                              title={status.online ? t.onlineLabel : t.offlineLabel}
                              className={`absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full border-2 border-slate-950 ${
                                status.online ? 'bg-emerald-400 animate-pulse' : 'bg-slate-600'
                              }`}
                            />
                          </div>

                          <div className="min-w-0">
                            <div className="flex items-center space-x-2 flex-wrap gap-y-1">
                              <span className="text-sm font-bold text-white truncate">
                                {saved && !unnamedSaved ? saved.alias : formatDeviceId(item.id)}
                              </span>
                              <OsBadge os={resolvedOs} />
                              {status.requiresPassword && (
                                <span
                                  title={t.requiresPasswordTooltip}
                                  className="inline-flex items-center text-amber-400/90"
                                >
                                  <Key className="w-3.5 h-3.5" />
                                </span>
                              )}
                              {saved && !unnamedSaved && (
                                <span className="text-xs font-bold uppercase px-1.5 py-0.5 rounded bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
                                  {t.savedBadge}
                                </span>
                              )}
                              {unnamedSaved && (
                                <span className="text-xs font-bold uppercase px-1.5 py-0.5 rounded bg-amber-500/10 text-amber-300 border border-amber-500/25">
                                  {t.unnamedBadge}
                                </span>
                              )}
                            </div>
                            <div className="flex items-center space-x-2 text-xs text-slate-400 font-mono mt-0.5">
                              <span>{formatDeviceId(item.id)}</span>
                              <span>•</span>
                              <span className="font-sans text-xs text-slate-400">
                                {formatDate(item.lastConnected)}
                              </span>
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center space-x-2 flex-shrink-0">
                          {!saved ? (
                            <button
                              onClick={() => openNewForm(item.id, resolvedOs)}
                              className="px-3 py-2 bg-slate-900 hover:bg-slate-800 border border-slate-700/80 text-slate-200 rounded-xl text-xs font-bold transition-all"
                            >
                              {t.saveFromRecentBtn}
                            </button>
                          ) : unnamedSaved ? (
                            <button
                              onClick={() => openEditForm(saved)}
                              className="px-3 py-2 bg-slate-900 hover:bg-slate-800 border border-amber-500/35 text-amber-300 rounded-xl text-xs font-bold flex items-center space-x-1 transition-all"
                            >
                              <Pencil className="w-3 h-3" />
                              <span>{t.renameContactBtn}</span>
                            </button>
                          ) : null}
                          <button
                            onClick={() => onConnect(item.id)}
                            className="px-3.5 py-2 bg-gradient-to-r from-amber-500 to-orange-600 hover:from-amber-400 hover:to-orange-500 text-slate-950 rounded-xl text-xs font-black flex items-center space-x-1 shadow-md shadow-amber-500/15 transition-all"
                          >
                            <span>{t.connectQuickBtn}</span>
                            <ArrowRight className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })
                )
              ) : filteredContacts.length === 0 ? (
                <div className="py-16 text-center">
                  <Users className="w-10 h-10 text-slate-700 mx-auto mb-3" />
                  <p className="text-xs text-slate-400 mb-4">
                    {activeTab === 'favorites' ? t.emptyFavorites : t.emptyContacts}
                  </p>
                  {activeTab === 'all' && !searchQuery && selectedTags.length === 0 && (
                    <button
                      onClick={() => openNewForm('', '')}
                      className="inline-flex items-center space-x-1.5 px-4 py-2 bg-amber-500 hover:bg-amber-400 text-slate-950 font-black rounded-xl text-xs transition-all"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>{t.addContactTitle}</span>
                    </button>
                  )}
                </div>
              ) : (
                filteredContacts.map((contact) => {
                  const status = getStatusInfo(contact.id);
                  const resolvedOs = status.os || contact.os || '';
                  const unnamed = isUnnamedAutoContact(contact);
                  return (
                    <div
                      key={contact.id}
                      className="bg-slate-950/90 border border-slate-800/90 hover:border-amber-500/40 rounded-2xl p-4 flex items-center justify-between gap-4 transition-all group"
                    >
                      <div className="flex items-start space-x-3.5 min-w-0">
                        <div className="relative flex-shrink-0 mt-0.5">
                          <div className="w-11 h-11 rounded-xl bg-gradient-to-tr from-amber-500/15 to-indigo-500/20 border border-slate-700/80 flex items-center justify-center text-white font-black text-xs tracking-wide">
                            {unnamed ? '#' : contact.alias.slice(0, 2).toUpperCase()}
                          </div>
                          <span
                            title={status.online ? t.onlineLabel : t.offlineLabel}
                            className={`absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full border-2 border-slate-950 ${
                              status.online ? 'bg-emerald-400 animate-pulse' : 'bg-slate-600'
                            }`}
                          />
                        </div>

                        <div className="min-w-0">
                          <div className="flex items-center space-x-2 flex-wrap gap-y-1">
                            <span className={`text-sm font-bold text-white truncate ${unnamed ? 'font-mono tracking-wider text-amber-300' : ''}`}>
                              {unnamed ? formatDeviceId(contact.id) : contact.alias}
                            </span>
                            {unnamed && (
                              <button
                                type="button"
                                onClick={() => openEditForm(contact)}
                                className="inline-flex items-center space-x-1 text-xs font-bold px-2 py-0.5 rounded-full bg-amber-500/10 hover:bg-amber-500/20 text-amber-300 border border-amber-500/30 transition-colors"
                                title={t.editContactTitle}
                              >
                                <Pencil className="w-2.5 h-2.5" />
                                <span>{t.unnamedBadge}</span>
                              </button>
                            )}
                            <OsBadge os={resolvedOs} />
                            <span
                              className={`text-xs font-semibold px-2 py-0.5 rounded-full border ${
                                status.online
                                  ? 'bg-emerald-950/60 border-emerald-800/60 text-emerald-400'
                                  : 'bg-slate-900 border-slate-800 text-slate-400'
                              }`}
                            >
                              {status.online ? t.onlineLabel : t.offlineLabel}
                            </span>
                            {status.requiresPassword && (
                              <span
                                title={t.requiresPasswordTooltip}
                                className="inline-flex items-center text-amber-400/90"
                              >
                                <Key className="w-3.5 h-3.5" />
                              </span>
                            )}
                          </div>

                          <div className="flex items-center space-x-2 flex-wrap text-xs font-mono mt-0.5">
                            {unnamed ? (
                              contact.lastConnected && (
                                <span className="font-sans text-xs text-slate-400">
                                  {formatDate(contact.lastConnected)}
                                </span>
                              )
                            ) : (
                              <span className="font-bold text-amber-400/90 tracking-wider">
                                {formatDeviceId(contact.id)}
                              </span>
                            )}
                            {contact.deviceName && (
                              <>
                                {(!unnamed || contact.lastConnected) && <span className="text-slate-600">•</span>}
                                <span className="text-xs text-slate-400 truncate max-w-[200px]">
                                  {contact.deviceName}
                                </span>
                              </>
                            )}
                          </div>

                          {contact.note && (
                            <p className="text-xs text-slate-400 mt-1 truncate max-w-md">
                              {contact.note}
                            </p>
                          )}

                          {contact.tags.length > 0 && (
                            <div className="flex items-center flex-wrap gap-1.5 mt-2">
                              {contact.tags.map((tag) => (
                                <span
                                  key={tag}
                                  className="inline-flex items-center space-x-1.5 text-xs font-semibold px-2 py-0.5 rounded-md bg-slate-900 text-slate-300 border border-slate-800"
                                >
                                  <span className={`w-1.5 h-1.5 rounded-full ${getTagDotColor(tag)}`} />
                                  <span>{tag}</span>
                                </span>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center space-x-1.5 flex-shrink-0">
                        <button
                          onClick={() => onToggleFavorite(contact.id)}
                          className={`p-2 rounded-xl border transition-all ${
                            contact.favorite
                              ? 'bg-amber-500/10 border-amber-500/30 text-amber-400'
                              : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-amber-300'
                          }`}
                          title={t.favoriteLabel}
                          aria-label={t.favoriteLabel}
                          aria-pressed={contact.favorite}
                        >
                          <Star className={`w-3.5 h-3.5 ${contact.favorite ? 'fill-current' : ''}`} />
                        </button>

                        <button
                          onClick={() => openEditForm(contact)}
                          className="p-2 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-800 text-slate-400 hover:text-white transition-all"
                          title={t.editContactTitle}
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>

                        <button
                          onClick={() => runContactAction(onDeleteContact, contact.id)}
                          className="p-2 rounded-xl bg-slate-900 hover:bg-red-950/60 border border-slate-800 hover:border-red-800/60 text-slate-400 hover:text-red-400 transition-all"
                          title={t.deleteContactBtn}
                          aria-label={t.deleteContactBtn}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>

                        <button
                          onClick={() => onConnect(contact.id)}
                          className="ml-1 px-3.5 py-2 bg-gradient-to-r from-amber-500 to-orange-600 hover:from-amber-400 hover:to-orange-500 text-slate-950 rounded-xl text-xs font-black flex items-center space-x-1 shadow-md shadow-amber-500/20 transition-all"
                        >
                          <span>{t.connectQuickBtn}</span>
                          <ArrowRight className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </>
        )}

        {/* Privacy Footer */}
        <div className="px-6 py-3 bg-slate-950/80 border-t border-slate-800/80 flex items-center space-x-2 text-xs text-slate-400">
          <Lock className="w-3.5 h-3.5 text-emerald-500 flex-shrink-0" />
          <span>{t.contactsPrivacyNote}</span>
        </div>
      </div>
    </div>
  );
}
