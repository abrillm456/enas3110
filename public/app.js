// The administrator's app. Officers and the advisor never see it; they only text.
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

async function api(method, url, body) {
  const res = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error || 'Something went wrong.');
  return json;
}

let state = null;

// Only touch the DOM when the content changed, so polling never disturbs typing or scrolling.
function setHtml(el, html) {
  if (el.dataset.html !== html) { el.innerHTML = html; el.dataset.html = html; }
}

async function refresh() {
  state = await api('GET', '/api/state');
  render();
}

// The pink opening screen: shown for a moment before the sign-in page, then
// faded away. Someone who is already signed in goes straight to the app.
function endSplash() {
  const splash = $('splash');
  if (!splash) return;
  if (state?.signedIn) return splash.remove();
  setTimeout(() => {
    splash.classList.add('leaving');
    setTimeout(() => splash.remove(), 700);
  }, 900);
}

const PAGES = ['overview', 'cards', 'questions', 'officers', 'settings'];
let shownPage = null;
function showPage() {
  const page = PAGES.includes(location.hash.slice(1)) ? location.hash.slice(1) : 'overview';
  for (const p of PAGES) $('page-' + p).hidden = p !== page;
  // A section's blocks rise into place when you move to it (not on every refresh).
  if (page !== shownPage) {
    shownPage = page;
    const el = $('page-' + page);
    el.classList.remove('entering');
    void el.offsetWidth;
    el.classList.add('entering');
  }
  for (const a of document.querySelectorAll('[data-nav]')) {
    if (a.dataset.nav === page) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  }
}

const phone = (p) => p.replace(/^\+1(\d{3})(\d{3})(\d{4})$/, '($1) $2-$3');
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const shortDate = (iso) => new Date(iso + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
const fmtDate = (iso) => new Date(iso + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
const isDemo = () => state.chapter.storage !== 'google';
const demoPhone = () => state.provider === 'inapp';
// Demo officers have made-up numbers. On Telegram they connect by link, so they still work there.
const seedLink = () => (state.demoLogin && state.provider !== 'twilio' ? `<button class="link" data-seed>Load the demo officers</button>` : '');

function render() {
  $('signin').hidden = state.signedIn;
  $('app').hidden = !state.signedIn;
  if (!state.signedIn) {
    $('google-btn').hidden = !state.googleEnabled;
    $('demo-btn').hidden = !state.demoLogin;
    $('demo-btn').classList.toggle('primary', !state.googleEnabled);
    const problem = new URLSearchParams(location.search).get('error');
    $('signin-note').className = problem ? 'error' : 'meta';
    $('signin-note').textContent = problem === 'drive'
      ? 'Eutaktos needs permission to create files in your Google Drive. Sign in again and tick the box next to "See, edit, create, and delete only the specific Google Drive files you use with this app."'
      : problem === 'signin' ? 'The sign-in did not finish. Try again.'
      : state.googleEnabled
      ? 'Eutaktos can only open the files it creates in your Drive. It cannot see the rest.'
      : 'Google sign-in is not connected on this computer yet. The demo chapter keeps its role cards in the app.';
    return;
  }
  const ch = state.chapter;
  if (document.activeElement !== $('chapter-name')) $('chapter-name').value = ch.name;
  $('overview-title').textContent = ch.name;
  $('side-chapter').textContent = ch.name;

  const banner = $('banner');
  banner.hidden = !ch.syncError;
  if (ch.syncError) banner.textContent = `Eutaktos couldn't reach your Google Drive: ${ch.syncError}. Your answers are safe here and will be written on the next change.`;

  showPage();
  $('try-it').hidden = !(isDemo() && demoPhone());
  $('try-load').hidden = state.people.length > 0;
  renderOverview();
  renderCheckinRoles();
  renderCards();
  renderQuestions();
  renderPeople();
  renderSettings();
  renderPhone();
}

function cardPill(c) {
  if (c.filled >= c.total) return `<span class="pill ok">Complete · ${shortDate(c.updated)}</span>`;
  if (c.filled > 0) return `<span class="pill part">${c.filled} of ${c.total} answers</span>`;
  return '<span class="pill none">Not started</span>';
}

function waitingPill(q) {
  const days = Math.floor((Date.now() - new Date(q.sent_at).getTime()) / 86400000);
  return `<span class="pill none">Waiting · ${days < 1 ? 'today' : plural(days, 'day')}</span>`;
}

function waitingHtml() {
  if (!state.waiting.length) return '<p class="empty">No questions are waiting.</p>';
  return `<ul class="rows">${state.waiting.map((q) => `
    <li><span class="grow">${esc(q.question)}<span class="meta"> · ${esc(q.role)}</span></span>${waitingPill(q)}</li>`).join('')}</ul>`;
}

function renderOverview() {
  const ch = state.chapter;
  const where = isDemo()
    ? 'In the demo chapter, each card is a page in this app. With Google sign-in, each card is a Google Doc in the chapter\'s Drive.'
    : 'Each card is a Google Doc in the chapter\'s Drive.';
  setHtml($('overview-cards'), state.cards.length
    ? `<ul class="rows">${state.cards.map((c) => `
        <li><strong class="grow">${esc(c.role)}</strong>${cardPill(c)}<a href="${esc(c.url)}" target="_blank" rel="noopener">Open role card</a></li>`).join('')}</ul>
       <p class="meta">${where}</p>`
    : `<p class="empty">No role cards yet. A card is made for each role when you <a href="#officers">add your officers</a>.</p>${isDemo() ? '' : seedLink()}`);

  setHtml($('overview-waiting'), waitingHtml());

  const officers = state.people.filter((p) => !p.is_advisor).length;
  const saved = state.savedThisTerm;
  setHtml($('facts'), `
    <div><dt>Chapter Google Drive</dt><dd>${isDemo() ? 'Not connected<span class="meta">Demo chapter</span>' : esc(ch.email)}</dd></div>
    <div><dt>Your chapter's Eutaktos number</dt><dd>${state.eutaktosNumber ? esc(phone(state.eutaktosNumber)) : state.telegram ? (state.telegram.bot ? 'Telegram · @' + esc(state.telegram.bot) : 'Telegram') : 'Demo phone'}<span class="meta">${plural(officers, 'officer')} on file</span></dd></div>
    <div><dt>Answers saved this term</dt><dd>${saved.checkin + saved.advisor}<span class="meta">${saved.checkin} from check-ins, ${saved.advisor} from the advisor</span></dd></div>`);
}

// Next to the Start check-in button: who will get it, and the questions each role is asked.
function renderCheckinRoles() {
  const outgoing = state.people.filter((p) => p.is_outgoing && !p.is_advisor);
  setHtml($('checkin-roles'), outgoing.length
    ? `<ul class="checkin-roles">${outgoing.map((p) => `
        <li><span class="grow"><strong>${esc(p.role)}</strong><span class="meta"> · ${esc(p.name)}</span></span>
        <button class="btn" data-questions-role="${esc(p.role)}" aria-label="Edit questions for ${esc(p.role)}">Edit questions</button></li>`).join('')}</ul>`
    : '<p class="empty">No outgoing officers yet. Add them on the <a href="#officers">Officers</a> page; you can change each role\'s questions here before you start.</p>');
}

// Texting consent, matched by phone number. Shown only when real SMS is on.
function consentPill(p) {
  if (state.telegram) {
    return `<div class="td-pill">${p.on_telegram ? '<span class="pill ok">On Telegram</span>'
      : `<span class="pill none">Not connected · no messages sent</span>${p.telegram_link ? ` <button class="link" data-copy-tg="${p.id}" aria-label="Copy the Telegram link for ${esc(p.name)}">Copy their link</button>` : ''}`}</div>`;
  }
  if (!state.consentRequired) return '';
  const pill = p.consent === 'yes' ? `<span class="pill ok">Opted in · ${shortDate(p.consent_at.slice(0, 10))}</span>`
    : p.consent === 'stopped' ? '<span class="pill none">Opted out · no texts sent</span>'
    : '<span class="pill none">Not opted in · no texts sent</span>';
  return `<div class="td-pill">${pill}</div>`;
}

function checkinLabel(c) {
  if (!c.outgoing) return 'No outgoing officer';
  if (!c.checkin) return `${esc(c.outgoing)} · check-in not sent`;
  if (c.checkin.status === 'done') return `${esc(c.outgoing)} · finished`;
  return `${esc(c.outgoing)} · on question ${c.checkin.at} of ${c.checkin.of}`;
}

function renderCards() {
  const rows = state.cards.map((c) => `
    <tr>
      <td><strong>${esc(c.role)}</strong></td>
      <td>${cardPill(c)}</td>
      <td>${checkinLabel(c)}</td>
      <td><div class="cell-actions"><a href="${esc(c.url)}" target="_blank" rel="noopener" class="nowrap">Open role card</a><button class="btn" data-questions="${esc(c.id)}" aria-label="Edit questions for ${esc(c.role)}">Edit questions</button><button class="link nowrap" data-delete-card="${esc(c.id)}" aria-label="Delete the ${esc(c.role)} role card">Delete role card</button></div></td>
    </tr>`).join('');
  setHtml($('cards'), state.cards.length
    ? `<div class="table-scroll"><table class="list"><thead><tr><th>Role</th><th>Status</th><th>Outgoing officer</th><th><span class="sr">Actions</span></th></tr></thead><tbody>${rows}</tbody></table></div>${state.chapter.folderUrl ? `<p><a href="${esc(state.chapter.folderUrl)}" target="_blank" rel="noopener">View in Drive</a></p>` : ''}`
    : '<p class="empty">No role cards yet. A card is made for each role when you <a href="#officers">add your officers</a>.</p>');
}

function renderQuestions() {
  setHtml($('waiting'), waitingHtml());
  const rows = state.answers.map((a) => `
    <tr><td class="nowrap">${fmtDate(a.date)}</td><td>${esc(a.question)}</td><td>${esc(a.answer)}</td><td>${esc(a.answered_by)}</td><td>${esc(a.category)}</td></tr>`).join('');
  setHtml($('answers'), `${state.answers.length
    ? `<div class="table-scroll"><table class="list top"><thead><tr><th>Date</th><th>Question</th><th>Answer</th><th>Answered by</th><th>Category</th></tr></thead><tbody>${rows}</tbody></table></div>`
    : '<p class="empty">No saved answers yet.</p>'}
    <p><a href="${esc(state.chapter.answersUrl)}" target="_blank" rel="noopener">Open the chapter answers sheet</a></p>`);
}

function renderPeople() {
  const rows = state.people.map((p) => `
    <tr>
      <td><strong>${esc(p.name)}</strong></td>
      <td>${esc(p.role)}</td>
      <td><select data-status="${p.id}" aria-label="Status for ${esc(p.name)}">
        <option value="incoming"${!p.is_advisor && !p.is_outgoing ? ' selected' : ''}>Incoming officer</option>
        <option value="outgoing"${p.is_outgoing ? ' selected' : ''}>Outgoing officer</option>
        <option value="advisor"${p.is_advisor ? ' selected' : ''}>Graduate advisor</option></select></td>
      <td class="nowrap">${esc(phone(p.phone))}${consentPill(p)}</td>
      <td><div class="cell-actions">
        ${demoPhone() ? `<a href="/text?phone=${encodeURIComponent(p.phone)}" data-texts="${p.id}" aria-label="Open texts for ${esc(p.name)} in a new window" class="nowrap">Open texts</a>` : ''}
        <button class="link" data-remove="${p.id}" aria-label="Remove ${esc(p.name)}">Remove officer</button>
      </div></td>
    </tr>`).join('');
  setHtml($('people'), state.people.length
    ? `<div class="table-scroll"><table class="list"><thead><tr><th>Name</th><th>Role</th><th>Status</th><th>Phone</th><th><span class="sr">Actions</span></th></tr></thead><tbody>${rows}</tbody></table></div>`
    : `<p class="empty">No one yet. Add your officers and your graduate advisor below.</p>${seedLink()}`);
}

function renderSettings() {
  const ch = state.chapter;
  setHtml($('drive'), isDemo()
    ? `<p>Not connected. This is the demo chapter, so role cards are pages in this app.</p>${state.googleEnabled ? '<p><a href="/auth/google">Sign in with the chapter\'s Google account</a></p>' : ''}`
    : `<p>Connected as <strong>${esc(ch.email)}</strong>. Eutaktos can only open the files it creates in your Drive.</p>${ch.folderUrl ? `<p><a href="${esc(ch.folderUrl)}" target="_blank" rel="noopener">View in Drive</a></p>` : ''}`);

  renderTexting();

  let pay;
  if (ch.paid) pay = '<p><span class="pill ok">Paid</span></p><p>Your chapter is a founding chapter for the spring 2027 term.</p>';
  else if (state.payUrl) pay = `<p>$50 for the spring 2027 term. This is the founding-chapter price.</p>${state.payTest ? '<p class="meta">Test mode: no real money moves. Use card 4242 4242 4242 4242, any future date and any three digits.</p>' : ''}<div class="actions"><a class="btn primary" href="${esc(state.payUrl)}">Pay $50</a></div>`;
  else pay = '<p>$50 for the spring 2027 term. This is the founding-chapter price.</p><p class="meta">Card payment is not connected on this computer yet.</p>';
  setHtml($('pay'), pay);
}

// The Texting card: the public opt-in link, the policy pages, and who has opted in.
function renderTexting() {
  const el = $('texting');
  // Keep the link box as it is while someone is copying from it.
  if (el.contains(document.activeElement) && document.activeElement.id === 'sms-link') return;
  const people = state.people;
  if (state.telegram) return renderTelegram(el, people);
  const yes = people.filter((p) => p.consent === 'yes');
  const intro = state.eutaktosNumber
    ? `<p>Your chapter's Eutaktos number is <strong>${esc(phone(state.eutaktosNumber))}</strong>. Eutaktos texts a person only after they opt in on the page below. It sends nothing to anyone else.</p>`
    : '<p>Texting happens in the demo phone on this page. Real texting turns on when the carrier approves our number. Once it is on, Eutaktos texts a person only after they opt in on the page below.</p>';
  const rows = people.map((p) => `
    <tr><td><strong>${esc(p.name)}</strong></td><td>${esc(p.role)}</td><td class="nowrap">${esc(phone(p.phone))}</td>
    <td>${p.consent === 'yes' ? `<span class="pill ok">Opted in · ${shortDate(p.consent_at.slice(0, 10))}</span>`
      : p.consent === 'stopped' ? '<span class="pill none">Opted out</span>' : '<span class="pill none">Not opted in</span>'}</td></tr>`).join('');
  setHtml(el, `${intro}
    <div class="copy-row">
      <label>Opt-in page<input id="sms-link" readonly value="${esc(state.smsUrl)}"></label>
      <button type="button" class="btn" data-copy-sms>Copy link</button>
      <span id="copy-note" class="meta" role="status"></span>
    </div>
    <p>Send this link to your officers and your graduate advisor. Anyone can open it without signing in.</p>
    <p><a href="/privacy" target="_blank" rel="noopener">Privacy policy</a> · <a href="/terms" target="_blank" rel="noopener">Terms</a></p>
    <h3>Who has opted in</h3>
    ${people.length
      ? `<p>${yes.length} of ${people.length} on your list ${yes.length === 1 ? 'has' : 'have'} opted in. Numbers are matched to the opt-in page by phone.</p>
         <div class="table-scroll"><table class="list"><thead><tr><th>Name</th><th>Role</th><th>Phone</th><th>Texting</th></tr></thead><tbody>${rows}</tbody></table></div>`
      : '<p class="empty">No one is on your list yet. Add your officers on the <a href="#officers">Officers</a> page.</p>'}`);
}

// The Texting card when messages go through the chapter's Telegram bot.
function renderTelegram(el, people) {
  const t = state.telegram;
  const on = people.filter((p) => p.on_telegram);
  const rows = people.map((p) => `
    <tr><td><strong>${esc(p.name)}</strong></td><td>${esc(p.role)}</td>
    <td>${p.on_telegram ? '<span class="pill ok">On Telegram</span>' : '<span class="pill none">Not connected</span>'}</td></tr>`).join('');
  setHtml(el, `${t.bot
      ? `<p>Messages go through the Telegram bot <strong>@${esc(t.bot)}</strong>. A bot can only write to someone after they open it, so each person connects once.</p>`
      : '<p class="error">Telegram is switched on, but the bot could not be reached. Check TELEGRAM_BOT_TOKEN.</p>'}
    <p>On the <a href="#officers">Officers</a> page, copy each person's own link and send it to them. Tapping it connects them straight away.</p>
    ${t.url ? `<p>Or share the bot's general link, <a href="${esc(t.url)}" target="_blank" rel="noopener">${esc(t.url.replace('https://', ''))}</a>. There, a person taps "Share my phone number" and is matched to your list by that number.</p>` : ''}
    <h3>Who is connected</h3>
    ${people.length
      ? `<p>${on.length} of ${people.length} on your list ${on.length === 1 ? 'is' : 'are'} connected.</p>
         <div class="table-scroll"><table class="list"><thead><tr><th>Name</th><th>Role</th><th>Telegram</th></tr></thead><tbody>${rows}</tbody></table></div>`
      : '<p class="empty">No one is on your list yet. Add your officers on the <a href="#officers">Officers</a> page.</p>'}`);
}

// ---------- In-app phone ----------

let lastThread = '';

function renderPhone() {
  const show = demoPhone() && state.people.length > 0;
  $('phone-wrap').hidden = !show;
  if (!show) return;
  const who = $('phone-who');
  const options = state.people.map((p) => `<option value="${esc(p.phone)}">${esc(p.name)} · ${esc(p.role)}${p.is_outgoing ? ' (outgoing)' : ''}</option>`).join('');
  if (who.dataset.html !== options) {
    const keep = who.value;
    who.innerHTML = options;
    who.dataset.html = options;
    if ([...who.options].some((o) => o.value === keep)) who.value = keep;
    pollThread();
  }
}

const linkify = (text) => esc(text).replace(/https?:\/\/[^\s<]*[^\s<.,;:!?)]/g, (u) => `<a href="${u}" target="_blank" rel="noopener">${u}</a>`);

function showThread(messages) {
  const key = $('phone-who').value + JSON.stringify(messages);
  if (key === lastThread) return;
  lastThread = key;
  const el = $('thread');
  el.innerHTML = messages.length
    ? messages.map((m) => `<div class="bubble ${m.dir}">${linkify(m.body)}</div>`).join('')
    : '<p class="thread-empty">No messages yet.</p>';
  el.scrollTop = el.scrollHeight;
}

async function pollThread() {
  const number = $('phone-who').value;
  if (!state?.signedIn || !demoPhone() || !number) return;
  try {
    const { messages } = await api('GET', '/api/text/thread?phone=' + encodeURIComponent(number));
    if ($('phone-who').value === number) showThread(messages);
  } catch {}
}

async function sendText() {
  const box = $('phone-text');
  const text = box.value.trim();
  const number = $('phone-who').value;
  if (!text || !number) return;
  box.value = '';
  const { messages } = await api('POST', '/api/text/send', { phone: number, text });
  if ($('phone-who').value === number) showThread(messages);
  refresh();
}

// ---------- Events ----------

$('demo-btn').onclick = async () => { await api('POST', '/auth/demo'); sessionStorage.removeItem('freeSeen'); await refresh(); showStartGate(); };

// Pay to start. With a Stripe link set, the gate is there on every visit until the chapter
// has paid: the pink button opens Stripe's checkout, and Stripe sends the person back with
// ?paid=1. Without a link, the button leads to the "free for now" notice, once per sign-in.
function payNote(title, text) {
  $('pay-note-title').textContent = title;
  $('pay-note-text').textContent = text;
  $('pay-ask').hidden = true;
  $('pay-free').hidden = false;
  if (!$('pay-dialog').open) $('pay-dialog').showModal();
  $('pay-close').focus();
}
function showStartGate() {
  const url = new URL(location.href);
  const paid = url.searchParams.get('paid');
  // A fresh sign-in shows the free notice again.
  if (url.searchParams.has('start')) sessionStorage.removeItem('freeSeen');
  if (paid !== null || url.searchParams.has('start')) {
    url.searchParams.delete('start');
    url.searchParams.delete('paid');
    history.replaceState(null, '', url);
  }
  if (!state?.signedIn) return;
  if (state.chapter.paid && $('pay-dialog').open && !$('pay-ask').hidden) $('pay-dialog').close();
  if ($('pay-dialog').open || $('tour-dialog').open) return;
  if (paid !== null) {
    return paid === '1' && state.chapter.paid
      ? payNote('Payment received', 'Thank you. Your chapter is a founding chapter for the spring 2027 term.')
      : payNote("We couldn't confirm the payment", 'Nothing was charged twice and nothing was changed. Close this to try again.');
  }
  if (state.chapter.paid || (!state.payUrl && sessionStorage.getItem('freeSeen'))) return showTour();
  $('pay-test').hidden = !(state.payUrl && state.payTest);
  $('pay-stripe').hidden = !state.payUrl;
  $('pay-go').textContent = state.payUrl ? 'Continue to payment · $50' : 'Pay $50';
  $('pay-ask').hidden = false;
  $('pay-free').hidden = true;
  $('pay-dialog').showModal();
}
$('pay-go').onclick = () => {
  if (state.payUrl) { location.href = state.payUrl; return; }
  payNote('You are lucky.', 'Eutaktos is still under construction and, for now, you get to try it for free!');
};
$('pay-close').onclick = () => $('pay-dialog').close();
// The first step has no way out except the button; the notice closes with X or Esc.
$('pay-dialog').addEventListener('cancel', (e) => { if (!$('pay-ask').hidden) e.preventDefault(); });
$('pay-dialog').addEventListener('close', () => {
  if (!state?.signedIn) return;
  if (!state.payUrl && !state.chapter.paid) sessionStorage.setItem('freeSeen', '1');
  showStartGate(); // back to the gate if the chapter still has to pay, otherwise on to the tour
});
// Coming back with the browser's Back button (from Stripe, say) must not get around the gate.
window.addEventListener('pageshow', (e) => { if (e.persisted) refresh().then(showStartGate).catch(() => {}); });

// ---------- First-visit tour: a highlight moves from block to block ----------

// [section, the block it points at, title, text]
const TOUR = [
  ['overview', '#page-overview > section:nth-of-type(1)', 'End-of-term check-in', 'Start here at the end of the term. Each outgoing officer is listed with an Edit questions button, so you can change what a role is asked before you press Start check-in.'],
  ['overview', '#page-overview > section:nth-of-type(2)', 'Role cards at a glance', 'Every role and how far its card has got. You can open a card from here.'],
  ['overview', '#page-overview > section:nth-of-type(3)', 'Waiting for the advisor', 'Questions no card could answer. They went to your graduate advisor and have no reply yet.'],
  ['cards', '#page-cards > section', 'Role cards', 'One card per officer role, written by the officer who held it. Open it, edit its questions or delete it.'],
  ['questions', '#page-questions > section:nth-of-type(2)', 'Saved answers', 'Every answer the advisor has given, kept for the next officer who asks the same thing.'],
  ['officers', '#page-officers > section:nth-of-type(1)', 'Your officers', 'Everyone on your list, with their role and whether they are incoming, outgoing or the advisor. You also see here who can receive messages.'],
  ['officers', '#page-officers > section:nth-of-type(2)', 'Add an officer', 'Add each officer and your graduate advisor here. The role card for a new role is made straight away.'],
  ['settings', '#page-settings > section:nth-of-type(2)', 'Chapter Google Drive', 'The Google account your role cards are kept in. Eutaktos can only open the files it creates there.'],
  ['settings', '#page-settings > section:nth-of-type(3)', 'Texting', 'How messages reach your officers, and who is connected.'],
  ['settings', '#page-settings > section:nth-of-type(4)', 'Payment', "Your chapter's payment for the term."],
  ['settings', '#install-card', 'Install Eutaktos as an app', 'You can add Eutaktos to your computer or phone. It then opens in its own window from the dock or the home screen, like any other app. The steps for your browser are in this box.'],
  ['settings', '#tour-card', 'That is the tour', 'You can open it again from here at any time.'],
];
const SECTION_NAMES = { overview: 'Overview', cards: 'Role cards', questions: 'Questions', officers: 'Officers', settings: 'Settings' };
const calm = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const tourKey = () => 'tour:' + (state.chapter.email || 'demo');
let tourAt = 0;
let tourSteps = TOUR;
let tourTarget = null;
let tourFrame = 0;
let spotBox = null; // where the highlight is drawn now: [left, top, width, height]

function tourStep(i) {
  tourAt = i;
  const [page, selector, title, text] = tourSteps[i];
  if (location.hash !== '#' + page) { location.hash = page; showPage(); }
  tourTarget = document.querySelector(selector);
  // The block goes near the top of the screen, which leaves the bottom free for the words.
  if (tourTarget) tourTarget.scrollIntoView({ block: 'start', behavior: calm() ? 'auto' : 'smooth' });
  $('tour-count').textContent = `Step ${i + 1} of ${tourSteps.length} · ${SECTION_NAMES[page]}`;
  $('tour-title').textContent = title;
  $('tour-text').textContent = text;
  $('tour-back').hidden = i === 0;
  $('tour-next').textContent = i === tourSteps.length - 1 ? 'Done' : 'Next';
  const body = document.querySelector('#tour-dialog .tour');
  body.classList.remove('swap');
  void body.offsetWidth;
  body.classList.add('swap');
}
// Runs while the tour is open: the highlight glides to the current block and follows it as the page scrolls.
function tourFollow() {
  if (!$('tour-dialog').open) return;
  const spot = $('tour-spot');
  const r = tourTarget?.getBoundingClientRect();
  if (!r || !r.width) spot.hidden = true;
  else {
    const want = [r.left - 6, r.top - 6, r.width + 12, r.height + 12];
    const ease = calm() || !spotBox ? 1 : 0.2;
    spotBox = (spotBox || want).map((v, k) => v + (want[k] - v) * ease);
    Object.assign(spot.style, { left: spotBox[0] + 'px', top: spotBox[1] + 'px', width: spotBox[2] + 'px', height: spotBox[3] + 'px' });
    spot.hidden = false;
    // The text sits away from the block it describes.
    $('tour-dialog').classList.toggle('at-top', r.top > innerHeight - r.bottom);
  }
  tourFrame = requestAnimationFrame(tourFollow);
}
function showTour(force) {
  if (!state?.signedIn || $('tour-dialog').open || (!force && localStorage.getItem(tourKey()))) return;
  localStorage.setItem(tourKey(), '1'); // shown once, even if the page is closed halfway through
  spotBox = null;
  // A block that isn't offered here is left out (the desktop app has no install box).
  tourSteps = TOUR.filter(([, selector]) => { const el = document.querySelector(selector); return el && !el.hidden; });
  $('tour-dialog').showModal();
  tourStep(0);
  $('tour-next').focus();
  tourFollow();
}
// Remembered at once, so a quick reload doesn't bring the tour back.
const endTour = () => { localStorage.setItem(tourKey(), '1'); $('tour-dialog').close(); };
$('tour-next').onclick = () => (tourAt < tourSteps.length - 1 ? tourStep(tourAt + 1) : endTour());
$('tour-back').onclick = () => tourStep(tourAt - 1);
$('tour-skip').onclick = endTour;
$('tour-dialog').addEventListener('close', () => {
  localStorage.setItem(tourKey(), '1');
  cancelAnimationFrame(tourFrame);
  $('tour-spot').hidden = true;
  tourTarget = null;
  location.hash = 'overview';
  window.scrollTo({ top: 0, behavior: calm() ? 'auto' : 'smooth' });
});
$('tour-again').onclick = () => showTour(true);

$('signout').onclick = async () => { await api('POST', '/auth/signout'); refresh(); };
window.addEventListener('hashchange', () => { if (state?.signedIn) showPage(); });

$('chapter-form').onsubmit = async (e) => {
  e.preventDefault();
  const name = $('chapter-name').value.trim();
  if (!name) return;
  await api('POST', '/api/chapter', { name });
  $('chapter-name').blur();
  $('chapter-note').textContent = 'Chapter name saved.';
  refresh();
};

$('phone-who').onchange = () => { lastThread = ''; $('thread').innerHTML = ''; pollThread(); };
$('phone-form').onsubmit = (e) => { e.preventDefault(); sendText(); };
$('phone-text').onkeydown = (e) => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); sendText(); }
};

// A person's texts open in a small window of their own, like a phone beside the app.
const openTexts = (number, id) => window.open('/text?phone=' + encodeURIComponent(number), 'texts-' + id, 'popup,width=400,height=700');

const personForm = $('person-form');
// The advisor has no officer role, so the Role box is off for them.
const kindChanged = () => {
  const adv = personForm.kind.value === 'advisor';
  personForm.role.disabled = adv;
  if (adv) personForm.role.value = '';
};
// Picking or typing "Graduate advisor" as the role is the same as choosing the advisor below.
personForm.role.addEventListener('input', () => {
  if (/^\s*(graduate\s+)?advis[oe]r\s*$/i.test(personForm.role.value)) { personForm.kind.value = 'advisor'; kindChanged(); }
});
personForm.onchange = kindChanged;
personForm.onsubmit = async (e) => {
  e.preventDefault();
  $('person-error').textContent = '';
  $('person-note').textContent = '';
  try {
    const who = personForm.name.value.trim();
    const added = await api('POST', '/api/people', {
      name: personForm.name.value, role: personForm.role.value, phone: personForm.phone.value,
      is_outgoing: personForm.kind.value === 'outgoing', is_advisor: personForm.kind.value === 'advisor',
    });
    personForm.reset();
    kindChanged();
    $('person-error').textContent = '';
    $('person-note').textContent = added.texted ? ''
      : state.telegram ? `${who} is on your list. Copy their Telegram link from the list above and send it to them; their welcome message arrives when they tap it.`
      : `${who} is on your list, but no welcome text was sent. They have not opted in. Send them the link under Settings, Texting.`;
    personForm.name.focus();
    await refresh();
    // Show the new person's phone, so their welcome text is on screen straight away.
    if (demoPhone()) { $('phone-who').value = added.phone; lastThread = ''; pollThread(); }
  } catch (err) { $('person-error').textContent = err.message; }
};

$('people').onchange = async (e) => {
  const id = e.target.dataset.status;
  if (!id) return;
  $('person-error').textContent = '';
  try { await api('POST', `/api/people/${id}/status`, { kind: e.target.value }); }
  catch (err) { $('person-error').textContent = err.message; }
  refresh();
};

document.addEventListener('click', async (e) => {
  if (e.target.closest('[data-copy-sms]')) {
    const note = $('copy-note');
    try { await navigator.clipboard.writeText(state.smsUrl); note.textContent = 'Link copied.'; }
    catch { $('sms-link').select(); note.textContent = 'Press Ctrl+C or Cmd+C to copy.'; }
    return;
  }
  const tgCopy = e.target.closest('[data-copy-tg]');
  if (tgCopy) {
    const person = state.people.find((p) => String(p.id) === tgCopy.dataset.copyTg);
    if (!person?.telegram_link) return;
    try { await navigator.clipboard.writeText(person.telegram_link); $('person-note').textContent = `Link for ${person.name} copied. Send it to them; tapping it connects them to the bot.`; }
    catch { window.prompt(`Copy this link and send it to ${person.name}:`, person.telegram_link); }
    return;
  }
  const texts = e.target.closest('[data-texts]');
  if (texts) {
    const person = state.people.find((p) => String(p.id) === texts.dataset.texts);
    if (person && openTexts(person.phone, person.id)) e.preventDefault();
    return;
  }
  const remove = e.target.closest('[data-remove]');
  if (remove) { await api('DELETE', '/api/people/' + remove.dataset.remove); refresh(); }
  if (e.target.closest('[data-seed]')) { await api('POST', '/api/demo/seed'); refresh(); }
});

$('start-checkin').onclick = async () => {
  const note = $('checkin-note');
  note.className = 'meta';
  try {
    const { started, skipped } = await api('POST', '/api/checkin/start');
    note.textContent = `Sent to ${plural(started, 'outgoing officer')}.`
      + (skipped.length ? ` Not sent to ${skipped.join(', ')}, who ${skipped.length === 1 ? "hasn't" : "haven't"} ${state.telegram ? 'connected to the Telegram bot' : 'opted in to texts'}.` : '');
    await refresh();
    const first = state.people.find((p) => p.is_outgoing);
    if (first && demoPhone()) { $('phone-who').value = first.phone; pollThread(); }
  } catch (err) { note.textContent = err.message; note.className = 'error'; }
};

let deleting = null;
$('del-cancel').onclick = () => $('del-dialog').close();
$('del-form').onsubmit = async (e) => {
  e.preventDefault();
  try {
    await api('DELETE', '/api/cards/' + deleting.id);
    $('del-dialog').close();
    refresh();
  } catch (err) { $('del-error').textContent = err.message; }
};

let editing = null;
$('cards').onclick = (e) => {
  const del = e.target.closest('[data-delete-card]')?.dataset.deleteCard;
  if (del) {
    deleting = state.cards.find((c) => c.id === del);
    const holders = state.people.filter((p) => !p.is_advisor && p.role.toLowerCase() === deleting.role.toLowerCase()).length;
    $('del-title').textContent = `Delete the ${deleting.role} role card?`;
    $('del-text').textContent = `Its ${plural(deleting.filled, 'answer')} will be removed from Eutaktos.`
      + (isDemo() ? '' : ' The Google Doc moves to your Drive trash, where Google keeps it for 30 days.')
      + (holders ? ` ${plural(holders, 'officer')} still ${holders === 1 ? 'has' : 'have'} this role, so a new empty card is made at the next check-in.` : '');
    $('del-error').textContent = '';
    $('del-dialog').showModal();
    return;
  }
  const id = e.target.closest('[data-questions]')?.dataset.questions;
  if (id) openQuestions(state.cards.find((c) => c.id === id));
};
function openQuestions(card) {
  editing = card;
  $('q-title').textContent = `${editing.role} check-in questions`;
  $('q-error').textContent = '';
  $('q-fields').innerHTML = state.sectionTitles.map((t, i) => `
    <label>${esc(t)}<textarea name="q${i}" rows="2" maxlength="300">${esc(editing.questions[i])}</textarea></label>`).join('');
  $('q-dialog').showModal();
}
// From the check-in card: the role's card is made first if it isn't there yet.
$('checkin-roles').onclick = async (e) => {
  const role = e.target.closest('[data-questions-role]')?.dataset.questionsRole;
  if (!role) return;
  const find = () => state.cards.find((c) => c.role.toLowerCase() === role.toLowerCase());
  try {
    if (!find()) { await api('POST', '/api/cards', { role }); await refresh(); }
    openQuestions(find());
  } catch (err) { $('checkin-note').textContent = err.message; $('checkin-note').className = 'error'; }
};
$('q-cancel').onclick = () => $('q-dialog').close();
$('q-form').onsubmit = async (e) => {
  e.preventDefault();
  const questions = state.sectionTitles.map((_, i) => $('q-form').elements['q' + i].value);
  try {
    await api('POST', `/api/cards/${editing.id}/questions`, { questions });
    $('q-dialog').close();
    refresh();
  } catch (err) { $('q-error').textContent = err.message; }
};

// ---------- Installable app ----------
// Eutaktos can be added to the home screen or the dock, where it opens in its own window.
// Chrome and Edge offer a button; Safari and iPhone only have a menu item, so those get the steps.
let installPrompt = null;
const installed = () => window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
function renderInstall() {
  const ua = navigator.userAgent;
  const ios = /iPhone|iPad|iPod/.test(ua);
  const safari = /Safari/.test(ua) && !/Chrome|Chromium|Edg|Android/.test(ua);
  $('install-btn').hidden = !installPrompt || installed();
  $('install-text').textContent = installed() ? 'Eutaktos is installed. You are using the installed app.'
    : installPrompt ? 'Add Eutaktos to this device. It opens in its own window, like any other app, and always shows the latest version.'
    : ios ? 'On iPhone or iPad: tap the Share button, then "Add to Home Screen".'
    : safari ? 'In Safari on a Mac: open the File menu and choose "Add to Dock".'
    : 'In Chrome or Edge: open the browser menu and choose "Install Eutaktos" (under "Cast, save and share" in Chrome). If you don\'t see it, the app may already be installed.';
}
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installPrompt = e; renderInstall(); });
window.addEventListener('appinstalled', () => { installPrompt = null; renderInstall(); });
$('install-btn').onclick = async () => {
  if (!installPrompt) return;
  installPrompt.prompt();
  await installPrompt.userChoice;
  installPrompt = null;
  renderInstall();
};
renderInstall();
// The desktop app (Electron) is already an app, so it needs neither the card nor the worker.
if (/Electron/.test(navigator.userAgent)) $('install-card').hidden = true;
else if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});

refresh().then(showStartGate).finally(endSplash);
setInterval(() => { if (!document.hidden && !$('q-dialog').open && !$('del-dialog').open && !$('pay-dialog').open && !$('tour-dialog').open) refresh().catch(() => {}); }, 3000);
setInterval(() => { if (!document.hidden) pollThread(); }, 1200);
