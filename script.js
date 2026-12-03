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
const digits = str => str.replace(/\D/g, '').slice(-10);   // "(555) 123-4567" -> "5551234567"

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
  const phone = digits(phoneInput.value);
  if (phone.length !== 10) { showMsg('Please type your full 10-digit phone number.', 'bad'); return; }
  if (!isConnected()) { showMsg('Look-up isn\'t turned on yet. Please fill in the form below.', 'bad'); return; }

  showMsg('Looking you up...');
  try {
    // fetch = ask our Google Sheet (through Apps Script) if this phone is a customer
    const res = await fetch(SCRIPT_URL + '?phone=' + phone);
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
  if (phoneInput.value && digits(phoneInput.value).length !== 10) bad.unshift(phoneInput);   // too few numbers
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
    phone:    digits(phoneInput.value),
    name:     form.elements.customer_name.value.trim(),
    email:    form.elements.email.value.trim(),
    address:  form.elements.address.value.trim(),
    pets:     readPets(),
    services: services,
    start:    form.elements.start_date.value,
    end:      form.elements.end_date.value,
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
  if (saved) { phoneInput.value = saved; if (isConnected()) lookUp(); }
} catch (err) {}

// ---------- Gallery: photos the family drops in the Google Drive folder ----------
(async () => {
  const gallery = document.getElementById('gallery');
  if (!gallery || !isConnected()) return;
  try {
    const res = await fetch(SCRIPT_URL + '?photos=1');
    const data = await res.json();
    if (!data.photos || !data.photos.length) return;
    const grid = gallery.querySelector('.gallery-grid');
    grid.replaceChildren();
    for (const p of data.photos) {
      if (!/^[\w-]+$/.test(p.id)) continue;   // only plain Drive IDs
      const fig = document.createElement('figure'); fig.className = 'photo';
      const img = document.createElement('img');
      img.src = 'https://drive.google.com/thumbnail?id=' + p.id + '&sz=w600';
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
