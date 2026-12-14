// Google OAuth + Drive / Docs / Sheets, called over plain HTTPS.
// Scope is drive.file only: the app can see just the files it created.
import { run } from './db.js';
import { baseUrl } from './util.js';

const { GOOGLE_CLIENT_ID: ID, GOOGLE_CLIENT_SECRET: SECRET } = process.env;
export const googleEnabled = Boolean(ID && SECRET);

const SCOPE = 'openid email https://www.googleapis.com/auth/drive.file';
const redirectUri = () => baseUrl() + '/auth/google/callback';

export function authUrl(state) {
  return 'https://accounts.google.com/o/oauth2/v2/auth?' + new URLSearchParams({
    client_id: ID, redirect_uri: redirectUri(), response_type: 'code', scope: SCOPE,
    access_type: 'offline', prompt: 'consent', state,
  });
}

async function tokenRequest(params) {
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: ID, client_secret: SECRET, ...params }),
  });
  const json = await res.json();
  if (!res.ok) throw new Error(`Google token error: ${json.error_description || json.error}`);
  return json;
}

/** Exchange the sign-in code. Returns { email, access_token, refresh_token, expiry }. */
export async function exchangeCode(code) {
  const t = await tokenRequest({ code, grant_type: 'authorization_code', redirect_uri: redirectUri() });
  const claims = JSON.parse(Buffer.from(t.id_token.split('.')[1], 'base64url').toString());
  return {
    email: claims.email, access_token: t.access_token, refresh_token: t.refresh_token, expiry: Date.now() + t.expires_in * 1000,
    // Google lets a person untick the Drive permission on its sign-in screen.
    driveAllowed: String(t.scope || '').split(' ').includes('https://www.googleapis.com/auth/drive.file'),
  };
}

async function accessToken(ch) {
  if (ch.access_token && ch.token_expiry > Date.now() + 60_000) return ch.access_token;
  const t = await tokenRequest({ refresh_token: ch.refresh_token, grant_type: 'refresh_token' });
  ch.access_token = t.access_token;
  ch.token_expiry = Date.now() + t.expires_in * 1000;
  await run('UPDATE chapters SET access_token = ?, token_expiry = ? WHERE id = ?', ch.access_token, ch.token_expiry, ch.id);
  return ch.access_token;
}

async function api(ch, method, url, body) {
  const res = await fetch(url, {
    method,
    headers: { Authorization: `Bearer ${await accessToken(ch)}`, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Google API ${res.status}: ${json.error?.message || res.statusText}`);
  return json;
}

const createFile = (ch, name, mimeType, parent) =>
  api(ch, 'POST', 'https://www.googleapis.com/drive/v3/files?fields=id', { name, mimeType, parents: parent ? [parent] : undefined });

export const createFolder = async (ch, name) => (await createFile(ch, name, 'application/vnd.google-apps.folder')).id;
export const createDoc = async (ch, name, folder) => (await createFile(ch, name, 'application/vnd.google-apps.document', folder)).id;

export async function createSheet(ch, name, folder, header) {
  const { id } = await createFile(ch, name, 'application/vnd.google-apps.spreadsheet', folder);
  await api(ch, 'PUT', `https://sheets.googleapis.com/v4/spreadsheets/${id}/values/A1?valueInputOption=RAW`, { values: [header] });
  return id;
}

export const appendRow = (ch, sheetId, row) =>
  api(ch, 'POST', `https://sheets.googleapis.com/v4/spreadsheets/${sheetId}/values/A1:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`, { values: [row] });

/** Move a file the app created to the Drive trash. Google keeps it there for 30 days. */
export const trashFile = (ch, fileId) =>
  api(ch, 'PATCH', `https://www.googleapis.com/drive/v3/files/${fileId}`, { trashed: true });

/** A role card's paragraphs as plain text, top to bottom. */
export async function readDoc(ch, docId) {
  const doc = await api(ch, 'GET', `https://docs.googleapis.com/v1/documents/${docId}?fields=body(content(paragraph(elements(textRun(content)))))`);
  return (doc.body?.content || [])
    .filter((c) => c.paragraph)
    .map((c) => (c.paragraph.elements || []).map((e) => e.textRun?.content || '').join('').replace(/\n$/, ''));
}

/** Every row under the header of the Chapter answers sheet. */
export async function readRows(ch, sheetId) {
  const res = await api(ch, 'GET', `https://sheets.googleapis.com/v4/spreadsheets/${sheetId}/values/A2:H`);
  return res.values || [];
}

/**
 * Rewrite a role card. `blocks` is [{ text, style }] where style is
 * 'TITLE', 'HEADING_2', 'SUBTITLE' or 'NORMAL_TEXT'; each block is one paragraph.
 */
export async function writeDoc(ch, docId, blocks) {
  const doc = await api(ch, 'GET', `https://docs.googleapis.com/v1/documents/${docId}?fields=body(content(endIndex))`);
  const end = doc.body.content.at(-1).endIndex;
  const requests = [];
  if (end > 2) requests.push({ deleteContentRange: { range: { startIndex: 1, endIndex: end - 1 } } });
  const text = blocks.map((b) => b.text).join('\n');
  requests.push({ insertText: { location: { index: 1 }, text } });
  let at = 1;
  for (const b of blocks) {
    const len = b.text.length + 1;
    requests.push({
      updateParagraphStyle: {
        range: { startIndex: at, endIndex: at + len },
        paragraphStyle: { namedStyleType: b.style },
        fields: 'namedStyleType',
      },
    });
    at += len;
  }
  await api(ch, 'POST', `https://docs.googleapis.com/v1/documents/${docId}:batchUpdate`, { requests });
}
