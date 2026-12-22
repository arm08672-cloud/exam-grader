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
const data = { templates: {}, exams: {}, results: {} };   // results[examId] = {recs:{rid:rec|null}}
let cols = null, mode = 'wait', chain = Promise.resolve(); const waiting = [];
const LS = 'omr-grader-v1';
const put = (kind, id, obj) => { data[kind][id] = obj; push({ kind, id, obj }); };
const drop = (kind, id) => { delete data[kind][id]; push({ kind, id }); };
const putRec = (exam, rid, rec) => {
  const had = !!data.results[exam], d = data.results[exam] || { recs: {} };
  data.results[exam] = { recs: { ...d.recs, [rid]: rec } };
  push({ kind: 'results', id: exam, patch: had && { recs: { [rid]: rec } }, obj: data.results[exam] });
};
function push(op) {
  if (mode === 'wait') { waiting.push(op); return; }
  if (mode === 'local') { try { localStorage.setItem(LS, JSON.stringify(data)); } catch { toast('บันทึกในเครื่องไม่ได้ พื้นที่อาจเต็มหรือเบราว์เซอร์ปิดการจัดเก็บ'); } return; }
  chain = chain.then(() => send(op)).catch(async e => {
    if (e?.code === 'unavailable') { await new Promise(r => setTimeout(r, 900)); try { return await send(op); } catch { } }
    toast(e?.code === 'quota_exceeded' ? 'พื้นที่เก็บข้อมูลเต็ม ลบชุดข้อสอบเก่าก่อนแล้วบันทึกใหม่' : 'บันทึกไม่สำเร็จ รายการล่าสุดยังไม่ถูกเก็บ ตรวจอินเทอร์เน็ตแล้วลองบันทึกอีกครั้ง', 8000);
  });
}
function send({ kind, id, obj, patch }) {
  const d = cols[kind].doc(id);
  return !obj ? d.delete() : patch ? d.update(patch).catch(e => e?.code === 'invalid_argument' ? d.set(obj) : Promise.reject(e)) : d.set(obj);
}
const sortKeys = o => { const k = new Set(); JSON.stringify(o, (n, v) => (k.add(n), v)); return [...k].sort(); };
async function boot() {
  let db = null, id = null;
  try { [db, id] = await Promise.all([window.claude?.use('db'), window.claude?.use('user').then(u => u?.id())]); } catch { }
  if (db && id) {
    const base = 'data/users/' + id;
    cols = { templates: db.collection(base + '/lists/templates'), exams: db.collection(base + '/lists/exams'), results: db.collection(base + '/lists/results') };
    mode = 'db'; waiting.splice(0).forEach(push);
    let seen = 0; const t = setTimeout(() => $('#where').textContent = 'ยังติดต่อที่เก็บข้อมูลไม่ได้', 10000);
    for (const k in cols) {
      let first = true;
      cols[k].onSnapshot(s => {
        if (!s.metadata.fromCache && first) { first = false; if (++seen === 3) { clearTimeout(t); $('#where').textContent = 'บันทึกในบัญชีของคุณ'; } }
        const next = {}; s.docs.forEach(d => next[d.id] = structuredClone(d.data()));
        const changed = JSON.stringify(next, sortKeys(next)) !== JSON.stringify(data[k], sortKeys(data[k])); data[k] = next; if (changed && !busy()) render();
      }, () => { clearTimeout(t); $('#where').textContent = 'การเชื่อมต่อข้อมูลหยุดทำงาน โหลดหน้านี้ใหม่'; });
    }
  } else {
    mode = 'local';
    try { const d = JSON.parse(localStorage.getItem(LS)); if (d) for (const k in data) data[k] = { ...d[k], ...data[k] }; } catch { }
    if (waiting.length) push(waiting.splice(0)[0]);
    $('#where').textContent = 'บันทึกเฉพาะในเครื่องนี้'; if (!busy()) render();
  }
}

/* ---------- state ---------- */
const st = { tab: 'scan', exam: null, edit: null, tpl: null, queue: [], cur: 0, work: null, view: null, zoom: false, all: false };
const busy = () => st.live || st.edit || st.tpl || st.view || st.queue.length || st.work;   // do not redraw under the teacher's hands
const TABS = { scan: 'ตรวจ', exams: 'ชุดข้อสอบ', templates: 'แม่แบบ', results: 'คะแนน' };
const byTime = o => Object.entries(o).sort((a, b) => (b[1].t || 0) - (a[1].t || 0));
const recs = e => Object.entries(data.results[e]?.recs || {}).filter(r => r[1]);
const curExam = () => (st.exam && data.exams[st.exam]) ? st.exam : (st.exam = byTime(data.exams)[0]?.[0] || null);
const letters = t => LET[t?.letters] || LET.th;
const maxQ = t => Math.max(0, ...t.blocks.filter(b => b.kind === 'q').map(b => b.start + (b.dir === 'row' ? b.ys.length : b.xs.length) - 1));
const optsOf = (t, n) => { for (const b of t.blocks) if (b.kind === 'q') { const c = b.dir === 'row' ? b.ys.length : b.xs.length; if (n >= b.start && n < b.start + c) return b.dir === 'row' ? b.xs.length : b.ys.length; } return 0; };
const right = (a, k) => !!k && a.length === 1 && k.includes(a);
const grade = (ex, ans) => { let ok = 0, of = 0; for (let i = 0; i < ex.n; i++) if (ex.key[i]) { of++; if (right(ans[i] || '', ex.key[i])) ok++; } return { ok, of, pts: +(ok * ex.pts).toFixed(2), max: +(of * ex.pts).toFixed(2) }; };
const roster = ex => (ex.roster || '').split('\n').map(l => l.trim().match(/^([0-9]+)[\s,.;)]*(.*)$/)).filter(Boolean).map(m => ({ id: m[1], name: m[2].trim() }));
const same = (a, b) => a.replace(/^0+/, '') === b.replace(/^0+/, '') && /\d/.test(a) && /\d/.test(b);
const nameOf = (ex, id) => roster(ex).find(r => same(r.id, id))?.name || '';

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
function render() {
  $('#nav').innerHTML = Object.entries(TABS).map(([k, v]) => `<button data-act="tab" data-v="${k}" ${st.tab === k ? 'aria-current="page"' : ''}>${v}</button>`).join('');
  main.innerHTML = st.work ? `<div class="stackv"><h2>${esc(st.work.label)}</h2><progress max="${st.work.of}" value="${st.work.at}"></progress></div>`
    : st.corner ? cornerView() : st.tab === 'templates' ? (st.tpl ? tplEdit() : tplList()) : st.tab === 'exams' ? (st.edit ? examEdit() : examList()) : st.tab === 'results' ? resultsView() : scanView();
  after();
}
const art = [
  '<path d="M60 8h70v104H60z" fill="var(--bg)" stroke="currentColor" stroke-width="2"/>' + [0, 1, 2, 3, 4].map(r => [0, 1, 2, 3].map(c => `<circle cx="${76 + c * 13}" cy="${38 + r * 14}" r="4.5" fill="none" stroke="currentColor" stroke-width="1.6"/>`).join('')).join('') + '<path d="M70 20h34" stroke="currentColor" stroke-width="3"/><path d="M48 24V0h24M142 24V0h-24M48 96v24h24M142 96v24h-24" fill="none" stroke="var(--ink)" stroke-width="4"/>',
  [0, 1, 2, 3].map(r => `<text x="34" y="${27 + r * 28}" font-size="15" font-weight="700" fill="var(--ink)">${r + 1}</text>` + [0, 1, 2, 3].map(c => { const on = c === [1, 3, 0, 2][r]; return `<circle cx="${68 + c * 28}" cy="${22 + r * 28}" r="10.5" fill="${on ? 'var(--ink)' : 'var(--bg)'}" stroke="currentColor" stroke-width="2"/>`; }).join('')).join(''),
  '<rect x="66" y="4" width="62" height="112" rx="10" fill="var(--ink)"/><rect x="72" y="14" width="50" height="86" fill="var(--bg)"/>' + [0, 1, 2, 3].map(r => [0, 1, 2].map(c => `<circle cx="${84 + c * 13}" cy="${28 + r * 13}" r="4" fill="${c === r % 3 ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="1.4"/>`).join('')).join('') + '<text x="97" y="94" text-anchor="middle" font-size="17" font-weight="700" fill="var(--ink)">34/40</text>'];
function scanView() {
  if (st.queue.length) return review();
  const id = curExam();
  if (!id) {
    const hasT = Object.keys(data.templates).length;
    return `<div class="stackv"><ol class="steps">${[['สร้างแม่แบบ', 'ถ่ายรูปกระดาษคำตอบเปล่า แอปหาวงคำตอบให้เอง ใช้กระดาษแบบไหนก็ได้'], ['ตั้งเฉลย', 'แตะเลือกคำตอบทีละข้อ หรือถ่ายรูปแผ่นที่ฝนเฉลยไว้'], ['ถ่ายรูปแล้วได้คะแนน', 'ถ่ายทีละแผ่น หรือเลือกหลายรูปจากคลังภาพ แล้วส่งออกเป็น Excel']].map((s, i) => `<li><svg viewBox="0 0 190 120" aria-hidden="true">${art[i]}</svg><h3>${s[0]}</h3><p>${s[1]}</p></li>`).join('')}</ol>
    <div class="row"><button class="main big" data-act="${hasT ? 'newExam' : 'goTpl'}">${hasT ? 'ตั้งเฉลยชุดแรก' : 'เริ่มสร้างแม่แบบ'}</button><button class="big" data-act="demo">ลองด้วยแผ่นตัวอย่าง</button></div></div>`;
  }
  const ex = data.exams[id], n = recs(id).length, left = roster(ex).length;
  return `<div class="stackv"><div class="row"><label class="grow">ชุดข้อสอบ<select id="exam" data-ch="exam">${byTime(data.exams).map(([k, e]) => `<option value="${esc(k)}" ${k === id ? 'selected' : ''}>${esc(e.name)}</option>`).join('')}</select></label></div>
  ${!data.templates[ex.tpl] ? '<p class="note">แม่แบบของชุดนี้ถูกลบไปแล้ว เลือกแม่แบบใหม่ในแท็บชุดข้อสอบก่อน</p>' : `
  <p>${ex.n} ข้อ แม่แบบ “${esc(data.templates[ex.tpl].name)}” ตรวจแล้ว ${n}${left ? ' จาก ' + left : ''} คน</p>
  ${ex.key.slice(0, ex.n).filter(Boolean).length < ex.n ? `<p class="note">ยังไม่ได้ตั้งเฉลย ${ex.n - ex.key.slice(0, ex.n).filter(Boolean).length} ข้อ ข้อเหล่านั้นจะยังไม่ถูกคิดคะแนน</p>` : ''}
  <div class="row">${pickFile('scan', 'ถ่ายรูปกระดาษคำตอบ', { cam: 1, cls: 'main big' })}${pickFile('scan', 'เลือกหลายรูปจากคลังภาพ', { many: 1, cls: 'big' })}</div>
  <div><button class="main big" data-act="live">เปิดกล้องตรวจต่อเนื่อง</button><p class="mute" style="margin-top:6px">เปิดกล้องค้างไว้แล้ววางกระดาษทีละแผ่น แอปอ่านและบันทึกให้เอง</p></div>
  <div class="info">ถ้ากระดาษมีสี่เหลี่ยมดำที่มุม ให้เห็นครบทั้ง 4 จุด ถ้าไม่มี ให้วางบนพื้นสีเข้มและเห็นครบทั้งแผ่น หลีกเลี่ยงเงามือ จะวางแนวตั้งหรือแนวนอนก็ได้</div>
  ${ex.demo ? '<div class="row"><button data-act="demoScan">ตรวจแผ่นตัวอย่าง 3 แผ่น</button></div>' : ''}`}</div>`;
}
const FLAG = { multi: 'ตอบมากกว่าหนึ่งข้อ', faint: 'รอยจางมาก', erased: 'มีรอยลบอีกข้อ', blank: 'ไม่ได้ตอบ' };
const doubts = it => it.flags.map((f, i) => [f, i]).filter(([f]) => f && f !== 'blank');
const low = it => it.r.score < 1;
const clash = it => { const e = recs(st.exam).find(([, r]) => it.id && same(r.id, it.id)); return e; };
const clean = it => it.r && !low(it) && !doubts(it).length && /^\d+$/.test(it.id) && !clash(it) && !st.queue.some(o => o !== it && o.r && same(o.id, it.id));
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
  ${low(it) ? `<div class="note"><b>รูปนี้วางทับแม่แบบได้ไม่สนิท</b><p>อาจเป็นกระดาษคนละแบบ หรือหามุมผิด ลองกด “ปรับมุม” หรือถ่ายใหม่ก่อนบันทึก</p><label class="row" style="margin-top:8px"><input type="checkbox" id="sure" data-ch="sure" ${it.sure ? 'checked' : ''}> ดูรูปแล้ว วงตรงตำแหน่ง</label></div>` : ''}
  <div><div class="score">${s.pts}<small> / ${s.max} คะแนน</small></div><p class="mute">ถูก ${s.ok} จาก ${s.of} ข้อ${blanks ? ` ไม่ได้ตอบ ${blanks} ข้อ` : ''}</p></div>
  <div class="row"><label class="grow">เลขประจำตัว<input id="sid" data-in="sid" inputmode="numeric" autocomplete="off" value="${esc(it.id)}"></label><label class="grow">ชื่อ<input id="sname" data-in="sname" autocomplete="off" value="${esc(it.name)}"></label></div>
  <div id="idnote">${idNote(it, c)}</div>
  ${d.length ? `<div><h3>ควรดู ${d.length} ข้อ</h3>${d.map(([f, i]) => `<div class="row" style="gap:4px 14px">${answers(tpl, ex, it.ans, 'ans', [i])}<small>${FLAG[f]}</small><button data-act="okq" data-i="${i}" style="min-height:38px;padding:4px 12px">ใช้ตามนี้</button></div>`).join('')}</div>` : ''}
  <details ${st.all ? 'open' : ''} id="alld"><summary>ดูและแก้คำตอบทุกข้อ</summary><div class="key">${answers(tpl, ex, it.ans, 'ans')}</div></details>
  <div class="row"><button class="main big grow" data-act="save" ${low(it) && !it.sure ? 'disabled' : ''} id="saveb">${c ? 'บันทึกทับของเดิม' : 'บันทึกคะแนน'}</button><button class="big" data-act="skip">ไม่บันทึกแผ่นนี้</button></div>
  <small>แอปไม่เก็บรูปกระดาษคำตอบไว้ เก็บเฉพาะเลขประจำตัว ชื่อ และคำตอบ</small></div></div></div>`;
}
const idNote = (it, c = clash(it)) => c ? `<p class="note">เลขนี้มีคะแนนอยู่แล้ว${c[1].name ? ' (' + esc(c[1].name) + ')' : ''}</p>` : !/^\d+$/.test(it.id) ? '<p class="note">อ่านเลขประจำตัวไม่ครบ กรอกเองได้ในช่องด้านบน</p>' : '';

function cornerView() {
  return `<div class="stackv"><h2>${st.corner.marks ? 'ให้จุดทั้งสี่อยู่กลางสี่เหลี่ยมดำ' : 'ลากจุดทั้งสี่ให้ตรงมุมกระดาษ'}</h2><p>${st.corner.marks ? (st.corner.found ? 'พบสี่เหลี่ยมดำครบ 4 มุมแล้ว ตรวจดูว่าตรงหรือไม่' : 'ลากแต่ละจุดไปวางกลางสี่เหลี่ยมดำ') : st.corner.ok ? 'ไม่พบสี่เหลี่ยมดำครบ 4 มุม จึงใช้ขอบกระดาษแทน ตรวจดูว่าตรงหรือไม่' : 'แอปหามุมได้ไม่ชัด ถ้ากระดาษมีสี่เหลี่ยมดำให้กด “ใช้สี่เหลี่ยมดำ” ถ้าไม่มีให้ลากไปที่มุมกระดาษ'}</p>
  <div class="stage" style="max-width:640px;max-height:none"><div><canvas id="cv"></canvas><svg id="ov"></svg></div></div>
  <div class="row"><button class="main" data-act="cornerOk">ใช้มุมนี้</button><button data-act="rot">หมุนรูป</button><button data-act="cornerMode">${st.corner.marks ? 'ใช้ขอบกระดาษ' : 'ใช้สี่เหลี่ยมดำ'}</button><button data-act="cancel">ยกเลิก</button></div></div>`;
}
function tplList() {
  const l = byTime(data.templates);
  return `<div class="stackv"><div><h2>เพิ่มแม่แบบจากกระดาษคำตอบเปล่า</h2><p>ใช้แผ่นที่ยังไม่มีรอยฝน วางให้เรียบแล้วถ่ายจากด้านบนตรง ๆ ให้เห็นสี่เหลี่ยมดำครบ 4 มุม กระดาษที่ไม่มีสี่เหลี่ยมดำก็ใช้ได้ แต่ต้องเห็นขอบครบทั้งแผ่น</p></div>
  <div class="row">${pickFile('tpl', 'ถ่ายรูปแม่แบบ', { cam: 1, cls: 'main big' })}${pickFile('tpl', 'เลือกรูปจากคลังภาพ', { cls: 'big' })}<button class="big" data-act="demo">ลองด้วยแผ่นตัวอย่าง</button></div>
  ${l.length ? `<ul class="list">${l.map(([k, t]) => { const used = Object.values(data.exams).filter(e => e.tpl === k).length; return `<li class="item"><div><h3>${esc(t.name)}</h3><small>${maxQ(t)} ข้อ ${t.blocks.some(b => b.kind === 'id') ? 'มีช่องฝนเลขประจำตัว' : 'กรอกเลขประจำตัวเอง'} ใช้ใน ${used} ชุดข้อสอบ</small></div><div class="row"><button data-act="editTpl" data-v="${esc(k)}">แก้ไข</button><button data-act="del" data-k="templates" data-v="${esc(k)}">ลบ</button></div></li>`; }).join('')}</ul>` : ''}</div>`;
}
const bName = b => b.kind === 'id' ? 'เลขประจำตัว' : `ข้อ ${b.start}–${b.start + (b.dir === 'row' ? b.ys.length : b.xs.length) - 1}`;
function tplEdit() {
  const t = st.tpl, b = t.blocks[t.sel], used = {}; let dup = false;
  t.blocks.forEach(b => { if (b.kind === 'q') for (let i = 0; i < (b.dir === 'row' ? b.ys.length : b.xs.length); i++) { if (used[b.start + i]) dup = true; used[b.start + i] = 1; } });
  return `<div class="stackv"><div><h2>ตรวจตำแหน่งวงคำตอบ</h2><p>${t.blocks.length ? `พบ ${t.blocks.length} กลุ่ม แตะกลุ่มในรูปเพื่อแก้ ลากกลางกลุ่มเพื่อย้าย ลากจุดที่มุมเพื่อปรับขนาด` : 'แอปหาวงคำตอบในรูปนี้ไม่พบ กด “เพิ่มกลุ่ม” แล้วลากไปวางทับเอง หรือถ่ายใหม่ให้ชัดขึ้น'}</p></div>
  <div class="two"><div class="stage" style="max-height:none"><div><canvas id="cv"></canvas><svg id="ov"></svg></div></div>
  <div class="stackv"><div class="row">${t.blocks.map((b, i) => `<button data-act="sel" data-v="${i}" ${i === t.sel ? 'class="main"' : ''}>${bName(b)}</button>`).join('')}<button data-act="addB">เพิ่มกลุ่ม</button></div>
  ${b ? `<div class="info stackv" style="gap:12px"><label>กลุ่มนี้คือ<select id="bkind" data-ch="b" data-k="kind"><option value="q" ${b.kind === 'q' ? 'selected' : ''}>คำตอบ</option><option value="id" ${b.kind === 'id' ? 'selected' : ''}>เลขประจำตัวนักเรียน</option></select></label>
  ${b.kind === 'q' ? `<div class="row"><label class="grow">เริ่มที่ข้อ<input id="bstart" type="number" min="1" data-ch="b" data-k="start" value="${b.start}"></label><label class="grow">การเรียงข้อ<select id="bdir" data-ch="b" data-k="dir"><option value="row" ${b.dir === 'row' ? 'selected' : ''}>แถวละข้อ</option><option value="col" ${b.dir === 'col' ? 'selected' : ''}>คอลัมน์ละข้อ</option></select></label></div>` : `<label>แถวบนสุดคือเลข<select id="bzero" data-ch="b" data-k="zero"><option value="0" ${b.zero ? '' : 'selected'}>0</option><option value="1" ${b.zero ? 'selected' : ''}>1</option></select></label>`}
  <div class="row"><label class="grow">จำนวนแถว<input id="brows" type="number" min="1" max="100" data-ch="b" data-k="rows" value="${b.ys.length}"></label><label class="grow">จำนวนคอลัมน์<input id="bcols" type="number" min="1" max="60" data-ch="b" data-k="cols" value="${b.xs.length}"></label></div>
  <div class="row"><button data-act="delB">ลบกลุ่มนี้</button></div></div>` : ''}
  ${dup ? '<div class="note row"><span class="grow">มีเลขข้อซ้ำกัน</span><button data-act="renum">เรียงเลขข้อใหม่</button></div>' : ''}
  <label>ตัวเลือกบนกระดาษพิมพ์เป็น<select id="tlet" data-ch="t" data-k="letters"><option value="th" ${t.letters === 'th' ? 'selected' : ''}>ก ข ค ง</option><option value="en" ${t.letters === 'en' ? 'selected' : ''}>A B C D</option><option value="num" ${t.letters === 'num' ? 'selected' : ''}>1 2 3 4</option></select></label>
  <label>ชื่อแม่แบบ<input id="tname" data-in="tname" value="${esc(t.name)}" placeholder="เช่น กระดาษคำตอบกลางภาค"></label>
  <div class="row"><button class="main big grow" data-act="saveTpl" ${dup || !t.blocks.some(b => b.kind === 'q') ? 'disabled' : ''}>บันทึกแม่แบบ</button><button class="big" data-act="cancel">ยกเลิก</button></div></div></div></div>`;
}
function examList() {
  const l = byTime(data.exams), t = Object.keys(data.templates).length;
  return `<div class="stackv"><div class="row"><button class="main big" data-act="${t ? 'newExam' : 'goTpl'}">${t ? 'สร้างชุดข้อสอบ' : 'สร้างแม่แบบก่อน'}</button></div>${l.length ? `<ul class="list">${l.map(([k, e]) => `<li class="item"><div><h3>${esc(e.name)}</h3><small>${e.n} ข้อ ข้อละ ${e.pts} คะแนน ตรวจแล้ว ${recs(k).length} คน</small></div><div class="row"><button data-act="editExam" data-v="${esc(k)}">แก้เฉลย</button><button data-act="scanExam" data-v="${esc(k)}">ตรวจ</button><button data-act="del" data-k="exams" data-v="${esc(k)}">ลบ</button></div></li>`).join('')}</ul>` : '<p>ชุดข้อสอบหนึ่งชุดมีแม่แบบ เฉลย และรายชื่อนักเรียนของตัวเอง สอบวิชาใหม่หรือห้องใหม่ก็สร้างชุดใหม่</p>'}</div>`;
}
function examEdit() {
  const e = st.edit, t = data.templates[e.tpl], set = e.key.slice(0, e.n).filter(Boolean).length;
  return `<div class="stackv"><div class="row"><label style="flex:2 1 240px">ชื่อชุดข้อสอบ<input id="ename" data-in="ename" value="${esc(e.name)}" placeholder="เช่น คณิตศาสตร์ ม.2/1 กลางภาค"></label>
  <label class="grow">แม่แบบ<select id="etpl" data-ch="etpl">${t ? '' : '<option value="">เลือกแม่แบบ</option>'}${byTime(data.templates).map(([k, x]) => `<option value="${esc(k)}" ${k === e.tpl ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select></label></div>
  ${t ? `<div class="row"><label class="grow">จำนวนข้อที่ใช้<input id="en" type="number" min="1" max="${maxQ(t)}" data-ch="en" value="${e.n}"></label><label class="grow">คะแนนต่อข้อ<input id="epts" type="number" min="0.25" step="0.25" data-ch="epts" value="${e.pts}"></label></div>
  <div><div class="row"><h2 class="grow">เฉลย <small id="kset">ตั้งแล้ว ${set} จาก ${e.n} ข้อ</small></h2>${pickFile('key', 'อ่านจากรูปแผ่นเฉลย', {})}</div><p class="mute">แตะได้มากกว่าหนึ่งตัวเลือก ถ้าข้อนั้นยอมรับหลายคำตอบ</p></div>
  <div class="key">${Array.from({ length: e.n }, (_, i) => `<div class="q"><b>${i + 1}</b>${Array.from({ length: optsOf(t, i + 1) }, (_, o) => `<button data-act="key" data-i="${i}" data-o="${o}" aria-pressed="${(e.key[i] || '').includes(o)}" aria-label="ข้อ ${i + 1} ${letters(t)[o]}">${letters(t)[o]}</button>`).join('') || '<small>ไม่มีข้อนี้ในแม่แบบ</small>'}</div>`).join('')}</div>
  <label>รายชื่อนักเรียน (ไม่บังคับ)<textarea id="eroster" data-in="eroster" rows="6" placeholder="00101 ชื่อ นามสกุล&#10;00102 ชื่อ นามสกุล">${esc(e.roster)}</textarea><small>บรรทัดละคน ขึ้นต้นด้วยเลขประจำตัว คัดลอกสองคอลัมน์จาก Excel มาวางได้เลย</small></label>` : ''}
  <div class="row"><button class="main big grow" data-act="saveExam" ${t ? '' : 'disabled'}>บันทึกชุดข้อสอบ</button><button class="big" data-act="cancel">ยกเลิก</button></div></div>`;
}
function resultsView() {
  const id = curExam(); if (!id) return '<p>ยังไม่มีคะแนน สร้างชุดข้อสอบแล้วตรวจแผ่นแรกก่อน</p>';
  const ex = data.exams[id], tpl = data.templates[ex.tpl];
  if (st.view && data.results[id]?.recs[st.view.rid]) {
    const v = st.view, g = grade(ex, v.ans);
    return `<div class="stackv"><div class="row"><label class="grow">เลขประจำตัว<input id="vid" data-in="vid" inputmode="numeric" value="${esc(v.id)}"></label><label class="grow">ชื่อ<input id="vname" data-in="vname" value="${esc(v.name)}"></label></div><div class="score">${g.pts}<small> / ${g.max} คะแนน</small></div>${tpl ? `<div class="key">${answers(tpl, ex, v.ans, 'vans')}</div><small>วงสีเข้มคือคำตอบของนักเรียน ขอบเขียวคือเฉลย</small>` : ''}<div class="row"><button class="main" data-act="saveView">บันทึก</button><button data-act="cancel">กลับ</button><button data-act="delRec">ลบผลของคนนี้</button></div></div>`;
  }
  const R = sorted(id), P = R.map(r => r.g.pts), n = R.length, max = R[0]?.g.max || 0, avg = n ? P.reduce((a, b) => a + b, 0) / n : 0, sd = n ? Math.sqrt(P.reduce((a, b) => a + (b - avg) ** 2, 0) / n) : 0;
  const miss = roster(ex).filter(s => !R.some(r => same(r.id, s.id)));
  return `<div class="stackv"><label>ชุดข้อสอบ<select id="exam" data-ch="exam">${byTime(data.exams).map(([k, e]) => `<option value="${esc(k)}" ${k === id ? 'selected' : ''}>${esc(e.name)}</option>`).join('')}</select></label>
  ${!n ? '<p>ชุดนี้ยังไม่มีคะแนน</p><div class="row"><button class="main" data-act="tab" data-v="scan">ไปตรวจ</button></div>' : `
  <div class="stats"><div><b>${n}</b>คน</div><div><b>${avg.toFixed(1)}</b>เฉลี่ยจาก ${max}</div><div><b>${Math.max(...P)}</b>สูงสุด</div><div><b>${Math.min(...P)}</b>ต่ำสุด</div><div><b>${sd.toFixed(1)}</b>ส่วนเบี่ยงเบน</div></div>
  <div class="row"><button class="main" data-act="xlsx">ดาวน์โหลด Excel</button><button data-act="copy">คัดลอกตาราง</button></div>
  <table><thead><tr><th>เลขประจำตัว</th><th>ชื่อ</th><th class="n">คะแนน</th><th></th></tr></thead><tbody>${R.map(r => `<tr><td>${esc(r.id || '–')}</td><td>${esc(r.name)}</td><td class="n"><b>${r.g.pts}</b></td><td class="n"><button data-act="view" data-v="${esc(r.rid)}">ดู</button></td></tr>`).join('')}</tbody></table>
  ${miss.length ? `<details><summary>ยังไม่ได้ตรวจ ${miss.length} คน</summary><p>${miss.map(m => esc(m.id + ' ' + m.name)).join('<br>')}</p></details>` : ''}
  <div><h2>ร้อยละที่ตอบถูก รายข้อ</h2><div class="bars" style="margin-top:10px">${Array.from({ length: ex.n }, (_, i) => { if (!ex.key[i]) return ''; const p = Math.round(R.filter(r => right(r.ans[i] || '', ex.key[i])).length / n * 100); return `<div class="bar"><b>${i + 1}</b><i style="--v:${p}%"></i><span>${p}%</span></div>`; }).join('')}</div></div>`}</div>`;
}
const sorted = id => recs(id).map(([rid, r]) => { const ans = r.a.split(','); return { rid, id: r.id, name: r.name || nameOf(data.exams[id], r.id), ans, g: grade(data.exams[id], ans) }; }).sort((a, b) => (+a.id || 1e15) - (+b.id || 1e15));

/* ---------- drawing after each render ---------- */
function after() {
  main.querySelectorAll('input[type=file]').forEach(i => i.addEventListener('change', picked));
  const cv = $('#cv'); if (!cv) return;
  if (st.corner) { paint(cv, st.corner.g); drawCorners(); }
  else if (st.tab === 'templates' && st.tpl) { paint(cv, st.tpl.flat); drawBlocks(); }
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
      st.tpl = { id: uid(), g, c, h: d.h, flat, blocks: d.blocks, sel: 0, letters: 'th', name };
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
  if (!id) await working('กำลังเรียนรู้แม่แบบจากแผ่นตัวอย่าง', 1, async () => {
    const g = await loadGray('sample-blank.jpg'), p = OMR.findPage(g), d = OMR.detect(g, p.corners); id = uid();
    put('templates', id, { name: 'กระดาษคำตอบ 40 ข้อ (ตัวอย่าง)', letters: 'th', h: d.h, blocks: d.blocks, base: OMR.base(g, p.corners, d.h, d.blocks), map: toUrl(OMR.refMap(g, p.corners, d.h)), demo: 1, t: Date.now() });
  });
  if (!id) return;
  const e = Object.entries(data.exams).find(([, e]) => e.demo);
  st.exam = e ? e[0] : uid();
  if (!e) put('exams', st.exam, { name: 'ชุดตัวอย่าง', tpl: id, n: 40, pts: 1, key: [...'1332313110023011103330230201000312331103'], roster: '00101 นักเรียนตัวอย่าง หนึ่ง\n00102 นักเรียนตัวอย่าง สอง\n00103 นักเรียนตัวอย่าง สาม', demo: 1, t: Date.now() });
  st.tab = 'scan'; await scan(['sample-1.jpg', 'sample-2.jpg', 'sample-3.jpg']);
}
const closeAll = () => { window.ExamLive?.stop(); st.edit = st.tpl = st.view = st.corner = null; };
let xl;
const loadX = () => xl ||= new Promise((ok, no) => { const s = document.createElement('script'); s.src = 'https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js'; s.onload = ok; s.onerror = () => { xl = null; no(); }; document.head.append(s); });
const table = id => [['เลขประจำตัว', 'ชื่อ', 'ข้อที่ถูก', 'คะแนน', 'คะแนนเต็ม'], ...sorted(id).map(r => [r.id, r.name, r.g.ok, r.g.pts, r.g.max])];

const act = {
  tab(v) { if (st.queue.length && v !== 'scan' && v !== st.tab) toast('ยังมีแผ่นที่ไม่ได้บันทึก กลับมาที่แท็บตรวจได้'); closeAll(); st.tab = v; render(); scrollTo(0, 0); },
  goTpl() { act.tab('templates'); }, live() { window.ExamLive.open(); }, liveEnd() { window.ExamLive.end(); }, liveUndo() { window.ExamLive.undo(); }, liveTorch() { window.ExamLive.torch(); }, demo, demoScan: () => demo(),
  cancel() { closeAll(); render(); scrollTo(0, 0); },
  del(v, el) {
    if (el.dataset.k === 'templates' && Object.values(data.exams).some(e => e.tpl === v)) return toast('แม่แบบนี้ยังมีชุดข้อสอบใช้อยู่ ลบชุดข้อสอบก่อน');
    if (!el.dataset.sure) { el.dataset.sure = 1; el.textContent = el.dataset.k === 'exams' ? 'ลบพร้อมคะแนน?' : 'แตะอีกครั้งเพื่อลบ'; el.style.color = 'var(--bad)'; return; }
    drop(el.dataset.k, v); if (el.dataset.k === 'exams' && data.results[v]) drop('results', v); render();
  },
  rot() { const c = st.corner, g = c.g, o = { w: g.h, h: g.w, d: new Uint8ClampedArray(g.d.length) }; for (let y = 0; y < g.h; y++) for (let x = 0; x < g.w; x++) o.d[x * o.w + (g.h - 1 - y)] = g.d[y * g.w + x]; Object.assign(g, o); c.c = OMR.order(c.c.map(([x, y]) => [o.w - y, x])); render(); },
  cornerMode() {                       // swap between the black squares and the paper edges
    const c = st.corner, { g } = c, p = OMR.findPage(g), i = g.w * .08;
    c.marks = !c.marks; c.found = !!p.marks; c.c = c.marks ? p.marks || [[i, i], [g.w - i, i], [g.w - i, g.h - i], [i, g.h - i]] : p.edges; render();
  },
  async cornerOk() { const { c, done, marks } = st.corner; st.corner = null; await done(marks ? OMR.frame(OMR.order(c)) : c); scrollTo(0, 0); },
  sel(v) { st.tpl.sel = +v; render(); },
  addB() { const t = st.tpl, w = t.blocks[0]?.bw || 24, h = t.blocks[0]?.bh || 24; t.blocks.push({ xs: [0, 1, 2, 3].map(i => 400 + i * w * 1.5), ys: Array.from({ length: 10 }, (_, i) => t.h * .35 + i * h * 1.5), bw: w, bh: h, man: 1, kind: 'q', dir: 'row', start: Math.max(0, ...t.blocks.filter(b => b.kind === 'q').map(b => b.start + (b.dir === 'row' ? b.ys.length : b.xs.length) - 1)) + 1, zero: 0 }); t.sel = t.blocks.length - 1; render(); },
  delB() { st.tpl.blocks.splice(st.tpl.sel, 1); st.tpl.sel = 0; renum(); render(); }, renum() { renum(); render(); },
  async editTpl(v) {
    const t = data.templates[v]; await working('กำลังเปิดแม่แบบ', 1, async () => { const g = await loadGray(t.map), c = OMR.rect(0).map((p, i) => [p[0] / 1000 * g.w, i > 1 ? g.h : 0]); st.tpl = { ...structuredClone(t), id: v, g, c, keep: t.map, flat: OMR.warp(g, OMR.homography(OMR.rect(t.h), c), 1000, t.h), sel: 0 }; });
  },
  saveTpl() {
    const t = st.tpl, blocks = t.blocks.map(b => { const o = { ...b, xs: b.xs.map(x => +x.toFixed(1)), ys: b.ys.map(y => +y.toFixed(1)), bw: +b.bw.toFixed(1), bh: +b.bh.toFixed(1) }; if (!o.off) delete o.off; return o; });
    put('templates', t.id, { name: t.name.trim() || `แม่แบบ ${maxQ(t)} ข้อ`, letters: t.letters, h: t.h, blocks, base: OMR.base(t.g, t.c, t.h, blocks), map: t.keep || toUrl(OMR.refMap(t.g, t.c, t.h)), t: Date.now(), ...(t.demo && { demo: 1 }) });
    const has = Object.values(data.exams).some(e => e.tpl === t.id); st.tpl = null; toast('บันทึกแม่แบบแล้ว');
    if (!has) { st.tab = 'exams'; act.newExam(t.id); } else render(); scrollTo(0, 0);
  },
  newExam(v) { const k = data.templates[v] ? v : byTime(data.templates)[0][0]; st.tab = 'exams'; st.edit = { id: uid(), name: '', tpl: k, n: maxQ(data.templates[k]), pts: 1, key: [], roster: '' }; render(); scrollTo(0, 0); },
  editExam(v) { st.edit = { roster: '', ...structuredClone(data.exams[v]), id: v }; render(); scrollTo(0, 0); },
  scanExam(v) { st.exam = v; act.tab('scan'); },
  key(_, el) { const { i, o } = el.dataset, k = st.edit.key, s = new Set(k[i] || ''); s.has(o) ? s.delete(o) : s.add(o); k[i] = [...s].sort().join(''); el.setAttribute('aria-pressed', s.has(o)); $('#kset').textContent = `ตั้งแล้ว ${k.slice(0, st.edit.n).filter(Boolean).length} จาก ${st.edit.n} ข้อ`; },
  saveExam() { const { id, ...e } = st.edit; e.name = e.name.trim() || 'ชุดข้อสอบ ' + new Date().toLocaleDateString('th-TH'); e.key = Array.from({ length: e.n }, (_, i) => e.key[i] || ''); e.t = Date.now(); put('exams', id, e); st.edit = null; st.exam = id; st.tab = 'scan'; toast('บันทึกชุดข้อสอบแล้ว'); render(); scrollTo(0, 0); },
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
  delRec(_, el) { if (!el.dataset.sure) { el.dataset.sure = 1; el.textContent = 'แตะอีกครั้งเพื่อลบ'; el.style.color = 'var(--bad)'; return; } putRec(st.exam, st.view.rid, null); st.view = null; render(); },
  async copy() { try { await navigator.clipboard.writeText(table(st.exam).map(r => r.map(c => String(c).replace(/[\t\n]/g, ' ')).join('\t')).join('\n')); toast('คัดลอกแล้ว วางใน Excel หรือ Google Sheets ได้เลย'); } catch { toast('เบราว์เซอร์ไม่อนุญาตให้คัดลอก'); } },
  async xlsx() {
    try {
      const [dl] = await Promise.all([window.claude?.use('downloads'), loadX()]); if (!dl && window.claude) return toast('ดาวน์โหลดที่นี่ไม่ได้ ใช้ “คัดลอกตาราง” แทน');
      const id = st.exam, ex = data.exams[id], L = letters(data.templates[ex.tpl]), sh = a => (o => ex.key[a] && o)(1), wb = XLSX.utils.book_new(), R = sorted(id), lab = s => [...(s || '')].map(o => L[o]).join(', ');
      const a = XLSX.utils.aoa_to_sheet(table(id)); a['!cols'] = [{ wch: 14 }, { wch: 30 }, { wch: 10 }, { wch: 10 }, { wch: 10 }]; XLSX.utils.book_append_sheet(wb, a, 'คะแนน');
      const N = Array.from({ length: ex.n }, (_, i) => i);
      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['เลขประจำตัว', 'ชื่อ', ...N.map(i => 'ข้อ ' + (i + 1))], ['เฉลย', '', ...N.map(i => lab(ex.key[i]))], ...R.map(r => [r.id, r.name, ...N.map(i => lab(r.ans[i]))]), ['ตอบถูก (%)', '', ...N.map(i => sh(i) ? Math.round(R.filter(r => right(r.ans[i] || '', ex.key[i])).length / R.length * 100) : '')]]), 'คำตอบรายข้อ');
      const filename = `คะแนน ${ex.name.replace(/[\\/:*?"<>|]/g, '-')}.xlsx`;
      if (!dl) return XLSX.writeFile(wb, filename);      // plain website, outside Claude
      await dl.save({ filename, data: XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) });
    } catch (e) { if (e?.code !== 'declined') toast('ดาวน์โหลดไม่สำเร็จ ใช้ “คัดลอกตาราง” แทนได้'); }
  }
};
document.addEventListener('click', e => {
  const b = e.target.closest('[data-act]'); if (b && !b.disabled) return act[b.dataset.act](b.dataset.v, b);
  const g = e.target.closest('g[data-b]'); if (g && st.tpl && +g.dataset.b !== st.tpl.sel) act.sel(g.dataset.b);
});
main.addEventListener('toggle', e => { if (e.target.id === 'alld') st.all = e.target.open; }, true);
main.addEventListener('input', e => {
  const k = e.target.dataset.in, v = e.target.value, it = st.queue[st.cur]; if (!k) return;
  if (k === 'tname') st.tpl.name = v; if (k === 'ename') st.edit.name = v; if (k === 'eroster') st.edit.roster = v;
  if (k === 'vid') st.view.id = v.trim(); if (k === 'vname') st.view.name = v; if (k === 'sname') it.name = v;
  if (k === 'sid') { it.id = v.trim(); const n = nameOf(data.exams[st.exam], it.id); if (n) { it.name = n; $('#sname').value = n; } $('#idnote').innerHTML = idNote(it); $('#saveb').textContent = clash(it) ? 'บันทึกทับของเดิม' : 'บันทึกคะแนน'; }
});
/* bound to each file input itself: the page may redraw while the camera is open, and a removed input's event would not reach the page */
async function picked(e) {
    const el = e.target, f = el.dataset.file;
    const l = [...el.files]; el.value = ''; if (!l.length) return;
    if (f === 'tpl') openTpl(l[0]);
    if (f === 'scan') scan(l);
    if (f === 'key') {
      const x = st.edit, tpl = await prepared(x.tpl);
      await working('กำลังอ่านเฉลย', 1, async () => {
        const g = await loadGray(l[0]), p = OMR.findPage(g), r = OMR.read(g, tpl, p.corners, 0, p.alts);
        if (r.score < 1) return toast('รูปเฉลยวางทับแม่แบบไม่สนิท ตรวจว่าเป็นกระดาษแบบเดียวกันแล้วถ่ายใหม่', 6000);
        r.q.forEach(q => { if (q.n <= x.n) x.key[q.n - 1] = q.a.join(''); }); const odd = r.q.filter(q => q.n <= x.n && q.flag).map(q => q.n);
        toast(odd.length ? `อ่านเฉลยแล้ว ตรวจข้อ ${odd.slice(0, 8).join(', ')} อีกครั้ง` : 'อ่านเฉลยแล้ว ตรวจดูอีกครั้งก่อนบันทึก', 7000);
      });
    }
}
main.addEventListener('change', e => {
  const el = e.target, c = el.dataset.ch, v = el.value;
  if (c === 'exam') { st.exam = v; render(); }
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
window.ExamApp = { st, data, main, esc, toast, render, prepared, fill, doubts, grade, right, recs, same, uid, putRec };
/* keep an unsaved answer key across a page update; photos cannot be kept */
window.claude?.hot?.snapshot?.(() => ({ tab: st.tab, exam: st.exam, edit: st.edit }));
const start = d => { if (d?.tab) { st.tab = d.tab; st.exam = d.exam; st.edit = d.edit; } render(); boot(); };
window.claude?.hot?.ready ? window.claude.hot.ready(start) : start(window.claude?.hot?.data ?? {});
}
