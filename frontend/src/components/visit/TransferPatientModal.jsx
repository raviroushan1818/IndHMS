import React, { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { api } from '../../api/client';
import { humanizeHospitalError } from '../notify/NotifyContext';
import {
  CARE_LOCATIONS,
  WARD_TYPE_LABELS,
  groupVacantBedsByWardType,
} from '../../layouts/clinicalNav';
import './visit.css';

/**
 * Shared ADT transfer modal — Bed Board chart and Doctor Station.
 * Portaled to document.body above the bed-chart overlay.
 */
export function TransferPatientModal({
  open,
  onClose,
  notify,
  beds = [],
  encounterId,
  patientName,
  uhid,
  currentLabel,
  excludeBedId,
  onTransferred,
}) {
  const [locFilter, setLocFilter] = useState('ALL');
  const [toBedId, setToBedId] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);

  const vacantForPicker = useMemo(() => {
    const loc = CARE_LOCATIONS.find((c) => c.id === locFilter);
    let list = (beds || []).filter(
      (b) => b.bed_status === 'VACANT' && String(b.bed_id) !== String(excludeBedId || '')
    );
    if (loc?.wardTypes) {
      const allowed = new Set(loc.wardTypes.map((t) => String(t).toUpperCase()));
      list = list.filter((b) => allowed.has(String(b.ward_type || '').toUpperCase()));
    }
    return list;
  }, [beds, locFilter, excludeBedId]);

  const grouped = useMemo(() => groupVacantBedsByWardType(vacantForPicker), [vacantForPicker]);

  if (!open) return null;

  const submit = async () => {
    if (!encounterId) return;
    if (!toBedId) {
      notify.error('Select a bed', 'Choose a vacant destination bed.');
      return;
    }
    if (!reason.trim()) {
      notify.error('Reason required', 'Enter why the patient is being transferred.');
      return;
    }
    try {
      setBusy(true);
      const res = await api(`/api/encounters/${encounterId}/transfer`, {
        method: 'POST',
        body: JSON.stringify({ to_bed_id: toBedId, reason: reason.trim() }),
      });
      notify.success('Patient transferred', res.message || res.bed_label);
      setToBedId('');
      setReason('');
      setLocFilter('ALL');
      onTransferred?.(res);
      onClose?.();
    } catch (e) {
      notify.error('Transfer failed', humanizeHospitalError(e));
    } finally {
      setBusy(false);
    }
  };

  return createPortal(
    <div
      className="referral-modal-backdrop transfer-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Transfer patient"
    >
      <div className="referral-modal">
        <div className="referral-modal-header">
          <div>
            <h3>Transfer patient</h3>
            <p>
              {patientName || 'Patient'}
              {uhid ? ` · ${uhid}` : ''}
              {currentLabel ? ` · currently ${currentLabel}` : ''}
            </p>
          </div>
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={busy}>
            Close
          </button>
        </div>
        <div className="referral-modal-body">
          <p style={{ margin: '0 0 12px', color: 'var(--text-muted)', fontSize: '0.9rem' }}>
            Move within the hospital: Emergency ↔ ICU ↔ General Ward ↔ OT Recovery. Same visit
            continues; the old bed goes to cleaning.
          </p>
          <div className="care-loc-chips" role="group" aria-label="Destination location">
            {CARE_LOCATIONS.map((c) => (
              <button
                key={c.id}
                type="button"
                className={`care-loc-chip ${locFilter === c.id ? 'on' : ''}`}
                onClick={() => {
                  setLocFilter(c.id);
                  setToBedId('');
                }}
              >
                {c.label}
              </button>
            ))}
          </div>
          <label className="form-field">
            <span>Destination bed *</span>
            <select
              className="form-input"
              value={toBedId}
              onChange={(e) => setToBedId(e.target.value)}
            >
              <option value="">— Select vacant bed —</option>
              {grouped.map((g) => (
                <optgroup key={g.type} label={g.label || WARD_TYPE_LABELS[g.type] || g.type}>
                  {g.beds.map((b) => (
                    <option key={b.bed_id} value={b.bed_id}>
                      {b.ward_name} · {b.bed_number}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
            {vacantForPicker.length === 0 && (
              <span className="field-hint" style={{ color: 'var(--danger, #b91c1c)' }}>
                No vacant beds in this location. Free a bed or choose another filter.
              </span>
            )}
          </label>
          <label className="form-field">
            <span>Reason *</span>
            <textarea
              className="form-input"
              rows={2}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="e.g. Step-down from ICU, crash to Emergency, post-op recovery"
            />
          </label>
        </div>
        <div className="referral-modal-footer">
          <button type="button" className="btn btn-secondary" disabled={busy} onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy || !toBedId || !reason.trim()}
            onClick={submit}
          >
            {busy ? 'Transferring…' : 'Confirm transfer'}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
