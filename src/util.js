const TZ = 'America/New_York';

/** Today's date as YYYY-MM-DD in the chapter's timezone. */
export function today() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date());
}

/** 2026-12-09 -> "Dec 9, 2026" */
export function fmtDate(iso) {
  if (!iso) return '';
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  return new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
    .format(new Date(Date.UTC(y, m - 1, d)));
}

/** 2026-05-08 -> "May 2026" */
export function fmtMonthYear(iso) {
  if (!iso) return '';
  const [y, m] = iso.slice(0, 10).split('-').map(Number);
  return new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(y, m - 1, 1)));
}

/** "Dec 9, 2026" or "2026-12-09" -> "2026-12-09". Returns null if it isn't a date. */
export function parseDate(text) {
  const s = String(text || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const d = new Date(`${s} UTC`);
  return s && !Number.isNaN(d.getTime()) ? d.toISOString().slice(0, 10) : null;
}

/** First day of the current term: spring starts Jan 1, fall starts Jul 1. */
export function termStart(iso = today()) {
  const [y, m] = iso.split('-').map(Number);
  return `${y}-${m >= 7 ? '07' : '01'}-01`;
}

/** Academic year label for a date: Dec 2026 -> "2026–27", Mar 2027 -> "2026–27". */
export function termLabel(iso = today()) {
  const [y, m] = iso.split('-').map(Number);
  const start = m >= 7 ? y : y - 1;
  return `${start}–${String((start + 1) % 100).padStart(2, '0')}`;
}

/** Normalise to +1XXXXXXXXXX for US numbers. Returns null if it isn't a phone number. */
export function normalizePhone(raw) {
  const digits = String(raw || '').replace(/\D/g, '');
  if (digits.length === 10) return '+1' + digits;
  if (digits.length === 11 && digits[0] === '1') return '+' + digits;
  if (digits.length >= 8 && digits.length <= 15) return '+' + digits;
  return null;
}

export function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export const baseUrl = () => (process.env.APP_BASE_URL || `http://localhost:${process.env.PORT || 3000}`).replace(/\/$/, '');
