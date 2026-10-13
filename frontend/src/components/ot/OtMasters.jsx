import React, { useState } from 'react';
import { api } from '../../api/client';
import { humanizeHospitalError } from '../notify/NotifyContext';
import { Modal } from '../rx/Modal';

const money = (n) => `₹${Number(n || 0).toLocaleString('en-IN')}`;

export function OtMasters({ meta, notify, onChanged }) {
  const [room, setRoom] = useState(null);
  const [proc, setProc] = useState(null);

  const save = async (path, body, msg) => {
    try {
      await api(path, { method: 'POST', body: JSON.stringify(body) });
      notify.success(msg);
      setRoom(null);
      setProc(null);
      onChanged();
    } catch (e) {
      notify.error('Could not save', humanizeHospitalError(e));
    }
  };
  const toggle = async (path, is_active) => {
    try {
      await api(path, { method: 'PATCH', body: JSON.stringify({ is_active }) });
      onChanged();
    } catch (e) {
      notify.error('Could not update', humanizeHospitalError(e));
    }
  };

  return (
    <div className="rx-grid-2 ot-masters">
      <div>
        <div className="rx-block-head">
          <h4>OT rooms</h4>
          <button type="button" className="btn btn-primary rx-sm" onClick={() => setRoom({ code: '', name: '', room_type: 'GENERAL', hourly_rate: 0, equipment: '' })}>Add room</button>
        </div>
        <table className="rx-mini-table">
          <thead><tr><th>Code</th><th>Name</th><th>Type</th><th>Per hour</th><th /></tr></thead>
          <tbody>
            {meta.rooms.map((r) => (
              <tr key={r.id} style={{ opacity: r.is_active ? 1 : 0.5 }}>
                <td>{r.code}</td><td>{r.name}</td><td>{r.room_type}</td><td>{money(r.hourly_rate)}</td>
                <td>
                  <button type="button" className="rx-link-btn" onClick={() => setRoom({ ...r })}>Edit</button>
                  <button type="button" className="rx-link-btn" onClick={() => toggle(`/api/ot/rooms/${r.id}`, !r.is_active)}>{r.is_active ? 'Disable' : 'Enable'}</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div>
        <div className="rx-block-head">
          <h4>Procedures & packages</h4>
          <button type="button" className="btn btn-primary rx-sm" onClick={() => setProc({ code: '', name: '', specialty: '', default_duration_min: 60, anaesthesia_type: '', package_price: 0, surgeon_fee: 0, anaesthetist_fee: 0, op_note_template: '' })}>Add procedure</button>
        </div>
        <div className="rx-table-wrap" style={{ maxHeight: 520 }}>
          <table className="rx-mini-table">
            <thead><tr><th>Procedure</th><th>Mins</th><th>Package</th><th>Surgeon</th><th>Anaes.</th><th /></tr></thead>
            <tbody>
              {meta.procedures.map((p) => (
                <tr key={p.id} style={{ opacity: p.is_active ? 1 : 0.5 }}>
                  <td>{p.name}<div className="rx-muted">{p.specialty} · {p.anaesthesia_type || '—'}</div></td>
                  <td>{p.default_duration_min}</td><td>{money(p.package_price)}</td><td>{money(p.surgeon_fee)}</td><td>{money(p.anaesthetist_fee)}</td>
                  <td>
                    <button type="button" className="rx-link-btn" onClick={() => setProc({ ...p })}>Edit</button>
                    <button type="button" className="rx-link-btn" onClick={() => toggle(`/api/ot/procedures/${p.id}`, !p.is_active)}>{p.is_active ? 'Disable' : 'Enable'}</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="rx-muted">“Post OT charges” bills package + fees + room hours + priced non-store items. Store-issued items bill automatically via the store.</p>
      </div>

      {room && (
        <Modal title={room.id ? 'Edit OT room' : 'Add OT room'} onClose={() => setRoom(null)} width={520}
          footer={<><button type="button" className="btn btn-secondary" onClick={() => setRoom(null)}>Cancel</button><button type="button" className="btn btn-primary" onClick={() => save('/api/ot/rooms', room, 'Room saved')}>Save</button></>}>
          <div className="ot-grid-3">
            <label className="ot-field"><span>Code</span><input className="form-input" disabled={Boolean(room.id)} value={room.code} onChange={(e) => setRoom({ ...room, code: e.target.value })} /></label>
            <label className="ot-field"><span>Name</span><input className="form-input" value={room.name} onChange={(e) => setRoom({ ...room, name: e.target.value })} /></label>
            <label className="ot-field"><span>Type</span>
              <select className="form-select" value={room.room_type} onChange={(e) => setRoom({ ...room, room_type: e.target.value })}>
                {['GENERAL', 'MAJOR', 'MINOR', 'MODULAR', 'LABOUR', 'CATH_LAB', 'DAY_CARE'].map((t) => <option key={t}>{t}</option>)}
              </select>
            </label>
          </div>
          <label className="ot-field"><span>Charge per hour (₹)</span><input type="number" className="form-input" value={room.hourly_rate} onChange={(e) => setRoom({ ...room, hourly_rate: e.target.value })} /></label>
          <label className="ot-field"><span>Equipment</span><textarea className="form-textarea" rows={2} value={room.equipment || ''} onChange={(e) => setRoom({ ...room, equipment: e.target.value })} placeholder="Laparoscopy tower, C-arm, harmonic…" /></label>
        </Modal>
      )}

      {proc && (
        <Modal title={proc.id ? 'Edit procedure' : 'Add procedure'} onClose={() => setProc(null)} width={680}
          footer={<><button type="button" className="btn btn-secondary" onClick={() => setProc(null)}>Cancel</button><button type="button" className="btn btn-primary" disabled={!proc.name?.trim()} onClick={() => save('/api/ot/procedures', proc, 'Procedure saved')}>Save</button></>}>
          <div className="ot-grid-3">
            <label className="ot-field ot-span-2"><span>Name</span><input className="form-input" value={proc.name} onChange={(e) => setProc({ ...proc, name: e.target.value })} /></label>
            <label className="ot-field"><span>Code</span><input className="form-input" disabled={Boolean(proc.id)} placeholder="auto" value={proc.code} onChange={(e) => setProc({ ...proc, code: e.target.value })} /></label>
          </div>
          <div className="ot-grid-3">
            <label className="ot-field"><span>Speciality</span><input className="form-input" value={proc.specialty || ''} onChange={(e) => setProc({ ...proc, specialty: e.target.value })} /></label>
            <label className="ot-field"><span>Default minutes</span><input type="number" className="form-input" value={proc.default_duration_min} onChange={(e) => setProc({ ...proc, default_duration_min: e.target.value })} /></label>
            <label className="ot-field"><span>Anaesthesia</span>
              <select className="form-select" value={proc.anaesthesia_type || ''} onChange={(e) => setProc({ ...proc, anaesthesia_type: e.target.value })}>
                <option value="">—</option>{meta.anaesthesia_types.map((a) => <option key={a}>{a}</option>)}
              </select>
            </label>
          </div>
          <div className="ot-grid-3">
            <label className="ot-field"><span>Package price ₹</span><input type="number" className="form-input" value={proc.package_price} onChange={(e) => setProc({ ...proc, package_price: e.target.value })} /></label>
            <label className="ot-field"><span>Surgeon fee ₹</span><input type="number" className="form-input" value={proc.surgeon_fee} onChange={(e) => setProc({ ...proc, surgeon_fee: e.target.value })} /></label>
            <label className="ot-field"><span>Anaesthetist fee ₹</span><input type="number" className="form-input" value={proc.anaesthetist_fee} onChange={(e) => setProc({ ...proc, anaesthetist_fee: e.target.value })} /></label>
          </div>
          <label className="ot-field"><span>Operative note template (used by AI drafting)</span><textarea className="form-textarea" rows={8} value={proc.op_note_template || ''} onChange={(e) => setProc({ ...proc, op_note_template: e.target.value })} /></label>
        </Modal>
      )}
    </div>
  );
}
