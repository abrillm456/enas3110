// Writes the settings that ship inside the desktop app: the Google client
// credentials, so each person can sign in with their own Google account.
// No one's Drive connection and no chapter data go into the app.
//
// The output (desktop-bundle/) holds the Google client secret. It is gitignored.
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';

const out = 'desktop-bundle';
const { GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET } = process.env;

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

const config = { builtAt: new Date().toISOString() };
if (GOOGLE_CLIENT_ID && GOOGLE_CLIENT_SECRET) {
  Object.assign(config, { googleClientId: GOOGLE_CLIENT_ID, googleClientSecret: GOOGLE_CLIENT_SECRET });
  console.log('Desktop settings ready: people sign in with their own Google account.');
} else {
  console.log('GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET are not set in .env.\nThe desktop app will open with the demo chapter only.');
}
writeFileSync(`${out}/config.json`, JSON.stringify(config, null, 2));
