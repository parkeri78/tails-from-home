/**
 * Tails From Home: booking backend (Google Apps Script)
 *
 * This code runs inside Google, attached to our Google Sheet.
 * - Customers tab: one row per customer (their profile)
 * - Bookings tab:  one row per booking request
 * It also emails the family every time a booking comes in.
 *
 * Privacy: the look-up needs the phone number AND the last name, and only sends back
 * the FIRST NAME and PETS. Address, email and full name never leave the Sheet.
 * After 8 wrong tries for one number, that number is locked for an hour.
 */

// Who gets the "new booking" email. Blank = the Google account that owns this Sheet.
// Add more people with commas: 'mom@example.com, grace@example.com'
const NOTIFY_EMAILS = '';

const CUSTOMER_HEADERS = ['Phone', 'Name', 'Email', 'Address', 'Pets', 'First booked', 'Last updated'];
const BOOKING_HEADERS  = ['Received', 'New / Returning', 'Name', 'Phone', 'Email', 'Address', 'Pets',
                          'Services', 'Start', 'End', 'Meet & greet', 'Notes'];

/** Run this ONCE from the editor to create the two tabs. */
function setup() {
  sheet_('Customers', CUSTOMER_HEADERS);
  sheet_('Bookings', BOOKING_HEADERS);
}

/** Look-up: website asks "is this phone a customer?" */
function doGet(e) {
  if (e.parameter.photos) return json_({ photos: photoList_() });   // website gallery (see Photos.gs)
  if (e.parameter.sections) return json_({ slots: sectionList_() });   // v2 drag-and-drop photos
  if (e.parameter.family) return json_({ people: familyList_() });   // v2 family slideshow
  const phone = cleanPhone_(e.parameter.phone);
  const found = validPhone_(phone) ? lookUp_(phone, e.parameter.last) : null;
  if (!found) return json_({ found: false });
  return json_({
    found: true,
    firstName: String(found.values[1]).trim().split(' ')[0],
    pets: parsePets_(found.values[4])
  });
}

/** The customer, only if the last name matches too. Wrong tries are counted so names can't be guessed. */
function lookUp_(phone, last) {
  const plain = t => String(t || '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  const typed = plain(last);
  if (!typed) return null;
  const cache = CacheService.getScriptCache(), key = 'wrong-' + phone, wrong = Number(cache.get(key) || 0);
  if (wrong >= 8) return null;
  const found = findCustomer_(phone);
  if (found && plain(String(found.values[1]).trim().split(/\s+/).pop()) === typed) return found;
  cache.put(key, String(wrong + 1), 3600);
  return null;
}

/** Booking: website sends a filled-in form. */
function doPost(e) {
  const lock = LockService.getScriptLock();   // one booking at a time, so rows don't clash
  lock.waitLock(10000);
  try {
    const d = JSON.parse(e.postData.contents);
    if (!(d.action === 'card' && d.task === 'schedule-list')) { try { CacheService.getScriptCache().remove('schedule-list'); } catch (err) {} }   // anything that may change data clears the 8-second list cache
    if (d.action === 'card') return sendCard_(d);   // thank-you cards (see Card.gs)
    if (d.action === 'manage') return manage_(d);   // clients cancel / change dates (see Manage.gs)
    if (d.action === 'review-admin') return reviewAdmin_(d);   // posting a review from the email link (see Reviews.gs)
    if (!humanOk_(d.turnstile)) return json_({ ok: false, error: 'robot check' });
    if (d.action === 'review') return review_(d);   // past clients' reviews, held for approval (see Reviews.gs)
    const phone = cleanPhone_(d.phone);
    if (!validPhone_(phone)) return json_({ ok: false, error: 'bad phone' });

    d.start = isoText_(d.start); d.end = isoText_(d.end);   // dates go into our emails, so only real dates

    const customers = sheet_('Customers', CUSTOMER_HEADERS);
    const found = findCustomer_(phone);
    const old = found ? found.values : [];
    const now = new Date();

    // Anyone who knows a phone number can send this form, so it only fills in BLANK details.
    // A different name, email or address is NOT saved. The family is asked to confirm it.
    const changes = [];
    const keep = (savedValue, sentValue, label) => {
      const saved = clean_(savedValue), sent = clean_(sentValue);
      if (!saved) return sent;
      if (sent && sent.toLowerCase() !== saved.toLowerCase()) changes.push(label + ': ' + sent);
      return saved;
    };
    const name    = keep(old[1], noLinks_(d.name), 'Name');
    const email   = keep(old[2], d.email, 'Email');
    const address = keep(old[3], d.address, 'Address');
    // never save a booking we can't answer (a new number must come with name, email and address)
    if (!name || !email || !address) return json_({ ok: false, error: 'missing details' });
    const warning = changes.length ? '⚠️ CONFIRM WITH CLIENT before changing. Asked for new ' + changes.join(', ') : '';
    const pets    = (d.pets || []).filter(p => p && p.name).map(p => ({
      name: noLinks_(p.name), breed: noLinks_(p.breed), size: noLinks_(p.size), age: noLinks_(p.age)
    }));

    const row = [phone, name, email, address, JSON.stringify(pets), found ? old[5] : now, now];
    if (found) customers.getRange(found.row, 1, 1, row.length).setValues([row]);
    else customers.appendRow(row);

    const petsText = pets.map(p => p.name + ' (' + [p.breed, p.size, p.age].filter(String).join(', ') + ')').join('; ');
    const services = (d.services || []).map(clean_).join(', ');
    const bookings = sheet_('Bookings', BOOKING_HEADERS);
    bookings.getRange(bookings.getLastRow() + 1, 4).setNumberFormat('@');   // keep "+44..." numbers as text
    bookings.appendRow([
      now, found ? 'Returning' : 'New', name, phone, email, address, petsText,
      services, clean_(d.start), clean_(d.end), clean_(d.meet), [warning, clean_(d.notes)].filter(String).join(' | ')
    ]);

    // optional arrive / leave times (minutes after midnight), columns S and T
    const arrive = goodTod_(d.arrive), leave = goodTod_(d.leave);
    if (arrive !== '' || leave !== '') {
      bookings.getRange(1, ARRIVE_COL, 1, 2).setValues([['Arrive (min)', 'Leave (min)']]).setFontWeight('bold');
      bookings.getRange(bookings.getLastRow(), ARRIVE_COL, 1, 2).setValues([[arrive, leave]]);
    }

    const teamMail = {
      to: NOTIFY_EMAILS || Session.getEffectiveUser().getEmail(),
      subject: '🐾 New booking request: ' + name + ' (' + (found ? 'returning' : 'NEW') + ')',
      body: [
        ...(warning ? [warning + '\nThe details below are the ones already saved.'] : []),
        ['Name: ' + name, 'Phone: ' + phone, 'Email: ' + email, 'Address: ' + address, 'Pets: ' + petsText, 'Services: ' + services,
          'Dates: ' + clean_(d.start) + ' to ' + clean_(d.end), clean_(d.meet) ? 'Meet & greet: ' + clean_(d.meet) : '', clean_(d.notes) ? 'Notes: ' + clean_(d.notes) : ''].filter(String).join('\n'),
        'https://tailsfromhomecare.com/schedule.html',
        SpreadsheetApp.getActive().getUrl()
      ].join('\n\n')
    };
    try { sendTeam_(teamMail); } catch (err) { console.error('team email: ' + err); }   // sent right now (the timer was up to a minute late)

    // A thank-you to the client so they know we got it. If it fails, the booking is still saved.
    if (/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(email)) {
      try {
        sendClient_({ to: email, subject: 'We got your request',
          body: 'Hi ' + (String(name).split(' ')[0] || 'there') + ',\n\nThanks for choosing Tails From Home. We got your request!\n\n' +
            'Pets: ' + petsText + '\nDates: ' + clean_(d.start) + ' to ' + clean_(d.end) + '\n\n' +
            'We are lining up your sitters and will email you again to confirm.\n\n' + myLink_(bookings.getLastRow()) +
            'With love,\nThe Tails From Home Family' });
      } catch (err) { console.error('client email: ' + err); }
    }

    syncSoon_();   // the new stay shows on the calendar as 'NEEDS SOMEONE'
    return json_({ ok: true, firstName: clean_(d.name).split(' ')[0] });
  } catch (err) {
    return json_({ ok: false, error: String(err) });
  } finally {
    lock.releaseLock();
  }
}

// ---------- helpers ----------

/** A date from the form (2026-12-31), or '' if blank/bad. */
function isoText_(v) { return /^\d{4}-\d{2}-\d{2}$/.test(String(v)) ? String(v) : ''; }

/** A time of day from the form (minutes after midnight, 5-minute steps), or '' if blank/bad. */
function goodTod_(v) {
  if (v === '' || v === null || v === undefined) return '';
  const n = Number(v);
  return isFinite(n) && n >= 0 && n < 1440 && n % 5 === 0 ? n : '';
}


function sheet_(name, headers) {
  const ss = SpreadsheetApp.getActive();
  let sh = ss.getSheetByName(name);
  if (!sh) {
    sh = ss.insertSheet(name);
    sh.appendRow(headers);
    sh.setFrozenRows(1);
    sh.getRange(1, 1, 1, headers.length).setFontWeight('bold');
    if (name === 'Customers') sh.getRange('A:A').setNumberFormat('@');  // keep phones as text
    if (name === 'Bookings') sh.getRange('D:D').setNumberFormat('@');
  }
  return sh;
}

function findCustomer_(phone) {
  const values = sheet_('Customers', CUSTOMER_HEADERS).getDataRange().getValues();
  for (let i = 1; i < values.length; i++) {
    if (cleanPhone_(String(values[i][0])) === phone) return { row: i + 1, values: values[i] };
  }
  return null;
}

function parsePets_(text) {
  try { return JSON.parse(text) || []; } catch (e) { return []; }
}

/**
 * Email to a CLIENT. Same as MailApp.sendEmail, but sent as a proper-looking web email (HTML + plain text),
 * with no emoji in the subject and links shown as words. Emails like this are less likely to land in spam.
 */
function sendClient_(o) {
  const esc = t => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const NAVY = '#1b3357', SAND = '#f4f4f5', CARAMEL = '#9a5f2b', SERIF = "'Cormorant Garamond',Georgia,'Times New Roman',serif";
  const blocks = String(o.body).split(/\n\n+/).map(b => b.trim()).filter(String);
  const out = blocks.map((b, i) => {
    const lines = b.split('\n');
    const link = b.match(/(https:\/\/tailsfromhomecare\.com\/[^\s<"]+)/);   // only OUR links become a button
    // a block with a link becomes a big button
    if (link) {
      const before = esc(b.replace(link[1], '').replace(/\s*Tap here[:\s]*$/i, '').replace(/[:\s]+$/, '').trim());
      return (before ? '<p style="margin:18px 0 10px;color:#555">' + before + '</p>' : '') +
        '<p style="margin:0 0 6px;text-align:center"><a href="' + link[1] + '" style="display:inline-block;background:' + CARAMEL + ';color:#ffffff;text-decoration:none;font-weight:700;padding:14px 28px;border-radius:999px;box-shadow:0 2px 0 #7a4a20">Change dates or cancel</a></p>';
    }
    // "Label: value" lines become a neat details card
    if (lines.length >= 2 && lines.every(l => /^[A-Za-z][A-Za-z &']{0,24}: .+/.test(l))) {
      return '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:' + SAND + ';border-radius:14px;border-left:5px solid ' + CARAMEL + ';margin:16px 0"><tr><td style="padding:12px 18px">' +
        lines.map(l => { const k = l.indexOf(': '); return '<div style="padding:5px 0"><span style="display:block;font-size:12px;letter-spacing:.1em;text-transform:uppercase;color:' + CARAMEL + '">' + esc(l.slice(0, k)) + '</span><span style="font-size:16px;font-weight:700;color:' + NAVY + '">' + esc(l.slice(k + 2)) + '</span></div>'; }).join('') +
        '</td></tr></table>';
    }
    if (i === 0 && /^Hi /.test(b)) return '<p style="margin:0 0 12px;font:700 28px/1.15 ' + SERIF + ';color:' + NAVY + '">' + esc(b) + ' <span style="font-size:22px">&#128062;</span></p>';
    if (/^With love/i.test(b)) return '<p style="margin:20px 0 0;color:#555">' + esc(lines[0]) + '<br><b style="color:' + NAVY + '">' + esc(lines.slice(1).join(' ')) + '</b></p>';
    return '<p style="margin:10px 0">' + lines.map(esc).join('<br>') + '</p>';
  }).join('');
  MailApp.sendEmail({
    to: o.to, name: 'Tails From Home', replyTo: Session.getEffectiveUser().getEmail(),
    subject: String(o.subject).replace(/[^\x20-\x7E]/g, '').trim(), body: o.body, inlineImages: o.inlineImages,
    htmlBody: '<div style="background:' + SAND + ';padding:16px 12px"><div style="max-width:520px;margin:0 auto;background:#ffffff;border-radius:16px;overflow:hidden;font:16px/1.5 Lato,Arial,sans-serif;color:#2a2a2a">' +
      '<div style="height:6px;background:' + CARAMEL + '"></div><div style="background:' + NAVY + ';text-align:center;padding:18px 0 14px"><div style="display:inline-block;background:#fbf6f0;background-image:linear-gradient(#fbf6f0,#fbf6f0);border-radius:12px;padding:8px 14px"><img src="https://tailsfromhomecare.com/photos/card-logo.png" alt="Tails From Home" width="140" style="max-width:55%;height:auto"></div></div>' +
      '<div style="padding:22px 22px 18px">' + out + '</div>' +
      (o.inlineImages ? '<div style="padding:0 22px 22px;text-align:center"><img src="cid:card" alt="Tails From Home card" style="width:100%;max-width:476px;height:auto;border-radius:12px"></div>' : '') +
      '<div style="padding:14px 22px 20px;text-align:center;border-top:1px dashed #dddddd;font:italic 17px ' + SERIF + ';color:' + CARAMEL + '">&#128062; Every tail deserves to feel at home &#128062;</div></div></div>'
  });
}

/** USA: 10 digits ("5551234567"). Other countries: "+" and the whole number ("+441234567890"). */
function cleanPhone_(p) {
  const text = String(p || '').trim(), all = text.replace(/\D/g, '');
  if (text.charAt(0) === '+') return '+' + all.slice(0, 15);
  return all.slice(-10);
}
function validPhone_(phone) { return /^\d{10}$/.test(phone) || /^\+\d{8,15}$/.test(phone); }

// Names and pet details never need a web address. Without this, someone could put their own link into our emails.
// Also catches links typed without http, like "evil.com/pay", which mail apps still make clickable.
function noLinks_(v) {
  const link = /(https?:\/\/|www\.)\S*|[a-z0-9-]+(\.[a-z0-9-]+)*\.([a-z]{2,}\/\S*|(com|net|org|info|biz|io|co|me|us|ru|cn|xyz|top|link|ly|app|shop|site|online|click|de|gg|uk|tk|cc|to|ws|su)\b\S*)/gi;
  return clean_(String(v == null ? '' : v).replace(link, '').trim());
}

// Trim text, cap length, and stop "formula injection" (text starting with = + - @)
function clean_(v) {
  let s = String(v == null ? '' : v).trim().slice(0, 1000);
  if (/^[=+\-@]/.test(s)) s = "'" + s;
  return s;
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

/** 'Change dates or cancel' link for the booking in this row ('' if anything goes wrong). */
function myLink_(row) {
  try {
    const st = readStays_().filter(x => x.row === row)[0];
    return st ? manageLink_(st.key) + '\n\n' : '';
  } catch (err) { console.error('manage link: ' + err); return ''; }
}
