import express from 'express';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { get, all, run, newToken, sessionSecret, SECTION_TITLES, DEFAULT_QUESTIONS, cardQuestions } from './db.js';
import { provider, thread, clearThread, validTwilioSignature, canText, consentRequired, submitOptIn } from './messaging.js';
import { handleIncoming, sendWelcome, startCheckin } from './conversation.js';
import { webhookSecret, botUsername, botLink, personLink } from './telegram.js';
import { onTelegramUpdate, startTelegram } from './telegram-bot.js';
import { ensureChapterFiles, ensureCard, deleteCard, cardUrl, answersUrl, folderUrl, cardTitle, cardByline, SHEET_HEADER } from './drive.js';
import { googleEnabled, authUrl, exchangeCode } from './google.js';
import { seedDemo } from './seed.js';
import { normalizePhone, escapeHtml, fmtDate, termStart, baseUrl } from './util.js';

const app = express();
app.set('trust proxy', 1);
app.use(express.json());
app.use(express.urlencoded({ extended: false }));

// In the desktop app nobody signs in with a cookie, so a web page open in the person's browser
// must not be able to send requests to it. Only the app's own pages may.
if (process.env.DESKTOP_APP === '1') {
  const port = process.env.PORT || 3000;
  const hosts = new Set([`localhost:${port}`, `127.0.0.1:${port}`]);
  app.use((req, res, next) => {
    const origin = req.headers.origin;
    const foreign = (origin && !hosts.has(origin.replace(/^https?:\/\//, ''))) || req.headers['sec-fetch-site'] === 'cross-site';
    // Coming back from Google's sign-in page is the one cross-site visit that is expected.
    const returning = req.method === 'GET' && req.path === '/auth/google/callback';
    if (!hosts.has(req.headers.host) || (foreign && !returning)) return res.status(403).send('Not allowed.');
    next();
  });
}

const demoLogin = process.env.DEMO_LOGIN !== 'off';
const secure = baseUrl().startsWith('https');

// ---------- Admin session (signed cookie holding the chapter id) ----------

// Read once at start-up, so signing a cookie stays a plain function.
const SECRET = await sessionSecret();
const sign = (v) => crypto.createHmac('sha256', SECRET).update(String(v)).digest('hex');
const cookies = (req) => Object.fromEntries((req.headers.cookie || '').split(';').map((c) => c.trim().split('=')).filter((p) => p[0]));

function setCookie(res, name, value, maxAge) {
  res.append('Set-Cookie', `${name}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure ? '; Secure' : ''}`);
}
const { STRIPE_PAYMENT_LINK: STRIPE_LINK, STRIPE_SECRET_KEY: STRIPE_KEY } = process.env;
const STRIPE_API = (process.env.STRIPE_API_URL || 'https://api.stripe.com').replace(/\/$/, '');
/** Names a chapter to Stripe without exposing anything a stranger could use. Letters, digits and _ only. */
const payRef = (chapterId) => `${chapterId}_${sign('pay:' + chapterId).slice(0, 24)}`;

// The desktop app (electron/main.cjs) serves one person on their own computer. Google sign-in
// happens in their browser, not in the app's window, so the signed-in chapter is kept in the
// database, where both can see it, instead of in a cookie.
const desktop = process.env.DESKTOP_APP === '1';

async function signIn(res, chapterId) {
  if (desktop) return run("INSERT OR REPLACE INTO meta (key, value) VALUES ('desktop_chapter', ?)", String(chapterId));
  setCookie(res, 'sid', `${chapterId}.${sign(chapterId)}`, 60 * 60 * 24 * 30);
}

async function cookieChapter(req) {
  const [id, mac] = (cookies(req).sid || '').split('.');
  if (!id || !mac || mac.length !== 64) return null;
  if (!crypto.timingSafeEqual(Buffer.from(mac), Buffer.from(sign(id)))) return null;
  return (await get('SELECT * FROM chapters WHERE id = ?', Number(id))) || null;
}

async function desktopChapter() {
  const row = await get("SELECT value FROM meta WHERE key = 'desktop_chapter'");
  return (row && (await get('SELECT * FROM chapters WHERE id = ?', Number(row.value)))) || null;
}

const currentChapter = (req) => (desktop ? desktopChapter() : cookieChapter(req));

async function admin(req, res, next) {
  req.chapter = await currentChapter(req);
  if (!req.chapter) return res.status(401).json({ error: 'Please sign in.' });
  next();
}

const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

// ---------- Sign-in ----------

/** The page the person's browser shows after the desktop app sent them to Google. */
const desktopNote = (title, text) => `<!doctype html><meta charset="utf-8"><title>Eutaktos</title><link rel="stylesheet" href="/style.css">
<main style="max-width:28rem;margin:18vh auto;padding:0 1.5rem;text-align:center"><h1>${escapeHtml(title)}</h1><p>${escapeHtml(text)}</p></main>`;

app.post('/auth/demo', async (req, res) => {
  if (!demoLogin) return res.status(403).json({ error: 'The demo login is turned off.' });
  // Each visitor gets their own demo chapter, so people trying the public link
  // never see each other's officers or conversations.
  const current = await currentChapter(req);
  if (current?.storage === 'local') return res.json({ ok: true });
  const { lastInsertRowid } = await run("INSERT INTO chapters (token, name, storage) VALUES (?, 'Demo Chapter', 'local')", newToken());
  await signIn(res, lastInsertRowid);
  res.json({ ok: true });
});

app.get('/auth/google', (req, res) => {
  if (!googleEnabled) return res.status(404).send('Google sign-in is not configured.');
  const state = newToken();
  setCookie(res, 'oauth_state', state, 600);
  res.redirect(authUrl(state));
});

app.get('/auth/google/callback', wrap(async (req, res) => {
  const failed = (kind, text) => (desktop ? res.send(desktopNote('Sign-in did not finish', text)) : res.redirect('/?error=' + kind));
  if (!req.query.code || req.query.state !== cookies(req).oauth_state) return failed('signin', 'Go back to the Eutaktos app and try again.');
  const g = await exchangeCode(String(req.query.code));
  // Without the Drive permission nothing can be written, so ask again instead of half signing in.
  if (!g.driveAllowed) return failed('drive', 'Eutaktos needs the Google Drive permission to keep the role cards. Go back to the app, sign in again and leave that box ticked.');
  let ch = await get('SELECT * FROM chapters WHERE google_email = ?', g.email);
  if (!ch) {
    const { lastInsertRowid } = await run("INSERT INTO chapters (token, name, storage, google_email) VALUES (?, 'My chapter', 'google', ?)", newToken(), g.email);
    ch = await get('SELECT * FROM chapters WHERE id = ?', lastInsertRowid);
  }
  // Google only sends a refresh token on first consent; keep the old one otherwise.
  await run('UPDATE chapters SET access_token = ?, token_expiry = ?, refresh_token = COALESCE(?, refresh_token) WHERE id = ?', g.access_token, g.expiry, g.refresh_token || null, ch.id);
  await ensureChapterFiles(await get('SELECT * FROM chapters WHERE id = ?', ch.id));
  await signIn(res, ch.id);
  if (desktop) return res.send(desktopNote('You are signed in', 'Go back to the Eutaktos app. You can close this tab.'));
  res.redirect('/?start=1');
}));

app.post('/auth/signout', async (req, res) => {
  if (desktop) await run("DELETE FROM meta WHERE key = 'desktop_chapter'");
  setCookie(res, 'sid', '', 0);
  res.json({ ok: true });
});

// ---------- Admin API ----------

app.get('/api/state', async (req, res) => {
  const ch = await currentChapter(req);
  const config = { googleEnabled, demoLogin, provider, sectionTitles: SECTION_TITLES, defaultQuestions: DEFAULT_QUESTIONS };
  if (!ch) return res.json({ signedIn: false, ...config });

  // Independent reads run together: with Turso each one is a network round trip, and this page is polled.
  const [people, checkins, cardRows, sections, answers, waiting, savedCheckin, savedAdvisor] = await Promise.all([
    // Consent is matched by phone number. Only people on this chapter's own list are shown.
    all(`SELECT p.id, p.name, p.phone, p.role, p.is_advisor, p.is_outgoing, p.telegram_id IS NOT NULL AS on_telegram, c.consented_at AS consent_at,
        CASE WHEN c.phone IS NULL THEN 'none' WHEN c.revoked_at IS NOT NULL THEN 'stopped' ELSE 'yes' END AS consent
      FROM people p LEFT JOIN sms_consent c ON c.phone = p.phone
      WHERE p.chapter_id = ? ORDER BY p.is_advisor, p.role, p.is_outgoing DESC, p.name`, ch.id),
    all('SELECT c.* FROM checkins c JOIN people p ON p.id = c.person_id WHERE p.chapter_id = ?', ch.id),
    all('SELECT * FROM cards WHERE chapter_id = ? ORDER BY role', ch.id),
    all('SELECT s.card_id, s.idx, s.date FROM sections s JOIN cards c ON c.id = s.card_id WHERE c.chapter_id = ?', ch.id),
    all('SELECT date, question, answer, answered_by, category FROM answers WHERE chapter_id = ? ORDER BY id DESC', ch.id),
    all("SELECT q.id, q.question, q.sent_at, p.role FROM pending q JOIN people p ON p.id = q.asker_id WHERE q.chapter_id = ? AND q.status = 'open' ORDER BY q.id", ch.id),
    get('SELECT COUNT(*) AS n FROM sections s JOIN cards c ON c.id = s.card_id WHERE c.chapter_id = ? AND s.date >= ?', ch.id, termStart()),
    get('SELECT COUNT(*) AS n FROM answers WHERE chapter_id = ? AND date >= ?', ch.id, termStart()),
  ]);
  const cards = cardRows.map((card) => {
    const questions = cardQuestions(card);
    const filled = sections.filter((s) => s.card_id === card.id);
    const outgoing = people.find((p) => p.is_outgoing && !p.is_advisor && p.role.toLowerCase() === card.role.toLowerCase());
    const checkin = outgoing && checkins.find((c) => c.person_id === outgoing.id);
    return {
      id: card.id, role: card.role, url: cardUrl(card), questions,
      filled: filled.length, total: SECTION_TITLES.length,
      updated: filled.map((s) => s.date).sort().at(-1) || null,
      outgoing: outgoing?.name || null,
      checkin: checkin ? { status: checkin.status, at: questions.slice(0, checkin.q_index + 1).filter(Boolean).length, of: questions.filter(Boolean).length } : null,
    };
  });
  // With Telegram, each person connects through their own link to the bot.
  const telegram = provider === 'telegram' ? { bot: await botUsername(), url: await botLink() } : null;
  if (telegram) for (const p of people) p.telegram_link = p.on_telegram ? null : await personLink(p.id);
  res.json({
    signedIn: true, ...config, telegram,
    chapter: {
      name: ch.name, storage: ch.storage, email: ch.google_email, paid: Boolean(ch.paid),
      folderUrl: folderUrl(ch), answersUrl: answersUrl(ch), syncError: ch.sync_error,
    },
    people, cards, answers, waiting,
    savedThisTerm: { checkin: savedCheckin.n, advisor: savedAdvisor.n },
    eutaktosNumber: provider === 'twilio' ? process.env.TWILIO_PHONE_NUMBER : null,
    consentRequired, smsUrl: baseUrl() + '/sms',
    payUrl: payUrl(ch), payTest: /\/test_/.test(STRIPE_LINK || ''),
  });
});

app.post('/api/chapter', admin, async (req, res) => {
  const name = String(req.body.name || '').trim().slice(0, 80);
  if (!name) return res.status(400).json({ error: 'Enter the chapter name.' });
  await run('UPDATE chapters SET name = ? WHERE id = ?', name, req.chapter.id);
  res.json({ ok: true });
});

async function removePerson(id) {
  await run('DELETE FROM checkins WHERE person_id = ?', id);
  await run('DELETE FROM pending WHERE asker_id = ?', id);
  await run('DELETE FROM people WHERE id = ?', id);
}

app.post('/api/people', admin, wrap(async (req, res) => {
  const ch = req.chapter;
  const name = String(req.body.name || '').trim().slice(0, 80);
  const isAdvisor = req.body.is_advisor ? 1 : 0;
  const role = isAdvisor ? 'Graduate advisor' : String(req.body.role || '').trim().slice(0, 60);
  const phone = normalizePhone(req.body.phone);
  if (!name || !role) return res.status(400).json({ error: 'Enter a name and a role.' });
  if (!phone) return res.status(400).json({ error: "That phone number doesn't look right. Use 10 digits, like 203 555 0101." });
  const taken = await get('SELECT p.id, p.chapter_id, c.storage FROM people p JOIN chapters c ON c.id = p.chapter_id WHERE p.phone = ?', phone);
  if (taken) {
    // A number left behind in someone's demo chapter can be claimed: by a visitor who
    // comes back to the demo, or by a chapter that tried the demo and then signed in with Google.
    const oldDemo = taken.storage === 'local' && taken.chapter_id !== ch.id;
    if (!oldDemo) return res.status(400).json({ error: taken.chapter_id === ch.id ? 'That phone number is already on your officer list.' : 'That phone number is already registered with another chapter.' });
    await removePerson(taken.id);
  }
  clearThread(phone);
  if (isAdvisor && await get('SELECT 1 AS x FROM people WHERE chapter_id = ? AND is_advisor = 1', ch.id)) {
    return res.status(400).json({ error: 'This chapter already has a graduate advisor. Remove them first to change it.' });
  }
  const { lastInsertRowid } = await run('INSERT INTO people (chapter_id, name, phone, role, is_advisor, is_outgoing) VALUES (?, ?, ?, ?, ?, ?)', ch.id, name, phone, role, isAdvisor, !isAdvisor && req.body.is_outgoing ? 1 : 0);
  if (!isAdvisor) await ensureCard(ch, role);
  await sendWelcome(await get('SELECT * FROM people WHERE id = ?', lastInsertRowid));
  res.json({ ok: true, phone, texted: await canText(phone) });
}));

// Switch a person between incoming officer, outgoing officer and graduate advisor.
app.post('/api/people/:id/status', admin, wrap(async (req, res) => {
  const ch = req.chapter;
  const p = await get('SELECT * FROM people WHERE id = ? AND chapter_id = ?', Number(req.params.id), ch.id);
  if (!p) return res.status(404).json({ error: 'Not found.' });
  const kind = ['incoming', 'outgoing', 'advisor'].includes(req.body.kind) ? req.body.kind : (req.body.is_outgoing ? 'outgoing' : 'incoming');
  if (kind === 'advisor') {
    if (p.is_advisor) return res.json({ ok: true });
    if (await get('SELECT 1 AS x FROM people WHERE chapter_id = ? AND is_advisor = 1', ch.id)) {
      return res.status(400).json({ error: 'This chapter already has a graduate advisor. Change or remove them first.' });
    }
    // An advisor has no check-in and asks no questions, so those are cleared.
    await run('DELETE FROM checkins WHERE person_id = ?', p.id);
    await run('DELETE FROM pending WHERE asker_id = ?', p.id);
    await run("UPDATE people SET is_advisor = 1, is_outgoing = 0, officer_role = role, role = 'Graduate advisor' WHERE id = ?", p.id);
    return res.json({ ok: true });
  }
  if (p.is_advisor) {
    if (!p.officer_role) return res.status(400).json({ error: `${p.name} has no officer role on file. Remove them and add them again with their role.` });
    await run('UPDATE people SET is_advisor = 0, role = officer_role, officer_role = NULL WHERE id = ?', p.id);
    await ensureCard(ch, p.officer_role);
  }
  await run('UPDATE people SET is_outgoing = ? WHERE id = ?', kind === 'outgoing' ? 1 : 0, p.id);
  res.json({ ok: true });
}));

app.delete('/api/people/:id', admin, async (req, res) => {
  const p = await get('SELECT * FROM people WHERE id = ? AND chapter_id = ?', Number(req.params.id), req.chapter.id);
  if (!p) return res.status(404).json({ error: 'Not found.' });
  await removePerson(p.id);
  res.json({ ok: true });
});

// Make the card for a role someone on the list holds, so its questions can be edited before the check-in.
app.post('/api/cards', admin, wrap(async (req, res) => {
  const role = String(req.body.role || '').trim().slice(0, 60);
  const held = role && await get('SELECT 1 AS x FROM people WHERE chapter_id = ? AND is_advisor = 0 AND role = ? COLLATE NOCASE', req.chapter.id, role);
  if (!held) return res.status(400).json({ error: 'No officer on your list has that role.' });
  res.json({ ok: true, id: (await ensureCard(req.chapter, role)).id });
}));

app.post('/api/cards/:id/questions', admin, async (req, res) => {
  const card = await get('SELECT * FROM cards WHERE id = ? AND chapter_id = ?', req.params.id, req.chapter.id);
  if (!card) return res.status(404).json({ error: 'Not found.' });
  const q = req.body.questions;
  if (!Array.isArray(q) || q.length !== SECTION_TITLES.length) return res.status(400).json({ error: 'Send one question per section.' });
  const clean = q.map((s) => String(s || '').trim().slice(0, 300));
  if (!clean.some(Boolean)) return res.status(400).json({ error: 'Keep at least one question.' });
  await run('UPDATE cards SET questions = ? WHERE id = ?', JSON.stringify(clean), card.id);
  res.json({ ok: true });
});

app.delete('/api/cards/:id', admin, wrap(async (req, res) => {
  const card = await get('SELECT * FROM cards WHERE id = ? AND chapter_id = ?', req.params.id, req.chapter.id);
  if (!card) return res.status(404).json({ error: 'Not found.' });
  await deleteCard(req.chapter, card);
  res.json({ ok: true });
}));

app.post('/api/checkin/start', admin, wrap(async (req, res) => {
  const outgoing = await all('SELECT name, phone FROM people WHERE chapter_id = ? AND is_outgoing = 1 AND is_advisor = 0', req.chapter.id);
  const textable = await Promise.all(outgoing.map((p) => canText(p.phone)));
  const skipped = outgoing.filter((p, i) => !textable[i]).map((p) => p.name);
  const started = await startCheckin(req.chapter);
  if (!started && skipped.length) {
    const one = skipped.length === 1;
    return res.status(400).json({ error: provider === 'telegram'
      ? `Nothing was sent. ${skipped.join(', ')} ${one ? "hasn't" : "haven't"} connected to the Telegram bot yet. Send ${one ? 'them their' : 'each of them their'} link from the Officers page.`
      : `Nothing was sent. ${skipped.join(', ')} ${one ? "hasn't" : "haven't"} opted in to texts yet. Send ${one ? 'them' : 'each of them'} the link under Settings, Texting.` });
  }
  if (!started) return res.status(400).json({ error: 'No one is marked as outgoing yet. On the Officers page, set an officer\'s status to Outgoing.' });
  res.json({ ok: true, started, skipped });
}));

app.post('/api/demo/seed', admin, wrap(async (req, res) => {
  if (req.chapter.storage !== 'local' && !demoLogin) return res.status(403).json({ error: 'Demo data is turned off.' });
  // On Telegram each demo officer connects through their own link, so the made-up numbers don't matter.
  if (provider === 'twilio') return res.status(400).json({ error: 'The demo officers have made-up phone numbers, so they can\'t receive real texts.' });
  await seedDemo(req.chapter);
  res.json({ ok: true });
}));

// ---------- Public texting pages (no sign-in: carrier reviewers and officers open them) ----------

const publicPage = (file) => (req, res) => res.sendFile(fileURLToPath(new URL(`../public/${file}`, import.meta.url)));
app.get('/sms', publicPage('sms.html'));
app.get('/privacy', publicPage('privacy.html'));
app.get('/terms', publicPage('terms.html'));

// Anyone can post to the opt-in form, so each address gets a few tries per hour.
const optInTries = new Map();
function tooMany(ip) {
  const now = Date.now();
  for (const [k, v] of optInTries) if (v.reset < now) optInTries.delete(k);
  const entry = optInTries.get(ip) || { n: 0, reset: now + 60 * 60 * 1000 };
  optInTries.set(ip, entry);
  return ++entry.n > 10;
}

app.post('/api/sms/optin', async (req, res) => {
  if (tooMany(req.ip)) return res.status(429).json({ error: 'Too many tries. Please try again in an hour.' });
  const b = req.body || {};
  const result = await submitOptIn({ name: b.name, chapter: b.chapter, phone: b.phone, agree: b.agree === true, text: b.text });
  res.status(result.ok ? 200 : 400).json(result);
});

// ---------- In-app phone (Plan B). Only exists when real SMS is off. ----------

// The texting page stands in for a person's own phone, so it is separate from the
// admin app and needs no admin sign-in: a person opens it with their phone number.
// Anyone who knows a number can read its demo conversation, which is why this
// only exists while real SMS is off.
const texter = async (req) => {
  const phone = provider === 'inapp' && normalizePhone(req.query.phone || req.body?.phone);
  return (phone && await get('SELECT name, role, phone FROM people WHERE phone = ?', phone)) || null;
};

app.get('/api/text/thread', async (req, res) => {
  const person = await texter(req);
  if (!person) return res.status(404).json({ error: provider === 'inapp' ? "That number isn't on a chapter's officer list yet. Ask your chapter president to add you." : 'Real texting is on, so this page is off.' });
  res.json({ person: { name: person.name, role: person.role }, messages: thread(person.phone) });
});

app.post('/api/text/send', wrap(async (req, res) => {
  const person = await texter(req);
  if (!person) return res.status(404).json({ error: 'Not found.' });
  await handleIncoming(person.phone, String(req.body.text || '').slice(0, 1600));
  res.json({ messages: thread(person.phone) });
}));

app.get('/text', (req, res) => res.sendFile(fileURLToPath(new URL('../public/text.html', import.meta.url))));

// ---------- Real SMS webhook (Plan A) ----------

app.post('/webhooks/twilio', (req, res) => {
  if (provider !== 'twilio' || !validTwilioSignature(req)) return res.status(403).send('Forbidden');
  handleIncoming(req.body.From, req.body.Body);
  res.type('text/xml').send('<Response/>');
});

// ---------- Telegram webhook ----------

// Telegram repeats the secret set in startTelegram() on every call. Answer straight away
// and handle the message after, so a slow Drive call never makes Telegram send it twice.
app.post('/webhooks/telegram', (req, res) => {
  const given = String(req.get('X-Telegram-Bot-Api-Secret-Token') || '');
  const ok = provider === 'telegram' && given.length === webhookSecret.length && crypto.timingSafeEqual(Buffer.from(given), Buffer.from(webhookSecret));
  if (!ok) return res.status(403).send('Forbidden');
  res.json({ ok: true });
  onTelegramUpdate(req.body).catch((err) => console.error('Telegram update failed:', err));
});

// ---------- Payment (Stripe Payment Link) ----------

// The pink "Pay" button opens STRIPE_PAYMENT_LINK with a reference to the chapter. In
// Stripe, the link's "After payment" setting must send people back to
//   <APP_BASE_URL>/paid?session_id={CHECKOUT_SESSION_ID}
// With STRIPE_SECRET_KEY set, the payment is confirmed with Stripe before the chapter is
// marked as paid. Without it the return alone is trusted, which is only fit for a demo.
function payUrl(ch) {
  if (!STRIPE_LINK || ch.paid) return null;
  return STRIPE_LINK + (STRIPE_LINK.includes('?') ? '&' : '?') + 'client_reference_id=' + payRef(ch.id);
}

async function paidChapterId(sessionId, signedInId) {
  if (!/^cs_[A-Za-z0-9_]+$/.test(sessionId)) return null;
  if (!STRIPE_KEY) return signedInId;
  const res = await fetch(`${STRIPE_API}/v1/checkout/sessions/${sessionId}`, { headers: { Authorization: `Bearer ${STRIPE_KEY}` } });
  const session = await res.json().catch(() => ({}));
  if (!res.ok || !['paid', 'no_payment_required'].includes(session.payment_status)) return null;
  // The reference says which chapter paid, even if the person comes back in another browser.
  const ref = String(session.client_reference_id || '');
  const id = Number(ref.split('_')[0]);
  return Number.isInteger(id) && ref.length === payRef(id).length && crypto.timingSafeEqual(Buffer.from(ref), Buffer.from(payRef(id))) ? id : null;
}

app.get('/paid', wrap(async (req, res) => {
  const ch = await currentChapter(req);
  const id = await paidChapterId(String(req.query.session_id || ''), ch?.id ?? null);
  if (id == null) return res.redirect('/?paid=0');
  await run('UPDATE chapters SET paid = 1 WHERE id = ?', id);
  res.redirect('/?paid=1');
}));

// ---------- App-hosted role card and answers pages (demo chapter only) ----------

const page = (title, body) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(title)} · Eutaktos</title>
<link rel="icon" href="/brand/Eutaktos%20icon%20-%20pink.png">
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=GFS+Didot&family=Lora:wght@400..700&family=Inter:wght@400;500;600;700&display=swap" rel="stylesheet">
<link rel="stylesheet" href="/style.css"></head><body class="doc-page">
<header class="doc-top"><p class="wordmark"><span class="mark" aria-hidden="true">Ε</span>Eutaktos</p></header>
${body}
<footer class="doc-foot">Eutaktos only saves what officers write. Every answer keeps its date.</footer></body></html>`;

app.get('/card/:id', async (req, res) => {
  const card = await get('SELECT * FROM cards WHERE id = ?', req.params.id);
  if (!card) return res.status(404).send(page('Not found', '<main class="doc"><h1>Card not found</h1></main>'));
  const sections = await all('SELECT * FROM sections WHERE card_id = ?', card.id);
  const rows = SECTION_TITLES.map((title, idx) => {
    const s = sections.find((x) => x.idx === idx);
    return `<div class="doc-row"><h2>${escapeHtml(title)}</h2><div>${s
      ? `<p>${escapeHtml(s.answer)}</p><p class="doc-date">${fmtDate(s.date)}</p>`
      : '<p class="doc-empty">Not answered yet</p>'}</div></div>`;
  }).join('');
  res.send(page(cardTitle(card), `<main class="doc"><h1>${escapeHtml(cardTitle(card))}</h1><p class="doc-by">${escapeHtml(cardByline(card))}</p>${rows}</main>`));
});

app.get('/answers/:token', async (req, res) => {
  const ch = await get('SELECT * FROM chapters WHERE token = ?', req.params.token);
  if (!ch) return res.status(404).send(page('Not found', '<main class="doc"><h1>Not found</h1></main>'));
  const rows = (await all('SELECT * FROM answers WHERE chapter_id = ? ORDER BY id', ch.id))
    .map((a) => `<tr>${[fmtDate(a.date), a.asked_by_role, a.question, a.answer, a.answered_by, a.role, a.category, a.source].map((c) => `<td>${escapeHtml(c)}</td>`).join('')}</tr>`).join('');
  res.send(page('Chapter answers', `<main class="doc wide"><h1>Chapter answers</h1><p class="doc-by">${escapeHtml(ch.name)}</p>
<div class="table-scroll"><table class="sheet"><thead><tr>${SHEET_HEADER.map((h) => `<th>${h}</th>`).join('')}</tr></thead><tbody>${rows || `<tr><td colspan="8" class="doc-empty">No saved answers yet</td></tr>`}</tbody></table></div></main>`));
});

app.use(express.static(fileURLToPath(new URL('../public', import.meta.url))));

app.use((err, req, res, next) => {
  // A request that is too large or isn't valid JSON is the sender's mistake, not a server fault.
  if (err.type === 'entity.too.large') return res.status(413).json({ error: 'That is too long to send.' });
  if (err.type === 'entity.parse.failed') return res.status(400).json({ error: "That request couldn't be read." });
  console.error(err);
  res.status(500).json({ error: 'Something went wrong on the server. Check the terminal for details.' });
});

const port = Number(process.env.PORT || 3000);
// HOST=127.0.0.1 keeps the app private to this computer (the desktop app sets it).
const onListen = () => {
  console.log(`Eutaktos is running at ${baseUrl()}`);
  console.log(`  texting: ${provider === 'twilio' ? 'real SMS (Twilio)' : provider === 'telegram' ? 'Telegram bot' : 'in-app phone panel'}`);
  startTelegram().then((line) => line && console.log('  ' + line)).catch((err) => console.error('Telegram start-up failed:', err));
  console.log(`  sign-in: ${googleEnabled ? 'Google' : 'demo chapter only (set GOOGLE_CLIENT_ID to enable Google)'}`);
};
if (process.env.HOST) app.listen(port, process.env.HOST, onListen);
else app.listen(port, onListen);
