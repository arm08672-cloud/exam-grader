/* Student list from .xlsx, .xls or .csv: finds the columns, the teacher can correct them. */
const Roster = (() => {
  const digits = v => String(v).replace(/[\s\-']/g, '').replace(/[๐-๙]/g, c => '๐๑๒๓๔๕๖๗๘๙'.indexOf(c));
  const isId = v => /^\d{1,15}$/.test(digits(v));
  async function open(file) {            // -> [{name, rows: string[][]}]
    const buf = await file.arrayBuffer(); let wb;
    if (/\.(csv|txt|tsv)$/i.test(file.name)) { let t; try { t = new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch { t = new TextDecoder('windows-874').decode(buf); } wb = XLSX.read(t.replace(/^\ufeff/, ''), { type: 'string', raw: true }); }
    else wb = XLSX.read(buf, { type: 'array' });
    return wb.SheetNames.map(name => {
      const s = wb.Sheets[name], rows = []; if (!s['!ref']) return { name, rows };
      const r = XLSX.utils.decode_range(s['!ref']), last = Math.min(r.e.r, r.s.r + 5000), lc = Math.min(r.e.c, r.s.c + 40);
      for (let i = r.s.r; i <= last; i++) {
        const row = [];
        for (let c = r.s.c; c <= lc; c++) { const x = s[XLSX.utils.encode_cell({ r: i, c })]; row.push(!x || x.v == null || x.t === 'e' ? '' : (x.t === 'n' && !/^0\d/.test(x.w || '') ? String(x.v) : String(x.w ?? x.v)).replace(/\s+/g, ' ').trim()); }
        rows.push(row);
      }
      return { name, rows };
    });
  }
  function guess(rows) {                 // which row is the header, which column is what
    const m = { head: -1, id: -1, pre: -1, first: -1, last: -1, grade: -1, room: -1, no: -1 }, w = Math.max(0, ...rows.map(r => r.length));
    const ID = /รหัส(?!.*(วิชา|ประชาชน|ผ่าน))|เลขประจำตัว(?!.*ประชาชน)|เลขประจําตัว(?!.*ประชาชน)|student ?(id|no|code)|^id$/i;
    m.head = rows.slice(0, 25).findIndex(r => r.some(c => ID.test(c)) && r.filter(Boolean).length > 1);
    const ids = c => rows.slice(m.head + 1).filter(r => isId(r[c] || '')).length, words = c => rows.slice(m.head + 1).filter(r => /[ก-๙a-z]{2}/i.test(r[c] || '')).length;
    if (m.head >= 0) {
      const h = rows[m.head], f = (re, not) => h.findIndex((c, i) => re.test(c) && !(not && not.test(c)));
      m.id = h.reduce((b, c, i) => ID.test(c) && (b < 0 || ids(i) > ids(b)) ? i : b, -1);
      m.pre = f(/คำนำ|คํานํา|^title$|prefix/i); m.last = f(/สกุล|surname|last/i, /ชื่อ|first/i); m.first = f(/ชื่อ|name/i, /คำนำ|คํานํา|เล่น|ห้อง|วิชา|ผู้ปกครอง|บิดา|มารดา|surname|last|nick/i);
      m.room = f(/ห้อง|room/i); m.grade = f(/ชั้น|grade|level|class/i, /ห้อง|room/i); m.no = f(/^เลขที่$|^ที่$|ลำดับ|ลําดับ|^no\.?$/i);
      if (m.first >= 0 && m.last < 0) {  // one merged "ชื่อ-สกุล" heading over two or three columns
        const x = []; for (let c = m.first + 1; c < w && !h[c] && words(c) > rows.length * .3; c++) x.push(c);
        if (x.length === 1) m.last = x[0]; if (x.length > 1) [m.pre, m.first, m.last] = [m.first, x[0], x[1]];
      }
    } else {                             // no headings: longest numbers are the ids, first wordy column is the name
      let best = 0; for (let c = 0; c < w; c++) { const v = rows.map(r => r[c] || '').filter(isId), s = v.length && new Set(v).size / v.length > .9 ? v.length * Math.min(6, med(v.map(a => digits(a).length))) : 0; if (s > best) { best = s; m.id = c; } }
      const x = []; for (let c = 0; c < w; c++) if (c !== m.id && words(c) > rows.length * .5) x.push(c);
      m.first = x[0] ?? -1; if (x.length === 2) m.last = x[1]; if (x.length > 2) [m.pre, m.first, m.last] = x;
    }
    return m;
  }
  const med = a => a.sort((x, y) => x - y)[a.length >> 1];
  /* "มัธยมศึกษาปีที่ 5" + "1" -> "ม.5/1" */
  function label(grade, room) {           // "ม.5/1 SMTE5": what follows the room number is kept as the room's own name
    const own = String(room || '').trim().match(/^(.*?\d\s*\/\s*\d+)\s+(\S.*)$/); if (own) return label(grade, own[1]) + ' ' + own[2].replace(/\s+/g, ' ');
    const n = t => String(t || '').replace(/^ชั้น/, '').replace(/มัธยมศึกษา(ปีที่)?|มัธยม/, 'ม.').replace(/ประถมศึกษา(ปีที่)?|ประถม/, 'ป.').replace(/อนุบาล(ศึกษา)?(ปีที่)?/, 'อ.').replace(/[๐-๙]/g, c => '๐๑๒๓๔๕๖๗๘๙'.indexOf(c)).replace(/ห้อง(ที่)?/, '/').replace(/\s+/g, '').replace(/\/+/g, '/').replace(/^([มปอ])\.*(\d)/, '$1.$2').replace(/^\/|\/$/g, '');
    const a = n(grade), b = n(room);
    if (b.includes('/')) return (/^\d/.test(b) && /^[^\d/]+/.test(a) ? a.match(/^[^\d/]+/)[0] : '') + b;
    return a && b && !(a + '/').includes('/' + b + '/') ? a + '/' + b : a || b;
  }
  /* the room written above the table, such as "รายชื่อนักเรียนชั้น ม.5/1" */
  const above = (rows, m, sheet = '') => {
    const t = rows.slice(0, Math.max(0, m.head)).map(r => r.join(' ')).join(' '), g = t.match(/(มัธยมศึกษาปีที่|ประถมศึกษาปีที่|[มปอ]\.)\s*[\d๐-๙]+/), r = g && (t.slice(g.index + g[0].length).match(/^\s*\/\s*([\d๐-๙]+)/) || t.match(/ห้อง(?:เรียน)?(?:ที่)?\s*([\d๐-๙]{1,2})(?![\d๐-๙])/)); if (!r) return '';
    const code = s => (s.match(/[A-Za-z]{2,5}\d(-\d+)?/g) || []).filter(c => !/^sheet/i.test(c)).join(' ').toUpperCase(), c = code(sheet) || code(t); return label(g[0], r[1]) + (c ? ' ' + c : '');
  };
  function take(rows, m) {
    const seen = new Set(), list = []; let dup = 0, bad = 0;
    for (const r of rows.slice(m.head + 1)) {
      const g = k => m[k] >= 0 ? r[m[k]] || '' : '', id = digits(g('id')), name = (g('pre') + g('first') + ' ' + g('last')).replace(/\s+/g, ' ').trim();
      if (!isId(id)) { if (name && g('id')) bad++; continue; }
      if (!+id && !name) continue; if (seen.has(id)) { dup++; continue; } seen.add(id); list.push({ id, name, room: label(g('grade'), g('room')), no: g('no') });
    }
    return { list, dup, bad };
  }
  const pack = l => l.map(s => [s.id, s.name, s.room, s.no].map(v => String(v || '').replace(/[\t\n]/g, ' ')).join('\t').trimEnd()).join('\n');
  const parse = t => (t || '').split('\n').map(l => {
    if (/^\s*\d+\t/.test(l)) { const [id, name = '', room = '', no = ''] = l.split('\t').map(s => s.trim()); return { id, name, room, no }; }
    const m = l.trim().match(/^([0-9]+)[\s,.;)]*(.*)$/); return m && { id: m[1], name: m[2].trim(), room: '', no: '' };
  }).filter(Boolean);
  return { open, guess, take, pack, parse, label, above };
})();
