/**
 * Tails From Home: practice jobs (made-up bookings for trying out the schedule)
 *
 * Run these from the Apps Script editor. No emails are sent.
 *   addPracticeJobs     adds 4 pretend bookings in the next few weeks
 *   removePracticeJobs  deletes them, plus any schedule claims on them
 */

function addPracticeJobs() {
  removePracticeJobs();   // so running it twice doesn't make doubles
  const sheet = sheet_('Bookings', BOOKING_HEADERS);
  const inDays = n => day_(new Date(Date.now() + n * 24 * 60 * 60 * 1000));
  [
    // name, pets, services, starts in __ days, ends in __ days
    ['Sam Practice', 'Biscuit (Beagle, Medium, 3)', 'Dog Walking', 1, 3],
    ['Ana Practice', 'Mochi (Cat, Small, 2); Pepper (Cat, Small, 4)', 'Drop-In Visits', 5, 8],
    ['Lee Practice', 'Noodle (Snake, Small, 1)', 'Drop-In Visits, Plant Care', 12, 13],
    ['Kim Practice', 'Maple (Lab, Large, 6)', 'Overnight Sitting', 18, 21]
  ].forEach((job, i) => sheet.appendRow([new Date(), 'PRACTICE', job[0], '555555010' + (i + 1),
    'practice@example.com', 'Practice', job[1], job[2], inDays(job[3]), inDays(job[4]), '', 'Practice job']));
}

/**
 * Three pretend stays that already ENDED (1, 2 and 4 days ago), so the Card Maker has stays to thank.
 * Run it in the editor. No emails are sent. Running it twice does NOT make doubles.
 * removePracticeJobs deletes them again.
 */
function addPracticeCard() {
  const sheet = sheet_('Bookings', BOOKING_HEADERS);
  const rows = sheet.getDataRange().getValues();
  for (let i = rows.length - 1; i >= 1; i--) if (rows[i][1] === 'PRACTICE' && /Card$/.test(String(rows[i][2]))) sheet.deleteRow(i + 1);   // old past ones only
  const ago = n => day_(new Date(Date.now() - n * 24 * 60 * 60 * 1000));
  [
    // name, pets, services, started __ days ago, ended __ days ago
    ['Sam Card', 'Biscuit (Beagle, Medium, 3)', 'Overnight Sitting', 4, 1],
    ['Ana Card', 'Mochi (Cat, Small, 2); Pepper (Cat, Small, 4)', 'Drop-In Visits', 5, 2],
    ['Kim Card', 'Maple (Lab, Large, 6)', 'Dog Walking', 6, 4]
  ].forEach((j, i) => sheet.appendRow([new Date(), 'PRACTICE', j[0], '555555020' + (i + 1), 'practice@example.com', 'Practice',
    j[1], j[2], ago(j[3]), ago(j[4]), '', 'Practice job for the Card Maker']));
}

function removePracticeJobs() {
  const bookings = sheet_('Bookings', BOOKING_HEADERS);
  const keys = readStays_()
    .filter(s => bookings.getRange(s.row, 2).getValue() === 'PRACTICE')
    .map(s => ({ row: s.row, key: s.key }));

  // delete from the bottom up, so row numbers don't shift
  const claims = sheet_('Schedule', SCHEDULE_HEADERS);
  const rows = claims.getDataRange().getValues();
  for (let i = rows.length - 1; i > 0; i--) {
    if (keys.some(k => k.key === rows[i][0])) claims.deleteRow(i + 1);
  }
  keys.reverse().forEach(k => bookings.deleteRow(k.row));
}

/**
 * Removes the test bookings (benji, Lily, T DOG) and their schedule rows.
 * Safe: every deleted row is first copied to a sheet tab called "Deleted tests", so you can paste it back.
 * Run it from the Apps Script editor, then look at View > Logs to see what was removed.
 */
function removeTestRows() {
  const WORDS = ['benji', 'lily', 't dog', '(test)'];
  const bookings = sheet_('Bookings', BOOKING_HEADERS);
  const stays = readStays_().filter(s => {
    const v = bookings.getRange(s.row, 1, 1, 12).getValues()[0];
    const text = (String(v[2]) + ' ' + String(v[6])).toLowerCase();
    return WORDS.some(w => text.indexOf(w) !== -1);
  });
  if (!stays.length) { console.log('No test rows found.'); return; }
  const backup = SpreadsheetApp.getActive().getSheetByName('Deleted tests') || SpreadsheetApp.getActive().insertSheet('Deleted tests');
  const claims = sheet_('Schedule', SCHEDULE_HEADERS), rows = claims.getDataRange().getValues();
  for (let i = rows.length - 1; i > 0; i--) {
    if (stays.some(s => s.key === rows[i][0])) { backup.appendRow(['Schedule row'].concat(rows[i])); claims.deleteRow(i + 1); }
  }
  stays.map(s => s.row).sort((a, b) => b - a).forEach(r => {
    backup.appendRow(['Booking row'].concat(bookings.getRange(r, 1, 1, 12).getValues()[0]));
    console.log('Removed booking row ' + r);
    bookings.deleteRow(r);
  });
  console.log('Done. ' + stays.length + ' test booking(s) removed. Backup is in the "Deleted tests" tab.');
}

/**
 * Sends YOU one sample of each family/sitter email (fake data) so you can see how they look.
 * Run it in the editor. Only goes to the email of the person running it.
 */
function sendTeamSamples() {
  const me = Session.getEffectiveUser().getEmail();
  const url = 'https://parkeri78.github.io/tails-from-home/schedule.html';
  const client = 'Name: Sam Practice\nPhone: 555-555-0101\nEmail: sam@example.com\nAddress: 12 Maple Lane, Suwanee GA\nPets: Biscuit (Beagle)\nNeeds: Overnight Sitting\nDates: Friday, December 18 to Sunday, December 20\nNotes: Biscuit gets one treat at bedtime.';
  [
    ['You are on: Biscuit (Sam)', ['Hi Parker! You are on this job. The client got their yes. 🐾', 'YOUR TIMES\n- Friday, December 18, 6:00 PM to 12:00 AM\n- Saturday, December 19, 6:00 AM to 12:00 AM', 'TEAM\n- Friday, December 18: Parker (6:00 PM to 12:00 AM)\n- Saturday, December 19: Parker (6:00 AM to 12:00 AM), Grace (6:00 PM to 12:00 AM)', 'CLIENT\n' + client, 'To do: text the client to say hi.\nTap the attached file to add this job to your calendar.', url]],
    ['Tomorrow: Biscuit (Sam)', ['Hi Parker! A reminder for tomorrow, Friday, December 18.', 'YOUR TIMES\n- 6:00 PM to 12:00 AM', 'CLIENT\nName: Sam Practice\nPhone: 555-555-0101\nAddress: 12 Maple Lane, Suwanee GA\nPets: Biscuit (Beagle)\nNeeds: Overnight Sitting\nNotes: Biscuit gets one treat at bedtime.', url]],
    ['Help needed: Biscuit (Sam)', ['Grace asks for help with Biscuit (Sam).', 'DAYS THAT NEED SOMEONE\n- Friday, December 18\n- Saturday, December 19', 'To do: open the schedule, tap the stay, then tap Yes.', url]],
    ['Cancelled: Biscuit (Sam)', ['Hi Parker!\nSam cancelled this booking.', 'TIMES THAT ARE NOW OFF\n- Friday, December 18, 6:00 PM to 12:00 AM', url]],
    ['Dates changed: Biscuit (Sam)', ['Hi Parker!\nSam changed the dates for Biscuit. New days were added.', 'NEW DATES\n- Friday, December 18 to Monday, December 21', 'CAN YOU DO THESE DAYS?\n- Monday, December 21', 'To do: open the schedule and tap Yes or No.', url]],
    ['🐾 New booking request: Sam Practice (NEW)', [client.replace('Notes: ', 'Notes: '), url, SpreadsheetApp.getActive().getUrl()]]
  ].forEach(x => sendTeam_({ to: me, subject: x[0], body: x[1].join('\n\n') }));
}
