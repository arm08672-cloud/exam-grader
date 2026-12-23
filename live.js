/* Live grading: the camera stays open, each sheet is read when it lies still.
   A sheet is accepted only when two readings in a row agree. Clear ones are saved, the rest wait for the teacher. */
window.ExamLive = (() => {
  let L = null;                          // the running session
  const $ = s => document.querySelector(s), A = () => window.ExamApp;
  const WHY = { NotAllowedError: 'เบราว์เซอร์ไม่อนุญาตให้ใช้กล้อง เปิดสิทธิ์กล้องให้หน้านี้แล้วลองใหม่ ถ้าใช้ในแอป Claude ให้เปิดหน้านี้ในเบราว์เซอร์แทน', NotFoundError: 'ไม่พบกล้องในเครื่องนี้', NotReadableError: 'กล้องถูกแอปอื่นใช้อยู่ ปิดแอปนั้นแล้วลองใหม่' };

  async function open() {
    const { st, data, main, toast, prepared, esc } = A(), ex = data.exams[st.exam];
    if (L) return;
    if (!navigator.mediaDevices?.getUserMedia) return toast('เบราว์เซอร์นี้เปิดกล้องต่อเนื่องไม่ได้ ใช้ปุ่มถ่ายรูปแทน', 6000);
    const me = L = { ex, exam: st.exam, pend: [], saved: 0, last: null, sig: '', first: null, tries: 0, auto: true };
    st.live = true;
    try { me.audio = new (window.AudioContext || window.webkitAudioContext)(); } catch { }
    main.innerHTML = `<div class="stackv" style="gap:14px"><div class="row"><h2 class="grow">${esc(ex.name)}</h2><button class="big" data-act="liveEnd" id="lend">ปิดกล้อง</button></div>
    <div id="live" style="aspect-ratio:3/4;max-width:calc(58vh * .75)"><video id="lv" playsinline muted autoplay></video><canvas id="lo"></canvas><p id="ls" role="status">กำลังเปิดกล้อง</p></div>
    <div class="last" id="ll" aria-live="polite"><div>วางกระดาษให้เห็นสี่เหลี่ยมดำครบ 4 มุม แล้วถือกล้องให้นิ่ง</div></div>
    <div class="row"><b class="grow" id="lc"></b><button data-act="liveTorch" id="lt" hidden>เปิดไฟ</button></div>
    <label class="row"><input type="checkbox" id="lauto" checked> บันทึกแผ่นที่อ่านชัดให้อัตโนมัติ</label></div>`;
    $('#lauto').onchange = e => me.auto = e.target.checked;
    count(); scrollTo(0, 0);
    try {
      const names = A().ensure(ex), [tpl, stream] = await Promise.all([prepared(ex.tpl), navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1440 } } })]);
      if (L !== me) return stream.getTracks().forEach(t => t.stop());   // closed while the browser was asking
      await names; if (L !== me) return stream.getTracks().forEach(t => t.stop());
      me.tpl = tpl; me.stream = stream; me.track = stream.getVideoTracks()[0];
      me.track.onended = () => L === me && end('กล้องหยุดทำงาน');
      const v = me.video = $('#lv'); v.srcObject = stream; await v.play();
      if (me.track.getCapabilities?.().torch) $('#lt').hidden = false;
      navigator.wakeLock?.request('screen').then(w => L === me ? me.lock = w : w.release()).catch(() => { });
      me.cv = document.createElement('canvas'); me.cx = me.cv.getContext('2d', { willReadFrequently: true });
      me.w = new Worker('live-worker.js');
      me.w.onmessage = e => { if (L === me) { heard(e.data); setTimeout(shoot, e.data.state === 'read' ? 60 : 120); } };
      me.w.onerror = () => L === me && end('อ่านภาพจากกล้องไม่ได้ ใช้ปุ่มถ่ายรูปแทน');
      me.w.postMessage({ tpl: { h: tpl.h, blocks: tpl.blocks, base: tpl.base, ref: tpl.ref } });
      shoot();
    } catch (e) { console.error(e); if (L === me) end(WHY[e?.name] || 'เปิดกล้องไม่สำเร็จ ใช้ปุ่มถ่ายรูปแทน'); }
  }
  function shoot() {
    const me = L; if (!me?.w) return;
    const v = me.video, vw = v.videoWidth, vh = v.videoHeight;
    if (!vw || v.paused) { if (vw && !document.hidden) v.play().catch(() => { }); return setTimeout(shoot, 200); }
    const k = Math.min(1, 1600 / Math.max(vw, vh)), w = Math.round(vw * k), h = Math.round(vh * k);
    if (me.cv.width !== w || me.cv.height !== h) { me.cv.width = w; me.cv.height = h; const b = $('#live'); b.style.aspectRatio = w + '/' + h; b.style.maxWidth = `calc(58vh * ${w / h})`; }
    me.cx.drawImage(v, 0, 0, w, h);
    const im = me.cx.getImageData(0, 0, w, h);
    me.w.postMessage({ w, h, buf: im.data.buffer }, [im.data.buffer]);
  }
  const say = t => { const s = $('#ls'); if (s && s.textContent !== t) s.textContent = t; };
  function heard(m) {
    const me = L;
    if (m.state === 'none') { me.first = null; me.gone = (me.gone || 0) + 1; draw(); if (me.gone > 1) { me.tries = 0; say('มองหาสี่เหลี่ยมดำ 4 มุม'); } return; }
    me.gone = 0;
    if (m.state === 'move') { draw(m.pts); return say('ถือให้นิ่ง'); }
    const { r } = m;
    if (r.score < 1) { me.first = null; me.tries++; draw(m.pts); return say(me.tries > 3 ? 'ยังอ่านไม่ได้ ขยับให้ตรงและใกล้ขึ้น หรือตรวจว่าใช้กระดาษคำตอบถูกชุด' : 'กำลังอ่าน'); }
    const it = {}; A().fill(it, r, me.ex);
    draw(m.pts, it);
    const sig = it.id + '|' + it.ans.join();
    if (sig === me.sig) { me.first = null; me.tries = 0; return say('แผ่นนี้ตรวจแล้ว เปลี่ยนแผ่นต่อไปได้'); }
    if (!it.id && it.ans.every(a => !a)) return say('แผ่นนี้ยังไม่มีรอยฝน');
    if (!me.first || me.first.sig !== sig) { me.first = { sig, ok: !A().doubts(it).length }; me.tries++; return say(me.tries > 6 ? 'อ่านได้ไม่คงที่ เพิ่มแสงหรือขยับให้ใกล้ขึ้น' : 'กำลังอ่าน'); }
    const sure = me.first.ok; me.first = null; me.tries = 0; me.sig = sig;
    accept(it, sure);
  }
  function accept(it, sure) {
    const me = L, { recs, same, doubts, grade, putRec, uid } = A(), g = grade(me.ex, it.ans), a = it.ans.join(',');
    const had = /^\d+$/.test(it.id) && recs(me.exam).find(([, r]) => same(r.id, it.id));
    if (had && had[1].a === a) { me.last = null; show(it, g, 'มีคะแนนนี้อยู่แล้ว ไม่ได้บันทึกซ้ำ'); say('เปลี่ยนแผ่นต่อไปได้'); return sound(1); }
    if (me.pend.some(p => p.sig === me.sig)) { me.last = null; show(it, g, 'แผ่นนี้เก็บไว้รอตรวจแล้ว', 1); return sound(1); }
    it.sig = me.sig; const n = doubts(it).length;
    const why = had ? 'เลขนี้มีคะแนนอยู่แล้วแต่คำตอบไม่เหมือนเดิม' : !/^\d+$/.test(it.id) ? 'อ่านเลขประจำตัวไม่ครบ' : A().stranger(it, me.ex) ? 'ไม่พบเลขนี้ในรายชื่อของชุดนี้' : n ? `มี ${n} ข้อที่ควรดู` : !sure ? 'มีข้อที่อ่านได้ไม่แน่นอน' : !me.auto ? 'รอยืนยัน' : '';
    if (why) {                            // keep the frame so the corners can still be adjusted later
      me.last = { it }; me.pend.push(it); const c = document.createElement('canvas'); c.width = me.cv.width; c.height = me.cv.height; c.getContext('2d').drawImage(me.cv, 0, 0); c.toBlob(b => it.f = b, 'image/jpeg', .85);
      show(it, g, why + ' เก็บไว้ให้ตรวจตอนปิดกล้อง', 1); sound(0);
    } else {
      const rid = uid(); putRec(me.exam, rid, { id: it.id, name: it.name, a, t: Date.now() }); me.saved++; me.last = { rid };
      show(it, g, 'บันทึกแล้ว'); sound(1);
    }
    count(); say('เสร็จแล้ว เปลี่ยนแผ่นต่อไปได้');
  }
  function show(it, g, note, look) {
    const { esc } = A(), b = $('#ll'); b.className = 'last' + (look ? ' look' : '');
    b.innerHTML = `<span class="score">${g.pts}<small> / ${g.max}</small></span><div><b>${esc(it.id || 'ไม่ทราบเลข')} ${esc(it.name)}</b><br>${esc(note)}</div>${L.last ? '<button data-act="liveUndo">ยกเลิกแผ่นนี้</button>' : ''}`;
  }
  function undo() {
    const me = L; if (!me?.last) return;
    if (me.last.rid) { A().putRec(me.exam, me.last.rid, null); me.saved--; } else me.pend.splice(me.pend.indexOf(me.last.it), 1);
    me.last = null; me.first = null; count(); $('#ll').className = 'last'; $('#ll').innerHTML = '<div>ยกเลิกแล้ว ถ้าจะอ่านแผ่นเดิมใหม่ ให้ยกออกแล้ววางอีกครั้ง</div>';
    me.redo = 1;
  }
  const count = () => { $('#lc').textContent = `บันทึกแล้ว ${L.saved} แผ่น` + (L.pend.length ? ` รอตรวจ ${L.pend.length} แผ่น` : ''); $('#lend').textContent = L.pend.length ? 'ปิดกล้องและตรวจที่ค้าง' : 'ปิดกล้อง'; };
  function draw(pts, it) {                // outline, then a ring on every answer
    const me = L, o = $('#lo'); if (!o || !me.cv) return;
    if (!pts && me.redo) { me.redo = 0; me.sig = ''; }                 // an undone sheet may be read again once it has left the view
    o.width = me.cv.width; o.height = me.cv.height; const x = o.getContext('2d'), u = o.width / 100; if (!pts) return;
    x.lineWidth = u * .5; x.strokeStyle = it ? '#27c46b' : '#ffd23f'; x.beginPath(); pts.forEach((p, i) => i ? x.lineTo(...p) : x.moveTo(...p)); x.closePath(); x.stroke();
    if (!it) return;
    const ring = (b, r, c, col) => { let [a, d] = OMR.centre(b, r, c); const s = OMR.localShift(it.r.local, a, d), p = OMR.apply(it.r.H, a + s[0], d + s[1]), q = OMR.apply(it.r.H, a + s[0] + b.bw * .62, d + s[1]); x.strokeStyle = col; x.lineWidth = u * .45; x.beginPath(); x.arc(p[0], p[1], Math.hypot(q[0] - p[0], q[1] - p[1]), 0, 7); x.stroke(); };
    for (const b of me.tpl.blocks) {
      if (b.kind === 'id') { it.r.id.forEach((d, c) => d.a.length === 1 && c < b.xs.length && ring(b, d.a[0], c, '#4c8dff')); continue; }
      const row = b.dir === 'row', n = row ? b.ys.length : b.xs.length;
      for (let k = 0; k < n; k++) {
        const i = b.start + k - 1; if (i >= me.ex.n) continue; const f = it.flags[i] && it.flags[i] !== 'blank', key = me.ex.key[i];
        for (const a of it.ans[i] || '') { const col = f ? '#ffd23f' : !key ? '#4c8dff' : A().right(it.ans[i], key) ? '#27c46b' : '#ff4b4b'; row ? ring(b, k, +a, col) : ring(b, +a, k, col); }
      }
    }
  }
  function sound(good) {
    navigator.vibrate?.(good ? 80 : [80, 80, 80]); const c = L.audio; if (!c) return; c.resume?.();
    (good ? [880, 1320] : [330, 330]).forEach((f, i) => { const o = c.createOscillator(), g = c.createGain(), t = c.currentTime + i * .13; o.frequency.value = f; g.gain.setValueAtTime(.18, t); g.gain.exponentialRampToValueAtTime(.001, t + .12); o.connect(g).connect(c.destination); o.start(t); o.stop(t + .13); });
  }
  async function torch() { const me = L; if (!me?.track) return; try { await me.track.applyConstraints({ advanced: [{ torch: !me.lit }] }); me.lit = !me.lit; $('#lt').textContent = me.lit ? 'ปิดไฟ' : 'เปิดไฟ'; } catch { A().toast('เปิดไฟไม่ได้ในเครื่องนี้'); } }
  /* stop() frees the camera and hands sheets that need a look to the review screen; end() also redraws */
  function stop() {
    const me = L; if (!me) return; L = null; const { st } = A(); st.live = false;
    if (me.track) me.track.onended = null; me.stream?.getTracks().forEach(t => t.stop()); me.w?.terminate(); me.lock?.release?.().catch(() => { }); me.audio?.close?.();
    if (me.pend.length) { st.queue = [...st.queue, ...me.pend]; st.cur = 0; }
    return me;
  }
  function end(msg) { const me = stop(); if (!me) return; A().render(); scrollTo(0, 0); if (msg) A().toast(msg, 9000); else if (me.saved) A().toast(`บันทึกแล้ว ${me.saved} แผ่น`); }
  addEventListener('visibilitychange', () => { if (document.hidden && L) end('ปิดกล้องเพราะสลับไปหน้าจออื่น กดเปิดใหม่ได้'); });
  return { open, stop, end, undo, torch };
})();
