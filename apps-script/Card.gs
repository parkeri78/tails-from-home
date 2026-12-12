/**
 * Tails From Home: send a card to a client
 *
 * Add this as a SECOND file in Apps Script (name it Card).
 * The family passcode is NOT written here (this code is public on GitHub).
 * Set it in Apps Script: Project Settings (gear) -> Script properties
 *   Property: FAMILY_CODE    Value: your passcode (8 or more characters)
 *
 * Bookings tab gets two extra columns:
 *   M "Sitter"         pick who has the stay (blank = everyone sees it)
 *   N "Thank-you sent" filled in automatically
 */

const MAX_WRONG_CODES = 10;   // after this many wrong tries, cards pause for 1 hour
const SITTERS = ['Mimi', 'Hisa', 'Grace', 'Griffin', 'Parker'];
const SITTER_COL = 13, SENT_COL = 14;   // columns M and N
const DAYS_BACK = 7;                    // a thank-you is sent within a week of the stay ending

function sendCard_(d) {
  // 1. Check the family passcode
  const props = PropertiesService.getScriptProperties();
  const code = props.getProperty('FAMILY_CODE'), adminSecret = props.getProperty('ADMIN_CODE');
  // The schedule page also lets Mom + Parker in with just the ADMIN passcode (no family passcode needed)
  const adminOnly = String(d.task).indexOf('schedule-') === 0 && adminSecret && adminSecret.length >= 8 && String(d.adminCode || '') === adminSecret;
  const cache = CacheService.getScriptCache();
  if (!adminOnly) {
    if (!code || code.length < 8) return json_({ ok: false, error: 'not set up' });
    const wrong = Number(cache.get('wrong-codes') || 0);
    if (wrong >= MAX_WRONG_CODES) return json_({ ok: false, error: 'locked' });
    if (String(d.code || '') !== code) {
      cache.put('wrong-codes', String(wrong + 1), 3600);
      return json_({ ok: false, error: 'bad code' });
    }
  }

  // The schedule page (see Schedule.gs)
  if (String(d.task).indexOf('schedule-') === 0) return schedule_(d);

  // The card page: "make my one line about the pet nicer" (uses an AI key kept in Script properties, never in the code)
  if (d.task === 'polish') return json_(polishNote_(d));

  // The card page asking "which stays can I send a card for?"
  if (d.task === 'list') return json_({ ok: true, stays: listStays_(d.sitter) });

  // 2. Find the client's email: from the picked booking, typed in, or by phone number
  let to = String(d.sendTo || '').trim();
  let booking = null;
  if (d.booking) {
    booking = readStays_().filter(s => s.id === d.booking.id && s.check === d.booking.check)[0];
    if (!booking) return json_({ ok: false, error: 'list changed' });
    to = booking.email || emailForPhone_(booking.phone);
    if (!to) return json_({ ok: false, error: 'no email' });
  } else if (to.indexOf('@') === -1) {
    to = emailForPhone_(to);
    if (!to) return json_({ ok: false, error: 'no email' });
  }
  if (!/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(to)) return json_({ ok: false, error: 'bad email' });

  // 3. Check the card picture (a JPG, not too big)
  const picture = String(d.image || '');
  if (picture.indexOf('/9j/') !== 0 || picture.length > 4000000) return json_({ ok: false, error: 'bad picture' });
  const blob = Utilities.newBlob(Utilities.base64Decode(picture), 'image/jpeg', 'tails-from-home-card.jpg');

  // 4. Send it
  const subject = String(d.subject || 'A card from Tails From Home').slice(0, 150);
  const message = String(d.message || '').slice(0, 3000);
  const safe = message.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\n/g, '<br>');
  MailApp.sendEmail({
    to: to,
    subject: subject,
    body: message,
    htmlBody: '<p>' + safe + '</p><img src="cid:card" alt="Tails From Home card" style="max-width:100%;width:540px">',
    inlineImages: { card: blob },
    name: 'Tails From Home'
  });

  // 5. Keep a record. The email is already gone, so a problem here must not look like "not sent".
  try {
    const headers = ['Sent', 'Sitter', 'Card', 'Pets', 'Sent to', 'Stay start', 'Stay end'];
    const log = sheet_('Cards', headers);
    log.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold');   // adds any new column titles
    log.appendRow([new Date(), clean_(d.sitter), clean_(d.card), clean_(d.pets), clean_(to), clean_(d.start), clean_(d.end)]);
    if (booking && d.card === 'thanks') {
      const sheet = bookings_();
      sheet.getRange(booking.row, SENT_COL).setValue(new Date());
      if (!booking.sitter && SITTERS.indexOf(d.sitter) !== -1) sheet.getRange(booking.row, SITTER_COL).setValue(d.sitter);
    }
  } catch (err) {
    console.error(err);
  }

  return json_({ ok: true });
}

/** The Bookings tab, with the Sitter drop-down and "Thank-you sent" column added. */
function bookings_() {
  const sheet = sheet_('Bookings', BOOKING_HEADERS);
  sheet.getRange(1, SITTER_COL, 1, 2).setValues([['Sitter', 'Thank-you sent']]).setFontWeight('bold');
  sheet.getRange(1, CANCELLED_COL, 1, 2).setValues([['Cancelled', 'Change request']]).setFontWeight('bold');
  const dropdown = SpreadsheetApp.newDataValidation().requireValueInList(SITTERS, true).build();
  sheet.getRange(2, SITTER_COL, sheet.getMaxRows() - 1, 1).setDataValidation(dropdown);
  return sheet;
}

/** Every booking, in an easy-to-use shape. Phone and email never leave Apps Script. */
function readStays_() {
  const values = bookings_().getDataRange().getValues();
  return values.slice(1).map((v, i) => {
    const start = day_(v[8]), end = day_(v[9]);
    return {
      id: i + 2, row: i + 2,
      check: scramble_([String(v[0]), v[3], start, end].join('|')),
      key: scramble_([String(v[0]), v[3], v[0] ? '' : start].join('|')),   // stays the same if dates change
      services: String(v[7]),
      client: String(v[2]).trim().split(' ')[0],
      phone: cleanPhone_(v[3]),
      email: String(v[4]).trim(),
      pets: petNames_(v[6]),
      notes: String(v[11] || '').trim().slice(0, 400),
      returning: String(v[1]) === 'Returning',
      start: start, end: end,
      sitter: String(v[SITTER_COL - 1] || '').trim(),
      sent: Boolean(v[SENT_COL - 1]),
      cancelled: Boolean(v[CANCELLED_COL - 1]),
      cancelledAt: v[CANCELLED_COL - 1] instanceof Date ? v[CANCELLED_COL - 1].getTime() : 0,
      change: parseChange_(v[CHANGE_COL - 1]),
      was: parseWas_(v[CHANGE_COL - 1]),
      arrive: typeof v[ARRIVE_COL - 1] === 'number' ? v[ARRIVE_COL - 1] : null,
      leave: typeof v[ARRIVE_COL] === 'number' ? v[ARRIVE_COL] : null
    };
  });
}

/** Stays that have started, ended in the last 30 days (or not yet), and belong to this sitter. */
function listStays_(sitter) {
  const today = day_(new Date());
  const oldest = day_(new Date(Date.now() - DAYS_BACK * 24 * 60 * 60 * 1000));
  // who is approved for each stay on the family schedule
  const helpers = {}, taken = takenSlots_();
  Object.keys(taken).forEach(id => {
    if (taken[id].status === 'approved') (helpers[id.split('|')[0]] = helpers[id.split('|')[0]] || []).push(taken[id].sitter);
  });
  const mine = s => (!s.sitter && !helpers[s.key]) || s.sitter === sitter || (helpers[s.key] || []).indexOf(sitter) !== -1;
  return readStays_()
    .filter(s => s.start && s.end && s.end <= today && s.end >= oldest && !s.cancelled && !s.sent)   // finished in the last week, not thanked yet
    .filter(mine)
    .sort((a, b) => b.end.localeCompare(a.end))
    .slice(0, 20)
    .map(s => ({ id: s.id, check: s.check, client: s.client, pets: s.pets,
                 start: s.start, end: s.end, sitter: s.sitter, sent: s.sent }));
}

/** A date-change request "2026-12-05|2026-12-09|2026-12-01" as { start, end }, or null. */
function parseChange_(value) {
  const p = String(value || '').split('|');
  return /^\d{4}-\d{2}-\d{2}$/.test(p[0]) && /^\d{4}-\d{2}-\d{2}$/.test(p[1]) ? { start: p[0], end: p[1] } : null;
}

/** What a stay looked like before the client changed it: "was:2026-12-13|2026-12-14|2026-12-10" -> { start, end, on }, or null. */
function parseWas_(value) {
  const p = String(value || '').replace(/^was:/, '').split('|');
  if (!/^was:/.test(String(value || ''))) return null;
  return /^\d{4}-\d{2}-\d{2}$/.test(p[0]) && /^\d{4}-\d{2}-\d{2}$/.test(p[1]) ? { start: p[0], end: p[1], on: p[2] || '' } : null;
}

/** Turns text into a short code that can't easily be read back. */
function scramble_(text) {
  return Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, text));
}

/** A date from the Sheet as "2026-11-20" (blank if it isn't a date). */
function day_(value) {
  if (Object.prototype.toString.call(value) === '[object Date]') {
    return Utilities.formatDate(value, SpreadsheetApp.getActive().getSpreadsheetTimeZone(), 'yyyy-MM-dd');
  }
  const text = String(value).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text;
  // also understand "2026-12-5" and "12/5/2026" typed or pasted into the Sheet
  let m = text.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (m) return m[1] + '-' + m[2].padStart(2, '0') + '-' + m[3].padStart(2, '0');
  m = text.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  return m ? m[3] + '-' + m[1].padStart(2, '0') + '-' + m[2].padStart(2, '0') : '';
}

/** "Newt (Lab, Large, 5); Edith (Tabby)" becomes "Newt & Edith" */
function petNames_(text) {
  const names = String(text || '').split(';').map(p => p.split('(')[0].trim()).filter(String);
  return names.length > 1 ? names.slice(0, -1).join(', ') + ' & ' + names[names.length - 1] : (names[0] || '');
}

function emailForPhone_(value) {
  const phone = cleanPhone_(value);
  const found = validPhone_(phone) ? findCustomer_(phone) : null;
  return found ? String(found.values[2]).trim() : '';
}

/**
 * Takes the sitter's rough line about the pet and makes it short, warm and fun (AI).
 * Needs Script property ANTHROPIC_API_KEY. Without it (or if anything fails) the page just keeps the sitter's own words.
 * Only the one line and the pet names are sent. Limit: 60 per hour.
 */
function polishNote_(d) {
  const key = PropertiesService.getScriptProperties().getProperty('ANTHROPIC_API_KEY');
  if (!key) return { ok: false, error: 'no ai key' };
  const text = clean_(d.text).slice(0, 300), pets = clean_(d.pets).slice(0, 60);
  if (!text) return { ok: false, error: 'empty' };
  const cache = CacheService.getScriptCache(), n = Number(cache.get('polish-count') || 0);
  if (n >= 60) return { ok: false, error: 'busy' };
  cache.put('polish-count', String(n + 1), 3600);
  try {
    const res = UrlFetchApp.fetch('https://api.anthropic.com/v1/messages', {
      method: 'post', contentType: 'application/json', muteHttpExceptions: true,
      headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01' },
      payload: JSON.stringify({
        model: 'claude-haiku-5-5', max_tokens: 120,
        system: 'You help a family pet-sitting business write one short line for a thank-you card. Rewrite the sitter\'s note so it is warm, upbeat and a little playful. Keep every fact from the note and add none. One or two short sentences, under 140 characters, no hashtags, at most one emoji. Reply with only the line.',
        messages: [{ role: 'user', content: 'Pet name(s): ' + pets + '\nSitter note: ' + text }]
      })
    });
    if (res.getResponseCode() !== 200) { console.error('polish: ' + res.getContentText().slice(0, 200)); return { ok: false, error: 'ai failed' }; }
    const out = String((JSON.parse(res.getContentText()).content || [{}])[0].text || '').trim().replace(/^["']|["']$/g, '').slice(0, 150);
    return out ? { ok: true, text: out } : { ok: false, error: 'ai failed' };
  } catch (err) { console.error('polish: ' + err); return { ok: false, error: 'ai failed' }; }
}
