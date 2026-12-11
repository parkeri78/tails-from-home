/**
 * Tails From Home: emails to the SITTERS (not the client)
 *
 *  - When Mimi confirms a stay: each sitter on it gets the job details + a calendar invite (.ics file).
 *  - A sitter approved AFTER the stay was confirmed gets the same email right then.
 *  - The evening before each job: a reminder (run installReminderTrigger ONCE).
 *  - If a sitter's time is taken off by someone else, or the stay is cancelled: they get a heads-up.
 *
 * Needs the family emails in Project Settings -> Script properties -> FAMILY_EMAILS (see Calendar.gs).
 * A sitter without an email there just doesn't get these (nothing breaks).
 */

const SCHEDULE_URL = 'https://parkeri78.github.io/tails-from-home/schedule.html';

/** Everything the sitter needs about the client: full name, phone, email, address, pets, services, notes. */
function clientInfoText_(job) {
  const stay = readStays_().filter(s => s.key === job.key)[0];
  const v = stay ? bookings_().getRange(stay.row, 1, 1, 12).getValues()[0] : [];
  const line = (label, val) => (val ? label + ': ' + val : '');
  return [
    line('Client', clean_(v[2]) || job.client),
    line('Phone', clean_(v[3])),
    line('Email', clean_(v[4])),
    line('Address', clean_(v[5])),
    'Pets: ' + job.pets,
    'Help needed: ' + job.services,
    'Stay: ' + longDate_(job.start) + ' to ' + longDate_(job.end),
    line('Notes', clean_(v[11]))
  ].filter(String).join('\n');
}

/** A calendar file (.ics) with one event per time block. Times are the family's local time. */
function icsFor_(job, blocks) {
  const stamp = d => new Date(d).toISOString().slice(0, 19).replace(/[-:]/g, '');
  const at = (date, min) => {
    const p = date.split('-').map(Number);
    return stamp(Date.UTC(p[0], p[1] - 1, p[2]) + min * 60000);
  };
  const esc = t => String(t).replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/,/g, '\\,').replace(/;/g, '\;');
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Tails From Home//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH'];
  blocks.forEach(b => {
    lines.push('BEGIN:VEVENT', 'UID:' + job.key + '-' + b.date + '-' + b.id + '@tailsfromhome',
      'DTSTAMP:' + stamp(Date.now()) + 'Z', 'DTSTART:' + at(b.date, b.from), 'DTEND:' + at(b.date, b.to),
      'SUMMARY:' + esc('Tails From Home: ' + job.pets + ' (' + job.client + ')'),
      'DESCRIPTION:' + esc('Open the schedule: ' + SCHEDULE_URL), 'END:VEVENT');
  });
  lines.push('END:VCALENDAR');
  return lines.join('\r\n');
}

/** The approved times of one sitter on this stay: [{date, id, from, to}] */
function approvedBlocks_(job, sitter) {
  const out = [];
  job.days.forEach(day => day.blocks.forEach(b => { if (b.sitter === sitter && b.status === 'approved') out.push({ date: day.date, id: b.id, from: b.from, to: b.to }); }));
  return out;
}

/** Who is on each day of the job (approved people only), for the sitter emails. */
function teamLines_(job) {
  return job.days.map(day => {
    const names = day.blocks.filter(b => b.status === 'approved').map(b => b.sitter + ' (' + minText_(b.from) + ' to ' + minText_(b.to) + ')');
    return '- ' + longDate_(day.date) + ': ' + (names.join(', ') || 'nobody yet');
  }).join('\n');
}

/** Job details + calendar invite to one sitter. `blocks` = their times to include. */
function mailSitterJob_(job, sitter, blocks, intro) {
  const to = familyEmails_()[sitter];
  if (!to || !blocks.length) return false;
  const times = blocks.map(b => '- ' + longDate_(b.date) + ', ' + minText_(b.from) + ' to ' + minText_(b.to) + (b.to > 1440 ? ' (next day)' : '')).join('\n');
  MailApp.sendEmail({
    to: to, name: 'Tails From Home', subject: 'Your job: ' + job.pets + ' (' + job.client + ')',
    body: [intro, '', 'YOUR TIMES:', times, '', 'WHO IS ON THE JOB:', teamLines_(job), '', 'THE JOB:', clientInfoText_(job), '', 'Please TEXT the client soon (say hi, settle the final details). The client has been told you will text them.',
      'The calendar file attached adds your times to your calendar (tap it).',
      'Schedule: ' + SCHEDULE_URL].join('\n'),
    attachments: [Utilities.newBlob(icsFor_(job, blocks), 'text/calendar', 'tails-from-home-job.ics')]
  });
  return true;
}

/** Mimi just confirmed the stay: tell every sitter who is on it. */
function notifySittersOfAccept_(job) {
  SITTERS.forEach(s => mailSitterJob_(job, s, approvedBlocks_(job, s), 'Hi ' + s + '! Every day is covered now, so the client got their yes email. You are on this job. 🐾'));
}

/** A short heads-up to one sitter (their time was removed, the stay was cancelled, ...). */
function mailSitterNote_(sitter, subject, body) {
  const to = familyEmails_()[sitter];
  if (to) MailApp.sendEmail({ to: to, name: 'Tails From Home', subject: subject, body: body + '\n\nSchedule: ' + SCHEDULE_URL });
}

/** The stay is off: every sitter with an approved time hears about it. */
function notifySittersOfCancel_(job, why) {
  SITTERS.forEach(s => {
    const mine = approvedBlocks_(job, s);
    if (mine.length) mailSitterNote_(s, 'Cancelled: ' + job.pets + ' (' + job.client + ')',
      'Hi ' + s + ',\n\n' + why + '\n\nYour times that are now off:\n' + mine.map(b => '- ' + longDate_(b.date) + ', ' + minText_(b.from) + ' to ' + minText_(b.to)).join('\n'));
  });
}

/** Run this ONCE: every evening around 6 PM, sitters get a reminder for tomorrow's jobs. */
function installReminderTrigger() {
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'sendReminders').forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('sendReminders').timeBased().everyDays(1).atHour(18).create();
}

/** Called by the trigger above (you can also Run it by hand to test: it emails tomorrow's sitters). */
function sendReminders() {
  const tomorrow = nextDay_(day_(new Date()));
  listJobs_().filter(j => j.accepted && !j.cancelled).forEach(job => {
    const day = job.days.filter(d => d.date === tomorrow)[0];
    if (!day) return;
    SITTERS.forEach(s => {
      const mine = approvedBlocks_(job, s).filter(b => b.date === tomorrow);
      if (!mine.length) return;
      const to = familyEmails_()[s];
      if (!to) return;
      MailApp.sendEmail({ to: to, name: 'Tails From Home', subject: 'Tomorrow: ' + job.pets + ' (' + job.client + ')',
        body: ['Hi ' + s + ', a reminder for tomorrow (' + longDate_(tomorrow) + '):', '',
          mine.map(b => '- ' + minText_(b.from) + ' to ' + minText_(b.to)).join('\n'), '', clientInfoText_(job), '', 'Schedule: ' + SCHEDULE_URL].join('\n') });
    });
  });
}

/** Family phone numbers for the client emails. Script property FAMILY_PHONES, like: Mimi=555-111-2222,Grace=555-333-4444 (never put numbers in the code: GitHub is public). */
function familyPhones_() {
  const out = {};
  String(PropertiesService.getScriptProperties().getProperty('FAMILY_PHONES') || '').split(',').forEach(pair => {
    const i = pair.indexOf('=');
    if (i > 0 && pair.slice(i + 1).trim()) out[pair.slice(0, i).trim()] = pair.slice(i + 1).trim();
  });
  return out;
}

/** The sitters on this stay (approved), with Mimi always included as the main contact. */
function teamNames_(job) {
  const names = SITTERS.filter(s => s !== 'Mimi' && approvedBlocks_(job, s).length);
  names.push('Mimi');
  return names;
}

/** For the client email: who will text them, and how to text them. */
function teamTextForClient_(job) {
  const names = teamNames_(job), phones = familyPhones_();
  const list = names.length > 1 ? names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1] : names[0];
  const out = ['Your Tails From Home family: ' + list + '.', list + ' will text you very soon to work out the final details. You can also text them any time:'];
  names.forEach(n => out.push('  ' + n + (phones[n] ? ': ' + phones[n] : '')));
  return out.join('\n');
}

// ---------- "Mimi put you on this job, please confirm" ----------
let ASSIGNED_ = null;   // collected during one request: { job, actor, who: { Grace: [text, ...] } }

function noteAssigned_(job, actor, who, date, from, to) {
  ASSIGNED_ = ASSIGNED_ || { job: job, actor: actor, who: {} };
  (ASSIGNED_.who[who] = ASSIGNED_.who[who] || []).push('- ' + longDate_(date) + ', ' + minText_(from) + ' to ' + minText_(to) + (to > 1440 ? ' (next day)' : ''));
}

/** One email per sitter (not one per day) asking them to confirm. */
function sendAssignedEmails_() {
  if (!ASSIGNED_) return;
  const a = ASSIGNED_; ASSIGNED_ = null;
  Object.keys(a.who).forEach(who => mailSitterNote_(who, 'Please confirm: ' + a.job.pets + ' (' + a.job.client + ')',
    'Hi ' + who + ',\n\n' + a.actor + ' put you on this job:\n' + a.who[who].join('\n') + '\n\nPlease open the schedule, tap My jobs, and tap Confirm (or "I can\'t do this").'));
}
