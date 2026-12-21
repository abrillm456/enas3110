# Eutaktos: next steps for Telegram and Stripe

Written December 20, 2026, for the demo on Monday, December 21.

## Summary

The `telegram-and-stripe` branch is on GitHub. Five steps are left before the demo:

1. Create a Telegram bot.
2. Create a Stripe test payment link.
3. Add four settings in Render.
4. Merge the pull request so Render redeploys.
5. Run Telegram and Stripe once for real.

None of the steps needs approval from a third party. Telegram replaces Twilio SMS, which is still waiting on carrier approval.

The branch adds three things on top of `main`:

| Change | What it does |
| --- | --- |
| Telegram messaging | Officers and the advisor message a Telegram bot in place of SMS. The check-in, questions, advisor replies and PRIVATE work the same way. |
| Stripe checkout | The pink **Pay $50** button opens a Stripe test-mode checkout. After payment, Settings shows **Paid**. |
| Empty demo Treasurer card | **Load the demo officers** no longer fills in Maria's card, so it is completed live during the check-in. |

Messaging and payment behave exactly as they do today until the Render settings in step 3 are added, so merging before the settings are in is safe.

All 35 automated tests pass. The Telegram and Stripe code has only run against stand-in servers, so step 5 is the first run against the real services. Do it before the demo, not during it.

## Step 1: create the Telegram bot

One person does this once, from their own Telegram account. It takes about two minutes.

1. In Telegram, open a chat with **@BotFather** (the one with the blue check mark).
2. Send `/newbot`.
3. Give it a display name, for example `Eutaktos`.
4. Give it a username ending in `bot`, for example `eutaktos_demo_bot`. The username must be unused, so try a variation if it is taken.
5. BotFather replies with a token that looks like `123456789:AAH...`. Copy it.

The token is a password for the bot. Put it only in Render (step 3). Do not paste it into chat, email, the code or GitHub. If it leaks, send `/revoke` to BotFather for a new one.

## Step 2: create the Stripe test payment link

Stripe test mode takes no real money and needs no identity check.

1. Sign in at <https://dashboard.stripe.com>, or create an account with an email and password.
2. Switch to **Test mode** (called a sandbox in newer accounts). Every later step happens there.
3. Go to **Payment Links** and create a new link.
4. Add a product named `Eutaktos, one chapter, one term` with a one-time price of $50.00.
5. Under **After payment**, choose **Don't show confirmation page** and enter this address, with the site's real Render address in place of the placeholder:

   ```
   https://YOUR-RENDER-ADDRESS/paid?session_id={CHECKOUT_SESSION_ID}
   ```

   Type `{CHECKOUT_SESSION_ID}` exactly as shown, braces included. Stripe fills it in.
6. Create the link and copy it. A test link starts with `https://buy.stripe.com/test_`.
7. Go to **Developers**, then **API keys**, and copy the **Secret key**. In test mode it starts with `sk_test_`.

The secret key is also a password: Render only.

## Step 3: add the settings in Render

In the Render dashboard, open the Eutaktos service, go to **Environment**, and add these four:

| Key | Value |
| --- | --- |
| `MESSAGING_PROVIDER` | `telegram` |
| `TELEGRAM_BOT_TOKEN` | the token from BotFather |
| `STRIPE_PAYMENT_LINK` | the `https://buy.stripe.com/test_...` link |
| `STRIPE_SECRET_KEY` | the `sk_test_...` key |

Also check that `APP_BASE_URL` is the site's full `https://` address with no slash at the end. The bot uses it to tell Telegram where to deliver messages.

Leave the existing settings (Turso, Google, session secret, Twilio) as they are. `MESSAGING_PROVIDER=telegram` takes priority over the Twilio settings.

Saving the settings restarts the service. If the branch is not merged yet, the settings have no effect until it is.

## Step 4: merge the pull request and deploy

1. On GitHub, open the repository. If no pull request exists for `telegram-and-stripe`, click **Compare & pull request**, check that the base is `main`, and create it.
2. Make sure everyone on the team knows it is about to merge.
3. Click **Merge pull request**.
4. In Render, watch the deploy under **Events**. If no deploy starts within a minute, check **Settings → Branch** is `main` with auto-deploy on, or click **Manual Deploy → Deploy latest commit**.
5. Open **Logs**. A line naming the Telegram bot (`Telegram bot @your_bot_name ...`) means the bot is connected.

## Step 5: first real run

### Telegram

1. Open the site and sign in (Google, or the demo chapter).
2. On the **Officers** page, click **Load the demo officers**, or add real people.
3. Each person shows **Not connected · no messages sent** and a **Copy their link** button. Copy a person's link and send it to whoever plays that person.
4. That person opens the link in Telegram and taps **Start**. The bot answers "You're connected as (name), (role)." The Officers page now shows **On Telegram**.
5. Start the Treasurer check-in. The outgoing officer gets the five questions in Telegram and answers them one by one. The Treasurer card goes from 0 of 5 to 5 of 5.
6. As the incoming officer, send a question the card answers. The reply quotes the card word for word.
7. Send a question the card does not answer. It goes to the advisor's Telegram; the advisor's reply reaches the officer and is saved. Repeat with a reply that starts with PRIVATE: it reaches the officer and is not saved.

Things to know:

- One Telegram account is one person. Three roles (outgoing officer, incoming officer, advisor) need three Telegram accounts, so three teammates' phones.
- Tapping a different person's link moves that Telegram account to the new person. This is handy for a rehearsal with fewer phones.
- Someone who messages the bot without a link is asked to share their phone number. It connects them if the number matches one on the Officers page.

### Stripe

1. Sign in so the **Pay to start** popup appears (or use the pay link in **Settings**).
2. Click the pink **Pay $50** button. It opens the Stripe checkout page.
3. Pay with the test card `4242 4242 4242 4242`, any future date, any three digits, any name and postcode.
4. Stripe sends you back to the site, which shows **Payment received**. **Settings** shows **Paid**.

A chapter that has paid does not see the popup again. To show the payment in the demo, use a chapter that has not paid yet.

## If something goes wrong

| Problem | Likely cause and fix |
| --- | --- |
| The bot does not answer at all | `TELEGRAM_BOT_TOKEN` is wrong, or `APP_BASE_URL` is not the `https://` address. Fix it in Render and let the service restart. |
| The bot stopped answering after someone ran the app on a laptop | Running locally with the same token takes the bot away from the deployed site. Restart the Render service. For local work, use a second bot or set `TELEGRAM_POLLING=off`. |
| The check-in says the person is not connected | They have not tapped their link yet. Send it again from **Copy their link**. |
| After paying, the site says "We couldn't confirm the payment" | `STRIPE_SECRET_KEY` does not belong to the same Stripe account and mode as the payment link. Both must be test mode. |
| After paying, Stripe shows its own thank-you page | The **After payment** address in step 2 is missing or mistyped. Edit the payment link. |
| The button shows "You are lucky... try it for free" | `STRIPE_PAYMENT_LINK` is not set. This is also the fallback below. |

### Fallback for the demo

If Telegram fails on the day, set `MESSAGING_PROVIDER` to `inapp` in Render. The phone panel inside the web app then plays every role, as in earlier demos.

If Stripe fails, delete `STRIPE_PAYMENT_LINK` in Render. The pink button then shows the "free for now" notice.

Each change takes effect after the service restarts, about a minute.

## Known limits

- **Google sign-in is in testing mode.** Only Google accounts added as test users in the Google Cloud console can sign in, and the Drive connection expires after 7 days. Anyone else should use the demo chapter.
- **Stripe is test mode only.** Taking real money would need Stripe to verify an identity and a bank account.
- **Not yet run against the real Telegram or Stripe.** Step 5 is that run.
- **The desktop app texts through the in-app phone panel only.** It does not use Telegram or Stripe. Each person signs in to it with their own Google account.
- **Never commit** `.env`, `data/`, `desktop-bundle/` or `dist-desktop/`. They hold secrets and one teammate's Drive access, and git already ignores them.
