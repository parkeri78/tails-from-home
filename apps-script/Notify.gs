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

const SCHEDULE_URL = 'https://tailsfromhomecare.com/schedule.html';

/** Everything the sitter needs about the client: full name, phone, email, address, pets, services, notes. */
function clientInfoText_(job, short) {
  const stay = readStays_().filter(s => s.key === job.key)[0];
  const v = stay ? bookings_().getRange(stay.row, 1, 1, 12).getValues()[0] : [];
  const line = (label, val) => (val ? label + ': ' + val : '');
  return [
    line('Name', clean_(v[2]) || job.client),
    line('Phone', clean_(v[3])),
    short ? '' : line('Email', clean_(v[4])),
    line('Address', clean_(v[5])),
    'Pets: ' + job.pets,
    'Needs: ' + job.services,
    short ? '' : 'Dates: ' + longDate_(job.start) + ' to ' + longDate_(job.end),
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
  const esc = t => String(t).replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/,/g, '\\,').replace(/;/g, '\\;');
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
  sendTeam_({
    to: to, subject: 'You are on: ' + job.pets + ' (' + job.client + ')',
    body: [intro, 'YOUR TIMES\n' + times, 'TEAM\n' + teamLines_(job), 'CLIENT\n' + clientInfoText_(job),
      'To do: text the client to say hi.\nTap the attached file to add this job to your calendar.', SCHEDULE_URL].join('\n\n'),
    attachments: [Utilities.newBlob(icsFor_(job, blocks), 'text/calendar', 'tails-from-home-job.ics')]
  });
  return true;
}

/** Mimi just confirmed the stay: tell every sitter who is on it. */
function notifySittersOfAccept_(job) {
  SITTERS.forEach(s => mailSitterJob_(job, s, approvedBlocks_(job, s), 'Hi ' + s + '! You are on this job. The client got their yes. 🐾'));
}

/** A short heads-up to one sitter (their time was removed, the stay was cancelled, ...). */
function mailSitterNote_(sitter, subject, body) {
  const to = familyEmails_()[sitter];
  if (to) sendTeam_({ to: to, subject: subject, body: body + '\n\n' + SCHEDULE_URL });
}

/** The stay is off: every sitter with an approved time hears about it. */
function notifySittersOfCancel_(job, why) {
  SITTERS.forEach(s => {
    const mine = approvedBlocks_(job, s);
    if (mine.length) mailSitterNote_(s, 'Cancelled: ' + job.pets + ' (' + job.client + ')',
      'Hi ' + s + '!\n' + why + '\n\nTIMES THAT ARE NOW OFF\n' + mine.map(b => '- ' + longDate_(b.date) + ', ' + minText_(b.from) + ' to ' + minText_(b.to)).join('\n'));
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
      sendTeam_({ to: to, subject: 'Tomorrow: ' + job.pets + ' (' + job.client + ')',
        body: ['Hi ' + s + '! A reminder for tomorrow, ' + longDate_(tomorrow) + '.', 'YOUR TIMES\n' + mine.map(b => '- ' + minText_(b.from) + ' to ' + minText_(b.to)).join('\n'),
          'CLIENT\n' + clientInfoText_(job, true), SCHEDULE_URL].join('\n\n') });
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
  const out = [list + (names.length > 1 ? ' are your sitters and will' : ' is your sitter and will') + ' text you soon to finish the details.'];
  const nums = names.filter(n => phones[n]).map(n => 'Text ' + n + ': ' + phones[n]);
  if (nums.length) out.push('', nums.join('\n'));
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
    'Hi ' + who + '!\n' + a.actor + ' put you on this job. Please confirm.\n\nYOUR TIMES\n' + a.who[who].join('\n') + '\n\nTo do: open the schedule, tap Jobs, then Confirm.'));
}

// ---------- The look of every email that goes to the FAMILY / SITTERS ----------
// Same cream card + logo as the client emails, plus: a colored status pill at the top (what happened),
// a big title, cards with labels, tap-to-call phone numbers, and one big button.

const TEAM_TAGS_ = [   // [subject starts/contains, pill text, color, subject emoji]
  [/^(\S+\s)?new booking/i, 'NEW REQUEST', '#2f6fb5', '🔵'],
  [/^you are on/i, 'YOU ARE ON IT', '#2e7d4f', '🟢'],
  [/^tomorrow/i, 'TOMORROW', '#2e7d4f', '🟢'],
  [/^please confirm/i, 'PLEASE CONFIRM', '#c47a1c', '🟠'],
  [/^help needed|^needs cover/i, 'HELP NEEDED', '#c47a1c', '🟠'],
  [/cancel/i, 'CANCELLED', '#b5413a', '🔴'],
  [/dates changed|rescheduled|changed times/i, 'CHANGED', '#7a4fb0', '🟣'],
  [/removed|can'?t do|cannot do|is out/i, 'HEADS UP', '#c47a1c', '🟠']
];

/** Send a family/sitter email. `body` is plain text in blocks (blank line between blocks):
 *  "Hi Grace!" greeting | "LABEL" + lines = a card | "- item" lines = a list | "Key: value" lines = details |
 *  a block with a web link = a big button | "To do: ..." = a highlighted note. */
function sendTeam_(o) {
  const NAVY = '#1b3357', SAND = '#f4f4f5', CARAMEL = '#9a5f2b', SERIF = "'Cormorant Garamond',Georgia,'Times New Roman',serif";
  const esc = t => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const subject = String(o.subject || '');
  const tag = TEAM_TAGS_.filter(t => t[0].test(subject))[0] || [null, 'UPDATE', NAVY, '🐾'];
  const colon = subject.indexOf(': ');
  const title = (colon > 0 && colon < 40 ? subject.slice(colon + 2) : subject).replace(/^[^\w(]+/, '');
  const valueHtml = (k, v) => {
    const key = k.toLowerCase();
    if (key === 'phone') { const p = String(v).replace(/[^\d+]/g, ''); return '<a href="tel:' + p + '" style="color:' + NAVY + ';text-decoration:underline">' + esc(v) + '</a>'; }
    if (key === 'email') return '<a href="mailto:' + esc(v) + '" style="color:' + NAVY + ';text-decoration:underline">' + esc(v) + '</a>';
    if (key === 'address') return '<a href="https://maps.google.com/?q=' + encodeURIComponent(v) + '" style="color:' + NAVY + ';text-decoration:underline">' + esc(v) + '</a>';
    return esc(v);
  };
  const row = l => {
    if (/^- /.test(l)) return '<div style="padding:6px 0 6px 18px;position:relative;font-weight:700;color:' + NAVY + '"><span style="position:absolute;left:0;color:' + tag[2] + '">&#9679;</span>' + esc(l.slice(2)) + '</div>';
    const k = l.indexOf(': ');
    if (k > 0 && k < 26 && /^[A-Za-z][A-Za-z &']*$/.test(l.slice(0, k))) return '<div style="padding:5px 0"><span style="display:block;font-size:12px;letter-spacing:.1em;text-transform:uppercase;color:' + CARAMEL + '">' + esc(l.slice(0, k)) + '</span><span style="font-size:16px;font-weight:700;color:' + NAVY + '">' + valueHtml(l.slice(0, k), l.slice(k + 2)) + '</span></div>';
    return '<div style="padding:4px 0">' + esc(l) + '</div>';
  };
  const card = (label, lines) => '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:' + SAND + ';border-radius:14px;border-left:5px solid ' + tag[2] + ';margin:14px 0"><tr><td style="padding:12px 18px">' +
    (label ? '<div style="font:700 13px/1 Lato,Arial,sans-serif;letter-spacing:.12em;color:' + tag[2] + ';padding:2px 0 6px">' + esc(label) + '</div>' : '') + lines.map(row).join('') + '</td></tr></table>';
  const blocks = String(o.body).split(/\n\n+/).map(b => b.trim()).filter(String);
  const out = blocks.map((b, i) => {
    const lines = b.split('\n').map(l => l.trim()).filter(String);
    const link = b.match(/(https?:\/\/[^\s<]+)/);
    if (/^[A-Z][A-Z &']{2,30}$/.test(lines[0]) && lines.length > 1) return card(lines[0], lines.slice(1));
    if (link) {   // a block with a link becomes one big button
      const url = link[1];
      let before = b.replace(url, '').replace(/[:\s]+$/, '').replace(/^(Schedule|See the schedule[^:]*|Open the Sheet)$/i, '').trim();
      const text = /approve\.html/.test(url) ? 'Post this review' : /spreadsheets/.test(url) ? 'Open the Sheet' : 'Open the schedule';
      return (before ? '<p style="margin:14px 0 8px;color:#555">' + esc(before).replace(/\n/g, '<br>') + '</p>' : '') +
        '<p style="margin:14px 0 6px;text-align:center"><a href="' + url + '" style="display:inline-block;background:' + CARAMEL + ';color:#ffffff;text-decoration:none;font-weight:700;padding:14px 28px;border-radius:999px;box-shadow:0 2px 0 #7a4a20">' + text + '</a></p>';
    }
    if (i === 0 && /^Hi /.test(b)) return '<p style="margin:0 0 6px;font-size:17px;font-weight:700;color:' + NAVY + '">' + esc(b).replace(/\n/g, '<br>') + '</p>';
    if (/^[A-Z][A-Z &']{2,30}$/.test(lines[0]) && lines.length > 1) return card(lines[0], lines.slice(1));
    if (lines.every(l => /^- /.test(l)) || lines.every(l => /^[A-Za-z][A-Za-z &']{0,24}: .+/.test(l))) return card('', lines);
    if (/^(To do|Tip|Note)/i.test(b)) return '<div style="background:#f4f4f5;border-radius:12px;padding:12px 16px;margin:14px 0;color:#2a2a2a;font-weight:700">' + lines.map(esc).join('<br>') + '</div>';
    return '<p style="margin:10px 0">' + lines.map(esc).join('<br>') + '</p>';
  }).join('');
  const emoji = /^[\x20-\x7E]/.test(subject) ? tag[3] + ' ' : '';
  MailApp.sendEmail({
    to: o.to, name: 'Tails From Home', subject: emoji + subject, body: o.body, attachments: o.attachments,
    htmlBody: '<div style="background:' + SAND + ';padding:16px 12px"><div style="max-width:520px;margin:0 auto;background:#ffffff;border-radius:16px;overflow:hidden;font:16px/1.5 Lato,Arial,sans-serif;color:#2a2a2a">' +
      '<div style="background:' + NAVY + ';text-align:center;padding:14px 0 12px"><div style="display:inline-block;background:#fbf6f0;background-image:linear-gradient(#fbf6f0,#fbf6f0);border-radius:12px;padding:6px 12px"><img src="https://tailsfromhomecare.com/photos/card-logo.png" alt="Tails From Home" width="110" style="max-width:45%;height:auto"></div></div>' +
      '<div style="background:' + tag[2] + ';color:#ffffff;text-align:center;font:700 13px/1 Lato,Arial,sans-serif;letter-spacing:.16em;padding:10px 0">' + esc(tag[1]) + '</div>' +
      '<div style="padding:20px 22px 12px"><p style="margin:0 0 14px;font:700 27px/1.15 ' + SERIF + ';color:' + NAVY + '">' + esc(title) + '</p>' + out + '</div>' +
      '<div style="padding:12px 22px 18px;text-align:center;border-top:1px dashed #dddddd;font:italic 16px ' + SERIF + ';color:' + CARAMEL + '">&#128062; Tails From Home family &#128062;</div></div></div>'
  });
}
