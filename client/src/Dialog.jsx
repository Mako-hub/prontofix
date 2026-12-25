import { useEffect, useRef } from 'react';

export default function Dialog({ open, onClose, title, children, initialFocusRef }) {
  const dialogRef = useRef(null);
  const previousFocusRef = useRef(null);

  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg) return;
    if (open) {
      previousFocusRef.current = document.activeElement;
      if (!dlg.open) dlg.showModal();
      const target = initialFocusRef?.current || dlg.querySelector('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])');
      if (target) target.focus();
    } else if (dlg.open) {
      dlg.close();
    }
  }, [open, initialFocusRef]);

  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg) return;
    const handler = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose?.();
      }
    };
    dlg.addEventListener('keydown', handler);
    return () => dlg.removeEventListener('keydown', handler);
  }, [onClose]);

  useEffect(() => {
    return () => {
      if (previousFocusRef.current && previousFocusRef.current.focus) {
        previousFocusRef.current.focus();
      }
    };
  }, []);

  return (
    <dialog ref={dialogRef} className="bg-slate-900 border border-slate-800 rounded-3xl p-6 max-w-lg w-full shadow-2xl backdrop:bg-slate-950/80" aria-modal="true" aria-label={title}>
      {title && <h3 className="text-sm font-bold text-white mb-4">{title}</h3>}
      {children}
    </dialog>
  );
}
