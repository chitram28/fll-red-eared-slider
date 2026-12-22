// FALCON EYE HELPER (it started as the Turtle Spotter)
// This little program lives inside a Google Sheet.
// The robot's phone sends it each result. It writes a row in the sheet,
// and when the robot sees an invasive species (like a red-eared slider) it sends an email with the place.

// ---- Settings: change these ----
const ALLOWED_EMAILS = ['your.email@example.com']; // only these addresses can get alert emails
const TEAM_CODE = 'pick-a-secret-word';            // the phone must send this word, or nothing happens
const MINUTES_BETWEEN_EMAILS = 30;                 // at most one alert email every 30 minutes
const MAX_EMAILS_PER_DAY = 5;                      // and never more than 5 a day
const MAX_ROWS_PER_DAY = 3000;                     // a photo every 30 seconds for a whole day is about 2,880

function doPost(e) {
  const d = JSON.parse(e.postData.contents);

  // 0. Wrong team code? Ignore it. This stops strangers who find the link.
  if (d.code !== TEAM_CODE) return ContentService.createTextOutput('wrong code');

  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const memory = PropertiesService.getScriptProperties();
    const today = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd');
    if (memory.getProperty('day') !== today) {
      memory.setProperties({day: today, rowsToday: '0', emailsToday: '0'});
    }

    // 1. Too many rows today? Stop writing until tomorrow.
    const rowsToday = Number(memory.getProperty('rowsToday'));
    if (rowsToday >= MAX_ROWS_PER_DAY) return ContentService.createTextOutput('full for today');
    memory.setProperty('rowsToday', String(rowsToday + 1));

    // 2. Find the "Log" tab, or make it the first time, and write one row.
    const book = SpreadsheetApp.getActiveSpreadsheet();
    const sheet = book.getSheetByName('Log') || book.insertSheet('Log');
    if (sheet.getLastRow() === 0) {
      sheet.appendRow(['Date', 'Time', 'Latitude', 'Longitude', 'Species', 'Confidence %', 'Brain', 'Map', 'Email sent']);
    }
    const map = d.lat ? 'https://www.google.com/maps?q=' + d.lat + ',' + d.lon : '';

    // 3. Invasive species? Send the alert email, but only if the limits allow it.
    //    The phone marks a sighting as invasive. Old phones only send the name 'Red-eared slider'.
    const invasive = d.invasive === true || d.species === 'Red-eared slider';
    const name = String(d.species || 'invasive species').slice(0, 60);
    let emailed = 'no';
    const emailsToday = Number(memory.getProperty('emailsToday'));
    const lastEmail = Number(memory.getProperty('lastEmail') || 0);
    const waitedLongEnough = Date.now() - lastEmail >= MINUTES_BETWEEN_EMAILS * 60000;
    if (invasive && d.email && ALLOWED_EMAILS.indexOf(d.email) !== -1 &&
        waitedLongEnough && emailsToday < MAX_EMAILS_PER_DAY) {
      const body =
        'Our robot spotted an invasive species: ' + name + '!\n\n' +
        'When: ' + d.date + ' ' + d.time + '\n' +
        'Where: ' + (map || 'no location yet') + '\n' +
        'How sure: ' + d.confidence + '%\n' +
        'Brain: ' + d.brain + '\n\n' +
        'More sightings may be in the Google Sheet. We send at most ' + MAX_EMAILS_PER_DAY + ' emails a day.';
      const options = {};
      if (d.photo) {
        options.attachments = [Utilities.newBlob(Utilities.base64Decode(d.photo), 'image/jpeg', 'sighting.jpg')];
      }
      MailApp.sendEmail(d.email, name + ' spotted!', body, options);
      memory.setProperties({emailsToday: String(emailsToday + 1), lastEmail: String(Date.now())});
      emailed = 'yes';
    }

    sheet.appendRow([d.date, d.time, d.lat || '', d.lon || '', d.species, d.confidence, d.brain, map, emailed]);
  } finally {
    lock.releaseLock();
  }
  return ContentService.createTextOutput('ok');
}
