/** Format who recorded vitals for display across nurse/doctor/records UIs. */
export function formatVitalsRecorder(vitals) {
  if (!vitals) return '';
  const name = vitals.recorded_by_name || vitals.recorded_by_email;
  if (!name && !vitals.recorded_at) return '';
  const role = vitals.recorded_by_role
    ? String(vitals.recorded_by_role).replace(/_/g, ' ')
    : '';
  let when = '';
  if (vitals.recorded_at) {
    try {
      when = new Date(vitals.recorded_at).toLocaleString('en-IN', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      });
    } catch {
      when = String(vitals.recorded_at);
    }
  }
  const who = name ? (role ? `${name} (${role})` : name) : 'Unknown staff';
  return when ? `Recorded by ${who} · ${when}` : `Recorded by ${who}`;
}
