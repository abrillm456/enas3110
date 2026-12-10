// One person's texts with Eutaktos. Stands in for their phone while real SMS is off.
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

let phone = new URLSearchParams(location.search).get('phone') || '';
let shown = '';
let count = -1;
let unread = 0;
let name = '';

async function api(method, url, body) {
  const res = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error || 'Something went wrong.');
  return json;
}

const linkify = (text) => esc(text).replace(/https?:\/\/[^\s<]*[^\s<.,;:!?)]/g, (u) => `<a href="${u}" target="_blank" rel="noopener">${u}</a>`);
const setTitle = () => { document.title = `${unread ? `(${unread}) ` : ''}${name ? `${name} · texts` : 'Chapter Eutaktos'}`; };

function show(messages) {
  // Count texts that arrive while this window is in the background, like a phone's badge.
  const incoming = messages.filter((m) => m.dir === 'out').length;
  if (count >= 0 && incoming > count && (document.hidden || !document.hasFocus())) unread += incoming - count;
  count = incoming;
  setTitle();
  const key = JSON.stringify(messages);
  if (key === shown) return;
  shown = key;
  const el = $('thread');
  el.innerHTML = messages.length
    ? messages.map((m) => `<div class="bubble ${m.dir}">${linkify(m.body)}</div>`).join('')
    : '<p class="thread-empty">No messages yet.</p>';
  el.scrollTop = el.scrollHeight;
}

function mode(open) {
  $('open-form').hidden = open;
  $('thread').hidden = !open;
  $('phone-form').hidden = !open;
}

async function load() {
  if (!phone) return mode(false);
  try {
    const { person, messages } = await api('GET', '/api/text/thread?phone=' + encodeURIComponent(phone));
    name = person.name;
    $('who').textContent = `${person.name} · ${person.role}`;
    mode(true);
    show(messages);
  } catch (err) {
    mode(false);
    $('who').textContent = '';
    $('open-phone').value = phone;
    $('open-error').textContent = err.message;
    phone = '';
  }
}

$('open-form').onsubmit = (e) => {
  e.preventDefault();
  $('open-error').textContent = '';
  phone = $('open-phone').value.trim();
  history.replaceState(null, '', '/text?phone=' + encodeURIComponent(phone));
  load();
};

async function send() {
  const box = $('phone-text');
  const text = box.value.trim();
  if (!text || !phone) return;
  box.value = '';
  const { messages } = await api('POST', '/api/text/send', { phone, text });
  show(messages);
}
$('phone-form').onsubmit = (e) => { e.preventDefault(); send(); };
$('phone-text').onkeydown = (e) => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(); }
};
const seen = () => { unread = 0; setTitle(); };
window.addEventListener('focus', seen);
document.addEventListener('visibilitychange', () => { if (!document.hidden) seen(); });

load();
setInterval(() => { if (phone && !$('thread').hidden) load(); }, 1200);
