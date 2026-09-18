import React, { useCallback, useEffect, useState } from 'react';
import { api } from '../../api/client';
import { AlertBanner, humanizeHospitalError } from '../notify/NotifyContext';

export function BillingWorkspacePanel({
  notify,
  billingList = [],
  activeEncounters = [],
  billingEncId,
  onSelectEncounter,
  billDetails,
  loadBillingList,
  formatINR,
}) {
  const [busy, setBusy] = useState(false);
  const [embedUrl, setEmbedUrl] = useState('');
  const [billingDoc, setBillingDoc] = useState(null);
  const [linkInfo, setLinkInfo] = useState(null);
  const [message, setMessage] = useState({ type: '', text: '' });

  const admissions = billingList.length ? billingList : activeEncounters;

  const loadLink = useCallback(async () => {
    try {
      const data = await api('/api/billing/bridge/link');
      setLinkInfo(data);
      setMessage((m) => (m.text === 'Insufficient role permissions' ? { type: '', text: '' } : m));
    } catch (e) {
      setLinkInfo(null);
      // Link status is optional for the rest of the desk; avoid a hard error banner for
      // expected “not configured” / transient failures — sync/SSO surface their own errors.
      const text = humanizeHospitalError(e);
      if (/insufficient role|no access/i.test(text)) {
        setMessage({ type: '', text: '' });
        return;
      }
      setMessage({ type: 'error', text });
    }
  }, []);

  const loadDoc = useCallback(async (encId) => {
    if (!encId) {
      setBillingDoc(null);
      return;
    }
    try {
      const doc = await api(`/api/billing/bridge/docs/${encId}`);
      setBillingDoc(doc);
    } catch {
      setBillingDoc(null);
    }
  }, []);

  useEffect(() => {
    loadLink();
  }, [loadLink]);

  useEffect(() => {
    loadDoc(billingEncId);
    if (billingEncId && linkInfo?.link?.enabled) {
      // Best-effort draft upsert when the Billing tab selects an encounter
      api(`/api/billing/bridge/sync/encounter/${billingEncId}`, { method: 'POST' })
        .then(() => loadDoc(billingEncId))
        .catch(() => undefined);
    }
  }, [billingEncId, loadDoc, linkInfo?.link?.enabled]);

  const syncCharges = async () => {
    if (!billingEncId) {
      notify.warning('Select an admission', 'Choose a patient before syncing charges.');
      return;
    }
    try {
      setBusy(true);
      setMessage({ type: '', text: '' });
      const res = await api(`/api/billing/bridge/sync/encounter/${billingEncId}`, {
        method: 'POST',
      });
      await loadDoc(billingEncId);
      onSelectEncounter(billingEncId);
      loadBillingList?.();
      notify.success(
        'Charges synced',
        res.skipped
          ? res.reason || 'Nothing to sync'
          : `Draft invoice ${res.invoice?.billNo || ''} updated in billing.`
      );
    } catch (e) {
      const text = humanizeHospitalError(e);
      setMessage({ type: 'error', text });
      notify.error('Sync failed', text);
    } finally {
      setBusy(false);
    }
  };

  const refreshDues = async () => {
    if (!billingEncId) return;
    try {
      setBusy(true);
      await api(`/api/billing/bridge/sync/encounter/${billingEncId}/refresh`, {
        method: 'POST',
      });
      await loadDoc(billingEncId);
      onSelectEncounter(billingEncId);
      loadBillingList?.();
      notify.success('Dues refreshed', 'Payment status pulled from billing SaaS.');
    } catch (e) {
      notify.error('Refresh failed', humanizeHospitalError(e));
    } finally {
      setBusy(false);
    }
  };

  const openBillingWorkspace = async (inEmbed) => {
    try {
      setBusy(true);
      const q = billingEncId ? `?encounter_id=${encodeURIComponent(billingEncId)}` : '';
      const data = await api(`/api/billing/bridge/sso-url${q}`);
      if (inEmbed) {
        setEmbedUrl(data.url);
      } else {
        window.open(data.url, '_blank', 'noopener,noreferrer');
      }
    } catch (e) {
      notify.error('Could not open billing', humanizeHospitalError(e));
    } finally {
      setBusy(false);
    }
  };

  const linked = linkInfo?.link?.enabled && linkInfo?.link?.has_api_key;

  return (
    <div>
      <div className="panel-header">
        <h2>Hospital Billing</h2>
        <p>
          GST invoices, Cash / UPI / Card receipts, and reports run in the billing product. Clinical
          charges sync from this admission into a draft patient invoice.
        </p>
      </div>

      {message.text && (
        <AlertBanner
          tone={message.type === 'error' ? 'error' : 'info'}
          title="Billing bridge"
          onClose={() => setMessage({ type: '', text: '' })}
        >
          {message.text}
        </AlertBanner>
      )}

      {!linked && (
        <AlertBanner tone="warning" title="Billing SaaS not linked">
          Hospital admin must connect Client ID + API key under Settings → GST Billing SaaS before
          invoices can sync.
        </AlertBanner>
      )}

      <div className="sub-card">
        <h3>Admission</h3>
        <div className="form-group">
          <label>Select active admission (UHID)</label>
          <select
            className="form-select"
            value={billingEncId}
            onChange={(e) => onSelectEncounter(e.target.value)}
          >
            <option value="">— Choose patient admission —</option>
            {admissions.map((e) => (
              <option key={e.encounter_id} value={e.encounter_id}>
                {e.patient_name} ({e.uhid}) —{' '}
                {e.bed_label || e.bed_number || e.encounter_type || 'OPD'}
              </option>
            ))}
          </select>
        </div>

        {billDetails && (
          <div style={{ marginTop: 12, display: 'grid', gap: 6 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
              <span>Estimated clinical total</span>
              <strong>{formatINR(billDetails.total_amount)}</strong>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
              <span>Received (mirrored)</span>
              <strong style={{ color: 'var(--success)' }}>
                {formatINR(billDetails.paid_amount)}
              </strong>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
              <span>Outstanding</span>
              <strong
                style={{
                  color:
                    billDetails.total_amount - billDetails.paid_amount > 0
                      ? 'var(--danger)'
                      : 'var(--success)',
                }}
              >
                {formatINR(billDetails.total_amount - billDetails.paid_amount)}
              </strong>
            </div>
            {billingDoc && (
              <div className="visit-queue-meta">
                Invoice {billingDoc.bill_no || billingDoc.invoice_id} · {billingDoc.status} ·{' '}
                {billingDoc.payment_status}
              </div>
            )}
          </div>
        )}

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 16 }}>
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy || !billingEncId || !linked}
            onClick={syncCharges}
          >
            Sync charges to billing
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            disabled={busy || !billingEncId || !linked}
            onClick={refreshDues}
          >
            Refresh dues
          </button>
          <button
            type="button"
            className="btn btn-success"
            disabled={busy || !linked}
            onClick={() => openBillingWorkspace(true)}
          >
            Open billing workspace
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            disabled={busy || !linked}
            onClick={() => openBillingWorkspace(false)}
          >
            Open in new tab
          </button>
          <button type="button" className="btn btn-secondary" onClick={loadBillingList}>
            Refresh list
          </button>
        </div>
      </div>

      {embedUrl ? (
        <div className="sub-card" style={{ marginTop: 16, padding: 0, overflow: 'hidden' }}>
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              padding: '10px 14px',
              borderBottom: '1px solid var(--border-color)',
            }}
          >
            <strong>Billing SaaS</strong>
            <button type="button" className="btn btn-secondary" onClick={() => setEmbedUrl('')}>
              Close
            </button>
          </div>
          <iframe
            title="GST Billing"
            src={embedUrl}
            style={{ width: '100%', height: '72vh', border: 0, display: 'block' }}
            allow="clipboard-write"
          />
        </div>
      ) : (
        <div className="sub-card" style={{ marginTop: 16 }}>
          <p style={{ margin: 0, color: 'var(--text-secondary)' }}>
            Use <strong>Sync charges</strong> to push labs, medicines, services, and bed days into a
            draft tax invoice, then open the billing workspace to collect Cash / UPI / Card and print
            the receipt.
          </p>
        </div>
      )}
    </div>
  );
}
