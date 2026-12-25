import { useCallback, useEffect, useRef, useState } from 'react';
import { io } from 'socket.io-client';
import {
  getOrCreateIdentity,
  regenerateIdentity,
  signAuthChallenge,
  generateRandomDeviceId,
  hasCryptoSubtle
} from './identity';
import { normalizeOs } from './contacts';

const DEFAULT_ICE_SERVERS = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun.cloudflare.com:3478' }
];
const MAX_CHAT_LENGTH = 4000;
const MAX_FILE_SIZE = 50 * 1024 * 1024;
const FILE_CHUNK_SIZE = 64 * 1024;

export function normalizeServerUrl(raw) {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return '';
  try {
    const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    const parsed = new URL(withScheme);
    if (!['http:', 'https:'].includes(parsed.protocol)) return '';
    return parsed.origin;
  } catch {
    return '';
  }
}

function isLocalOrigin(origin) {
  try {
    const host = new URL(origin).hostname.toLowerCase();
    return ['localhost', '127.0.0.1', '::1', '[::1]'].includes(host);
  } catch {
    return true;
  }
}

function makeId() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  const values = new Uint32Array(4);
  globalThis.crypto.getRandomValues(values);
  return [...values].map(value => value.toString(16)).join('-');
}

export default function useRemoteSession({
  serverUrl = '',
  password,
  permanentPassword,
  inputRoomId,
  inputPassword,
  qualityMode,
  audioEnabled,
  t,
  setErrorMsg,
  onHistory,
  onDisconnect,
  onSessionReset
}) {
  const [socket, setSocket] = useState(null);
  const [socketConnected, setSocketConnected] = useState(false);
  const [mode, setMode] = useState('home');
  const [roomId, setRoomId] = useState('');
  const [isPermanentId, setIsPermanentId] = useState(false);
  const [hostStarting, setHostStarting] = useState(false);
  const [joinStarting, setJoinStarting] = useState(false);
  const [pendingViewerId, setPendingViewerId] = useState(null);
  const [pendingViewerRoomId, setPendingViewerRoomId] = useState('');
  const [pendingViewerOs, setPendingViewerOs] = useState('');
  const [hostViewerLeft, setHostViewerLeft] = useState(false);
  const [rtcState, setRtcState] = useState('idle');
  const [dataChannelOpen, setDataChannelOpen] = useState(false);
  const [messages, setMessages] = useState([]);
  const [transfers, setTransfers] = useState([]);
  const [remoteStreamVersion, setRemoteStreamVersion] = useState(0);
  const [playbackBlocked, setPlaybackBlocked] = useState(false);
  const [localControlSupported, setLocalControlSupported] = useState(false);
  const [localControlBackend, setLocalControlBackend] = useState('unsupported');
  const [localControlBlocked, setLocalControlBlocked] = useState('');
  const [hostControlEnabled, setHostControlEnabled] = useState(false);
  const [hostControlPending, setHostControlPending] = useState(false);
  const [controlRequestPending, setControlRequestPending] = useState(false);
  const [remoteControlSupported, setRemoteControlSupported] = useState(false);
  const [remoteControlGranted, setRemoteControlGranted] = useState(false);
  const [remoteControlRequested, setRemoteControlRequested] = useState(false);
  const [remoteControlActive, setRemoteControlActive] = useState(false);

  const socketRef = useRef(null);
  const localOsRef = useRef('');
  const transfersRef = useRef([]);
  const modeRef = useRef('home');
  const operationRef = useRef(0);
  const activePeerRef = useRef(null);
  const peerRef = useRef(null);
  const localStreamRef = useRef(null);
  const remoteStreamRef = useRef(null);
  const dataChannelRef = useRef(null);
  const identityRef = useRef(null);
  const regRetriesRef = useRef(0);
  const capturePendingRef = useRef(false);
  const joinedInfoRef = useRef(null);
  const sendingFileRef = useRef(false);
  const incomingFileRef = useRef(null);
  const localVideoRef = useRef(null);
  const remoteVideoRef = useRef(null);
  const localControlSupportedRef = useRef(false);
  const localControlBackendRef = useRef('unsupported');
  const localControlBlockedRef = useRef('');
  const hostControlEnabledRef = useRef(false);
  const controlActivationRef = useRef(0);
  const remoteControlGrantedRef = useRef(false);
  const remoteControlActiveRef = useRef(false);
  const iceServersRef = useRef(DEFAULT_ICE_SERVERS);
  const callbacksRef = useRef({ onHistory, onDisconnect, onSessionReset, setErrorMsg, t });

  const resolvedServerUrl = normalizeServerUrl(serverUrl);
  const activeServerOrigin = resolvedServerUrl || (typeof window !== 'undefined' ? window.location.origin : '');
  const isLocalOnly = isLocalOrigin(activeServerOrigin);

  useEffect(() => {
    callbacksRef.current = { onHistory, onDisconnect, onSessionReset, setErrorMsg, t };
  }, [onHistory, onDisconnect, onSessionReset, setErrorMsg, t]);

  useEffect(() => { modeRef.current = mode; }, [mode]);

  const qualityRef = useRef(qualityMode);
  const audioRef = useRef(audioEnabled);
  useEffect(() => { qualityRef.current = qualityMode; }, [qualityMode]);
  useEffect(() => { audioRef.current = audioEnabled; }, [audioEnabled]);
  useEffect(() => { transfersRef.current = transfers; }, [transfers]);
  useEffect(() => { hostControlEnabledRef.current = hostControlEnabled; }, [hostControlEnabled]);
  useEffect(() => { remoteControlGrantedRef.current = remoteControlGranted; }, [remoteControlGranted]);
  useEffect(() => { remoteControlActiveRef.current = remoteControlActive; }, [remoteControlActive]);

  useEffect(() => {
    const api = window.prontofixDesktop?.remoteInput;
    if (!api) return undefined;
    let active = true;
    api.status().then(status => {
      if (!active || !status) return;
      const supported = Boolean(status.available);
      localControlSupportedRef.current = supported;
      localControlBackendRef.current = status.backend || 'unsupported';
      setLocalControlSupported(supported);
      setLocalControlBackend(status.backend || 'unsupported');
      hostControlEnabledRef.current = Boolean(status.enabled);
      setHostControlEnabled(Boolean(status.enabled));
    }).catch(() => {});
    const unsubscribe = api.onStateChange?.(state => {
      if (!active || !state) return;
      const supported = Boolean(state.available);
      const enabled = Boolean(state.enabled);
      localControlSupportedRef.current = supported;
      localControlBackendRef.current = state.backend || 'unsupported';
      hostControlEnabledRef.current = enabled;
      setLocalControlSupported(supported);
      setLocalControlBackend(state.backend || 'unsupported');
      setHostControlEnabled(enabled);
      localControlBlockedRef.current = state.blocked || '';
      setLocalControlBlocked(localControlBlockedRef.current);
      if (!enabled) setControlRequestPending(false);
      if (modeRef.current === 'host') {
        sendProtocolMessage({
          type: 'control-status',
          supported: canOfferControl(),
          enabled,
          backend: state.backend || 'unsupported'
        });
      }
    });
    return () => {
      active = false;
      unsubscribe?.();
      api.disable?.().catch?.(() => {});
    };
  }, []);

  useEffect(() => () => {
    transfersRef.current.forEach(item => { if (item.url) URL.revokeObjectURL(item.url); });
  }, []);

  function changeMode(next) {
    modeRef.current = next;
    setMode(next);
  }

  function reportError(code, fallback = '') {
    const { t: translations, setErrorMsg: setError } = callbacksRef.current;
    const key = `error_${code}`;
    setError(translations[key] || fallback || translations.errorGeneric || code);
  }

  // Control can be supported by the device but blocked by what is being shared.
  function canOfferControl() {
    return localControlSupportedRef.current && !localControlBlockedRef.current;
  }

  function resetRemoteControlState() {
    // Always disable: a native activation may still be pending and not yet flagged as enabled.
    controlActivationRef.current += 1;
    window.prontofixDesktop?.remoteInput?.disable?.().catch?.(() => {});
    hostControlEnabledRef.current = false;
    remoteControlGrantedRef.current = false;
    remoteControlActiveRef.current = false;
    setHostControlEnabled(false);
    setHostControlPending(false);
    setControlRequestPending(false);
    setRemoteControlSupported(false);
    setRemoteControlGranted(false);
    setRemoteControlRequested(false);
    setRemoteControlActive(false);
  }

  function closePeer({ keepReceivedFiles = false } = {}) {
    resetRemoteControlState();
    if (dataChannelRef.current) {
      try { dataChannelRef.current.close(); } catch {}
      dataChannelRef.current = null;
    }
    if (peerRef.current?.pc) {
      try { peerRef.current.pc.close(); } catch {}
    }
    peerRef.current = null;
    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach(track => track.stop());
      localStreamRef.current = null;
    }
    if (localVideoRef.current) localVideoRef.current.srcObject = null;
    if (remoteVideoRef.current) remoteVideoRef.current.srcObject = null;
    remoteStreamRef.current = null;
    incomingFileRef.current = null;
    sendingFileRef.current = false;
    setDataChannelOpen(false);
    setRtcState('idle');
    if (keepReceivedFiles) {
      // Only completed received files have a URL, so nothing needs to be revoked here.
      setTransfers(previous => previous.filter(item => item.url));
      return;
    }
    transfersRef.current.forEach(item => { if (item.url) URL.revokeObjectURL(item.url); });
    transfersRef.current = [];
    setTransfers([]);
  }

  function resetSession(notifyServer = true) {
    operationRef.current += 1;
    if (notifyServer !== false && socketRef.current) socketRef.current.emit('leave-session');
    activePeerRef.current = null;
    joinedInfoRef.current = null;
    capturePendingRef.current = false;
    setPendingViewerId(null);
    setPendingViewerRoomId('');
    setPendingViewerOs('');
    setHostViewerLeft(false);
    setHostStarting(false);
    setJoinStarting(false);
    closePeer();
    setMessages([]);
    changeMode('home');
    callbacksRef.current.onSessionReset?.();
  }

  function updateTransfer(id, patch) {
    setTransfers(previous => previous.map(item => item.id === id ? { ...item, ...patch } : item));
  }

  function addTransfer(transfer) {
    setTransfers(previous => [...previous.filter(item => item.id !== transfer.id), transfer]);
  }

  function sendProtocolMessage(message) {
    const channel = dataChannelRef.current;
    if (!channel || channel.readyState !== 'open') return false;
    channel.send(JSON.stringify(message));
    return true;
  }

  function handleChannelMessage(event) {
    if (typeof event.data !== 'string') {
      const incoming = incomingFileRef.current;
      if (!incoming || incoming.meta.status !== 'receiving') return;
      const size = event.data.byteLength || event.data.size || 0;
      if (!Number.isFinite(size) || size <= 0 || incoming.received + size > incoming.meta.size) {
        incoming.meta.status = 'error';
        updateTransfer(incoming.meta.id, { status: 'error' });
        sendProtocolMessage({ type: 'file-error', id: incoming.meta.id, reason: 'size_mismatch' });
        incomingFileRef.current = null;
        return;
      }
      incoming.chunks.push(event.data);
      incoming.received += size;
      if (incoming.chunks.length % 8 === 0 || incoming.received === incoming.meta.size) {
        updateTransfer(incoming.meta.id, { received: incoming.received });
      }
      return;
    }

    let message;
    try { message = JSON.parse(event.data); } catch { return; }
    if (!message || typeof message.type !== 'string') return;

    if (message.type === 'chat' && typeof message.text === 'string') {
      const text = message.text.slice(0, MAX_CHAT_LENGTH);
      if (!text.trim()) return;
      setMessages(previous => [...previous.slice(-499), { sender: 'peer', text, id: message.id || null, timestamp: Date.now() }]);
      return;
    }

    if (message.type === 'file-meta') {
      const size = Number(message.size);
      if (typeof message.id !== 'string' || typeof message.name !== 'string' || !Number.isSafeInteger(size) || size <= 0 || size > MAX_FILE_SIZE || incomingFileRef.current) {
        sendProtocolMessage({ type: 'file-error', id: String(message.id || ''), reason: 'invalid_metadata' });
        return;
      }
      const meta = {
        id: message.id.slice(0, 80),
        name: message.name.slice(0, 255) || 'file',
        mime: typeof message.mime === 'string' ? message.mime.slice(0, 120) : 'application/octet-stream',
        size,
        status: 'receiving'
      };
      incomingFileRef.current = { meta, chunks: [], received: 0 };
      addTransfer({ ...meta, direction: 'received', received: 0 });
      return;
    }

    if (message.type === 'file-end') {
      const incoming = incomingFileRef.current;
      if (!incoming || incoming.meta.id !== message.id) return;
      if (incoming.received !== incoming.meta.size) {
        updateTransfer(incoming.meta.id, { status: 'error' });
      } else {
        const blob = new Blob(incoming.chunks, { type: incoming.meta.mime });
        updateTransfer(incoming.meta.id, {
          status: 'complete',
          received: incoming.received,
          url: URL.createObjectURL(blob)
        });
      }
      incomingFileRef.current = null;
      return;
    }

    if (message.type === 'file-error' && typeof message.id === 'string') {
      updateTransfer(message.id, { status: 'error' });
      sendingFileRef.current = false;
      return;
    }

    if (message.type === 'control-status' && modeRef.current === 'viewer') {
      const supported = Boolean(message.supported);
      const enabled = Boolean(message.enabled);
      setRemoteControlSupported(supported);
      remoteControlGrantedRef.current = enabled;
      setRemoteControlGranted(enabled);
      setRemoteControlRequested(false);
      remoteControlActiveRef.current = enabled;
      setRemoteControlActive(enabled);
      return;
    }

    if (message.type === 'control-denied' && modeRef.current === 'viewer') {
      setRemoteControlRequested(false);
      remoteControlGrantedRef.current = false;
      setRemoteControlGranted(false);
      remoteControlActiveRef.current = false;
      setRemoteControlActive(false);
      reportError('remoteControlDenied');
      return;
    }

    if (message.type === 'control-request' && modeRef.current === 'host') {
      if (!canOfferControl()) {
        sendProtocolMessage({ type: 'control-status', supported: false, enabled: false });
        return;
      }
      if (hostControlEnabledRef.current) {
        sendProtocolMessage({
          type: 'control-status',
          supported: true,
          enabled: true,
          backend: localControlBackendRef.current
        });
        return;
      }
      setControlRequestPending(true);
      return;
    }

    if (message.type === 'input' && modeRef.current === 'host') {
      if (hostControlEnabledRef.current) {
        window.prontofixDesktop?.remoteInput?.inject?.(message);
      }
    }
  }

  function setupDataChannel(channel, generation) {
    dataChannelRef.current = channel;
    channel.binaryType = 'arraybuffer';
    channel.bufferedAmountLowThreshold = 1024 * 1024;
    channel.onopen = () => {
      if (operationRef.current === generation && dataChannelRef.current === channel) {
        setDataChannelOpen(true);
        if (modeRef.current === 'host') {
          sendProtocolMessage({
            type: 'control-status',
            supported: canOfferControl(),
            enabled: hostControlEnabledRef.current,
            backend: localControlBackendRef.current
          });
        }
      }
    };
    channel.onclose = () => {
      if (dataChannelRef.current === channel) {
        dataChannelRef.current = null;
        setDataChannelOpen(false);
        remoteControlActiveRef.current = false;
        setRemoteControlActive(false);
      }
    };
    channel.onerror = () => setDataChannelOpen(false);
    channel.onmessage = handleChannelMessage;
  }

  async function flushIce(peer) {
    if (peer.flushing) return;
    peer.flushing = true;
    try {
      while (peer.remoteDescriptionSet && peer.pendingIce.length > 0 && peerRef.current === peer) {
        const candidate = peer.pendingIce.shift();
        try { await peer.pc.addIceCandidate(new RTCIceCandidate(candidate)); } catch (error) { console.error('ICE candidate error:', error); }
      }
    } finally {
      peer.flushing = false;
    }
  }

  function receiveIce(sender, candidate) {
    const peer = peerRef.current;
    if (!peer || peer.targetId !== sender || !candidate) return;
    if (peer.remoteDescriptionSet && peer.pc.remoteDescription) {
      peer.pc.addIceCandidate(new RTCIceCandidate(candidate)).catch(error => console.error('ICE candidate error:', error));
    } else {
      if (peer.pendingIce.length < 256) peer.pendingIce.push(candidate);
    }
  }

  function createPeer(targetId, role, generation) {
    if (peerRef.current?.pc) {
      try { peerRef.current.pc.close(); } catch {}
    }
    const pc = new RTCPeerConnection({ iceServers: iceServersRef.current || DEFAULT_ICE_SERVERS });
    const peer = {
      pc,
      targetId,
      role,
      generation,
      pendingIce: [],
      remoteDescriptionSet: false,
      flushing: false
    };
    peerRef.current = peer;
    setRtcState('connecting');

    pc.onicecandidate = event => {
      if (event.candidate && operationRef.current === generation && peerRef.current === peer) {
        socketRef.current?.emit('ice-candidate', { target: targetId, candidate: event.candidate });
      }
    };
    pc.ontrack = event => {
      if (role === 'viewer' && peerRef.current === peer) {
        remoteStreamRef.current = event.streams[0];
        setRemoteStreamVersion(version => version + 1);
      }
    };
    pc.ondatachannel = event => {
      if (peerRef.current === peer) setupDataChannel(event.channel, generation);
    };
    pc.onconnectionstatechange = () => {
      if (peerRef.current !== peer) return;
      const state = pc.connectionState;
      setRtcState(state);
      if (state === 'connected' && joinedInfoRef.current) {
        callbacksRef.current.onHistory?.(joinedInfoRef.current.roomId, joinedInfoRef.current.hostOs || '');
      }
      if (state === 'failed') {
        reportError('connectionFailed');
        resetSession();
      }
    };
    return peer;
  }

  async function startBroadcastingScreen(viewerId, autoEnableControl = false) {
    if (capturePendingRef.current || modeRef.current !== 'host') return;
    capturePendingRef.current = true;
    const generation = ++operationRef.current;
    activePeerRef.current = viewerId;
    setPendingViewerId(null);
    setPendingViewerRoomId('');
    setPendingViewerOs('');
    setMessages([]);
    setRtcState('capturing');
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: {
          cursor: 'always',
          frameRate: qualityRef.current === 'ultra' ? 60 : qualityRef.current === 'balanced' ? 30 : 15,
          width: { ideal: 1920 },
          height: { ideal: 1080 }
        },
        audio: audioRef.current
      });
      if (operationRef.current !== generation || modeRef.current !== 'host' || activePeerRef.current !== viewerId) {
        stream.getTracks().forEach(track => track.stop());
        return;
      }
      localStreamRef.current = stream;
      if (localVideoRef.current) localVideoRef.current.srcObject = stream;
      const peer = createPeer(viewerId, 'host', generation);
      setupDataChannel(peer.pc.createDataChannel('prontofix', { ordered: true }), generation);
      stream.getTracks().forEach(track => peer.pc.addTrack(track, stream));
      stream.getVideoTracks()[0].onended = () => {
        if (operationRef.current === generation) resetSession();
      };
      const offer = await peer.pc.createOffer();
      await peer.pc.setLocalDescription(offer);
      if (operationRef.current !== generation || peerRef.current !== peer) return;
      socketRef.current?.emit('offer', { target: viewerId, sdp: offer });
      if (autoEnableControl && canOfferControl()) {
        enableHostControl();
      }
    } catch (error) {
      if (operationRef.current !== generation) return;
      console.error('Screen share error:', error);
      const cancelled = error?.name === 'NotAllowedError' || error?.name === 'AbortError';
      closePeer({ keepReceivedFiles: true });
      setPendingViewerId(viewerId);
      activePeerRef.current = null;
      setRtcState('idle');
      if (cancelled) {
        reportError('captureCancelled');
      } else {
        reportError('captureFailed', error.message);
      }
    } finally {
      capturePendingRef.current = false;
    }
  }

  useEffect(() => {
    let disposed = false;
    setSocketConnected(false);
    setIsPermanentId(false);
    const targetUrl = resolvedServerUrl || undefined;
    const iceBase = resolvedServerUrl || (typeof window !== 'undefined' ? window.location.origin : '');

    if (iceBase) {
      fetch(`${iceBase}/api/ice-config`, { cache: 'no-store' })
        .then(res => (res.ok ? res.json() : null))
        .then(data => {
          if (!disposed && Array.isArray(data?.iceServers) && data.iceServers.length > 0) {
            iceServersRef.current = data.iceServers;
          }
        })
        .catch(() => {
          if (!disposed) iceServersRef.current = DEFAULT_ICE_SERVERS;
        });
    }

    const s = io(targetUrl, {
      transports: ['websocket', 'polling'],
      forceNew: true
    });
    socketRef.current = s;
    setSocket(s);
    setRoomId(generateRandomDeviceId());
    const localOs = (() => {
      const platform = (navigator.userAgentData?.platform || navigator.platform || navigator.userAgent || '').toLowerCase();
      if (platform.includes('android')) return 'android';
      if (platform.includes('win')) return 'windows';
      if (platform.includes('mac') || platform.includes('darwin')) return 'macos';
      if (platform.includes('linux') || platform.includes('x11')) return 'linux';
      return '';
    })();
    localOsRef.current = localOs;

    const registerIdentity = async nonce => {
      if (!hasCryptoSubtle() || !nonce) return;
      try {
        const identity = identityRef.current || await getOrCreateIdentity();
        if (!identity) return;
        identityRef.current = identity;
        const signature = await signAuthChallenge(identity, nonce);
        if (signature && s.connected) {
          s.emit('register-device', { roomId: identity.deviceId, publicKeySpki: identity.publicKeySpki, signature, os: localOs });
        }
      } catch (error) {
        console.error('Identity registration error:', error);
      }
    };

    s.on('connect', () => {
      if (!disposed) {
        setSocketConnected(true);
        setErrorMsg('');
      }
    });
    s.on('connect_error', () => {
      if (!disposed) {
        setSocketConnected(false);
        reportError('serverUnreachable');
      }
    });
    s.on('auth-challenge', ({ nonce }) => registerIdentity(nonce));
    s.on('assign-room-id', ({ roomId: assigned }) => {
      if (typeof assigned === 'string' && /^\d{9}$/.test(assigned)) {
        setRoomId(assigned);
        setIsPermanentId(false);
      }
    });
    s.on('device-registered', ({ roomId: registered }) => {
      if (typeof registered === 'string' && /^\d{9}$/.test(registered)) {
        regRetriesRef.current = 0;
        setRoomId(registered);
        setIsPermanentId(true);
      }
    });
    s.on('device-register-rejected', async ({ reason }) => {
      if (['id-taken', 'id-unavailable'].includes(reason) && regRetriesRef.current < 3) {
        regRetriesRef.current += 1;
        identityRef.current = await regenerateIdentity();
        s.emit('request-auth-challenge');
      } else if (!['id-taken', 'id-unavailable'].includes(reason)) {
        setIsPermanentId(false);
      }
    });
    s.on('session-started', payload => {
      if (payload.requestId && Number(payload.requestId) !== operationRef.current) return;
      setHostStarting(false);
      setRoomId(payload.roomId);
      setErrorMsg('');
      changeMode('host');
    });
    s.on('join-success', payload => {
      if (payload.requestId && Number(payload.requestId) !== operationRef.current) return;
      setJoinStarting(false);
      activePeerRef.current = payload.hostId;
      joinedInfoRef.current = { roomId: payload.roomId, hostOs: payload.hostOs || '' };
      callbacksRef.current.onHistory?.(payload.roomId, payload.hostOs || '');
      setRtcState('signaling');
      changeMode('viewer');
    });
    s.on('join-error', payload => {
      if (payload.requestId && Number(payload.requestId) !== operationRef.current) return;
      setHostStarting(false);
      setJoinStarting(false);
      changeMode('home');
      reportError(payload.code || 'generic', payload.message);
    });
    s.on('viewer-connected', ({ viewerId, viewerRoomId, viewerOs }) => {
      if (modeRef.current !== 'host' || typeof viewerId !== 'string') return;
      setPendingViewerId(viewerId);
      setHostViewerLeft(false);
      const roomId = typeof viewerRoomId === 'string' && /^\d{9}$/.test(viewerRoomId) ? viewerRoomId : '';
      setPendingViewerRoomId(roomId);
      setPendingViewerOs(normalizeOs(viewerOs));
    });
    s.on('viewer-disconnected', ({ viewerId }) => {
      if (modeRef.current !== 'host' || (activePeerRef.current && viewerId !== activePeerRef.current)) return;
      operationRef.current += 1;
      activePeerRef.current = null;
      setPendingViewerId(null);
      setPendingViewerRoomId('');
      setPendingViewerOs('');
      setHostViewerLeft(true);
      closePeer({ keepReceivedFiles: true });
    });
    s.on('offer', async ({ sender, sdp }) => {
      if (modeRef.current !== 'viewer' || sender !== activePeerRef.current || !sdp || sdp.type !== 'offer') return;
      const generation = operationRef.current;
      try {
        const peer = createPeer(sender, 'viewer', generation);
        await peer.pc.setRemoteDescription(new RTCSessionDescription(sdp));
        peer.remoteDescriptionSet = true;
        await flushIce(peer);
        const answer = await peer.pc.createAnswer();
        await peer.pc.setLocalDescription(answer);
        if (operationRef.current !== generation || peerRef.current !== peer) return;
        s.emit('answer', { target: sender, sdp: answer });
      } catch (error) {
        console.error('Offer handling error:', error);
        if (operationRef.current === generation) {
          resetSession();
          reportError('connectionFailed');
        }
      }
    });
    s.on('answer', async ({ sender, sdp }) => {
      const peer = peerRef.current;
      if (!peer || peer.targetId !== sender || !sdp || sdp.type !== 'answer') return;
      try {
        await peer.pc.setRemoteDescription(new RTCSessionDescription(sdp));
        peer.remoteDescriptionSet = true;
        await flushIce(peer);
      } catch (error) {
        console.error('Answer handling error:', error);
      }
    });
    s.on('ice-candidate', ({ sender, candidate }) => receiveIce(sender, candidate));
    s.on('session-ended', payload => {
      resetSession(false);
      reportError(payload.code || 'sessionEnded');
    });
    s.on('disconnect', () => {
      if (disposed) return;
      setSocketConnected(false);
      setIsPermanentId(false);
      setPendingViewerId(null);
      setPendingViewerRoomId('');
      setPendingViewerOs('');
      closePeer();
      setMessages([]);
      activePeerRef.current = null;
      joinedInfoRef.current = null;
      changeMode('home');
      callbacksRef.current.onSessionReset?.();
      callbacksRef.current.onDisconnect?.();
      reportError('socketDisconnected');
    });

    return () => {
      disposed = true;
      operationRef.current += 1;
      closePeer();
      s.removeAllListeners();
      s.disconnect();
      socketRef.current = null;
    };
  }, [resolvedServerUrl]);

  useEffect(() => {
    if (remoteVideoRef.current && remoteStreamRef.current) {
      remoteVideoRef.current.srcObject = remoteStreamRef.current;
      const result = remoteVideoRef.current.play();
      if (result?.then) result.then(() => setPlaybackBlocked(false)).catch(() => setPlaybackBlocked(true));
    }
  }, [mode, remoteStreamVersion]);

  function hostSession() {
    if (!socketRef.current?.connected || hostStarting) return;
    const operation = ++operationRef.current;
    setHostStarting(true);
    setErrorMsg('');
    socketRef.current.emit('host-start', { requestId: String(operation), password, permanentPassword, os: localOsRef.current });
  }

  function connectToSession(overrideId) {
    if (!socketRef.current?.connected || joinStarting) return;
    const cleanId = String(typeof overrideId === 'string' ? overrideId : inputRoomId).replace(/\s+/g, '');
    if (!/^\d{9}$/.test(cleanId)) {
      reportError('invalidCode');
      return;
    }
    const operation = ++operationRef.current;
    setJoinStarting(true);
    setErrorMsg('');
    socketRef.current.emit('viewer-join', { requestId: String(operation), roomId: cleanId, password: inputPassword });
  }

  function acceptViewer(autoEnableControl = false) {
    if (pendingViewerId) startBroadcastingScreen(pendingViewerId, autoEnableControl);
  }

  function rejectViewer() {
    if (pendingViewerId) socketRef.current?.emit('viewer-reject', { viewerId: pendingViewerId });
    activePeerRef.current = null;
    setPendingViewerId(null);
    setPendingViewerRoomId('');
    setPendingViewerOs('');
  }

  async function enableHostControl() {
    const api = window.prontofixDesktop?.remoteInput;
    if (!api || !localControlSupportedRef.current) {
      reportError('remoteControlUnsupported');
      return false;
    }
    if (localControlBlockedRef.current) {
      reportError(localControlBlockedRef.current);
      return false;
    }
    const activation = ++controlActivationRef.current;
    const isStale = () => controlActivationRef.current !== activation;
    setHostControlPending(true);
    setControlRequestPending(false);
    try {
      const res = await api.enable();
      if (isStale()) return false;
      if (res?.ok) {
        hostControlEnabledRef.current = true;
        setHostControlEnabled(true);
        sendProtocolMessage({
          type: 'control-status',
          supported: true,
          enabled: true,
          backend: res.backend || localControlBackendRef.current
        });
        return true;
      }
      hostControlEnabledRef.current = false;
      setHostControlEnabled(false);
      sendProtocolMessage({
        type: 'control-denied',
        reason: res?.error || 'failed'
      });
      if (res?.error !== 'USER_CANCELLED') {
        reportError('remoteControlEnableFailed', res?.error);
      }
      return false;
    } catch (error) {
      if (isStale()) return false;
      hostControlEnabledRef.current = false;
      setHostControlEnabled(false);
      reportError('remoteControlEnableFailed', error?.message);
      return false;
    } finally {
      if (!isStale()) setHostControlPending(false);
    }
  }

  async function disableHostControl() {
    controlActivationRef.current += 1;
    setControlRequestPending(false);
    setHostControlPending(false);
    hostControlEnabledRef.current = false;
    setHostControlEnabled(false);
    try {
      await window.prontofixDesktop?.remoteInput?.disable?.();
    } catch {}
    sendProtocolMessage({
      type: 'control-status',
      supported: canOfferControl(),
      enabled: false,
      backend: localControlBackendRef.current
    });
  }

  function rejectControlRequest() {
    setControlRequestPending(false);
    sendProtocolMessage({ type: 'control-denied', reason: 'host_rejected' });
  }

  function toggleRemoteControl() {
    if (modeRef.current !== 'viewer' || !dataChannelRef.current || dataChannelRef.current.readyState !== 'open') {
      reportError('channelNotReady');
      return;
    }
    if (!remoteControlSupported) {
      reportError('remoteControlHostDesktopRequired');
      return;
    }
    if (remoteControlActiveRef.current) {
      sendProtocolMessage({ type: 'input', kind: 'release' });
      remoteControlActiveRef.current = false;
      setRemoteControlActive(false);
      return;
    }
    if (remoteControlGrantedRef.current) {
      remoteControlActiveRef.current = true;
      setRemoteControlActive(true);
      return;
    }
    setRemoteControlRequested(true);
    sendProtocolMessage({ type: 'control-request' });
  }

  const sendRemoteInput = useCallback(inputEvent => {
    if (
      modeRef.current !== 'viewer'
      || !remoteControlActiveRef.current
      || !remoteControlGrantedRef.current
      || !inputEvent
    ) {
      return false;
    }
    const channel = dataChannelRef.current;
    if (!channel || channel.readyState !== 'open') return false;
    channel.send(JSON.stringify({ type: 'input', ...inputEvent }));
    return true;
  }, []);

  async function regenerateDeviceId() {
    if (!hasCryptoSubtle() || !socketRef.current) return false;
    if (!window.confirm(t.regenerateIdConfirm)) return false;
    resetSession();
    const fresh = await regenerateIdentity();
    if (fresh) {
      identityRef.current = fresh;
      setRoomId(fresh.deviceId);
      setIsPermanentId(false);
      socketRef.current.emit('request-auth-challenge');
      return true;
    }
    return false;
  }

  function sendChat(text) {
    const clean = String(text || '').trim();
    if (!clean || clean.length > MAX_CHAT_LENGTH || !dataChannelRef.current || dataChannelRef.current.readyState !== 'open') {
      reportError('channelNotReady');
      return false;
    }
    const message = { type: 'chat', id: makeId(), text: clean, timestamp: Date.now() };
    if (!sendProtocolMessage(message)) {
      reportError('channelNotReady');
      return false;
    }
    setMessages(previous => [...previous.slice(-499), { sender: 'me', text: clean, id: message.id, timestamp: message.timestamp }]);
    return true;
  }

  async function waitForBuffer(channel) {
    if (channel.bufferedAmount <= 2 * 1024 * 1024) return true;
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        channel.removeEventListener('bufferedamountlow', onLow);
        reject(new Error('FILE_BACKPRESSURE_TIMEOUT'));
      }, 15000);
      const onLow = () => {
        clearTimeout(timeout);
        channel.removeEventListener('bufferedamountlow', onLow);
        resolve(true);
      };
      channel.addEventListener('bufferedamountlow', onLow);
    });
  }

  async function sendFile(file) {
    if (!file || sendingFileRef.current || !dataChannelRef.current || dataChannelRef.current.readyState !== 'open') {
      reportError('channelNotReady');
      return false;
    }
    if (file.size <= 0 || file.size > MAX_FILE_SIZE) {
      reportError('fileTooLarge');
      return false;
    }
    sendingFileRef.current = true;
    const generation = operationRef.current;
    const id = makeId();
    addTransfer({ id, name: file.name, mime: file.type || 'application/octet-stream', size: file.size, received: 0, sent: 0, direction: 'sent', status: 'sending' });
    try {
      const buffer = await file.arrayBuffer();
      const channel = dataChannelRef.current;
      if (!channel || operationRef.current !== generation || channel.readyState !== 'open') throw new Error('CHANNEL_CLOSED');
      channel.send(JSON.stringify({ type: 'file-meta', id, name: file.name, mime: file.type || 'application/octet-stream', size: file.size }));
      for (let offset = 0; offset < buffer.byteLength; offset += FILE_CHUNK_SIZE) {
        if (operationRef.current !== generation || channel.readyState !== 'open') throw new Error('CHANNEL_CLOSED');
        await waitForBuffer(channel);
        channel.send(buffer.slice(offset, Math.min(offset + FILE_CHUNK_SIZE, buffer.byteLength)));
        const sent = Math.min(offset + FILE_CHUNK_SIZE, buffer.byteLength);
        if ((offset / FILE_CHUNK_SIZE) % 8 === 0 || sent === buffer.byteLength) updateTransfer(id, { sent });
      }
      channel.send(JSON.stringify({ type: 'file-end', id }));
      updateTransfer(id, { sent: file.size, status: 'complete' });
      return true;
    } catch (error) {
      updateTransfer(id, { status: 'error' });
      reportError('fileTransferFailed');
      return false;
    } finally {
      sendingFileRef.current = false;
    }
  }

  function playRemote() {
    if (!remoteVideoRef.current) return;
    remoteVideoRef.current.play().then(() => setPlaybackBlocked(false)).catch(() => setPlaybackBlocked(true));
  }

  return {
    socket,
    socketConnected,
    activeServerOrigin,
    isLocalOnly,
    mode,
    roomId,
    isPermanentId,
    hostStarting,
    joinStarting,
    pendingViewerId,
    pendingViewerRoomId,
    pendingViewerOs,
    hostViewerLeft,
    rtcState,
    dataChannelOpen,
    messages,
    transfers,
    playbackBlocked,
    localControlSupported,
    localControlBlocked,
    localControlBackend,
    hostControlEnabled,
    hostControlPending,
    controlRequestPending,
    remoteControlSupported,
    remoteControlGranted,
    remoteControlRequested,
    remoteControlActive,
    localVideoRef,
    remoteVideoRef,
    hostSession,
    connectToSession,
    resetSession,
    acceptViewer,
    rejectViewer,
    enableHostControl,
    disableHostControl,
    rejectControlRequest,
    toggleRemoteControl,
    sendRemoteInput,
    regenerateDeviceId,
    sendChat,
    sendFile,
    playRemote,
    hasCryptoSubtle
  };
}
