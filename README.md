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

`npm test` runs the three demo steps, the text message wordings and the 20-question search check.

## The Friday demo

Only the administrator sees the web app. Everyone else only texts. While real texting is off, the phone panel on the right stands in for each person's phone, and **Open texts** on the Officers page opens one person's texts in a window of their own (`/text`).

1. On **Overview**, click **Load the demo officers and last year's treasurer card**.
2. **Check-in:** click **Start check-in**. The phone switches to Maria (outgoing treasurer). Answer two questions, then click **Open role card** next to Treasurer to show the answers with today's date.
3. **Saved answer:** switch the phone to Dani (the new treasurer) and send `where are last year's reimbursements?` The reply quotes the Treasurer role card.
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

## Where things are

| File | What it does |
|---|---|
| `src/messaging.js` | The one swappable texting module: `sendMessage(to, text)`, in-app phone or Twilio |
| `src/conversation.js` | The incoming-message handler: check-in, questions, advisor replies, PRIVATE |
| `src/search.js` | Keyword search and threshold (no AI model) |
| `src/drive.js`, `src/google.js` | Role cards and the answers sheet, in the app or in Google Drive. With Google sign-in, the app reads the Docs and the sheet again before every answer, so edits made in Drive count. |
| `src/server.js` | Web server, admin API, sign-in |
| `public/` | The admin web app (`index.html`) and the texting page that stands in for a phone (`text.html`) |
| `public/style.css` | The design system's colors, type and components |
| `design_system.md` | How Eutaktos looks and sounds |

## Desktop app

The same app, wrapped in Electron, opens already connected to the chapter's Google Drive, with no sign-in and no server to host.

1. Run `npm start` and sign in with Google once on this computer.
2. Run `npm run desktop` to try it, or `npm run dist:mac` to build the installers into `dist-desktop/` (one `.dmg` for Apple Silicon, one for Intel).

The build copies this computer's Google connection into the app (`desktop-bundle/`, never committed). Anyone who has the app can read and change the files Eutaktos created in that Drive, so share it only with people you trust. While the Google project is in testing mode the connection expires after 7 days: sign in again and rebuild.

The app is not signed by Apple. The first time, the person opening it goes to System Settings, Privacy & Security, and chooses Open Anyway.
