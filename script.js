// =========================================================
// Tails From Home: booking form
// - Look up returning customers by phone (Google Sheet)
// - Add / remove pets
// - Send the booking to the Google Sheet
// =========================================================

// 👉 After setup, paste the Web App URL from Google Apps Script here.
//    Steps are in apps-script/SETUP.md
const SCRIPT_URL = 'https://script.google.com/macros/s/AKfycbxJBUJ-8a0ofYSo9jhqiLMnj_oE1RIK9wWEuoke_GNIo5TAZwLXFtSX9T273qJxyWrD/exec';

const form       = document.getElementById('booking-form');
const petsBox    = document.getElementById('pets');
const phoneInput = document.getElementById('phone');
const lookupMsg  = document.getElementById('lookup-msg');
const lastInput  = document.getElementById('lookup-last');
const LAST_KEY   = 'tfh-last';
const SAVE_KEY   = 'tfh-phone';   // only the phone number is saved on the device
let returning    = false;         // true once we find them in the Sheet

const isConnected = () => !SCRIPT_URL.includes('PASTE');
// ---------- Phone: USA = 10 digits. Another country = pick it (or choose "Other" and type the +number) ----------
const countryBox = document.getElementById('country');
// Returns "5551234567" (USA), "+441234567890" (other), or "" if it is not a full number yet
function getPhone() {
  const typed = phoneInput.value.trim(), all = typed.replace(/\D/g, '');
  if (countryBox.value === 'other' || typed.startsWith('+')) return all.length >= 8 && all.length <= 15 ? '+' + all : '';
  if (countryBox.value === '1') return all.length === 10 ? all : (all.length === 11 && all[0] === '1' ? all.slice(1) : '');
  const local = all.replace(/^0+/, '');
  return local.length >= 6 && local.length <= 13 ? '+' + countryBox.value + local : '';
}
function showPhoneHelp() {
  const other = countryBox.value === 'other';
  phoneInput.placeholder = other ? '+44 20 7946 0958' : countryBox.value === '1' ? '(555) 555-5555' : 'Phone number';
}
countryBox.addEventListener('change', () => { showPhoneHelp(); phoneInput.focus(); });
// USA numbers format themselves as you type: (555) 555-5555
phoneInput.addEventListener('input', () => {
  if (countryBox.value !== '1') return;
  const d = phoneInput.value.replace(/\D/g, '').slice(0, 10);
  phoneInput.value = d.length > 6 ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : d.length > 3 ? `(${d.slice(0, 3)}) ${d.slice(3)}` : d;
});
// Put a saved number back in the box
function setPhone(saved) {
  if (saved.startsWith('+')) { countryBox.value = 'other'; phoneInput.value = saved; }
  else { countryBox.value = '1'; phoneInput.value = saved; phoneInput.dispatchEvent(new Event('input')); }
  showPhoneHelp();
}

// ---------- Pets ----------

function renumberPets() {
  petsBox.querySelectorAll('[data-pet]').forEach((pet, i) => {
    const n = i + 1;
    pet.querySelector('.pet-title').textContent = 'Pet ' + n;
    pet.querySelectorAll('input, select').forEach(f => f.name = f.name.replace(/pet_\d+_/, 'pet_' + n + '_'));
    pet.querySelector('.remove-pet').hidden = (n === 1);
  });
}

function addPet() {
  const copy = petsBox.querySelector('[data-pet]').cloneNode(true);
  copy.querySelectorAll('input').forEach(f => f.value = '');
  copy.querySelector('select').selectedIndex = 0;
  const cb = copy.querySelector('input[name$="_breed"]'); if (cb) cb.placeholder = 'Start typing, e.g. P for Poodle';
  petsBox.appendChild(copy);
  renumberPets();
  return copy;
}

function readPets() {
  return [...petsBox.querySelectorAll('[data-pet]')].map(pet => {
    const [name, breed, age] = pet.querySelectorAll('input');
    return { name: name.value.trim(), breed: breed.value.trim(), age: age.value.trim(),
             size: pet.querySelector('select').value };
  });
}

function fillPets(pets) {
  petsBox.querySelectorAll('[data-pet]').forEach((p, i) => { if (i > 0) p.remove(); });
  pets.forEach((p, i) => {
    const pet = i === 0 ? petsBox.querySelector('[data-pet]') : addPet();
    const [name, breed, age] = pet.querySelectorAll('input');
    name.value = p.name || ''; breed.value = p.breed || ''; age.value = p.age || '';
    if (p.size) pet.querySelector('select').value = p.size;
  });
  renumberPets();
}

document.getElementById('add-pet').addEventListener('click', () => addPet().querySelector('input').focus());
petsBox.addEventListener('click', e => {
  if (e.target.classList.contains('remove-pet')) { e.target.closest('[data-pet]').remove(); renumberPets(); }
});

// ---------- Returning customer look-up ----------

// A match only counts for the exact number + last name that was looked up.
// If either one changes, ask for name / email / address again (or a booking could arrive blank).
let matched = '';
const whoTyped = () => getPhone() + '|' + lastInput.value.trim().toLowerCase();
function checkStillMatched() {
  if (!returning || whoTyped() === matched) return;
  setReturning(false);
  showMsg('You changed your number or name. Tap "Look me up" again, or fill in your details below.');
}
phoneInput.addEventListener('input', checkStillMatched);
lastInput.addEventListener('input', checkStillMatched);
countryBox.addEventListener('change', checkStillMatched);

// "parts" are plain text or ready-made elements, so saved names can never run as code
function showMsg(parts, kind) {
  lookupMsg.replaceChildren(...[].concat(parts));
  lookupMsg.className = 'lookup-msg ' + (kind || '');
  lookupMsg.hidden = false;
}

// Returning customers don't need to retype name / email / address
function setReturning(on) {
  returning = on;
  document.getElementById('on-file').hidden = !on;
  document.getElementById('contact-fields').hidden = on;
  ['customer_name', 'email', 'address'].forEach(n => {
    form.elements[n].required = !on;
    form.elements[n].placeholder = on ? 'Leave blank to keep what we have' : '';
  });
}

document.getElementById('edit-contact').addEventListener('click', () => {
  document.getElementById('contact-fields').hidden = false;
  document.getElementById('on-file').hidden = true;
});

async function lookUp() {
  const phone = getPhone();
  if (!phone) { showMsg(countryBox.value === '1' ? 'Please type your full 10-digit phone number.' : 'Please type your full phone number.', 'bad'); return; }
  const last = lastInput.value.trim();
  if (!last) { showMsg('Please type your last name too.', 'bad'); return; }
  if (!isConnected()) { showMsg('Look-up isn\'t turned on yet. Please fill in the form below.', 'bad'); return; }

  showMsg('Looking you up...');
  const asked = whoTyped();
  try {
    // fetch = ask our Google Sheet (through Apps Script) if this phone is a customer
    const res = await fetch(SCRIPT_URL + '?phone=' + encodeURIComponent(phone) + '&last=' + encodeURIComponent(last));
    const data = await res.json();
    if (whoTyped() !== asked) { lookupMsg.hidden = true; return; }   // they typed something else while we were looking
    if (data.found) {
      matched = asked;
      setReturning(true);
      if (data.pets && data.pets.length) fillPets(data.pets);
      const name = document.createElement('strong'), notMe = document.createElement('button');
      name.textContent = data.firstName;
      Object.assign(notMe, { type: 'button', className: 'link-btn', id: 'not-me', textContent: 'Not you?' });
      showMsg(['Welcome back, ', name, '! We filled in your pets. Just pick your dates and services. ', notMe], 'good');
    } else {
      setReturning(false);
      showMsg('We didn\'t find a match. No problem, just fill in the form below!');
    }
  } catch (err) {
    setReturning(false);
    showMsg('We couldn\'t look you up right now. Please fill in the form below.', 'bad');
  }
}

document.getElementById('lookup-btn').addEventListener('click', lookUp);
lastInput.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); lookUp(); } });
phoneInput.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); lookUp(); } });

lookupMsg.addEventListener('click', e => {
  if (e.target.id !== 'not-me') return;
  try { localStorage.removeItem(SAVE_KEY); localStorage.removeItem(LAST_KEY); } catch (err) {}
  phoneInput.value = ''; lastInput.value = '';
  setReturning(false);
  fillPets([{}]);
  lookupMsg.hidden = true;
  phoneInput.focus();
});

// ---------- "Other" service: show a type-in box ----------

const otherCheck = document.getElementById('other-check');
const otherText  = document.getElementById('other-text');
otherCheck.addEventListener('change', () => {
  document.getElementById('other-box').hidden = !otherCheck.checked;
  otherText.required = otherCheck.checked;   // must type something if "Other" is ticked
  if (otherCheck.checked) otherText.focus();
});

// ---------- Say what's missing ----------

const FIELD_NAMES = { phone: 'Phone number', customer_name: 'Your name', email: 'Email', address: 'Address',
  other_service: 'What else we can help with', start_date: 'Start date', end_date: 'End date',
  name: 'name', breed: 'type / breed', size: 'size' };

// "pet_2_breed" becomes "Pet 2 type / breed"
function fieldName(field) {
  const pet = field.name.match(/^pet_(\d+)_(\w+)$/);
  return pet ? 'Pet ' + pet[1] + ' ' + FIELD_NAMES[pet[2]] : FIELD_NAMES[field.name] || field.name;
}

// Take the red outline off as soon as someone fixes a box
form.addEventListener('input', e => e.target.classList.remove('missing'));

// On a one-day visit, "Leave" has to be after "Arrive"
function timeProblem() {
  const a = form.elements.arrive_time.value, l = form.elements.leave_time.value;
  const start = form.elements.start_date.dataset.iso, end = form.elements.end_date.dataset.iso;
  return a && l && start && start === end && l <= a ? 'Leave time (it is before your arrive time)' : '';
}

// B5: take the "pick a service" note away as soon as one is ticked
form.addEventListener('change', e => { if (e.target.name === 'services' && e.target.checked) document.getElementById('service-error').hidden = true; });

// ---------- Send the booking ----------

form.addEventListener('submit', async e => {
  e.preventDefault();   // stop the page from reloading; we send it ourselves
  const errorBox = document.getElementById('form-error');
  const services = [...form.querySelectorAll('input[name="services"]:checked')].map(c => c.value === 'Other' ? 'Other: ' + otherText.value.trim() : c.value);

  // Trim extra spaces first, so a box with only spaces still counts as empty
  form.querySelectorAll('input[type="text"], input:not([type])').forEach(f => f.value = f.value.trim());

  document.getElementById('service-error').hidden = services.length > 0;

  // Every box that is empty or wrong gets a red outline and a spot on the list
  form.querySelectorAll('.missing').forEach(f => f.classList.remove('missing'));
  const bad = [...form.querySelectorAll('input:invalid, select:invalid')];
  if (phoneInput.value && !getPhone()) bad.unshift(phoneInput);   // too few numbers
  bad.forEach(f => f.classList.add('missing'));
  const list = bad.map(fieldName);
  if (!services.length) list.push('At least one service');
  if (timeProblem()) list.push(timeProblem());

  if (list.length) {
    errorBox.textContent = 'Your request was NOT sent. Please fill in or fix: ' + list.join(', ') + '.';
    // open the step that has the first problem, so it is never stuck on a hidden page
    const first = bad[0] || (!services.length ? document.getElementById('service-error') : form.elements.leave_time);
    form.dispatchEvent(new CustomEvent('goto', { detail: first }));
    errorBox.hidden = false;
    form.reportValidity();   // jumps to the first problem box
    return;
  }
  errorBox.hidden = true;
  if (!isConnected()) {
    errorBox.textContent = 'Sorry, online booking isn\'t turned on yet. Please reach out to our family directly.';
    errorBox.hidden = false; return;
  }

  const booking = {
    phone:    getPhone(),
    name:     form.elements.customer_name.value.trim(),
    email:    form.elements.email.value.trim(),
    address:  form.elements.address.value.trim(),
    pets:     readPets(),
    services: services,
    start:    form.elements.start_date.dataset.iso || '',
    end:      form.elements.end_date.dataset.iso || '',
    arrive:   toMinutes(form.elements.arrive_time.value),
    leave:    toMinutes(form.elements.leave_time.value),
    meet:     meetText(),
    notes:    form.elements.notes.value.trim(),
    turnstile: (form.elements['cf-turnstile-response'] || {}).value || ''   // spam-check ticket
  };

  const btn = document.getElementById('submit-btn');
  btn.disabled = true; btn.textContent = 'Sending...'; errorBox.hidden = true;

  try {
    // "text/plain" keeps Google happy (no extra security check from the browser)
    const res = await fetch(SCRIPT_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain' },
                                          body: JSON.stringify(booking) });
    const data = await res.json();
    if (!data.ok) throw new Error(data.error);

    if (document.getElementById('remember-me').checked) {
      try { localStorage.setItem(SAVE_KEY, booking.phone);
        localStorage.setItem(LAST_KEY, lastInput.value.trim() || booking.name.split(/\s+/).pop()); } catch (err) {}
    } else {   // box unticked: forget anything saved earlier
      try { localStorage.removeItem(SAVE_KEY); localStorage.removeItem(LAST_KEY); } catch (err) {}
    }
    document.getElementById('thank-name').textContent = data.firstName ? ', ' + data.firstName : '';
    form.hidden = true;
    document.getElementById('thank-you').hidden = false;
    document.getElementById('thank-you').scrollIntoView({ behavior: 'smooth', block: 'center' });
  } catch (err) {
    if (err.message === 'missing details') {   // we don't have them on file after all: ask again
      setReturning(false);
      form.dispatchEvent(new CustomEvent('goto', { detail: form.elements.customer_name }));
    }
    errorBox.textContent = err.message === 'missing details' ? 'Your request was NOT sent. Please fill in your name, email and address, then send again.'
      : err.message === 'robot check'
      ? 'The "are you human" check did not pass. Wait for its check mark, then send again.'
      : 'Something went wrong sending your request. Please try again in a minute.';
    if (window.turnstile) window.turnstile.reset();   // each ticket works only once
    errorBox.hidden = false;
    btn.disabled = false; btn.textContent = 'Send Request';
  }
});

// ---------- On page load: returning visitor on the same device ----------
try {
  const saved = localStorage.getItem(SAVE_KEY);
  lastInput.value = localStorage.getItem(LAST_KEY) || '';
  if (saved) { setPhone(saved); if (isConnected() && lastInput.value) lookUp(); }
} catch (err) {}

// ---------- Photos: show right away, fade in, then check Google for changes ----------
// Google's photo list takes seconds to answer, so a first visit starts from this copy.
// New photos dropped in Drive still replace these as soon as the list arrives.
const FIRST_PHOTOS = {
  sections: { slots: { 1: '1mXSlFg_r8gT_5B1PdJgHuhOPcJgrA9f_', 2: '1rn3EwC5VkKuu94KOEymM8nGxLccFxbDD', 3: '15ukQp6Nxb4jmuLMiWyO_OmSrWM07Jtpc', 4: '1WcMxHMo-k7JBV2nuez__H9DCI05hsoTs' } },
  family: { people: [
    { dog: true, id: '18kKpZxL8_RXHocx7HLFx_6kbOZk7DYyl', name: 'Benji' }, { dog: true, id: '1Eec9Ts6sgY-ZdLRQVpiEcFHC3pESIvXn', name: 'Ollie' },
    { id: '1yW-unjpT_bMEUNCsKdXQhqDxjyY_FYgP', name: 'Mimi' }, { id: '11ZnrVDr4UxbUgYkjTSBOw7PdYjwjVcti', name: 'Grace' },
    { id: '1X_U22tc7px3z7J3-0PIFngVCeqX7n2FJ', name: 'Griffin' }, { id: '1xXvVAuB3nEfgHsS5jPfWNTurA7qy2QU8', name: 'Parker' } ] }
};

// Calls show() with the saved (or first-visit) list, then again only if Google's list is different.
async function photoList(kind, show) {
  let old = FIRST_PHOTOS[kind];
  try { old = JSON.parse(localStorage.getItem('tfh-' + kind)) || old; } catch (err) {}
  show(old);
  try {
    const fresh = await (await fetch(SCRIPT_URL + '?' + kind + '=1')).json();
    if (!fresh[kind === 'family' ? 'people' : 'slots']) return;
    try { localStorage.setItem('tfh-' + kind, JSON.stringify(fresh)); } catch (err) {}
    const same = d => JSON.stringify(d.slots || d.people.map(p => [p.id, p.name, p.about || '']));
    if (same(fresh) !== same(old)) show(fresh);
  } catch (err) { /* Google is down: keep what is showing */ }
}

// Set a Drive photo on an <img>: invisible until it has arrived, one retry, then gone() if it still fails.
function loadPhoto(img, id, width, gone) {
  const url = 'https://drive.google.com/thumbnail?id=' + id + '&sz=w' + width;
  let tries = 0;
  img.classList.add('fade'); img.classList.remove('in');
  img.onload = () => img.classList.add('in');
  img.onerror = () => { if (tries++) { if (gone) gone(); } else setTimeout(() => { img.src = url + '&retry=1'; }, 1500); };
  img.src = url;
}

// ---------- Gallery: photos the family drops in the Google Drive folder ----------
(async () => {
  const gallery = document.getElementById('gallery');
  if (!gallery || !isConnected()) return;
  try {
    // Google can be slow to wake up, so try up to 3 times
    let data = null;
    try { const old = JSON.parse(localStorage.getItem('tfh-reviews') || 'null'); if (old && old.photos && old.photos.length) { showPhotos(old); } } catch (err) {}   // last visit's photos show instantly
    for (let i = 0; i < 3 && !data; i++) {
      try { data = await (await fetch(SCRIPT_URL + '?photos=1')).json(); }
      catch (err) { await new Promise(r => setTimeout(r, 2000)); }
    }
    if (!data) return;
    if (!data.photos || !data.photos.length) { gallery.hidden = true; try { localStorage.removeItem('tfh-reviews'); } catch (err) {} return; }
    try { localStorage.setItem('tfh-reviews', JSON.stringify(data)); } catch (err) {}
    if (!gallery.hidden) return;   // already showing last visit's photos: the new mix shows next time (no jump)
    showPhotos(data);
  } catch (err) { /* no photos yet: the section just stays hidden */ }
  function showPhotos(data) {
    const grid = gallery.querySelector('.gallery-grid');
    grid.replaceChildren();
    for (const p of data.photos) {
      if (!/^[\w-]+$/.test(p.id)) continue;   // only plain Drive IDs
      const fig = document.createElement('figure'); fig.className = 'photo';
      const img = document.createElement('img');
      img.alt = p.caption ? p.caption + ' at Tails From Home' : 'A pet we cared for';
      img.loading = 'lazy';
      loadPhoto(img, p.id, 400, () => { fig.remove(); if (!grid.querySelector('figure')) gallery.hidden = true; });   // a photo that can't load just disappears
      fig.append(img);
      if (p.caption || p.review) {   // pet name, then the owner's review under the photo
        const cap = document.createElement('figcaption');
        if (p.review) { const q = document.createElement('blockquote'); q.textContent = '\u201C' + p.review + '\u201D'; cap.append(q); }
        if (p.caption) { const pet = document.createElement('span'); pet.textContent = p.caption; cap.append(pet); }
        fig.append(cap);
      }
      grid.append(fig);
    }
    if (grid.children.length) { gallery.hidden = false; makeCarousel(grid); }
  }
})();

// Rotating gallery: slides on its own every 4 seconds. Swipe or use the arrows any time.
function makeCarousel(grid) {
  grid.classList.add('carousel');
  const wrap = grid.parentElement;
  const step = () => (grid.firstElementChild ? grid.firstElementChild.getBoundingClientRect().width + 18 : 250);
  const go = dir => {
    const atEnd = grid.scrollLeft + grid.clientWidth >= grid.scrollWidth - 4;
    if (dir > 0 && atEnd) grid.scrollTo({ left: 0, behavior: 'smooth' });
    else if (dir < 0 && grid.scrollLeft < 4) grid.scrollTo({ left: grid.scrollWidth, behavior: 'smooth' });
    else grid.scrollBy({ left: dir * step(), behavior: 'smooth' });
  };
  const bar = document.createElement('div'); bar.className = 'carousel-btns';
  for (const [label, text, dir] of [['Previous photo', '‹', -1], ['Next photo', '›', 1]]) {
    const b = document.createElement('button'); b.type = 'button'; b.textContent = text; b.setAttribute('aria-label', label);
    b.addEventListener('click', () => go(dir)); bar.append(b);
  }
  wrap.append(bar);
  let paused = false;
  ['mouseenter', 'touchstart', 'focusin'].forEach(ev => grid.addEventListener(ev, () => { paused = true; }, { passive: true }));
  ['mouseleave', 'touchend', 'focusout'].forEach(ev => grid.addEventListener(ev, () => { setTimeout(() => { paused = false; }, 4000); }, { passive: true }));
  if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    setInterval(() => { if (!paused && !document.hidden) go(1); }, 4000);
  }
}

// "14:30" from a time box -> 870 (minutes after midnight). Blank stays blank.
function toMinutes(t) {
  const m = /^(\d{1,2}):(\d{2})/.exec(t || '');
  return m ? Number(m[1]) * 60 + Math.round(Number(m[2]) / 5) * 5 : '';
}


// ---------- Times: every 30 minutes ----------
document.querySelectorAll('select.time10').forEach(sel => {
  sel.append(new Option('Any time', ''));
  for (let m = 5 * 60; m < 24 * 60; m += 30) {
    const h = Math.floor(m / 60), mm = m % 60, h12 = h % 12 || 12;
    sel.append(new Option(h12 + ':' + String(mm).padStart(2, '0') + ' ' + (h < 12 ? 'AM' : 'PM'), String(h).padStart(2, '0') + ':' + String(mm).padStart(2, '0')));
  }
});

// ---------- Dates: a drop-down calendar (first tap = first day, second tap = last day) ----------
(function () {
  const box = document.getElementById('datepick'), a = document.getElementById('start-date'), b = document.getElementById('end-date');
  if (!box || !a || !b) return;
  const iso = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  const parse = t => { const [y, m, d] = t.split('-').map(Number); return new Date(y, m - 1, d); };
  const nice = t => parse(t).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
  let start = '', end = '', month = new Date(); month.setDate(1);
  const today = iso(new Date());
  function put() {
    a.value = start ? nice(start) : ''; a.dataset.iso = start;
    b.value = end ? nice(end) : ''; b.dataset.iso = end;
    a.classList.remove('missing'); b.classList.remove('missing');
  }
  function draw() {
    box.replaceChildren();
    const head = document.createElement('div'); head.className = 'dp-head';
    const prev = document.createElement('button'), next = document.createElement('button'), title = document.createElement('strong');
    prev.type = next.type = 'button'; prev.textContent = '‹'; next.textContent = '›';
    prev.setAttribute('aria-label', 'Earlier month'); next.setAttribute('aria-label', 'Later month');
    prev.disabled = month <= new Date(new Date().getFullYear(), new Date().getMonth(), 1);
    prev.onclick = () => { month = new Date(month.getFullYear(), month.getMonth() - 1, 1); draw(); };
    next.onclick = () => { month = new Date(month.getFullYear(), month.getMonth() + 1, 1); draw(); };
    title.textContent = month.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
    head.append(prev, title, next);
    const tip = document.createElement('p'); tip.className = 'dp-tip';
    tip.textContent = !start ? 'Tap your FIRST day' : !end ? 'Now tap your LAST day (same day again if it is just one day)' : '✓ ' + nice(start) + (start === end ? '' : '  →  ' + nice(end));
    const grid = document.createElement('div'); grid.className = 'dp-grid';
    ['S', 'M', 'T', 'W', 'T', 'F', 'S'].forEach(x => { const d = document.createElement('div'); d.className = 'dp-dow'; d.textContent = x; grid.append(d); });
    for (let i = 0; i < month.getDay(); i++) grid.append(document.createElement('div'));
    const n = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
    for (let k = 1; k <= n; k++) {
      const date = iso(new Date(month.getFullYear(), month.getMonth(), k));
      const wrap = document.createElement('div'), btn = document.createElement('button');
      btn.type = 'button'; btn.textContent = k; btn.disabled = date < today;
      wrap.className = 'dp-cell';
      const last = end || start, edge = date === start || date === end;
      if (start && last && start !== last && date >= start && date <= last) wrap.classList.add(date === start ? 'rs' : date === last ? 're' : 'rm');
      if (edge) btn.classList.add('end');
      btn.onclick = () => {
        if (!start || end || date < start) { start = date; end = ''; } else { end = date; }
        put(); draw();
      };
      wrap.append(btn); grid.append(wrap);
    }
    box.append(head, tip, grid, slider);
    syncSlider();
  }
  // ----- Day-by-day arrows: move the first day or the last day one day at a time -----
  const addDays = (t, n) => { const d = parse(t); d.setDate(d.getDate() + n); return iso(d); };
  const mk = (tag, cls, txt) => { const e = document.createElement(tag); if (cls) e.className = cls; if (txt) e.textContent = txt; return e; };
  const slider = mk('div', 'dp-slider');
  const rows = {};
  ['start', 'end'].forEach(w => {
    const row = mk('div', 'dp-row'), lab = mk('span', 'dp-rowlab'), back = mk('button', '', '‹'), fwd = mk('button', '', '›');
    back.type = fwd.type = 'button'; back.setAttribute('aria-label', 'One day earlier'); fwd.setAttribute('aria-label', 'One day later');
    lab.append(mk('small', '', w === 'start' ? 'First day' : 'Last day'), mk('b'));
    const go = n => {
      if (w === 'start') { if (!start) return; start = addDays(start, n); if (start < today) start = today; if (end && end < start) end = start; }
      else { if (!end) end = start; end = addDays(end, n); if (end < start) end = start; }
      month = parse(w === 'start' ? start : end); month.setDate(1); put(); draw();
    };
    back.onclick = () => go(-1); fwd.onclick = () => go(1);
    row.append(back, lab, fwd); slider.append(row); rows[w] = lab.lastChild;
  });
  function syncSlider() {
    slider.hidden = !start;
    if (!start) return;
    rows.start.textContent = nice(start); rows.end.textContent = end ? nice(end) : '(tap a last day)';
  }

  box.hidden = false; draw();   // the calendar + slider are always showing
})();

// Pets: breed suggestions pop up as you type (our own list, because phones ignore the built-in one).
// Picking a size puts that size's breeds first. People can still type anything.
(function () {
  const lists = {};
  document.querySelectorAll('datalist').forEach(d => { lists[d.id.replace('breed-', '')] = [...d.options].map(o => o.value); });
  const all = [...new Set(Object.keys(lists).filter(k => k !== 'all').flatMap(k => lists[k]).concat(lists.all || []))];
  const box = document.createElement('div');
  box.className = 'breed-suggest'; box.hidden = true; document.body.appendChild(box);
  let current = null;
  const hide = () => { box.hidden = true; current = null; };
  function show(input) {
    const q = input.value.trim().toLowerCase();
    if (!q) return hide();
    const pet = input.closest('[data-pet]'), sel = pet && pet.querySelector('select[name$="_size"]');
    const first = (sel && lists[sel.value]) || [];
    const pool = [...new Set(first.concat(all))];
    const starts = pool.filter(v => v.toLowerCase().startsWith(q));
    const words = pool.filter(v => !starts.includes(v) && v.toLowerCase().split(/\s+/).some(w => w.startsWith(q)));
    const hits = starts.concat(words).filter(v => v.toLowerCase() !== q).slice(0, 6);
    if (!hits.length) return hide();
    box.replaceChildren(...hits.map(v => { const b = document.createElement('button'); b.type = 'button'; b.textContent = v; return b; }));
    const r = input.getBoundingClientRect();
    box.style.left = (r.left + window.scrollX) + 'px'; box.style.width = r.width + 'px';
    box.hidden = false; current = input;
    // Phone keyboards cover the space under the box, so if there is no room below, open the list ABOVE the box
    const view = window.visualViewport ? window.visualViewport.height : window.innerHeight;
    const need = box.offsetHeight + 8;
    if (view - r.bottom < need && r.top > need) box.style.top = (r.top + window.scrollY - box.offsetHeight - 2) + 'px';
    else box.style.top = (r.bottom + window.scrollY + 2) + 'px';
  }
  document.addEventListener('input', e => { if (e.target.matches && e.target.matches('input[name$="_breed"]')) show(e.target); });
  document.addEventListener('focusin', e => { if (!(e.target.matches && e.target.matches('input[name$="_breed"]'))) hide(); });
  box.addEventListener('pointerdown', e => e.preventDefault());   // keep the keyboard open while tapping
  box.addEventListener('click', e => { const b = e.target.closest('button'); if (b && current) { current.value = b.textContent; current.dispatchEvent(new Event('change', { bubbles: true })); hide(); } });
  document.addEventListener('focusout', e => { if (e.target.matches && e.target.matches('input[name$="_breed"]')) setTimeout(hide, 150); });
  window.addEventListener('scroll', () => { if (current) show(current); }, { passive: true });
})();

// ---------- Phones: the big "Request a Booking" button hides once the form is on screen ----------
(function () {
  const bar = document.getElementById('sticky-book'), book = document.getElementById('book'), hero = document.getElementById('top');
  if (!bar || !book || !('IntersectionObserver' in window)) return;
  const seen = new Set();
  const update = () => bar.classList.toggle('off', seen.has('book') || seen.has('top'));   // also hidden while the top buttons are showing
  const watch = (el, name) => new IntersectionObserver(es => { es.forEach(e => { e.isIntersecting ? seen.add(name) : seen.delete(name); }); update(); }, { threshold: 0.15 }).observe(el);
  watch(book, 'book'); if (hero) watch(hero, 'top');
})();

// ---------- Meet & greet: no day/time picker. If "Yes", we text them to set a time. ----------
const meetBox = document.getElementById('meet-when');
const wantsMeet = () => form.elements.meet_and_greet.value.indexOf('Yes') === 0;
(function () {
  const show = () => { meetBox.hidden = !wantsMeet(); };
  form.querySelectorAll('input[name="meet_and_greet"]').forEach(r => r.addEventListener('change', show));
  show();
})();
// Saved in the Sheet's "Meet & greet" column, e.g. "Yes, free meet and greet first"
function meetText() { return form.elements.meet_and_greet.value; }

// ---------- Gentle scroll: menu links glide down (about 1 second) instead of jumping ----------
(function () {
  const reduce = false;   // Parker wants the slow glide always (his device may say "reduce motion", which made it jump)
  let raf = 0;
  const stop = () => { if (raf) { cancelAnimationFrame(raf); raf = 0; } };
  ['wheel', 'touchstart', 'keydown'].forEach(ev => window.addEventListener(ev, stop, { passive: true }));
  document.addEventListener('click', e => {
    const a = e.target.closest && e.target.closest('a[href^="#"]');
    if (!a || e.defaultPrevented || e.metaKey || e.ctrlKey) return;
    const id = a.getAttribute('href').slice(1);
    const el = id ? document.getElementById(id) : document.body;
    if (!el) return;
    e.preventDefault();
    const header = document.querySelector('.site-header');
    const stuck = header && getComputedStyle(header).position === 'sticky' ? header.offsetHeight : 0;   // the top bar only covers the page on computers
    const from = window.scrollY, to = Math.max(0, el.getBoundingClientRect().top + from - stuck - 8), dist = to - from;
    try { history.pushState(null, '', id ? '#' + id : location.pathname); } catch (err) {}
    stop();
    if (reduce || Math.abs(dist) < 4) { window.scrollTo(0, to); return; }
    const ms = Math.min(1900, Math.max(850, Math.abs(dist) * 0.65)), t0 = performance.now();
    const ease = x => x < .5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;   // slow start, smooth middle, soft landing
    const step = now => {
      const k = Math.min(1, (now - t0) / ms);
      window.scrollTo(0, from + dist * ease(k));
      raf = k < 1 ? requestAnimationFrame(step) : 0;
    };
    raf = requestAnimationFrame(step);
  });
})();

// ---------- Menu tabs: the section you are on (or just tapped) lights up ----------
(function () {
  const links = [...document.querySelectorAll('.site-header nav a[href^="#"]:not(.nav-btn)')];
  const secs = links.map(a => document.getElementById(a.getAttribute('href').slice(1)));
  const mark = i => links.forEach((a, n) => a.classList.toggle('active', n === i));
  let lock = 0;
  links.forEach((a, i) => a.addEventListener('click', () => { mark(i); lock = Date.now() + 2500; }));
  const spy = () => {
    if (Date.now() < lock) return;
    let cur = -1;
    secs.forEach((el, i) => { if (el && el.getBoundingClientRect().top <= window.innerHeight * 0.35) cur = i; });
    mark(cur);
  };
  window.addEventListener('scroll', spy, { passive: true });
  spy();
})();

// ---------- Phone menu: Menu button opens a dropdown ----------
(function () {
  const btn = document.getElementById('menu-btn'), nav = document.getElementById('main-nav');
  if (!btn || !nav) return;
  const set = open => { nav.classList.toggle('open', open); btn.setAttribute('aria-expanded', open ? 'true' : 'false'); document.getElementById('menu-word').textContent = open ? 'Close' : 'Menu'; };
  btn.addEventListener('click', () => set(!nav.classList.contains('open')));
  nav.addEventListener('click', e => { if (e.target.closest('a')) set(false); });
  document.addEventListener('click', e => { if (!e.target.closest('.site-header')) set(false); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') set(false); });
})();

// v2: "Stay at Our Home" shows our two-dogs note and picks "meet first"
(() => {
  const box = document.querySelector('input[name="services"][value="Stay at Our Home"]');
  const note = document.getElementById('our-home');
  if (!box || !note) return;
  box.addEventListener('change', () => {
    note.hidden = !box.checked;
    const yes = document.querySelector('input[name="meet_and_greet"]');
    const no = document.querySelector('input[name="meet_and_greet"][value^="No"]');
    if (no) no.disabled = box.checked;   // we always meet first for stays at our home
    if (box.checked && yes) { yes.checked = true; yes.dispatchEvent(new Event('change', { bubbles: true })); }
  });
  box.form.addEventListener('reset', () => { note.hidden = true; const no = document.querySelector('input[name="meet_and_greet"][value^="No"]'); if (no) no.disabled = false; });
})();

// v2: family slideshow (photos + "about" come from the Drive folder "Tails From Home - Family")
(() => {
  const box = document.getElementById('people');
  if (!box || !isConnected()) return;
  // used until the photo's Description is filled in on Google Drive
  const ABOUT = { Parker: 'Management Information Systems (MIS) senior at Georgia College, graduating May 2027 and about to start a career in tech. Lead developer of this website and our scheduling app.' };
  let timer;
  photoList('family', data => {
    let people = (data.people || []).filter(p => /^[\w-]+$/.test(p.id));
    for (const d of people.filter(p => p.dog)) {   // Ollie + Benji get their own cards under the family
      const li = document.querySelector('[data-dog="' + d.name + '"]');
      if (!li) continue;
      let pic = li.querySelector('img');
      if (!pic) { pic = document.createElement('img'); pic.alt = d.name; li.prepend(pic); }
      loadPhoto(pic, d.id, 600, () => pic.remove());
    }
    people = people.filter(p => !p.dog);
    clearInterval(timer);
    box.replaceChildren();
    box.hidden = !people.length;
    if (!people.length) return;   // no photos yet
    const img = document.createElement('img'), name = document.createElement('h3'), about = document.createElement('p'), dots = document.createElement('div');
    dots.className = 'dots';
    let i = 0;
    const show = n => {
      i = n; const p = people[i];
      loadPhoto(img, p.id, 1200);
      img.alt = p.name; name.textContent = p.name; about.textContent = p.about || ABOUT[p.name] || '';
      [...dots.children].forEach((d, k) => d.setAttribute('aria-current', k === i));
    };
    const start = () => { clearInterval(timer); if (!matchMedia('(prefers-reduced-motion: reduce)').matches) timer = setInterval(() => show((i + 1) % people.length), 4500); };
    people.forEach((p, k) => { const d = document.createElement('button'); d.type = 'button'; d.setAttribute('aria-label', p.name); d.onclick = () => { show(k); start(); }; dots.append(d); });
    box.append(img, name, about, dots);
    document.querySelectorAll('#family .names span').forEach(tag => {   // little face next to each name; tap to jump to them
      const k = people.findIndex(p => p.name === tag.textContent);
      if (k < 0) return;
      const face = document.createElement('img'); face.alt = '';
      loadPhoto(face, people[k].id, 200);
      const go = document.createElement('button'); go.type = 'button'; go.textContent = tag.textContent;
      go.prepend(face); go.onclick = () => { show(k); start(); };
      tag.replaceChildren(go);
    });
    show(0); start();
  });
})();

// v2.8: drag-and-drop section photos (Drive folder "Tails From Home - Section Photos"). Empty folder = the box stays hidden.
(() => {
  if (!isConnected()) return;
  const boxes = [...document.querySelectorAll('[data-slot]')];
  const labels = new Map(boxes.map(box => [box, box.textContent.trim().replace(/coming soon$/, '').trim()]));
  const spots = new Map(boxes.map(box => [box, [...box.childNodes]]));   // the empty box, to put back
  const empty = box => { box.replaceChildren(...spots.get(box)); box.classList.add('slot'); delete box.dataset.id; };
  const put = (box, id, alt) => {
    if (box.dataset.id === id) return;
    const img = new Image();
    img.alt = alt;
    box.dataset.id = id;
    box.replaceChildren(img); box.classList.remove('slot');   // the space is held while the photo loads
    loadPhoto(img, id, 1200, () => empty(box));
  };
  photoList('sections', async data => {
    const slots = data.slots || {};
    for (const box of boxes) {
      const id = slots[box.dataset.slot];
      if (id && /^[\w-]+$/.test(id)) put(box, id, labels.get(box));
      else if (box.dataset.slot === '1') {   // only the top spot borrows a pet photo, so pictures don't repeat
        try {
          const pet = ((await (await fetch(SCRIPT_URL + '?photos=1')).json()).photos || [])[0];
          if (pet && /^[\w-]+$/.test(pet.id)) put(box, pet.id, 'A pet we cared for'); else empty(box);
        } catch (err) { empty(box); }
      } else empty(box);
    }
  });
})();

// ---------- v3: booking form in 4 short steps (without JavaScript it all shows on one page) ----------
(function () {
  const steps = [...form.querySelectorAll('[data-step]')];
  const nav = document.getElementById('step-nav'), count = document.getElementById('step-count');
  if (!steps.length || !nav) return;
  const back = document.getElementById('step-back'), next = document.getElementById('step-next');
  const errorBox = document.getElementById('form-error');
  const last = steps.length - 1;
  let now = 0;

  function show(n, scroll) {
    now = Math.max(0, Math.min(last, n));
    steps.forEach((s, i) => s.classList.toggle('off', i !== now));
    count.textContent = 'Step ' + (now + 1) + ' of ' + steps.length;
    back.hidden = now === 0;
    next.hidden = now === last;
    document.getElementById('submit-btn').hidden = now !== last;
    errorBox.hidden = true;
    form.querySelector('.human-check').classList.toggle('off', now !== last);
    if (scroll) form.scrollIntoView({ block: 'start' });
  }

  // Check only the boxes on this step before moving on
  function stepOk() {
    const step = steps[now];
    step.querySelectorAll('input[type="text"]').forEach(f => f.value = f.value.trim());   // only spaces = empty
    step.querySelectorAll('.missing').forEach(f => f.classList.remove('missing'));
    const bad = [...step.querySelectorAll('input:invalid, select:invalid')];
    if (step.contains(phoneInput) && phoneInput.value && !getPhone()) bad.unshift(phoneInput);
    bad.forEach(f => f.classList.add('missing'));
    const list = bad.map(fieldName);
    const serviceError = document.getElementById('service-error');
    const noService = step.contains(serviceError) && !form.querySelector('input[name="services"]:checked');
    if (step.contains(serviceError)) serviceError.hidden = !noService;
    if (noService) list.push('At least one service');
    if (step.contains(form.elements.leave_time) && timeProblem()) list.push(timeProblem());
    if (!list.length) return true;
    errorBox.textContent = 'Please fill in or fix: ' + list.join(', ') + '.';
    errorBox.hidden = false;
    const first = bad.find(f => !f.classList.contains('sr-only'));
    if (first) first.focus(); else errorBox.scrollIntoView({ block: 'center' });
    return false;
  }

  form.addEventListener('goto', e => { const n = steps.findIndex(s => s.contains(e.detail)); if (n >= 0) show(n, true); });
  next.addEventListener('click', () => { if (stepOk()) show(now + 1, true); });
  back.addEventListener('click', () => show(now - 1, true));

  // The keyboard "Enter / Go" key moves to the next step instead of sending a half-empty form
  form.addEventListener('keydown', e => {
    if (e.key !== 'Enter' || e.defaultPrevented || e.target.tagName !== 'INPUT' || now === last) return;
    e.preventDefault();
    if (stepOk()) show(now + 1, true);
  });

  form.addEventListener('reset', () => show(0));
  nav.hidden = false; count.hidden = false;
  show(0);
})();
