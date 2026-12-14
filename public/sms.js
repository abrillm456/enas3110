// The opt-in form on /sms. Nothing is saved unless the box is checked.
const form = document.getElementById('optin-form');
const note = document.getElementById('optin-note');

form.onsubmit = async (e) => {
  e.preventDefault();
  note.className = 'meta';
  note.textContent = '';
  const f = form.elements;
  const body = {
    name: f.name.value, chapter: f.chapter.value, phone: f.phone.value,
    agree: f.agree.checked,
    // The wording on the page, so what is stored is what the person saw.
    text: document.getElementById('consent-text').textContent,
  };
  if (!body.agree) {
    note.textContent = "Nothing was saved. Eutaktos won't text you unless you check the box.";
    return;
  }
  if (!body.name.trim() || !body.chapter.trim() || !body.phone.trim()) {
    note.className = 'error';
    note.textContent = 'Enter your name, chapter and mobile number.';
    return;
  }
  try {
    const res = await fetch('/api/sms/optin', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(json.error || 'Something went wrong. Please try again.');
    note.textContent = `Thanks, ${body.name.trim()}. Your choice is saved. Texts start once your chapter's administrator adds your number. Reply STOP to any text to opt out.`;
    form.reset();
  } catch (err) {
    note.className = 'error';
    note.textContent = err.message;
  }
};
