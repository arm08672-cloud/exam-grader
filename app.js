/* UI and storage. The image work is in omr.js. */
{
const $ = s => document.querySelector(s), main = $('#main');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
const LET = { th: [...'กขคงจฉชซฌญ'], en: [...'ABCDEFGHIJ'], num: ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10'] };
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const tick = () => new Promise(r => setTimeout(r, 30));
let toastT;
const toast = (t, ms = 3500) => { $('#toast').textContent = t; clearTimeout(toastT); toastT = setTimeout(() => $('#toast').textContent = '', ms); };

/* ---------- storage: private per-person database, or this browser if there is none ---------- */
let rev = 0;                             // goes up on every change, so derived lists can be cached
const data = { templates: {}, exams: {}, results: {}, roomindex: {}, students: {} };
// students[room key] = {label, n, t, list:[{id,name,no}]}; list is there only once that room has been read. roomindex.all = {rooms:{key:{label,n,t}}}
// results[examId] = {recs:{rid:rec|null}}
/* the public website has one student list for the whole school: role says what this person may do with it.
   Everywhere else the list is the person's own. */
const site = !!window.FIREBASE_CONFIG && !window.claude; let role = site ? 'out' : 'own', share = null, staff = [];
const canEdit = () => role === 'own' || role === 'admin';
let cols = null, roomCol = null, mode = 'wait', chain = Promise.resolve(); const waiting = [];
const LS = 'omr-grader-v1';
const put = (kind, id, obj) => { rev++; data[kind][id] = obj; push({ kind, id, obj }); };
const drop = (kind, id) => { rev++; delete data[kind][id]; push({ kind, id }); };
const putRecs = (exam, set) => {         // several results in one write; null removes one
  const had = !!data.results[exam], d = data.results[exam] || { recs: {} };
  data.results[exam] = { recs: { ...d.recs, ...set } };
  push({ kind: 'results', id: exam, patch: had && { recs: set }, obj: data.results[exam] });
};
const putRec = (exam, rid, rec) => putRecs(exam, { [rid]: rec });
let writing = 0;                         // own writes still on their way
let slow = true;                         // the Claude database wants one write at a time; Firebase queues by itself, also offline
function failed(e) { toast(e?.code === 'quota_exceeded' || e?.code === 'resource-exhausted' ? 'พื้นที่เก็บข้อมูลเต็มหรือใช้เกินโควตา ลบชุดข้อสอบเก่าหรือลองใหม่ภายหลัง' : e?.code === 'permission-denied' ? 'คลาวด์ไม่อนุญาตให้บันทึก ตรวจกฎใน Firestore' : 'บันทึกไม่สำเร็จ รายการล่าสุดยังไม่ถูกเก็บ ตรวจอินเทอร์เน็ตแล้วลองบันทึกอีกครั้ง', 8000); }
function push(op) {
  if (mode === 'wait') { waiting.push(op); return; }
  if (mode === 'local') { try { localStorage.setItem(LS, JSON.stringify(data)); } catch { toast('บันทึกในเครื่องไม่ได้ พื้นที่อาจเต็มหรือเบราว์เซอร์ปิดการจัดเก็บ'); } return; }
  if (!slow) return send(op).catch(failed);
  writing++; chain = chain.then(() => send(op)).finally(() => writing--).catch(async e => {
    if (e?.code === 'unavailable') { await new Promise(r => setTimeout(r, 900)); try { return await send(op); } catch { } }
    failed(e);
  });
}
function send({ kind, id, obj, patch }) {
  const d = (kind === 'students' ? roomCol : cols[kind]).doc(id);
  return !obj ? d.delete() : patch ? d.update(patch).catch(e => e?.code === 'invalid_argument' ? d.set(obj) : Promise.reject(e)) : d.set(obj);
}
const sortKeys = o => { const k = new Set(); JSON.stringify(o, (n, v) => (k.add(n), v)); return [...k].sort(); };
const readLocal = () => { try { return JSON.parse(localStorage.getItem(LS)); } catch { return null; } };
const where = (t, btn) => { $('#where').innerHTML = esc(t) + (btn ? ` <button data-act="${btn[0]}">${btn[1]}</button>` : ''); };
async function boot() {
  let db = null, id = null, cloud = null;
  try { [db, id] = await Promise.all([window.claude?.use('db'), window.claude?.use('user').then(u => u?.id())]); } catch { }
  if (db && id) { const base = 'data/users/' + id + '/lists/'; return connect(k => db.collection(base + k), 'บันทึกในบัญชีของคุณ'); }
  if (window.FIREBASE_CONFIG && !window.claude) {
    try { cloud = await Cloud.start(); } catch (e) { console.error(e); }
    if (cloud?.user) { slow = false; return connect(cloud.collection, 'คลาวด์: ' + (cloud.user.email || 'เข้าสู่ระบบแล้ว'), ['signOut', 'ออก'], cloud.school); }
  }
  mode = 'local'; const d = readLocal(); if (d) for (const k in data) data[k] = { ...d[k], ...data[k] }; for (const r of Object.values(data.students)) r.n = r.list.length;
  if (waiting.length) push(waiting.splice(0)[0]);
  cloud ? where('บันทึกเฉพาะในเครื่องนี้', ['signIn', 'เข้าสู่ระบบเพื่อเก็บบนคลาวด์']) : where(window.FIREBASE_CONFIG && !window.claude ? 'ต่อคลาวด์ไม่ได้ บันทึกในเครื่องนี้ก่อน' : 'บันทึกเฉพาะในเครื่องนี้');
  if (!busy()) render();
}
function connect(col, label, btn, shared) {
  cols = { templates: col('templates'), exams: col('exams'), results: col('results'), roomindex: (shared?.collection || col)('roomindex') }; roomCol = (shared?.collection || col)('students'); const need = shared ? 3 : 4;
  mode = 'db'; waiting.splice(0).forEach(push);
  const got = new Set(), t = setTimeout(() => where(slow ? 'ยังติดต่อที่เก็บข้อมูลไม่ได้' : 'ออฟไลน์ จะส่งขึ้นคลาวด์เมื่อต่ออินเทอร์เน็ต', btn), 10000);
  const listen = k => cols[k].onSnapshot(s => {
    if (k === 'roomindex' && writing && got.has(k)) return;   // an older index must not hide rooms that are being saved
    const next = {}; s.docs.forEach(d => next[d.id] = structuredClone(d.data()));
    const changed = JSON.stringify(next, sortKeys(next)) !== JSON.stringify(data[k], sortKeys(data[k])); data[k] = next; rev++; if (k === 'roomindex') { syncRooms(); if (!s.metadata.fromCache && !s.docs.length && !got.has(k) && !shared) adopt(); }
    let ask = false; if (!s.metadata.fromCache && !got.has(k)) { got.add(k); if (got.size === need) { clearTimeout(t); where(label, btn); if (!slow) ask = findLocal(); } }
    if ((changed || ask) && !busy()) render();
  }, e => { if (shared && k === 'roomindex') { role = 'none'; data.roomindex = {}; syncRooms(); if (!busy()) render(); return; } clearTimeout(t); where(e?.code === 'permission-denied' ? 'คลาวด์ปฏิเสธการเข้าถึง ตรวจกฎใน Firestore' : 'การเชื่อมต่อข้อมูลหยุดทำงาน โหลดหน้านี้ใหม่', btn); });
  for (const k in cols) if (!shared || k !== 'roomindex') listen(k);
  if (shared) { share = shared; role = 'wait'; shared.role().then(x => { role = x.role; staff = x.teachers; if (role !== 'none') listen('roomindex'); if (!busy()) render(); }); }
}
/* work saved in this browser before the teacher signed in */
function findLocal() {
  const d = readLocal(); if (!d) return false; const ops = []; let n = 0;
  for (const k of ['templates', 'exams', ...(site ? [] : ['students'])]) for (const id in d[k] || {}) if (!data[k][id]) { ops.push({ kind: k, id, obj: d[k][id] }); if (k === 'exams') n++; }
  for (const id in d.results || {}) { const recs = {}, have = data.results[id]?.recs || {}; for (const r in d.results[id].recs) if (!(r in have) && d.results[id].recs[r]) recs[r] = d.results[id].recs[r]; if (Object.keys(recs).length) ops.push({ kind: 'results', id, patch: { recs }, obj: { recs } }); }
  st.old = ops.length ? { ops, n } : null; return !!st.old;
}

/* ---------- install on the phone (public website only) ---------- */
let offer = null; const web = !window.claude && location.protocol.startsWith('http'), alone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone;
const apple = /iPhone|iPad/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
if (web) {
  navigator.serviceWorker?.register('sw.js').catch(e => console.warn(e));
  addEventListener('beforeinstallprompt', e => { e.preventDefault(); offer = e; if (st.tab === 'home' && !busy()) render(); });
  addEventListener('appinstalled', () => { offer = null; toast('ติดตั้งแล้ว เปิดได้จากไอคอนบนหน้าจอ', 6000); if (st.tab === 'home' && !busy()) render(); });
}
const installRow = () => !web || alone() ? '' : offer ? `<button class="pickrow third" data-act="install"><img src="icons/icon.svg" width="44" height="44" alt=""><span style="flex:1"><b>ติดตั้งแอปลงเครื่องนี้</b><small>เปิดจากไอคอนบนหน้าจอได้เลย</small></span><i aria-hidden="true">›</i></button>`
  : apple ? '<p class="mute">ติดตั้งบน iPhone หรือ iPad กดปุ่มแชร์ แล้วเลือก เพิ่มไปยังหน้าจอโฮม</p>' : '';

/* ---------- state ---------- */
const st = { tab: 'home', exam: null, edit: null, tpl: null, queue: [], cur: 0, work: null, view: null, zoom: false, all: false };
const busy = () => st.live || st.edit || st.tpl || st.sheet || st.imp || st.room || st.view || st.queue.length || st.work;   // do not redraw under the teacher's hands
/* screens: home > pick > scan > results, and home > new (paper, key, names) */
const SCREENS = ['home', 'people', 'pick', 'scan', 'results', 'new'];
const byTime = o => Object.entries(o).sort((a, b) => (b[1].t || 0) - (a[1].t || 0));
const recs = e => Object.entries(data.results[e]?.recs || {}).filter(r => r[1]);
const curExam = () => (st.exam && data.exams[st.exam]) ? st.exam : (st.exam = byTime(data.exams)[0]?.[0] || null);
const letters = t => LET[t?.letters] || LET.th;
const maxQ = t => Math.max(0, ...t.blocks.filter(b => b.kind === 'q').map(b => b.start + (b.dir === 'row' ? b.ys.length : b.xs.length) - 1));
const optsOf = (t, n) => { for (const b of t.blocks) if (b.kind === 'q') { const c = b.dir === 'row' ? b.ys.length : b.xs.length; if (n >= b.start && n < b.start + c) return b.dir === 'row' ? b.xs.length : b.ys.length; } return 0; };
const right = (a, k) => !!k && a.length === 1 && k.includes(a);
const grade = (ex, ans) => { let ok = 0, of = 0; for (let i = 0; i < ex.n; i++) if (ex.key[i]) { of++; if (right(ans[i] || '', ex.key[i])) ok++; } return { ok, of, pts: +(ok * ex.pts).toFixed(2), max: +(of * ex.pts).toFixed(2) }; };
/* ---------- students of the school, one stored document per room ---------- */
const bare = id => String(id).replace(/^0+/, ''), roomKey = l => 'r-' + [...l.replace(/^(\S+\/\d+)\s.*$/, '$1').slice(0, 30)].map(c => c.codePointAt(0).toString(36)).join('-'), NOROOM = 'ไม่ระบุห้อง';
const rooms = () => Object.entries(data.students).map(([k, r]) => ({ k, ...r })).sort((x, y) => (x.label === NOROOM) - (y.label === NOROOM) || x.label.localeCompare(y.label, 'th', { numeric: true }));
const schoolN = () => Object.values(data.students).reduce((n, r) => n + r.n, 0), full = () => Object.values(data.students).every(r => r.list);
let schoolC = null;                      // everyone read so far; the whole school once full()
const school = () => { if (schoolC?.rev !== rev) { const map = new Map(); for (const r of rooms()) for (const s of r.list || []) map.set(bare(s.id), { ...s, room: r.label }); schoolC = { rev, map }; } return schoolC.map; };
/* The page opens with the index alone. A room's names are read when an exam that uses the room is opened. */
function syncRooms() {
  const idx = data.roomindex.all?.rooms || {}, again = [];
  for (const k of Object.keys(data.students)) if (!idx[k]) delete data.students[k];
  for (const k in idx) { const o = data.students[k]; if (o?.t === idx[k].t) continue; if (o?.list) again.push(k); data.students[k] = { ...idx[k] }; }
  rev++; if (again.length) load(again).then(() => { if (!busy()) render(); });
}
const saveIndex = () => put('roomindex', 'all', { rooms: Object.fromEntries(Object.entries(data.students).map(([k, r]) => [k, { label: r.label, n: r.n, t: r.t }])) });
const loading = {};
async function load(keys) {              // true when every asked room is in memory
  await Promise.all(keys.filter(k => data.students[k] && !data.students[k].list).map(k => loading[k] ||= (async () => {
    const t = data.students[k].t, d = roomCol.doc(k);
    try { const v = d.load ? await d.load(t) : structuredClone((await d.get()).data() || null); if (v && data.students[k]) { data.students[k] = { ...data.students[k], list: v.list || [] }; rev++; } } catch (e) { console.error(e); }
    delete loading[k];
  })()));
  return keys.every(k => !data.students[k] || data.students[k].list);
}
const loadAll = async () => { const ok = await load(Object.keys(data.students)); if (!ok) toast('โหลดรายชื่อได้ไม่ครบ ตรวจอินเทอร์เน็ตแล้วลองใหม่', 6000); return ok; };
const wants = ex => (ex?.who === 'all' ? Object.keys(data.students) : ex?.who === 'rooms' ? ex.rooms || [] : []).filter(k => data.students[k] && !data.students[k].list);
let askedFor = '';                       // one automatic try per set of rooms, so a dead network does not loop
const ensure = async ex => { const w = wants(ex); if (!w.length) return true; const ok = await load(w); if (!ok) toast('โหลดรายชื่อของชุดนี้ไม่ได้ ตรวจอินเทอร์เน็ต คะแนนจะแสดงเป็นเลขไปก่อน', 6000); return ok; };
/* room lists saved before there was an index */
async function adopt() {
  try {
    const l = roomCol.loadAll ? await roomCol.loadAll() : (await roomCol.get()).docs.map(d => [d.id, structuredClone(d.data())]); if (!l.length || Object.keys(data.students).length) return;
    for (const [k, v] of l) data.students[k] = { label: v.label, n: v.list.length, t: v.t, list: v.list }; saveIndex(); if (!busy()) render();
  } catch (e) { console.error(e); }
}
function saveSchool(list, wipe) {        // new rows win; a student who changed room leaves the old one. Call with every room loaded, unless wiping
  const all = wipe ? new Map() : new Map(school()), by = {}, name = {}; for (const s of list) { all.set(bare(s.id), s); const l = s.room || NOROOM, k = roomKey(l); if (!name[k] || l.length > name[k].length) name[k] = l; }
  for (const s of all.values()) (by[roomKey(s.room || NOROOM)] ||= []).push({ id: s.id, name: s.name || '', no: s.no || '' });
  for (const k of Object.keys(data.students)) if (!by[k]) drop('students', k);
  for (const k in by) { const v = by[k].sort((x, y) => (+x.no || 1e6) - (+y.no || 1e6) || +x.id - +y.id), o = data.students[k], l = name[k] || o?.label || NOROOM; if (!o?.list || JSON.stringify(o.list) !== JSON.stringify(v) || o.label !== l) put('students', k, { label: l, n: v.length, list: v, t: Date.now() }); }
  saveIndex();
}
/* who sits this exam: names typed for the set itself, plus the chosen rooms or the whole school */
const rosC = new Map();
function people(ex) {
  const key = [ex.roster, ex.who, ex.rooms].join('|'), c = rosC.get(key); if (c?.rev === rev) return c;
  const map = new Map(); if (ex.who === 'all') for (const [k, s] of school()) map.set(k, s); else if (ex.who === 'rooms') for (const k of ex.rooms || []) for (const s of data.students[k]?.list || []) map.set(bare(s.id), { ...s, room: data.students[k].label });
  for (const s of Roster.parse(ex.roster)) map.set(bare(s.id), s);
  const v = { rev, map, list: [...map.values()] }; if (rosC.size > 60) rosC.clear(); rosC.set(key, v); return v;
}
const roster = ex => people(ex).list, find = (ex, id) => /\d/.test(id) ? people(ex).map.get(bare(id)) : null;
const expected = ex => ex.who === 'all' ? [] : roster(ex), expectedN = ex => ex.who === 'all' ? 0 : Roster.parse(ex.roster).length + (ex.who === 'rooms' ? (ex.rooms || []).reduce((n, k) => n + (data.students[k]?.n || 0), 0) : 0);      // nobody expects the whole school to hand in a sheet
const same = (a, b) => a.replace(/^0+/, '') === b.replace(/^0+/, '') && /\d/.test(a) && /\d/.test(b);
const nameOf = (ex, id) => find(ex, id)?.name || '';

/* ---------- pictures ---------- */
async function loadGray(src) {
  if (typeof src === 'string' && !src.startsWith('data:')) src = await (await fetch(src)).blob();
  const url = typeof src === 'string' ? src : URL.createObjectURL(src);
  try {
    const im = new Image(); im.src = url; await im.decode();
    const k = Math.min(1, 2200 / Math.max(im.naturalWidth, im.naturalHeight)), c = document.createElement('canvas');
    c.width = Math.round(im.naturalWidth * k); c.height = Math.round(im.naturalHeight * k);
    const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(im, 0, 0, c.width, c.height);
    return OMR.gray(x.getImageData(0, 0, c.width, c.height));
  } finally { if (typeof src !== 'string') URL.revokeObjectURL(url); }
}
function paint(cv, g) {
  cv.width = g.w; cv.height = g.h; const x = cv.getContext('2d'), im = x.createImageData(g.w, g.h);
  for (let i = 0, j = 0; i < g.d.length; i++, j += 4) { im.data[j] = im.data[j + 1] = im.data[j + 2] = g.d[i]; im.data[j + 3] = 255; }
  x.putImageData(im, 0, 0);
}
function toUrl(g) { const c = document.createElement('canvas'); paint(c, g); return c.toDataURL('image/jpeg', .72); }
const ready = {};
async function prepared(id) {          // template with its alignment picture decoded
  const t = data.templates[id]; if (!t) return null;
  if (ready[id]?.t !== t.t) ready[id] = { t: t.t, tpl: { ...t, ref: OMR.refInk(await loadGray(t.map)) } };
  return ready[id].tpl;
}
const pickFile = (act, label, { cam, many, cls = '' } = {}) => `<label class="file ${cls}">${label}<input type="file" accept="image/*" data-file="${act}" ${cam ? 'capture="environment"' : ''} ${many ? 'multiple' : ''}></label>`;

/* ---------- views ---------- */
const title = () => { const ex = data.exams[st.exam]; return { people: st.room ? data.students[st.room.k]?.label || 'ห้อง' : 'รายชื่อนักเรียน', pick: 'เลือกชุดข้อสอบ', scan: ex?.name || 'ตรวจข้อสอบ', results: 'คะแนน' + (ex ? ' ' + ex.name : ''), new: st.edit?.old ? 'แก้ไขชุดข้อสอบ' : 'สร้างชุดข้อสอบ' }[st.tab] || 'ตรวจข้อสอบด้วยกล้อง'; };
function render() {
  if (st.tab === 'scan' && !curExam() && !st.work) st.tab = 'pick';
  document.body.classList.toggle('home', st.tab === 'home'); $('#title').textContent = title(); $('#back').hidden = st.tab === 'home';
  main.innerHTML = st.work ? `<div class="stackv"><h2>${esc(st.work.label)}</h2><progress max="${st.work.of}" value="${st.work.at}"></progress></div>`
    : st.corner ? cornerView() : st.tab === 'new' ? (st.sheet ? sheetView() : st.tpl ? tplEdit() : st.edit ? examEdit() : paperView()) : st.tab === 'results' ? resultsView() : st.tab === 'scan' ? scanView() : st.tab === 'pick' ? pickView() : st.tab === 'people' ? peopleView() : homeView();
  if (st.old && !busy() && st.tab === 'home') main.insertAdjacentHTML('afterbegin', `<div class="note row" style="margin-bottom:18px"><span class="grow">พบข้อมูลที่เคยเก็บในเครื่องนี้${st.old.n ? ` (${st.old.n} ชุดข้อสอบ)` : ''} ที่ยังไม่อยู่บนคลาวด์</span><button class="main" data-act="moveUp">นำขึ้นคลาวด์</button><button data-act="moveNo">ไว้ก่อน</button></div>`);
  after(); if (st.tab !== 'home') hold();
  const ex = data.exams[st.exam], w = (st.tab === 'scan' || st.tab === 'results') ? wants(ex) : []; if (w.length && askedFor !== w.join()) { askedFor = w.join(); ensure(ex).then(ok => { if (ok) askedFor = ''; if (!busy()) render(); }); }
}
/* the phone's own back button walks back one screen instead of closing the page */
function hold() { try { if (!history.state?.inside) history.pushState({ inside: 1 }, ''); } catch { } }
addEventListener('popstate', e => { if (!e.state?.inside && st.tab !== 'home') { act.back(); if (st.tab !== 'home') hold(); } });
const art = [
  '<path d="M60 8h70v104H60z" fill="var(--bg)" stroke="currentColor" stroke-width="2"/>' + [0, 1, 2, 3, 4].map(r => [0, 1, 2, 3].map(c => `<circle cx="${76 + c * 13}" cy="${38 + r * 14}" r="4.5" fill="none" stroke="currentColor" stroke-width="1.6"/>`).join('')).join('') + '<path d="M70 20h34" stroke="currentColor" stroke-width="3"/><path d="M48 24V0h24M142 24V0h-24M48 96v24h24M142 96v24h-24" fill="none" stroke="var(--ink)" stroke-width="4"/>',
  [0, 1, 2, 3].map(r => `<text x="34" y="${27 + r * 28}" font-size="15" font-weight="700" fill="var(--ink)">${r + 1}</text>` + [0, 1, 2, 3].map(c => { const on = c === [1, 3, 0, 2][r]; return `<circle cx="${68 + c * 28}" cy="${22 + r * 28}" r="10.5" fill="${on ? 'var(--ink)' : 'var(--bg)'}" stroke="currentColor" stroke-width="2"/>`; }).join('')).join(''),
  '<rect x="66" y="4" width="62" height="112" rx="10" fill="var(--ink)"/><rect x="72" y="14" width="50" height="86" fill="var(--bg)"/>' + [0, 1, 2, 3].map(r => [0, 1, 2].map(c => `<circle cx="${84 + c * 13}" cy="${28 + r * 13}" r="4" fill="${c === r % 3 ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="1.4"/>`).join('')).join('') + '<text x="97" y="94" text-anchor="middle" font-size="17" font-weight="700" fill="var(--ink)">34/40</text>'];
function homeView() {
  return `<div class="doors"><button class="door go" data-act="tab" data-v="pick"><svg viewBox="0 0 190 120" aria-hidden="true">${art[2]}</svg><b>ตรวจข้อสอบ</b><span>ถ่ายรูปกระดาษคำตอบ ดูคะแนน และวิเคราะห์ข้อสอบ</span></button>
  <button class="door" data-act="startNew"><svg viewBox="0 0 190 120" aria-hidden="true">${art[1]}</svg><b>สร้างชุดข้อสอบ</b><span>เตรียมกระดาษคำตอบ ตั้งเฉลย และเลือกห้องที่สอบ</span></button></div>
  <button class="pickrow third" data-act="tab" data-v="people"><span><b>รายชื่อนักเรียน</b><small>${schoolN() ? `${schoolN().toLocaleString()} คน ${rooms().length} ห้อง` : canEdit() ? 'นำเข้าทั้งโรงเรียนจาก Excel ครั้งเดียว ใช้ได้ทุกชุดข้อสอบ' : ROLE()}</small></span><i aria-hidden="true">›</i></button>${installRow()}`;
}
function pickView() {
  const l = byTime(data.exams);
  return l.length ? `<ul class="list">${l.map(([k, e]) => { const all = expectedN(e); return `<li><button class="pickrow" data-act="scanExam" data-v="${esc(k)}"><span><b>${esc(e.name)}</b><small>${e.n} ข้อ ตรวจแล้ว ${recs(k).length}${all ? ' จาก ' + all : ''} คน</small></span><i aria-hidden="true">›</i></button></li>`; }).join('')}</ul>`
    : `<div class="stackv"><p>ยังไม่มีชุดข้อสอบ สร้างชุดแรกก่อน แล้วกลับมาตรวจที่นี่</p><div class="row"><button class="main big" data-act="startNew">สร้างชุดข้อสอบ</button><button class="big" data-act="demo">ลองด้วยแผ่นตัวอย่าง</button></div></div>`;
}
function scanView() {
  if (st.queue.length) return review();
  const id = curExam(), ex = data.exams[id], n = recs(id).length, left = expectedN(ex), miss = ex.n - ex.key.slice(0, ex.n).filter(Boolean).length;
  return `<div class="stackv"><p>${ex.n} ข้อ ตรวจแล้ว <b>${n}</b>${left ? ' จาก ' + left : ''} คน</p>
  ${!data.templates[ex.tpl] ? '<p class="note">กระดาษคำตอบของชุดนี้ถูกลบไปแล้ว กด “แก้ไขชุดข้อสอบ” เพื่อเลือกใหม่</p>' : `
  ${miss ? `<p class="note">ยังไม่ได้ตั้งเฉลย ${miss} ข้อ ข้อเหล่านั้นจะยังไม่ถูกคิดคะแนน</p>` : ''}
  <div class="ways"><button class="main big" data-act="live">เปิดกล้องตรวจต่อเนื่อง<small>วางทีละแผ่น แอปอ่านและบันทึกให้เอง</small></button>${pickFile('scan', '<span>ถ่ายรูปทีละแผ่น<small>ดูผลก่อนบันทึก</small></span>', { cam: 1, cls: 'big' })}${pickFile('scan', '<span>เลือกรูปที่ถ่ายไว้<small>เลือกได้หลายรูปพร้อมกัน</small></span>', { many: 1, cls: 'big' })}</div>
  <small>ให้เห็นสี่เหลี่ยมดำครบ 4 มุม ถ้ากระดาษไม่มี ให้เห็นขอบครบทั้งแผ่นบนพื้นสีเข้ม</small>
  ${ex.demo ? '<div class="row"><button data-act="demoScan">ตรวจแผ่นตัวอย่าง 3 แผ่น</button></div>' : ''}`}
  <div class="row under"><button class="big grow" data-act="tab" data-v="results" ${n ? '' : 'disabled'}>${n ? `ดูคะแนน ${n} คน` : 'ยังไม่มีคะแนน'}</button><button class="big grow" data-act="editExam" data-v="${esc(id)}">แก้ไขชุดข้อสอบ</button></div></div>`;
}
const FLAG = { multi: 'ตอบมากกว่าหนึ่งข้อ', faint: 'รอยจางมาก', erased: 'มีรอยลบอีกข้อ', blank: 'ไม่ได้ตอบ' };
const doubts = it => it.flags.map((f, i) => [f, i]).filter(([f]) => f && f !== 'blank');
const low = it => it.r.score < 1;
const clash = it => { const e = recs(st.exam).find(([, r]) => it.id && same(r.id, it.id)); return e; };
const stranger = (it, ex = data.exams[st.exam]) => /^\d+$/.test(it.id) && roster(ex).length > 0 && !find(ex, it.id);
const clean = it => !stranger(it) && it.r && !low(it) && !doubts(it).length && /^\d+$/.test(it.id) && !clash(it) && !st.queue.some(o => o !== it && o.r && same(o.id, it.id));
const answers = (tpl, ex, ans, act, onlyIdx) => (onlyIdx || Array.from({ length: ex.n }, (_, i) => i)).map(i => `<div class="q sm"><b>${i + 1}</b>${Array.from({ length: optsOf(tpl, i + 1) }, (_, o) => `<button data-act="${act}" data-i="${i}" data-o="${o}" class="${(ex.key[i] || '').includes(o) ? 'k' : ''}" aria-pressed="${(ans[i] || '').includes(o)}" aria-label="ข้อ ${i + 1} ${letters(tpl)[o]}">${letters(tpl)[o]}</button>`).join('')}</div>`).join('');
function review() {
  const it = st.queue[st.cur], ex = data.exams[st.exam], tpl = data.templates[ex.tpl], nClean = st.queue.filter(clean).length;
  const head = `<div class="row"><h2 class="grow">แผ่นที่ ${st.cur + 1} จาก ${st.queue.length}</h2>${st.queue.length > 1 ? `<button data-act="step" data-v="-1" ${st.cur ? '' : 'disabled'}>ก่อนหน้า</button><button data-act="step" data-v="1" ${st.cur < st.queue.length - 1 ? '' : 'disabled'}>ถัดไป</button>` : ''}</div>`;
  if (it.err) return `<div class="stackv">${head}<p class="note">เปิดรูปนี้ไม่ได้: ${esc(it.err)}</p><div class="row"><button data-act="skip">ข้ามแผ่นนี้</button></div></div>`;
  const s = grade(ex, it.ans), d = doubts(it), blanks = it.flags.filter(f => f === 'blank').length, c = clash(it);
  return `<div class="stackv">${head}
  ${nClean > 1 ? `<div class="info row"><span class="grow">มี ${nClean} แผ่นที่อ่านได้ชัดและมีเลขประจำตัวครบ</span><button data-act="saveClean">บันทึก ${nClean} แผ่นนี้เลย</button></div>` : ''}
  <div class="two"><div class="stackv" style="gap:10px"><div class="stage" id="stage"><div style="width:${st.zoom ? 220 : 100}%"><canvas id="cv"></canvas></div></div>
  <div class="row"><button data-act="zoom">${st.zoom ? 'ย่อรูป' : 'ขยายรูป'}</button><button data-act="recorner">ปรับมุม</button></div><small>วงเขียวคือถูก วงแดงคือผิด วงเหลืองคือข้อที่ควรดู เส้นประคือเฉลย</small></div>
  <div class="stackv">
  ${low(it) ? `<div class="note"><b>รูปนี้ไม่ตรงกับกระดาษคำตอบของชุดนี้</b><p>อาจเป็นกระดาษคนละแบบ หรือหามุมผิด ลองกด “ปรับมุม” หรือถ่ายใหม่ก่อนบันทึก</p><label class="row" style="margin-top:8px"><input type="checkbox" id="sure" data-ch="sure" ${it.sure ? 'checked' : ''}> ดูรูปแล้ว วงตรงตำแหน่ง</label></div>` : ''}
  <div><div class="score">${s.pts}<small> / ${s.max} คะแนน</small></div><p class="mute">ถูก ${s.ok} จาก ${s.of} ข้อ${blanks ? ` ไม่ได้ตอบ ${blanks} ข้อ` : ''}</p></div>
  <div class="row"><label class="grow">เลขประจำตัว<input id="sid" data-in="sid" inputmode="numeric" autocomplete="off" value="${esc(it.id)}"></label><label class="grow">ชื่อ<input id="sname" data-in="sname" autocomplete="off" value="${esc(it.name)}"></label></div>
  <div id="idnote">${idNote(it, c)}</div>
  ${d.length ? `<div><h3>ควรดู ${d.length} ข้อ</h3>${d.map(([f, i]) => `<div class="row" style="gap:4px 14px">${answers(tpl, ex, it.ans, 'ans', [i])}<small>${FLAG[f]}</small><button data-act="okq" data-i="${i}" style="min-height:38px;padding:4px 12px">ใช้ตามนี้</button></div>`).join('')}</div>` : ''}
  <details ${st.all ? 'open' : ''} id="alld"><summary>ดูและแก้คำตอบทุกข้อ</summary><div class="key">${answers(tpl, ex, it.ans, 'ans')}</div></details>
  <div class="row"><button class="main big grow" data-act="save" ${low(it) && !it.sure ? 'disabled' : ''} id="saveb">${c ? 'บันทึกทับของเดิม' : 'บันทึกคะแนน'}</button><button class="big" data-act="skip">ไม่บันทึกแผ่นนี้</button></div>
  <small>แอปไม่เก็บรูปกระดาษคำตอบไว้ เก็บเฉพาะเลขประจำตัว ชื่อ และคำตอบ</small></div></div></div>`;
}
const idNote = (it, c = clash(it)) => c ? `<p class="note">เลขนี้มีคะแนนอยู่แล้ว${c[1].name ? ' (' + esc(c[1].name) + ')' : ''}</p>` : !/^\d+$/.test(it.id) ? '<p class="note">อ่านเลขประจำตัวไม่ครบ กรอกเองได้ในช่องด้านบน</p>' : stranger(it) ? `<p class="note">${school().has(bare(it.id)) ? `เลขนี้คือ ${esc(school().get(bare(it.id)).name)} ห้อง ${esc(school().get(bare(it.id)).room)} ซึ่งไม่อยู่ในห้องที่เลือกไว้` : `ไม่พบเลขนี้ในรายชื่อของชุดนี้ ตรวจว่าอ่านหรือฝนถูกไหม${full() ? '' : ' <button data-act="seek">ค้นทั้งโรงเรียน</button>'}`}</p>` : '';

function cornerView() {
  return `<div class="stackv"><h2>${st.corner.marks ? 'ให้จุดทั้งสี่อยู่กลางสี่เหลี่ยมดำ' : 'ลากจุดทั้งสี่ให้ตรงมุมกระดาษ'}</h2><p>${st.corner.marks ? (st.corner.found ? 'พบสี่เหลี่ยมดำครบ 4 มุมแล้ว ตรวจดูว่าตรงหรือไม่' : 'ลากแต่ละจุดไปวางกลางสี่เหลี่ยมดำ') : st.corner.ok ? 'ไม่พบสี่เหลี่ยมดำครบ 4 มุม จึงใช้ขอบกระดาษแทน ตรวจดูว่าตรงหรือไม่' : 'แอปหามุมได้ไม่ชัด ถ้ากระดาษมีสี่เหลี่ยมดำให้กด “ใช้สี่เหลี่ยมดำ” ถ้าไม่มีให้ลากไปที่มุมกระดาษ'}</p>
  <div class="stage" style="max-width:640px;max-height:none"><div><canvas id="cv"></canvas><svg id="ov"></svg></div></div>
  <div class="row"><button class="main" data-act="cornerOk">ใช้มุมนี้</button><button data-act="rot">หมุนรูป</button><button data-act="cornerMode">${st.corner.marks ? 'ใช้ขอบกระดาษ' : 'ใช้สี่เหลี่ยมดำ'}</button><button data-act="cancel">ยกเลิก</button></div></div>`;
}
const stepBar = n => `<ol class="stepbar">${['กระดาษคำตอบ', 'เฉลย', 'ผู้สอบ'].map((s, i) => `<li ${i + 1 === n ? 'aria-current="step"' : ''} class="${i + 1 < n ? 'done' : ''}"><b>${i + 1}</b>${s}</li>`).join('')}</ol>`;
function paperView() {
  const l = byTime(data.templates);
  return `<div class="stackv">${stepBar(1)}<h2>จะใช้กระดาษคำตอบแบบไหน</h2>
  <div class="ways"><button class="main big" data-act="newSheet">สร้างกระดาษใหม่<small>เลือกจำนวนข้อ แล้วพิมพ์จาก PDF</small></button>${pickFile('tpl', '<span>ถ่ายรูปกระดาษที่มีอยู่<small>ใช้แผ่นเปล่าที่ยังไม่ฝน</small></span>', { cam: 1, cls: 'big' })}${pickFile('tpl', '<span>เลือกรูปกระดาษจากเครื่อง<small>รูปแผ่นเปล่าที่ถ่ายไว้แล้ว</small></span>', { cls: 'big' })}</div>
  ${l.length ? `<div><h3>หรือใช้กระดาษที่เคยทำไว้</h3><ul class="list">${l.map(([k, t]) => { const used = Object.values(data.exams).filter(e => e.tpl === k).length; return `<li class="item"><div><b>${esc(t.name)}</b><br><small>${maxQ(t)} ข้อ${t.blocks.some(b => b.kind === 'id') ? '' : ' ไม่มีช่องฝนเลขประจำตัว'}${used ? ` ใช้อยู่ ${used} ชุด` : ''}</small></div><div class="row"><button class="main" data-act="newExam" data-v="${esc(k)}">ใช้กระดาษนี้</button>${t.sheet ? `<button data-act="pdf" data-v="${esc(k)}">PDF</button>` : ''}<details class="more"><summary>จัดการ</summary><div class="row"><button data-act="${t.sheet ? 'editSheet' : 'editTpl'}" data-v="${esc(k)}">${t.sheet ? 'ทำแบบใหม่จากอันนี้' : 'แก้ไข'}</button><button data-act="del" data-k="templates" data-v="${esc(k)}">ลบ</button></div></details></div></li>`; }).join('')}</ul></div>` : ''}</div>`;
}
function sheetView() {
  const p = st.sheet, o = (v, l, s) => `<option value="${v}" ${v == s ? 'selected' : ''}>${l}</option>`;
  return `<div class="stackv">${stepBar(1)}<h2>สร้างกระดาษคำตอบ</h2><div class="two"><div class="stackv">
  <label>หัวกระดาษ<input id="stitle" data-in="sh" data-k="title" value="${esc(p.title)}"></label>
  <label>บรรทัดรอง<input id="ssub" data-in="sh" data-k="sub" value="${esc(p.sub)}" placeholder="โรงเรียน วิชา ชั้น ภาคเรียน"></label>
  <div class="row"><label class="grow">จำนวนข้อ<input id="sn" type="number" min="1" max="200" data-in="sh" data-k="n" value="${p.n}"></label><label class="grow">ตัวเลือกต่อข้อ<select id="so" data-in="sh" data-k="opts">${[2, 3, 4, 5, 6].map(v => o(v, v, p.opts)).join('')}</select></label></div>
  <div class="row"><label class="grow">ตัวเลือกพิมพ์เป็น<select id="sl" data-in="sh" data-k="letters">${o('th', 'ก ข ค ง', p.letters)}${o('en', 'A B C D', p.letters)}${o('num', '1 2 3 4', p.letters)}</select></label><label class="grow">หลักเลขประจำตัว<select id="sd" data-in="sh" data-k="digits">${o(0, 'ไม่มีช่องฝน', p.digits)}${Array.from({ length: 13 }, (_, i) => o(i + 1, i + 1 + ' หลัก', p.digits)).join('')}</select></label></div>
  <p class="note" id="smax" hidden></p>
  <label>ชื่อเรียกในแอป<input id="sname2" data-in="sh" data-k="name" value="${esc(p.name)}" placeholder="เช่น ปลายภาค 40 ข้อ"></label>
  <div class="row"><button class="main big grow" data-act="saveSheet">ดาวน์โหลด PDF แล้วไปตั้งเฉลย</button></div>
  <small>พิมพ์บนกระดาษ A4 ขนาดจริง 100% และอย่าให้สี่เหลี่ยมดำที่มุมถูกตัด</small></div>
  <div class="stage" style="max-height:none;border:1.5px solid var(--line)"><div><canvas id="scv" aria-label="ตัวอย่างกระดาษคำตอบ"></canvas></div></div></div></div>`;
}
let sheetJob = 0;
async function drawSheet() {
  const p = st.sheet, job = ++sheetJob, { max } = Sheet.limits(p), m = $('#smax'); m.hidden = p.n <= max; m.textContent = `กระดาษหนึ่งแผ่นใส่แบบนี้ได้ไม่เกิน ${max} ข้อ ลดจำนวนข้อ ตัวเลือก หรือตัดช่องเลขประจำตัวออก`; $('[data-act=saveSheet]').disabled = p.n > max;
  const c = await Sheet.draw(document.createElement('canvas'), p, 6), cv = $('#scv'); if (!cv || job !== sheetJob) return; cv.width = c.width; cv.height = c.height; cv.getContext('2d').drawImage(c, 0, 0);
}
const bName = b => b.kind === 'id' ? 'เลขประจำตัว' : `ข้อ ${b.start}–${b.start + (b.dir === 'row' ? b.ys.length : b.xs.length) - 1}`;
function tplEdit() {
  const t = st.tpl, b = t.blocks[t.sel], used = {}; let dup = false;
  t.blocks.forEach(b => { if (b.kind === 'q') for (let i = 0; i < (b.dir === 'row' ? b.ys.length : b.xs.length); i++) { if (used[b.start + i]) dup = true; used[b.start + i] = 1; } });
  return `<div class="stackv">${stepBar(1)}<div><h2>วงคำตอบตรงกับกระดาษไหม</h2><p>${t.blocks.length ? `แอปพบ ${maxQ(t)} ข้อ${t.blocks.some(b => b.kind === 'id') ? ' และช่องเลขประจำตัว' : ''} ถ้าวงสีทับวงบนกระดาษพอดี กด “ใช้กระดาษคำตอบนี้” ได้เลย` : 'แอปหาวงคำตอบในรูปนี้ไม่พบ ถ่ายใหม่ให้ชัดขึ้น หรือกด “เพิ่มกลุ่ม” แล้วลากไปวางทับเอง'}</p></div>
  <div class="two"><div class="stage" style="max-height:none"><div><canvas id="cv"></canvas><svg id="ov"></svg></div></div>
  <div class="stackv">${dup ? '<div class="note row"><span class="grow">มีเลขข้อซ้ำกัน</span><button data-act="renum">เรียงเลขข้อใหม่</button></div>' : ''}
  <label>ตัวเลือกบนกระดาษพิมพ์เป็น<select id="tlet" data-ch="t" data-k="letters"><option value="th" ${t.letters === 'th' ? 'selected' : ''}>ก ข ค ง</option><option value="en" ${t.letters === 'en' ? 'selected' : ''}>A B C D</option><option value="num" ${t.letters === 'num' ? 'selected' : ''}>1 2 3 4</option></select></label>
  <label>ชื่อเรียกในแอป<input id="tname" data-in="tname" value="${esc(t.name)}" placeholder="เช่น กระดาษคำตอบกลางภาค"></label>
  <div class="row"><button class="main big grow" data-act="saveTpl" ${dup || !t.blocks.some(b => b.kind === 'q') ? 'disabled' : ''}>ใช้กระดาษคำตอบนี้</button></div>
  <details id="tune" ${t.tune || !t.blocks.length ? 'open' : ''}><summary>วงไม่ตรง ปรับตำแหน่งเอง</summary><div class="stackv" style="gap:12px"><p>แตะกลุ่มในรูปเพื่อเลือก ลากกลางกลุ่มเพื่อย้าย ลากจุดที่มุมเพื่อปรับขนาด</p><div class="row">${t.blocks.map((b, i) => `<button data-act="sel" data-v="${i}" ${i === t.sel ? 'class="main"' : ''}>${bName(b)}</button>`).join('')}<button data-act="addB">เพิ่มกลุ่ม</button></div>
  ${b ? `<div class="info stackv" style="gap:12px"><label>กลุ่มนี้คือ<select id="bkind" data-ch="b" data-k="kind"><option value="q" ${b.kind === 'q' ? 'selected' : ''}>คำตอบ</option><option value="id" ${b.kind === 'id' ? 'selected' : ''}>เลขประจำตัวนักเรียน</option></select></label>
  ${b.kind === 'q' ? `<div class="row"><label class="grow">เริ่มที่ข้อ<input id="bstart" type="number" min="1" data-ch="b" data-k="start" value="${b.start}"></label><label class="grow">การเรียงข้อ<select id="bdir" data-ch="b" data-k="dir"><option value="row" ${b.dir === 'row' ? 'selected' : ''}>แถวละข้อ</option><option value="col" ${b.dir === 'col' ? 'selected' : ''}>คอลัมน์ละข้อ</option></select></label></div>` : `<label>แถวบนสุดคือเลข<select id="bzero" data-ch="b" data-k="zero"><option value="0" ${b.zero ? '' : 'selected'}>0</option><option value="1" ${b.zero ? 'selected' : ''}>1</option></select></label>`}
  <div class="row"><label class="grow">จำนวนแถว<input id="brows" type="number" min="1" max="100" data-ch="b" data-k="rows" value="${b.ys.length}"></label><label class="grow">จำนวนคอลัมน์<input id="bcols" type="number" min="1" max="60" data-ch="b" data-k="cols" value="${b.xs.length}"></label></div>
  <div class="row"><button data-act="delB">ลบกลุ่มนี้</button></div></div>` : ''}</div></details></div></div></div>`;
}
const rosterNote = e => { const n = e.who === 'all' ? schoolN() : expectedN(e), t = data.templates[e.tpl], d = t?.blocks.find(b => b.kind === 'id')?.xs.length, long = d ? roster(e).filter(s => bare(s.id).length > d).length : 0; return (n ? `รวม ${n.toLocaleString()} คน` : '') + (long ? ` แต่ ${long} คนมีรหัสยาวกว่าช่องฝน ${d} หลักบนกระดาษนี้` : ''); };
const XFILE = (to, l, cls) => `<label class="file ${cls}">${l}<input type="file" accept=".xlsx,.xls,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel,text/csv" ${to === 'school' ? 'multiple' : ''} data-file="roster" data-to="${to}"></label>`;
/* rows of the open file as students; for the school list every sheet counts, and a sheet without a room column takes its room from the heading or the sheet's name */
function impTake() {
  const m = st.imp, seen = new Map(), list = []; let dup = 0, bad = 0;
  for (const i of m.every ? m.sheets.keys() : [m.at]) {
    const s = m.sheets[i], t = Roster.take(s.rows, m.maps[i]), sure = Roster.above(s.rows, m.maps[i], s.name), back = sure || (m.sheets.length > 1 && /\d/.test(s.name) ? Roster.label('', s.name.replace(/[-_.](?=\d+$)/, '/')) : ''); dup += t.dup; bad += t.bad;
    for (const x of t.list) {              // the same student again, as on an exam sign-in sheet: keep one, with the room that is stated in full
      const had = seen.get(bare(x.id)), y = { ...x, room: x.room || m.fix || back, weak: !x.room && !m.fix && !sure };
      if (had) { dup++; if (had.weak && !y.weak) Object.assign(had, y); continue; } seen.set(bare(x.id), y); list.push(y);
    }
  }
  return { list, dup, bad };
}
function importView() {
  const m = st.imp, s = m.sheets[m.at], map = m.maps[m.at], head = map.head >= 0 ? s.rows[map.head] : [], w = Math.max(0, ...s.rows.map(r => r.length)), { list, dup, bad } = impTake(), sch = m.to === 'school', had = sch ? schoolN() : Roster.parse(st.edit.roster).length, by = {};
  list.forEach(x => by[x.room || NOROOM] = (by[x.room || NOROOM] || 0) + 1);
  const col = (k, l) => `<label class="grow" style="flex-basis:130px">${l}<select id="im_${k}" data-ch="imap" data-k="${k}"><option value="-1">ไม่มี</option>${Array.from({ length: w }, (_, i) => `<option value="${i}" ${map[k] === i ? 'selected' : ''}>${XLSX.utils.encode_col(i)} ${esc((head[i] || s.rows.slice(map.head + 1).find(r => r[i])?.[i] || '').slice(0, 24))}</option>`).join('')}</select></label>`;
  return `<div class="info stackv" style="gap:12px" id="imp"><h3>ตรวจก่อนนำเข้า</h3>
  ${list.length ? `<div><b>พบ ${list.length.toLocaleString()} คน</b>${dup ? ` ข้ามรหัสซ้ำ ${dup} แถว` : ''}${bad ? ` ข้ามรหัสที่ไม่ใช่ตัวเลข ${bad} แถว` : ''}${sch ? `<br>${Object.entries(by).sort((x, y) => x[0].localeCompare(y[0], 'th', { numeric: true })).map(([l, n]) => `${esc(l)} (${n})`).join(', ')}` : ''}<br><small>${list.slice(0, 3).map(x => esc([x.id, x.name, x.room, x.no && 'เลขที่ ' + x.no].filter(Boolean).join('  '))).join('<br>')}${list.length > 3 ? '<br>…' : ''}</small></div>` : '<p class="note">ยังไม่พบรหัสนักเรียนที่เป็นตัวเลข เลือกคอลัมน์รหัสด้านล่างให้ถูกต้อง</p>'}
  ${sch && by[NOROOM] ? `<label>มี ${by[NOROOM]} คนที่ไม่มีห้อง ให้ใส่เป็นห้อง<input id="im_fix" data-ch="ifix" value="${esc(m.fix)}" placeholder="เช่น ม.5/1 หรือเว้นว่างไว้"></label>` : ''}
  <div class="row"><button class="main" data-act="impOk" data-v="${sch ? 'add' : 'new'}" ${list.length ? '' : 'disabled'}>${had && !sch ? 'แทนที่รายชื่อเดิม' : had ? 'เพิ่มและอัปเดต' : `นำเข้า ${list.length.toLocaleString()} คน`}</button>${had ? `<button data-act="impOk" data-v="${sch ? 'new' : 'add'}" ${list.length ? '' : 'disabled'}>${sch ? 'ลบของเดิมแล้วใช้ไฟล์นี้' : 'เพิ่มต่อจากเดิม'}</button>` : ''}<button data-act="impNo">ยกเลิก</button></div>
  <details id="imcols" ${m.cols || !list.length ? 'open' : ''}><summary>คอลัมน์ไม่ถูก เลือกเอง</summary><div class="stackv" style="gap:12px">${m.sheets.length > 1 ? `<label>แผ่นงาน<select id="im_sheet" data-ch="isheet">${m.sheets.map((x, i) => `<option value="${i}" ${i === m.at ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select></label>${sch ? `<label class="row"><input type="checkbox" id="im_every" data-ch="ievery" ${m.every ? 'checked' : ''}> นำเข้าทุกแผ่นงาน</label>` : ''}` : ''}<div class="row">${col('id', 'รหัสนักเรียน')}${col('pre', 'คำนำหน้า')}${col('first', 'ชื่อ')}${col('last', 'นามสกุล')}${col('grade', 'ชั้น')}${col('room', 'ห้อง')}${col('no', 'เลขที่')}</div></div></details></div>`;
}
const ROLE = () => ({ out: 'เข้าสู่ระบบด้วย Google เพื่อใช้รายชื่อของโรงเรียน', wait: 'กำลังตรวจสิทธิ์', none: `บัญชี ${share?.email || 'นี้'} ยังไม่มีสิทธิ์ดูรายชื่อ ให้แอดมินเพิ่มอีเมลนี้` })[role] || 'แอดมินยังไม่ได้นำเข้ารายชื่อ';
const staffView = () => `<details id="staff" ${st.staff ? 'open' : ''}><summary>ครูที่เปิดดูรายชื่อได้ (${staff.length} คน)</summary><div class="stackv" style="gap:12px"><p class="mute">ครูในรายการนี้เลือกห้องและเห็นชื่อนักเรียนได้ แต่แก้ไม่ได้ ใช้อีเมล Google ที่ครูเข้าสู่ระบบ</p>${staff.length ? `<ul class="list">${staff.map(m => `<li class="row"><span class="grow" style="overflow-wrap:anywhere">${esc(m)}</span><button data-act="staffNo" data-v="${esc(m)}">เอาออก</button></li>`).join('')}</ul>` : ''}<label>เพิ่มอีเมลครู<textarea id="smails" rows="3" spellcheck="false" autocapitalize="off" placeholder="วางได้หลายอีเมล บรรทัดละคน"></textarea></label><div class="row"><button data-act="staffAdd">เพิ่ม</button></div></div></details>`;
function peopleView() {
  const n = schoolN();
  if (!canEdit() && !n) return `<div class="info row"><span class="grow">${esc(ROLE())}</span>${role === 'out' ? '<button class="main" data-act="signIn">เข้าสู่ระบบ</button>' : ''}</div>`;
  if (st.room) {
    const r = data.students[st.room.k]; if (!r) { st.room = null; return peopleView(); }
    if (!canEdit()) return `<div class="stackv"><div><table><thead><tr><th>เลขที่</th><th>รหัส</th><th>ชื่อ</th></tr></thead><tbody>${r.list.map(s => `<tr><td>${esc(s.no)}</td><td>${esc(s.id)}</td><td>${esc(s.name)}</td></tr>`).join('')}</tbody></table></div></div>`;
    return `<div class="stackv"><label>ชื่อห้อง<input id="rlabel" data-in="rlabel" value="${esc(st.room.label)}"></label><label>รายชื่อ ${r.list.length} คน<textarea id="rtext" data-in="rtext" rows="16" spellcheck="false">${esc(st.room.text)}</textarea><small>บรรทัดละคน เรียงเป็น รหัส ชื่อ คั่นด้วยแท็บแล้วตามด้วยเลขที่ถ้ามี เพิ่ม ลบ หรือแก้ในช่องนี้ได้เลย</small></label><div class="row"><button class="main big grow" data-act="roomSave">บันทึก</button></div><div class="row under"><button data-act="roomDel">ลบทั้งห้อง</button></div></div>`;
  }
  const f = (st.q || '').trim(), hit = f ? seekFor(f) : null;
  return `<div class="stackv">${n ? '' : '<p>นำเข้ารายชื่อทั้งโรงเรียนครั้งเดียว ตอนสร้างชุดข้อสอบแค่เลือกห้อง ไฟล์ต้องมีรหัสนักเรียน ชื่อ และชั้นหรือห้อง จะแยกห้องละแผ่นงานก็ได้</p>'}
  ${!canEdit() ? '<p class="mute">ดูได้อย่างเดียว การแก้รายชื่อเป็นหน้าที่ของแอดมิน</p>' : st.imp ? importView() : `<div class="row">${XFILE('school', n ? 'นำเข้าเพิ่มหรืออัปเดตจาก Excel' : 'นำเข้าจาก Excel', 'big' + (n ? '' : ' main'))}</div>`}
  ${n && !st.imp ? `<label>ค้นหา ${n.toLocaleString()} คน<input id="pq" data-in="pq" value="${esc(st.q || '')}" placeholder="รหัสหรือชื่อ" autocomplete="off"></label><div id="plist">${peopleList(hit)}</div>${role === 'admin' ? staffView() : ''}${canEdit() ? '<div class="row under"><button data-act="schoolDel">ลบรายชื่อทั้งโรงเรียน</button></div>' : ''}` : role === 'admin' && !st.imp ? staffView() : ''}</div>`;
}
const seekFor = f => [...school().values()].filter(s => s.id.includes(f) || s.name.includes(f)).slice(0, 40);
const peopleList = hit => hit ? (hit.length ? `<ul class="list">${hit.map(s => `<li><button class="pickrow" data-act="room" data-v="${roomKey(s.room)}"><span><b>${esc(s.name || s.id)}</b><small>${esc(s.id)} ห้อง ${esc(s.room)}${s.no ? ' เลขที่ ' + esc(s.no) : ''}</small></span><i aria-hidden="true">›</i></button></li>`).join('')}</ul>` : '<p>ไม่พบ</p>') : `<div class="roomgrid">${rooms().map(r => `<button data-act="room" data-v="${esc(r.k)}"><b>${esc(r.label).replace(/-/g, '&#8209;')}</b><small>${r.n} คน</small></button>`).join('')}</div>`;
/* step 3: which students sit the exam */
function whoView(e) {
  const n = schoolN(), who = e.who || 'none', opt = (v, l, d, off) => `<label class="opt ${off ? 'off' : ''}"><input type="radio" name="who" value="${v}" data-ch="who" ${who === v ? 'checked' : ''} ${off ? 'disabled' : ''}><span><b>${l}</b><small>${d}</small></span></label>`;
  return `<div><h2>ใครสอบชุดนี้บ้าง</h2></div><div class="stackv" style="gap:10px">${opt('none', 'ไม่ระบุห้อง', 'ตรวจได้เลย คะแนนจะแสดงเป็นเลขประจำตัว')}${opt('rooms', 'เลือกห้อง', 'แสดงชื่อ และบอกได้ว่าใครยังไม่ส่ง', !n)}${who === 'rooms' ? `<div class="roomgrid">${rooms().map(r => `<label class="chip"><input type="checkbox" data-ch="proom" value="${esc(r.k)}" ${(e.rooms || []).includes(r.k) ? 'checked' : ''}><span><b>${esc(r.label).replace(/-/g, '&#8209;')}</b><small>${r.n} คน</small></span></label>`).join('')}</div>` : ''}${opt('all', 'ทั้งโรงเรียน', n ? `แสดงชื่อจากนักเรียนทั้งหมด ${n.toLocaleString()} คน` : 'แสดงชื่อจากนักเรียนทั้งหมด', !n)}</div>
  ${n ? '' : !canEdit() ? `<div class="info">${esc(ROLE())}</div>` : st.imp?.to === 'school' ? importView() : `<div class="info row"><span class="grow">ยังไม่มีรายชื่อนักเรียนในระบบ นำเข้าครั้งเดียว ใช้ได้ทุกชุดข้อสอบ</span>${XFILE('school', 'นำเข้าทั้งโรงเรียน', '')}</div>`}
  <details id="own" ${st.own || e.roster || st.imp?.to === 'exam' ? 'open' : ''}><summary>ใส่รายชื่อเฉพาะชุดนี้</summary><div class="stackv" style="gap:12px"><div class="row">${XFILE('exam', 'นำเข้าจาก Excel', '')}</div>${st.imp?.to === 'exam' ? importView() : ''}<label>หรือพิมพ์เอง<textarea id="eroster" data-in="eroster" rows="5" spellcheck="false" placeholder="00101 ชื่อ นามสกุล&#10;00102 ชื่อ นามสกุล">${esc(e.roster)}</textarea></label></div></details>
  <p class="mute" id="rnote">${rosterNote(e)}</p>`;
}
function examEdit() {
  const e = st.edit, t = data.templates[e.tpl], set = e.key.slice(0, e.n).filter(Boolean).length, all = !!e.old;
  const papers = `<label class="grow">กระดาษคำตอบ<select id="etpl" data-ch="etpl">${t ? '' : '<option value="">เลือกกระดาษคำตอบ</option>'}${byTime(data.templates).map(([k, x]) => `<option value="${esc(k)}" ${k === e.tpl ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select></label>`;
  const key = `<label>ชื่อชุดข้อสอบ<input id="ename" data-in="ename" value="${esc(e.name)}" placeholder="เช่น คณิตศาสตร์ ม.2/1 กลางภาค"></label>${all ? papers : ''}
  ${t ? `<div class="row"><label class="grow">จำนวนข้อที่ใช้<input id="en" type="number" min="1" max="${maxQ(t)}" data-ch="en" value="${e.n}"></label><label class="grow">คะแนนต่อข้อ<input id="epts" type="number" min="0.25" step="0.25" data-ch="epts" value="${e.pts}"></label></div>
  <div><div class="row"><h2 class="grow">เฉลย <small id="kset">ตั้งแล้ว ${set} จาก ${e.n} ข้อ</small></h2>${pickFile('key', 'อ่านจากรูปแผ่นเฉลย', {})}</div><p class="mute">แตะคำตอบที่ถูก เลือกได้มากกว่าหนึ่งถ้าข้อนั้นยอมรับหลายคำตอบ</p></div>
  <div class="key">${Array.from({ length: e.n }, (_, i) => `<div class="q"><b>${i + 1}</b>${Array.from({ length: optsOf(t, i + 1) }, (_, o) => `<button data-act="key" data-i="${i}" data-o="${o}" aria-pressed="${(e.key[i] || '').includes(o)}" aria-label="ข้อ ${i + 1} ${letters(t)[o]}">${letters(t)[o]}</button>`).join('') || '<small>กระดาษนี้ไม่มีข้อนี้</small>'}</div>`).join('')}</div>` : ''}`;
  const names = whoView(e);
  if (all) return `<div class="stackv">${key}${names}<div class="row"><button class="main big grow" data-act="saveExam" ${t ? '' : 'disabled'}>บันทึก</button></div><div class="row under"><button data-act="del" data-k="exams" data-v="${esc(e.id)}">ลบชุดข้อสอบนี้</button></div></div>`;
  return e.step === 3 ? `<div class="stackv">${stepBar(3)}${names}<div class="row"><button class="main big grow" data-act="saveExam">บันทึกชุดข้อสอบ</button></div></div>`
    : `<div class="stackv">${stepBar(2)}${key}<div class="row"><button class="main big grow" data-act="toNames">ถัดไป เลือกผู้สอบ</button></div></div>`;
}
function resultsView() {
  const id = curExam(); if (!id) return '<p>ยังไม่มีคะแนน</p>';
  const ex = data.exams[id], tpl = data.templates[ex.tpl];
  if (st.view && data.results[id]?.recs[st.view.rid]) {
    const v = st.view, g = grade(ex, v.ans);
    return `<div class="stackv"><div class="row"><label class="grow">เลขประจำตัว<input id="vid" data-in="vid" inputmode="numeric" value="${esc(v.id)}"></label><label class="grow">ชื่อ<input id="vname" data-in="vname" value="${esc(v.name)}"></label></div><div class="score">${g.pts}<small> / ${g.max} คะแนน</small></div>${tpl ? `<div class="key">${answers(tpl, ex, v.ans, 'vans')}</div><small>วงสีเข้มคือคำตอบของนักเรียน ขอบเขียวคือเฉลย</small>` : ''}<div class="row"><button class="main" data-act="saveView">บันทึก</button><button data-act="cancel">กลับ</button><button data-act="delRec">ลบผลของคนนี้</button></div></div>`;
  }
  const R = sorted(id), P = R.map(r => r.g.pts), n = R.length, max = R[0]?.g.max || 0, avg = n ? P.reduce((a, b) => a + b, 0) / n : 0, sd = n ? Math.sqrt(P.reduce((a, b) => a + (b - avg) ** 2, 0) / n) : 0;
  const done = new Set(R.map(r => bare(r.id))), wait = wants(ex).length, miss = wait ? [] : expected(ex).filter(s => !done.has(bare(s.id)));
  return `<div class="stackv">
  ${!n ? undoBar(id) + '<p>ชุดนี้ยังไม่มีคะแนน</p><div class="row"><button class="main" data-act="tab" data-v="scan">ไปตรวจ</button></div>' : `
  <div class="stats"><div><b>${n}</b>คน</div><div><b>${avg.toFixed(1)}</b>เฉลี่ยจาก ${max}</div><div><b>${Math.max(...P)}</b>สูงสุด</div><div><b>${Math.min(...P)}</b>ต่ำสุด</div><div><b>${sd.toFixed(1)}</b>ส่วนเบี่ยงเบน</div></div>
  <div class="row"><button class="main" data-act="xlsx">ดาวน์โหลด Excel</button>${mode === 'db' && !slow ? `<button data-act="gsheet">${ex.sheet ? 'อัปเดต Google Sheets' : 'ส่งไป Google Sheets'}</button>${ex.sheet ? `<a class="file" target="_blank" rel="noopener" href="https://docs.google.com/spreadsheets/d/${esc(encodeURIComponent(ex.sheet))}/edit">เปิดชีต</a>` : ''}` : ''}<button data-act="toItems">วิเคราะห์ข้อสอบ</button><button data-act="copy">คัดลอกตาราง</button>${st.pick ? '' : '<button data-act="pick">เลือกลบคะแนน</button>'}</div>
  ${undoBar(id)}${st.pick ? pickBar(id, R) : ''}
  <table><thead><tr><th>เลขประจำตัว</th><th>ชื่อ</th><th class="n">คะแนน</th><th class="n">${st.pick ? 'ลบ' : ''}</th></tr></thead><tbody>${R.map(r => `<tr><td>${esc(r.id || '–')}</td><td>${esc(r.name)}</td><td class="n"><b>${r.g.pts}</b></td><td class="n">${st.pick ? `<label class="tick"><input type="checkbox" data-ch="pick" value="${esc(r.rid)}" aria-label="เลือก ${esc(r.id)} ${esc(r.name)}" ${st.pick.has(r.rid) ? 'checked' : ''}></label>` : `<button data-act="view" data-v="${esc(r.rid)}">ดู</button>`}</td></tr>`).join('')}</tbody></table>
  ${wait ? '<p class="mute">กำลังโหลดรายชื่อห้องที่เลือก</p>' : ''}${miss.length ? `<details><summary>ยังไม่ได้ตรวจ ${miss.length} คน</summary><p>${miss.map(m => esc([m.id, m.name, m.room].filter(Boolean).join(' '))).join('<br>')}</p></details>` : ''}
  ${itemView(id, R)}`}</div>`;
}
const undoBar = id => st.undo?.exam === id ? `<div class="info row"><span class="grow">ลบคะแนนแล้ว ${Object.keys(st.undo.set).length} คน</span><button data-act="undoDel">เลิกทำ</button></div>` : '';
function pickBar(id, R) {
  const n = R.filter(r => st.pick.has(r.rid)).length;
  return st.sure ? `<div class="note" id="pbar"><b>ลบคะแนน ${n} คนจาก “${esc(data.exams[id].name)}” ใช่ไหม</b><p>เฉลยและรายชื่อนักเรียนยังอยู่ ถ้ายังไม่มีสำเนา ให้ดาวน์โหลด Excel ก่อน</p><div class="row" style="margin-top:10px"><button class="danger" data-act="delPick">ลบ ${n} คน</button><button data-act="delNo">ไม่ลบ</button></div></div>`
    : `<div class="info row" id="pbar"><label class="row grow"><input type="checkbox" id="pall" data-ch="pall" ${n === R.length ? 'checked' : ''}> เลือกทั้งหมด ${R.length} คน</label><button class="danger" data-act="askPick" ${n ? '' : 'disabled'}>ลบที่เลือก ${n} คน</button><button data-act="pickNo">ยกเลิก</button></div>`;
}
const analyse = (id, R = sorted(id)) => { const ex = data.exams[id]; return Items.run(R.map(r => r.g.ok), R.map(r => Array.from({ length: ex.n }, (_, i) => ex.key[i] ? right(r.ans[i] || '', ex.key[i]) : null)), ex.n); };
function itemView(id, R) {
  const a = analyse(id, R), L = a.items.map((x, i) => x && { ...x, i }).filter(Boolean), ok = L.filter(x => x.verdict === 'ใช้ได้').length, list = st.weak ? L.filter(x => x.verdict !== 'ใช้ได้') : L; if (!L.length) return '';
  return `<div class="stackv" style="gap:12px"><div><h2>วิเคราะห์ข้อสอบรายข้อ</h2><p>${a.N < 4 ? 'ต้องมีผลอย่างน้อย 4 คนจึงคิดค่าอำนาจจำแนกได้' : `ใช้ได้ ${ok} จาก ${L.length} ข้อ`}</p></div>
  ${a.N >= 4 && a.N < 30 ? `<p class="note">มีผู้สอบ ${a.N} คน ค่าที่ได้ยังแกว่งมาก ควรมีอย่างน้อย 30 คนก่อนตัดสินคุณภาพข้อสอบ</p>` : ''}
  ${a.N >= 4 ? (st.rep ? `<div class="info stackv" style="gap:12px" id="rep"><div class="row"><label style="flex:0 1 110px">ตารางที่<input id="rno" data-in="rno" value="${esc(st.rep.no)}"></label><label class="grow">ชื่อแบบทดสอบ<input id="rtitle" data-in="rtitle" value="${esc(st.rep.title)}"></label></div><div class="row"><button class="main" data-act="repGo">ดาวน์โหลด PDF</button><button data-act="repNo">ยกเลิก</button></div></div>` : '<div class="row"><button class="main" data-act="rep">ส่งออก PDF</button></div>') : ''}
  <label class="row"><input type="checkbox" id="weak" data-ch="weak" ${st.weak ? 'checked' : ''}> แสดงเฉพาะข้อที่ควรดู</label>
  <table id="items"><thead><tr><th>ข้อ</th><th>ความยากง่าย (p)</th><th>อำนาจจำแนก (r)</th><th>สรุป</th></tr></thead><tbody>${list.map(x => `<tr><td><b>${x.i + 1}</b></td><td><b>${x.p.toFixed(2)}</b> ${x.level}<i class="pb" style="--v:${x.p * 100}%"></i></td><td><b>${x.r === null ? '–' : x.r.toFixed(2)}</b> ${x.r === null ? '' : x.power}</td><td class="${x.verdict === 'ใช้ได้' ? 'good' : x.r === null ? '' : 'weak'}">${x.verdict}</td></tr>`).join('')}</tbody></table>
  <details><summary>เกณฑ์และวิธีคิด</summary><p><b>ค่าความยากง่าย (p)</b> = (H + L) ÷ ${2 * a.k} ค่ามากแปลว่าง่าย ช่วงที่เหมาะคือ 0.20–0.80</p><p><b>ค่าอำนาจจำแนก (r)</b> = (H − L) ÷ ${a.k} ควรได้ 0.20 ขึ้นไป</p><p>H และ L คือจำนวนคนที่ตอบถูกในกลุ่มคะแนนสูงและกลุ่มคะแนนต่ำ ชุดนี้ใช้กลุ่มละ ${a.k} คน (${a.share === .5 ? 'ครึ่งหนึ่ง เพราะผู้สอบไม่ถึง 40 คน' : '27% ของผู้สอบ'}) ถ้าคะแนนเท่ากัน เรียงตามเลขประจำตัว</p><p>ค่า r ติดลบแปลว่าคนคะแนนต่ำตอบถูกมากกว่าคนคะแนนสูง ให้ตรวจเฉลยข้อนั้นก่อน</p></details></div>`;
}
const sorted = id => recs(id).map(([rid, r]) => { const ans = r.a.split(','); return { rid, id: r.id, name: r.name || nameOf(data.exams[id], r.id), ans, g: grade(data.exams[id], ans) }; }).sort((a, b) => (+a.id || 1e15) - (+b.id || 1e15));

/* ---------- drawing after each render ---------- */
function after() {
  if (st.sheet && !st.work) { drawSheet(); return; }
  main.querySelectorAll('input[type=file]').forEach(i => i.addEventListener('change', picked));
  const cv = $('#cv'); if (!cv) return;
  if (st.corner) { paint(cv, st.corner.g); drawCorners(); }
  else if (st.tpl) { paint(cv, st.tpl.flat); drawBlocks(); }
  else if (st.queue.length) drawMarks(cv);
}
function drawMarks(cv) {
  const it = st.queue[st.cur], ex = data.exams[st.exam], tpl = data.templates[ex.tpl]; paint(cv, it.r.flat);
  const x = cv.getContext('2d');
  const ring = (b, r, c, col, dash) => { let [px, py] = OMR.centre(b, r, c); const s = OMR.localShift(it.r.local, px, py); x.beginPath(); x.setLineDash(dash ? [4, 4] : []); x.lineWidth = dash ? 3 : 4; x.strokeStyle = col; x.ellipse(px + s[0], py + s[1], b.bw / 2 + 3, b.bh / 2 + 3, 0, 0, 7); x.stroke(); };
  for (const b of tpl.blocks) {
    if (b.kind === 'id') { it.r.id.forEach((d, c) => { if (d.a.length === 1 && c < b.xs.length) ring(b, d.a[0], c, '#2f62d8'); }); continue; }
    const row = b.dir === 'row', n = row ? b.ys.length : b.xs.length;
    for (let k = 0; k < n; k++) {
      const i = b.start + k - 1; if (i >= ex.n) continue; const a = it.ans[i] || '', key = ex.key[i] || '', f = it.flags[i] && it.flags[i] !== 'blank';
      for (const o of key) if (!a.includes(o)) row ? ring(b, k, +o, '#11703f', 1) : ring(b, +o, k, '#11703f', 1);
      for (const o of a) { const col = f ? '#e0a800' : !key ? '#2f62d8' : right(a, key) ? '#12934f' : '#d42020'; row ? ring(b, k, +o, col) : ring(b, +o, k, col); }
    }
  }
}
function drawCorners() {
  const { g, c } = st.corner, s = g.w / 100, ov = $('#ov'); ov.setAttribute('viewBox', `0 0 ${g.w} ${g.h}`);
  ov.innerHTML = `<polygon points="${c.map(p => p.join()).join(' ')}" fill="#e0245e22" stroke="#e0245e" stroke-width="${s * .7}"/>` + c.map((p, i) => `<g class="h" data-h="${i}"><circle cx="${p[0]}" cy="${p[1]}" r="${s * 7}" fill="#fff" fill-opacity=".01"/><circle cx="${p[0]}" cy="${p[1]}" r="${s * 3.6}" fill="none" stroke="#e0245e" stroke-width="${s * 1.1}"/></g>`).join('');
}
const box = b => ({ x0: b.xs[0] - b.bw * .7, x1: b.xs.at(-1) + b.bw * .7, y0: b.ys[0] - b.bh * .75, y1: b.ys.at(-1) + b.bh * .75 });
function drawBlocks() {
  const t = st.tpl, ov = $('#ov'); ov.setAttribute('viewBox', `0 0 1000 ${t.h}`);
  ov.innerHTML = t.blocks.map((b, i) => {
    const o = box(b), on = i === t.sel, col = b.kind === 'id' ? '#2f62d8' : '#e0245e'; let s = '';
    for (let r = 0; r < b.ys.length; r++) for (let c = 0; c < b.xs.length; c++) { const [x, y] = OMR.centre(b, r, c); s += `<ellipse cx="${x}" cy="${y}" rx="${b.bw / 2}" ry="${b.bh / 2}"/>`; }
    return `<g data-b="${i}" class="h" ${on ? '' : 'style="touch-action:auto"'}><rect x="${o.x0}" y="${o.y0}" width="${o.x1 - o.x0}" height="${o.y1 - o.y0}" rx="6" fill="${col}" fill-opacity="${on ? .16 : .05}" stroke="${col}" stroke-width="${on ? 4 : 2}"/><g fill="none" stroke="${col}" stroke-width="2.5">${s}</g><text x="${o.x0}" y="${o.y0 - 6}" font-size="22" font-weight="700" fill="${col}">${bName(b)}</text></g>` + (on ? [[0, o.x0, o.y0], [1, o.x1, o.y1]].map(([k, x, y]) => `<circle class="h" data-z="${k}" cx="${x}" cy="${y}" r="17" fill="#fff" stroke="${col}" stroke-width="5"/>`).join('') : '');
  }).join('');
}

/* ---------- pointer work on the two overlays ---------- */
let drag = null;
const at = e => { const ov = $('#ov'), r = ov.getBoundingClientRect(), v = ov.viewBox.baseVal; return [(e.clientX - r.left) / r.width * v.width, (e.clientY - r.top) / r.height * v.height]; };
main.addEventListener('pointerdown', e => {
  const h = e.target.closest('.h'); if (!h || !$('#ov')) return; const p = at(e);
  if (h.dataset.h !== undefined) { const c = st.corner.c[+h.dataset.h]; drag = { k: 'c', i: +h.dataset.h, dx: c[0] - p[0], dy: c[1] - p[1] }; }
  else if (h.dataset.z !== undefined) drag = { k: 'z', z: +h.dataset.z, b: structuredClone(st.tpl.blocks[st.tpl.sel]) };
  else if (+h.dataset.b === st.tpl.sel) drag = { k: 'm', p, b: structuredClone(st.tpl.blocks[st.tpl.sel]) };
  else return;
  e.preventDefault();
});
addEventListener('pointermove', e => {
  if (!drag || !$('#ov')) return; const p = at(e);
  if (drag.k === 'c') { const { g, c } = st.corner; c[drag.i] = [Math.max(0, Math.min(g.w, p[0] + drag.dx)), Math.max(0, Math.min(g.h, p[1] + drag.dy))]; drawCorners(); return; }
  const b = st.tpl.blocks[st.tpl.sel], o = drag.b;
  if (drag.k === 'm') { const dx = p[0] - drag.p[0], dy = p[1] - drag.p[1]; b.xs = o.xs.map(x => x + dx); b.ys = o.ys.map(y => y + dy); }
  else {
    const q = box(o), f = (v, a0, a1, end, m) => { const lo = drag.z ? a0 : Math.min(end, a1 - m), hi = drag.z ? Math.max(end, a0 + m) : a1, L = v[0], H = v.at(-1), pl = L - a0; return v.map((x, i) => H === L ? (lo + hi) / 2 : lo + pl + (x - L) / (H - L) * (hi - lo - 2 * pl)); };
    const n = v => v.length, sx = o.xs, sy = o.ys;
    b.xs = f(sx, q.x0, q.x1, p[0], o.bw * 1.5 * n(sx) * .7); b.ys = f(sy, q.y0, q.y1, p[1], o.bh * 1.5 * n(sy) * .7);
    if (o.man) { b.bw = sz(b.xs, o.bw); b.bh = sz(b.ys, o.bh); }
  }
  drawBlocks();
});
const sz = (v, d) => v.length > 1 ? Math.max(10, Math.min(60, (v[1] - v[0]) * .68)) : d;
for (const t of ['pointerup', 'pointercancel']) addEventListener(t, () => drag = null);

/* ---------- actions ---------- */
const spread = (v, n) => { const a = v[0], b = v.at(-1); return n < 2 ? [v[0]] : Array.from({ length: n }, (_, i) => v.length < 2 ? a + i * 30 : a + (b - a) * i / (n - 1)); };
function renum() { let q = 1; [...st.tpl.blocks].filter(b => b.kind === 'q').sort((a, b) => Math.abs(a.xs[0] - b.xs[0]) > a.bw * 2 ? a.xs[0] - b.xs[0] : a.ys[0] - b.ys[0]).forEach(b => { b.start = q; q += b.dir === 'row' ? b.ys.length : b.xs.length; }); }
async function working(label, of, fn) { st.work = { label, of, at: 0 }; render(); await tick(); try { return await fn(); } catch (e) { console.error(e); toast('อ่านรูปไม่สำเร็จ ลองถ่ายใหม่หรือใช้รูปอื่น'); } finally { st.work = null; render(); } }
async function openTpl(src, name = '') {
  await working('กำลังหามุมกระดาษ', 1, async () => {
    const g = await loadGray(src), p = OMR.findPage(g);
    st.corner = { g, c: p.marks || p.corners, marks: !!p.marks, found: !!p.marks, ok: p.ok, done: c => working('กำลังหาวงคำตอบ', 1, async () => {
      const d = OMR.detect(g, c), flat = OMR.warp(g, OMR.homography(OMR.rect(d.h), c), 1000, d.h);
      st.tpl = { id: uid(), g, c, h: d.h, flat, blocks: d.blocks, sel: -1, letters: 'th', name };
    }) };
  });
  scrollTo(0, 0);
}
function fill(it, r, ex) {             // copy a reading into an editable item
  it.r = r; it.ans = Array(ex.n).fill(''); it.flags = Array(ex.n).fill('blank');
  r.q.forEach(q => { if (q.n <= ex.n) { it.ans[q.n - 1] = q.a.join(''); it.flags[q.n - 1] = q.flag; } });
  it.id = r.id.every(d => d.a.length === 1) ? r.id.map(d => d.digit).join('') : '';
  it.name = nameOf(ex, it.id); delete r.v; delete r.q;
}
async function scan(files) {
  await ensure(data.exams[st.exam]);
  const ex = data.exams[st.exam], tpl = await prepared(ex.tpl), out = [];
  await working('กำลังอ่านคำตอบ', files.length, async () => {
    for (const f of files) {
      const it = { f };
      try { const g = await loadGray(f), p = OMR.findPage(g); fill(it, OMR.read(g, tpl, p.corners, 0, p.alts), ex); } catch (e) { console.error(e); it.err = 'ไฟล์อาจเสียหรือเบราว์เซอร์ไม่รองรับรูปชนิดนี้'; }
      out.push(it); st.work.at++; const p = $('progress'); if (p) p.value = st.work.at; await tick();
    }
    st.queue = out; st.cur = 0; st.zoom = false;
  });
  scrollTo(0, 0);
}
const store = it => { const c = clash(it), rid = c ? c[0] : uid(); putRec(st.exam, rid, { id: it.id, name: it.name, a: it.ans.join(','), t: Date.now() }); };
function leave() { st.queue.splice(st.cur, 1); st.cur = Math.min(st.cur, Math.max(0, st.queue.length - 1)); render(); scrollTo(0, 0); }
async function demo() {
  const t = Object.entries(data.templates).find(([, t]) => t.demo);
  let id = t?.[0];
  if (!id) await working('กำลังอ่านแผ่นตัวอย่าง', 1, async () => {
    const g = await loadGray('sample-blank.jpg'), p = OMR.findPage(g), d = OMR.detect(g, p.corners); id = uid();
    put('templates', id, { name: 'กระดาษคำตอบ 40 ข้อ (ตัวอย่าง)', letters: 'th', h: d.h, blocks: d.blocks, base: OMR.base(g, p.corners, d.h, d.blocks), map: toUrl(OMR.refMap(g, p.corners, d.h)), demo: 1, t: Date.now() });
  });
  if (!id) return;
  const e = Object.entries(data.exams).find(([, e]) => e.demo);
  st.exam = e ? e[0] : uid();
  if (!e) put('exams', st.exam, { name: 'ชุดตัวอย่าง', tpl: id, n: 40, pts: 1, key: [...'1332313110023011103330230201000312331103'], roster: '00101 นักเรียนตัวอย่าง หนึ่ง\n00102 นักเรียนตัวอย่าง สอง\n00103 นักเรียนตัวอย่าง สาม', demo: 1, t: Date.now() });
  st.tab = 'scan'; await scan(['sample-1.jpg', 'sample-2.jpg', 'sample-3.jpg']);
}
const closeAll = () => { window.ExamLive?.stop(); st.edit = st.tpl = st.view = st.corner = st.sheet = st.imp = st.pick = st.undo = st.rep = st.room = null; st.sure = st.own = false; st.q = ''; };
let xl;
const loadX = () => xl ||= new Promise((ok, no) => { const s = document.createElement('script'); s.src = 'https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js'; s.onload = ok; s.onerror = () => { xl = null; no(); }; document.head.append(s); });
const table = id => {
  const ro = sorted(id).map(r => find(data.exams[id], r.id)).filter(Boolean), has = k => ro.some(s => s[k]), more = [['room', 'ห้อง'], ['no', 'เลขที่']].filter(([k]) => has(k));
  return [['เลขประจำตัว', 'ชื่อ', ...more.map(m => m[1]), 'ข้อที่ถูก', 'คะแนน', 'คะแนนเต็ม'], ...sorted(id).map(r => { const s = find(data.exams[id], r.id) || {}; return [r.id, r.name, ...more.map(([k]) => s[k] || ''), r.g.ok, r.g.pts, r.g.max]; })];
};
/* the three tables that go to Excel and to Google Sheets */
function book(id) {
  const ex = data.exams[id], tpl = data.templates[ex.tpl], L = letters(tpl), R = sorted(id), lab = s => [...(s || '')].map(o => L[o]).join(', '), N = Array.from({ length: ex.n }, (_, i) => i), an = analyse(id, R), most = tpl ? Math.max(...N.map(i => optsOf(tpl, i + 1))) : 0;
  return [{ name: 'คะแนน', w: [14, 30, 10, 10, 10, 10, 10], rows: table(id) },
    { name: 'คำตอบรายข้อ', w: [14, 30], rows: [['เลขประจำตัว', 'ชื่อ', ...N.map(i => 'ข้อ ' + (i + 1))], ['เฉลย', '', ...N.map(i => lab(ex.key[i]))], ...R.map(r => [r.id, r.name, ...N.map(i => lab(r.ans[i]))])] },
    { name: 'วิเคราะห์ข้อสอบ', w: [6, 8, 12, 18, 14, 18, 10, 10, 14, 14], rows: [['ข้อ', 'เฉลย', 'ตอบถูกทั้งหมด (คน)', 'ค่าความยากง่าย (p)', 'ระดับ', 'ค่าอำนาจจำแนก (r)', 'คุณภาพ', 'สรุป', 'กลุ่มสูง (H)', 'กลุ่มต่ำ (L)', 'R = H + L', ...L.slice(0, most).map(l => 'เลือก ' + l)],
      ...N.filter(i => an.items[i]).map(i => { const x = an.items[i]; return [i + 1, lab(ex.key[i]), R.filter(r => right(r.ans[i] || '', ex.key[i])).length, x.p, x.level, x.r ?? '', x.power, x.verdict, x.h, x.l, x.R, ...Array.from({ length: most }, (_, o) => R.filter(r => (r.ans[i] || '').includes(o)).length)]; }),
      [], [`ผู้สอบ ${an.N} คน กลุ่มละ ${an.k} คน   p = R ÷ ${2 * an.k}   r = (H − L) ÷ ${an.k}`]] }];
}
/* save a file from Claude's page or from a plain website */
async function saveFile(name, bytes, type) {
  const filename = name.replace(/[\\/:*?"<>|]/g, '-');
  if (window.claude) { const dl = await window.claude.use('downloads'); if (!dl) return toast('ดาวน์โหลดที่นี่ไม่ได้ เปิดหน้านี้ในเบราว์เซอร์แล้วลองใหม่'); return dl.save({ filename, data: bytes }); }
  const u = URL.createObjectURL(new Blob([bytes], { type })), l = document.createElement('a'); l.href = u; l.download = filename; document.body.append(l); l.click(); l.remove(); setTimeout(() => URL.revokeObjectURL(u), 60000);
}

let e0 = '', sureT = 0, sureM = '';
const sure2 = m => { if (m === sureM && Date.now() < sureT) { sureT = 0; return true; } sureM = m; sureT = Date.now() + 5000; toast(m, 5000); return false; };   // a second press within five seconds
const act = {
  tab(v) { closeAll(); st.tab = v; render(); scrollTo(0, 0); },
  startNew() { st.draft = null; act.tab('new'); },
  back() {
    const up = v => { closeAll(); st.queue = []; st.tab = v; render(); scrollTo(0, 0); }, here = () => { render(); scrollTo(0, 0); };
    if (st.work) return;
    if (st.live) return act.liveEnd();
    if (st.corner) { st.corner = null; return here(); }
    if (st.tab === 'new') {
      if (st.sheet || st.tpl) { st.sheet = st.tpl = null; return here(); }
      const e = st.edit;
      if (e?.old) { if (JSON.stringify({ ...e }) !== e0 && !sure2('ยังไม่ได้บันทึกที่แก้ไว้ กด “กลับ” อีกครั้งเพื่อออก')) return; return up('scan'); }
      if (e?.step === 3) { e.step = 2; st.imp = null; return here(); }
      if (e) { st.draft = e; st.edit = null; return here(); }
      const d = st.draft; if (d && (d.name || d.roster || d.key.some(Boolean)) && !sure2('ชุดข้อสอบนี้ยังไม่ได้บันทึก กด “กลับ” อีกครั้งเพื่อทิ้ง')) return;
      st.draft = null; return up('home');
    }
    if (st.imp && st.tab === 'people') { st.imp = null; return here(); }
    if (st.room) { const { was, ...now } = st.room; if (JSON.stringify(now) !== was && !sure2('ยังไม่ได้บันทึกที่แก้ไว้ กด “กลับ” อีกครั้งเพื่อออก')) return; st.room = null; return here(); }
    if (st.view) { st.view = null; return here(); }
    if (st.tab === 'results') return up('scan');
    if (st.tab === 'scan') { if (st.queue.length) { if (!sure2(`ยังมี ${st.queue.length} แผ่นที่ไม่ได้บันทึก กด “กลับ” อีกครั้งเพื่อทิ้ง`)) return; st.queue = []; return here(); } return up('pick'); }
    up('home');
  },
  live() { window.ExamLive.open(); }, liveEnd() { window.ExamLive.end(); }, liveUndo() { window.ExamLive.undo(); }, liveTorch() { window.ExamLive.torch(); }, demo, demoScan: () => demo(),
  cancel() { act.back(); },
  del(v, el) {
    if (el.dataset.k === 'templates' && Object.values(data.exams).some(e => e.tpl === v)) return toast('กระดาษนี้ยังมีชุดข้อสอบใช้อยู่ ลบชุดข้อสอบก่อน');
    if (!el.dataset.sure) { el.dataset.sure = 1; el.textContent = el.dataset.k === 'exams' ? 'ลบพร้อมคะแนน?' : 'แตะอีกครั้งเพื่อลบ'; el.style.color = 'var(--bad)'; return; }
    drop(el.dataset.k, v); if (el.dataset.k === 'exams') { if (data.results[v]) drop('results', v); st.exam = null; toast('ลบชุดข้อสอบแล้ว'); return act.tab('pick'); } render();
  },
  rot() { const c = st.corner, g = c.g, o = { w: g.h, h: g.w, d: new Uint8ClampedArray(g.d.length) }; for (let y = 0; y < g.h; y++) for (let x = 0; x < g.w; x++) o.d[x * o.w + (g.h - 1 - y)] = g.d[y * g.w + x]; Object.assign(g, o); c.c = OMR.order(c.c.map(([x, y]) => [o.w - y, x])); render(); },
  cornerMode() {                       // swap between the black squares and the paper edges
    const c = st.corner, { g } = c, p = OMR.findPage(g), i = g.w * .08;
    c.marks = !c.marks; c.found = !!p.marks; c.c = c.marks ? p.marks || [[i, i], [g.w - i, i], [g.w - i, g.h - i], [i, g.h - i]] : p.edges; render();
  },
  async cornerOk() { const { c, done, marks } = st.corner; st.corner = null; await done(marks ? OMR.frame(OMR.order(c)) : c); scrollTo(0, 0); },
  sel(v) { st.tpl.sel = +v; st.tpl.tune = 1; const y = scrollY; render(); scrollTo(0, y); },
  addB() { const t = st.tpl, w = t.blocks[0]?.bw || 24, h = t.blocks[0]?.bh || 24; t.blocks.push({ xs: [0, 1, 2, 3].map(i => 400 + i * w * 1.5), ys: Array.from({ length: 10 }, (_, i) => t.h * .35 + i * h * 1.5), bw: w, bh: h, man: 1, kind: 'q', dir: 'row', start: Math.max(0, ...t.blocks.filter(b => b.kind === 'q').map(b => b.start + (b.dir === 'row' ? b.ys.length : b.xs.length) - 1)) + 1, zero: 0 }); t.sel = t.blocks.length - 1; t.tune = 1; const y = scrollY; render(); scrollTo(0, y); },
  delB() { st.tpl.blocks.splice(st.tpl.sel, 1); st.tpl.sel = 0; renum(); render(); }, renum() { renum(); render(); },
  async editTpl(v) {
    const t = data.templates[v]; await working('กำลังเปิดกระดาษคำตอบ', 1, async () => { const g = await loadGray(t.map), c = OMR.rect(0).map((p, i) => [p[0] / 1000 * g.w, i > 1 ? g.h : 0]); st.tpl = { ...structuredClone(t), id: v, g, c, keep: t.map, flat: OMR.warp(g, OMR.homography(OMR.rect(t.h), c), 1000, t.h), sel: 0 }; });
  },
  saveTpl() {
    const t = st.tpl, blocks = t.blocks.map(b => { const o = { ...b, xs: b.xs.map(x => +x.toFixed(1)), ys: b.ys.map(y => +y.toFixed(1)), bw: +b.bw.toFixed(1), bh: +b.bh.toFixed(1) }; if (!o.off) delete o.off; return o; });
    put('templates', t.id, { name: t.name.trim() || `กระดาษคำตอบ ${maxQ(t)} ข้อ`, letters: t.letters, h: t.h, blocks, base: OMR.base(t.g, t.c, t.h, blocks), map: t.keep || toUrl(OMR.refMap(t.g, t.c, t.h)), t: Date.now(), ...(t.demo && { demo: 1 }) });
    const kept = !!t.keep; st.tpl = null;
    if (kept) { toast('บันทึกแล้ว'); render(); scrollTo(0, 0); } else act.newExam(t.id);
  },
  newExam(v) {
    const m = maxQ(data.templates[v]), d = st.draft; st.draft = null; st.tab = 'new';
    st.edit = d ? { ...d, tpl: v, n: d.tpl === v ? d.n : m, step: 2 } : { id: uid(), name: '', tpl: v, n: m, pts: 1, key: [], roster: '', step: 2 }; render(); scrollTo(0, 0);
  },
  toNames() { st.edit.step = 3; render(); scrollTo(0, 0); },
  editExam(v) { closeAll(); st.tab = 'new'; st.edit = { roster: '', ...structuredClone(data.exams[v]), id: v, old: 1 }; e0 = JSON.stringify(st.edit); render(); scrollTo(0, 0); },
  scanExam(v) { st.exam = v; act.tab('scan'); },
  key(_, el) { const { i, o } = el.dataset, k = st.edit.key, s = new Set(k[i] || ''); s.has(o) ? s.delete(o) : s.add(o); k[i] = [...s].sort().join(''); el.setAttribute('aria-pressed', s.has(o)); $('#kset').textContent = `ตั้งแล้ว ${k.slice(0, st.edit.n).filter(Boolean).length} จาก ${st.edit.n} ข้อ`; },
  saveExam() { const { id, old, step, ...e } = st.edit; if (e.who === 'rooms' && !e.rooms?.length) e.who = 'none'; if (e.who !== 'rooms') e.rooms = []; e.name = e.name.trim() || 'ชุดข้อสอบ ' + new Date().toLocaleDateString('th-TH'); e.key = Array.from({ length: e.n }, (_, i) => e.key[i] || ''); e.t = Date.now(); put('exams', id, e); st.edit = null; st.exam = id; st.tab = 'scan'; toast('บันทึกชุดข้อสอบแล้ว'); render(); scrollTo(0, 0); },
  step(v) { st.cur += +v; render(); }, skip: leave,
  zoom() { st.zoom = !st.zoom; render(); },
  ans(_, el) { const it = st.queue[st.cur], { i, o } = el.dataset; it.ans[i] = it.ans[i] === o ? '' : o; it.flags[i] = it.ans[i] ? '' : 'blank'; render(); },
  okq(_, el) { st.queue[st.cur].flags[el.dataset.i] = ''; render(); },
  save() { store(st.queue[st.cur]); toast('บันทึกแล้ว'); leave(); if (!st.queue.length) render(); },
  saveClean() { const l = st.queue.filter(clean); l.forEach(store); st.queue = st.queue.filter(i => !l.includes(i)); st.cur = 0; toast(`บันทึกแล้ว ${l.length} แผ่น`); render(); },
  async recorner() {
    const it = st.queue[st.cur], ex = data.exams[st.exam], g = await loadGray(it.f), p = OMR.findPage(g), tpl = await prepared(ex.tpl);
    const H = it.r.H, c = low(it) ? p.corners : OMR.order(OMR.rect(tpl.h).map(q => OMR.apply(H, ...q)));
    st.corner = { g, c: p.marks || c, marks: !!p.marks, found: !!p.marks, ok: p.ok, done: c => working('กำลังอ่านใหม่', 1, async () => { const name = it.name, id = it.id; fill(it, OMR.read(g, tpl, c), ex); if (!it.id) { it.id = id; it.name = name; } }) }; render(); scrollTo(0, 0);
  },
  view(v) { const r = sorted(st.exam).find(r => r.rid === v); st.view = { rid: v, id: r.id, name: r.name, ans: [...r.ans] }; render(); scrollTo(0, 0); },
  vans(_, el) { const { i, o } = el.dataset, a = st.view.ans; a[i] = a[i] === o ? '' : o; render(); },
  saveView() { const v = st.view; putRec(st.exam, v.rid, { id: v.id, name: v.name, a: v.ans.join(','), t: Date.now() }); st.view = null; toast('บันทึกแล้ว'); render(); },
  delRec(_, el) { if (!el.dataset.sure) { el.dataset.sure = 1; el.textContent = 'แตะอีกครั้งเพื่อลบ'; el.style.color = 'var(--bad)'; return; } const k = st.view.rid; st.undo = { exam: st.exam, set: { [k]: data.results[st.exam].recs[k] } }; putRec(st.exam, k, null); st.view = null; render(); scrollTo(0, 0); },
  async copy() { try { await navigator.clipboard.writeText(table(st.exam).map(r => r.map(c => String(c).replace(/[\t\n]/g, ' ')).join('\t')).join('\n')); toast('คัดลอกแล้ว วางใน Excel หรือ Google Sheets ได้เลย'); } catch { toast('เบราว์เซอร์ไม่อนุญาตให้คัดลอก'); } },
  async xlsx() {
    try {
      await loadX(); const wb = XLSX.utils.book_new();
      for (const t of book(st.exam)) { const s = XLSX.utils.aoa_to_sheet(t.rows); s['!cols'] = t.w.map(wch => ({ wch })); XLSX.utils.book_append_sheet(wb, s, t.name); }
      await saveFile(`คะแนน ${data.exams[st.exam].name}.xlsx`, new Uint8Array(XLSX.write(wb, { type: 'array', bookType: 'xlsx' })), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    } catch (e) { console.error(e); if (e?.code !== 'declined') toast('ดาวน์โหลดไม่สำเร็จ ใช้ “คัดลอกตาราง” แทนได้'); }
  },
  async gsheet(_, el) {
    const id = st.exam, ex = data.exams[id]; el.disabled = true;
    try {
      const ok = Cloud.drive();              // opens Google's window, so it must come first in the click
      await ok; toast('กำลังส่งไป Google Sheets', 30000);
      const sheet = await Cloud.sheet(`คะแนน ${ex.name}`, book(id), ex.sheet);
      if (data.exams[id] && data.exams[id].sheet !== sheet) put('exams', id, { ...data.exams[id], sheet });
      toast('ส่งแล้ว กด “เปิดชีต” เพื่อดู'); if (!busy()) render();
    } catch (e) {
      console.error(e); const c = e?.code || '';
      toast(/popup-closed|cancelled-popup/.test(c) ? 'ยกเลิกการส่งแล้ว' : c === 'auth/popup-blocked' ? 'เบราว์เซอร์บล็อกหน้าต่างของ Google อนุญาตป๊อปอัปแล้วลองใหม่' : c === 'api-off' ? 'ยังไม่ได้เปิด Google Sheets API ในโปรเจกต์ ดูขั้นตอนใน README' : c === 'no-scope' ? 'Google ยังไม่ให้สิทธิ์สร้างไฟล์ กดส่งอีกครั้งแล้วติ๊กอนุญาต Google Drive' : c === 'auth/user-mismatch' ? 'เลือกบัญชี Google เดียวกับที่เข้าสู่ระบบ' : 'ส่งไป Google Sheets ไม่สำเร็จ ลองใหม่หรือดาวน์โหลด Excel แทน', 8000);
    } finally { el.disabled = false; }
  },
  newSheet() { st.sheet = { ...Sheet.DEF, name: '' }; render(); scrollTo(0, 0); },
  editSheet(v) { const t = data.templates[v]; st.sheet = { ...Sheet.DEF, ...t.sheet, name: '' }; render(); scrollTo(0, 0); },
  async pdf(v) { const t = data.templates[v]; try { toast('กำลังสร้าง PDF'); await saveFile(`${t.name}.pdf`, await Sheet.pdf(t.sheet), 'application/pdf'); } catch (e) { if (e?.code !== 'declined') toast('สร้าง PDF ไม่สำเร็จ'); } },
  async saveSheet() {
    const { name, ...p } = st.sheet, id = uid(); let ok = false;
    await working('กำลังสร้างกระดาษคำตอบ', 1, async () => { const { ref, ...t } = await Sheet.template(p); put('templates', id, { ...t, name: name.trim() || `${p.title.trim() || 'กระดาษคำตอบ'} ${p.n} ข้อ`, map: toUrl(ref), sheet: p, t: Date.now() }); st.sheet = null; ok = true; });
    if (ok) { scrollTo(0, 0); await act.pdf(id); toast('บันทึกกระดาษคำตอบแล้ว ต่อไปตั้งเฉลย'); act.newExam(id); }
  },
  async impOk(v, el) {
    const m = st.imp, n = impTake().list;
    if (m.to === 'school') {
      if (v === 'new' && schoolN() && !el.dataset.sure) { el.dataset.sure = 1; el.textContent = `แตะอีกครั้งเพื่อลบของเดิม ${schoolN().toLocaleString()} คน`; el.style.color = 'var(--bad)'; return; }
      if (v !== 'new' && !full()) { el.disabled = true; toast('กำลังเทียบกับรายชื่อเดิม', 15000); if (!await loadAll()) { el.disabled = false; return; } if (st.imp !== m) return; }
      saveSchool(n, v === 'new'); st.imp = null; if (st.edit) { st.edit.who = 'rooms'; } render(); toast(`นำเข้าแล้ว ${n.length.toLocaleString()} คน`); return;
    }
    let l = n; if (v === 'add') { const had = Roster.parse(st.edit.roster).filter(o => !n.some(s => same(s.id, o.id))); l = [...had, ...n]; }
    st.edit.roster = Roster.pack(l); st.imp = null; render(); $('#eroster').scrollIntoView({ block: 'center' }); toast(`นำเข้าแล้ว ${n.length} คน กดบันทึกชุดข้อสอบด้วย`, 6000);
  },
  async seek(_, el) { el.disabled = true; el.textContent = 'กำลังค้น'; await loadAll(); const it = st.queue[st.cur], b = $('#idnote'); if (it && b) b.innerHTML = idNote(it); },
  async room(v) { if (!data.students[v]) return; if (!data.students[v].list) { toast('กำลังโหลดรายชื่อ'); if (!await load([v])) return toast('โหลดห้องนี้ไม่ได้ ตรวจอินเทอร์เน็ตแล้วลองใหม่'); toast('', 1); } const r = data.students[v]; if (!r || st.tab !== 'people') return; st.room = { k: v, label: r.label, text: r.list.map(s => [s.id, s.name, s.no].join('\t').trimEnd()).join('\n') }; st.room.was = JSON.stringify(st.room); render(); scrollTo(0, 0); },
  async roomSave(_, el) {
    el.disabled = true; const all = await loadAll(); el.disabled = false; if (!all || !st.room) return;
    const { k, label, text } = st.room, l = label.trim() || NOROOM, bad = text.split('\n').filter(x => x.trim() && !/^\s*\d+/.test(x)).length; if (bad) return toast(`มี ${bad} บรรทัดที่ไม่ได้ขึ้นต้นด้วยรหัสนักเรียน`);
    const list = Roster.parse(text).map(s => ({ id: s.id, name: s.name, no: s.no || s.room, room: l })), keep = [...school().values()].filter(s => roomKey(s.room) !== k), ids = new Set(list.map(s => bare(s.id)));
    if (l !== data.students[k].label) for (const [id, e] of Object.entries(data.exams)) if (e.rooms?.includes(k)) put('exams', id, { ...e, rooms: [...new Set(e.rooms.map(x => x === k ? roomKey(l) : x))] });
    saveSchool([...keep.filter(s => !ids.has(bare(s.id))), ...list], true); st.room = null; render(); scrollTo(0, 0); toast('บันทึกแล้ว');
  },
  roomDel(_, el) { if (!el.dataset.sure) { el.dataset.sure = 1; el.textContent = 'แตะอีกครั้งเพื่อลบทั้งห้อง'; el.style.color = 'var(--bad)'; return; } drop('students', st.room.k); saveIndex(); st.room = null; render(); scrollTo(0, 0); toast('ลบแล้ว คะแนนที่ตรวจไว้ยังอยู่'); },
  schoolDel(_, el) { if (!el.dataset.sure) { el.dataset.sure = 1; el.textContent = `แตะอีกครั้งเพื่อลบ ${schoolN().toLocaleString()} คน`; el.style.color = 'var(--bad)'; return; } Object.keys(data.students).forEach(k => drop('students', k)); saveIndex(); render(); toast('ลบแล้ว คะแนนที่ตรวจไว้ยังอยู่'); },
  pick() { st.pick = new Set(); st.undo = null; render(); $('#pbar').scrollIntoView({ block: 'nearest' }); }, pickNo() { st.pick = null; st.sure = false; render(); },
  askPick() { st.sure = true; $('#pbar').outerHTML = pickBar(st.exam, sorted(st.exam)); $('#pbar').scrollIntoView({ block: 'center' }); }, delNo() { st.sure = false; $('#pbar').outerHTML = pickBar(st.exam, sorted(st.exam)); },
  delPick() {
    const set = {}, gone = {}; for (const [k, v] of recs(st.exam)) if (st.pick.has(k)) { set[k] = v; gone[k] = null; }
    if (Object.keys(set).length) putRecs(st.exam, gone); st.undo = { exam: st.exam, set }; st.pick = null; st.sure = false; render(); scrollTo(0, 0);
  },
  undoDel() { const u = st.undo; st.undo = null; putRecs(u.exam, u.set); render(); toast('นำคะแนนกลับมาแล้ว'); },
  rep() { st.rep = { no: '1', title: data.exams[st.exam].name }; const y = scrollY; render(); scrollTo(0, y); $('#rtitle').focus({ preventScroll: true }); }, repNo() { st.rep = null; const y = scrollY; render(); scrollTo(0, y); },
  async repGo(_, el) {
    el.disabled = true; toast('กำลังสร้าง PDF', 20000);
    try { const o = { no: st.rep.no.trim() || '1', title: st.rep.title.trim() || data.exams[st.exam].name }; await saveFile(`วิเคราะห์ข้อสอบ ${o.title}.pdf`, await Report.items(analyse(st.exam), o), 'application/pdf'); toast('สร้าง PDF แล้ว'); }
    catch (e) { console.error(e); toast(e?.code === 'declined' ? 'ยกเลิกการดาวน์โหลดแล้ว' : 'สร้าง PDF ไม่สำเร็จ ลองใหม่อีกครั้ง'); } finally { el.disabled = false; }
  },
  toItems() { ($('#items') || $('#main')).closest('.stackv')?.scrollIntoView({ behavior: 'smooth' }); },
  async staffAdd(_, el) {
    const l = [...new Set($('#smails').value.toLowerCase().split(/[\s,;]+/).filter(Boolean))], bad = l.filter(m => !/^[^@\s\/]+@[^@\s\/]+\.[a-z]{2,}$/.test(m)); if (!l.length) return; if (bad.length) return toast(`อีเมลนี้ไม่ถูกต้อง ${bad[0]}`);
    el.disabled = true; try { await Promise.all(l.map(share.allow)); staff = [...new Set([...staff, ...l])].sort(); st.staff = true; render(); toast(`เพิ่มแล้ว ${l.length} คน`); } catch (e) { el.disabled = false; failed(e); }
  },
  async staffNo(v, el) { if (!el.dataset.sure) { el.dataset.sure = 1; el.textContent = 'แตะอีกครั้ง'; el.style.color = 'var(--bad)'; return; } try { await share.deny(v); staff = staff.filter(m => m !== v); st.staff = true; render(); toast('เอาออกแล้ว'); } catch (e) { failed(e); } },
  async install() { const o = offer; if (!o) return; offer = null; o.prompt(); await o.userChoice.catch(() => { }); render(); },
  impNo() { st.imp = null; render(); },
  async signIn() { try { await Cloud.signIn(); location.reload(); } catch (e) { console.error(e); if (!/popup-closed|cancelled-popup/.test(e?.code)) toast(e?.code === 'auth/unauthorized-domain' ? 'ยังไม่ได้เพิ่มโดเมนของเว็บนี้ใน Firebase Authentication' : e?.code === 'auth/popup-blocked' ? 'เบราว์เซอร์บล็อกหน้าต่างเข้าสู่ระบบ อนุญาตป๊อปอัปแล้วลองใหม่' : 'เข้าสู่ระบบไม่สำเร็จ', 8000); } },
  async signOut() { toast('กำลังส่งข้อมูลที่ค้างแล้วออกจากระบบ', 20000); try { await Promise.race([Cloud.signOut(), new Promise((_, no) => setTimeout(() => no(1), 15000))]); location.reload(); } catch { toast('ยังออกไม่ได้เพราะมีข้อมูลค้างส่ง ต่ออินเทอร์เน็ตแล้วลองใหม่', 8000); } },
  async moveUp() { const o = st.old; st.old = null; await working('กำลังนำข้อมูลขึ้นคลาวด์', 1, async () => { try { await Promise.all(o.ops.map(send)); const s = o.ops.filter(p => p.kind === 'students'); if (s.length) { s.forEach(p => data.students[p.id] = { ...p.obj, n: p.obj.list.length }); saveIndex(); } localStorage.removeItem(LS); toast('นำข้อมูลขึ้นคลาวด์แล้ว'); } catch (e) { st.old = o; failed(e); } }); },
  moveNo() { st.old = null; render(); }
};
document.addEventListener('click', e => {
  const b = e.target.closest('[data-act]'); if (b && !b.disabled) return act[b.dataset.act](b.dataset.v, b);
  const g = e.target.closest('g[data-b]'); if (g && st.tpl && +g.dataset.b !== st.tpl.sel) act.sel(g.dataset.b);
});
main.addEventListener('toggle', e => { if (e.target.id === 'alld') st.all = e.target.open; if (e.target.id === 'own') st.own = e.target.open; if (e.target.id === 'staff') st.staff = e.target.open; if (e.target.id === 'imcols' && st.imp) st.imp.cols = e.target.open; if (e.target.id === 'tune' && st.tpl) st.tpl.tune = e.target.open; }, true);
main.addEventListener('input', e => {
  const k = e.target.dataset.in, v = e.target.value, it = st.queue[st.cur]; if (!k) return;
  if (k === 'tname') st.tpl.name = v; if (k === 'ename') st.edit.name = v; if (k === 'eroster') { st.edit.roster = v; $('#rnote').textContent = rosterNote(st.edit); }
  if (k === 'sh') { const f = e.target.dataset.k; st.sheet[f] = ['n', 'opts', 'digits'].includes(f) ? Math.max(f === 'digits' ? 0 : 1, Math.round(+v) || 0) : v; if (f !== 'name') drawSheet(); }
  if (k === 'rlabel') st.room.label = v; if (k === 'rtext') st.room.text = v;
  if (k === 'pq') { st.q = v; const show = () => { const f = (st.q || '').trim(), b = $('#plist'); if (b) b.innerHTML = f && !full() ? '<p class="mute">กำลังค้นทั้งโรงเรียน</p>' : peopleList(f ? seekFor(f) : null); }; show(); if (v.trim() && !full()) loadAll().then(show); }
  if (k === 'rno') st.rep.no = v; if (k === 'rtitle') st.rep.title = v;
  if (k === 'vid') st.view.id = v.trim(); if (k === 'vname') st.view.name = v; if (k === 'sname') it.name = v;
  if (k === 'sid') { it.id = v.trim(); const n = nameOf(data.exams[st.exam], it.id); if (n) { it.name = n; $('#sname').value = n; } $('#idnote').innerHTML = idNote(it); $('#saveb').textContent = clash(it) ? 'บันทึกทับของเดิม' : 'บันทึกคะแนน'; }
});
/* bound to each file input itself: the page may redraw while the camera is open, and a removed input's event would not reach the page */
async function picked(e) {
    const el = e.target, f = el.dataset.file;
    const l = [...el.files]; el.value = ''; if (!l.length) return;
    if (f === 'roster') {
      const to = el.dataset.to;
      try {
        await loadX(); const sheets = []; for (const f of l) sheets.push(...(await Roster.open(f)).filter(s => s.rows.length)); if (!sheets.length) return toast('ไฟล์นี้ไม่มีข้อมูล'); if (to === 'exam' && !st.edit) return;
        const maps = sheets.map(s => Roster.guess(s.rows)), count = sheets.map((s, i) => Roster.take(s.rows, maps[i]).list.length), ok = [...sheets.keys()].filter(i => count[i]), use = ok.length ? ok : [...sheets.keys()];
        st.imp = { to, sheets: use.map(i => sheets[i]), maps: use.map(i => maps[i]), at: use.map(i => count[i]).reduce((b, n, i, q) => n > q[b] ? i : b, 0), every: to === 'school', fix: '' }; render(); $('#imp')?.scrollIntoView({ block: 'start' });
      } catch (x) { console.error(x); toast('เปิดไฟล์นี้ไม่ได้ ใช้ไฟล์ .xlsx .xls หรือ .csv ที่ไม่ได้ตั้งรหัสผ่าน', 6000); }
      return;
    }
    if (f === 'tpl') openTpl(l[0]);
    if (f === 'scan') scan(l);
    if (f === 'key') {
      const x = st.edit, tpl = await prepared(x.tpl);
      await working('กำลังอ่านเฉลย', 1, async () => {
        const g = await loadGray(l[0]), p = OMR.findPage(g), r = OMR.read(g, tpl, p.corners, 0, p.alts);
        if (r.score < 1) return toast('รูปเฉลยไม่ตรงกับกระดาษคำตอบของชุดนี้ ตรวจว่าเป็นกระดาษแบบเดียวกันแล้วถ่ายใหม่', 6000);
        r.q.forEach(q => { if (q.n <= x.n) x.key[q.n - 1] = q.a.join(''); }); const odd = r.q.filter(q => q.n <= x.n && q.flag).map(q => q.n);
        toast(odd.length ? `อ่านเฉลยแล้ว ตรวจข้อ ${odd.slice(0, 8).join(', ')} อีกครั้ง` : 'อ่านเฉลยแล้ว ตรวจดูอีกครั้งก่อนบันทึก', 7000);
      });
    }
}
main.addEventListener('change', e => {
  const el = e.target, c = el.dataset.ch, v = el.value;
  if (c === 'pick' || c === 'pall') {
    if (c === 'pick') el.checked ? st.pick.add(v) : st.pick.delete(v); else st.pick = new Set(el.checked ? recs(st.exam).map(r => r[0]) : []);
    st.sure = false; main.querySelectorAll('[data-ch=pick]').forEach(x => x.checked = st.pick.has(x.value)); $('#pbar').outerHTML = pickBar(st.exam, sorted(st.exam)); if (c === 'pall') $('#pall').focus();
  }
  if (c === 'weak') { st.weak = el.checked; const y = scrollY; render(); scrollTo(0, y); }
  if (c === 'imap') { st.imp.maps[st.imp.at][el.dataset.k] = +v; st.imp.cols = 1; render(); }
  if (c === 'isheet') { st.imp.at = +v; st.imp.cols = 1; render(); }
  if (c === 'ievery') { st.imp.every = el.checked; st.imp.cols = 1; render(); }
  if (c === 'ifix') { st.imp.fix = Roster.label('', v); render(); }
  if (c === 'who') { st.edit.who = v; const y = scrollY; render(); scrollTo(0, y); }
  if (c === 'proom') { const s = new Set(st.edit.rooms || []); el.checked ? s.add(v) : s.delete(v); st.edit.rooms = [...s]; $('#rnote').textContent = rosterNote(st.edit); }
  if (c === 'exam') { st.exam = v; st.pick = st.undo = st.rep = null; st.sure = false; render(); }
  if (c === 'sure') { st.queue[st.cur].sure = el.checked; $('#saveb').disabled = !el.checked; }
  if (c === 't') st.tpl[el.dataset.k] = v;
  if (c === 'etpl') { st.edit.tpl = v; st.edit.n = Math.min(st.edit.n || 999, maxQ(data.templates[v])); render(); }
  if (c === 'en') { st.edit.n = Math.max(1, Math.min(maxQ(data.templates[st.edit.tpl]), Math.round(+v) || 1)); render(); }
  if (c === 'epts') st.edit.pts = Math.max(.25, +v || 1);
  if (c === 'b') {
    const b = st.tpl.blocks[st.tpl.sel], k = el.dataset.k, n = Math.max(1, Math.min(k === 'rows' ? 100 : 60, Math.round(+v) || 1));
    if (k === 'rows') { b.ys = spread(b.ys, n); delete b.off; } else if (k === 'cols') { b.xs = spread(b.xs, n); delete b.off; }
    else b[k] = k === 'start' ? n : k === 'zero' ? +v : v;
    if (k === 'kind' || k === 'dir') renum(); if (b.man) { b.bw = sz(b.xs, b.bw); b.bh = sz(b.ys, b.bh); }
    render();
  }
});
/* what the live camera (live.js) needs */
window.ExamApp = { ensure, stranger, st, data, main, esc, toast, render, prepared, fill, doubts, grade, right, recs, same, uid, putRec };
/* keep an unsaved answer key across a page update; photos cannot be kept */
window.claude?.hot?.snapshot?.(() => ({ tab: st.tab, exam: st.exam, edit: st.edit }));
$('#back').onclick = () => act.back();
const start = d => { if (SCREENS.includes(d?.tab)) { st.tab = d.tab; st.exam = d.exam; st.edit = d.edit; } render(); boot(); };
window.claude?.hot?.ready ? window.claude.hot.ready(start) : start(window.claude?.hot?.data ?? {});
}
