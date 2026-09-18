import React, { useEffect, useState } from 'react';
import { api, viewAuthenticated } from '../../api/client';
import { AlertBanner, humanizeHospitalError } from '../notify/NotifyContext';
import { PdfViewerModal } from '../pdf/PdfViewer';

function computeFlag(value, component) {
  if (value === '' || value == null) return '';
  const n = Number(value);
  if (Number.isNaN(n)) return '';
  if (component.ref_low != null && n < Number(component.ref_low)) return 'L';
  if (component.ref_high != null && n > Number(component.ref_high)) return 'H';
  if (component.ref_low != null || component.ref_high != null) return 'N';
  return '';
}

function midNormalValue(component) {
  const low = component.ref_low != null ? Number(component.ref_low) : null;
  const high = component.ref_high != null ? Number(component.ref_high) : null;
  if (low != null && high != null && !Number.isNaN(low) && !Number.isNaN(high)) {
    const mid = (low + high) / 2;
    return Number.isInteger(low) && Number.isInteger(high)
      ? String(Math.round(mid))
      : String(Math.round(mid * 100) / 100);
  }
  if (low != null && !Number.isNaN(low)) return String(low);
  if (high != null && !Number.isNaN(high)) return String(high);
  return '';
}

export function LabDeskPanel({ notify }) {
  const [labOrders, setLabOrders] = useState([]);
  const [lisError, setLisError] = useState('');
  const [selected, setSelected] = useState(null);
  const [panel, setPanel] = useState(null);
  const [componentValues, setComponentValues] = useState({});
  const [componentFlags, setComponentFlags] = useState({});
  const [flagOverrides, setFlagOverrides] = useState({});
  const [remarks, setRemarks] = useState('');
  const [freeText, setFreeText] = useState('');
  const [attachment, setAttachment] = useState(null);
  const [busy, setBusy] = useState(false);
  const [aiBusy, setAiBusy] = useState(false);
  const [pdf, setPdf] = useState({ open: false, path: '', title: '', filename: '' });

  const load = async () => {
    try {
      const data = await api('/api/lab-orders');
      setLabOrders(Array.isArray(data) ? data : []);
    } catch (e) {
      notify.error('Lab queue unavailable', humanizeHospitalError(e));
    }
  };

  useEffect(() => {
    load();
  }, []);

  const openResultEntry = async (order) => {
    setSelected(order);
    setRemarks('');
    setFreeText('');
    setAttachment(null);
    setComponentValues({});
    setComponentFlags({});
    setFlagOverrides({});
    try {
      const p = await api(`/api/lab-orders/panels/${encodeURIComponent(order.test_code)}`);
      setPanel(p);
      if (p.components?.length) {
        const init = {};
        const flags = {};
        p.components.forEach((c) => {
          init[c.code] = '';
          flags[c.code] = '';
        });
        setComponentValues(init);
        setComponentFlags(flags);
      } else {
        setPanel({ ...p, freeform: true });
      }
    } catch {
      setPanel({ freeform: true, components: [] });
    }
  };

  const setComponentValue = (code, value, component) => {
    setComponentValues((prev) => ({ ...prev, [code]: value }));
    setFlagOverrides((prev) => {
      const next = { ...prev };
      delete next[code];
      return next;
    });
    setComponentFlags((prev) => ({
      ...prev,
      [code]: computeFlag(value, component),
    }));
  };

  const fillNormal = (component) => {
    const mid = midNormalValue(component);
    if (mid) {
      setComponentValue(component.code, mid, component);
    } else {
      setFlagOverrides((prev) => ({ ...prev, [component.code]: 'N' }));
      setComponentFlags((prev) => ({ ...prev, [component.code]: 'N' }));
    }
  };

  const effectiveFlag = (code) =>
    flagOverrides[code] != null ? flagOverrides[code] : componentFlags[code] || '';

  const accept = async (id) => {
    setLisError('');
    try {
      await api(`/api/lab-orders/${id}/accept`, { method: 'POST', body: '{}' });
      notify.info('Sample accepted', 'Ready for structured result entry.');
      load();
    } catch (e) {
      setLisError(humanizeHospitalError(e));
      notify.error('Unable to accept order', e.message);
    }
  };

  const cancel = async (id) => {
    setLisError('');
    try {
      await api(`/api/lab-orders/${id}/cancel`, { method: 'POST', body: '{}' });
      notify.success('Order cancelled', 'Investigation removed and billing updated.');
      load();
    } catch (e) {
      setLisError(humanizeHospitalError(e));
      notify.warning('Cancellation blocked', e.message);
    }
  };

  const openAttachment = async (order) => {
    try {
      await viewAuthenticated(`/api/lab-orders/${order.id}/attachment`);
    } catch (e) {
      notify.error('Attachment unavailable', humanizeHospitalError(e));
    }
  };

  const buildComponentsPayload = () =>
    (panel?.components || []).map((c) => ({
      code: c.code,
      name: c.name,
      value: componentValues[c.code],
      unit: c.unit,
      ref_low: c.ref_low,
      ref_high: c.ref_high,
      ref_note: c.ref_note,
      flag: effectiveFlag(c.code) || undefined,
    }));

  const generateAiRemarks = async () => {
    if (!selected) return;
    setAiBusy(true);
    setLisError('');
    try {
      const data = await api('/api/lab-orders/remarks/suggest', {
        method: 'POST',
        body: JSON.stringify({
          test_name: selected.test_name,
          test_code: selected.test_code,
          patient_name: selected.full_name,
          gender: selected.gender,
          components: buildComponentsPayload(),
          free_text: freeText,
          remarks,
        }),
      });
      setRemarks(data.remarks || '');
      notify.success('AI draft ready', 'Review and edit remarks before publishing.');
    } catch (e) {
      const text = humanizeHospitalError(e);
      setLisError(text);
      notify.error('AI remarks unavailable', text);
    } finally {
      setAiBusy(false);
    }
  };

  const submitResult = async () => {
    if (!selected) return;
    setBusy(true);
    setLisError('');
    try {
      const body =
        panel?.components?.length && !panel.freeform
          ? {
              components: buildComponentsPayload(),
              remarks,
            }
          : {
              result_data: { value: freeText, remarks },
              remarks,
            };

      if (panel?.components?.length && !panel.freeform) {
        const any = body.components.some((c) => String(c.value || '').trim());
        if (!any && !attachment) {
          notify.warning('Enter values', 'Fill at least one component or attach a file before submitting.');
          setBusy(false);
          return;
        }
      } else if (!String(freeText || '').trim() && !attachment) {
        notify.warning('Enter result', 'Result text or an attached file is required for this test.');
        setBusy(false);
        return;
      }

      const orderSnap = selected;
      const form = new FormData();
      form.append('payload', JSON.stringify(body));
      if (attachment) form.append('attachment', attachment);

      const res = await api(`/api/lab-orders/${selected.id}/result`, {
        method: 'POST',
        body: form,
      });
      notify.success(
        'Result verified',
        res.attachmentName
          ? `Report ready. Attachment saved: ${res.attachmentName}.`
          : 'Professional lab report is ready to view.'
      );
      setSelected(null);
      setPanel(null);
      setAttachment(null);
      load();
      if (res.pdfUrl) {
        setPdf({
          open: true,
          path: res.pdfUrl,
          title: `${orderSnap.test_name} — Lab Report`,
          filename: `lab-report-${orderSnap.uhid}-${orderSnap.test_code}.pdf`,
        });
      }
    } catch (e) {
      setLisError(humanizeHospitalError(e));
      notify.error('Result not saved', e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <div className="panel-header">
        <h2>Lab Desk</h2>
        <p>
          Work through lab orders here: accept the sample, enter values, add remarks, then publish the
          report. Doctors can open the PDF from Medical Records.
        </p>
      </div>

      {lisError && (
        <AlertBanner tone="error" title="Lab policy" onClose={() => setLisError('')}>
          {lisError}
        </AlertBanner>
      )}

      <div className="grid-2col" style={{ gridTemplateColumns: '1.1fr 0.9fr' }}>
        <div className="sub-card">
          <h3>Orders waiting</h3>
          <div className="table-container">
            <table className="custom-table">
              <thead>
                <tr>
                  <th>UHID</th>
                  <th>Investigation</th>
                  <th>Status</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {labOrders.length === 0 ? (
                  <tr>
                    <td colSpan={4} style={{ textAlign: 'center', color: 'var(--text-muted)' }}>
                      No lab orders right now
                    </td>
                  </tr>
                ) : (
                  labOrders.map((order) => (
                    <tr key={order.id}>
                      <td>
                        <div>{order.uhid}</div>
                        {order.full_name ? (
                          <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>{order.full_name}</div>
                        ) : null}
                      </td>
                      <td>
                        <strong>{order.test_name}</strong> ({order.test_code})
                      </td>
                      <td>
                        <span
                          className={`badge ${
                            order.status === 'ORDERED'
                              ? 'warning'
                              : order.status === 'ACCEPTED'
                                ? 'info'
                                : order.status === 'RESULTED'
                                  ? 'success'
                                  : 'danger'
                          }`}
                        >
                          {order.status}
                        </span>
                      </td>
                      <td>
                        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                          {order.status === 'ORDERED' && (
                            <>
                              <button
                                type="button"
                                className="btn btn-success"
                                style={{ padding: '4px 8px', fontSize: '0.75rem' }}
                                onClick={() => accept(order.id)}
                              >
                                Accept
                              </button>
                              <button
                                type="button"
                                className="btn btn-danger"
                                style={{ padding: '4px 8px', fontSize: '0.75rem' }}
                                onClick={() => cancel(order.id)}
                              >
                                Cancel
                              </button>
                            </>
                          )}
                          {order.status === 'ACCEPTED' && (
                            <button
                              type="button"
                              className="btn"
                              style={{ padding: '4px 8px', fontSize: '0.75rem' }}
                              onClick={() => openResultEntry(order)}
                            >
                              Enter results
                            </button>
                          )}
                          {order.status === 'RESULTED' && (
                            <>
                              <button
                                type="button"
                                className="btn btn-secondary"
                                style={{ padding: '4px 8px', fontSize: '0.75rem' }}
                                onClick={() =>
                                  setPdf({
                                    open: true,
                                    path: `/api/lab-orders/${order.id}/pdf`,
                                    title: `${order.test_name} — Lab Report`,
                                    filename: `lab-report-${order.uhid}-${order.test_code}.pdf`,
                                  })
                                }
                              >
                                View report
                              </button>
                              {order.has_attachment && (
                                <button
                                  type="button"
                                  className="btn btn-secondary"
                                  style={{ padding: '4px 8px', fontSize: '0.75rem' }}
                                  onClick={() => openAttachment(order)}
                                >
                                  View file
                                </button>
                              )}
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>

        <div className="sub-card">
          <h3>Result entry</h3>
          {!selected ? (
            <div style={{ textAlign: 'center', color: 'var(--text-muted)', padding: '40px 0' }}>
              Choose an <strong>Accepted</strong> order on the left, then enter results here.
            </div>
          ) : (
            <div>
              <div
                style={{
                  background: 'var(--surface-soft-2)',
                  padding: 12,
                  borderRadius: 8,
                  marginBottom: 14,
                }}
              >
                <strong>{selected.test_name}</strong> ({selected.test_code})
                <div className="visit-queue-meta">UHID {selected.uhid}</div>
                {panel?.section && (
                  <div className="visit-queue-meta" style={{ color: 'var(--info)' }}>
                    Section: {panel.section}
                  </div>
                )}
              </div>

              {panel?.components?.length && !panel.freeform ? (
                <div className="table-container">
                  <table className="custom-table">
                    <thead>
                      <tr>
                        <th>Component</th>
                        <th>Value</th>
                        <th>Unit</th>
                        <th>Reference</th>
                        <th>Flag</th>
                      </tr>
                    </thead>
                    <tbody>
                      {panel.components.map((c) => {
                        const flag = effectiveFlag(c.code);
                        return (
                          <tr key={c.code}>
                            <td>{c.name}</td>
                            <td>
                              <input
                                className="form-input"
                                style={{ minWidth: 90 }}
                                value={componentValues[c.code] || ''}
                                onChange={(e) => setComponentValue(c.code, e.target.value, c)}
                              />
                            </td>
                            <td>{c.unit || '—'}</td>
                            <td>
                              {c.ref_note ||
                                (c.ref_low != null && c.ref_high != null
                                  ? `${c.ref_low} - ${c.ref_high}`
                                  : '—')}
                            </td>
                            <td>
                              <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                                <span
                                  style={{
                                    fontWeight: 700,
                                    color: flag === 'H' || flag === 'L' ? '#dc2626' : flag === 'N' ? '#059669' : undefined,
                                    minWidth: '1.2rem',
                                  }}
                                >
                                  {flag || '—'}
                                </span>
                                <button
                                  type="button"
                                  className="btn btn-secondary"
                                  style={{ padding: '2px 8px', fontSize: '0.75rem' }}
                                  title="Fill / mark Normal (N)"
                                  onClick={() => fillNormal(c)}
                                >
                                  N
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                  <p style={{ marginTop: 8, fontSize: '0.8rem', color: 'var(--text-muted)' }}>
                    Tip: values outside the reference range show <strong>H</strong> (high) or{' '}
                    <strong>L</strong> (low). Press <strong>N</strong> to fill a normal mid-range value.
                  </p>
                </div>
              ) : (
                <div className="form-group">
                  <label>Result / analysis</label>
                  <textarea
                    className="form-textarea"
                    rows={5}
                    placeholder="Enter narrative result for this investigation"
                    value={freeText}
                    onChange={(e) => setFreeText(e.target.value)}
                  />
                </div>
              )}

              <div className="form-group" style={{ marginTop: 12 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                  <label style={{ margin: 0 }}>Remarks (optional)</label>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    style={{ padding: '4px 10px', fontSize: '0.75rem' }}
                    disabled={aiBusy || busy}
                    onClick={generateAiRemarks}
                  >
                    {aiBusy ? 'Writing…' : 'Generate with AI'}
                  </button>
                </div>
                <textarea
                  className="form-textarea"
                  rows={3}
                  style={{ marginTop: 8 }}
                  value={remarks}
                  onChange={(e) => setRemarks(e.target.value)}
                  placeholder="Optional notes for the report. Type your own, or use Generate with AI and edit before publishing."
                />
              </div>

              <div className="form-group" style={{ marginTop: 12 }}>
                <label>Attach file (optional)</label>
                <input
                  className="form-input"
                  type="file"
                  accept=".pdf,image/jpeg,image/png,image/webp,image/gif,application/pdf"
                  onChange={(e) => setAttachment(e.target.files?.[0] || null)}
                />
                <div style={{ marginTop: 6, fontSize: '0.8rem', color: 'var(--text-muted)' }}>
                  Optional PDF or image (max 10 MB) — for X-ray, scan, or external reports.
                  {attachment ? ` Selected: ${attachment.name}` : ''}
                </div>
              </div>

              <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
                <button type="button" className="btn btn-success btn-full" disabled={busy} onClick={submitResult}>
                  Publish report
                </button>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => {
                    setSelected(null);
                    setPanel(null);
                    setAttachment(null);
                  }}
                >
                  Cancel
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      <PdfViewerModal
        open={pdf.open}
        path={pdf.path}
        title={pdf.title}
        filename={pdf.filename}
        onClose={() => setPdf({ open: false, path: '', title: '', filename: '' })}
      />
    </div>
  );
}
