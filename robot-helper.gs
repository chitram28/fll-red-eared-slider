// FALCON HELPER, version 2 (it started as the Turtle Spotter)
// This little program lives inside our Google Sheet. It is the post office
// between our three apps:
//   Falcon Teach  -> saves each brain we teach into the "Brain" folder in Drive.
//   Falcon Eye    -> the robot's camera. It only takes photos and sends them here.
//                    They wait in "Unprocessed Photos", inside the "Sightings" folder.
//   Falcon Hub    -> picks up the newest brain, checks each waiting photo, and sends
//                    back what it saw. We write a row in the "Log" tab, move the photo to
//                    "Processed Photos - Invasive" or "Processed Photos - Native" (both inside
//                    "Sightings"; nothing is deleted), and email an alert for an invasive species.
// Any camera can send photos the same way, like an ESP32 camera board (see the end).
// Nothing happens without our passcode.

// ---- Settings: change these ----
const ALLOWED_EMAILS = ['your.email@example.com']; // only these addresses can get alert emails
// Our passcode is a word our team makes up. Every app must send it, or nothing happens.
// We never write the passcode here, only its hash: a scrambled version that can't be turned back.
// Make the hash with the passcode hash maker in our site's User guide, and paste it between the quotes.
const PASSCODE_HASH = 'paste-the-hash-from-the-user-guide';
const MINUTES_BETWEEN_EMAILS = 30;                 // at most one alert email every 30 minutes
const MAX_EMAILS_PER_DAY = 5;                      // and never more than 5 a day
const MAX_ROWS_PER_DAY = 3000;                     // a photo every 30 seconds for a whole day is about 2,880
const MAX_UPLOADS_PER_DAY = 3000;                  // photos the cameras may send each day
const MAX_BRAINS_PER_DAY = 30;                     // brains saved from Falcon Teach each day
// Our Drive folders. Paste each folder's id between the quotes: it is the long code at the end of the
// folder's web address (drive.google.com/drive/folders/THE-ID). Leave one empty and the helper makes it for us.
const BRAIN_FOLDER_ID = '';                        // Falcon Teach saves brains here; Falcon Hub picks the newest
const SIGHTINGS_FOLDER_ID = '';                    // holds the three photo folders below
// Inside the Sightings folder the helper uses three folders (it makes any that are missing):
// "Unprocessed Photos" (waiting to be checked), "Processed Photos - Invasive" and "Processed Photos - Native".
const FOLDER_NAME = 'Falcon Eye team files';       // only made if a folder id above is empty

// Press Run on this one once after pasting. Google asks us to allow the Sheet, Drive and email.
function setup() {
  logTab();
  const f = folders();
  Logger.log('Ready. Brain folder: ' + f.brains.getName() + '. Sightings folder: ' + f.photos.getName() + ', with ' + f.incoming.getName() + ', ' + f.invasive.getName() + ' and ' + f.native.getName() + ' inside.');
}

// ---------- Things sent to us (photos, results, brains) ----------
function doPost(e) {
  let d;
  try { d = JSON.parse(e.postData.contents); } catch (err) { return answer({ok: false, error: 'not readable'}); }

  // 0. Wrong passcode? Ignore it. This stops strangers who find the link.
  if (!passcodeOk(d.code)) return answer({ok: false, error: 'wrong code'});

  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const memory = newDay();
    if (d.action === 'photo') return answer(savePhoto(d, memory));     // from Falcon Eye or any camera
    if (d.action === 'result') return answer(saveResult(d, memory));   // from Falcon Hub
    if (d.action === 'saveBrain') return answer(saveBrain(d, memory)); // from Falcon Teach
    return answer(saveSighting(d, memory)); // old phones (the one-page app) send their own results
  } catch (err) {
    return answer({ok: false, error: String(err.message || err).slice(0, 200)});
  } finally {
    lock.releaseLock();
  }
}

// ---------- Questions for us ----------
function doGet(e) {
  const p = (e && e.parameter) || {};
  if (!passcodeOk(p.code)) return answer({ok: false, error: 'wrong code'});
  try {
    if (p.action === 'hello') return answer({ok: true, sheet: SpreadsheetApp.getActiveSpreadsheet().getName()});
    if (p.action === 'incoming') return answer(listIncoming(Number(p.limit) || 10));
    if (p.action === 'sightings') return answer(listSightings(Number(p.limit) || 500));
    if (p.action === 'brains') return answer(listBrains());
    if (p.action === 'brain') return answer(readOurFile(p.id, ['brains']));
    if (p.action === 'photo') return answer(readOurFile(p.id, ['incoming', 'invasive', 'native', 'photos']));
    return answer({ok: false, error: 'unknown question'});
  } catch (err) {
    return answer({ok: false, error: String(err.message || err).slice(0, 200)});
  }
}

// Scramble what the app sent the same way, and compare the two hashes.
function passcodeOk(code) {
  if (typeof code !== 'string' || !code) return false;
  const bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, code, Utilities.Charset.UTF_8);
  const hash = bytes.map(b => ('0' + (b & 255).toString(16)).slice(-2)).join('');
  return hash === String(PASSCODE_HASH).trim().toLowerCase();
}

function answer(x) {
  return ContentService.createTextOutput(JSON.stringify(x)).setMimeType(ContentService.MimeType.JSON);
}

// Counters start again every day.
function newDay() {
  const memory = PropertiesService.getScriptProperties();
  const today = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd');
  if (memory.getProperty('day') !== today) {
    memory.setProperties({day: today, rowsToday: '0', emailsToday: '0', uploadsToday: '0', brainsToday: '0'});
  }
  return memory;
}
function count(memory, key) { return Number(memory.getProperty(key) || 0); }
function bump(memory, key) { memory.setProperty(key, String(count(memory, key) + 1)); }

// ---------- Our Drive folders ----------
const INCOMING_NAME = 'Unprocessed Photos', INVASIVE_NAME = 'Processed Photos - Invasive', NATIVE_NAME = 'Processed Photos - Native';
function folders() {
  const memory = PropertiesService.getScriptProperties();
  const byId = id => { try { const f = DriveApp.getFolderById(id); return f.isTrashed() ? null : f; } catch (e) { return null; } };
  const open = key => { const id = memory.getProperty(key); return id ? byId(id) : null; };
  // A folder id from the settings at the top. If it is set but can't be opened, stop: never fall back to another folder.
  const given = (id, what) => {
    if (!id) return null;
    const f = byId(id);
    if (!f) throw new Error('Cannot open the ' + what + ' folder. Check its id at the top of the helper, and that this Google account can edit it.');
    return f;
  };
  let brains = given(BRAIN_FOLDER_ID, 'Brain'), photos = given(SIGHTINGS_FOLDER_ID, 'Sightings');
  let top = null;
  if (!brains || !photos) {
    top = open('topFolder');
    if (!top) { top = DriveApp.createFolder(FOLDER_NAME); memory.setProperty('topFolder', top.getId()); }
  }
  // Use the folder we made before, or one with this name that the team made, or make it now.
  const sub = (parent, key, name) => {
    let f = open(key);
    if (!f) { const same = parent.getFoldersByName(name); f = same.hasNext() ? same.next() : parent.createFolder(name); memory.setProperty(key, f.getId()); }
    return f;
  };
  brains = brains || sub(top, 'brainFolder', 'Brain');
  photos = photos || sub(top, 'sightingsFolder', 'Sightings');
  // Inside the Sightings folder: photos waiting to be checked, and kept photos of invasive species.
  const incoming = sub(photos, 'incomingFolder:' + photos.getId(), INCOMING_NAME);
  if (incoming.getName() !== INCOMING_NAME) incoming.setName(INCOMING_NAME);   // an older helper called it "Photos"
  const invasive = sub(photos, 'invasiveFolder:' + photos.getId(), INVASIVE_NAME);
  const native = sub(photos, 'nativeFolder:' + photos.getId(), NATIVE_NAME);
  return {top: top, brains: brains, incoming: incoming, photos: photos, invasive: invasive, native: native};
}
// Is this file directly inside one of our folders? We never touch anything else in this Drive.
function ourFile(id, which) {
  if (!id) return null;
  const f = folders();
  let file;
  try { file = DriveApp.getFileById(String(id)); } catch (e) { return null; }
  if (file.isTrashed()) return null;
  const parents = file.getParents();
  while (parents.hasNext()) {
    const pid = parents.next().getId();
    for (let i = 0; i < which.length; i++) {
      if (f[which[i]].getId() !== pid) continue;
      // Only our own kind of file: photos are JPEGs and brains are JSON. Anything else in these folders, like a Sheet, is left alone.
      const want = which[i] === 'brains' ? 'application/json' : 'image/jpeg';
      if (file.getMimeType() !== want) return null;
      return {file: file, folder: which[i], folders: f};
    }
  }
  return null;
}
function meta(file) { try { return JSON.parse(file.getDescription() || '{}'); } catch (e) { return {}; } }
const clean = (s, n) => String(s == null ? '' : s).replace(/[^\w .,:'()-]/g, '').slice(0, n).trim();

// ---------- 1. PHOTOS: a camera sends one picture ----------
// {action: 'photo', code, jpeg: base64 JPEG, camera: 'Robot phone', lat, lon, date, time}
function savePhoto(d, memory) {
  if (count(memory, 'uploadsToday') >= MAX_UPLOADS_PER_DAY) return {ok: false, error: 'full for today'};
  if (typeof d.jpeg !== 'string' || d.jpeg.length < 100 || d.jpeg.length > 400000) return {ok: false, error: 'no photo, or it is too big'};
  const now = new Date(), tz = Session.getScriptTimeZone();
  const lat = Number(d.lat), lon = Number(d.lon), hasPlace = d.lat !== '' && d.lat != null && isFinite(lat) && isFinite(lon);
  const info = {camera: clean(d.camera || 'Camera', 30) || 'Camera',
    date: clean(d.date, 10) || Utilities.formatDate(now, tz, 'yyyy-MM-dd'), time: clean(d.time, 12) || Utilities.formatDate(now, tz, 'HH:mm:ss'),
    lat: hasPlace ? lat : '', lon: hasPlace ? lon : ''};
  const blob = Utilities.newBlob(Utilities.base64Decode(d.jpeg), 'image/jpeg', info.date + ' ' + info.time.replace(/:/g, '.') + ' ' + info.camera + '.jpg');
  const file = folders().incoming.createFile(blob);
  file.setDescription(JSON.stringify(info));
  bump(memory, 'uploadsToday');
  return {ok: true, id: file.getId()};
}

// Falcon Hub asks: which photos are waiting? Oldest first.
function listIncoming(limit) {
  const it = folders().incoming.getFiles(), list = [];
  while (it.hasNext()) { const f = it.next(); if (f.isTrashed()) continue; list.push({id: f.getId(), sent: f.getDateCreated().toISOString(), ...meta(f)}); }
  list.sort((a, b) => a.sent < b.sent ? -1 : 1);
  return {ok: true, photos: list.slice(0, Math.max(1, Math.min(50, limit))), waiting: list.length};
}

// ---------- 2. RESULTS: Falcon Hub says what was in a photo ----------
// {action: 'result', code, photo: id, species, kind, what (animal or plant), confidence, brain, email}
function saveResult(d, memory) {
  const found = ourFile(d.photo, ['incoming']);
  if (!found) return {ok: false, error: 'already checked'};   // another Falcon Hub got to it first
  const info = meta(found.file);
  // kind: invasive, animal (seen and native; the old app's word), none or unsure. what: animal or plant.
  const kind = ['invasive', 'animal', 'none', 'unsure'].indexOf(d.kind) !== -1 ? d.kind : 'unsure';
  const what = (kind === 'invasive' || kind === 'animal') ? (d.what === 'plant' ? 'plant' : 'animal') : '';
  let photoId = '';
  // Nothing is deleted: invasive photos move to "Processed Photos - Invasive", and all the others
  // (native animals and plants, and photos with nothing in them) move to "Processed Photos - Native".
  found.file.moveTo(kind === 'invasive' ? found.folders.invasive : found.folders.native);
  photoId = found.file.getId();
  return writeRow({date: info.date, time: info.time, lat: info.lat, lon: info.lon, camera: info.camera,
    species: d.species, kind: kind, what: what, confidence: d.confidence, brain: d.brain, email: d.email}, memory, photoId, photoId ? found.file : null);
}

// Old phones (the one-page app) checked photos themselves and sent the answer.
function saveSighting(d, memory) {
  let kind = d.kind;
  if (d.invasive === true || d.species === 'Red-eared slider') kind = 'invasive';
  else if (['invasive', 'animal', 'none', 'unsure'].indexOf(kind) === -1) kind = d.species === 'Not sure' ? 'unsure' : d.species === 'No turtle' ? 'none' : 'animal';
  const lat = Number(d.lat), lon = Number(d.lon), hasPlace = d.lat !== '' && d.lat != null && isFinite(lat) && isFinite(lon);
  return writeRow({date: d.date, time: d.time, lat: hasPlace ? lat : '', lon: hasPlace ? lon : '', camera: 'Old app',
    species: d.species, kind: kind, what: (kind === 'invasive' || kind === 'animal') ? 'animal' : '', confidence: d.confidence, brain: d.brain, email: d.email, photo: d.photo}, memory, '', null);
}

// ---------- 3. LOG: one row per photo, and the alert email ----------
const HEADER = ['Date', 'Time', 'Latitude', 'Longitude', 'Species', 'Confidence %', 'Brain', 'Map', 'Email sent', 'Kind', 'Photo', 'Camera', 'Plant or animal'];
function logTab() {
  const book = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = book.getSheetByName('Log') || book.insertSheet('Log');
  if (sheet.getLastRow() === 0) sheet.appendRow(HEADER);
  else if (sheet.getLastColumn() < HEADER.length) sheet.getRange(1, 1, 1, HEADER.length).setValues([HEADER]); // older sheets had 9 columns
  return sheet;
}
function writeRow(r, memory, photoId, photoFile) {
  // Too many rows today? Stop writing until tomorrow.
  if (count(memory, 'rowsToday') >= MAX_ROWS_PER_DAY) return {ok: false, error: 'full for today'};
  bump(memory, 'rowsToday');
  const map = r.lat !== '' ? 'https://www.google.com/maps?q=' + r.lat + ',' + r.lon : '';
  const name = String(r.species || 'invasive species').slice(0, 60);

  // Invasive species? Send the alert email, but only if the limits allow it.
  let emailed = 'No';
  const emailsToday = count(memory, 'emailsToday');
  const waitedLongEnough = Date.now() - count(memory, 'lastEmail') >= MINUTES_BETWEEN_EMAILS * 60000;
  if (r.kind === 'invasive' && r.email && ALLOWED_EMAILS.indexOf(r.email) !== -1 && waitedLongEnough && emailsToday < MAX_EMAILS_PER_DAY) {
    const body =
      'Our robot spotted an invasive ' + (r.what || 'species') + ': ' + name + '!\n\n' +
      'When: ' + r.date + ' ' + r.time + '\n' +
      'Where: ' + (map || 'no location yet') + '\n' +
      'Camera: ' + r.camera + '\n' +
      'How sure: ' + r.confidence + '%\n' +
      'Brain: ' + r.brain + '\n\n' +
      'See every sighting in Falcon Hub or the Google Sheet. We send at most ' + MAX_EMAILS_PER_DAY + ' emails a day.';
    const options = {};
    if (photoFile) options.attachments = [photoFile.getBlob()];
    else if (typeof r.photo === 'string' && r.photo) options.attachments = [Utilities.newBlob(Utilities.base64Decode(r.photo), 'image/jpeg', 'sighting.jpg')];
    MailApp.sendEmail(r.email, name + ' spotted!', body, options);
    memory.setProperties({emailsToday: String(emailsToday + 1), lastEmail: String(Date.now())});
    emailed = 'Yes';
  }
  logTab().appendRow([r.date, r.time, r.lat, r.lon, name, r.confidence, String(r.brain || '').slice(0, 60), map, emailed, r.kind, photoId, r.camera, r.what || '']);
  return {ok: true, emailed: emailed, photo: photoId};
}

// Falcon Hub asks for the newest rows, newest first.
function listSightings(limit) {
  limit = Math.max(1, Math.min(3000, limit));
  const sheet = logTab();
  const last = sheet.getLastRow();
  if (last < 2) return {ok: true, sightings: [], total: 0};
  const n = Math.min(limit, last - 1);
  const range = sheet.getRange(last - n + 1, 1, n, HEADER.length);
  const shown = range.getDisplayValues(), values = range.getValues();
  const tz = Session.getScriptTimeZone();
  // Google Sheets turns "2026-12-21" into a date, so we write it back the same way for the apps.
  const day = (v, s) => v instanceof Date ? Utilities.formatDate(v, tz, 'yyyy-MM-dd') : s;
  const out = shown.map((r, i) => ({
    date: day(values[i][0], r[0]), time: r[1], lat: r[2], lon: r[3], species: r[4], confidence: r[5], brain: r[6],
    emailed: r[8], kind: r[9], photo: r[10], camera: r[11], what: r[12]
  })).reverse();
  return {ok: true, sightings: out, total: last - 1};
}

// ---------- 4. BRAINS: Falcon Teach saves them, Falcon Hub picks them up ----------
// A brain is what Falcon Teach learned: a small file. Its teaching photos go in a second, bigger file.
function saveBrain(d, memory) {
  if (count(memory, 'brainsToday') >= MAX_BRAINS_PER_DAY) return {ok: false, error: 'Too many brains saved today. Try again tomorrow.'};
  if (typeof d.brain !== 'string' || d.brain.length > 3000000 || (d.photos && d.photos.length > 40000000)) return {ok: false, error: 'The brain is too big.'};
  let brain;
  try { brain = JSON.parse(d.brain); } catch (e) { return {ok: false, error: 'The brain is damaged.'}; }
  if (!brain || brain.app !== 'falcon-eye-brain' || !brain.head || !Array.isArray(brain.labels)) return {ok: false, error: 'That is not a Falcon brain.'};
  const name = clean(d.name || brain.name || 'Our brain', 40) || 'Our brain';
  const stamp = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd HH.mm');
  const f = folders();
  let photosId = '';
  if (d.photos) photosId = f.brains.createFile(Utilities.newBlob(d.photos, 'application/json', name + ' ' + stamp + ' (teaching photos).json')).getId();
  const file = f.brains.createFile(Utilities.newBlob(d.brain, 'application/json', name + ' ' + stamp + '.brain.json'));
  const invasive = brain.labels.filter(l => brain.invasive && brain.invasive[l]);
  file.setDescription(JSON.stringify({name: name, labels: brain.labels.slice(0, 20), invasive: invasive.slice(0, 20), photos: photosId, score: String(brain.score || '').slice(0, 60)}));
  bump(memory, 'brainsToday');
  return {ok: true, id: file.getId(), name: name};
}
function listBrains() {
  const it = folders().brains.getFiles(), list = [];
  while (it.hasNext()) {
    const f = it.next();
    if (f.isTrashed() || !/\.brain\.json$/.test(f.getName())) continue;
    const m = meta(f);
    list.push({id: f.getId(), name: m.name || f.getName().replace(/\.brain\.json$/, ''), saved: f.getDateCreated().toISOString(),
      labels: m.labels || [], invasive: m.invasive || [], photos: m.photos || '', score: m.score || ''});
  }
  list.sort((a, b) => b.saved < a.saved ? -1 : 1);
  return {ok: true, brains: list.slice(0, 50)};
}

// Only files inside our own folders can be read, never anything else in this Drive.
function readOurFile(id, which) {
  const found = ourFile(id, which);
  if (!found) return {ok: false, error: 'not one of our files'};
  const blob = found.file.getBlob();
  if (which.indexOf('brains') === -1) return {ok: true, photo: 'data:image/jpeg;base64,' + Utilities.base64Encode(blob.getBytes()), ...meta(found.file)};
  return {ok: true, text: blob.getDataAsString()};
}

// ---------- For other cameras, like an ESP32 camera board ("Falcon Eye++") ----------
// Send an HTTPS POST to this web app's /exec link, with this text as the body:
//   {"action":"photo","code":"<our passcode>","camera":"ESP32 pond 1","lat":37.35,"lon":-121.95,"jpeg":"<the JPEG as base64>"}
// Keep the JPEG under about 250 KB (640 x 480 is plenty). Google answers with a redirect;
// the photo is already saved when the redirect comes, so the camera does not need to follow it.
