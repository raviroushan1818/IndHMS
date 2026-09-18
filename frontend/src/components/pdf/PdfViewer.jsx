import React, { useEffect, useState } from 'react';
import { fetchPdfBlob, downloadAuthenticated } from '../../api/client';
import './pdfViewer.css';

/**
 * In-app PDF viewer modal — View by default; Download optional.
 */
export function PdfViewerModal({ open, path, title = 'Document', filename = 'document.pdf', onClose }) {
  const [url, setUrl] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!open || !path) return undefined;
    let revoked = false;
    let objectUrl = '';
    setLoading(true);
    setError('');
    setUrl('');
    fetchPdfBlob(path)
      .then((u) => {
        if (revoked) {
          URL.revokeObjectURL(u);
          return;
        }
        objectUrl = u;
        setUrl(u);
      })
      .catch((e) => setError(e.message || 'Failed to load PDF'))
      .finally(() => setLoading(false));
    return () => {
      revoked = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [open, path]);

  if (!open) return null;

  return (
    <div className="pdf-modal-backdrop" role="dialog" aria-modal="true" aria-label={title}>
      <div className="pdf-modal">
        <header className="pdf-modal-header">
          <strong>{title}</strong>
          <div className="pdf-modal-actions">
            {url && (
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() =>
                  downloadAuthenticated(path, filename).catch(() => {
                    /* ignore */
                  })
                }
              >
                Download
              </button>
            )}
            {url && (
              <a className="btn btn-secondary" href={url} target="_blank" rel="noreferrer">
                Open tab
              </a>
            )}
            <button type="button" className="btn btn-secondary" onClick={onClose}>
              Close
            </button>
          </div>
        </header>
        <div className="pdf-modal-body">
          {loading && <div className="pdf-modal-status">Loading PDF…</div>}
          {error && <div className="pdf-modal-status error">{error}</div>}
          {url && !loading && !error && (
            <iframe title={title} src={url} className="pdf-frame" />
          )}
        </div>
      </div>
    </div>
  );
}
