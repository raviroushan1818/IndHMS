import React, { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';

/** Public page opened from the QR code on a printed prescription (pharmacy verification). */
export function RxVerifyPage() {
  const { id, token } = useParams();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    fetch(`/api/public/rx/verify/${encodeURIComponent(id)}/${encodeURIComponent(token)}`)
      .then(async (r) => {
        const d = await r.json();
        if (!r.ok) throw new Error(d.error || 'Not found');
        setData(d);
      })
      .catch((e) => setError(e.message));
  }, [id, token]);

  const box = { maxWidth: 520, margin: '40px auto', padding: 24, borderRadius: 14, background: '#fff', boxShadow: '0 10px 30px rgba(15,23,42,.12)', fontFamily: 'Inter, system-ui, sans-serif', color: '#0f172a' };
  return (
    <div style={{ minHeight: '100vh', background: '#eef2f5', padding: 16 }}>
      <div style={box}>
        <div style={{ fontSize: 13, letterSpacing: '.06em', textTransform: 'uppercase', color: '#64748b', fontWeight: 700 }}>IndHMS prescription verification</div>
        {error ? (
          <h2 style={{ color: '#b91c1c' }}>Not a valid prescription</h2>
        ) : !data ? (
          <p>Checking…</p>
        ) : (
          <>
            <h2 style={{ margin: '8px 0', color: data.valid ? '#047857' : '#b91c1c' }}>
              {data.valid ? '✓ Genuine & current' : `⚠ ${data.status === 'SUPERSEDED' ? 'Replaced by a newer version' : data.status === 'CANCELLED' ? 'Cancelled by the doctor' : 'Not signed'}`}
            </h2>
            <table style={{ width: '100%', fontSize: 14, borderCollapse: 'collapse' }}>
              <tbody>
                {[
                  ['Rx no.', data.rx_no],
                  ['Hospital', data.hospital],
                  ['Doctor', data.doctor],
                  ['Patient', data.patient_masked],
                  ['Signed', data.signed_at ? new Date(data.signed_at).toLocaleString('en-IN') : '—'],
                  ['Version', data.version],
                ].map(([k, v]) => (
                  <tr key={k}>
                    <td style={{ padding: '6px 0', color: '#64748b', width: 110 }}>{k}</td>
                    <td style={{ padding: '6px 0', fontWeight: 600 }}>{v}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <h4 style={{ marginBottom: 6 }}>Medicines</h4>
            <ol style={{ margin: 0, paddingLeft: 20, fontSize: 14 }}>
              {(data.items || []).map((i, n) => (
                <li key={n}>{i.drug_name} {i.frequency ? `· ${i.frequency}` : ''} {i.duration_text ? `· ${i.duration_text}` : ''}</li>
              ))}
            </ol>
          </>
        )}
      </div>
    </div>
  );
}
