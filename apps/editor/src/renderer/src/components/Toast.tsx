import { useEffect, useState } from 'react';
import { FILE_WINDOW } from '../keys';
import { useEditor } from '../state/store';

export function Toast() {
  const toast = useEditor((s) => s.toast);
  const setToast = useEditor((s) => s.setToast);
  const advanced = useEditor((s) => s.advanced);
  const [showDetails, setShowDetails] = useState(false);
  useEffect(() => {
    setShowDetails(false);
    // Failures with something to read stay until dismissed.
    if (!toast || (!toast.ok && toast.details)) return;
    const t = setTimeout(() => setToast(null), toast.ok ? 6000 : 10000);
    return () => clearTimeout(t);
  }, [toast, setToast]);
  if (!toast) return null;
  return (
    <div className={`toast ${toast.ok ? 'ok' : 'bad'}`} role="status">
      <div className="toast-msg">{toast.ok ? '✔' : '⚠'} {toast.message}</div>
      {toast.details && (advanced || !toast.ok) && (
        <button className="link" onClick={() => setShowDetails((v) => !v)}>{showDetails ? 'Hide details' : 'Details'}</button>
      )}
      {toast.cue && <button className="link" onClick={() => window.aee.reveal(toast.cue!)}>Show in {FILE_WINDOW}</button>}
      <button className="link" onClick={() => setToast(null)}>Dismiss</button>
      {showDetails && <pre className="toast-details">{toast.details}</pre>}
    </div>
  );
}
