const $ = id => document.getElementById(id);
const audio = $('audio'), MAX = 24 * 1024 * 1024;
let db, subject = null, lecture = null, url = null, lastSave = 0, current = -1;
const busy = new Set();

// ---------- storage ----------
function openDB() {
  return new Promise((ok, no) => {
    const r = indexedDB.open('lecture-player', 1);
    r.onupgradeneeded = () => {
      r.result.createObjectStore('subjects', { keyPath: 'id' });
      r.result.createObjectStore('lectures', { keyPath: 'id' });
      r.result.createObjectStore('audio');
    };
    r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
  });
}
function tx(store, mode, fn) {
  return new Promise((ok, no) => {
    const t = db.transaction(store, mode), r = fn(t.objectStore(store));
    t.oncomplete = () => ok(r.result);
    t.onerror = t.onabort = () => no(t.error);
  });
}
const all = s => tx(s, 'readonly', o => o.getAll());
const get = (s, k) => tx(s, 'readonly', o => o.get(k));
const put = (s, v, k) => tx(s, 'readwrite', o => k ? o.put(v, k) : o.put(v));
const del = (s, k) => tx(s, 'readwrite', o => o.delete(k));
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

// ---------- lists ----------
function el(tag, text, cls, onclick) {
  const e = document.createElement(tag);
  e.textContent = text; if (cls) e.className = cls; e.onclick = onclick || null;
  return e;
}
async function showList() {
  savePosition(); audio.pause(); lecture = null;
  $('player').hidden = true; $('list').hidden = false;
  $('back').hidden = !subject; $('add').hidden = !!subject; $('upload').hidden = !subject;
  $('title').textContent = subject ? subject.name : 'Subjects';
  const items = subject
    ? (await all('lectures')).filter(l => l.subjectId === subject.id)
    : await all('subjects');
  $('items').replaceChildren(...items.map(item => {
    const li = el('li', '');
    li.append(el('button', item.name, 'open', () => {
      if (subject) openLecture(item.id); else { subject = item; showList(); }
    }));
    if (subject) li.append(
      el('button', 'Rename', '', async () => {
        const name = prompt('Lecture name', item.name)?.trim();
        if (!name) return;
        const fresh = await get('lectures', item.id);
        await put('lectures', { ...fresh, name }); showList();
      }),
      el('button', 'Delete', '', async () => {
        if (busy.has(item.id)) return alert('Wait for transcription to finish.');
        if (!confirm(`Delete "${item.name}"?`)) return;
        await del('audio', item.id); await del('lectures', item.id); showList();
      }));
    return li;
  }));
  if (!items.length) $('items').append(el('li', subject ? 'No lectures yet.' : 'No subjects yet.'));
}
$('add').onsubmit = async e => {
  e.preventDefault();
  const name = $('name').value.trim(); if (!name) return;
  await put('subjects', { id: uid(), name }); $('name').value = ''; showList();
};
$('file').onchange = async e => {
  const f = e.target.files[0]; if (!f) return;
  const id = uid();
  try {
    if (!/\.(mp3|m4a|wav)$/i.test(f.name)) throw new Error('Choose an MP3, M4A or WAV file.');
    await put('audio', f, id);
    await put('lectures', { id, subjectId: subject.id, name: f.name.replace(/\.\w+$/, ''),
      file: f.name, position: 0, segments: [], done: 0, complete: false });
    navigator.storage?.persist?.();
  } catch (err) { alert('Could not save: ' + (err?.message || err)); }
  e.target.value = ''; showList();
};
$('back').onclick = () => { if (lecture) return showList(); subject = null; showList(); };

// ---------- player ----------
const fmt = s => { s = Math.floor(s || 0); const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60);
  return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(s % 60).padStart(2, '0'); };
async function openLecture(id) {
  const l = await get('lectures', id), blob = await get('audio', id);
  lecture = l; current = -1;
  if (url) URL.revokeObjectURL(url);
  url = URL.createObjectURL(blob); audio.src = url;
  audio.onloadedmetadata = () => {
    $('seek').max = audio.duration; $('dur').textContent = fmt(audio.duration);
    audio.currentTime = l.position < audio.duration - 1 ? l.position : 0;
    audio.playbackRate = +$('speed').value; tick();
  };
  $('list').hidden = true; $('player').hidden = false; $('back').hidden = false;
  $('title').textContent = l.name; $('search').value = ''; $('status').textContent = '';
  render();
}
function savePosition() {
  if (!lecture || !audio.src || audio.readyState < 1) return;
  const id = lecture.id, position = audio.currentTime;
  lecture.position = position;
  // read and write in one transaction, so a transcript being saved is never overwritten
  const s = db.transaction('lectures', 'readwrite').objectStore('lectures');
  s.get(id).onsuccess = e => { if (e.target.result) s.put({ ...e.target.result, position }); };
}
function tick() {
  $('seek').value = audio.currentTime; $('now').textContent = fmt(audio.currentTime);
  if (!lecture) return;
  let i = -1;
  lecture.segments.forEach((s, n) => { if (s.start <= audio.currentTime + 0.05) i = n; });
  if (i === current) return;
  const rows = $('captions').children;
  rows[current]?.classList.remove('current'); current = i;
  rows[i]?.classList.add('current');
  if (!$('search').value) rows[i]?.scrollIntoView({ block: 'nearest' });
}
audio.ontimeupdate = () => { tick(); if (Date.now() - lastSave > 3000) { lastSave = Date.now(); savePosition(); } };
audio.onpause = () => { $('play').textContent = 'Play'; savePosition(); };
audio.onplay = () => $('play').textContent = 'Pause';
audio.onerror = () => $('status').textContent = 'This phone cannot play this file.';
document.onvisibilitychange = () => { if (document.hidden) savePosition(); };
window.onpagehide = savePosition;
$('play').onclick = () => audio.paused ? audio.play() : audio.pause();
$('rw').onclick = () => { audio.currentTime -= 10; savePosition(); };
$('ff').onclick = () => { audio.currentTime += 10; savePosition(); };
$('seek').oninput = () => { audio.currentTime = +$('seek').value; tick(); };
$('seek').onchange = savePosition;
$('speed').onchange = () => audio.playbackRate = +$('speed').value;

// ---------- captions, search, copy ----------
function render() {
  const q = $('search').value.trim().toLowerCase();
  $('captions').replaceChildren(...lecture.segments.map((s, i) => {
    const li = el('li', '', i === current ? 'current' : '', () => { audio.currentTime = s.start; audio.play(); });
    li.dir = 'auto';
    const low = s.text.toLowerCase(); let from = 0, at;
    while (q && (at = low.indexOf(q, from)) > -1) {
      li.append(s.text.slice(from, at), el('mark', s.text.slice(at, at + q.length)));
      from = at + q.length;
    }
    li.append(s.text.slice(from));
    return li;
  }));
  $('stt').hidden = lecture.complete;
  $('stt').disabled = busy.has(lecture.id);
  $('stt').textContent = lecture.done ? 'Continue transcription' : 'Transcribe';
  $('copy').disabled = !lecture.segments.length;
}
$('search').oninput = () => { render(); $('captions').querySelector('mark')?.scrollIntoView({ block: 'center' }); };
$('copy').onclick = async () => {
  try {
    await navigator.clipboard.writeText(lecture.segments.map(s => s.text).join('\n'));
    $('status').textContent = 'Transcript copied.';
  } catch { $('status').textContent = 'Copy failed. Open the app over HTTPS.'; }
};

// ---------- transcription ----------
function wav(samples) {
  const v = new DataView(new ArrayBuffer(44 + samples.length * 2));
  const str = (o, s) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  str(0, 'RIFF'); v.setUint32(4, 36 + samples.length * 2, true); str(8, 'WAVEfmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, 16000, true); v.setUint32(28, 32000, true); v.setUint16(32, 2, true);
  v.setUint16(34, 16, true); str(36, 'data'); v.setUint32(40, samples.length * 2, true);
  samples.forEach((x, i) => v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, x)) * 32767, true));
  return new Blob([v], { type: 'audio/wav' });
}
// Small files are sent as they are. Large ones become 10-minute 16kHz mono WAV parts.
async function parts(blob, name) {
  if (blob.size <= MAX) return { count: 1, make: () => ({ file: blob, name, offset: 0 }) };
  const buf = await new OfflineAudioContext(1, 1, 16000).decodeAudioData(await blob.arrayBuffer());
  const a = buf.getChannelData(0), b = buf.numberOfChannels > 1 ? buf.getChannelData(1) : a;
  const size = 600 * 16000;
  return { count: Math.ceil(buf.length / size), make: i => {
    const out = new Float32Array(Math.min(size, buf.length - i * size));
    for (let n = 0; n < out.length; n++) out[n] = (a[i * size + n] + b[i * size + n]) / 2;
    return { file: wav(out), name: 'part.wav', offset: i * 600 };
  } };
}
$('stt').onclick = async () => {
  const id = lecture.id;
  const say = t => { if (lecture?.id === id) $('status').textContent = t; };
  if (!TRANSCRIBE_URL) return say('Transcription is not set up yet. See the README.');
  if (!navigator.onLine) return say('Connect to the internet to transcribe.');
  busy.add(id); $('stt').disabled = true;
  try {
    say('Preparing audio…');
    const p = await parts(await get('audio', id), lecture.file);
    for (let i = (await get('lectures', id)).done; i < p.count; i++) {
      say(`Transcribing part ${i + 1} of ${p.count}…`);
      const { file, name, offset } = p.make(i), form = new FormData();
      form.append('file', file, name);
      const res = await fetch(TRANSCRIBE_URL, { method: 'POST', body: form });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !Array.isArray(data.segments))
        throw new Error(data.error?.message || data.error || 'Server error ' + res.status);
      const fresh = await get('lectures', id);
      fresh.segments.push(...data.segments.map(s => ({ start: s.start + offset, text: s.text.trim() })));
      fresh.done = i + 1; fresh.complete = fresh.done === p.count;
      await put('lectures', fresh);
      if (lecture?.id === id) { lecture = fresh; current = -1; render(); tick(); }
    }
    say('Transcript saved.');
  } catch (err) { say('Transcription stopped: ' + (err?.message || 'could not read this audio')); }
  busy.delete(id);
  if (lecture?.id === id) render();
};

openDB().then(d => { db = d; showList(); }).catch(() => alert('Storage is not available in this browser.'));
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');
