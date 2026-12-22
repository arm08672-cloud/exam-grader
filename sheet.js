/* Answer sheet maker. One layout in millimetres is used for the picture, the PDF and the template,
   so a printed sheet needs no template photo. */
const Sheet = (() => {
  const PW = 210, PH = 297, MARK = [[13, 13], [197, 13], [197, 284], [13, 284]], MS = 7, L = 15, R = 195;
  const LET = { th: [...'กขคงจฉ'], en: [...'ABCDEF'], num: [...'123456'] };
  const DEF = { title: 'กระดาษคำตอบ', sub: '', n: 40, opts: 4, digits: 5, letters: 'th' };
  const OP = 6.1, NUM = 11.5;            // option pitch, and room for the question number
  function limits(p) { const maxC = Math.floor((R - L) / (NUM + (p.opts - 1) * OP + 4.5)), top = p.digits ? 126 : 86; return { maxC, top, max: maxC * (Math.floor((273 - top) / 5.6) + 1) }; }
  function layout(q) {
    const p = { ...DEF, ...q }, { maxC, top, max } = limits(p), n = Math.max(1, Math.min(max, p.n)), room = 273 - top;
    let cols = maxC, rows = 0, py = 0;
    for (let c = n > 12 ? 2 : 1; c <= maxC; c++) { rows = Math.ceil(n / c); py = rows > 1 ? Math.min(8.4, room / (rows - 1)) : 8; cols = c; if (py >= 6.6) break; }
    const cw = (R - L) / cols, inner = NUM + (p.opts - 1) * OP, blocks = [];
    for (let c = 0; c < cols; c++) {
      const x0 = L + c * cw + (cw - inner) / 2, k = Math.min(rows, n - c * rows); if (k <= 0) break;
      blocks.push({ kind: 'q', dir: 'row', start: c * rows + 1, zero: 0, r: 2.3, xs: Array.from({ length: p.opts }, (_, i) => x0 + NUM + i * OP), ys: Array.from({ length: k }, (_, i) => top + i * py) });
    }
    if (p.digits) {
      const w = Math.max(48, p.digits * 6.6 + 6), x0 = R - w / 2 - (p.digits - 1) * 3.3;
      blocks.push({ kind: 'id', dir: 'row', start: 0, zero: 0, r: 2.1, box: [R - w, 45, w, 72], xs: Array.from({ length: p.digits }, (_, i) => x0 + i * 6.6), ys: Array.from({ length: 10 }, (_, i) => 65.5 + i * 5.2) });
    }
    return { p, n, max, cols, rows, blocks, top };
  }
  async function draw(cv, q, s) {
    await Promise.all(['400', '700'].map(w => document.fonts?.load(w + ' 20px "IBM Plex Sans Thai"', 'กA1').catch(() => { })));
    const { p, blocks, top } = layout(q); cv.width = Math.round(PW * s); cv.height = Math.round(PH * s);
    const x = cv.getContext('2d', { willReadFrequently: true }); x.setTransform(s, 0, 0, s, 0, 0); x.fillStyle = '#fff'; x.fillRect(0, 0, PW, PH);
    const text = (t, a, b, z, { w = 400, al = 'left', col = '#111', max } = {}) => {
      const f = k => x.font = `${w} ${k}px "IBM Plex Sans Thai",Sarabun,"Noto Sans Thai",Loma,sans-serif`; f(z);
      if (max) { const m = x.measureText(t).width; if (m > max) f(z * max / m); }
      x.textAlign = al; x.fillStyle = col; x.fillText(t, a, b);
    };
    const dots = (a, b, c) => { x.save(); x.setLineDash([.35, .8]); x.lineWidth = .3; x.strokeStyle = '#333'; x.beginPath(); x.moveTo(a, c); x.lineTo(b, c); x.stroke(); x.restore(); };
    const box = (a, b, w, h, r = 2) => { x.lineWidth = .3; x.strokeStyle = '#333'; x.beginPath(); x.roundRect ? x.roundRect(a, b, w, h, r) : x.rect(a, b, w, h); x.stroke(); };
    x.fillStyle = '#000'; for (const [a, b] of MARK) x.fillRect(a - MS / 2, b - MS / 2, MS, MS);
    text(p.title, PW / 2, 21, 6.4, { w: 700, al: 'center', max: 160 }); if (p.sub) text(p.sub, PW / 2, 28.5, 4.1, { al: 'center', max: 172 });
    const y = 38; text('ชื่อ–สกุล', L, y, 4); dots(31, 104, y + .8); text('ชั้น', 106, y, 4); dots(113, 131, y + .8); text('เลขที่', 133, y, 4); dots(143, 155, y + .8); text('วันที่', 157, y, 4); dots(166, R, y + .8);
    const id = blocks.find(b => b.kind === 'id'), lw = id ? id.box[0] - 4 - L : R - L;
    box(L, 45, lw, id ? 72 : 30); text('วิธีฝนคำตอบ', L + 4, 52, 4.2, { w: 700 });
    ['ใช้ดินสอ 2B ฝนให้ดำเต็มวง', 'ฝนข้อละหนึ่งวงเท่านั้น', 'ถ้าเปลี่ยนคำตอบ ลบของเดิมให้สะอาด', 'ห้ามขีดเขียนทับสี่เหลี่ยมดำที่มุม'].forEach((t, i) => id ? text(t, L + 4, 60 + i * 7, 3.9, { max: lw - 8 }) : text(t, L + 4 + (i % 2) * 88, 60 + (i >> 1) * 7, 3.9));
    if (id) { const a = L + 5, b = 95; text('ตัวอย่าง', a - 1, b, 3.9, { w: 700 }); x.fillStyle = '#111'; x.beginPath(); x.arc(a + 3, b + 9, 2.3, 0, 7); x.fill(); text('ถูก', a + 7.5, b + 10.2, 3.6); x.lineWidth = .3; x.beginPath(); x.arc(a + 21, b + 9, 2.3, 0, 7); x.stroke(); x.lineWidth = .5; x.beginPath(); x.moveTo(a + 19.8, b + 9); x.lineTo(a + 20.8, b + 10.1); x.lineTo(a + 22.4, b + 7.8); x.stroke(); text('ผิด', a + 25.5, b + 10.2, 3.6); }
    const letters = LET[p.letters] || LET.th;
    for (const b of blocks) {
      if (b.box) { box(...b.box); text(p.digits > 1 ? 'เลขประจำตัวนักเรียน' : 'เลขประจำตัว', b.box[0] + b.box[2] / 2, 51, 4, { w: 700, al: 'center' }); for (const a of b.xs) box(a - 2.9, 54, 5.8, 6.6, .8); }
      b.ys.forEach((v, r) => {
        if (b.kind === 'q') text(b.start + r + '.', b.xs[0] - 4, v + 1.35, 3.9, { w: 700, al: 'right' });
        b.xs.forEach((u, c) => { x.lineWidth = .28; x.strokeStyle = '#333'; x.beginPath(); x.arc(u, v, b.r, 0, 7); x.stroke(); text(b.kind === 'q' ? letters[c] : String(r), u, v + .95, 2.7, { al: 'center', col: '#8a8a8a' }); });
      });
    }
    return cv;
  }
  /* template straight from the layout: same frame (black squares plus margin) that photos are read with */
  async function template(q) {
    const s = 8, { p, blocks } = layout(q), cv = await draw(document.createElement('canvas'), q, s);
    const g = OMR.gray(cv.getContext('2d').getImageData(0, 0, cv.width, cv.height)), c = OMR.frame(MARK.map(m => m.map(v => v * s)));
    const x0 = c[0][0] / s, y0 = c[0][1] / s, k = 1000 / (c[1][0] / s - x0), h = Math.round((c[3][1] / s - y0) * k), f = v => +v.toFixed(1);
    const bl = blocks.map(b => ({ kind: b.kind, dir: b.dir, start: b.start, zero: 0, xs: b.xs.map(v => f((v - x0) * k)), ys: b.ys.map(v => f((v - y0) * k)), bw: f(b.r * 2 * k), bh: f(b.r * 2 * k) }));
    return { h, letters: p.letters, blocks: bl, base: OMR.base(g, c, h, bl), ref: OMR.refMap(g, c, h) };
  }
  /* one-page A4 PDF holding the sheet as a 300 dpi picture */
  async function pdf(q) {
    const cv = await draw(document.createElement('canvas'), q, 300 / 25.4), blob = await new Promise(r => cv.toBlob(r, 'image/jpeg', .92)), img = new Uint8Array(await blob.arrayBuffer());
    const enc = new TextEncoder(), parts = [], at = []; let len = 0; const add = d => { const b = typeof d === 'string' ? enc.encode(d) : d; parts.push(b); len += b.length; }, obj = (n, d) => { at[n] = len; add(`${n} 0 obj\n${d}\nendobj\n`); };
    add('%PDF-1.4\n'); obj(1, '<</Type/Catalog/Pages 2 0 R/ViewerPreferences<</PrintScaling/None>>>>'); obj(2, '<</Type/Pages/Kids[3 0 R]/Count 1>>');
    obj(3, '<</Type/Page/Parent 2 0 R/MediaBox[0 0 595.276 841.89]/Resources<</XObject<</I 5 0 R>>>>/Contents 4 0 R>>'); const c = 'q 595.276 0 0 841.89 0 0 cm /I Do Q'; obj(4, `<</Length ${c.length}>>stream\n${c}\nendstream`);
    at[5] = len; add(`5 0 obj\n<</Type/XObject/Subtype/Image/Width ${cv.width}/Height ${cv.height}/ColorSpace/DeviceRGB/BitsPerComponent 8/Filter/DCTDecode/Length ${img.length}>>stream\n`); add(img); add('\nendstream\nendobj\n');
    const x = len; add(`xref\n0 6\n0000000000 65535 f \n${[1, 2, 3, 4, 5].map(i => String(at[i]).padStart(10, '0') + ' 00000 n \n').join('')}trailer\n<</Size 6/Root 1 0 R>>\nstartxref\n${x}\n%%EOF`);
    const out = new Uint8Array(len); let o = 0; for (const b of parts) { out.set(b, o); o += b.length; } return out;
  }
  return { DEF, limits, layout, draw, template, pdf };
})();
