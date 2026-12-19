// The single incoming-message handler, plus the texts the app starts itself
// (welcome, check-in). Works the same for the in-app phone and real SMS.
import { get, all, run, cardQuestions } from './db.js';
import { sendMessage, recordIncoming, canText, revokeConsent, provider } from './messaging.js';
import { ensureCard, syncCard, saveAnswer, cardUrl, pullCard, pullFromDrive } from './drive.js';
import { search, categorize } from './search.js';
import { today, fmtMonthYear, normalizePhone } from './util.js';

const chapterOf = (person) => get('SELECT * FROM chapters WHERE id = ?', person.chapter_id);
// "Maria Santos" -> "Maria"; "Dr. Simone Ellis" -> "Dr. Ellis".
function firstName(p) {
  const parts = p.name.trim().split(/\s+/);
  return /^(dr|prof|mr|mrs|ms|mx|rev)\.?$/i.test(parts[0]) && parts.length > 1 ? `${parts[0]} ${parts.at(-1)}` : parts[0];
}
const roleName = (role) => role.toLowerCase();
const sentence = (text) => (/[.!?]$/.test(text.trim()) ? text.trim() : text.trim() + '.');
const COUNT = ['No', 'One', 'Two', 'Three', 'Four', 'Five'];

// "OK" after the check-in, or a thank-you after an answer. Not a question, so no reply.
const JUST_ACK = /^(ok|okay|k|thanks|thank you|thx|got it|great)[\s.!]*$/i;

// "the password is hunter2", "pw: abc123" and the like. Role cards say where a
// login is kept, never the password itself.
const LOOKS_LIKE_PASSWORD = /\b(password|passcode|passwd|pw|pin)\b\s*(is|=|:)\s*\S+/i;

// Carrier keywords. Twilio sends the STOP and HELP replies itself; the app must not
// treat these words as questions for the advisor.
const STOP_WORDS = new Set(['STOP', 'STOPALL', 'UNSUBSCRIBE', 'CANCEL', 'END', 'QUIT']);
const CARRIER_WORDS = new Set(['HELP', 'START', 'UNSTOP']);

// One text at a time, so two quick replies can't race each other.
let queue = Promise.resolve();
export function handleIncoming(from, text) {
  queue = queue.then(() => route(from, text)).catch((err) => console.error('Incoming message failed:', err));
  return queue;
}

async function route(from, text) {
  const phone = normalizePhone(from);
  const body = String(text || '').trim();
  if (!phone || !body) return;
  recordIncoming(phone, body);
  const keyword = body.toUpperCase().replace(/[^A-Z]/g, '');
  if (STOP_WORDS.has(keyword)) return await revokeConsent(phone);
  if (CARRIER_WORDS.has(keyword)) return;
  const person = await get('SELECT * FROM people WHERE phone = ?', phone);
  if (!person) {
    return sendMessage(phone, "This number isn't registered with a chapter on Eutaktos. Ask your chapter president to add you.");
  }
  if (person.is_advisor) return advisorReply(person, body);
  const checkin = await get("SELECT * FROM checkins WHERE person_id = ? AND status = 'active'", person.id);
  if (checkin) return checkinAnswer(person, checkin, body);
  if (JUST_ACK.test(body)) return;
  return question(person, body);
}

// ---------- Setup ----------

export async function sendWelcome(person) {
  const ch = await chapterOf(person);
  // STOP and HELP are carrier keywords for SMS; in a Telegram chat there is no contact to save.
  const chat = provider === 'telegram';
  let text;
  if (person.is_advisor) {
    text = chat
      ? `Hi ${firstName(person)}, this is your chapter's Eutaktos. When an officer asks a question with no saved answer, I'll send it to you here. Just reply to answer. Reply PRIVATE if it shouldn't be saved.`
      : `Hi ${firstName(person)}, this is your chapter's Eutaktos. Save this contact. When an officer asks a question with no saved answer, I'll text it to you. Just reply to answer. Reply PRIVATE if it shouldn't be saved. Reply STOP to opt out or HELP for help.`;
  } else {
    text = chat
      ? `Hi ${firstName(person)}, this is your chapter's Eutaktos. Message me here with any question about your role.`
      : `Hi ${firstName(person)}, this is your chapter's Eutaktos. Save this contact and text it any question about your role. Reply STOP to opt out or HELP for help.`;
  }
  await sendMessage(person.phone, text);
  if (!person.is_advisor && !person.is_outgoing) {
    const card = await ensureCard(ch, person.role);
    await sendMessage(person.phone, `Welcome, new ${roleName(person.role)}. Here is your role card: ${cardUrl(card)}`);
  }
}

// ---------- End-of-term check-in ----------

const nextQuestion = (questions, after) => questions.findIndex((q, i) => i > after && q);

const askText = (questions, idx) => questions[idx];

/** Start (or restart) the check-in for every outgoing officer. Returns how many were texted. */
export async function startCheckin(ch) {
  const officers = await all('SELECT * FROM people WHERE chapter_id = ? AND is_outgoing = 1 AND is_advisor = 0', ch.id);
  let started = 0;
  for (const p of officers) {
    // No consent, no text, and no check-in marked as started for someone who never got it.
    if (!(await canText(p.phone))) continue;
    const card = await ensureCard(ch, p.role);
    const questions = cardQuestions(card);
    const first = nextQuestion(questions, -1);
    if (first < 0) continue;
    await run(
      "INSERT INTO checkins (person_id, card_id, q_index, status) VALUES (?, ?, ?, 'active') ON CONFLICT(person_id) DO UPDATE SET card_id = excluded.card_id, q_index = excluded.q_index, status = 'active'",
      p.id, card.id, first,
    );
    const count = questions.filter(Boolean).length;
    const role = roleName(p.role);
    await sendMessage(p.phone, `Your term as ${role} ends soon. ${COUNT[count] || count} quick question${count === 1 ? '' : 's'} so the next ${role} doesn't start from zero. Reply here, one answer per text.`);
    await sendMessage(p.phone, askText(questions, first));
    started++;
  }
  return started;
}

async function checkinAnswer(person, checkin, body) {
  const ch = await chapterOf(person);
  const card = await get('SELECT * FROM cards WHERE id = ?', checkin.card_id);
  const questions = cardQuestions(card);

  if (LOOKS_LIKE_PASSWORD.test(body)) {
    return sendMessage(person.phone, "I didn't save that, because it looks like it has a password in it. Say where the login is kept instead, like \"in the chapter password manager.\"\n\n" + askText(questions, checkin.q_index));
  }

  // Pick up edits made in the Google Doc first, so writing this answer doesn't undo them.
  await pullCard(ch, card);
  const date = today();
  await run(
    'INSERT INTO sections (card_id, idx, answer, date) VALUES (?, ?, ?, ?) ON CONFLICT(card_id, idx) DO UPDATE SET answer = excluded.answer, date = excluded.date',
    card.id, checkin.q_index, body, date,
  );
  await run('UPDATE cards SET written_by = ?, written_at = ? WHERE id = ?', person.name, date, card.id);
  await syncCard(ch, { ...card, written_by: person.name, written_at: date });

  const next = nextQuestion(questions, checkin.q_index);
  if (next >= 0) {
    await run('UPDATE checkins SET q_index = ? WHERE person_id = ?', next, person.id);
    return sendMessage(person.phone, askText(questions, next));
  }
  await run("UPDATE checkins SET status = 'done' WHERE person_id = ?", person.id);
  const saved = `Thanks, ${firstName(person)}. Your answers are saved in the ${card.role} role card: ${cardUrl(card)}`;
  // Only a Google Doc can be edited by the officer; the demo chapter's card is a page in this app.
  return sendMessage(person.phone, card.doc_id ? `${saved}. Reply OK, or edit anything in the doc.` : saved);
}

// ---------- Ask a question ----------

function twoYearsAgo() {
  const [y, m, d] = today().split('-');
  return `${Number(y) - 2}-${m}-${d}`;
}

async function question(person, body) {
  const ch = await chapterOf(person);
  await pullFromDrive(ch);
  const hit = await search(ch, body, person.role);
  if (hit) {
    const from = hit.kind === 'card'
      ? `From the ${hit.role} role card (${fmtMonthYear(hit.date)})`
      : `From ${hit.answeredBy || 'your chapter'} (${fmtMonthYear(hit.date)})`;
    const link = hit.kind === 'card' ? 'Full card' : 'All chapter answers';
    const old = hit.date < twoYearsAgo() ? '\nThis answer is over two years old and may be out of date.' : '';
    return sendMessage(person.phone, `${from}: ${sentence(hit.text)} ${link}: ${hit.url}${old}`);
  }
  const advisor = await get('SELECT * FROM people WHERE chapter_id = ? AND is_advisor = 1', ch.id);
  if (!advisor) {
    return sendMessage(person.phone, 'No saved answer yet, and your chapter has no graduate advisor on file. Ask your chapter president to add one.');
  }
  if (!(await canText(advisor.phone))) {
    return sendMessage(person.phone, "No saved answer yet, and your graduate advisor hasn't agreed to receive texts from Eutaktos. Ask your chapter president.");
  }
  const { lastInsertRowid: id } = await run('INSERT INTO pending (chapter_id, asker_id, question, sent_at) VALUES (?, ?, ?, ?)', ch.id, person.id, body, new Date().toISOString());
  await sendMessage(person.phone, "No saved answer yet. I've sent this to your graduate advisor; the reply will come here.");
  const open = (await get("SELECT COUNT(*) AS n FROM pending WHERE chapter_id = ? AND status = 'open'", ch.id)).n;
  const how = open > 1
    ? `You have ${open} open questions. Start your reply with #${id} to answer this one.`
    : 'Just reply to answer.';
  await sendMessage(advisor.phone, `New question from the ${roleName(person.role)}: "${body}" ${how} Reply PRIVATE if it shouldn't be saved.`);
}

// ---------- Advisor answers ----------

async function advisorReply(advisor, body) {
  const ch = await chapterOf(advisor);
  const open = await all("SELECT * FROM pending WHERE chapter_id = ? AND status = 'open' ORDER BY id", ch.id);
  if (!open.length) {
    return sendMessage(advisor.phone, "There are no open questions right now. I'll text you when an officer asks something the chapter has no saved answer for.");
  }
  let target = open[0];
  let reply = body;
  const tagged = body.match(/^#(\d+)[\s:.-]*/);
  if (tagged) {
    const found = open.find((p) => p.id === Number(tagged[1]));
    if (!found) return sendMessage(advisor.phone, `I can't find an open question #${tagged[1]}. Open: ${open.map((p) => '#' + p.id).join(', ')}.`);
    target = found;
    reply = body.slice(tagged[0].length).trim();
  }
  const isPrivate = /\bprivate\b/i.test(reply);
  if (isPrivate) reply = reply.replace(/\bPRIVATE\b[\s:.,-]*/g, '').trim();
  if (!reply) return sendMessage(advisor.phone, 'That reply was empty, so I did not send it. Text your answer after the word PRIVATE.');

  if (!isPrivate && LOOKS_LIKE_PASSWORD.test(reply)) {
    return sendMessage(advisor.phone, "I didn't send or save that, because it looks like it has a password in it. Say where the login is kept instead, or add the word PRIVATE to send it without saving.");
  }

  const asker = await get('SELECT * FROM people WHERE id = ?', target.asker_id);
  await run("UPDATE pending SET status = 'answered' WHERE id = ?", target.id);
  const date = today();

  if (isPrivate) {
    await sendMessage(asker.phone, `Advisor: ${reply}\nThis reply was not saved.`);
    await sendMessage(advisor.phone, `Sent to ${firstName(asker)}. Not saved, because you marked it PRIVATE.`);
  } else {
    await saveAnswer(ch, {
      date, asked_by_role: asker.role, question: target.question, answer: reply,
      answered_by: `${advisor.name} (graduate advisor)`, role: asker.role,
      category: categorize(`${target.question} ${reply}`), source: 'Advisor reply by text',
    });
    await sendMessage(asker.phone, `Advisor: ${reply}`);
    await sendMessage(advisor.phone, `Sent to ${firstName(asker)} and saved for the next officer who asks.`);
  }

  const rest = open.filter((p) => p.id !== target.id);
  if (rest.length) {
    const next = rest[0];
    const who = await get('SELECT * FROM people WHERE id = ?', next.asker_id);
    await sendMessage(advisor.phone, `Still open, #${next.id} from the ${roleName(who.role)}: "${next.question}"`);
  }
}
