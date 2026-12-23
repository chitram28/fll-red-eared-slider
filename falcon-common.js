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
    tmLabels: [], invasive: {}, groupTypes: {}, taughtLabels: [], mode: ''};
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
  // Where the three apps keep things: 'device' (inside this browser) or 'drive' (the team's Google Drive, through the helper).
  // Old settings with a helper link count as Drive.
  const mode = () => settings.mode === 'device' || settings.mode === 'drive' ? settings.mode : (settings.sheetUrl ? 'drive' : 'device');
  const onDevice = () => mode() === 'device';
  const teamReady = () => onDevice() || !!(settings.sheetUrl && settings.code);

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
    if (onDevice()) return here.ask(action, extra || {});
    if (!teamReady()) throw new Error('Add the helper link and passcode on the home page first.');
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
    if (onDevice()) return here.send(payload);
    if (!teamReady()) throw new Error('Add the helper link and passcode on the home page first.');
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

  // Change a value in one step, so two Falcon apps open at once can't undo each other's change.
  async function boxUpdate(key, fn) {
    const d = await openBox();
    return new Promise((ok, bad) => {
      const t = d.transaction('kv', 'readwrite'), st = t.objectStore('kv'), q = st.get(key);
      let out;
      q.onsuccess = () => { out = fn(q.result); st.put(out, key); };
      t.oncomplete = () => ok(out); t.onerror = () => bad(t.error);
    });
  }

  // ---------- "This device only": the helper's jobs, done inside this browser ----------
  // Falcon Teach, Eye and Hub open in the same browser share brains, photos and sightings here.
  // Nothing leaves the device, so there are no alert emails.
  const MAX_WAITING = 300, MAX_KEPT_PHOTOS = 500, MAX_ROWS = 5000;
  let nextId = 0;
  const newId = () => 'dev-' + Date.now().toString(36) + '-' + (nextId++) + Math.random().toString(36).slice(2, 6);
  const today = () => new Date().toLocaleDateString('en-CA');
  const nowTime = () => new Date().toLocaleTimeString([], {hour: '2-digit', minute: '2-digit', second: '2-digit'});
  const here = {
    async ask(action, p) {
      if (action === 'hello') return {ok: true, sheet: 'this device'};
      if (action === 'brains') return {ok: true, brains: ((await boxGet('dev:brains')) || []).slice().reverse()};
      if (action === 'brain') { const t = await boxGet('dev:file:' + p.id); if (typeof t !== 'string') throw new Error('That brain is not on this device.'); return {ok: true, text: t}; }
      if (action === 'incoming') {
        const list = (await boxGet('dev:incoming')) || [];
        return {ok: true, photos: list.slice(0, Math.max(1, Math.min(50, +p.limit || 10))), waiting: list.length};
      }
      if (action === 'photo') {
        const ph = await boxGet('dev:photo:' + p.id); if (!ph) throw new Error('Photo not found.');
        return {ok: true, photo: 'data:image/jpeg;base64,' + ph};
      }
      if (action === 'sightings') {
        const rows = (await boxGet('dev:sightings')) || [];
        return {ok: true, sightings: rows.slice(-(+p.limit || 500)).reverse(), total: rows.length};
      }
      throw new Error('unknown question');
    },
    async send(d) {
      if (d.action === 'saveBrain') {
        const b = JSON.parse(d.brain), id = newId(), photosId = d.photos ? newId() : '';
        await boxPut('dev:file:' + id, d.brain);
        if (photosId) await boxPut('dev:file:' + photosId, d.photos);
        const name = String(d.name || b.name || 'Our brain').slice(0, 40);
        await boxUpdate('dev:brains', l => (l || []).concat([{id, name, saved: new Date().toISOString(), labels: b.labels || [],
          invasive: (b.labels || []).filter(x => (b.invasive || {})[x]), photos: photosId, score: String(b.score || '')}]));
        return {ok: true, id, name};
      }
      if (d.action === 'photo') {
        if (typeof d.jpeg !== 'string' || d.jpeg.length < 100) throw new Error('No photo.');
        const id = newId();
        await boxPut('dev:photo:' + id, d.jpeg);
        let dropped = [];
        await boxUpdate('dev:incoming', l => {
          l = (l || []).concat([{id, sent: new Date().toISOString(), camera: String(d.camera || 'Camera').slice(0, 30), date: d.date || today(), time: d.time || nowTime(), lat: d.lat ?? '', lon: d.lon ?? ''}]);
          if (l.length > MAX_WAITING) dropped = l.splice(0, l.length - MAX_WAITING);   // full: the oldest go
          return l;
        });
        for (const x of dropped) await boxPut('dev:photo:' + x.id, null);
        return {ok: true, id};
      }
      if (d.action === 'result') {
        let info = null;
        await boxUpdate('dev:incoming', l => { l = l || []; const i = l.findIndex(x => x.id === d.photo); if (i >= 0) info = l.splice(i, 1)[0]; return l; });
        if (!info) throw new Error('already checked');
        const kind = ['invasive', 'animal', 'none', 'unsure'].includes(d.kind) ? d.kind : 'unsure';
        const keep = kind === 'invasive' || kind === 'animal';
        if (!keep) await boxPut('dev:photo:' + d.photo, null);   // empty photos are thrown away
        let old = [];
        await boxUpdate('dev:sightings', rows => {
          rows = (rows || []).concat([{date: info.date, time: info.time, lat: info.lat, lon: info.lon, species: String(d.species || '').slice(0, 60),
            confidence: d.confidence, brain: String(d.brain || '').slice(0, 60), emailed: 'no', kind, what: keep ? (d.what === 'plant' ? 'plant' : 'animal') : '', photo: keep ? d.photo : '', camera: info.camera}]);
          if (rows.length > MAX_ROWS) rows.splice(0, rows.length - MAX_ROWS);
          const kept = rows.filter(r => r.photo);
          if (kept.length > MAX_KEPT_PHOTOS) kept.slice(0, kept.length - MAX_KEPT_PHOTOS).forEach(r => { old.push(r.photo); r.photo = ''; });
          return rows;
        });
        for (const id of old) await boxPut('dev:photo:' + id, null);
        return {ok: true, emailed: 'no', photo: keep ? d.photo : ''};
      }
      throw new Error('unknown letter');
    }
  };

  // ---------- Small helpers ----------
  const when = iso => { try { return new Date(iso).toLocaleString([], {month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit'}); } catch (e) { return iso; } };
  function download(name, text) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], {type: 'application/json'}));
    a.download = name; document.body.appendChild(a); a.click(); a.remove();
  }

  return {$, esc, settings, update, mode, onDevice, teamReady, RES, OTHER, NONE, UNSURE, kindOf, isAnimal, whatOf, describe, NOTHING_NAME, typeOfGroup, isInvasiveGroup, kindOfGroup,
    ask, send, post, boxGet, boxPut, boxUpdate, when, download};
})();
