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

`npm test` runs the three demo steps and the 20-question search check.

## The Friday demo

1. Click **Load the demo officers and last year's treasurer card**.
2. **Check-in:** click **Start check-in**. The phone switches to Maria (outgoing treasurer). Answer two questions, then open the Treasurer role card link to show the answers with today's date.
3. **Saved answer:** switch the phone to Dani (the new treasurer) and send `where are last year's reimbursements?`
4. **New question:** as Dani, send `do we need insurance for the step show?` Switch the phone to Dr. Ellis (advisor) and reply. Switch back to Dani and ask again.

To start over, stop the server, delete the `data/` folder and start again.

## Turning on the real services

Copy `.env.example` to `.env` and fill in what you have. Each part switches on by itself.

| Variables | What changes |
|---|---|
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Google sign-in. Role cards become Google Docs and answers go to a Google Sheet, in an `Eutaktos` folder in the chapter's Drive. Scope is `drive.file` only. Add `<APP_BASE_URL>/auth/google/callback` as an authorised redirect URI. |
| `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_PHONE_NUMBER` | Real SMS replaces the phone panel. Point the number's incoming-message webhook at `<APP_BASE_URL>/webhooks/twilio`. |
| `STRIPE_PAYMENT_LINK` | Shows the "Pay to start · $50" button. |

## Where things are

| File | What it does |
|---|---|
| `src/messaging.js` | The one swappable texting module: `sendMessage(to, text)`, in-app phone or Twilio |
| `src/conversation.js` | The incoming-message handler: check-in, questions, advisor replies, PRIVATE |
| `src/search.js` | Keyword search and threshold (no AI model) |
| `src/drive.js`, `src/google.js` | Role cards and the answers sheet, in the app or in Google Drive |
| `src/server.js` | Web server, admin API, sign-in |
| `public/` | The admin web app and phone panel |
