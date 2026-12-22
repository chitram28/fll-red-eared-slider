/* ============================================================
   FALCON COMMON: the bits all three apps share.
   - Team settings (the helper link and passcode), kept on this device.
   - Talking to the Google Sheet helper (our post office in Google Drive).
   - A storage box inside the browser for photos and brains.
   ============================================================ */
const Falcon = (() => {
  const $ = id => document.getElementById(id);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));

  // ---------- Settings, shared by every Falcon app on this device ----------
  // (The key is still called spotterSettings, so nothing saved by the old app is lost.)
  const DEFAULTS = {secs: 30, brain: 'starter', tmUrl: '', sure: 70, sound: true, email: '', emailGap: 30, sheetUrl: '', code: '',
    tmLabels: [], invasive: {}, groupTypes: {}, taughtLabels: []};
  function loadSettings() {
    try { return {...DEFAULTS, ...JSON.parse(localStorage.getItem('spotterSettings') || '{}')}; } catch (e) { return {...DEFAULTS}; }
  }
  const settings = loadSettings();
  // Change some settings. Another Falcon app open on this device may have saved other settings,
  // so we read the newest copy first and only change the parts we were given.
  function update(patch) {
    const fresh = loadSettings();
    Object.assign(fresh, patch || {});
    try { localStorage.setItem('spotterSettings', JSON.stringify(fresh)); } catch (e) {}
    Object.assign(settings, fresh);
  }
  // When another app on this device changes the settings, we see it too.
  window.addEventListener('storage', e => { if (e.key === 'spotterSettings') Object.assign(settings, loadSettings()); });
  const teamReady = () => !!(settings.sheetUrl && settings.code);

  // ---------- Kinds of result ----------
  // Every checked photo gets a kind: invasive (alarm), animal (something seen that is native, so no alarm;
  // the old app called this "animal", and we keep the word inside the code), none (nothing there) or unsure.
  // It also gets "what": animal or plant.
  const RES = 'Red-eared slider', OTHER = 'Other turtle', NONE = 'No turtle', UNSURE = 'Not sure';
  const kindOf = x => (x.kind && ['invasive', 'animal', 'none', 'unsure'].includes(x.kind)) ? x.kind :
    x.species === RES ? 'invasive' : x.species === OTHER ? 'animal' : x.species === UNSURE ? 'unsure' : x.species === NONE ? 'none' : 'animal';
  const isAnimal = x => kindOf(x) === 'invasive' || kindOf(x) === 'animal';   // "something was seen", plant or animal
  const whatOf = x => x.what === 'plant' ? 'plant' : 'animal';
  // Words for people: "Invasive plant", "Native animal", "Nothing", "Not sure".
  function describe(x) {
    const k = kindOf(x);
    if (k === 'none') return 'Nothing';
    if (k === 'unsure') return 'Not sure';
    return (k === 'invasive' ? 'Invasive ' : 'Native ') + whatOf(x);
  }

  // Each group we teach is an animal, a plant, or nothing (water, rocks, mud), and invasive or native.
  // The team picks these in Falcon Teach. Until they do, we guess from the group's name.
  const NOTHING_NAME = /^\s*(no|not)\b|nothing|empty|background/i;
  const INVASIVE_NAME = /invasive|slider/i;
  const PLANT_NAME = /plant|weed|grass|reed|arundo|hyacinth|thistle|ivy|broom|milfoil|hydrilla|lily|tree|vine|moss|algae|flower|cane|knotweed|tamarisk|iceplant|starthistle/i;
  const has = (o, k) => !!o && Object.prototype.hasOwnProperty.call(o, k);
  function typeOfGroup(label, types) {
    const t = types || settings.groupTypes || {};
    if (has(t, label) && ['animal', 'plant', 'nothing'].includes(t[label])) return t[label];
    if (NOTHING_NAME.test(label)) return 'nothing';
    return PLANT_NAME.test(label) ? 'plant' : 'animal';
  }
  // Is this group invasive? A brain carries its own choices; otherwise we use the ones saved on this device.
  function isInvasiveGroup(label, ticks, types) {
    if (typeOfGroup(label, types) === 'nothing') return false;
    const t = ticks || settings.invasive || {};
    if (has(t, label)) return !!t[label];
    return INVASIVE_NAME.test(label);
  }
  function kindOfGroup(label, ticks, types) {
    if (typeOfGroup(label, types) === 'nothing') return 'none';
    return isInvasiveGroup(label, ticks, types) ? 'invasive' : 'animal';
  }

  // ---------- The Google Sheet helper ----------
  // Questions go as a link (GET). Things to save go as a letter (POST).
  async function ask(action, extra) {
    if (!teamReady()) throw new Error('Set up the team link and code first (Team setup on the home page).');
    const u = new URL(settings.sheetUrl);
    u.searchParams.set('action', action); u.searchParams.set('code', settings.code);
    Object.entries(extra || {}).forEach(([k, v]) => u.searchParams.set(k, v));
    let r;
    try { r = await fetch(u.toString(), {redirect: 'follow'}); }
    catch (e) { throw new Error('Could not reach the Google Sheet helper. Check the internet, and that the helper is deployed for Anyone.'); }
    let d;
    try { d = await r.json(); } catch (e) { throw new Error('The helper did not answer. Is it the new helper (version 2)? See the Team guide.'); }
    if (!d.ok) throw new Error(d.error === 'wrong code' ? 'The passcode does not match the one in the helper.' : 'Helper says: ' + d.error);
    return d;
  }
  // A letter we need an answer to (saving a brain).
  async function send(payload) {
    if (!teamReady()) throw new Error('Set up the team link and code first (Team setup on the home page).');
    const body = JSON.stringify({...payload, code: settings.code});
    let r;
    try { r = await fetch(settings.sheetUrl, {method: 'POST', headers: {'Content-Type': 'text/plain;charset=utf-8'}, body, redirect: 'follow'}); }
    catch (e) { throw new Error('Could not reach the Google Sheet helper. Check the internet.'); }
    let d;
    try { d = await r.json(); } catch (e) { throw new Error('The helper did not answer. Is it the new helper (version 2)? See the Team guide.'); }
    if (!d.ok) throw new Error(d.error === 'wrong code' ? 'The passcode does not match the one in the helper.' : 'Helper says: ' + d.error);
    return d;
  }
  // A letter we don't wait for (each sighting). Works even with old helpers.
  async function post(payload) {
    if (!settings.sheetUrl) return false;
    await fetch(settings.sheetUrl, {method: 'POST', mode: 'no-cors', headers: {'Content-Type': 'text/plain'}, body: JSON.stringify({...payload, code: settings.code})});
    return true;
  }

  // ---------- A storage box inside the browser (IndexedDB) ----------
  let db = null;
  function openBox() {
    if (db) return Promise.resolve(db);
    return new Promise((ok, bad) => {
      const r = indexedDB.open('falconEye', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('kv');
      r.onsuccess = () => { db = r.result; ok(db); }; r.onerror = () => bad(r.error);
    });
  }
  async function boxGet(key) {
    const d = await openBox();
    return new Promise((ok, bad) => { const q = d.transaction('kv').objectStore('kv').get(key); q.onsuccess = () => ok(q.result); q.onerror = () => bad(q.error); });
  }
  async function boxPut(key, value) {
    const d = await openBox();
    return new Promise((ok, bad) => { const t = d.transaction('kv', 'readwrite'); t.objectStore('kv').put(value, key); t.oncomplete = () => ok(); t.onerror = () => bad(t.error); });
  }

  // ---------- Small helpers ----------
  const when = iso => { try { return new Date(iso).toLocaleString([], {month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit'}); } catch (e) { return iso; } };
  function download(name, text) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], {type: 'application/json'}));
    a.download = name; document.body.appendChild(a); a.click(); a.remove();
  }

  return {$, esc, settings, update, teamReady, RES, OTHER, NONE, UNSURE, kindOf, isAnimal, whatOf, describe, NOTHING_NAME, typeOfGroup, isInvasiveGroup, kindOfGroup,
    ask, send, post, boxGet, boxPut, when, download};
})();
