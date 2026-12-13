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
