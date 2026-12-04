/**
 * Tails From Home: family schedule
 *
 * Add this as a THIRD file in Apps Script (name it Schedule).
 * Admin passcode (Mom + Parker only), set in Project Settings -> Script properties:
 *   Property: ADMIN_CODE    Value: 8 or more characters, different from FAMILY_CODE
 *
 * Jobs come from the Bookings tab. Each day has four parts: Morning, Afternoon,
 * Night, and Overnight (overnight at the client's house).
 * The "Schedule" tab has one row for every part that someone has taken.
 */

const SCHEDULE_HEADERS = ['Key', 'Date', 'Half', 'Sitter', 'Status', 'Client', 'Pets', 'Updated', 'From (min)', 'To (min)'];
// Times are saved as minutes after midnight. 420 = 7:00 AM. Past 1440 means the next day (1860 = 7:00 AM next day).
const PARTS = ['Morning', 'Afternoon', 'Night', 'Overnight'];
const DAYS_AHEAD = 365;     // far enough ahead that early requests can still be accepted
const ACCEPTED_COL = 15;    // Bookings tab column O: when the "Yes, we can do it!" email was sent
const ACCEPTED_BY_COL = 16; // column P: who accepted it

/** Card.gs sends schedule requests here after the family passcode has been checked. */
function schedule_(d) {
  let admin = false;
  if (d.adminCode) {
    const secret = PropertiesService.getScriptProperties().getProperty('ADMIN_CODE');
    if (!secret || secret.length < 8) return json_({ ok: false, error: 'admin not set up' });
    if (String(d.adminCode) !== secret) {
      const cache = CacheService.getScriptCache();
      cache.put('wrong-codes', String(Number(cache.get('wrong-codes') || 0) + 1), 3600);
      return json_({ ok: false, error: 'bad admin code' });
    }
    admin = true;
  }
  if (SITTERS.indexOf(d.sitter) === -1) return json_({ ok: false, error: 'pick your name' });
  if (d.sitter === 'Mimi' && !admin) return json_({ ok: false, error: 'mimi needs admin code' });   // only Mom (admin code) can be Mimi

  let error = '';
  if (d.task !== 'schedule-list') error = changeSchedule_(d, admin);
  // keep the Google Calendar copy up to date; if Calendar.gs is missing or fails, the schedule still works
  if (d.task !== 'schedule-list' && !error) { try { syncCalendar_(); } catch (err) { console.error('calendar: ' + err); } }
  return json_({ ok: !error, error: error, admin: admin, jobs: listJobs_(), sentTo: SENT_TO_ });
}

/** Claim, cancel, approve or assign. Returns '' if it worked, or what went wrong. */
function changeSchedule_(d, admin) {
  const job = listJobs_().filter(j => j.key === d.key)[0];
  if (!job) return 'list changed';
  if (d.task === 'schedule-accept') return admin ? acceptBooking_(job, d) : 'admin only';   // Mom (admin) gives the final OK
  if (d.task === 'schedule-changeok' || d.task === 'schedule-changeno') return admin ? resolveChange_(job, d) : 'admin only';
  if (d.task === 'schedule-restore') return admin ? restoreStay_(job) : 'admin only';   // bring a cancelled stay back
  if (job.cancelled) return 'list changed';   // nothing else can change on a cancelled stay
  const sheet = sheet_('Schedule', SCHEDULE_HEADERS);

  // Which times is this about? A blank date = every open time of the job. A date but no part = that whole day.
  let slots = [];
  job.days.forEach(day => PARTS.forEach(half => {
    if (!d.date || (day.date === d.date && (!d.half || half === d.half))) slots.push({ date: day.date, half: half, taken: day.slots[half] });
  }));
  if (!slots.length) return 'list changed';

  // Own hours only for one single part. Otherwise the usual hours for that part.
  let mins = null;
  if (d.task === 'schedule-claim' && d.date && d.half && (d.from !== undefined || d.to !== undefined)) {
    mins = [Number(d.from), Number(d.to)];
    if (!isFinite(mins[0]) || !isFinite(mins[1]) || mins[0] % 5 || mins[1] % 5 || mins[0] < 0 || mins[0] >= 1440 ||
        mins[1] <= mins[0] || mins[1] - mins[0] > 960 || (d.half !== 'Overnight' && mins[1] > 1440)) return 'bad time';
  }
  const add = (slot, who, status) => {
    const hrs = mins || partMinutes_(slot.half);
    sheet.appendRow([job.key, slot.date, slot.half, who, status, clean_(job.client), clean_(job.pets), new Date(), hrs[0], hrs[1]]);
  };

  if (d.task === 'schedule-claim') {
    const open = slots.filter(s => !s.taken);
    if (!open.length) return 'taken';
    open.forEach(s => add(s, d.sitter, admin ? 'approved' : 'waiting'));
    return '';
  }

  if (!d.date || !d.half) return 'list changed';   // everything below changes exactly one time
  const slot = slots[0], taken = slot.taken;
  const row = taken ? findSlotRow_(sheet, job.key, slot) : 0;

  if (d.task === 'schedule-drop') {
    if (!taken) return '';
    const ownWaiting = taken.sitter === d.sitter && taken.status === 'waiting';
    if (!admin && !ownWaiting) return 'admin only';
    sheet.deleteRow(row);
    return '';
  }

  if (!admin) return 'admin only';
  if (d.task === 'schedule-approve') {
    if (!taken || taken.sitter !== d.who) return 'list changed';
    sheet.getRange(row, 5).setValue('approved');
    return '';
  }
  if (d.task === 'schedule-assign') {
    if (d.who && SITTERS.indexOf(d.who) === -1) return 'list changed';
    if (taken) sheet.deleteRow(row);
    if (d.who) add(slot, d.who, 'approved');
    return '';
  }
  return 'list changed';
}

let SENT_TO_ = '';   // who the last confirm email went to, like "p***@gmail.com" (shown on the page so we can see it went to the right place)

/** An admin gives the final OK: email the client, then note it on the booking so it only sends once. */
function acceptBooking_(job, d) {
  if (job.accepted) return 'already accepted';
  if (job.start !== d.start || job.end !== d.end) return 'list changed';   // dates changed since the page loaded
  const stay = readStays_().filter(s => s.key === job.key)[0];
  const to = stay.email || emailForPhone_(stay.phone);
  if (!/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(to)) return 'no booking email';

  SENT_TO_ = to.replace(/^(.).*(@.*)$/, '$1***$2');
  sendClient_({
    to: to,
    subject: 'Yes, we can do it! Your Tails From Home booking',
    body: [
      'Hi ' + (stay.client || 'there') + ',',
      '',
      'Yes, we can do it! 🐾',
      '',
      'Pets: ' + stay.pets,
      'Help needed: ' + stay.services,
      'Dates: ' + longDate_(stay.start) + ' to ' + longDate_(stay.end),
      '',
      'Need to change the dates or cancel? Tap here (no password needed):',
      manageLink_(stay.key),
      '',
      'Anything else? Just reply to this email.',
      '',
      'With love,',
      'The Tails From Home Family'
    ].join('\n')
  });

  const sheet = bookings_();
  sheet.getRange(1, ACCEPTED_COL).setValue('Accepted').setFontWeight('bold');
  sheet.getRange(1, ACCEPTED_BY_COL).setValue('Accepted by').setFontWeight('bold');
  sheet.getRange(stay.row, ACCEPTED_COL).setValue(new Date());
  sheet.getRange(stay.row, ACCEPTED_BY_COL).setValue(d.sitter);
  return '';
}

/** "2026-12-02" becomes "Wednesday, December 2" */
function longDate_(date) {
  const p = date.split('-').map(Number);
  return Utilities.formatDate(new Date(Date.UTC(p[0], p[1] - 1, p[2], 12)), 'UTC', 'EEEE, MMMM d');
}

function findSlotRow_(sheet, key, slot) {
  const values = sheet.getDataRange().getValues();
  for (let i = 1; i < values.length; i++) {
    if (values[i][0] === key && day_(values[i][1]) === slot.date && values[i][2] === slot.half) return i + 1;
  }
  return 0;
}

/** The usual hours of a part, as minutes after midnight (from PART_HOURS in Calendar.gs). */
function partMinutes_(half) {
  const h = PART_HOURS[half] || [0, 0];
  return [h[0] * 60, h[1] * 60];
}

/** The hours of a Schedule row. Old rows have none, so they get the usual hours. */
function rowMinutes_(v) {
  const from = v[8], to = v[9];
  if (typeof from === 'number' && typeof to === 'number' && to > from) return [from, to];
  return partMinutes_(v[2]);
}

/** Who has what: { "key|date|half": {sitter, status, from, to} } */
function takenSlots_() {
  const taken = {};
  const sheet = sheet_('Schedule', SCHEDULE_HEADERS);
  if (sheet.getRange(1, 9).getValue() !== SCHEDULE_HEADERS[8]) {   // older sheet: add the two new column titles
    sheet.getRange(1, 9, 1, 2).setValues([[SCHEDULE_HEADERS[8], SCHEDULE_HEADERS[9]]]).setFontWeight('bold');
  }
  splitEveningRows_(sheet);
  sheet.getDataRange().getValues().slice(1).forEach(v => {
    if (v[0] && v[3]) {
      const hrs = rowMinutes_(v);
      taken[[v[0], day_(v[1]), v[2]].join('|')] = { sitter: String(v[3]), status: String(v[4]), from: hrs[0], to: hrs[1] };
    }
  });
  return taken;
}

/** Tidies old rows: "Sleepover" is now "Overnight", and old "Evening" meant afternoon AND evening, so each becomes Afternoon + Night. */
function splitEveningRows_(sheet) {
  const values = sheet.getDataRange().getValues();
  for (let i = 1; i < values.length; i++) {
    const v = values[i];
    if (v[2] === 'Sleepover') sheet.getRange(i + 1, 3).setValue('Overnight');
    if (v[2] !== 'Evening') continue;
    sheet.appendRow([v[0], v[1], 'Night', v[3], v[4], clean_(v[5]), clean_(v[6]), v[7]]);
    sheet.getRange(i + 1, 3).setValue('Afternoon');
  }
}

/** Upcoming jobs with every day and part. No phone, email, address or notes are sent. */
function listJobs_() {
  const today = day_(new Date());
  const last = day_(new Date(Date.now() + DAYS_AHEAD * 24 * 60 * 60 * 1000));
  const taken = takenSlots_();
  const rows = bookings_().getDataRange().getValues();
  return readStays_()
    .filter(s => s.start && s.end && s.end >= today && s.start <= last)
    .sort((a, b) => a.start.localeCompare(b.start))
    .map(s => {
      // a cancelled stay stays on the list (grayed out) so the family can SEE it was cancelled
      if (s.cancelled) return { key: s.key, cancelled: true, accepted: false, client: s.client, pets: s.pets, services: s.services, start: s.start, end: s.end, change: null, days: [] };
      const days = [];
      let date = s.start < today ? today : s.start;
      while (date <= s.end && date <= last) {
        const slots = {};
        PARTS.forEach(half => slots[half] = taken[[s.key, date, half].join('|')] || null);
        days.push({ date: date, slots: slots });
        date = nextDay_(date);
      }
      return { key: s.key, accepted: Boolean(rows[s.row - 1][ACCEPTED_COL - 1]), client: s.client, pets: s.pets, services: s.services, start: s.start, end: s.end, change: s.change, days: days };
    });
}

function nextDay_(date) {
  const p = date.split('-').map(Number);
  return new Date(Date.UTC(p[0], p[1] - 1, p[2] + 1)).toISOString().slice(0, 10);
}
