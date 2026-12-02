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
