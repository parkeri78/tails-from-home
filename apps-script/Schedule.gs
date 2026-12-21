/**
 * Tails From Home: family schedule
 *
 * Add this as a THIRD file in Apps Script (name it Schedule).
 * Everyone with the family passcode (FAMILY_CODE) can do everything here.
 *
 * Jobs come from the Bookings tab. Each day has time blocks (like 7:00 AM to 10:00 PM) that sitters sign up for.
 * The "Schedule" tab has one row for every block that someone has taken.
 */

const SCHEDULE_HEADERS = ['Key', 'Date', 'Half', 'Sitter', 'Status', 'Client', 'Pets', 'Updated', 'From (min)', 'To (min)'];
// Times are saved as minutes after midnight. 420 = 7:00 AM. Past 1440 means the next day (1860 = 7:00 AM next day).
const DAYS_AHEAD = 365;     // far enough ahead that early requests can still be accepted
const ACCEPTED_COL = 15;    // Bookings tab column O: when the "Yes, we can do it!" email was sent
const ACCEPTED_BY_COL = 16; // column P: who accepted it

/** Card.gs sends schedule requests here after the family passcode has been checked. */
function schedule_(d) {
  const admin = true;   // 2026-12-10: no separate admin pin any more. Anyone with the family passcode can do everything.
  if (SITTERS.indexOf(d.sitter) === -1) return json_({ ok: false, error: 'pick your name' });

  // schedule-list is read-only: reuse the answer for 8 seconds. Any other task clears it first.
  // These taps never write to the Bookings tab, so it only needs reading once per request.
  BOOK_CACHE_ON_ = ['schedule-list', 'schedule-yes', 'schedule-plan', 'schedule-setday', 'schedule-claim', 'schedule-drop', 'schedule-confirm', 'schedule-approve', 'schedule-dropall', 'schedule-help', 'schedule-clearcal'].indexOf(d.task) !== -1;
  const cache = CacheService.getScriptCache();
  if (d.task === 'schedule-list') {
    try { const hit = cache.get('schedule-list'); if (hit) return ContentService.createTextOutput(hit).setMimeType(ContentService.MimeType.JSON); } catch (err) {}
  } else { try { cache.remove('schedule-list'); } catch (err) {} }

  let error = '';
  if (d.task !== 'schedule-list') error = changeSchedule_(d, admin);
  // Every day of THIS stay now has an approved person? Then the client gets "Yes, we can do it!" by itself (no button).
  if (d.task !== 'schedule-list' && !error && d.key) {
    try {
      const j = listJobs_().filter(x => x.key === d.key)[0];
      if (j && !j.cancelled && !j.accepted && j.days.length && j.days.every(day => day.blocks.some(b => b.status === 'approved'))) {
        if (!acceptBooking_(j, { start: j.start, end: j.end, sitter: d.sitter })) AUTO_SENT_ = true;
      }
    } catch (err) { console.error('auto confirm: ' + err); }
  }
  try {   // sitters who just got OK'd on an already-confirmed booking: one email each with the details + calendar file
    const groups = {};
    AUTO_OK_.forEach(x => { const k = x.job.key + '|' + x.who; (groups[k] = groups[k] || { job: x.job, who: x.who, blocks: [] }).blocks.push(x.block); });
    Object.keys(groups).forEach(k => {
      const g = groups[k];
      if (AUTO_SENT_ && g.job.key === d.key) return;   // the stay was just confirmed: everyone already got the details email
      const fresh = listJobs_().filter(x => x.key === g.job.key)[0] || g.job;   // re-read, so the TEAM list shows the change just saved
      mailSitterJob_(fresh, g.who, g.blocks, g.job.accepted
        ? 'Hi ' + g.who + '! You are on this booking. Here are the details. 🐾'
        : 'Hi ' + g.who + '! You confirmed these days. Thank you! 🐾\nWe will tell the client yes once every day has someone.');
    });
  } catch (err) { console.error('sitter email: ' + err); }
  try { sendAssignedEmails_(); } catch (err) { console.error('assigned emails: ' + err); }
  // keep the Google Calendar copy up to date; if Calendar.gs is missing or fails, the schedule still works
  if (d.task !== 'schedule-list' && !error) { syncSoon_(); }
  const out = json_({ ok: !error, error: error, admin: admin, jobs: listJobs_(), sentTo: SENT_TO_, auto: AUTO_SENT_, overlap: OVERLAP_, conflict: CONFLICT_, busyAsked: BUSY_ASKED_, taken: TAKEN_, driveNotes: DRIVE_NOTES_ });
  try {
    if (d.task === 'schedule-list') { const t = out.getContent(); if (t.length < 90000) cache.put('schedule-list', t, 8); }
    else cache.remove('schedule-list');   // changed something: the next list must be fresh
  } catch (err) {}
  return out;
}

/** Claim, cancel, approve or assign. Returns '' if it worked, or what went wrong. */
function changeSchedule_(d, admin) {
  const job = listJobs_().filter(j => j.key === d.key)[0];
  if (!job) return 'list changed';
  if (d.task === 'schedule-clearcal') return '';   // someone cleared a cancelled stay: the calendar sync below removes any leftovers
  if (d.task === 'schedule-offerno') {   // "No": the family is emailed that these days need someone
    const offer = (offers_()[job.key] || []).filter(x => x.sitter === d.sitter)[0];
    clearOffer_(job.key, d.sitter);
    if (offer) {
      const open = offer.dates.filter(dt => { const day = job.days.filter(x => x.date === dt)[0]; return day && !day.blocks.some(b => b.status === 'approved'); });
      if (open.length) changeSchedule_(Object.assign({}, d, { task: 'schedule-help', dates: open }), false);   // same email as 'Ask the family for help'
    }
    return '';
  }
  if (d.task === 'schedule-offeryes') {   // "Dates changed: can you do the new days?" -> Yes
    const offer = (offers_()[job.key] || []).filter(x => x.sitter === d.sitter)[0];
    if (!offer) return 'list changed';
    const r = changeSchedule_(Object.assign({}, d, { task: 'schedule-yes', dates: offer.dates, who: '' }), false);
    if (!r) clearOffer_(job.key, d.sitter);
    return r;
  }
  if (d.task === 'schedule-accept') return admin ? acceptBooking_(job, d) : 'admin only';   // Mom (admin) gives the final OK
  if (d.task === 'schedule-changeok' || d.task === 'schedule-changeno') return admin ? resolveChange_(job, d) : 'admin only';
  if (d.task === 'schedule-cantdo') return admin ? cantDoStay_(job) : 'admin only';   // we cannot do this job any more: tell the client
  if (d.task === 'schedule-dropall') {   // "I can't do this whole booking anymore": takes all of MY times off this stay
    if (job.cancelled) return 'list changed';
    const sh = sheet_('Schedule', SCHEDULE_HEADERS);
    const mine = [];
    job.days.forEach(day => day.blocks.forEach(b => { if (b.sitter === d.sitter) mine.push({ day: day, b: b }); }));
    if (!mine.length) return 'list changed';
    mine.forEach(m => { const r = findSlotRow_(sh, job.key, { date: m.day.date, half: m.b.id }); if (r) sh.deleteRow(r); });   // row numbers shift, so look each one up again
    const was = mine.filter(m => m.b.status === 'approved');
    if (was.length) {
      try {
        familyMail_('Needs cover: ' + job.pets + ' (' + job.client + ')',
          [d.sitter + ' is out of this one.', 'THESE NEED SOMEONE\n' + was.map(m => '- ' + longDate_(m.day.date) + ', ' + minText_(m.b.from) + ' to ' + minText_(m.b.to)).join('\n'), SCHEDULE_URL].join('\n\n'));
      } catch (err) { console.error('family mail: ' + err); }
    }
    return '';
  }
  if (d.task === 'schedule-help') {   // "Ask the family for help": email everyone else the days that still need someone
    if (job.cancelled) return 'list changed';
    const picked = Array.isArray(d.dates) ? d.dates : null;   // the days the sitter ticked (default: every open day)
    const open = picked ? job.days.filter(day => picked.indexOf(day.date) !== -1) : job.days.filter(day => !day.blocks.some(b => b.status === 'approved'));
    if (!open.length) return 'nothing open';
    const cache = CacheService.getScriptCache(), ck = 'help-' + job.key;
    if (cache.get(ck)) return 'wait';   // one ask per 30 minutes per stay, so nobody gets spammed
    cache.put(ck, '1', 1800);
    const emails = familyEmails_();
    const body = [d.sitter + ' asks for help with ' + job.pets + ' (' + job.client + ').', 'DAYS THAT NEED SOMEONE\n' + open.map(day => '- ' + longDate_(day.date)).join('\n'),
      'To do: open the schedule, tap the stay, then tap Yes.', SCHEDULE_URL].join('\n\n');
    SITTERS.filter(n => n !== d.sitter && emails[n]).forEach(n => { try { sendTeam_({ to: emails[n], subject: 'Help needed: ' + job.pets + ' (' + job.client + ')', body: body }); } catch (err) { console.error('help mail: ' + err); } });
    return '';
  }
  if (d.task === 'schedule-restore') return admin ? restoreStay_(job) : 'admin only';   // bring a cancelled stay back
  if (job.cancelled) return 'list changed';   // nothing else can change on a cancelled stay
  const sheet = sheet_('Schedule', SCHEDULE_HEADERS);

  // "Yes, I can do it": every day (or the days listed) gets the usual hours. First day starts when the client wants us there, last day ends when they want us to leave.
  if (d.task === 'schedule-yes') {
    const who = admin && d.who ? String(d.who) : d.sitter;
    if (SITTERS.indexOf(who) === -1) return 'list changed';
    const picked = Array.isArray(d.dates) ? d.dates : null;
    const days = picked ? job.days.filter(x => picked.indexOf(x.date) !== -1) : job.days;
    let added = 0;
    const busyDays = [];   // days this person is already on ANOTHER stay: skipped, and the family is asked to cover them
    days.forEach(day => {
      if (day.blocks.some(b => b.sitter === who)) return;   // already on this day
      if (day.blocks.length) { TAKEN_.push(day.date); return; }   // someone else said Yes first (a second phone was out of date): they keep it
      const h = defaultHours_(job, day.date);
      if (!goodMinutes_(h[0], h[1])) return;
      CONFLICT_ = '';
      if (addBlock_(sheet, job, day, h[0], h[1], who, admin, d.sitter)) added++;
      else if (CONFLICT_) { busyDays.push(day.date); CONFLICT_ = ''; }
    });
    if (busyDays.length) {
      BUSY_ASKED_ = busyDays;
      try { changeSchedule_(Object.assign({}, d, { task: 'schedule-help', dates: busyDays, who: '' }), admin); } catch (err) { console.error('busy help: ' + err); }
    }
    return (added || busyDays.length || TAKEN_.length) ? '' : 'taken';
  }

  // "Yes, but only these days / hours": a list of {date, from, to}. Each listed day replaces this person's time on that day.
  if (d.task === 'schedule-plan') {
    const who = admin && d.who ? String(d.who) : d.sitter;
    if (SITTERS.indexOf(who) === -1) return 'list changed';
    const items = Array.isArray(d.items) ? d.items : [];
    if (!items.length) return 'list changed';
    for (const it of items) if (!goodMinutes_(Number(it.from), Number(it.to))) return 'bad time';
    let added = 0;
    const dates = [];
    items.forEach(it => { if (dates.indexOf(it.date) === -1) dates.push(it.date); });
    for (const date of dates) {   // a day can have several times: replace this person's times on that day once, then add them all
      const day = job.days.filter(x => x.date === date)[0];
      if (!day) continue;
      const mine = day.blocks.filter(b => b.sitter === who);
      mine.forEach(b => { const r = findSlotRow_(sheet, job.key, { date: day.date, half: b.id }); if (r) sheet.deleteRow(r); });
      day.blocks = day.blocks.filter(b => b.sitter !== who);
      items.filter(it => it.date === date).forEach(it => {
        if (addBlock_(sheet, job, day, Number(it.from), Number(it.to), who, admin, d.sitter)) { added++; day.blocks.push({ id: blockId_(Number(it.from), Number(it.to), who), sitter: who, from: Number(it.from), to: Number(it.to) }); }
      });
    }
    return added ? '' : (CONFLICT_ ? 'busy' : 'taken');
  }

  // "But on the 17th I can only do 3-8": replaces this person's time on that one day.
  if (d.task === 'schedule-setday') {
    const from = Number(d.from), to = Number(d.to);
    if (!goodMinutes_(from, to)) return 'bad time';
    const who = admin && d.who ? String(d.who) : d.sitter;
    if (SITTERS.indexOf(who) === -1) return 'list changed';
    const day = job.days.filter(x => x.date === d.date)[0];
    if (!day) return 'list changed';
    const mine = day.blocks.filter(b => b.sitter === who);
    mine.forEach(b => { const r = findSlotRow_(sheet, job.key, { date: day.date, half: b.id }); if (r) sheet.deleteRow(r); });
    day.blocks = day.blocks.filter(b => b.sitter !== who);
    return addBlock_(sheet, job, day, from, to, who, admin, d.sitter) ? '' : (CONFLICT_ ? 'busy' : 'taken');
  }

  // Add a time. A blank date = the same hours on every day of the stay. Several people (and several times) per day are fine.
  if (d.task === 'schedule-claim') {
    const from = Number(d.from), to = Number(d.to);
    if (!goodMinutes_(from, to)) return 'bad time';
    const who = admin && d.who ? String(d.who) : d.sitter;   // an admin can add a time for someone else
    if (SITTERS.indexOf(who) === -1) return 'list changed';
    const picked = Array.isArray(d.dates) ? d.dates : (d.date ? [d.date] : null);
    const days = picked ? job.days.filter(x => picked.indexOf(x.date) !== -1) : job.days;
    if (!days.length) return 'list changed';
    let added = 0;
    days.forEach(day => { if (addBlock_(sheet, job, day, from, to, who, admin, d.sitter)) added++; });
    // extra time slots for the same person (e.g. morning and night on one day)
    (Array.isArray(d.extra) ? d.extra.slice(0, 4) : []).forEach(x => {
      const f2 = Number(x.from), t2 = Number(x.to);
      if (goodMinutes_(f2, t2)) days.forEach(day => { if (addBlock_(sheet, job, day, f2, t2, who, admin, d.sitter)) added++; });
    });
    return added ? '' : (CONFLICT_ ? 'busy' : 'taken');
  }

  // Everything below is about one time on one day
  const day = job.days.filter(x => x.date === d.date)[0];
  const block = day && day.blocks.filter(b => b.id === d.half)[0];
  if (!block) return 'list changed';
  const row = findSlotRow_(sheet, job.key, { date: d.date, half: d.half });
  if (!row) return 'list changed';

  if (d.task === 'schedule-drop') {
    if (!admin && block.sitter !== d.sitter) return 'admin only';   // you can always take YOUR OWN time off, even after it was approved
    sheet.deleteRow(row);
    if (block.status === 'assigned' && block.sitter === d.sitter) {   // turned down a job Mimi assigned
      try { familyMail_(d.sitter + ' can\'t do it: ' + job.pets + ' (' + job.client + ')', d.sitter + ' said no to ' + longDate_(day.date) + ', ' + minText_(block.from) + ' to ' + minText_(block.to) + '. Needs someone else.\n\n' + SCHEDULE_URL); } catch (err) { console.error('family mail: ' + err); }
    }
    if (block.status === 'approved' && block.sitter !== d.sitter) {   // someone else took it off: tell that sitter
      try { mailSitterNote_(block.sitter, 'Your time was removed: ' + job.pets + ' (' + job.client + ')', 'Hi ' + block.sitter + '!\n' + d.sitter + ' took you off this time.\n\nREMOVED\n- ' + longDate_(day.date) + ', ' + minText_(block.from) + ' to ' + minText_(block.to)); } catch (err) { console.error('sitter note: ' + err); }
    }
    if (block.status === 'approved') {   // it was covered, now it is open again: tell the family so someone picks it up
      try {
        familyMail_('Needs cover: ' + job.pets + ' (' + job.client + ') on ' + longDate_(day.date),
          [block.sitter + ' is out: ' + longDate_(day.date) + ', ' + minText_(block.from) + ' to ' + minText_(block.to) + '.',
           'Needs someone:', SCHEDULE_URL].join('\n'));
      } catch (err) { console.error('family mail: ' + err); }
    }
    return '';
  }
  if (d.task === 'schedule-confirm') {   // the assigned sitter says yes
    if (block.status !== 'assigned' || (!admin && block.sitter !== d.sitter)) return 'list changed';
    sheet.getRange(row, 5).setValue('approved');
    if (job.accepted) { try { mailSitterJob_(job, block.sitter, [{ date: day.date, id: block.id, from: block.from, to: block.to }], 'Hi ' + block.sitter + '! Thanks for confirming. Here are the details. 🐾'); } catch (err) { console.error('sitter email: ' + err); } }
    return '';
  }
  if (!admin) return 'admin only';
  if (d.task === 'schedule-approve') {
    if (block.status === 'overlap' && d.sitter !== 'Mimi') return 'only mimi';   // overlapping times: Mimi decides
    sheet.getRange(row, 5).setValue('approved');
    if (job.accepted) { try { mailSitterJob_(job, block.sitter, [{ date: day.date, id: block.id, from: block.from, to: block.to }], 'Hi ' + block.sitter + '! You were just approved for this booking. 🐾'); } catch (err) { console.error('sitter email: ' + err); } }
    return '';
  }
  return 'list changed';
}

/** Adds one time on one day. Overlapping someone else's time = status 'overlap' (only Mimi can OK it). Returns false if it was already there. */
function addBlock_(sheet, job, day, from, to, who, admin, actor) {
  const id = blockId_(from, to, who);
  if (day.blocks.some(b => b.id === id)) return false;
  // one person can't be in two places: already on ANOTHER stay at that time? Then no.
  const p = day.date.split('-').map(Number), base = Date.UTC(p[0], p[1] - 1, p[2]) / 60000;
  const hit = busyList_().filter(x => x.who === who && x.key !== job.key && base + from < x.e && x.s < base + to)[0];
  if (hit) { CONFLICT_ = who + ' is already on ' + hit.label + ' at that time'; return false; }
  const clash = day.blocks.some(b => b.sitter !== who && from < b.to && b.from < to);
  if (clash) OVERLAP_ = true;
  const assigned = false;   // SHELVED 2026-12-10: Mom/admin putting someone on counts as OK right away (no 'please confirm' step). To bring it back: assigned = admin && actor !== who
  const status = assigned ? 'assigned' : 'approved';   // a sitter saying yes is OK right away (no waiting for Mimi); Mimi can still remove anyone
  if (status === 'assigned') noteAssigned_(job, actor, who, day.date, from, to);
  sheet.appendRow([job.key, day.date, id, who, status, clean_(job.client), clean_(job.pets), new Date(), from, to]);
  if (status === 'approved') AUTO_OK_.push({ job: job, who: who, block: { date: day.date, id: id, from: from, to: to } });   // client already told yes: sitter gets the details email
  try { driveNote_(job, who, day.date, from, to); } catch (err) { console.error('drive time: ' + err); }   // never blocks saving
  return true;
}

/** The usual hours for "Yes, I can do it": 6 AM to midnight. First day starts at the client's arrive time, last day ends at their leave time. */
function defaultHours_(job, date) {
  let from = 360, to = 1440;
  if (date === job.start && job.arrive != null) from = job.arrive;
  if (date === job.end && job.leave != null) to = job.leave;
  if (to <= from) { if (date === job.end && job.leave != null && !(date === job.start && job.arrive != null)) from = Math.max(0, to - 180); else to = from + 180; }
  return [from, to];
}

/** Hours are minutes after midnight, in 5-minute steps, up to 18 hours long, and may end up to noon the next day. */
function goodMinutes_(from, to) {
  return isFinite(from) && isFinite(to) && from % 5 === 0 && to % 5 === 0 && from >= 0 && from < 1440 && to > from && to - from <= 1080 && to <= 2160;
}
/** A time slot's name, like "T420-600-Hisa" (7:00 AM to 10:00 AM, Hisa). Old rows used "Morning" etc. */
function blockId_(from, to, who) { return 'T' + from + '-' + to + '-' + who; }

let DRIVE_NOTES_ = [];   // "Parker has ... 20 minutes before; about a 25 minute drive" (shown to whoever is assigning)
let BUSY_ASKED_ = [];   // days skipped because the person is busy; the family was asked to cover them
let TAKEN_ = [];   // days a "Yes" skipped because someone else already has them
let CONFLICT_ = '';   // set when someone would be in two places at once
let BUSY_ = null;     // everyone's times on every stay (built once per request)
let AUTO_SENT_ = false;   // true when the client's yes email just went out by itself
let AUTO_OK_ = [];   // times that just became OK after the client was already confirmed (sitter gets details)
let OVERLAP_ = false;   // true when the time just added overlaps someone else's (needs Mimi)
let SENT_TO_ = '';   // who the last confirm email went to, like "p***@gmail.com" (shown on the page so we can see it went to the right place)

/** An admin gives the final OK: email the client, then note it on the booking so it only sends once. */
function acceptBooking_(job, d) {
  if (job.accepted) return 'already accepted';
  if (job.start !== d.start || job.end !== d.end) return 'list changed';   // dates changed since the page loaded
  const stay = readStays_().filter(s => s.key === job.key)[0];
  const to = stay.email || emailForPhone_(stay.phone);
  if (!/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(to)) return 'no booking email';

  SENT_TO_ = to.replace(/^(.).*(@.*)$/, '$1***$2');
  const again = wasRescheduled_(stay.key);   // the client changed the dates after we said yes: say yes to the NEW dates
  if (again) markRescheduled_(stay.key, false);
  sendClient_({
    to: to,
    subject: again ? 'Your new dates are confirmed! Tails From Home' : 'Yes, we can do it! Your Tails From Home booking',
    body: [
      'Hi ' + (stay.client || 'there') + ',',
      '',
      again ? 'Yes, your new dates work! 🐾' : 'Yes, we can do it! 🐾',
      '',
      'Pets: ' + stay.pets,
      'Dates: ' + longDate_(stay.start) + ' to ' + longDate_(stay.end),
      '',
      teamTextForClient_(job),
      '',
      manageLink_(stay.key),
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
  BOOK_ROWS_ = null;   // Bookings just changed: the next read must be fresh (auto-confirm happens inside a claim tap)
  try { notifySittersOfAccept_(job); } catch (err) { console.error('sitter emails: ' + err); }   // job details + calendar invite to each sitter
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
  let values = sheet.getDataRange().getValues();
  if (values.some((v, i) => i > 0 && (v[2] === 'Sleepover' || v[2] === 'Evening'))) {   // tidy old rows only when there are some
    splitEveningRows_(sheet);
    values = sheet.getDataRange().getValues();
  }
  values.slice(1).forEach(v => {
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
  const byDay = {};   // "key|date" -> the times people have taken that day
  Object.keys(taken).forEach(id => {
    const bits = id.split('|'), t = taken[id];
    (byDay[bits[0] + '|' + bits[1]] = byDay[bits[0] + '|' + bits[1]] || []).push({ id: bits[2], sitter: t.sitter, status: t.status, from: t.from, to: t.to });
  });
  const offers = offers_();
  const rows = bookingRows_();
  return readStays_(rows)
    .filter(s => s.start && s.end && s.end >= today && s.start <= last)
    .sort((a, b) => a.start.localeCompare(b.start))
    .map(s => {
      // a cancelled stay stays on the list (grayed out) so the family can SEE it was cancelled
      if (s.cancelled) return { key: s.key, cancelled: true, cancelledAt: s.cancelledAt, accepted: false, client: s.client, pets: s.pets, services: s.services, start: s.start, end: s.end, change: null, days: [] };
      const days = [];
      let date = s.start < today ? today : s.start;
      while (date <= s.end && date <= last) {
        days.push({ date: date, blocks: (byDay[s.key + '|' + date] || []).sort((x, y) => x.from - y.from || x.to - y.to) });
        date = nextDay_(date);
      }
      return { key: s.key, accepted: Boolean(rows[s.row - 1][ACCEPTED_COL - 1]), client: s.client, pets: s.pets, services: s.services, notes: s.notes, returning: s.returning, start: s.start, end: s.end, change: s.change, was: s.was, offers: offers[s.key] || [], days: days, arrive: s.arrive, leave: s.leave };
    });
}

function nextDay_(date) {
  const p = date.split('-').map(Number);
  return new Date(Date.UTC(p[0], p[1] - 1, p[2] + 1)).toISOString().slice(0, 10);
}

/** 420 -> "7:00 AM" (1860 -> "7:00 AM", next day) */
function minText_(m) {
  const t = m % 1440, h = Math.floor(t / 60);
  return (h % 12 || 12) + ':' + String(t % 60).padStart(2, '0') + ' ' + (h < 12 ? 'AM' : 'PM');
}

/** An admin says "we can't do this job any more": email the client, and move the stay to Cancelled (Bring back undoes the move, not the email). */
function cantDoStay_(job) {
  const stay = readStays_().filter(s => s.key === job.key)[0];
  if (!stay || stay.cancelled) return 'list changed';
  const to = stay.email || emailForPhone_(stay.phone);
  if (!/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(to)) return 'no booking email';
  SENT_TO_ = to.replace(/^(.).*(@.*)$/, '$1***$2');
  sendClient_({ to: to, subject: 'About your Tails From Home booking',
    body: 'Hi ' + (stay.client || 'there') + ',\n\nWe are so sorry. We are not able to take care of ' + stay.pets + ' on ' +
      longDate_(stay.start) + ' to ' + longDate_(stay.end) + ' anymore.\nWe know this is hard to hear, and we truly wish we could help. ' +
      'If you reply to this email, we will do our best to help you find another way.\n\nWith love,\nThe Tails From Home Family' });
  const sheet = bookings_();
  sheet.getRange(1, CANCELLED_COL).setValue('Cancelled').setFontWeight('bold');
  sheet.getRange(stay.row, CANCELLED_COL).setValue(new Date());
  BOOK_ROWS_ = null;
  try { notifySittersOfCancel_(job, 'We told the client we can no longer do this booking.'); } catch (err) { console.error('sitter note: ' + err); }
  return '';
}

/** Everyone's booked times on every live stay, as absolute minutes: [{key, who, s, e, label}] */
function busyList_() {
  if (!BUSY_) {
    BUSY_ = [];
    const stays = {}; readStays_().forEach(st => { stays[st.key] = st; });
    sheet_('Schedule', SCHEDULE_HEADERS).getDataRange().getValues().slice(1).forEach(v => {
      const st = stays[v[0]];
      if (!v[0] || !v[3] || !st || st.cancelled) return;
      const hrs = rowMinutes_(v), p = day_(v[1]).split('-').map(Number), base = Date.UTC(p[0], p[1] - 1, p[2]) / 60000;
      BUSY_.push({ key: v[0], who: String(v[3]), s: base + hrs[0], e: base + hrs[1], label: st.pets + ' (' + st.client + ')', st: st });
    });
  }
  return BUSY_;
}

/** The client's address for a stay (column F of the Bookings tab). */
function addressOf_(stay) {
  return stay ? String((bookingRows_()[stay.row - 1] || [])[5] || '').trim() : '';
}

/** Minutes to drive between two addresses (Google Maps), or null if it can't be worked out. */
function driveMinutes_(from, to) {
  if (!from || !to) return null;
  const ck = 'drive-' + Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, from + '>' + to));
  try { const hit = CacheService.getScriptCache().get(ck); if (hit) return Number(hit); } catch (err) {}   // same two houses: no need to ask Google Maps again
  try {
    const r = Maps.newDirectionFinder().setOrigin(from).setDestination(to).setMode(Maps.DirectionFinder.Mode.DRIVING).getDirections();
    if (r.status === 'OK' && r.routes.length) { const m = Math.round(r.routes[0].legs[0].duration.value / 60); try { CacheService.getScriptCache().put(ck, String(m), 21600); } catch (err) {} return m; }
  } catch (err) { console.error('maps: ' + err); }
  return null;
}

/** If this person has another job within 4 hours before or after, say how far apart the two houses are by car. */
function driveNote_(job, who, date, from, to) {
  const p = date.split('-').map(Number), base = Date.UTC(p[0], p[1] - 1, p[2]) / 60000, st = base + from, en = base + to;
  const mine = busyList_().filter(x => x.who === who && x.key !== job.key);
  const prev = mine.filter(x => x.e <= st && st - x.e <= 240).sort((a, b) => b.e - a.e)[0];
  const next = mine.filter(x => x.s >= en && x.s - en <= 240).sort((a, b) => a.s - b.s)[0];
  const here = addressOf_(readStays_().filter(x => x.key === job.key)[0]);
  [[prev, prev && st - prev.e, 'before'], [next, next && next.s - en, 'after']].forEach(([o, gap, when]) => {
    if (!o) return;
    const mins = driveMinutes_(when === 'before' ? addressOf_(o.st) : here, when === 'before' ? here : addressOf_(o.st));
    if (mins === null) { DRIVE_NOTES_.push(who + ' has ' + o.label + ' ' + gap + ' min ' + when + ' (drive time unknown, no address?)'); return; }
    DRIVE_NOTES_.push((gap < mins + 10 ? '⚠ TIGHT: ' : '') + who + ' has ' + o.label + ' ' + gap + ' min ' + when + '. Drive between the houses: about ' + mins + ' min.');
  });
}

/** Run this ONCE in the editor (Run button) and click Allow, so the schedule may use Google Maps for drive times. */
function authorizeMaps() {
  const r = Maps.newDirectionFinder().setOrigin('Atlanta, GA').setDestination('Suwanee, GA').getDirections();
  console.log('Maps works: ' + r.status);
}
