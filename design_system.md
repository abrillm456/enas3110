# Eutaktos design system

How Eutaktos looks and sounds. Follow it for every screen, message and page you build for the MVP. If something isn't covered here, match the closest thing that is, and keep it plain.

**Eutaktos** is Greek for "well-ordered." It is a handoff app for Divine Nine and multicultural Greek chapters. The people using it are student officers, working alumni and graduate advisors, many of them not tech-savvy, and all of them protective of chapter privacy. The design should feel warm, clear and trustworthy, like a well-kept chapter binder, not like a tech startup.

---

## 1. Logo

- **The mark is a capital Greek Epsilon, `Ε`, set in GFS Didot.** Write it as the real Greek letter (U+0395), not a Latin E.
- **The wordmark** is the mark followed by "Eutaktos" in Inter, weight 600.
- **Files** (put them in `/public/brand/`):
  - `Eutaktos logo - transparent.png`: the mark and wordmark on a transparent background
  - `Eutaktos logo - pink.png`: on the pink background
  - `Eutaktos icon - pink.png`: the Ε alone on pink, for the favicon and the avatar in the text conversation
- Keep the logo in ink (`--ink`) on pink, yellow, blush or paper backgrounds. Don't recolor, stretch, outline or add effects to it.
- Spell the name **Eutaktos**, capital E only. Never "EUTAKTOS," "eutaktos" or "Eutaktos app."

---

## 2. Color

Use these tokens. Don't introduce new colors, and never use violet, purple or gradients.

```css
:root {
  /* Brand */
  --pink:   #FFB6C1;  /* primary brand color: headers, avatar, highlights */
  --yellow: #FFEE8C;  /* secondary: callouts, the "what it is" box, footer */
  --blush:  #FFF1F3;  /* light pink background for panels and sections */
  --paper:  #FBF8F6;  /* default page background (never pure white) */
  --card:   #FFFFFF;  /* cards and inputs on blush or paper */

  /* Text */
  --ink:    #1C1A1B;  /* headings and body text (never pure black) */
  --soft:   #4A4446;  /* secondary text, captions, metadata */
  --rose:   #A3264B;  /* accent text and links on light backgrounds */
  --line:   #E7C9CF;  /* dividers and input borders */

  /* Text conversation */
  --bubble-me:   #2E2E30;  /* the officer's own message (white text) */
  --bubble-them: #EBEBED;  /* Eutaktos and advisor messages (ink text) */

  /* Status */
  --ok-bg:   #DFF3E4;  --ok-text:   #1F6B3A;   /* Complete */
  --part-bg: #FFF4C2;  --part-text: #7A5A00;   /* In progress, e.g. "3 of 5 answers" */
  --none-bg: #FFE0E5;  --none-text: #A3264B;   /* Not started, Waiting */
}
```

**Rules:**

- **Text on pink or yellow is always `--ink`.** White text on pink fails contrast.
- **Body text needs at least 4.5:1 contrast** against its background. `--ink` and `--soft` pass on paper, blush, pink and yellow; `--rose` passes on paper, blush and white.
- **Pink is for brand moments** (the header, the avatar, one highlighted card or button), not for large blocks of text.
- **A status is never shown by color alone.** Every status pill also says it in words: "Complete · May 12," "3 of 5 answers," "Not started."

---

## 3. Typography

Load from Google Fonts:

```html
<link href="https://fonts.googleapis.com/css2?family=GFS+Didot&family=Lora:wght@400..700&family=Inter:wght@400;500;600;700&display=swap" rel="stylesheet">
```

| Use | Font | Weight | Size (web app) |
|---|---|---|---|
| Logo mark `Ε` only | GFS Didot | 400 | matches the wordmark |
| Page titles, big statements | Lora | 500 | 32–40px |
| Section headings | Lora | 500 | 24px |
| Body, labels, buttons, tables | Inter | 400 / 600 | 16px body, 14px labels |
| Text messages (phone view) | Inter | 400 | 15px |
| Small metadata (dates, sources) | Inter | 400 | 13px, `--soft` |

- **Two families do the work:** Lora for headings, Inter for everything else. GFS Didot is only for the Ε.
- Use sentence case for headings and buttons ("Start check-in," not "Start Check-In").
- Emphasize with weight (600), not with new sizes, italics everywhere, or all caps.
- Never set body text smaller than 14px.

---

## 4. Layout and shape

- **Spacing scale:** 4, 8, 12, 16, 24, 32, 48, 64px. Don't invent in-between values.
- **Corner radius:** 8px for inputs and buttons, 12px for cards, 20px for the phone frame, fully rounded for status pills and the avatar.
- **Borders:** 1px `--line`. Shadows only on the phone frame and floating menus, and keep them soft (`0 2px 8px rgba(28,26,27,0.08)`).
- **Backgrounds are flat colors.** No gradients, textures, blur effects or stock illustrations.
- **Left-align text.** Center only the logo, empty states and one-line confirmations.
- **One primary action per screen.**

---

## 5. Components

### Buttons

| Type | Look | Use for |
|---|---|---|
| Primary | `--ink` background, white text, 8px radius, 12px × 20px padding, Inter 600 | The one main action: "Start check-in," "Save officers," "Pay $50" |
| Secondary | White background, 1px `--ink` border, ink text | Other actions: "Edit questions," "Add officer" |
| Text link | `--rose`, underlined on hover | "Open role card," "View in Drive" |

Labels are a verb and an object: "Start check-in," "Add officer," "Open role card." Never "Submit," "Click here" or "Let's go!"

### Admin web app layout

Based on our visual document ("Final design: Eutaktos"):

- **Left sidebar** on `--blush`: the wordmark at the top, then Overview, Role cards, Questions, Officers, Settings. The current page has a `--pink` background.
- **Overview page** on `--paper`, with white cards:
  - **End-of-term check-in:** one line explaining it ("Sends each officer five questions by text") and the primary button "Start check-in."
  - **Role cards:** each role with a status pill ("Complete · May 12," "3 of 5 answers," "Not started"). Note under it: "Each card is a Google Doc in the chapter's Drive."
  - **Waiting for the advisor:** each unanswered question, who asked it and how long it has waited ("Treasurer · 2 days").
  - **Chapter facts row:** Chapter Google Drive (connected account), the chapter's Eutaktos number and how many officers saved it, and answers saved this term.

### Phone / text conversation view

Used for the in-app phone panel in the demo:

- A phone frame: white screen, 20px radius, a dark border (`--ink`, 6px).
- **Header:** a 28px `--pink` circle with the Ε in GFS Didot, then "Chapter Eutaktos" in Inter 600, with a hairline under it.
- **Bubbles:** 12px radius, 8px × 12px padding, at most 80% of the width.
  - The officer's own messages: right-aligned, `--bubble-me`, white text.
  - Eutaktos and the advisor: left-aligned, `--bubble-them`, `--ink` text.
- Links in a bubble ("Open card") are underlined, in the bubble's text color.

### Role card (the Google Doc)

```
Treasurer · role card 2026–27
Written by the outgoing treasurer · May 2026

Every month             Collect dues, log reimbursements, send the report to the advisor.
Deadlines               Quarterly audit, Sep 30. National financial report, Mar 15.
Where things are        Reimbursement sheet: Drive › Treasurer › Reimb 25–26.
Who to ask              Graduate advisor, or last year's treasurer.
What I wish I'd known   Start the audit two weeks early. Receipts are always missing.
```

Section names in bold, answers as written by the officer, each section's date kept.

### Status pills

Fully rounded, 4px × 10px padding, Inter 600 13px, using the status tokens. Text always says the state: "Complete · May 12," "3 of 5 answers," "Not started," "Waiting · 2 days."

---

## 6. Voice and copy

Write like a helpful chapter officer, not a startup.

- **Plain and specific.** Say what happens: "Your answers are saved in the Treasurer role card." Name the role, the date and where things are.
- **Address the user as "you"** and the chapter as "your chapter."
- **Short sentences.** One idea per message, especially in texts.
- **Use their words:** chapter, officer, role, advisor, national, check-in, role card. Avoid tech words like "workspace," "sync," "onboard" or "knowledge base."
- **Privacy in plain words where it matters:** "Eutaktos only saves what you write. It never reads your group chats."
- **Never:** emoji, exclamation marks in body text, hype words (seamless, powerful, effortless, unlock, revolutionary), "AI-powered," made-up statistics, or fake testimonials.

### Text messages (use these wordings)

| Moment | Message |
|---|---|
| Welcome | "Hi {first name}, this is your chapter's Eutaktos. Save this contact and text it any question about your role. Reply STOP to opt out or HELP for help." |
| Check-in start | "Your term as {role} ends soon. Five quick questions so the next {role} doesn't start from zero. Reply here, one answer per text." |
| Check-in question | "What do you do every month as {role}?" (then the next question after each reply) |
| Check-in done | "Thanks, {first name}. Your answers are saved in the {role} role card: {link}. Reply OK, or edit anything in the doc." |
| New officer | "Welcome, new {role}. Here is your role card: {link}." |
| Answer found | "From the {role} role card ({month year}): {answer}. Full card: {link}" |
| No answer yet | "No saved answer yet. I've sent this to your graduate advisor; the reply will come here." |
| To the advisor | "New question from the {role}: "{question}" Just reply to answer. Reply PRIVATE if it shouldn't be saved." |
| Advisor reply forwarded | "Advisor: {reply}" |
| Old answer | Add on a new line: "This answer is over two years old and may be out of date." |

---

## 7. Accessibility

- Every image has alt text; the Ε avatar's alt is "Eutaktos."
- Every button and input has a visible label.
- Keyboard focus is always visible: a 2px `--rose` outline with 2px offset.
- Touch targets are at least 44px tall.
- Respect reduced motion: no animation beyond a 150ms fade or press state.

---

## 8. Don't

- No violet or purple, gradients, glassmorphism, neon or dark-mode-first designs.
- No generic dashboards with charts we don't have data for.
- No stock photos, 3D illustrations or icons that look like AI art.
- No small all-caps label above every heading, and no rows of identical feature cards.
- No placeholder text left on screen ("Lorem ipsum," "[Company Name]," "Coming soon").
- Never show a real chapter's data in the demo. Use the sample "Demo Chapter" and Maria, the treasurer.
