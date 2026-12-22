/* PDF files made in the browser. Pages are drawn on canvases, because that is what shapes Thai text correctly. */
const Report = (() => {
  const MM = 72 / 25.4;
  async function pdf(pages, wmm = 210, hmm = 297) {     // canvases -> PDF bytes
    const enc = new TextEncoder(), parts = [], at = []; let len = 0; const add = d => { const b = typeof d === 'string' ? enc.encode(d) : d; parts.push(b); len += b.length; }, obj = (n, d) => { at[n] = len; add(`${n} 0 obj\n${d}\nendobj\n`); };
    const W = (wmm * MM).toFixed(3), H = (hmm * MM).toFixed(3);
    add('%PDF-1.4\n'); obj(1, '<</Type/Catalog/Pages 2 0 R/ViewerPreferences<</PrintScaling/None>>>>'); obj(2, `<</Type/Pages/Kids[${pages.map((_, i) => 3 + i * 3 + ' 0 R').join(' ')}]/Count ${pages.length}>>`);
    for (let i = 0; i < pages.length; i++) {
      const cv = pages[i], n = 3 + i * 3, blob = await new Promise(r => cv.toBlob(r, 'image/jpeg', .92)), img = new Uint8Array(await blob.arrayBuffer()), c = `q ${W} 0 0 ${H} 0 0 cm /I Do Q`;
      obj(n, `<</Type/Page/Parent 2 0 R/MediaBox[0 0 ${W} ${H}]/Resources<</XObject<</I ${n + 2} 0 R>>>>/Contents ${n + 1} 0 R>>`); obj(n + 1, `<</Length ${c.length}>>stream\n${c}\nendstream`);
      at[n + 2] = len; add(`${n + 2} 0 obj\n<</Type/XObject/Subtype/Image/Width ${cv.width}/Height ${cv.height}/ColorSpace/DeviceRGB/BitsPerComponent 8/Filter/DCTDecode/Length ${img.length}>>stream\n`); add(img); add('\nendstream\nendobj\n');
    }
    const x = len, n = at.length; add(`xref\n0 ${n}\n0000000000 65535 f \n${at.slice(1).map(v => String(v).padStart(10, '0') + ' 00000 n \n').join('')}trailer\n<</Size ${n}/Root 1 0 R>>\nstartxref\n${x}\n%%EOF`);
    const out = new Uint8Array(len); let o = 0; for (const b of parts) { out.set(b, o); o += b.length; } return out;
  }
  const FONT = 'Sarabun,"TH Sarabun New","IBM Plex Sans Thai","Noto Sans Thai",Loma,sans-serif';
  /* a: result of Items.run. o: {no, title} */
  async function items(a, o) {
    await Promise.all(['400', '700'].map(w => document.fonts?.load(w + ' 20px Sarabun', 'กA1').catch(() => { })));
    const S = 220 / 25.4, X0 = 27, X1 = 187, TOP = 25, END = 272, RH = 7, HH = 21, F = 4.1, pages = []; let x, y;
    const COL = [['ข้อที่', 16], ['จำนวน\nผู้ตอบถูกใน\nกลุ่มสูง (H)', 26], ['จำนวน\nผู้ตอบถูกใน\nกลุ่มต่ำ (L)', 26], ['จำนวน\nผู้ตอบถูก\n(R)', 24], ['ความยาก\n(p)', 22], ['อำนาจ\nจำแนก (r)', 23], ['สรุปผล', 23]];
    const page = () => { const cv = document.createElement('canvas'); cv.width = Math.round(210 * S); cv.height = Math.round(297 * S); x = cv.getContext('2d'); x.setTransform(S, 0, 0, S, 0, 0); x.fillStyle = '#fff'; x.fillRect(0, 0, 210, 297); x.fillStyle = '#000'; x.strokeStyle = '#000'; x.lineWidth = .22; pages.push(cv); y = TOP; };
    const font = (w = 400, z = F) => x.font = `${w} ${z}px ${FONT}`;
    const words = t => window.Intl?.Segmenter ? [...new Intl.Segmenter('th', { granularity: 'word' }).segment(t)].map(s => s.segment) : t.split(/(\s+)/);
    /* flowing text; parts: [[text, weight], ...] */
    const para = (parts, { lh = 6.6, indent = 0 } = {}) => {
      const lines = [[]]; let w = indent;
      for (const [t, wt] of parts) for (const s of words(t)) { font(wt); const m = x.measureText(s).width; if (w + m > X1 - X0 && s.trim()) { lines.push([]); w = 0; } if (!w && !s.trim()) continue; const l = lines.at(-1), p = l.at(-1); if (p && p[1] === wt) p[0] += s; else l.push([s, wt]); w += m; }
      lines.forEach((l, i) => { if (y + lh > END + 6) page(); let u = X0 + (i ? 0 : indent); x.textAlign = 'left'; for (const [t, wt] of l) { font(wt); x.fillText(t, u, y + lh * .72); u += x.measureText(t).width; } y += lh; });
    };
    const cell = (t, u, w, h, { wt = 400, al = 'center', bottom } = {}) => {
      x.strokeRect(u, y, w, h); font(wt); x.textAlign = al; const l = t.split('\n'), lh = 6;
      l.forEach((s, i) => x.fillText(s, al === 'left' ? u + 2 : u + w / 2, bottom ? y + h - 2.4 - (l.length - 1 - i) * lh : y + h / 2 + 1.4));
    };
    const head = more => { para([[`ตารางที่ ${o.no}`, 700], [more ? ' (ต่อ)' : ` สรุปผลการวิเคราะห์ค่าความยาก (p) และอำนาจจำแนก (r) ของแบบทดสอบ ${o.title} ตามรายข้อ`, 400]]); y += 2; let u = X0; for (const [t, w] of COL) { cell(t, u, w, HH, { wt: 700, bottom: 1 }); u += w; } y += HH; };
    page(); head();
    const L = a.items.map((v, i) => v && { ...v, n: i + 1 }).filter(Boolean);
    for (const v of L) {
      if (y + RH > END) { page(); head(1); } let u = X0;
      [v.n, v.h, v.l, v.R, v.p.toFixed(2), v.r.toFixed(2), v.good ? 'ใช้ได้' : 'ใช้ไม่ได้'].forEach((t, i) => { cell(String(t), u, COL[i][1], RH); u += COL[i][1]; }); y += RH;
    }
    const ok = L.filter(v => v.good), no = L.filter(v => !v.good), neg = L.filter(v => v.r < 0), list = q => q.map(v => v.n).join(', ');
    y += 4; if (y + 40 > END) page();
    if (ok.length) para([['ข้อสอบที่ใช้ได้', 700], [` ${ok.length} ข้อ ได้แก่ ข้อ ${list(ok)}`, 400]]); else para([['ไม่มีข้อสอบที่ผ่านเกณฑ์', 700]]);
    if (no.length) para([['ข้อสอบที่ใช้ไม่ได้', 700], [` ${no.length} ข้อ ได้แก่ ข้อ ${list(no)}`, 400]]);
    if (neg.length) para([['ควรตรวจเฉลย', 700], [` ข้อ ${list(neg)} เพราะค่าอำนาจจำแนกติดลบ`, 400]]);
    y += 2; para([['หมายเหตุ', 700], [` ผู้สอบ ${a.N} คน แบ่งกลุ่มสูงและกลุ่มต่ำกลุ่มละ ${a.k} คน (${a.share === .5 ? 'ร้อยละ 50' : 'ร้อยละ 27'}) โดย R = H + L, p = R ÷ ${2 * a.k} และ r = (H − L) ÷ ${a.k} เกณฑ์ข้อสอบที่ใช้ได้คือ p ระหว่าง 0.20–0.80 และ r ตั้งแต่ 0.20 ขึ้นไป`, 400]]);
    if (pages.length > 1) pages.forEach((cv, i) => { x = cv.getContext('2d'); font(400, 3.7); x.textAlign = 'center'; x.fillText(`${i + 1} / ${pages.length}`, 105, 285); });
    return pdf(pages);
  }
  return { pdf, items };
})();
