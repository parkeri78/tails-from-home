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
  const cb = copy.querySelector('input[name$="_breed"]'); if (cb) { cb.setAttribute('list', 'breed-all'); cb.placeholder = 'Pick a size first, then the breed'; }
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
  if (!isConnected()) { showMsg('Look-up isn\'t turned on yet. Please fill in the form below.', 'bad'); return; }

  showMsg('Looking you up...');
  try {
    // fetch = ask our Google Sheet (through Apps Script) if this phone is a customer
    const res = await fetch(SCRIPT_URL + '?phone=' + encodeURIComponent(phone));
    const data = await res.json();
    if (data.found) {
      setReturning(true);
      if (data.pets && data.pets.length) fillPets(data.pets);
      const name = document.createElement('strong'), notMe = document.createElement('button');
      name.textContent = data.firstName;
      Object.assign(notMe, { type: 'button', className: 'link-btn', id: 'not-me', textContent: 'Not you?' });
      showMsg(['Welcome back, ', name, '! 🐾 We filled in your pets. Just pick your dates and services. ', notMe], 'good');
    } else {
      setReturning(false);
      showMsg('We didn\'t find that number. No problem, just fill in the form below!');
    }
  } catch (err) {
    setReturning(false);
    showMsg('We couldn\'t look you up right now. Please fill in the form below.', 'bad');
  }
}

document.getElementById('lookup-btn').addEventListener('click', lookUp);
phoneInput.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); lookUp(); } });

lookupMsg.addEventListener('click', e => {
  if (e.target.id !== 'not-me') return;
  try { localStorage.removeItem(SAVE_KEY); } catch (err) {}
  phoneInput.value = '';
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

  if (list.length) {
    errorBox.textContent = 'Your request was NOT sent. Please fill in or fix: ' + list.join(', ') + '.';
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
    meet:     form.elements.meet_and_greet.value,
    notes:    form.elements.notes.value.trim()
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
      try { localStorage.setItem(SAVE_KEY, booking.phone); } catch (err) {}
    }
    document.getElementById('thank-name').textContent = data.firstName ? ', ' + data.firstName : '';
    form.hidden = true;
    document.getElementById('thank-you').hidden = false;
    document.getElementById('thank-you').scrollIntoView({ behavior: 'smooth', block: 'center' });
  } catch (err) {
    errorBox.textContent = 'Something went wrong sending your request. Please try again in a minute.';
    errorBox.hidden = false;
    btn.disabled = false; btn.textContent = 'Submit Request';
  }
});

// ---------- On page load: returning visitor on the same device ----------
try {
  const saved = localStorage.getItem(SAVE_KEY);
  if (saved) { setPhone(saved); if (isConnected()) lookUp(); }
} catch (err) {}

// ---------- Gallery: photos the family drops in the Google Drive folder ----------
(async () => {
  const gallery = document.getElementById('gallery');
  if (!gallery || !isConnected()) return;
  try {
    // Google can be slow to wake up, so try up to 3 times
    let data = null;
    for (let i = 0; i < 3 && !data; i++) {
      try { data = await (await fetch(SCRIPT_URL + '?photos=1')).json(); }
      catch (err) { await new Promise(r => setTimeout(r, 2000)); }
    }
    if (!data) return;
    if (!data.photos || !data.photos.length) return;
    const grid = gallery.querySelector('.gallery-grid');
    grid.replaceChildren();
    for (const p of data.photos) {
      if (!/^[\w-]+$/.test(p.id)) continue;   // only plain Drive IDs
      const fig = document.createElement('figure'); fig.className = 'photo';
      const img = document.createElement('img');
      img.src = 'https://drive.google.com/thumbnail?id=' + p.id + '&sz=w400';
      img.alt = p.caption ? p.caption + ' at Tails From Home' : 'A pet we cared for';
      img.loading = 'lazy';
      fig.append(img);
      if (p.caption) { const cap = document.createElement('figcaption'); cap.textContent = p.caption; fig.append(cap); }
      grid.append(fig);
    }
    if (grid.children.length) { gallery.hidden = false; makeCarousel(grid); }
  } catch (err) { /* no photos yet: the section just stays hidden */ }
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


// ---------- Times: every 10 minutes ----------
document.querySelectorAll('select.time10').forEach(sel => {
  sel.append(new Option('Any time', ''));
  for (let m = 5 * 60; m < 24 * 60; m += 10) {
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
        if (!start || end || date < start) { start = date; end = ''; which = 'start'; } else { end = date; which = 'end'; }
        put(); draw();
        if (start && end) setTimeout(() => { box.hidden = true; }, 350);
      };
      wrap.append(btn); grid.append(wrap);
    }
    box.append(head, tip, grid, slider);
    syncSlider();
  }
  // ----- Slider: two labeled dots (Start, End). Tap a dot to pick it, then drag it or use the arrows. -----
  const SPAN = 180;   // days the slider covers, starting today
  const addDays = (t, n) => { const d = parse(t); d.setDate(d.getDate() + n); return iso(d); };
  const dayIdx = t => Math.round((parse(t) - parse(today)) / 86400000);
  let which = 'start';
  const slider = document.createElement('div'); slider.className = 'dp-slider';
  const mk = (tag, cls, txt) => { const e = document.createElement(tag); if (cls) e.className = cls; if (txt) e.textContent = txt; return e; };
  const sTip = mk('p', 'dp-stip'), track = mk('div', 'dp-track'), fill = mk('div', 'dp-fill');
  const hS = mk('button', 'dp-dot s'), hE = mk('button', 'dp-dot e');
  hS.type = hE.type = 'button';
  hS.append(mk('span', 'dp-dotlabel', 'Start')); hE.append(mk('span', 'dp-dotlabel', 'End'));
  const nudge = mk('div', 'dp-nudge'), back = mk('button', '', '‹ 1 day'), fwd = mk('button', '', '1 day ›');
  back.type = fwd.type = 'button';
  nudge.append(back, fwd);
  track.append(fill, hS, hE); slider.append(sTip, track, nudge);
  const pct = i => (Math.max(0, Math.min(SPAN - 1, i)) / (SPAN - 1) * 100) + '%';
  function syncSlider() {
    slider.hidden = !start;
    if (!start) return;
    const si = dayIdx(start), ei = end ? dayIdx(end) : si;
    hS.style.left = pct(si); hE.style.left = pct(ei); hE.hidden = !end;
    fill.style.left = pct(si); fill.style.width = (Math.max(0, Math.min(SPAN - 1, ei) - Math.max(0, si)) / (SPAN - 1) * 100) + '%';
    hS.classList.toggle('sel', which === 'start'); hE.classList.toggle('sel', which === 'end');
    sTip.textContent = 'Moving the ' + (which === 'start' ? 'START' : 'END') + ' date. Tap a dot to switch, then drag it or use the arrows.';
  }
  function setDay(idx) {
    idx = Math.max(0, Math.min(SPAN - 1, idx));
    const date = addDays(today, idx);
    if (which === 'start') { start = date; if (end && end < start) end = start; }
    else { if (date < start) { start = date; } end = date; }
    month = parse(which === 'start' ? start : end); month.setDate(1);
    put(); draw();
  }
  const idxAt = x => { const r = track.getBoundingClientRect(); if (!r.width) return start ? dayIdx(start) : 0; return Math.round(Math.max(0, Math.min(1, (x - r.left) / r.width)) * (SPAN - 1)); };
  let dragging = false;
  track.addEventListener('pointerdown', e => {
    if (e.target === hS || hS.contains(e.target)) which = 'start';
    else if ((e.target === hE || hE.contains(e.target)) && end) which = 'end';
    else { if (!end && which === 'end') which = 'start'; }
    dragging = true; e.preventDefault(); setDay(idxAt(e.clientX));
  });
  window.addEventListener('pointermove', e => { if (dragging) setDay(idxAt(e.clientX)); });
  window.addEventListener('pointerup', () => { dragging = false; });
  const step = n => { const cur = which === 'end' && end ? end : start; if (cur) setDay(dayIdx(cur) + n); };
  back.onclick = () => step(-1); fwd.onclick = () => step(1);
  // tapping a calendar day also tells the slider which dot to move next

  // ----- Typing the dates is allowed too: "12/14", "dec 14", "12/14/2026" -----
  function typed(text) {
    text = String(text || '').trim(); if (!text) return '';
    const yr = new Date().getFullYear(); let d = null;
    const m = text.match(/^(\d{1,2})[\/.-](\d{1,2})(?:[\/.-](\d{2,4}))?$/);
    if (m) { let y = m[3] ? Number(m[3]) : yr; if (y < 100) y += 2000; d = new Date(y, Number(m[1]) - 1, Number(m[2])); if (d.getMonth() !== Number(m[1]) - 1) d = null; }
    else if (/(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)/i.test(text)) { const t = Date.parse(text.replace(/^[A-Za-z]{3},?\s+(?=[A-Za-z])/, '') + (/\d{4}/.test(text) ? '' : ' ' + yr)); if (!isNaN(t)) d = new Date(t); }
    if (!d || isNaN(d)) return '';
    let r = iso(d);
    if (r < today && !/\d{4}/.test(text) && !(m && m[3])) { d.setFullYear(yr + 1); r = iso(d); }   // "Jan 3" in December means next year
    return r < today || dayIdx(r) > 366 ? '' : r;
  }
  function commit(field) {
    const val = typed(field.value), isStart = field === a;
    if (!val) { put(); return; }   // not understood: put the old value back
    if (isStart) { start = val; if (end && end < start) end = start; which = 'start'; }
    else { if (!start || val < start) start = val; end = val; which = 'end'; }
    month = parse(isStart ? start : end); month.setDate(1);
    put(); if (!box.hidden) draw();
  }
  [a, b].forEach(f => {
    f.readOnly = false; f.setAttribute('inputmode', 'text'); f.placeholder = 'Type or tap (e.g. 12/14)';
    f.addEventListener('change', () => commit(f));
    f.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); commit(f); f.blur(); } });
  });
  function open() { if (start) { month = parse(start); month.setDate(1); } box.hidden = false; draw(); }
  [a, b].forEach(f => {
    f.addEventListener('focus', open); f.addEventListener('click', open);
  });
  document.addEventListener('click', e => { if (!box.hidden && !box.contains(e.target) && e.target !== a && e.target !== b) box.hidden = true; });
})();

// Pets: picking a size narrows the breed suggestions (people can still type anything)
document.addEventListener('change', e => {
  if (!e.target.matches || !e.target.matches('select[name$="_size"]')) return;
  const pet = e.target.closest('[data-pet]'), breed = pet && pet.querySelector('input[name$="_breed"]');
  if (!breed) return;
  breed.setAttribute('list', 'breed-' + e.target.value);
  breed.placeholder = 'Breed (tap to see ideas, or type)';
});
