/* ============================================================
   FALCON BRAIN: how a picture becomes an answer.
   Used by Falcon Teach (to teach and quiz) and Falcon Hub (to check the robot's photos).
   Needs tf.min.js (TensorFlow.js) and falcon-common.js first.

   Starter brain: a ready-made AI model (MobileNet) that knows 1,000
   everyday things, including several kinds of turtle.
   Taught brain: the starter brain turns each photo into 1,024 numbers
   (a "fingerprint"). A tiny new brain, the "head", learns which
   fingerprints belong to which of our groups. This is transfer learning.
   ============================================================ */
const FalconBrain = (() => {
  const {RES, OTHER, NONE, UNSURE, kindOfGroup, typeOfGroup} = Falcon;

  // ---------- Pictures ----------
  const sizeOf = src => [src.videoWidth || src.naturalWidth || src.width, src.videoHeight || src.naturalHeight || src.height];
  // The middle square of any picture, shrunk to 224 x 224, the size the brain wants.
  function square224(src) {
    const [w, h] = sizeOf(src), s = Math.min(w, h);
    const c = document.createElement('canvas'); c.width = c.height = 224;
    c.getContext('2d').drawImage(src, (w - s) / 2, (h - s) / 2, s, s, 0, 0, 224, 224);
    return c;
  }
  // A small JPEG copy, for emails, logbooks and thumbnails.
  function smallJpeg(src, size, quality) {
    const [w, h] = sizeOf(src), k = Math.min(1, size / Math.max(w, h));
    const c = document.createElement('canvas'); c.width = Math.round(w * k); c.height = Math.round(h * k);
    c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', quality);
  }
  // Share of bright red pixels, like the red stripe behind a slider's eye. We look at the whole picture.
  function redShare(src) {
    const [w, h] = sizeOf(src), k = Math.min(1, 400 / Math.max(w, h));
    const c = document.createElement('canvas'); c.width = Math.round(w * k); c.height = Math.round(h * k);
    c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
    const px = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    let red = 0;
    for (let i = 0; i < px.length; i += 4) { const r = px[i], g = px[i + 1], b = px[i + 2]; if (r > 140 && r > g * 1.6 && r > b * 1.6) red++; }
    return red / (c.width * c.height);
  }
  function fileToImage(f) {
    return new Promise((ok, bad) => { const url = URL.createObjectURL(f), im = new Image(); im.onload = () => ok(im); im.onerror = () => bad(new Error('not a picture')); im.src = url; });
  }
  // Turn a picture into numbers between -1 and 1, the way these brains learned.
  const toNumbers = pic => tf.tidy(() => tf.browser.fromPixels(pic).toFloat().div(127.5).sub(1).expandDims());

  // ---------- Starter brain ----------
  // Numbers you can change and test:
  const TURTLE_MIN = 0.15;       // starter brain must be at least 15% sure it's a turtle
  const RED_SHARE_MIN = 0.0008;  // at least 0.08% of the picture must be bright red (the stripe is small!)
  // In the starter brain's list of 1,000 things, spots 33 to 37 are turtles: loggerhead, leatherback, mud turtle, terrapin, box turtle.
  const TURTLE_SPOTS = [33, 34, 35, 36, 37];
  let starter = null, starterLoading = null, featureEye = null;

  // The starter brain's numbers are stored as text files. Fetch them and turn them back into numbers.
  async function loadStarter() {
    const m = await (await fetch('starter-brain/model.json')).json();
    let text = '';
    for (const name of m.chunks) text += await (await fetch('starter-brain/' + name)).text();
    const raw = atob(text), bytes = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
    return tf.loadLayersModel(tf.io.fromMemory({modelTopology: m.modelTopology, weightSpecs: m.weightSpecs, weightData: bytes.buffer}));
  }
  async function getStarter() {
    if (starter) return starter;
    if (!starterLoading) starterLoading = loadStarter().then(m => (starter = m)).catch(e => { starterLoading = null; throw e; });
    return starterLoading;
  }
  const starterReady = () => !!starter;
  async function askStarter(pic, src) {
    const m = await getStarter();
    const scores = await tf.tidy(() => m.predict(toNumbers(pic))).data();
    const turtle = TURTLE_SPOTS.reduce((sum, i) => sum + scores[i], 0);
    const red = redShare(src);
    const why = 'Turtle score ' + Math.round(turtle * 100) + '% (needs ' + TURTLE_MIN * 100 + '%). Red pixels ' + (red * 100).toFixed(2) + '% (needs ' + (RED_SHARE_MIN * 100).toFixed(2) + '%).';
    if (turtle < TURTLE_MIN) return {species: NONE, kind: 'none', what: '', sure: 1 - turtle, why};
    if (red >= RED_SHARE_MIN) return {species: RES, kind: 'invasive', what: 'animal', sure: turtle, why};
    return {species: OTHER, kind: 'animal', what: 'animal', sure: turtle, why};
  }

  // ---------- Fingerprints ----------
  // The starter brain, cut off just before its last layer, gives the fingerprint.
  async function getFeatureEye() {
    if (!featureEye) { const m = await getStarter(); featureEye = tf.model({inputs: m.inputs, outputs: m.getLayer('global_average_pooling2d_1').output}); }
    return featureEye;
  }
  // For teaching we also take the mirror image: a free extra example.
  async function fingerprints(pic, withMirror) {
    const eye = await getFeatureEye();
    const x = toNumbers(pic);
    const a = eye.predict(x), emb = new Float32Array(await a.data()); a.dispose();
    let flip = null;
    if (withMirror) { const m = tf.reverse(x, 2), b = eye.predict(m); flip = new Float32Array(await b.data()); m.dispose(); b.dispose(); }
    x.dispose();
    return {emb, flip};
  }

  // ---------- The head: the tiny brain we teach ----------
  function makeHead(n) {
    const h = tf.sequential();
    h.add(tf.layers.dense({inputShape: [1024], units: 64, activation: 'relu'}));
    h.add(tf.layers.dropout({rate: 0.2}));
    h.add(tf.layers.dense({units: n, activation: 'softmax'}));
    h.compile({optimizer: tf.train.adam(0.001), loss: 'categoricalCrossentropy', metrics: ['accuracy']});
    return h;
  }
  async function fitHead(examples, n, epochs, onEpoch) {
    const h = makeHead(n);
    const xs = tf.tensor2d(examples.map(e => Array.from(e.x)), [examples.length, 1024]);
    const ys = tf.oneHot(tf.tensor1d(examples.map(e => e.y), 'int32'), n).toFloat();
    await h.fit(xs, ys, {epochs, batchSize: 16, shuffle: true, callbacks: {onEpochEnd: async ep => { onEpoch && onEpoch(ep + 1); await tf.nextFrame(); }}});
    xs.dispose(); ys.dispose();
    return h;
  }
  const scoresOf = (h, emb) => tf.tidy(() => Array.from(h.predict(tf.tensor2d([Array.from(emb)], [1, 1024])).dataSync()));

  // Teach: hide every 5th photo, learn from the rest, quiz the brain on the hidden ones (the test score).
  // Then learn again from every photo, so the real brain knows as much as possible.
  async function teach(groups, onProgress) {
    const ready = groups.filter(g => g.photos.length > 0), names = ready.map(g => g.name), n = names.length, EPOCHS = 30;
    const learn = [], quiz = [];
    ready.forEach((g, y) => g.photos.forEach((ph, i) => {
      if (i % 5 === 4) quiz.push({x: ph.emb, y});
      else { learn.push({x: ph.emb, y}); if (ph.flip) learn.push({x: ph.flip, y}); }
    }));
    const test = await fitHead(learn, n, EPOCHS, ep => onProgress && onProgress(ep / EPOCHS * 50, 'Learning (test round)... ' + ep + ' of ' + EPOCHS));
    const right = names.map(() => 0), seen = names.map(() => 0);
    quiz.forEach(q => { const s = scoresOf(test, q.x); let best = 0; s.forEach((v, i) => { if (v > s[best]) best = i; }); seen[q.y]++; if (best === q.y) right[q.y]++; });
    test.dispose();
    const all = [];
    ready.forEach((g, y) => g.photos.forEach(ph => { all.push({x: ph.emb, y}); if (ph.flip) all.push({x: ph.flip, y}); }));
    const head = await fitHead(all, n, EPOCHS, ep => onProgress && onProgress(50 + ep / EPOCHS * 50, 'Learning from all photos... ' + ep + ' of ' + EPOCHS));
    return {head, names, right, seen};
  }

  // A head as plain text, so it can live in a brain file, the browser's box or Google Drive.
  const toB64 = buf => { const b = new Uint8Array(buf); let s = ''; for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode.apply(null, b.subarray(i, i + 8192)); return btoa(s); };
  const b64ToBuf = t => { const r = atob(t), b = new Uint8Array(r.length); for (let i = 0; i < r.length; i++) b[i] = r.charCodeAt(i); return b.buffer; };
  const floatsToB64 = arr => toB64(arr.buffer.slice(arr.byteOffset, arr.byteOffset + arr.byteLength));
  const b64ToFloats = t => new Float32Array(b64ToBuf(t));
  async function headArtifacts(head) {
    let art;
    await head.save(tf.io.withSaveHandler(async a => { art = a; return {modelArtifactsInfo: {dateSaved: new Date(), modelTopologyType: 'JSON'}}; }));
    return {modelTopology: art.modelTopology, weightSpecs: art.weightSpecs, weightData: art.weightData};
  }
  const headFromArtifacts = art => tf.loadLayersModel(tf.io.fromMemory(art));
  const artifactsToJson = art => ({modelTopology: art.modelTopology, weightSpecs: art.weightSpecs, weightData: toB64(art.weightData)});
  const artifactsFromJson = j => ({modelTopology: j.modelTopology, weightSpecs: j.weightSpecs, weightData: b64ToBuf(j.weightData)});

  // ---------- Brain files ----------
  // A brain file (version 2) holds the head (what Falcon Hub needs) and, if we want, every group's photos (what Falcon Teach needs).
  // Brain files from the old one-page app (version 1) hold only the groups; we can still read them.
  // types says what each group is: animal, plant or nothing.
  function brainFileText({name, labels, invasive, types, art, groups, score}) {
    const out = {app: 'falcon-eye-brain', version: 2, name: name || 'Our brain', saved: new Date().toISOString(), labels: labels || [], invasive: invasive || {}, types: types || {}, score: score || ''};
    if (art) out.head = artifactsToJson(art);
    if (groups) out.groups = groups.map(g => ({name: g.name, invasive: !!(invasive || {})[g.name], type: (types || {})[g.name] || typeOfGroup(g.name, types || {}),
      photos: g.photos.map(ph => ({thumb: ph.thumb, emb: floatsToB64(ph.emb), flip: ph.flip ? floatsToB64(ph.flip) : ''}))}));
    return JSON.stringify(out);
  }
  function readBrainFile(text) {
    let d;
    try { d = JSON.parse(text); } catch (e) { throw new Error('This is not a brain file.'); }
    if (!d || d.app !== 'falcon-eye-brain') throw new Error('This is not a Falcon brain file.');
    const invasive = {...(d.invasive || {})}, types = {...(d.types || {})};
    let groups = null;
    if (Array.isArray(d.groups)) {
      groups = d.groups.map(g => {
        const name = String(g.name || '').slice(0, 40).trim();
        if (!name) throw new Error('A group has no name.');
        if (!(name in invasive)) invasive[name] = !!g.invasive;
        if (!(name in types) && ['animal', 'plant', 'nothing'].includes(g.type)) types[name] = g.type;
        return {name, photos: (g.photos || []).map(ph => {
          const emb = b64ToFloats(ph.emb); if (emb.length !== 1024) throw new Error('A photo in ' + name + ' is damaged.');
          const thumb = typeof ph.thumb === 'string' && ph.thumb.startsWith('data:image/jpeg') ? ph.thumb : '';
          return {thumb, emb, flip: ph.flip ? b64ToFloats(ph.flip) : null};
        })};
      });
    }
    const labels = Array.isArray(d.labels) && d.labels.length ? d.labels.map(String) : groups ? groups.filter(g => g.photos.length).map(g => g.name) : [];
    const art = d.head ? artifactsFromJson(d.head) : null;
    if (!art && !groups) throw new Error('This brain file is empty.');
    labels.forEach(l => { if (!['animal', 'plant', 'nothing'].includes(types[l])) types[l] = typeOfGroup(l, {}); });   // old files: guess from the name
    return {name: String(d.name || 'Brain file').slice(0, 40), saved: d.saved || '', labels, invasive, types, art, groups, score: d.score || ''};
  }

  // ---------- Asking a taught brain ----------
  // brain = {head (a loaded model), labels, invasive, types}. "sure" is the % the brain must reach.
  async function askTaught(brain, pic, sure) {
    const {emb} = await self.fingerprints(pic);
    const scores = scoresOf(brain.head, emb);
    let best = 0; scores.forEach((v, i) => { if (v > scores[best]) best = i; });
    const label = brain.labels[best] || ('Group ' + (best + 1));
    const ranked = brain.labels.map((l, i) => ({label: l, score: scores[i]})).sort((a, b) => b.score - a.score);
    if (scores[best] * 100 < sure) return {species: UNSURE, kind: 'unsure', what: '', sure: scores[best], label, ranked};
    const kind = kindOfGroup(label, brain.invasive, brain.types);
    return {species: label, kind, what: kind === 'none' ? '' : typeOfGroup(label, brain.types), sure: scores[best], label, ranked};
  }

  // ---------- Teachable Machine brains (made on Google's website) ----------
  async function loadTM(url) {
    url = url.trim(); if (!url.endsWith('/')) url += '/';
    const model = await tf.loadLayersModel(url + 'model.json');
    const labels = (await (await fetch(url + 'metadata.json')).json()).labels || [];
    return {model, labels};
  }
  async function loadTMFiles(files) {
    const json = files.find(f => f.name === 'model.json'), meta = files.find(f => f.name === 'metadata.json'), bins = files.filter(f => f.name.endsWith('.bin'));
    if (!json || !meta || !bins.length) throw new Error('Pick all three files together: model.json, metadata.json and weights.bin.');
    const model = await tf.loadLayersModel(tf.io.browserFiles([json, ...bins]));
    return {model, labels: JSON.parse(await meta.text()).labels || []};
  }
  async function askTM(tm, pic, sure, ticks) {
    const scores = await tf.tidy(() => tm.model.predict(toNumbers(pic))).data();
    let best = 0; scores.forEach((s, i) => { if (s > scores[best]) best = i; });
    const label = tm.labels[best] || ('Group ' + (best + 1));
    if (scores[best] * 100 < sure) return {species: UNSURE, kind: 'unsure', what: '', sure: scores[best], label};
    const kind = kindOfGroup(label, ticks);
    return {species: label, kind, what: kind === 'none' ? '' : typeOfGroup(label), sure: scores[best], label};
  }

  const self = {square224, smallJpeg, fileToImage, getStarter, starterReady, askStarter, fingerprints, teach, scoresOf,
    headArtifacts, headFromArtifacts, brainFileText, readBrainFile, askTaught, loadTM, loadTMFiles, askTM};
  return self;
})();
