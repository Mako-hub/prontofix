import React, { useState, useRef, useEffect } from 'react';
import { Download, Folder, HardDrive, MessageSquare } from 'lucide-react';

const FLOATING_LAYOUT = 'absolute right-4 bottom-4 h-[380px] shadow-2xl z-50 backdrop-blur-xl';
const INLINE_LAYOUT = 'w-full h-[340px] mb-6 text-left';

function ToggleButton({ name, title, active, badge, onClick, children }) {
  return (
    <button
      type="button"
      data-session-toggle={name}
      onClick={onClick}
      title={title}
      aria-label={title}
      aria-pressed={active}
      className={`p-2 rounded-xl border transition-all relative ${active ? 'bg-amber-500 text-slate-950 border-amber-400 font-bold' : 'bg-slate-800 hover:bg-slate-700 text-slate-300 border-slate-700'}`}
    >
      {children}
      {badge > 0 && <span data-session-badge={name} className="absolute -top-1 -right-1 min-w-4 h-4 px-1 rounded-full bg-amber-400 text-slate-950 text-xs font-black flex items-center justify-center">{badge}</span>}
    </button>
  );
}

export function SessionPanelToggles({ t, openPanel, onToggle, messages, transfers }) {
  const [unread, setUnread] = useState(0);
  const seenPeerIdsRef = useRef(new Set());
  const receivedFiles = transfers.filter(transfer => transfer.direction === 'received').length;

  useEffect(() => {
    if (openPanel === 'chat') {
      messages.forEach(message => {
        if (message.sender === 'peer') seenPeerIdsRef.current.add(message.id);
      });
      setUnread(0);
      return;
    }
    if (messages.length === 0) {
      setUnread(0);
      seenPeerIdsRef.current.clear();
      return;
    }
    let added = 0;
    for (const message of messages) {
      if (message.sender === 'peer' && !seenPeerIdsRef.current.has(message.id)) {
        seenPeerIdsRef.current.add(message.id);
        added += 1;
      }
    }
    if (added > 0) setUnread(previous => previous + added);
  }, [messages, openPanel]);

  return (
    <>
      <ToggleButton name="files" title={t.filesTitle} active={openPanel === 'files'} badge={receivedFiles} onClick={() => onToggle('files')}>
        <Folder className="w-4 h-4" />
      </ToggleButton>
      <ToggleButton name="chat" title={t.chatTitle} active={openPanel === 'chat'} badge={unread} onClick={() => onToggle('chat')}>
        <MessageSquare className="w-4 h-4" />
      </ToggleButton>
    </>
  );
}

function PanelFrame({ t, title, icon: Icon, layout, onClose, children }) {
  return (
    <div className={`${layout} bg-slate-900 border border-slate-800 rounded-3xl flex flex-col overflow-hidden`}>
      <div className="px-4 py-3 bg-slate-950 border-b border-slate-800 flex items-center justify-between text-xs">
        <span className="font-bold text-white flex items-center space-x-1.5"><Icon className="w-3.5 h-3.5 text-amber-400" /><span>{title}</span></span>
        <button type="button" onClick={onClose} className="text-slate-400 hover:text-white font-bold text-sm" aria-label={t.closeBtn}>×</button>
      </div>
      {children}
    </div>
  );
}

function ChatPanel({ t, layout, messages, dataChannelOpen, draft, onDraftChange, onSendChat, onClose }) {
  const submit = () => {
    if (onSendChat(draft)) onDraftChange('');
  };
  const [announce, setAnnounce] = useState('');
  useEffect(() => {
    const peerMessages = messages.filter(m => m.sender === 'peer');
    if (peerMessages.length > 0) {
      const last = peerMessages[peerMessages.length - 1];
      setAnnounce(`Nuevo mensaje: ${last.text}`);
    }
  }, [messages]);
  return (
    <PanelFrame t={t} title={t.chatTitle} icon={MessageSquare} layout={layout} onClose={onClose}>
      <span className="absolute w-px h-px p-0 -m-px overflow-hidden whitespace-nowrap border-0" aria-live="polite">{announce}</span>
      <div className="flex-1 p-3 overflow-y-auto space-y-2 text-xs">
        {messages.length === 0
          ? <p className="text-slate-400 text-center mt-24">{t.chatEmpty}</p>
          : messages.map((message, idx) => (
            <div key={message.id || idx} className={`p-2.5 rounded-2xl break-words ${message.sender === 'me' ? 'bg-amber-950/60 border border-amber-800/60 text-amber-200 ml-6' : 'bg-slate-800 text-slate-200 mr-6'}`}>{message.text}</div>
          ))}
      </div>
      <div className="p-2.5 bg-slate-950 border-t border-slate-800 flex items-center space-x-2">
        <input type="text" maxLength={4000} placeholder={dataChannelOpen ? t.chatPlaceholder : t.channelNotReady} value={draft} onChange={e => onDraftChange(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') submit(); }} className="flex-1 min-w-0 bg-slate-900 border border-slate-800 rounded-xl px-3 py-2 text-xs text-slate-100 focus:outline-none focus:border-amber-500" />
        <button type="button" onClick={submit} disabled={!dataChannelOpen} className="px-3 py-2 bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 rounded-xl text-xs font-bold">{t.sendBtn}</button>
      </div>
    </PanelFrame>
  );
}

function TransferItem({ t, transfer }) {
  const transferred = transfer.direction === 'sent' ? transfer.sent : transfer.received;
  const percent = Math.min(100, (transferred / transfer.size) * 100);
  return (
    <div className="bg-slate-950 border border-slate-800 rounded-xl p-2.5 text-xs">
      <div className="flex justify-between gap-2"><span className="truncate text-slate-200">{transfer.name}</span><span className="text-slate-400">
        {transfer.status === 'sending' ? t.fileStatusSending : transfer.status === 'receiving' ? t.fileStatusReceiving : transfer.status === 'complete' ? t.fileStatusComplete : transfer.status === 'error' ? t.fileStatusError : transfer.status}
      </span></div>
      <div className="h-1.5 bg-slate-800 rounded-full mt-2 overflow-hidden"><div className="h-full bg-amber-500" style={{ width: `${percent}%` }}></div></div>
      {transfer.url && <a href={transfer.url} download={transfer.name} className="mt-2 inline-flex items-center space-x-1 text-amber-400 font-bold"><Download className="w-3 h-3" /><span>{t.downloadFile}</span></a>}
    </div>
  );
}

function FilesPanel({ t, layout, transfers, dataChannelOpen, onSendFile, onClose }) {
  const submit = file => {
    if (file) onSendFile(file);
  };
  return (
    <PanelFrame t={t} title={t.filesTitle} icon={Folder} layout={layout} onClose={onClose}>
      <div className="flex-1 p-4 overflow-y-auto" onDragOver={event => event.preventDefault()} onDrop={event => { event.preventDefault(); submit(event.dataTransfer.files[0]); }}>
        <div className="flex flex-col items-center justify-center text-center mb-4">
          <div className="w-12 h-12 rounded-2xl bg-amber-500/10 text-amber-400 flex items-center justify-center mb-3"><HardDrive className="w-6 h-6" /></div>
          <p className="text-xs font-bold text-white mb-1">{t.filesDrop}</p>
          <p className="text-xs text-slate-400 mb-4">{t.filesEncrypted}</p>
          <label className={`px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold rounded-xl cursor-pointer border border-slate-700 ${!dataChannelOpen ? 'opacity-50 pointer-events-none' : ''}`}>
            {t.filesBrowse}<input type="file" className="hidden" disabled={!dataChannelOpen} onChange={event => { submit(event.target.files[0]); event.target.value = ''; }} />
          </label>
        </div>
        <div className="space-y-2">
          {transfers.map(transfer => <TransferItem key={transfer.id} t={t} transfer={transfer} />)}
        </div>
      </div>
    </PanelFrame>
  );
}

export default function SessionPanels({ t, openPanel, onClose, inline = false, dataChannelOpen, messages, transfers, onSendChat, onSendFile }) {
  // Kept here so an unsent message survives closing the chat or switching panels.
  const [draft, setDraft] = useState('');
  if (openPanel === 'chat') {
    const layout = inline ? INLINE_LAYOUT : `${FLOATING_LAYOUT} w-80`;
    return <ChatPanel t={t} layout={layout} messages={messages} dataChannelOpen={dataChannelOpen} draft={draft} onDraftChange={setDraft} onSendChat={onSendChat} onClose={onClose} />;
  }
  if (openPanel === 'files') {
    const layout = inline ? INLINE_LAYOUT : `${FLOATING_LAYOUT} w-[22rem]`;
    return <FilesPanel t={t} layout={layout} transfers={transfers} dataChannelOpen={dataChannelOpen} onSendFile={onSendFile} onClose={onClose} />;
  }
  return null;
}
