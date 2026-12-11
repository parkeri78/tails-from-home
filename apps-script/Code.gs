/**
 * Tails From Home: booking backend (Google Apps Script)
 *
 * This code runs inside Google, attached to our Google Sheet.
 * - Customers tab: one row per customer (their profile)
 * - Bookings tab:  one row per booking request
 * It also emails the family every time a booking comes in.
 *
 * Privacy: the phone look-up only sends back the FIRST NAME and PETS.
 * Address, email and full name never leave the Sheet.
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
  const phone = cleanPhone_(e.parameter.phone);
  const found = validPhone_(phone) ? findCustomer_(phone) : null;
  if (!found) return json_({ found: false });
  return json_({
    found: true,
    firstName: String(found.values[1]).trim().split(' ')[0],
    pets: parsePets_(found.values[4])
  });
}

/** Booking: website sends a filled-in form. */
function doPost(e) {
  const lock = LockService.getScriptLock();   // one booking at a time, so rows don't clash
  lock.waitLock(10000);
  try {
    const d = JSON.parse(e.postData.contents);
    if (d.action === 'card') return sendCard_(d);   // thank-you cards (see Card.gs)
    if (d.action === 'manage') return manage_(d);   // clients cancel / change dates (see Manage.gs)
    const phone = cleanPhone_(d.phone);
    if (!validPhone_(phone)) return json_({ ok: false, error: 'bad phone' });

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
    const name    = keep(old[1], d.name, 'Name');
    const email   = keep(old[2], d.email, 'Email');
    const address = keep(old[3], d.address, 'Address');
    const warning = changes.length ? '⚠️ CONFIRM WITH CLIENT before changing. Asked for new ' + changes.join(', ') : '';
    const pets    = (d.pets || []).filter(p => p && p.name).map(p => ({
      name: clean_(p.name), breed: clean_(p.breed), size: clean_(p.size), age: clean_(p.age)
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

    MailApp.sendEmail({
      to: NOTIFY_EMAILS || Session.getEffectiveUser().getEmail(),
      subject: '🐾 New booking request: ' + name + ' (' + (found ? 'returning' : 'NEW') + ')',
      body: [
        ...(warning ? [warning, 'The details below are the ones already saved.', ''] : []),
        'Name: ' + name,
        'Phone: ' + phone,
        'Email: ' + email,
        'Address: ' + address,
        'Pets: ' + petsText,
        'Services: ' + services,
        'Dates: ' + clean_(d.start) + ' to ' + clean_(d.end),
        'Meet & greet: ' + clean_(d.meet),
        'Notes: ' + clean_(d.notes),
        '',
        'See the schedule (who is covering which day): https://parkeri78.github.io/tails-from-home/schedule.html',
        'Open the Sheet: ' + SpreadsheetApp.getActive().getUrl()
      ].join('\n')
    });

    // A thank-you to the client so they know we got it. If it fails, the booking is still saved.
    if (/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(email)) {
      try {
        sendClient_({ to: email, subject: 'We got your request',
          body: 'Hi ' + (String(name).split(' ')[0] || 'there') + ',\n\nThanks for choosing Tails From Home. We got your request!\n\n' +
            'Pets: ' + petsText + '\nServices: ' + services + '\nDates: ' + clean_(d.start) + ' to ' + clean_(d.end) + '\n\n' +
            'We are lining up your sitters and will email you again to confirm.\n\n' + myLink_(bookings.getLastRow()) +
            'With love,\nThe Tails From Home Family' });
      } catch (err) { console.error('client email: ' + err); }
    }

    return json_({ ok: true, firstName: String(name).split(' ')[0] });
  } catch (err) {
    return json_({ ok: false, error: String(err) });
  } finally {
    lock.releaseLock();
  }
}

// ---------- helpers ----------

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
  const html = esc(o.body).replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1">Tap here</a>').replace(/\n/g, '<br>');
  MailApp.sendEmail({
    to: o.to, name: 'Tails From Home', replyTo: Session.getEffectiveUser().getEmail(),
    subject: String(o.subject).replace(/[^\x20-\x7E]/g, '').trim(), body: o.body,
    htmlBody: '<div style="background:#f7f0e3;padding:16px"><div style="max-width:520px;margin:0 auto;background:#fffdf9;border-radius:12px;padding:20px;font:16px/1.5 Lato,Arial,sans-serif;color:#2a2a2a">' +
      '<div style="text-align:center;margin-bottom:14px"><img src="https://parkeri78.github.io/tails-from-home/photos/card-logo.png" alt="Tails From Home" width="150" style="max-width:60%;height:auto"></div>' + html +
      '<div style="margin-top:16px;padding-top:10px;border-top:1px solid #e6e0d4;font-size:13px;color:#6b665c">Every tail deserves to feel at home.</div></div></div>'
  });
}

/** USA: 10 digits ("5551234567"). Other countries: "+" and the whole number ("+441234567890"). */
function cleanPhone_(p) {
  const text = String(p || '').trim(), all = text.replace(/\D/g, '');
  if (text.charAt(0) === '+') return '+' + all.slice(0, 15);
  return all.slice(-10);
}
function validPhone_(phone) { return /^\d{10}$/.test(phone) || /^\+\d{8,15}$/.test(phone); }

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
    return st ? 'Need to change your dates or cancel? Tap here:\n' + manageLink_(st.key) + '\n\n' : '';
  } catch (err) { console.error('manage link: ' + err); return ''; }
}
