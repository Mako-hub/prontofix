import React, { useState, useEffect, useRef, useCallback, useId } from 'react';
import {
  Zap, Share2, Shield, Settings,
  PhoneOff, Copy, Check, ArrowRight, Play,
  Volume2, Info, Globe, Users, RefreshCw,
  Monitor, MonitorDot, MonitorOff, Headphones, HelpCircle
} from 'lucide-react';
import { translations } from './translations';
import { hasCryptoSubtle } from './identity';
import {
  formatDeviceId,
  loadContacts, saveContacts, loadRecents, saveRecents,
  loadTrash, saveTrash, upsertUsedContact
} from './contacts';
import ContactsModal from './ContactsModal';
import SessionPanels, { SessionPanelToggles } from './SessionPanels';
import Dialog from './Dialog';
import useRemoteSession, { normalizeServerUrl } from './useRemoteSession';

const PREFERENCES_KEY = 'prontofix_preferences_v1';
const BUILD_DEFAULT_SERVER_URL = normalizeServerUrl(
  import.meta.env.VITE_SIGNALING_URL ?? 'https://prontofix.onrender.com'
);

function loadPreferences() {
  try {
    const parsed = JSON.parse(localStorage.getItem(PREFERENCES_KEY) || '{}');
    const savedServer = typeof parsed.serverUrl === 'string' ? normalizeServerUrl(parsed.serverUrl) : null;
    return {
      language: ['auto', 'es', 'en', 'de', 'it'].includes(parsed.language) ? parsed.language : 'auto',
      qualityMode: ['ultra', 'balanced', 'fast'].includes(parsed.qualityMode) ? parsed.qualityMode : 'ultra',
      audioEnabled: typeof parsed.audioEnabled === 'boolean' ? parsed.audioEnabled : true,
      serverUrl: savedServer !== null ? savedServer : BUILD_DEFAULT_SERVER_URL,
      hasSavedServerUrl: typeof parsed.serverUrl === 'string'
    };
  } catch {
    return {
      language: 'auto',
      qualityMode: 'ultra',
      audioEnabled: true,
      serverUrl: BUILD_DEFAULT_SERVER_URL,
      hasSavedServerUrl: false
    };
  }
}

function ProntoFixMark({ className = 'w-10 h-10', idPrefix = 'hdr' }) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" className={className} aria-hidden="true">
      <defs>
        <linearGradient id={`${idPrefix}-bg`} x1="0" y1="0" x2="0.35" y2="1">
          <stop offset="0%" stopColor="#151c2c" />
          <stop offset="100%" stopColor="#080c14" />
        </linearGradient>
        <linearGradient id={`${idPrefix}-amber`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#fbbf24" />
          <stop offset="55%" stopColor="#f59e0b" />
          <stop offset="100%" stopColor="#d97706" />
        </linearGradient>
      </defs>
      <rect x="20" y="20" width="472" height="472" rx="112" fill={`url(#${idPrefix}-bg)`} />
      <rect x="23" y="23" width="466" height="466" rx="109" fill="none" stroke="#28354d" strokeWidth="8" />
      <path
        d="M 156 120 L 292 120 A 88 88 0 0 1 292 296 L 248 296 Q 236 296 236 284 L 236 248 Q 236 236 248 236 L 290 236 A 28 28 0 0 0 290 180 L 214 180 Q 206 180 206 188 L 206 378 Q 206 392 192 392 L 156 392 Q 142 392 142 378 L 142 134 Q 142 120 156 120 Z"
        fill={`url(#${idPrefix}-amber)`}
      />
      <rect x="236" y="338" width="136" height="54" rx="13" fill="#f8fafc" />
    </svg>
  );
}

function getVideoNormalizedCoords(videoEl, clientX, clientY) {
  if (!videoEl || !videoEl.videoWidth || !videoEl.videoHeight) return null;
  const rect = videoEl.getBoundingClientRect();
  if (!rect.width || !rect.height) return null;
  const videoRatio = videoEl.videoWidth / videoEl.videoHeight;
  const boxRatio = rect.width / rect.height;
  let renderWidth;
  let renderHeight;
  let offsetX;
  let offsetY;
  if (boxRatio > videoRatio) {
    renderHeight = rect.height;
    renderWidth = renderHeight * videoRatio;
    offsetX = (rect.width - renderWidth) / 2;
    offsetY = 0;
  } else {
    renderWidth = rect.width;
    renderHeight = renderWidth / videoRatio;
    offsetX = 0;
    offsetY = (rect.height - renderHeight) / 2;
  }
  const x = (clientX - rect.left - offsetX) / renderWidth;
  const y = (clientY - rect.top - offsetY) / renderHeight;
  if (x < 0 || x > 1 || y < 0 || y > 1) return null;
  return { x: Math.min(1, Math.max(0, x)), y: Math.min(1, Math.max(0, y)) };
}

export function getHostStatus({ pendingViewerId, rtcState, hostViewerLeft, hostControlEnabled }) {
  if (pendingViewerId) return { kind: 'request', control: false };
  if (rtcState === 'capturing') return { kind: 'choosing', control: false };
  if (rtcState === 'connected') return { kind: 'connected', control: Boolean(hostControlEnabled) };
  if (rtcState === 'disconnected') return { kind: 'reconnecting', control: false };
  if (rtcState === 'connecting') return { kind: 'connecting', control: false };
  if (hostViewerLeft) return { kind: 'left', control: false };
  return { kind: 'waiting', control: false };
}

function hostStatusLabel(status, t) {
  switch (status.kind) {
    case 'request':
      return { title: t.hostStatusRequestTitle, desc: t.hostStatusRequestDesc, icon: <Headphones className="w-8 h-8 text-amber-400" /> };
    case 'choosing':
      return { title: t.hostStatusChoosingTitle, desc: t.hostStatusChoosingDesc, icon: <MonitorDot className="w-8 h-8 text-amber-400 animate-pulse" /> };
    case 'connected':
      return {
        title: t.hostStatusConnectedTitle,
        desc: status.control ? t.hostStatusConnectedControlDesc : t.hostStatusConnectedDesc,
        icon: <MonitorDot className="w-8 h-8 text-emerald-400 animate-pulse" />
      };
    case 'reconnecting':
      return { title: t.hostStatusReconnectingTitle, desc: t.hostStatusReconnectingDesc, icon: <RefreshCw className="w-8 h-8 text-amber-400 animate-spin" /> };
    case 'connecting':
      return { title: t.hostStatusConnectingTitle, desc: t.hostStatusConnectingDesc, icon: <RefreshCw className="w-8 h-8 text-amber-400 animate-spin" /> };
    case 'left':
      return { title: t.hostStatusLeftTitle, desc: t.hostStatusLeftDesc, icon: <MonitorOff className="w-8 h-8 text-slate-400" /> };
    default:
      return { title: t.hostStatusWaitingTitle, desc: t.hostStatusWaitingDesc, icon: <Monitor className="w-8 h-8 text-slate-400" /> };
  }
}

export default function App() {
  const initialPreferences = useRef(loadPreferences());
  const [password, setPassword] = useState('');
  const [permanentPassword, setPermanentPassword] = useState('');
  const [inputRoomId, setInputRoomId] = useState('');
  const [inputPassword, setInputPassword] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [copied, setCopied] = useState(false);
  const [openPanel, setOpenPanel] = useState(null);
  const [waitSeconds, setWaitSeconds] = useState(0);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [aboutOpen, setAboutOpen] = useState(false);
  const [contactsOpen, setContactsOpen] = useState(false);
  const [contacts, setContacts] = useState(() => loadContacts());
  const [recents, setRecents] = useState(() => loadRecents());
  const [trash, setTrash] = useState(() => loadTrash());
  const [onlineStatuses, setOnlineStatuses] = useState({});
  const [qualityMode, setQualityMode] = useState(initialPreferences.current.qualityMode);
  const [audioEnabled, setAudioEnabled] = useState(initialPreferences.current.audioEnabled);
  const [language, setLanguage] = useState(initialPreferences.current.language);
  const [serverUrl, setServerUrl] = useState(initialPreferences.current.serverUrl);
  const [serverUrlDraft, setServerUrlDraft] = useState(initialPreferences.current.serverUrl);
  const [serverTestState, setServerTestState] = useState({ status: 'idle', message: '' });
  const [appVersion, setAppVersion] = useState('1.0.2');
  const [linkedTicket, setLinkedTicket] = useState('');
  const contactsRef = useRef(contacts);
  const recentsRef = useRef(recents);
  const trashRef = useRef(trash);
  const copyTimerRef = useRef(null);
  const homeCodeId = useId();
  const homePasswordId = useId();
  const hostPinId = useId();
  const settingsPinId = useId();
  const qualityId = useId();
  const audioId = useId();
  const stageRef = useRef(null);
  const viewerContainerRef = useRef(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [captureSources, setCaptureSources] = useState(null);
  useEffect(() => {
    const el = viewerContainerRef.current;
    if (!el) return;
    const handler = () => setIsFullscreen(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', handler);
    return () => document.removeEventListener('fullscreenchange', handler);
  }, []);
  const lastMoveSentRef = useRef(0);

  const activeLang = language !== 'auto'
    ? language
    : (() => {
        const short = (navigator.language || navigator.userLanguage || 'es').slice(0, 2).toLowerCase();
        return translations[short] ? short : 'es';
      })();
  const t = translations[activeLang] || translations.es;

  useEffect(() => {
    try {
      localStorage.setItem(PREFERENCES_KEY, JSON.stringify({ language, qualityMode, audioEnabled, serverUrl }));
    } catch (error) {
      console.error('Unable to persist preferences:', error);
    }
    document.documentElement.lang = activeLang;
  }, [language, qualityMode, audioEnabled, serverUrl, activeLang]);

  useEffect(() => {
    const applyDeepLink = payload => {
      if (!payload || !/^\d{9}$/.test(payload.roomId || '')) return;
      const formatted = `${payload.roomId.slice(0, 3)} ${payload.roomId.slice(3, 6)} ${payload.roomId.slice(6)}`;
      setInputRoomId(formatted);
      setLinkedTicket(payload.ticket || '');
      setContactsOpen(false);
      setSettingsOpen(false);
      setAboutOpen(false);
      setErrorMsg('');
    };

    window.prontofixDesktop?.app?.getVersion().then(version => {
      if (version) setAppVersion(version);
    }).catch(() => {});
    window.prontofixDesktop?.app?.consumeDeepLink?.().then(applyDeepLink).catch(() => {});
    const unsubscribeDeepLink = window.prontofixDesktop?.app?.onDeepLink?.(applyDeepLink);

    try {
      const params = new URLSearchParams(window.location.search);
      const qConnect = (params.get('connect') || '').replace(/\D/g, '');
      const qTicket = (params.get('ticket') || '').trim();
      if (qConnect.length === 9) {
        applyDeepLink({
          roomId: qConnect,
          ticket: /^[A-Za-z0-9_-]{1,32}$/.test(qTicket) ? qTicket : ''
        });
      }
    } catch {
      /* ignore */
    }

    if (!initialPreferences.current.hasSavedServerUrl) {
      window.prontofixDesktop?.app?.getConfig?.().then(cfg => {
        const envUrl = normalizeServerUrl(cfg?.defaultServerUrl || '');
        if (envUrl) {
          setServerUrl(envUrl);
          setServerUrlDraft(envUrl);
        }
      }).catch(() => {});
    }
    return () => {
      clearTimeout(copyTimerRef.current);
      if (typeof unsubscribeDeepLink === 'function') unsubscribeDeepLink();
    };
  }, []);

  const commitContacts = useCallback(next => {
    const saved = saveContacts(next);
    contactsRef.current = saved;
    setContacts(saved);
    return saved;
  }, []);
  const commitRecents = useCallback(next => {
    const saved = saveRecents(next);
    recentsRef.current = saved;
    setRecents(saved);
    return saved;
  }, []);
  const commitTrash = useCallback(next => {
    const saved = saveTrash(next);
    trashRef.current = saved;
    setTrash(saved);
    return saved;
  }, []);

  const recordConnectionHistory = useCallback((connectedRoomId, remoteOs = '') => {
    if (!/^\d{9}$/.test(connectedRoomId || '')) return;
    const now = Date.now();
    const previousRecent = recentsRef.current.find(item => item.id === connectedRoomId);
    const resolvedOs = remoteOs || previousRecent?.os || '';
    commitRecents([
      { id: connectedRoomId, os: resolvedOs, lastConnected: now },
      ...recentsRef.current.filter(item => item.id !== connectedRoomId)
    ]);
    commitContacts(upsertUsedContact(contactsRef.current, {
      id: connectedRoomId,
      os: resolvedOs,
      timestamp: now
    }));
  }, [commitContacts, commitRecents]);

  const clearSessionUi = useCallback(() => {
    setOpenPanel(null);
    setInputPassword('');
  }, []);

  const session = useRemoteSession({
    serverUrl,
    password,
    permanentPassword,
    inputRoomId,
    inputPassword,
    qualityMode,
    audioEnabled,
    t,
    setErrorMsg,
    onHistory: recordConnectionHistory,
    onDisconnect: () => setOnlineStatuses({}),
    onSessionReset: clearSessionUi
  });
  const {
    socket, socketConnected, activeServerOrigin, isLocalOnly, mode, roomId, isPermanentId, hostStarting,
    joinStarting, pendingViewerId, pendingViewerRoomId, pendingViewerOs, hostViewerLeft, rtcState, dataChannelOpen, messages,
    transfers, playbackBlocked, localControlSupported, localControlBlocked, hostControlEnabled,
    hostControlPending, controlRequestPending, remoteControlSupported,
    remoteControlGranted, remoteControlRequested, remoteControlActive,
    localVideoRef, remoteVideoRef, hostSession, connectToSession, resetSession,
    acceptViewer, rejectViewer, enableHostControl, disableHostControl,
    rejectControlRequest, toggleRemoteControl, sendRemoteInput,
    regenerateDeviceId, sendChat, sendFile, playRemote
  } = session;

  useEffect(() => {
    if (rtcState !== 'signaling') {
      setWaitSeconds(0);
      return undefined;
    }
    const timer = setInterval(() => setWaitSeconds(s => s + 1), 1000);
    return () => clearInterval(timer);
  }, [rtcState]);

  useEffect(() => {
    if (mode !== 'viewer' || !remoteControlActive) return undefined;
    const el = stageRef.current;
    if (!el) return undefined;
    const isTypingTarget = target => {
      if (!target || !(target instanceof HTMLElement)) return false;
      const tag = target.tagName;
      return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
    };
    const onKeyDown = e => {
      if (isTypingTarget(e.target)) return;
      if (e.ctrlKey && e.shiftKey && e.key === 'F12') {
        e.preventDefault();
        sendRemoteInput({ kind: 'release' });
        (document.querySelector('header button') || document.body).focus?.();
        return;
      }
      e.preventDefault();
      sendRemoteInput({ kind: 'keydown', key: e.key, code: e.code });
    };
    const onKeyUp = e => {
      if (isTypingTarget(e.target)) return;
      if (e.ctrlKey && e.shiftKey && e.key === 'F12') return;
      e.preventDefault();
      sendRemoteInput({ kind: 'keyup', key: e.key, code: e.code });
    };
    const onBlur = () => {
      sendRemoteInput({ kind: 'release' });
    };
    el.addEventListener('keydown', onKeyDown);
    el.addEventListener('keyup', onKeyUp);
    el.addEventListener('blur', onBlur);
    el.focus();
    return () => {
      el.removeEventListener('keydown', onKeyDown);
      el.removeEventListener('keyup', onKeyUp);
      el.removeEventListener('blur', onBlur);
    };
  }, [mode, remoteControlActive, sendRemoteInput]);

  useEffect(() => {
    const el = stageRef.current;
    if (!el || mode !== 'viewer' || !remoteControlActive) return undefined;
    const onWheel = e => {
      const coords = getVideoNormalizedCoords(remoteVideoRef.current, e.clientX, e.clientY);
      if (!coords) return;
      e.preventDefault();
      sendRemoteInput({ kind: 'wheel', dx: e.deltaX, dy: e.deltaY });
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [mode, remoteControlActive, remoteVideoRef, sendRemoteInput]);

  const handleVideoMouseMove = e => {
    if (!remoteControlActive) return;
    const now = performance.now();
    if (now - lastMoveSentRef.current < 16) return;
    const coords = getVideoNormalizedCoords(remoteVideoRef.current, e.clientX, e.clientY);
    if (!coords) return;
    lastMoveSentRef.current = now;
    sendRemoteInput({ kind: 'move', x: coords.x, y: coords.y });
  };

  const handleVideoMouseDown = e => {
    if (!remoteControlActive) return;
    const coords = getVideoNormalizedCoords(remoteVideoRef.current, e.clientX, e.clientY);
    if (!coords) return;
    e.preventDefault();
    stageRef.current?.focus();
    sendRemoteInput({ kind: 'move', x: coords.x, y: coords.y });
    sendRemoteInput({ kind: 'down', button: e.button });
  };

  const handleVideoMouseUp = e => {
    if (!remoteControlActive) return;
    e.preventDefault();
    sendRemoteInput({ kind: 'up', button: e.button });
  };

  useEffect(() => {
    if (!socket) return undefined;
    const handleStatus = ({ statuses }) => {
      if (!statuses || typeof statuses !== 'object') return;
      setOnlineStatuses(previous => ({ ...previous, ...statuses }));
      let changed = false;
      const updated = contactsRef.current.map(contact => {
        const detected = statuses[contact.id]?.os;
        if (!contact.os && detected) {
          changed = true;
          return { ...contact, os: detected };
        }
        return contact;
      });
      if (changed) commitContacts(updated);
    };
    socket.on('online-status', handleStatus);
    return () => { socket.off('online-status', handleStatus); };
  }, [socket, commitContacts]);

  useEffect(() => {
    if (!contactsOpen || !socket) return undefined;
    setOnlineStatuses({});
    const query = () => {
      if (!socket.connected) return;
      const ids = [...new Set([...contactsRef.current.map(c => c.id), ...recentsRef.current.map(r => r.id)])];
      for (let offset = 0; offset < ids.length; offset += 50) {
        socket.emit('check-online-status', { requestId: `${Date.now()}-${offset}`, roomIds: ids.slice(offset, offset + 50) });
      }
    };
    query();
    const interval = setInterval(query, 8000);
    return () => clearInterval(interval);
  }, [contactsOpen, contacts, recents, socket]);

  const handleSaveContact = (contact, originalId) => {
    try {
      const duplicate = contactsRef.current.find(item => item.id === contact.id && item.id !== originalId);
      if (duplicate) return { ok: false, code: 'duplicateContact' };
      const existing = contactsRef.current.find(item => item.id === originalId || item.id === contact.id);
      const merged = {
        ...contact,
        autoSaved: false,
        lastConnected: existing?.lastConnected || contact.lastConnected || null,
        createdAt: existing?.createdAt || contact.createdAt
      };
      commitContacts([merged, ...contactsRef.current.filter(item => item.id !== contact.id && item.id !== originalId)]);
      if (originalId && originalId !== contact.id) {
        const migrated = recentsRef.current.map(item => item.id === originalId ? { ...item, id: contact.id } : item);
        const unique = [...new Map(migrated.map(item => [item.id, item])).values()];
        commitRecents(unique);
      }
      return { ok: true };
    } catch {
      return { ok: false, code: 'storageError' };
    }
  };

  const handleDeleteContact = id => {
    try {
      const target = contactsRef.current.find(item => item.id === id);
      if (!target) return { ok: true };
      if (trashRef.current.length >= 100) return { ok: false, code: 'trashFull' };
      commitTrash([{ ...target, deletedAt: Date.now() }, ...trashRef.current.filter(item => item.id !== id)]);
      commitContacts(contactsRef.current.filter(item => item.id !== id));
      return { ok: true };
    } catch {
      return { ok: false, code: 'storageError' };
    }
  };

  const handleRestoreContact = id => {
    try {
      const target = trashRef.current.find(item => item.id === id);
      if (!target) return { ok: true };
      if (contactsRef.current.some(item => item.id === id)) return { ok: false, code: 'duplicateContact' };
      commitContacts([{ ...target, deletedAt: null }, ...contactsRef.current]);
      commitTrash(trashRef.current.filter(item => item.id !== id));
      return { ok: true };
    } catch {
      return { ok: false, code: 'storageError' };
    }
  };

  const handleDeleteForever = id => {
    try {
      commitTrash(trashRef.current.filter(item => item.id !== id));
      return { ok: true };
    } catch {
      return { ok: false, code: 'storageError' };
    }
  };

  const handleEmptyTrash = () => {
    try {
      commitTrash([]);
      return { ok: true };
    } catch {
      return { ok: false, code: 'storageError' };
    }
  };

  const handleToggleFavorite = id => {
    try {
      commitContacts(contactsRef.current.map(item => item.id === id ? { ...item, favorite: !item.favorite } : item));
      return { ok: true };
    } catch {
      return { ok: false, code: 'storageError' };
    }
  };

  const handleImportContacts = importedList => {
    try {
      const map = new Map(contactsRef.current.map(item => [item.id, item]));
      let added = 0;
      let updated = 0;
      let skipped = 0;
      for (const item of importedList) {
        if (map.has(item.id)) {
          const existing = map.get(item.id);
          map.set(item.id, {
            ...existing,
            ...item,
            createdAt: existing.createdAt,
            lastConnected: existing.lastConnected || item.lastConnected || null
          });
          updated += 1;
        } else if (map.size < 500) {
          map.set(item.id, item);
          added += 1;
        } else {
          skipped += 1;
        }
      }
      commitContacts([...map.values()]);
      return { ok: added + updated > 0, added, updated, skipped };
    } catch {
      return { ok: false, code: 'storageError' };
    }
  };

  const handleConnectFromContact = targetId => {
    setInputRoomId(targetId);
    setContactsOpen(false);
    connectToSession(targetId);
  };

  const copyCode = async () => {
    try {
      await navigator.clipboard.writeText(roomId);
      setCopied(true);
      clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => setCopied(false), 2000);
    } catch {
      setErrorMsg(t.copyFailed);
    }
  };

  const togglePanel = panel => setOpenPanel(current => (current === panel ? null : panel));
  const panelProps = {
    t,
    openPanel,
    onClose: () => setOpenPanel(null),
    dataChannelOpen,
    messages,
    transfers,
    onSendChat: sendChat,
    onSendFile: sendFile
  };

  const activeServerHost = (() => {
    try { return new URL(activeServerOrigin).host; } catch { return ''; }
  })();

  const openSettings = () => {
    setServerUrlDraft(serverUrl);
    setServerTestState({ status: 'idle', message: '' });
    setSettingsOpen(true);
  };

  const testServerConnection = async () => {
    const raw = serverUrlDraft.trim();
    if (!raw) {
      setServerTestState({ status: 'ok', message: t.localOnlyBadge });
      return;
    }
    const normalized = normalizeServerUrl(raw);
    if (!normalized) {
      setServerTestState({ status: 'error', message: t.serverInvalidUrl });
      return;
    }
    setServerTestState({ status: 'testing', message: t.serverTesting });
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 7000);
      const res = await fetch(`${normalized}/health`, { cache: 'no-store', signal: controller.signal });
      clearTimeout(timer);
      if (!res.ok) throw new Error(`HTTP_${res.status}`);
      const data = await res.json();
      if (!data?.ok) throw new Error('BAD_HEALTH');
      setServerTestState({
        status: 'ok',
        message: data.hasTurn ? t.serverTestOkTurn : t.serverTestOk
      });
    } catch {
      setServerTestState({ status: 'error', message: t.serverTestFail });
    }
  };

  const saveSettings = () => {
    const raw = serverUrlDraft.trim();
    if (raw && !normalizeServerUrl(raw)) {
      setServerTestState({ status: 'error', message: t.serverInvalidUrl });
      return;
    }
    const nextUrl = raw ? normalizeServerUrl(raw) : '';
    setServerUrl(nextUrl);
    setServerUrlDraft(nextUrl);
    setSettingsOpen(false);
  };

  const connectionText = rtcState === 'connected'
    ? t.statusConnected
    : rtcState === 'failed'
      ? t.statusConnectionFailed
      : t.statusConnecting;

  const hostStatus = getHostStatus({ pendingViewerId, rtcState, hostViewerLeft, hostControlEnabled });
  const { title: hostStatusTitle, desc: hostStatusDesc, icon: hostStatusIcon } = hostStatusLabel(hostStatus, t);

  useEffect(() => {
    if (pendingViewerId) {
      window.prontofixDesktop?.app?.notifyRequest?.(t.hostStatusRequestTitle, t.hostStatusRequestDesc);
    } else {
      window.prontofixDesktop?.app?.dismissNotification?.();
    }
  }, [pendingViewerId, t.hostStatusRequestTitle, t.hostStatusRequestDesc]);

  useEffect(() => {
    const onKeyDown = (e) => {
      if (e.key !== 'Escape') return;
      if (settingsOpen) { setSettingsOpen(false); return; }
      if (aboutOpen) { setAboutOpen(false); return; }
      if (captureSources) { setCaptureSources(null); return; }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [settingsOpen, aboutOpen, captureSources]);

  useEffect(() => {
    const unsub = window.prontofixDesktop?.app?.onCaptureSources?.((payload) => {
      if (payload && typeof payload.requestId === 'string' && Array.isArray(payload.sources)) {
        setCaptureSources(payload);
      }
    });
    return () => { if (typeof unsub === 'function') unsub(); };
  }, []);

  return (
    <div className="min-h-screen bg-[#07090e] text-slate-100 flex flex-col justify-between selection:bg-amber-500 selection:text-slate-950 font-sans relative overflow-hidden">
      <div className="absolute top-[-15%] left-[10%] w-[600px] h-[600px] bg-amber-600/10 rounded-full blur-[160px] pointer-events-none"></div>
      <div className="absolute bottom-[-15%] right-[10%] w-[600px] h-[600px] bg-indigo-600/10 rounded-full blur-[160px] pointer-events-none"></div>

      <header className="border-b border-slate-800/80 bg-slate-900/40 backdrop-blur-md sticky top-0 z-50 px-8 py-4 flex items-center justify-between">
        <div className="flex items-center space-x-3 group">
          <div className="w-10 h-10 rounded-xl shadow-lg shadow-amber-500/15 group-hover:scale-105 transition-transform">
            <ProntoFixMark className="w-10 h-10" idPrefix="hdr" />
          </div>
          <div>
            <div className="flex items-center space-x-2">
              <span className="text-lg font-black tracking-tight text-white">ProntoFix</span>
              <span className="text-xs font-mono uppercase bg-amber-500/10 text-amber-400 border border-amber-500/20 px-2 py-0.5 rounded font-bold">Direct</span>
            </div>
            <p className="text-xs text-slate-400">{t.tagline}</p>
          </div>
        </div>

        <div className="flex items-center space-x-4">
          <button
            onClick={openSettings}
            className={`hidden sm:flex items-center space-x-2 px-3 py-1.5 rounded-xl text-xs font-medium shadow-inner border transition-colors ${
              !socketConnected
                ? 'bg-red-950/40 border-red-800/50 text-red-300 hover:border-red-500/70'
                : isLocalOnly
                  ? 'bg-amber-950/40 border-amber-700/50 text-amber-300 hover:border-amber-500/70'
                  : 'bg-emerald-950/40 border-emerald-800/40 text-emerald-400 hover:border-emerald-500/60'
            }`}
            title={activeServerOrigin}
          >
            <span className={`w-2 h-2 rounded-full ${!socketConnected ? 'bg-red-500' : isLocalOnly ? 'bg-amber-400' : 'bg-emerald-400 animate-pulse'}`}></span>
            <span>
              {!socketConnected
                ? t.statusDisconnected
                : isLocalOnly
                  ? t.localOnlyBadge
                  : `${t.wanConnectedPrefix} ${activeServerHost}`}
            </span>
          </button>

          <button onClick={() => setContactsOpen(true)} className="px-3 py-2.5 bg-slate-900 hover:bg-slate-800 border border-slate-800 hover:border-amber-500/40 rounded-xl text-slate-300 hover:text-white transition-all shadow-sm flex items-center space-x-2 group relative" title={t.contactsTitle}>
            <Users className="w-4 h-4 text-amber-400 group-hover:scale-110 transition-transform duration-300" />
            <span className="hidden md:inline text-xs font-bold">{t.contactsTitle}</span>
            {contacts.length > 0 && <span className="text-xs font-mono font-black bg-amber-500/15 text-amber-300 border border-amber-500/30 px-1.5 py-0.5 rounded-md">{contacts.length}</span>}
          </button>

          <button onClick={openSettings} className="p-2.5 bg-slate-900 hover:bg-slate-800 border border-slate-800 rounded-xl text-slate-300 hover:text-white transition-all shadow-sm group" title={t.settingsTitle}>
            <Settings className="w-4 h-4 group-hover:rotate-90 transition-transform duration-300" />
          </button>

          <button onClick={() => setAboutOpen(true)} className="p-2.5 bg-slate-900 hover:bg-slate-800 border border-slate-800 rounded-xl text-slate-300 hover:text-white transition-all shadow-sm group" title={t.aboutTitle}>
            <Info className="w-4 h-4 group-hover:scale-110 transition-transform duration-300" />
          </button>
        </div>
      </header>

      <main className={`flex-1 w-full mx-auto p-6 md:p-12 flex items-center justify-center z-10 ${mode === 'viewer' ? '' : 'max-w-5xl'}`}>
        {mode === 'home' && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-8 w-full items-stretch">
            <div className="bg-slate-900/60 border border-slate-800/90 rounded-3xl p-8 shadow-2xl backdrop-blur-xl flex flex-col justify-between hover:border-amber-500/40 transition-all duration-300 relative overflow-hidden group">
              <div className="absolute top-0 right-0 w-32 h-32 bg-amber-500/5 rounded-full blur-2xl group-hover:bg-amber-500/10 transition-all"></div>
              <div>
                <div className="flex items-center space-x-3.5 mb-6">
                  <div className="w-12 h-12 rounded-2xl bg-amber-500/10 border border-amber-500/20 flex items-center justify-center text-amber-400 shadow-inner"><Zap className="w-6 h-6" /></div>
                  <div><h2 className="text-lg font-bold text-white">{t.connectTitle}</h2><p className="text-xs text-slate-400">{t.connectDesc}</p></div>
                </div>
                <div className="space-y-4">
                  {linkedTicket && (
                    <div className="flex items-center justify-between px-3.5 py-2 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs">
                      <span className="font-mono font-bold text-amber-300 tracking-wider">TicketsFix · {linkedTicket}</span>
                      <button type="button" onClick={() => setLinkedTicket('')} className="text-slate-400 hover:text-white text-xs font-mono" aria-label={t.closeBtn}>✕</button>
                    </div>
                  )}
                  <div>
                    <label htmlFor={homeCodeId} className="block text-xs font-bold uppercase tracking-wider text-slate-300 mb-2">{t.codeLabel}</label>
                    <input id={homeCodeId} type="text" inputMode="numeric" maxLength={11} placeholder={t.codePlaceholder} value={inputRoomId} onChange={e => setInputRoomId(e.target.value.replace(/[^\d\s]/g, ''))} onKeyDown={e => { if (e.key === 'Enter') connectToSession(); }} className="w-full bg-slate-950 border border-slate-800 rounded-2xl px-4 py-3.5 font-mono text-lg font-bold text-amber-400 placeholder-slate-400 focus:outline-none focus:border-amber-500 focus:ring-2 focus:ring-amber-500/20 transition-all shadow-inner" />
                  </div>
                  <div>
                    <label htmlFor={homePasswordId} className="block text-xs font-bold uppercase tracking-wider text-slate-300 mb-2">{t.passwordLabel}</label>
                    <input id={homePasswordId} type="password" maxLength={128} placeholder="••••••••" value={inputPassword} onChange={e => setInputPassword(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') connectToSession(); }} className="w-full bg-slate-950 border border-slate-800 rounded-2xl px-4 py-3 text-sm text-slate-100 placeholder-slate-400 focus:outline-none focus:border-amber-500 focus:ring-2 focus:ring-amber-500/20 transition-all font-mono" />
                  </div>
                  {errorMsg && <div role="alert" className="p-3.5 bg-red-950/40 border border-red-800/60 rounded-2xl text-xs text-red-400 flex items-center space-x-2.5"><span className="w-2 h-2 rounded-full bg-red-500 animate-ping"></span><span>{errorMsg}</span></div>}
                </div>
              </div>
              <div className="mt-8 pt-6 border-t border-slate-800/80">
                <button onClick={() => connectToSession()} disabled={joinStarting || !socketConnected} className="w-full py-3.5 bg-gradient-to-r from-amber-500 to-orange-600 hover:from-amber-400 hover:to-orange-500 disabled:opacity-50 active:scale-[0.99] text-slate-950 font-black rounded-2xl shadow-lg shadow-amber-500/20 transition-all flex items-center justify-center space-x-2 text-sm cursor-pointer">
                  <span>{joinStarting ? t.statusConnecting : t.connectBtn}</span><ArrowRight className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="bg-slate-900/60 border border-slate-800/90 rounded-3xl p-8 shadow-2xl backdrop-blur-xl flex flex-col justify-between hover:border-indigo-500/40 transition-all duration-300 relative overflow-hidden group">
              <div className="absolute top-0 right-0 w-32 h-32 bg-indigo-500/5 rounded-full blur-2xl group-hover:bg-indigo-500/10 transition-all"></div>
              <div>
                <div className="flex items-center space-x-3.5 mb-6">
                  <div className="w-12 h-12 rounded-2xl bg-indigo-500/10 border border-indigo-500/20 flex items-center justify-center text-indigo-400 shadow-inner"><Share2 className="w-6 h-6" /></div>
                  <div><h2 className="text-lg font-bold text-white">{t.shareTitle}</h2><p className="text-xs text-slate-400">{t.shareDesc}</p></div>
                </div>
                <div className="space-y-5">
                  <div className="bg-slate-950 border border-slate-800 rounded-2xl p-5 text-center shadow-inner">
                    <span className="text-xs font-bold uppercase text-slate-400 block mb-1 tracking-wider">{t.myCodeLabel}</span>
                    <div className="text-4xl font-mono font-black text-white tracking-widest my-2 select-all drop-shadow">{formatDeviceId(roomId)}</div>
                    <button onClick={copyCode} className="mt-2 inline-flex items-center space-x-1.5 px-3.5 py-1.5 bg-slate-900 hover:bg-slate-800 text-slate-300 rounded-xl text-xs font-medium transition-colors border border-slate-700/60 shadow-sm">
                      {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}<span>{copied ? t.copiedText : t.copyBtn}</span>
                    </button>
                  </div>
                  <div>
                    <label htmlFor={hostPinId} className="block text-xs font-bold uppercase tracking-wider text-slate-300 mb-2">{t.sharePinLabel}</label>
                    <input id={hostPinId} type="password" maxLength={128} placeholder={t.sharePinPlaceholder} value={password} onChange={e => setPassword(e.target.value)} className="w-full bg-slate-950 border border-slate-800 rounded-2xl px-4 py-3 text-sm text-slate-100 placeholder-slate-400 focus:outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 transition-all font-mono" />
                  </div>
                </div>
              </div>
              <div className="mt-8 pt-6 border-t border-slate-800/80">
                <button onClick={hostSession} disabled={hostStarting || !socketConnected} className="w-full py-3.5 bg-gradient-to-r from-indigo-600 to-violet-600 hover:from-indigo-500 hover:to-violet-500 disabled:opacity-50 active:scale-[0.99] text-white font-bold rounded-2xl shadow-lg shadow-indigo-600/20 transition-all flex items-center justify-center space-x-2 text-sm cursor-pointer">
                  <span>{hostStarting ? t.statusConnecting : t.shareBtn}</span><Play className="w-4 h-4 fill-current" />
                </button>
              </div>
            </div>
          </div>
        )}

        {mode === 'host' && (
          <div className="max-w-md w-full bg-slate-900/80 border border-slate-800 rounded-3xl p-8 text-center shadow-2xl backdrop-blur-xl">
            <div className="w-16 h-16 rounded-2xl flex items-center justify-center mx-auto mb-5 shadow-lg">
              {hostStatusIcon}
            </div>
            <h2 className="text-2xl font-bold text-white mb-2">{hostStatusTitle}</h2>
            <p className="text-xs text-slate-400 mb-6 leading-relaxed">{hostStatusDesc}</p>
            {hostStatus.kind === 'request' && (
              <div role="alertdialog" aria-modal="true" className="mb-6 p-4 bg-amber-950/30 border border-amber-800/50 rounded-2xl text-left">
                <p className="text-xs text-amber-200 mb-3 font-medium">
                  {pendingViewerRoomId === ''
                    ? t.technicianUnidentified
                    : (contacts.find(c => c.id === pendingViewerRoomId)?.alias
                      ? `${contacts.find(c => c.id === pendingViewerRoomId).alias} · ${formatDeviceId(pendingViewerRoomId)}`
                      : `Equipo ${formatDeviceId(pendingViewerRoomId)}, ${t.notInContacts}`)}
                </p>
                <p className="text-xs text-slate-300 mb-3 leading-relaxed">
                  {t.controlDiffDesc}
                </p>
                <div className="flex space-x-2 mb-3">
                  <button onClick={() => acceptViewer(false)} className="flex-1 py-2.5 bg-emerald-700 hover:bg-emerald-600 text-white rounded-xl text-xs font-bold">{t.viewOnlyBtn}</button>
                  {localControlSupported && (
                    <button onClick={() => acceptViewer(true)} className="flex-1 py-2.5 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-xl text-xs font-bold">{t.viewAndControlBtn}</button>
                  )}
                  <button onClick={rejectViewer} className="flex-1 py-2.5 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-xl text-xs font-bold">{t.rejectViewer}</button>
                </div>
                <p className="text-xs text-amber-200/80 leading-relaxed">
                  {t.acceptHelpWarning}
                </p>
              </div>
            )}
            {controlRequestPending && (
              <div className="mb-5 p-4 bg-amber-950/40 border border-amber-600/60 rounded-2xl">
                <p className="text-xs text-amber-200 font-medium mb-3">{t.incomingControlRequest}</p>
                <div className="flex space-x-2">
                  <button onClick={enableHostControl} disabled={hostControlPending} className="flex-1 py-2 bg-emerald-700 hover:bg-emerald-600 disabled:opacity-50 text-white rounded-xl text-xs font-bold">{hostControlPending ? t.hostEnablingControl : t.allowControlBtn}</button>
                  <button onClick={rejectControlRequest} disabled={hostControlPending} className="flex-1 py-2 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-xl text-xs font-bold">{t.denyControlBtn}</button>
                </div>
              </div>
            )}
            {dataChannelOpen && localControlSupported && localControlBlocked && (
              <p data-control-blocked={localControlBlocked} className="mb-5 p-3.5 bg-amber-950/30 border border-amber-800/50 rounded-2xl text-xs text-amber-200 text-left">
                {t[`error_${localControlBlocked}`]}
              </p>
            )}
            {dataChannelOpen && localControlSupported && !localControlBlocked && (
              <div className="mb-5 p-3.5 bg-slate-950/90 border border-slate-800 rounded-2xl flex items-center justify-between text-xs">
                <span className={`flex items-center space-x-2 font-semibold ${hostControlEnabled ? 'text-emerald-400' : 'text-slate-400'}`}>
                  <span className={`w-2 h-2 rounded-full ${hostControlEnabled ? 'bg-emerald-400 animate-pulse' : 'bg-slate-600'}`}></span>
                  <span>{hostControlPending ? t.hostEnablingControl : (hostControlEnabled ? t.hostControlActive : t.hostControlInactive)}</span>
                </span>
                {hostControlEnabled ? (
                  <button onClick={disableHostControl} className="px-3 py-1.5 bg-red-700/90 hover:bg-red-600 text-white rounded-xl font-bold text-xs">{t.hostDisableControlBtn}</button>
                ) : (
                  <button onClick={enableHostControl} disabled={hostControlPending} className="px-3 py-1.5 bg-emerald-700 hover:bg-emerald-600 disabled:opacity-50 text-white rounded-xl font-bold text-xs">{t.hostEnableControlBtn}</button>
                )}
              </div>
            )}
            {errorMsg && (
              <div role="alert" className="mb-5 p-3 bg-red-950/40 border border-red-800/60 rounded-2xl text-xs text-red-300 flex items-center justify-between">
                <span>{errorMsg}</span>
                <button onClick={() => setErrorMsg('')} className="ml-2 text-red-400 hover:text-white font-bold" aria-label={t.closeBtn}>×</button>
              </div>
            )}
            <div className="bg-slate-950 p-5 rounded-2xl border border-slate-800 mb-6 shadow-inner">
              <div className="text-xs font-bold uppercase text-slate-400 mb-1">{t.sessionCodeLabel}</div>
              <div className="text-3xl font-mono font-black text-amber-400 tracking-widest">{formatDeviceId(roomId)}</div>
            </div>
            {(dataChannelOpen || openPanel || transfers.length > 0) && (
              <div className="mb-4 flex items-center justify-center space-x-3">
                <SessionPanelToggles t={t} openPanel={openPanel} onToggle={togglePanel} messages={messages} transfers={transfers} />
              </div>
            )}
            <SessionPanels {...panelProps} inline />
            <video ref={localVideoRef} autoPlay playsInline muted className="hidden" />
            <button onClick={resetSession} className="w-full py-3.5 bg-red-700 hover:bg-red-600 text-white font-bold rounded-2xl shadow-lg shadow-red-600/20 transition-all flex items-center justify-center space-x-2 text-xs cursor-pointer"><PhoneOff className="w-4 h-4" /><span>{t.endSessionBtn}</span></button>
          </div>
        )}

        {mode === 'viewer' && (
          <div ref={viewerContainerRef} className="w-full flex-1 min-h-0 flex flex-col bg-slate-900/80 border border-slate-800 rounded-3xl shadow-2xl overflow-hidden relative backdrop-blur-xl">
            <div className="bg-slate-950 border-b border-slate-800 px-6 py-3 flex items-center justify-between z-20 text-xs">
              <div className="flex items-center space-x-3">
                <span className={`flex items-center space-x-2 bg-slate-900 border border-slate-800 px-3 py-1.5 rounded-xl font-medium ${rtcState === 'connected' ? 'text-emerald-400' : 'text-amber-400'}`} aria-live="polite">
                  <span className={`w-2 h-2 rounded-full ${rtcState === 'connected' ? 'bg-emerald-400 animate-ping' : 'bg-amber-400 animate-pulse'}`}></span><span>{connectionText}</span>
                </span>
              </div>
              <div className="flex items-center space-x-2.5">
                <button
                  onClick={toggleRemoteControl}
                  disabled={!dataChannelOpen || (!remoteControlSupported && !remoteControlActive)}
                  className={`px-3.5 py-2 rounded-xl font-bold transition-all flex items-center space-x-1.5 shadow-sm border ${
                    remoteControlActive
                      ? 'bg-emerald-500 hover:bg-emerald-400 text-slate-950 border-emerald-400'
                      : remoteControlRequested
                        ? 'bg-amber-500/20 text-amber-300 border-amber-500/50 animate-pulse'
                        : (dataChannelOpen && remoteControlSupported)
                          ? 'bg-amber-500 hover:bg-amber-400 text-slate-950 border-amber-400 cursor-pointer'
                          : 'bg-slate-800 text-slate-400 border-slate-700 cursor-not-allowed'
                  }`}
                  title={
                    remoteControlActive
                      ? t.remoteControlActive
                      : remoteControlSupported
                        ? t.activateRemoteControl
                        : t.remoteControlUnavailable
                  }
                >
                  <Zap className="w-3.5 h-3.5" />
                  <span>
                    {remoteControlActive
                      ? t.remoteControlActive
                      : remoteControlRequested
                        ? t.remoteControlRequesting
                        : remoteControlSupported
                          ? t.activateRemoteControl
                          : t.remoteControlUnavailable}
                  </span>
                </button>
                <SessionPanelToggles t={t} openPanel={openPanel} onToggle={togglePanel} messages={messages} transfers={transfers} />
                <button onClick={() => { const el = viewerContainerRef.current; if (!el) return; if (document.fullscreenElement) document.exitFullscreen?.(); else el.requestFullscreen?.(); }} className="px-3.5 py-2 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-xl text-xs font-bold">{isFullscreen ? 'Salir de pantalla completa' : 'Pantalla completa'}</button>
                <button onClick={resetSession} className="px-3.5 py-2 bg-red-700 hover:bg-red-600 text-white font-bold rounded-2xl shadow transition-all flex items-center space-x-1"><PhoneOff className="w-3.5 h-3.5" /><span>{t.disconnectBtn}</span></button>
              </div>
            </div>

            {errorMsg && (
              <div role="alert" className="px-5 py-2 bg-red-950/80 border-b border-red-800/60 text-xs text-red-200 flex items-center justify-between z-20">
                <span>{errorMsg}</span>
                <button onClick={() => setErrorMsg('')} className="text-red-300 hover:text-white font-bold">×</button>
              </div>
            )}

            <div className="flex-1 min-h-0 flex flex-row">
            <div
              ref={stageRef}
              tabIndex={0}
              onClick={() => { if (playbackBlocked) playRemote(); }}
              onMouseMove={handleVideoMouseMove}
              onMouseDown={handleVideoMouseDown}
              onMouseUp={handleVideoMouseUp}
              onContextMenu={e => { if (remoteControlActive) e.preventDefault(); }}
              className={`flex-1 min-w-0 bg-black relative flex items-center justify-center overflow-hidden outline-none select-none ${remoteControlActive ? 'ring-2 ring-inset ring-emerald-500/70 cursor-crosshair' : ''}`}
            >
              <video ref={remoteVideoRef} autoPlay playsInline className="w-full h-full object-contain pointer-events-none" />
              {rtcState !== 'connected' && rtcState !== 'disconnected' && (
                <div className="absolute inset-0 flex flex-col items-center justify-center bg-slate-950/90 z-20 text-center px-6">
                  <p className="text-lg font-bold text-white mb-2">
                    {rtcState === 'signaling' ? t.viewerWaitingAccept : t.viewerConnectingDevice}
                  </p>
                  {rtcState === 'signaling' && (
                    <p className="text-xs text-slate-400 mb-4" aria-live="off">{waitSeconds}s</p>
                  )}
                  <button onClick={resetSession} className="px-4 py-2 bg-red-700 hover:bg-red-600 text-white rounded-xl text-xs font-bold">{t.cancelBtn}</button>
                </div>
              )}
              {rtcState === 'disconnected' && (
                <div className="absolute inset-0 flex flex-col items-center justify-center bg-slate-950/60 z-20 text-center px-6">
                  <p className="text-sm font-bold text-amber-300">{t.viewerReconnecting}</p>
                </div>
              )}
              {playbackBlocked && <button onClick={playRemote} className="absolute bottom-5 px-4 py-2 bg-amber-500 text-slate-950 rounded-xl text-xs font-bold z-20">{t.playMedia}</button>}
              {!remoteControlActive && dataChannelOpen && remoteControlSupported && !playbackBlocked && (
                <div className="absolute bottom-4 left-1/2 -translate-x-1/2 bg-slate-900/90 border border-slate-700/80 text-slate-200 px-4 py-2 rounded-full shadow-xl text-xs flex items-center space-x-2.5 z-10 pointer-events-none">
                  <span className="w-2 h-2 rounded-full bg-amber-400 animate-pulse"></span>
                  <span>{t.viewerNotice.split(/(<b>.*?<\/b>)/g).map((part, idx) => part.startsWith('<b>') && part.endsWith('</b>') ? <b key={idx}>{part.slice(3, -4)}</b> : part)}</span>
                </div>
              )}
            </div>

            {openPanel && (
              <aside className="w-80 shrink-0 border-l border-slate-800 bg-slate-900/95 overflow-y-auto">
                <SessionPanels {...panelProps} />
              </aside>
            )}
            </div>
          </div>
        )}
      </main>

      {settingsOpen && (
        <div className="fixed inset-0 bg-slate-950/80 backdrop-blur-md flex items-center justify-center z-50 p-4" role="dialog" aria-modal="true" aria-label={t.settingsTitle}>
          <div className="bg-slate-900 border border-slate-800 rounded-3xl p-6 max-w-sm w-full shadow-2xl max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between mb-4 pb-3 border-b border-slate-800">
              <h3 className="text-sm font-bold text-white flex items-center space-x-2"><Settings className="w-4 h-4 text-amber-400" /><span>{t.settingsTitle}</span></h3>
              <button onClick={() => setSettingsOpen(false)} className="text-slate-400 hover:text-white font-bold" aria-label={t.closeBtn}>×</button>
            </div>
            <div className="space-y-4 text-xs">
              <div>
                <label className="block font-bold text-slate-300 mb-2 uppercase text-xs">{t.serverUrlLabel}</label>
                <div className="flex space-x-2">
                  <input
                    type="text"
                    placeholder={t.serverUrlPlaceholder}
                    value={serverUrlDraft}
                    onChange={e => {
                      setServerUrlDraft(e.target.value);
                      if (serverTestState.status !== 'idle') setServerTestState({ status: 'idle', message: '' });
                    }}
                    className="flex-1 bg-slate-950 border border-slate-800 rounded-xl px-3 py-2.5 text-xs text-slate-100 placeholder-slate-400 focus:outline-none focus:border-amber-500 font-mono"
                  />
                  <button
                    type="button"
                    onClick={testServerConnection}
                    disabled={serverTestState.status === 'testing'}
                    className="px-3 py-2 bg-slate-800 hover:bg-slate-700 disabled:opacity-50 border border-slate-700 text-slate-200 rounded-xl font-bold text-xs shrink-0"
                  >
                    {serverTestState.status === 'testing' ? t.serverTesting : t.serverTestBtn}
                  </button>
                </div>
                <p className="mt-1.5 text-xs text-slate-400 leading-relaxed">{t.serverUrlHint}</p>
                {serverTestState.message && (
                  <p className={`mt-1.5 text-xs font-medium ${serverTestState.status === 'ok' ? 'text-emerald-400' : serverTestState.status === 'error' ? 'text-red-400' : 'text-amber-300'}`}>
                    {serverTestState.message}
                  </p>
                )}
              </div>
              <div>
                <label className="block font-bold text-slate-300 mb-2 uppercase text-xs">{t.languageLabel}</label>
                <div className="relative">
                  <select value={language} onChange={e => setLanguage(e.target.value)} className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2.5 text-xs text-slate-100 focus:outline-none focus:border-amber-500 appearance-none font-medium cursor-pointer">
                    <option value="auto">{t.langAuto}</option><option value="es">Español</option><option value="en">English</option><option value="de">Deutsch</option><option value="it">Italiano</option>
                  </select>
                  <Globe className="w-4 h-4 text-slate-400 absolute right-3 top-3 pointer-events-none" />
                </div>
              </div>
              <div>
                <fieldset role="radiogroup" aria-labelledby={qualityId}>
                  <legend id={qualityId} className="block font-bold text-slate-300 mb-2 uppercase text-xs">{t.imageQuality}</legend>
                  <div className="grid grid-cols-3 gap-2">
                    {[{ id: 'ultra', label: t.qualityUltra }, { id: 'balanced', label: t.qualityBalanced }, { id: 'fast', label: t.qualityFast }].map(item => (
                      <button key={item.id} role="radio" aria-pressed={qualityMode === item.id} onClick={() => setQualityMode(item.id)} className={`py-2 px-2 rounded-xl font-bold uppercase transition-all border ${qualityMode === item.id ? 'bg-amber-500 border-amber-400 text-slate-950 shadow-sm' : 'bg-slate-950 border-slate-800 text-slate-400 hover:bg-slate-800'}`}>{item.label}</button>
                    ))}
                  </div>
                </fieldset>
              </div>
              <div>
                <fieldset role="radiogroup" aria-labelledby={audioId}>
                  <legend id={audioId} className="block font-bold text-slate-300 mb-2 uppercase text-xs">{t.audioLabel}</legend>
                  <button role="radio" aria-pressed={audioEnabled} onClick={() => setAudioEnabled(!audioEnabled)} className={`w-full py-2.5 px-3 rounded-xl font-bold flex items-center justify-between border transition-all ${audioEnabled ? 'bg-emerald-950/60 border-emerald-800 text-emerald-400' : 'bg-slate-950 border-slate-800 text-slate-400'}`}>
                    <span className="flex items-center space-x-2"><Volume2 className="w-4 h-4" /><span>{t.audioSystem}</span></span><span>{audioEnabled ? t.yesLabel : t.noLabel}</span>
                  </button>
                </fieldset>
              </div>
              <div>
                <label htmlFor={settingsPinId} className="block font-bold text-slate-300 mb-2 uppercase text-xs">{t.permanentPinLabel}</label>
                <input id={settingsPinId} type="password" maxLength={128} placeholder={t.permanentPinPlaceholder} value={permanentPassword} onChange={e => setPermanentPassword(e.target.value)} className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2.5 text-xs text-slate-100 placeholder-slate-400 focus:outline-none focus:border-amber-500 font-mono" />
                {isPermanentId && <button onClick={() => { if (window.confirm(t.clearPermanentPinConfirm)) socket?.emit('clear-permanent-pin'); setPermanentPassword(''); }} className="mt-2 text-xs text-slate-400 hover:text-red-300">{t.clearPermanentPin}</button>}
              </div>
              {hasCryptoSubtle() && (
                <div className="pt-2 border-t border-slate-800/80">
                  <label className="block font-bold text-slate-300 mb-2 uppercase text-xs">{t.deviceIdentityLabel}</label>
                  <div className="flex items-center justify-between bg-slate-950 border border-slate-800 rounded-xl px-3 py-2.5">
                    <div className="flex items-center space-x-2"><Shield className={`w-4 h-4 ${isPermanentId ? 'text-emerald-400' : 'text-slate-400'}`} /><div><div className="font-mono font-bold text-white text-xs">{formatDeviceId(roomId)}</div>{isPermanentId && <div className="text-xs text-emerald-400">{t.permanentIdBadge}</div>}</div></div>
                    <button onClick={regenerateDeviceId} className="px-2.5 py-1.5 bg-slate-900 hover:bg-slate-800 border border-slate-700/80 text-slate-300 hover:text-amber-300 rounded-lg text-xs font-bold flex items-center space-x-1 transition-all" title={t.regenerateIdBtn}><RefreshCw className="w-3 h-3" /><span>{t.regenerateIdBtn}</span></button>
                  </div>
                </div>
              )}
              <div className="pt-2"><button onClick={saveSettings} className="w-full py-2.5 bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold rounded-xl shadow-md">{t.saveBtn}</button></div>
            </div>
          </div>
        </div>
      )}

      {contactsOpen && (
        <ContactsModal t={t} contacts={contacts} recents={recents} trash={trash} onlineStatuses={onlineStatuses} onSaveContact={handleSaveContact} onDeleteContact={handleDeleteContact} onRestoreContact={handleRestoreContact} onDeleteForever={handleDeleteForever} onEmptyTrash={handleEmptyTrash} onToggleFavorite={handleToggleFavorite} onImportContacts={handleImportContacts} onConnect={handleConnectFromContact} onClose={() => setContactsOpen(false)} />
      )}

      {aboutOpen && (
        <div className="fixed inset-0 bg-slate-950/80 backdrop-blur-md flex items-center justify-center z-50 p-4" role="dialog" aria-modal="true" aria-label={t.aboutTitle}>
          <div className="bg-slate-900 border border-slate-800 rounded-3xl p-8 max-w-sm w-full shadow-2xl text-center">
            <div className="w-16 h-16 mx-auto mb-4 drop-shadow-lg"><ProntoFixMark className="w-16 h-16" idPrefix="about" /></div>
            <h3 className="text-xl font-black text-white mb-1">ProntoFix</h3>
            <p className="text-xs font-mono text-amber-400 mb-4">v{appVersion}</p>
            <p className="text-xs text-slate-300 leading-relaxed mb-6">{t.aboutDesc}</p>
            <div className="bg-slate-950 border border-slate-800 rounded-2xl p-4 mb-6 text-left space-y-2 text-xs">
              <div className="flex justify-between"><span className="text-slate-400">{t.authorLabel}</span><span className="font-bold text-white">MakoTech</span></div>
              <div className="flex justify-between"><span className="text-slate-400">{t.websiteLabel}</span><a href="https://makotech.ch" target="_blank" rel="noopener noreferrer" className="font-bold text-amber-400 hover:underline">makotech.ch</a></div>
              <div className="flex justify-between"><span className="text-slate-400">{t.securityLabel}</span><span className="font-bold text-emerald-400">{t.securityWebRTC}</span></div>
            </div>
            <button onClick={() => setAboutOpen(false)} className="w-full py-3 bg-slate-800 hover:bg-slate-700 text-white font-bold rounded-xl text-xs shadow-md border border-slate-700 transition-all">{t.closeBtn}</button>
          </div>
        </div>
      )}

      {captureSources && (
        <div className="fixed inset-0 bg-slate-950/80 backdrop-blur-md flex items-center justify-center z-50 p-4" role="dialog" aria-modal="true">
          <div className="bg-slate-900 border border-slate-800 rounded-3xl p-6 max-w-2xl w-full shadow-2xl max-h-[80vh] overflow-y-auto">
            <h3 className="text-sm font-bold text-white mb-4">{t.captureSourceTitle}</h3>
            <div className="space-y-4">
              <div>
                <p className="text-xs text-slate-400 mb-2 font-bold uppercase">Pantallas</p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {captureSources.sources.filter(s => s.type === 'screen').map(s => (
                    <button key={s.id} onClick={() => { window.prontofixDesktop?.app?.chooseCaptureSource?.(captureSources.requestId, s.id); setCaptureSources(null); }} className="bg-slate-950 border border-slate-800 rounded-2xl p-2 hover:border-amber-500/60 transition-all text-left">
                      <img src={s.thumbnail} alt={s.name} className="w-full rounded-xl mb-2" />
                      <span className="text-xs text-slate-200">{s.name}</span>
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <p className="text-xs text-slate-400 mb-2 font-bold uppercase">Ventanas</p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 max-h-60 overflow-y-auto">
                  {captureSources.sources.filter(s => s.type === 'window').map(s => (
                    <button key={s.id} onClick={() => { window.prontofixDesktop?.app?.chooseCaptureSource?.(captureSources.requestId, s.id); setCaptureSources(null); }} className="bg-slate-950 border border-slate-800 rounded-2xl p-2 hover:border-amber-500/60 transition-all text-left">
                      <img src={s.thumbnail} alt={s.name} className="w-full rounded-xl mb-2" />
                      <span className="text-xs text-slate-200">{s.name}</span>
                    </button>
                  ))}
                </div>
              </div>
            </div>
            <button onClick={() => { window.prontofixDesktop?.app?.chooseCaptureSource?.(captureSources.requestId, null); setCaptureSources(null); }} className="mt-4 w-full py-2.5 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-xl text-xs font-bold">{t.cancelBtn}</button>
          </div>
        </div>
      )}

      {mode !== 'viewer' && (
      <footer className="border-t border-slate-900 bg-slate-950/80 px-8 py-4 flex items-center justify-between text-xs text-slate-400 z-10">
        <div>ProntoFix Core v{appVersion} — {t.footerAuthor}</div>
        <div className="flex items-center space-x-4"><span>WebRTC P2P</span><span>•</span><span>{t.securityWebRTC}</span></div>
      </footer>
      )}
    </div>
  );
}
