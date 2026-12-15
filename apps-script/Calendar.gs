/**
 * Tails From Home: Google Calendar copy of the schedule
 *
 * Add this as a FOURTH file in Apps Script (name it Calendar).
 * Every APPROVED part on the schedule becomes an event on a calendar called "Tails From Home".
 * The sitter is invited with their own email, so it shows on their phone with a reminder.
 *
 * Family emails go in Project Settings -> Script properties (NOT in the code, GitHub is public):
 *   Property: FAMILY_EMAILS
 *   Value:    Mimi=a@gmail.com,Hisa=b@gmail.com,Grace=c@gmail.com,Griffin=d@gmail.com,Parker=e@gmail.com
 * Without it, the events still appear on the shared calendar, just without invites.
 *
 * The first time, Apps Script asks permission to use Google Calendar. Click Allow.
 * The Apps Script time zone must be Eastern: Project Settings -> Time zone.
 */

const CALENDAR_NAME = 'TFH Booked';   // renamed 2026-12-12 (the old name looked like the account's main calendar)
const OLD_CALENDAR_NAME = 'Tails From Home';
const NEEDS_CALENDAR_NAME = 'TFH New Jobs';   // days nobody has said yes to yet (kept apart so it is easy to switch on/off)
// Usual hours for each part (24-hour clock). Overnight ends the next morning. A sitter can pick their own hours on the schedule page.
const PART_HOURS = { Morning: [7, 10], Afternoon: [12, 15], Night: [18, 21], Overnight: [21, 31] };

/** "T420-600-Hisa" becomes "7am-10am". Old names like "Morning" stay as they are. */
function blockText_(id) {
  const m = /^T(\d+)-(\d+)-/.exec(String(id));
  if (!m) return String(id);
  const clockShort = x => { const t = x % 1440, h = Math.floor(t / 60), mi = t % 60; return (h % 12 || 12) + (mi ? ':' + String(mi).padStart(2, '0') : '') + (h < 12 ? 'am' : 'pm'); };
  return clockShort(Number(m[1])) + '-' + clockShort(Number(m[2]));
}

function familyEmails_() {
  const out = {};
  String(PropertiesService.getScriptProperties().getProperty('FAMILY_EMAILS') || '').split(',').forEach(pair => {
    const bits = pair.split('=');
    const email = (bits[1] || '').trim();
    if (bits[0] && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) out[bits[0].trim()] = email;
  });
  return out;
}

function tfhCalendar_() {
  return CalendarApp.getCalendarsByName(CALENDAR_NAME)[0] || CalendarApp.getCalendarsByName('Dog Sitting Schedule')[0] || CalendarApp.getCalendarsByName('Family Schedule')[0] || CalendarApp.getCalendarsByName(OLD_CALENDAR_NAME)[0] || CalendarApp.createCalendar(CALENDAR_NAME);
}

function needsCalendar_() {
  return CalendarApp.getCalendarsByName(NEEDS_CALENDAR_NAME)[0] || CalendarApp.createCalendar(NEEDS_CALENDAR_NAME);
}

/** Makes the calendar match the Schedule tab. Safe to run again and again. */
function syncCalendar_() {
  const cal = tfhCalendar_(), emails = familyEmails_();
  const now = new Date(), until = new Date(Date.now() + 400 * 24 * 60 * 60 * 1000);

  // what we want: every approved part from today on
  const rows = bookings_().getDataRange().getValues();
  const addresses = {}, stays = readStays_(rows);
  stays.forEach(s => addresses[s.key] = String(rows[s.row - 1][5] || '').trim());
  const stayByKey = {};
  stays.forEach(s => stayByKey[s.key] = s);

  const want = {};
  const today = day_(now);
  sheet_('Schedule', SCHEDULE_HEADERS).getDataRange().getValues().slice(1).forEach(v => {
    const date = day_(v[1]);
    if (!v[0] || !v[3] || String(v[4]) !== 'approved' || date < today) return;
    if (stayByKey[v[0]] && stayByKey[v[0]].cancelled) return;   // cancelled stays leave the calendar
    const hrs = rowMinutes_(v);
    if (!(hrs[1] > hrs[0])) return;
    const tag = [v[0], date, v[2], v[3], hrs[0] + '-' + hrs[1], 'shared'].join('|');   // 'shared' (was mail/nomail): changing it makes the sync remove the old invited copies once
    want[tag] = { key: v[0], date: date, part: v[2], sitter: String(v[3]), from: hrs[0], to: hrs[1], tags: [tag] };
  });

  // One invite per sitter per stay: join parts that touch or are only a night apart (8 hours or less)
  const dayMin = ds => { const q = ds.split('-').map(Number); return Date.UTC(q[0], q[1] - 1, q[2]) / 60000; };
  const groups = {};
  Object.keys(want).forEach(tag => { const w = want[tag]; (groups[w.key + '|' + w.sitter] = groups[w.key + '|' + w.sitter] || []).push(w); });
  const joined = {};
  Object.keys(groups).forEach(g => {
    const list = groups[g].map(w => ({ w: w, a: dayMin(w.date) + w.from, b: dayMin(w.date) + w.to })).sort((x, y) => x.a - y.a);
    let cur = null;
    const flush = () => { if (!cur) return; const w0 = cur.w; const m = { key: w0.key, date: w0.date, part: w0.part, sitter: w0.sitter, from: w0.from, to: w0.from + (cur.b - cur.a), tags: cur.tags, joined: cur.tags.length > 1 }; joined[cur.tags.join('~')] = m; cur = null; };
    list.forEach(x => {
      if (cur && x.a - cur.b <= 480) { cur.b = Math.max(cur.b, x.b); cur.tags.push(x.w.tags[0]); }
      else { flush(); cur = { w: x.w, a: x.a, b: x.b, tags: [x.w.tags[0]] }; }
    });
    flush();
  });
  Object.keys(want).forEach(k => delete want[k]);
  Object.keys(joined).forEach(k => want[k] = joined[k]);

  // days nobody has said yes to yet: a gray all-day 'NEEDS SOMEONE' event (no invite), gone as soon as someone is on it
  // (2026-12-15) one all-day bar per RUN of open days, not one per day, so long stays don't fill up the month
  const needs = {};
  try {
    const dn = ds => { const q = ds.split('-').map(Number); return Date.UTC(q[0], q[1] - 1, q[2]) / 86400000; };
    listJobs_().filter(j => !j.cancelled).forEach(j => {
      const open = j.days.filter(dy => dy.date >= today && !dy.blocks.some(b => b.status === 'approved')).map(dy => dy.date).sort();
      let run = null;
      const flush = () => { if (run) needs['NEED|' + j.key + '|' + run.start + '|' + run.end] = { job: j, start: run.start, end: run.end }; run = null; };
      open.forEach(dt => { if (run && dn(dt) - dn(run.end) === 1) run.end = dt; else { flush(); run = { start: dt, end: dt }; } });
      flush();
    });
  } catch (err) { console.error('needs: ' + err); }

  // what exists: events we made earlier (they carry a "TFH:" line in the description)
  const have = {};
  const ncal = needsCalendar_();
  cal.getEvents(new Date(now.getTime() - 24 * 60 * 60 * 1000), until).forEach(ev => {
    const m = /TFH:(\S+)/.exec(ev.getDescription() || '');
    if (!m) return;
    if (want[m[1]] && !have[m[1]]) have[m[1]] = ev;
    else ev.deleteEvent();                 // no longer approved, or changed sitter, or a duplicate (old 'new job' events moved to their own calendar)
  });
  try {   // a brand-new calendar can take a moment before Google lets us read it: never let that stop the sync
    ncal.getEvents(new Date(now.getTime() - 24 * 60 * 60 * 1000), until).forEach(ev => {
      const m = /TFH:(\S+)/.exec(ev.getDescription() || '');
      if (!m) return;
      if (needs[m[1]] && !have[m[1]]) have[m[1]] = ev;
      else ev.deleteEvent();
    });
  } catch (err) { console.error('new jobs calendar read: ' + err); }

  // same colors as the schedule page: Mimi is always blue
  const EC = CalendarApp.EventColor, colorOf = n => ({ Mimi: EC.BLUE, Hisa: EC.MAUVE, Grace: EC.PALE_RED, Griffin: EC.ORANGE, Parker: EC.GREEN })[n];
  Object.keys(needs).forEach(tag => {
    const n = needs[tag], p = n.start.split('-').map(Number), q = n.end.split('-').map(Number), title = '🟡 NEW ' + n.job.pets;
    if (have[tag]) { try { if (have[tag].getTitle() !== title) have[tag].setTitle(title); } catch (err) {} return; }
    const ev = ncal.createAllDayEvent(title, new Date(p[0], p[1] - 1, p[2]), new Date(q[0], q[1] - 1, q[2] + 1), {
      description: ['New job (' + n.job.client + '): nobody has said yes to these days yet.', 'Open the family schedule and tap the stay: ' + SCHEDULE_URL, '', 'TFH:' + tag].join('\n') });
    ev.setColor(EC.YELLOW);
  });
  // viewers of a shared calendar only see the calendar's own color, so the sitter's color goes in the title as a dot (same colors as the schedule page)
  const DOT = { Mimi: '🔵', Parker: '🟢', Grace: '🩷', Hisa: '🟣', Griffin: '🟠' };
  const titleOf = w => (DOT[w.sitter] || '🐾') + ' ' + w.sitter + ' · ' + (stayByKey[w.key] ? stayByKey[w.key].pets : '') + (w.joined ? '' : ' ' + blockText_(w.part));   // person first, so it survives being cut off on a phone
  Object.keys(want).forEach(tag => {
    if (have[tag]) {
      try { const t = titleOf(want[tag]); if (have[tag].getTitle() !== t) have[tag].setTitle(t); } catch (err) { console.error('title: ' + err); }
      const col = colorOf(want[tag].sitter);
      try { if (col && String(have[tag].getColor()) !== String(col)) have[tag].setColor(col); } catch (err) { console.error('color: ' + err); }
      return;
    }
    const w = want[tag], stay = stayByKey[w.key];
    if (!stay) return;
    const p = w.date.split('-').map(Number);
    const start = new Date(p[0], p[1] - 1, p[2], 0, w.from);
    const end = new Date(p[0], p[1] - 1, p[2], 0, w.to);   // minutes past 1440 roll over to the next day
    const options = { description: [
      stay.client + ' · ' + (w.joined ? 'all your days on this stay' : blockText_(w.part)) + ' · ' + stay.services,
      'Sitter: ' + w.sitter,
      '', 'If anything changes, the family schedule page is the boss.',
      '', 'TFH:' + tag
    ].join('\n'), location: addresses[w.key] };
    // 2026-12-12: no more invites. Everyone sees this on the shared 'TFH Booked' calendar (each sitter has a color).
    const ev = cal.createEvent(titleOf(w), start, end, options);
    ev.addPopupReminder(60);
    const col = colorOf(w.sitter); if (col) ev.setColor(col);
  });
}

/** Run this by hand once (Run button) to allow Calendar and build every event. */
function syncCalendarNow() { syncCalendar_(); }

/**
 * A sitter taps "No" on the calendar invite on their phone: the part goes back to "open" on the
 * schedule and the family is emailed. Only works for sitters whose email is in FAMILY_EMAILS.
 * Run installRsvpTrigger ONCE (Run button): it checks every 15 minutes.
 */
function installRsvpTrigger() {
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'checkRsvps').forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('checkRsvps').timeBased().everyMinutes(15).create();
}

function checkRsvps() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return;   // the schedule is busy: try again in 15 minutes
  try {
    const cal = tfhCalendar_(), now = new Date();
    const sheet = sheet_('Schedule', SCHEDULE_HEADERS);
    const stayByKey = {};
    readStays_().forEach(s => stayByKey[s.key] = s);
    cal.getEvents(new Date(now.getTime() - 24 * 60 * 60 * 1000), new Date(now.getTime() + 400 * 24 * 60 * 60 * 1000)).forEach(ev => {
      const m = /TFH:(\S+)/.exec(ev.getDescription() || '');
      if (!m) return;
      const said = ev.getGuestList().some(g => g.getGuestStatus() === CalendarApp.GuestStatus.NO);
      if (!said) return;
      m[1].split('~').forEach(piece => {
      const bits = piece.split('|'), key = bits[0], date = bits[1], part = bits[2], sitter = bits[3];
      const row = findSlotRow_(sheet, key, { date: date, half: part });
      if (row && String(sheet.getRange(row, 4).getValue()) === sitter) {
        sheet.deleteRow(row);
        const stay = stayByKey[key];
        familyMail_(sitter + ' cannot do ' + blockText_(part) + ' on ' + longDate_(date), [
          sitter + ' tapped No on the calendar invite.',
          (stay ? stay.pets + ' (' + stay.client + ')' : 'A stay') + ' · ' + blockText_(part) + ' · ' + longDate_(date) + ' is OPEN again.',
          '',
          'Someone can take it here: ' + MANAGE_SITE + '/schedule.html'
        ].join('\n'));
      }
      });
      ev.deleteEvent();
    });
  } finally {
    lock.releaseLock();
  }
}


// ---------- Do slow things AFTER answering the person (speed) ----------
// The calendar sync and booking emails take seconds. The page doesn't need to wait for them, so we write a
// note ("do this soon") and a one-time timer runs it a few seconds later, after the person already got their answer.
function syncSoon_() {
  try { later_(null); } catch (err) { console.error('syncSoon: ' + err); syncCalendar_(); }   // if the timer can't be made, just do it now
}

/** Queue one email ('team' or 'client') to send soon, and make sure the calendar syncs too. job = null means: only sync. */
function later_(job, queueOnly) {
  const props = PropertiesService.getScriptProperties();
  let q = []; try { q = JSON.parse(props.getProperty('AFTER_QUEUE') || '[]'); } catch (err) {}
  if (job) q.push(job);
  props.setProperty('AFTER_QUEUE', JSON.stringify(q));
  props.setProperty('SYNC_DIRTY', String(Date.now()));
  if (queueOnly) return;   // the last call of a request makes the timer
  if (!ScriptApp.getProjectTriggers().some(t => t.getHandlerFunction() === 'afterWork')) ScriptApp.newTrigger('afterWork').timeBased().after(2000).create();
}

/** Runs by itself a moment after a booking or change: sends the queued emails, then syncs the calendar. */
function afterWork() {
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'afterWork').forEach(t => ScriptApp.deleteTrigger(t));
  const props = PropertiesService.getScriptProperties();
  let q = []; try { q = JSON.parse(props.getProperty('AFTER_QUEUE') || '[]'); } catch (err) {}
  props.deleteProperty('AFTER_QUEUE');
  q.forEach(j => { try { if (j.kind === 'team') sendTeam_(j.mail); else sendClient_(j.mail); } catch (err) { console.error('queued email: ' + err); } });
  const stamp = props.getProperty('SYNC_DIRTY');
  if (stamp) {
    try { syncCalendar_(); } catch (err) { console.error('calendar: ' + err); }
    if (props.getProperty('SYNC_DIRTY') === stamp) props.deleteProperty('SYNC_DIRTY');
  }
}
