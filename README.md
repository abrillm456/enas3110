# Eutaktos
> GitHub Repository for the ENAS 3110 project made by 4USERS.

Eutaktos ("well-ordered") is a handoff app for chapter officers. Outgoing officers answer about five questions by text; their answers become role cards. Any officer can text a question and get the saved answer back with its source and date. Questions nobody has answered go to the graduate advisor, and the reply is saved for the next person.

Team:
- Abril Linares Mendoza
- Alba Quintas Núñez
- Hussein Zindonda
- Miguel Cuevas

Mentor: Sasha Lascar

## Run it

Needs Node 22.5 or newer.

```
npm install
npm start
```

Open http://localhost:3000 and click **Open the demo chapter**. With no `.env` file the app runs in demo mode: texting happens in the phone panel on the right, and role cards are pages served by the app.

Every screen and text message follows [design_system.md](design_system.md). The logo files are in `public/brand/`.

`npm test` runs the three demo steps, the text message wordings, the 20-question search check and the texting consent checks.

## The Friday demo

Only the administrator sees the web app. Everyone else only texts. While real texting is off, the phone panel on the right stands in for each person's phone, and **Open texts** on the Officers page opens one person's texts in a window of their own (`/text`).

1. On **Overview**, click **Load the demo officers**. The Treasurer role card starts empty.
2. **Check-in:** click **Start check-in**. The phone switches to Maria (outgoing treasurer). Answer the five questions, then click **Open role card** next to Treasurer to show the answers with today's date.
3. **Saved answer:** switch the phone to Dani (the new treasurer) and send `where are last year's reimbursements?` The reply quotes what Maria just wrote in the Treasurer role card.
4. **New question:** as Dani, send `do we need insurance for the step show?` It shows under **Waiting for the advisor**. Switch the phone to Dr. Ellis (advisor) and reply. Switch back to Dani and ask again. The saved answer is on the **Questions** page.

With Google sign-in, the role cards are Google Docs in the chapter's Drive, and the app reads them again before every answer. Edit a card in Google Docs, ask the question again, and the reply quotes the new text.

To start over, click **Sign out** and open the demo chapter again. Each visitor gets their own demo chapter, so people trying the public link never see each other's officers or conversations.

## Turning on the real services

Copy `.env.example` to `.env` and fill in what you have. Each part switches on by itself.

| Variables | What changes |
|---|---|
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Google sign-in. Role cards become Google Docs and answers go to a Google Sheet, in an `Eutaktos` folder in the chapter's Drive. Scope is `drive.file` only. Add `<APP_BASE_URL>/auth/google/callback` as an authorised redirect URI. |
| `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_PHONE_NUMBER` | Real SMS replaces the phone panel. Point the number's incoming-message webhook at `<APP_BASE_URL>/webhooks/twilio`. |
| `STRIPE_PAYMENT_LINK` | Shows the "Pay $50" button in Settings. |
| `SESSION_SECRET` | Optional. Keeps admin sign-ins valid across restarts. If blank, the app makes one and keeps it in the database. |
| `DATABASE_PATH` | Where the local SQLite file lives (default `data/eutaktos.db`). Used only when `TURSO_DATABASE_URL` is blank. |
| `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN` | Keep the database in Turso instead of a local file, for a host whose disk is wiped on restart. Blank = the local file. |

## Database

Everything the app saves is in one SQLite-compatible database, with the same tables either way.

- **Local file (default).** Development, `npm test` and the desktop app use `DATABASE_PATH`. The desktop app always uses its own local file, even if Turso variables are set.
- **Turso.** Set `TURSO_DATABASE_URL` and `TURSO_AUTH_TOKEN` and the app uses that database instead. The tables are created on first start. If the settings are wrong, the app stops at start-up and says so.

Create a free Turso database:

1. Sign up at [turso.tech](https://turso.tech/) and open the dashboard.
2. **Create database**. Name it `eutaktos` and pick the location closest to your host.
3. Open the database and copy its URL. It looks like `libsql://eutaktos-<your-org>.turso.io`. This is `TURSO_DATABASE_URL`.
4. On the same page, create a token with **read and write** access and copy it. This is `TURSO_AUTH_TOKEN`. It is shown once.
5. Put both in your host's environment variables. Never put them in the repository or in `.env.example`.

With the Turso command line instead: `turso auth login`, `turso db create eutaktos`, `turso db show eutaktos --url`, `turso db tokens create eutaktos`.

Check Turso's pricing page for the free plan's limits. The signed-in dashboard refreshes every few seconds, so leaving it open reads from the database all day. Building the desktop app (`npm run desktop:seed`) reads the local file only.

## Texting and consent

With real SMS on (the three `TWILIO_*` variables), Eutaktos sends nothing to a number that has not opted in. People opt in on the public page `<APP_BASE_URL>/sms` by ticking an unchecked box next to the consent wording. Eutaktos stores the number, the time and the exact wording only when the box is ticked. Replying STOP marks the number as opted out; signing up again turns it back on.

- The administrator copies the `/sms` link from **Settings, Texting** and sends it to each officer and the advisor. The same card shows who has opted in, matched by phone number, and the Officers page shows the status next to each number.
- Add an officer after they opt in, or the welcome text is held back (the page says so). Check-ins skip anyone who has not opted in and say who was skipped.
- `/sms`, `/privacy` and `/terms` need no sign-in. They are linked in the footer of the signed-out page.
- Twilio answers STOP and HELP itself. Set the HELP reply in the Twilio console (see Twilio below). The app sends no reply of its own to those words.
- The consent wording lives in `src/messaging.js` (`CONSENT_TEXT`) and must match `public/sms.html` word for word. `npm test` checks that.
- With the in-app phone (no Twilio variables), no real texts are sent, so consent is not checked.

## Google sign-in on a hosted site

1. In [Google Cloud Console](https://console.cloud.google.com/), create or pick a project.
2. **APIs & Services, Library**: enable **Google Drive API**, **Google Docs API** and **Google Sheets API**.
3. **OAuth consent screen** (shown as **Google Auth Platform**): app name `Eutaktos`, a support email, home page `<APP_BASE_URL>`, privacy policy `<APP_BASE_URL>/privacy`, terms `<APP_BASE_URL>/terms`. User type **External**.
4. **Data Access** (scopes): `openid`, `email` and `https://www.googleapis.com/auth/drive.file`. The app asks for nothing else.
5. **Audience**: while the app is in **Testing**, only listed **Test users** can sign in, and the connection to their Drive expires after 7 days. Add the Google account of each administrator as a test user. To avoid the 7-day expiry, choose **Publish app**. These scopes should not need Google's verification review, but check what the console says.
6. **Credentials, Create credentials, OAuth client ID**: type **Web application**. Under **Authorized redirect URIs** add exactly `<APP_BASE_URL>/auth/google/callback`. For local use also add `http://localhost:3000/auth/google/callback`.
7. Copy the **Client ID** and **Client secret** into `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`.

## Twilio

1. Buy a **toll-free** number. Put it in `TWILIO_PHONE_NUMBER` (`+1XXXXXXXXXX`), with `TWILIO_ACCOUNT_SID` and `TWILIO_AUTH_TOKEN` from the Twilio console.
2. **Phone Numbers, Manage, Active numbers**, your number, **Messaging configuration**: *A message comes in* = **Webhook**, `<APP_BASE_URL>/webhooks/twilio`, **HTTP POST**. The webhook checks Twilio's signature against `APP_BASE_URL`, so the URL must match exactly.
3. Submit the **toll-free verification**. Until it is approved, carriers block texts from the number. Use `<APP_BASE_URL>/sms` as the opt-in page, `/privacy` and `/terms` as the policy links, and the two sample texts on `/sms`.
4. Set the HELP reply in Twilio (opt-out management) to include the support email `miguelcuevas006@gmail.com`.
5. A Twilio trial account can only text numbers you have verified in the console.

## Where things are

| File | What it does |
|---|---|
| `src/messaging.js` | The one swappable texting module: `sendMessage(to, text)`, in-app phone or Twilio. Also texting consent: no consent, no text |
| `src/conversation.js` | The incoming-message handler: check-in, questions, advisor replies, PRIVATE |
| `src/search.js` | Keyword search and threshold (no AI model) |
| `src/drive.js`, `src/google.js` | Role cards and the answers sheet, in the app or in Google Drive. With Google sign-in, the app reads the Docs and the sheet again before every answer, so edits made in Drive count. |
| `src/server.js` | Web server, admin API, sign-in |
| `public/` | The admin web app (`index.html`), the texting page that stands in for a phone (`text.html`), and the public pages `sms.html`, `privacy.html` and `terms.html` |
| `public/style.css` | The design system's colors, type and components |
| `design_system.md` | How Eutaktos looks and sounds |

## Installable web app

The hosted site can be installed like an app. It opens in its own window from the dock or the home screen, and it is still the live site, so Telegram, SMS, Stripe and Google sign-in all work.

- Chrome or Edge: **Settings → Install the app → Install Eutaktos**, or the install icon in the address bar.
- Safari on a Mac: **File → Add to Dock**.
- iPhone or iPad: **Share → Add to Home Screen**.

`public/manifest.webmanifest` describes the app and `public/sw.js` is a service worker that stores nothing, so the installed app is never out of date. Installing needs `https` (or `localhost`).

## Desktop app

The same app, wrapped in Electron, runs on the person's own computer with no server to host. Each person signs in with their own Google account, and their role cards go in their own Drive. Texting uses the in-app phone panel.

1. Put `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` in `.env`.
2. Run `npm run desktop` to try it, or `npm run dist:mac` to build the installers into `dist-desktop/` (one `.dmg` for Apple Silicon, one for Intel).

Google refuses to show its sign-in page inside an app window, so **Sign in with Google** opens the person's browser. When they finish there, the app carries on by itself. Google sends them back to `http://localhost:3000/auth/google/callback`, which must be listed under the Google client's authorized redirect URIs. If another program is using port 3000, the app opens with the demo chapter only.

The build carries the Google client secret (`desktop-bundle/`, never committed) but nobody's Drive connection and no chapter data. While the Google project is in testing mode, only its listed test users can sign in and each connection expires after 7 days.

The app is not signed by Apple. The first time, the person opening it goes to System Settings, Privacy & Security, and chooses Open Anyway.

## Telegram

Messages can go through a Telegram bot in place of SMS. It needs no carrier approval.

1. In Telegram, message **@BotFather**, send `/newbot`, and follow the two prompts. It gives you a token.
2. On the server set `MESSAGING_PROVIDER=telegram` and `TELEGRAM_BOT_TOKEN=<the token>`. On Render also check that `APP_BASE_URL` is the site's `https://` address. Redeploy. The app registers itself with Telegram when it starts.
3. A bot can only write to someone after they open it, so each person connects once. On the **Officers** page, click **Copy their link** next to a person and send it to them. Tapping it connects them and sends their welcome message. Or share the bot's general link (Settings, Texting): there the person taps **Share my phone number** and is matched to the officer list by that number.

One Telegram account is one person. Tapping another person's link moves the account to that person, which is handy when a few teammates play the demo roles.

On a laptop (`http://localhost`) the app asks Telegram for new messages instead of receiving them. A bot can do only one or the other, so running locally with the same token takes the bot away from the deployed site until that site restarts. Use a second bot for local work, or set `TELEGRAM_POLLING=off` to send without receiving.

## Payment

The pink **Pay $50** button opens a Stripe Payment Link.

1. In Stripe (test mode is fine), create a Payment Link for $50. Under **After payment**, choose "Don't show confirmation page" and send people to `<APP_BASE_URL>/paid?session_id={CHECKOUT_SESSION_ID}`.
2. Set `STRIPE_PAYMENT_LINK=<the link>` and `STRIPE_SECRET_KEY=<the secret key, sk_test_...>` on the server.

When the person comes back, the app asks Stripe whether that checkout was paid and by which chapter, then shows **Paid** under Settings. In test mode the card is 4242 4242 4242 4242 with any future date and any three digits. Without `STRIPE_SECRET_KEY` the return alone marks the chapter as paid, which is only fit for a demo. Without `STRIPE_PAYMENT_LINK` the button shows the "free for now" notice.
