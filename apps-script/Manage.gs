/**
 * Tails From Home: clients cancel or ask to change their dates
 *
 * Add this as a NEW file in Apps Script (name it Manage).
 * The "Yes, we can do it!" email has a link to manage.html on the website. The link carries a secret
 * code that only that booking has, so a client can only reach their OWN booking.
 *   - Cancel: instant. The stay leaves the schedule, the family is emailed. Nothing is deleted:
 *     the Bookings tab column Q ("Cancelled") gets a date. To bring it back, clear that cell.
 *   - Change dates: the client picks new dates. Mom or Parker approves or declines on the schedule page.
 * Bookings tab: column Q = Cancelled, column R = Change request (new start|new end|when asked).
 */

const MANAGE_SITE = 'https://parkeri78.github.io/tails-from-home';
const CANCELLED_COL = 17, CHANGE_COL = 18;
const ARRIVE_COL = 19;   // S = when the client wants us to arrive on the first day, T (next column) = leave on the last day (minutes after midnight)

/** The secret link a client uses for one booking. */
function manageLink_(key) {
  return MANAGE_SITE + '/manage.html?k=' + encodeURIComponent(key) + '&t=' + manageToken_(key);
}

function manageToken_(key) {
  const props = PropertiesService.getScriptProperties();
  let secret = props.getProperty('MANAGE_SECRET');
  if (!secret) { secret = Utilities.getUuid() + Utilities.getUuid(); props.setProperty('MANAGE_SECRET', secret); }
  return Utilities.base64EncodeWebSafe(Utilities.computeHmacSha256Signature(String(key), secret)).replace(/=+$/, '').slice(0, 24);
}

/** Email the family (the same people who get new-booking emails). */
function familyMail_(subject, body) {
  // always include Parker (from FAMILY_EMAILS) so he never misses a change
  const to = [NOTIFY_EMAILS || Session.getEffectiveUser().getEmail()];
  try { const p = familyEmails_().Parker; if (p && String(to[0]).toLowerCase().indexOf(p.toLowerCase()) === -1) to.push(p); } catch (err) {}
  MailApp.sendEmail({ to: to.join(','), subject: subject, body: body, name: 'Tails From Home' });
}

/** "2026-12-05" must be a real date in the future, no more than a year away. */
function goodDate_(text) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(text))) return false;
  const today = day_(new Date()), far = day_(new Date(Date.now() + 366 * 24 * 60 * 60 * 1000));
  const p = String(text).split('-').map(Number), real = new Date(Date.UTC(p[0], p[1] - 1, p[2])).toISOString().slice(0, 10);
  return real === text && text >= today && text <= far;
}

/** Called from Code.gs when the website sends { action: 'manage', ... } */
function manage_(d) {
  const cache = CacheService.getScriptCache();
  if (Number(cache.get('manage-wrong') || 0) >= 20) return json_({ ok: false, error: 'locked' });
  const key = String(d.key || ''), token = String(d.token || '');
  if (!key || token !== manageToken_(key)) {
    cache.put('manage-wrong', String(Number(cache.get('manage-wrong') || 0) + 1), 3600);
    return json_({ ok: false, error: 'bad link' });
  }
  const stay = readStays_().filter(s => s.key === key)[0];
  if (!stay) return json_({ ok: false, error: 'not found' });
  const sheet = bookings_();
  const showStay = () => ({ pets: stay.pets, start: stay.start, end: stay.end, cancelled: stay.cancelled, change: stay.change, arrive: stay.arrive, leave: stay.leave });

  if (d.task === 'info') return json_({ ok: true, stay: showStay() });

  if (d.task === 'cancel') {
    if (!stay.cancelled) {
      const jobNow = listJobs_().filter(j => j.key === stay.key)[0];   // before it is marked cancelled, so we know who was on it
      sheet.getRange(1, CANCELLED_COL).setValue('Cancelled').setFontWeight('bold');
      sheet.getRange(stay.row, CANCELLED_COL).setValue(new Date());
      try { if (jobNow) notifySittersOfCancel_(jobNow, stay.client + ' cancelled this booking.'); } catch (err) { console.error('sitter note: ' + err); }
      stay.cancelled = true;
      try { syncCalendar_(); } catch (err) { console.error('calendar: ' + err); }
      familyMail_('Cancelled: ' + stay.pets + ' (' + stay.client + ')', [
        stay.client + ' cancelled the stay for ' + stay.pets + ' (' + longDate_(stay.start) + ' to ' + longDate_(stay.end) + ').',
        'It is off the family schedule and the calendar.',
        '',
        'By mistake? Open the Bookings tab and clear the "Cancelled" cell (column Q) in that row to bring it back.'
      ].join('\n'));
      const to = stay.email || emailForPhone_(stay.phone);
      if (/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(to)) {
        sendClient_({ to: to, subject: 'Your Tails From Home booking is cancelled',
          body: 'Hi ' + (stay.client || 'there') + ',\n\nYour booking for ' + stay.pets + ' is cancelled. No problem at all.\nWe would love to help another time. Just book again on our website.\n\nWith love,\nThe Tails From Home Family' });
      }
    }
    return json_({ ok: true, stay: showStay() });
  }

  if (d.task === 'change') {
    if (stay.cancelled) return json_({ ok: false, error: 'cancelled' });
    const start = String(d.start || ''), end = String(d.end || '');
    if (!goodDate_(start) || !goodDate_(end) || end < start) return json_({ ok: false, error: 'bad dates' });
    if ((Date.parse(end) - Date.parse(start)) / 86400000 > 120) return json_({ ok: false, error: 'bad dates' });
    // 2026-12-10: no admin approval any more. New dates are saved right away.
    const oldStart = stay.start, oldEnd = stay.end;
    const sameDates = start === oldStart && end === oldEnd;
    // arrive / leave times (10-minute steps): saved with the change
    if (d.arrive !== undefined || d.leave !== undefined) {
      const ar = goodTod_(d.arrive), lv = goodTod_(d.leave);
      sheet.getRange(1, ARRIVE_COL, 1, 2).setValues([['Arrive (min)', 'Leave (min)']]).setFontWeight('bold');
      sheet.getRange(stay.row, ARRIVE_COL, 1, 2).setValues([[ar, lv]]);
      stay.arrive = ar === '' ? null : ar; stay.leave = lv === '' ? null : lv;
    }
    if (sameDates) {   // only the times changed: no schedule shake-up, no "dates changed" card
      const to0 = stay.email || emailForPhone_(stay.phone);
      const tt = (stay.arrive != null ? 'Arrive: ' + clockText_(stay.arrive) : '') + (stay.leave != null ? (stay.arrive != null ? '\n' : '') + 'Leave: ' + clockText_(stay.leave) : '') || 'No set times';
      familyMail_('Client changed times: ' + stay.pets + ' (' + stay.client + ')', stay.client + ' changed the times for ' + stay.pets + ' (' + longDate_(start) + ' to ' + longDate_(end) + ').\n' + tt + '\nThe schedule shows the new times.');
      if (/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(to0)) sendClient_({ to: to0, subject: 'We saved your new times',
        body: 'Hi ' + (stay.client || 'there') + ',\n\nWe saved your new times for ' + stay.pets + '.\n' + tt + '\n\nNeed to change or cancel again? Tap here:\n' + manageLink_(stay.key) + '\n\nWith love,\nThe Tails From Home Family' });
      return json_({ ok: true, stay: showStay() });
    }
    sheet.getRange(stay.row, 9, 1, 2).setNumberFormat('@').setValues([[start, end]]);
    sheet.getRange(stay.row, CHANGE_COL).setNumberFormat('@').setValue('was:' + [oldStart, oldEnd, day_(new Date())].join('|'));
    stay.start = start; stay.end = end; stay.change = null;
    // If the client was already told YES, un-confirm: they get a fresh "your new dates are confirmed" email once every new day is covered
    const wasAccepted = Boolean(sheet.getRange(stay.row, ACCEPTED_COL).getValue());
    if (wasAccepted) { sheet.getRange(stay.row, ACCEPTED_COL).clearContent(); markRescheduled_(key, true); }
    // anyone signed up for days that are no longer part of the stay is taken off (and told below)
    const sched = sheet_('Schedule', SCHEDULE_HEADERS), values = sched.getDataRange().getValues();
    const dropped = [], droppedBy = {}, keptBy = {};
    for (let i = values.length - 1; i >= 1; i--) {
      const date = day_(values[i][1]);
      if (values[i][0] === key && (date < start || date > end)) { dropped.push(values[i][3] + ' (' + date + ')'); droppedBy[values[i][3]] = true; sched.deleteRow(i + 1); }
      else if (values[i][0] === key) keptBy[values[i][3]] = true;
    }
    try { syncCalendar_(); } catch (err) { console.error('calendar: ' + err); }
    // sitters who lost a day are ASKED if they can do the new days (Yes/No on the schedule page) and emailed
    try {
      const newDays = [];
      for (let dt = start; dt <= end && newDays.length < 60; dt = nextDay_(dt)) if (dt < oldStart || dt > oldEnd) newDays.push(dt);
      Object.keys(droppedBy).concat(newDays.length ? Object.keys(keptBy).filter(w => !droppedBy[w]) : []).forEach(who => {   // new days: ask everyone already on the stay too
        if (newDays.length) addOffer_(key, who, newDays);
        mailSitterNote_(who, 'Dates changed: ' + stay.pets, 'The client changed the dates for ' + stay.pets + ' (' + stay.client + ').\nNow: ' + longDate_(start) + ' to ' + longDate_(end) +
          '\n\n' + (droppedBy[who] ? 'Your old day is gone.' : 'New days were added.') + (newDays.length ? ' Can you do the new days (' + newDays.map(longDate_).join(', ') + ')? Open the schedule and tap Yes or No.' : ''));
      });
    } catch (err) { console.error('offers: ' + err); }
    // maybe every day is still covered (for example the stay got shorter): then say yes right away
    let confirmedNow = false;
    try {
      const j = listJobs_().filter(x => x.key === key)[0];
      if (wasAccepted && j && !j.cancelled && !j.accepted && j.days.length && j.days.every(day => day.blocks.some(b => b.status === 'approved'))) {
        confirmedNow = !acceptBooking_(j, { start: j.start, end: j.end, sitter: 'Family' });
      }
    } catch (err) { console.error('re-confirm: ' + err); }
    familyMail_('Client rescheduled: ' + stay.pets + ' (' + stay.client + ')', [
      stay.client + ' rescheduled the dates for ' + stay.pets + '. The schedule and calendar are already updated.',
      'Was: ' + longDate_(oldStart) + ' to ' + longDate_(oldEnd),
      'Now: ' + longDate_(start) + ' to ' + longDate_(end),
      dropped.length ? '\nTaken off the schedule (these days are gone): ' + dropped.join(', ') : '',
      '',
      'Any new days need someone. Open the schedule:',
      MANAGE_SITE + '/schedule.html'
    ].join('\n'));
    const to = stay.email || emailForPhone_(stay.phone);
    if (!confirmedNow && /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(to)) {
      sendClient_({ to: to, subject: 'We got your new dates: ' + niceShort_(start) + ' to ' + niceShort_(end),
        body: 'Hi ' + (stay.client || 'there') + ',\n\nWe got your new dates. Thank you!\nPets: ' + stay.pets + '\nNew dates: ' + longDate_(start) + ' to ' + longDate_(end) +
          '\n\nOur family is checking our calendars now. We will email you again as soon as we are lined up for every day.\nNeed to change or cancel again? Tap here:\n' + manageLink_(stay.key) + '\n\nWith love,\nThe Tails From Home Family' });
    }
    return json_({ ok: true, stay: showStay() });
  }
  return json_({ ok: false, error: 'bad task' });
}

/** "Can you still do the new days?" offers, kept in a script property: { stayKey: [ { sitter, dates } ] } */
function offers_() { try { return JSON.parse(PropertiesService.getScriptProperties().getProperty('DATE_OFFERS') || '{}'); } catch (err) { return {}; } }
function saveOffers_(o) {
  const today = day_(new Date());
  Object.keys(o).forEach(k => { o[k] = o[k].filter(x => x.dates.some(dt => dt >= today)); if (!o[k].length) delete o[k]; });   // old ones fall away
  PropertiesService.getScriptProperties().setProperty('DATE_OFFERS', JSON.stringify(o));
}
function addOffer_(key, sitter, dates) { const o = offers_(); o[key] = (o[key] || []).filter(x => x.sitter !== sitter).concat([{ sitter: sitter, dates: dates }]); saveOffers_(o); }
function clearOffer_(key, sitter) { const o = offers_(); if (o[key]) o[key] = o[key].filter(x => x.sitter !== sitter); saveOffers_(o); }

/** Admin: approve or decline a date change (called from Schedule.gs). Returns '' if it worked. */
function resolveChange_(job, d) {
  const stay = readStays_().filter(s => s.key === job.key)[0];
  if (!stay || !stay.change) return 'list changed';
  if (stay.change.start !== d.start || stay.change.end !== d.end) return 'list changed';   // request changed since the page loaded
  const sheet = bookings_();
  const to = stay.email || emailForPhone_(stay.phone);
  const emailOk = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(to);

  if (d.task === 'schedule-changeok') {
    sheet.getRange(stay.row, 9, 1, 2).setNumberFormat('@').setValues([[stay.change.start, stay.change.end]]);
    // anyone signed up for days that are no longer part of the stay is taken off
    const sched = sheet_('Schedule', SCHEDULE_HEADERS), values = sched.getDataRange().getValues();
    for (let i = values.length - 1; i >= 1; i--) {
      const date = day_(values[i][1]);
      if (values[i][0] === job.key && (date < stay.change.start || date > stay.change.end)) sched.deleteRow(i + 1);
    }
    if (emailOk) sendClient_({ to: to, subject: 'Your new dates are confirmed',
      body: 'Hi ' + (stay.client || 'there') + ',\n\nYes, your new dates work! 🐾\nPets: ' + stay.pets + '\nNew dates: ' +
        longDate_(stay.change.start) + ' to ' + longDate_(stay.change.end) +
        '\n\nNeed to change or cancel again? Tap here:\n' + manageLink_(stay.key) + '\n\nWith love,\nThe Tails From Home Family' });
  } else if (emailOk) {
    sendClient_({ to: to, subject: 'About your date change',
      body: 'Hi ' + (stay.client || 'there') + ',\n\nSorry, we cannot make those new dates work. Your first dates (' +
        longDate_(stay.start) + ' to ' + longDate_(stay.end) + ') still stand.\nReply to this email and we will figure it out together.\n\nWith love,\nThe Tails From Home Family' });
  }
  sheet.getRange(stay.row, CHANGE_COL).clearContent();
  return '';
}

/** Admin: bring a cancelled stay back onto the schedule. Returns '' if it worked. */
function restoreStay_(job) {
  const stay = readStays_().filter(s => s.key === job.key)[0];
  if (!stay || !stay.cancelled) return 'list changed';
  bookings_().getRange(stay.row, CANCELLED_COL).clearContent();
  return '';
}

/** "2026-12-21" becomes "Dec 21" */
function niceShort_(date) {
  const p = String(date).split('-').map(Number);
  return Utilities.formatDate(new Date(p[0], p[1] - 1, p[2], 12), Session.getScriptTimeZone(), 'MMM d');
}

/** Remember that a stay's dates were changed after it was confirmed, so the next yes email says "new dates confirmed". */
function markRescheduled_(key, on) {
  const props = PropertiesService.getScriptProperties();
  let o = {}; try { o = JSON.parse(props.getProperty('RESCHEDULED') || '{}'); } catch (err) {}
  if (on) o[key] = 1; else delete o[key];
  props.setProperty('RESCHEDULED', JSON.stringify(o));
}
function wasRescheduled_(key) {
  try { return Boolean(JSON.parse(PropertiesService.getScriptProperties().getProperty('RESCHEDULED') || '{}')[key]); } catch (err) { return false; }
}

/** 1080 becomes "6:00 PM" */
function clockText_(min) {
  const h = Math.floor(min / 60) % 24, m = min % 60;
  return (h % 12 || 12) + ':' + String(m).padStart(2, '0') + ' ' + (h < 12 ? 'AM' : 'PM');
}
