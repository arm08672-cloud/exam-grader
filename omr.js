/* OMR engine: page finding, template learning, alignment, mark reading. Plain JS, no libraries.
   Gray images are {w,h,d:Uint8ClampedArray}. "Ink" images are Float32 0 (paper) to 1 (black).
   Template coordinates always use a page width of 1000. */
const OMR = (() => {
  const W = 1000;

  /* ---------- basics ---------- */
  function gray(img) {
    const { width: w, height: h, data: s } = img, d = new Uint8ClampedArray(w * h);
    for (let i = 0, j = 0; i < d.length; i++, j += 4) d[i] = (s[j] * 77 + s[j + 1] * 150 + s[j + 2] * 29) >> 8;
    return { w, h, d };
  }
  function resize(g, w) {               // area average, down only
    if (g.w <= w) return g;
    const h = Math.round(g.h * w / g.w), out = new g.d.constructor(w * h), sx = g.w / w, sy = g.h / h;
    for (let y = 0; y < h; y++) {
      const y0 = Math.floor(y * sy), y1 = Math.max(y0 + 1, Math.min(g.h, Math.floor((y + 1) * sy)));
      for (let x = 0; x < w; x++) {
        const x0 = Math.floor(x * sx), x1 = Math.max(x0 + 1, Math.min(g.w, Math.floor((x + 1) * sx)));
        let t = 0;
        for (let j = y0; j < y1; j++) for (let i = x0; i < x1; i++) t += g.d[j * g.w + i];
        out[y * w + x] = t / ((y1 - y0) * (x1 - x0));
      }
    }
    return { w, h, d: out };
  }
  function solve(A, b) {
    const n = b.length;
    for (let i = 0; i < n; i++) {
      let p = i;
      for (let r = i + 1; r < n; r++) if (Math.abs(A[r][i]) > Math.abs(A[p][i])) p = r;
      [A[i], A[p]] = [A[p], A[i]]; [b[i], b[p]] = [b[p], b[i]];
      if (Math.abs(A[i][i]) < 1e-12) return null;
      for (let r = i + 1; r < n; r++) {
        const f = A[r][i] / A[i][i];
        for (let c = i; c < n; c++) A[r][c] -= f * A[i][c];
        b[r] -= f * b[i];
      }
    }
    for (let i = n - 1; i >= 0; i--) {
      for (let c = i + 1; c < n; c++) b[i] -= A[i][c] * b[c];
      b[i] /= A[i][i];
    }
    return b;
  }
  /* least-squares homography; coordinates are scaled for stability */
  function homography(from, to, wt) {
    const S = 1 / 500, A = Array.from({ length: 8 }, () => new Array(8).fill(0)), b = new Array(8).fill(0);
    const s2 = 1 / Math.max(1, ...to.map(p => Math.max(Math.abs(p[0]), Math.abs(p[1]))));
    from.forEach((p, i) => {
      const x = p[0] * S, y = p[1] * S, u = to[i][0] * s2, v = to[i][1] * s2, w = wt ? wt[i] : 1;
      for (const [r, t] of [[[x, y, 1, 0, 0, 0, -u * x, -u * y], u], [[0, 0, 0, x, y, 1, -v * x, -v * y], v]])
        for (let a = 0; a < 8; a++) { b[a] += w * r[a] * t; for (let c = 0; c < 8; c++) A[a][c] += w * r[a] * r[c]; }
    });
    const h = solve(A, b);
    if (!h) return null;
    return [h[0] * S / s2, h[1] * S / s2, h[2] / s2, h[3] * S / s2, h[4] * S / s2, h[5] / s2, h[6] * S, h[7] * S, 1];
  }
  function apply(H, x, y) {
    const k = H[6] * x + H[7] * y + H[8];
    return [(H[0] * x + H[1] * y + H[2]) / k, (H[3] * x + H[4] * y + H[5]) / k];
  }
  /* pull g through H (output coords, times `s`, map to g) into a w*h image */
  function warp(g, H, w, h, s = 1) {
    const out = new Uint8ClampedArray(w * h), { w: gw, h: gh, d } = g;
    for (let y = 0, i = 0; y < h; y++) {
      const Y = (y + .5) * s;
      for (let x = 0; x < w; x++, i++) {
        const X = (x + .5) * s, k = H[6] * X + H[7] * Y + H[8];
        const u = (H[0] * X + H[1] * Y + H[2]) / k - .5, v = (H[3] * X + H[4] * Y + H[5]) / k - .5;
        const a = Math.floor(u), b = Math.floor(v);
        if (a < 0 || b < 0 || a >= gw - 1 || b >= gh - 1) { out[i] = 255; continue; }
        const f = u - a, e = v - b, o = b * gw + a;
        out[i] = (d[o] * (1 - f) + d[o + 1] * f) * (1 - e) + (d[o + gw] * (1 - f) + d[o + gw + 1] * f) * e;
      }
    }
    return { w, h, d: out };
  }

  /* ---------- lighting: ink = 1 - pixel / local paper white ---------- */
  function ink(g) {
    const B = Math.max(8, Math.round(g.w / 25)), cw = Math.ceil(g.w / B), ch = Math.ceil(g.h / B);
    let bg = new Float32Array(cw * ch);
    for (let c = 0; c < cw * ch; c++) {
      const x0 = (c % cw) * B, y0 = Math.floor(c / cw) * B, hist = new Uint32Array(256); let n = 0;
      for (let y = y0; y < Math.min(g.h, y0 + B); y++) for (let x = x0; x < Math.min(g.w, x0 + B); x++) { hist[g.d[y * g.w + x]]++; n++; }
      let t = 0, v = 255; const lim = n * .15;
      while (v > 0 && (t += hist[v]) < lim) v--;
      bg[c] = v;
    }
    const pass = f => {
      const o = new Float32Array(cw * ch);
      for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) {
        const a = [];
        for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) { const X = x + i, Y = y + j; if (X >= 0 && Y >= 0 && X < cw && Y < ch) a.push(bg[Y * cw + X]); }
        o[y * cw + x] = f(a);
      }
      bg = o;
    };
    pass(a => a.sort((p, q) => q - p)[Math.min(a.length - 1, 2)]);
    pass(a => a.reduce((p, q) => p + q) / a.length);
    const d = new Float32Array(g.w * g.h);
    for (let y = 0, i = 0; y < g.h; y++) {
      const v = Math.min(ch - 1, Math.max(0, (y + .5) / B - .5)), b = Math.min(ch - 2 < 0 ? 0 : ch - 2, Math.floor(v)), e = v - b, b1 = Math.min(ch - 1, b + 1);
      for (let x = 0; x < g.w; x++, i++) {
        const u = Math.min(cw - 1, Math.max(0, (x + .5) / B - .5)), a = Math.min(cw - 2, Math.floor(u)), f = u - a;
        const w = (bg[b * cw + a] * (1 - f) + bg[b * cw + a + 1] * f) * (1 - e) + (bg[b1 * cw + a] * (1 - f) + bg[b1 * cw + a + 1] * f) * e;
        d[i] = Math.max(0, Math.min(1, 1 - g.d[i] / Math.max(30, w)));
      }
    }
    return { w: g.w, h: g.h, d };
  }

  /* ---------- page corners ---------- */
  const area = q => Math.abs(q.reduce((s, p, i) => { const n = q[(i + 1) % q.length]; return s + p[0] * n[1] - n[0] * p[1]; }, 0)) / 2;
  function order(q) {
    const cx = q.reduce((s, p) => s + p[0], 0) / 4, cy = q.reduce((s, p) => s + p[1], 0) / 4;
    const a = [...q].sort((p, r) => Math.atan2(p[1] - cy, p[0] - cx) - Math.atan2(r[1] - cy, r[0] - cx));
    let k = 0; a.forEach((p, i) => { if (p[0] + p[1] < a[k][0] + a[k][1]) k = i; });
    return [0, 1, 2, 3].map(i => a[(k + i) % 4]);
  }
  /* four solid black squares printed near the corners; returns their centres or null */
  function findMarks(g) {
    const s = resize(g, 900), im = ink(s), { w, h } = s, k = g.w / w, m = new Uint8Array(w * h), c = [];
    for (let i = 0; i < m.length; i++) m[i] = im.d[i] > .5 ? 1 : 0;
    for (const o of components(m, w, h)) {
      const bw = o.x1 - o.x0 + 1, bh = o.y1 - o.y0 + 1;
      if (Math.min(bw, bh) < w * .012 || Math.max(bw, bh) > w * .08 || bw / bh > 1.7 || bh / bw > 1.7 || o.n / (bw * bh) < .62) continue;
      let sx = 0, sy = 0; const p = [];
      for (let y = o.y0; y <= o.y1; y++) for (let x = o.x0; x <= o.x1; x++) if (o.lab[y * w + x] === o.id) { sx += x; sy += y; p.push([x, y]); }
      const x = sx / o.n, y = sy / o.n;
      // whiten by the covariance, so a tilted square still has far corners (2.45) and any filled oval does not (2.0)
      let xx = 0, yy = 0, xy = 0; for (const [a, b] of p) { xx += (a - x) ** 2; yy += (b - y) ** 2; xy += (a - x) * (b - y); }
      xx /= o.n; yy /= o.n; xy /= o.n;
      const q = [0, 0, 0, 0], D = xx * yy - xy * xy; if (D < 1) continue;
      for (const [a, b] of p) { const u = a - x, v = b - y, i = (u > 0 ? 1 : 0) + (v > 0 ? 2 : 0), d = Math.sqrt((yy * u * u - 2 * xy * u * v + xx * v * v) / D); if (d > q[i]) q[i] = d; }
      if (q.reduce((a, b) => a + b) / 4 < 2.2) continue;
      c.push({ x: x + .5, y: y + .5, s: Math.sqrt(o.n) });
    }
    c.sort((a, b) => b.s - a.s); c.length = Math.min(c.length, 26);
    let best = null, bv = 0; const n = c.length, L = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
    for (let a = 0; a < n; a++) for (let b = a + 1; b < n; b++) for (let d = b + 1; d < n; d++) for (let e = d + 1; e < n; e++) {
      if (c[e].s < c[a].s * .62) continue;
      const q = order([a, b, d, e].map(i => [c[i].x, c[i].y])), S = [0, 1, 2, 3].map(i => L(q[i], q[(i + 1) % 4])), A = area(q);
      if (A < w * h * .15 || S[0] / S[2] < .7 || S[0] / S[2] > 1.43 || S[1] / S[3] < .7 || S[1] / S[3] > 1.43) continue;
      const r = L(q[0], q[2]) / L(q[1], q[3]); if (r < .8 || r > 1.25) continue;
      const v = A * (c[e].s / c[a].s); if (v > bv) { bv = v; best = q; }
    }
    return best && best.map(p => [p[0] * k, p[1] * k]);
  }
  /* the squares sit inside the page, so the working frame is their rectangle plus a fixed margin */
  function frame(marks) {
    const L = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]), r = (L(marks[0], marks[3]) + L(marks[1], marks[2])) / (L(marks[0], marks[1]) + L(marks[3], marks[2]));
    const land = r < 1, w = 1000, h = w * r, m = (land ? h : w) * .08, H = homography([[0, 0], [w, 0], [w, h], [0, h]], marks);
    return [[-m, -m], [w + m, -m], [w + m, h + m], [-m, h + m]].map(p => apply(H, ...p));
  }
  /* corners to work with: black squares first, paper edges otherwise */
  function findPage(g) {
    const m = findMarks(g), e = findEdges(g);
    return m ? { ok: true, marks: m, corners: frame(m), edges: e.corners, alts: [e.corners, ...e.alts] } : { ...e, marks: null, edges: e.corners };
  }
  function findEdges(g) {
    const s = resize(g, 360), { w, h, d } = s, k = g.w / w, N = w * h;
    const full = { ok: false, corners: [[0, 0], [g.w, 0], [g.w, g.h], [0, g.h]] };
    const hist = new Float64Array(256); let sum = 0;
    for (const v of d) { hist[v]++; sum += v; }
    let wb = 0, sb = 0, best = -1, th = 128;
    for (let t = 0; t < 256; t++) {
      wb += hist[t]; if (!wb || wb === N) continue; sb += t * hist[t];
      const v = wb * (N - wb) * (sb / wb - (sum - sb) / (N - wb)) ** 2;
      if (v > best) { best = v; th = t; }
    }
    // shadows can put part of the paper under the global threshold, so try a few
    let pick = null; const all = [];
    for (const f of [1, .88, 1.12, .75, .62, .5]) {
      const m = new Uint8Array(N), T = th * f;
      for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) { const i = y * w + x; m[i] = d[i] > T && d[i - 1] > T && d[i + 1] > T && d[i - w] > T && d[i + w] > T ? 1 : 0; }
      const c = components(m, w, h).sort((a, b) => b.n - a.n)[0];
      if (!c || c.n < N * .12) continue;
      const pts = [];
      for (let y = c.y0; y <= c.y1; y++) {
        let a = -1, b = -1;
        for (let x = c.x0; x <= c.x1; x++) if (c.lab[y * w + x] === c.id) { if (a < 0) a = x; b = x; }
        if (a >= 0) pts.push([a, y], [b, y]);
      }
      let hu = hull(pts);
      const ha = area(hu);
      while (hu.length > 26) {           // drop the least important hull point
        let bi = 0, bv = Infinity;
        hu.forEach((p, i) => { const v = area([hu[(i + hu.length - 1) % hu.length], p, hu[(i + 1) % hu.length]]); if (v < bv) { bv = v; bi = i; } });
        hu.splice(bi, 1);
      }
      let q = null, qa = 0; const n = hu.length;
      for (let a = 0; a < n; a++) for (let b = a + 1; b < n; b++) for (let e = b + 1; e < n; e++) for (let f2 = e + 1; f2 < n; f2++) {
        const v = area([hu[a], hu[b], hu[e], hu[f2]]); if (v > qa) { qa = v; q = [hu[a], hu[b], hu[e], hu[f2]]; }
      }
      if (!q) continue;
      const edge = q.filter(p => p[0] < 4 || p[1] < 4 || p[0] > w - 5 || p[1] > h - 5).length;
      const score = qa / ha - edge * .03;
      if (qa / ha > .88) all.push(q);
      if (f > .8 && qa / ha > .9 && (!pick || score > pick.score + .01)) pick = { score, q, edge };
    }
    const out = q => {
      const cx = q.reduce((t, p) => t + p[0], 0) / 4, cy = q.reduce((t, p) => t + p[1], 0) / 4;
      return order(q.map(([x, y]) => [(x + .5 + Math.sign(x - cx)) * k, (y + .5 + Math.sign(y - cy)) * k]));
    };
    const alts = [...all.map(out), full.corners];
    if (!pick || pick.edge >= 3) return { ...full, alts };
    return { ok: true, corners: out(pick.q), alts };
  }
  function hull(p) {
    p = [...p].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const cr = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
    const half = q => { const r = []; for (const x of q) { while (r.length > 1 && cr(r[r.length - 2], r[r.length - 1], x) <= 0) r.pop(); r.push(x); } r.pop(); return r; };
    return [...half(p), ...half(p.reverse())];
  }
  function components(m, w, h) {
    const lab = new Int32Array(w * h), st = new Int32Array(w * h), out = [];
    let id = 0;
    for (let i = 0; i < m.length; i++) {
      if (!m[i] || lab[i]) continue;
      id++; let n = 0, sp = 0, x0 = w, x1 = 0, y0 = h, y1 = 0; st[sp++] = i; lab[i] = id;
      while (sp) {
        const j = st[--sp], x = j % w, y = (j - x) / w; n++;
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
        if (x && m[j - 1] && !lab[j - 1]) { lab[j - 1] = id; st[sp++] = j - 1; }
        if (x < w - 1 && m[j + 1] && !lab[j + 1]) { lab[j + 1] = id; st[sp++] = j + 1; }
        if (y && m[j - w] && !lab[j - w]) { lab[j - w] = id; st[sp++] = j - w; }
        if (y < h - 1 && m[j + w] && !lab[j + w]) { lab[j + w] = id; st[sp++] = j + w; }
      }
      out.push({ id, n, x0, x1, y0, y1, lab });
    }
    return out;
  }
  function pageHeight(c) {
    const L = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
    let r = (L(c[0], c[3]) + L(c[1], c[2])) / (L(c[0], c[1]) + L(c[3], c[2]));
    for (const k of [Math.SQRT2, Math.SQRT1_2]) if (Math.abs(r / k - 1) < .14) r = k;
    return Math.round(W * r);
  }
  const rect = h => [[0, 0], [W, 0], [W, h], [0, h]];

  /* ---------- learning a template ---------- */
  const med = a => { a = [...a].sort((x, y) => x - y); return a.length ? a[a.length >> 1] : 0; };
  function detect(g, corners) {
    const h = pageHeight(corners), H = homography(rect(h), corners), K = 1.6;
    const im = ink(warp(g, H, W * K, Math.round(h * K), 1 / K)), { w, h: hh, d } = im;
    let best = { n: 0, blocks: [] };
    for (const T of [.1, .16, .24, .34]) for (const holes of [0, 1]) {
      const m = new Uint8Array(w * hh);
      for (let i = 0; i < m.length; i++) m[i] = (d[i] > T) !== !!holes ? 1 : 0;
      const c = [];
      for (const o of components(m, w, hh)) {
        const bw = o.x1 - o.x0 + 1, bh = o.y1 - o.y0 + 1;
        if (bw < 13 || bh < 11 || bw > 90 || bh > 80 || bw / bh > 2.4 || bh / bw > 1.9) continue;
        const f = filled(o, w, bw, bh);
        if (f < .7 || (!holes && o.n / (bw * bh) > .68)) continue;
        const p = holes ? 2 : 0;
        c.push({ x: (o.x0 + o.x1 + 1) / 2 / K, y: (o.y0 + o.y1 + 1) / 2 / K, w: (bw + p) / K, h: (bh + p) / K });
      }
      const bl = grids(c), n = bl.reduce((s, b) => s + b.found, 0);
      if (n > best.n * 1.02) best = { n, blocks: bl };
    }
    return { h, blocks: number(best.blocks) };
  }
  function filled(o, w, bw, bh) {        // share of the box covered once holes are filled
    const out = new Uint8Array(bw * bh), st = []; let n = 0;
    const go = (x, y) => { const i = y * bw + x; if (!out[i] && o.lab[(y + o.y0) * w + x + o.x0] !== o.id) { out[i] = 1; n++; st.push(i); } };
    for (let x = 0; x < bw; x++) { go(x, 0); go(x, bh - 1); }
    for (let y = 0; y < bh; y++) { go(0, y); go(bw - 1, y); }
    while (st.length) { const i = st.pop(), x = i % bw, y = (i - x) / bw; if (x) go(x - 1, y); if (x < bw - 1) go(x + 1, y); if (y) go(x, y - 1); if (y < bh - 1) go(x, y + 1); }
    return 1 - n / (bw * bh);
  }
  function lines(v, tol) {               // cluster 1-D positions
    const s = [...v].sort((a, b) => a - b), r = [];
    for (const x of s) { const l = r[r.length - 1]; if (l && x - l.s / l.n < tol) { l.s += x; l.n++; } else r.push({ s: x, n: 1 }); }
    return r.map(l => ({ p: l.s / l.n, n: l.n }));
  }
  function grids(c) {
    let left = c, out = [];
    for (let round = 0; round < 3; round++) {
      let top = [];
      for (const a of left) { const s = left.filter(b => Math.abs(b.w / a.w - 1) < .2 && Math.abs(b.h / a.h - 1) < .2); if (s.length > top.length) top = s; }
      if (top.length < (round ? 20 : 8)) break;
      left = left.filter(b => !top.includes(b));
      const bw = med(top.map(b => b.w)), bh = med(top.map(b => b.h)), px = [], py = [];
      for (const a of top) {
        let nx = Infinity, ny = Infinity;
        for (const b of top) {
          const dx = b.x - a.x, dy = b.y - a.y;
          if (dx > bw * .8 && Math.abs(dy) < bh * .4) nx = Math.min(nx, dx);
          if (dy > bh * .8 && Math.abs(dx) < bw * .4) ny = Math.min(ny, dy);
        }
        if (nx < bw * 5) px.push(nx); if (ny < bh * 5) py.push(ny);
      }
      const PX = med(px), PY = med(py), par = top.map((_, i) => i), root = i => par[i] === i ? i : (par[i] = root(par[i]));
      if (!PX || !PY) continue;
      top.forEach((a, i) => top.forEach((b, j) => {
        if (j <= i) return; const dx = Math.abs(a.x - b.x), dy = Math.abs(a.y - b.y);
        if ((dy < bh * .4 && dx < PX * 1.45) || (dx < bw * .4 && dy < PY * 2.1)) par[root(i)] = root(j);
      }));
      const groups = {};
      top.forEach((a, i) => (groups[root(i)] ||= []).push(a));
      const cut = grp => {
        if (grp.length < 4) return;
        const X = lines(grp.map(b => b.x), bw * .5), Y = lines(grp.map(b => b.y), bh * .5);
        const xs = X.filter(l => l.n >= Math.max(2, Y.length * .4)).map(l => l.p), ys = Y.filter(l => l.n >= Math.max(1, xs.length * .4)).map(l => l.p);
        if (xs.length < 2 || ys.length < 2) return;
        // a wide gap between columns means a printed question number sits there
        const gx = med(xs.slice(1).map((x, i) => x - xs[i]));
        const k = xs.findIndex((x, i) => i && x - xs[i - 1] > gx * 1.35);
        if (k > 0) { const m = (xs[k] + xs[k - 1]) / 2; cut(grp.filter(b => b.x < m)); cut(grp.filter(b => b.x >= m)); return; }
        const off = []; let found = 0;
        ys.forEach(y => xs.forEach(x => {
          const b = grp.find(b => Math.abs(b.x - x) < bw * .5 && Math.abs(b.y - y) < bh * .5);
          if (b) found++;
          off.push(b ? +(b.x - x).toFixed(1) : 0, b ? +(b.y - y).toFixed(1) : 0);
        }));
        if (found < xs.length * ys.length * .6 || (round && (xs.length < 3 || ys.length < 3))) return;
        out.push({ xs, ys, bw, bh, off, found });
      };
      Object.values(groups).forEach(cut);
    }
    return out;
  }
  function number(bl) {                  // reading order, guessing which block is the student number
    bl.sort((a, b) => Math.abs(a.xs[0] - b.xs[0]) > a.bw * 2 ? a.xs[0] - b.xs[0] : a.ys[0] - b.ys[0]);
    const votes = {}; bl.forEach(b => votes[b.xs.length] = (votes[b.xs.length] || 0) + b.ys.length);
    const mode = +Object.keys(votes).filter(k => k <= 6).sort((a, b) => votes[b] - votes[a])[0];
    let idDone = false, q = 1;
    const ids = bl.filter(b => b.ys.length === 10 && b.xs.length !== mode);
    const idb = ids.sort((a, b) => a.ys[0] - b.ys[0])[0];
    return bl.map(b => {
      const o = { ...b, kind: 'q', dir: 'row', start: q, zero: 0 }; delete o.found;
      if (b === idb && !idDone) { o.kind = 'id'; idDone = true; o.start = 0; }
      else { if (b.xs.length > 6 && b.ys.length <= 6) o.dir = 'col'; q += o.dir === 'row' ? b.ys.length : b.xs.length; }
      return o;
    });
  }
  const centre = (b, r, c) => { const i = (r * b.xs.length + c) * 2; return [b.xs[c] + (b.off ? b.off[i] : 0), b.ys[r] + (b.off ? b.off[i + 1] : 0)]; };
  /* small picture of the blank sheet that later photos are aligned to */
  function refMap(g, corners, h) { return warp(g, homography(rect(h), corners), 500, Math.round(h / 2), 2); }
  function refInk(map) { return pyramid(ink(map)); }
  function pyramid(im) { const b = resize(im, 250); return { 500: im, 250: b, 125: resize(b, 125) }; }

  /* ---------- aligning a photo to the template ---------- */
  function ncc(A, ax, ay, B, bx, by, n, m) {
    let sa = 0, sb = 0, aa = 0, bb = 0, ab = 0; const a = A.d, b = B.d;
    const st = m >= 56 && n >= 56 ? 2 : 1;       // big patches: every other row is plenty and twice as fast
    for (let y = 0; y < m; y += st) {
      let i = (ay + y) * A.w + ax, j = (by + y) * B.w + bx;
      for (let x = 0; x < n; x++, i++, j++) { const p = a[i], q = b[j]; sa += p; sb += q; aa += p * p; bb += q * q; ab += p * q; }
    }
    const N = n * Math.ceil(m / st), va = aa - sa * sa / N, vb = bb - sb * sb / N;
    return va < 1e-6 * N || vb < 1e-6 * N ? -1 : (ab - sa * sb / N) / Math.sqrt(va * vb);
  }
  function shift(A, x, y, B, n, m, R, cx = 0, cy = 0) {
    let best = { s: -2, dx: 0, dy: 0 }; const map = {};
    for (let dy = cy - R; dy <= cy + R; dy++) for (let dx = cx - R; dx <= cx + R; dx++) {
      const X = x + dx, Y = y + dy; if (X < 0 || Y < 0 || X + n > B.w || Y + m > B.h) continue;
      const s = ncc(A, x, y, B, X, Y, n, m) - .0015 * Math.hypot(dx - cx, dy - cy); map[dx + ',' + dy] = s;
      if (s > best.s) best = { s, dx, dy };
    }
    const sub = (l, r) => l === undefined || r === undefined ? 0 : Math.max(-.5, Math.min(.5, (l - r) / (2 * (l + r - 2 * best.s) || 1)));
    const { dx, dy } = best;
    best.fx = dx + sub(map[(dx - 1) + ',' + dy], map[(dx + 1) + ',' + dy]);
    best.fy = dy + sub(map[dx + ',' + (dy - 1)], map[dx + ',' + (dy + 1)]);
    return best;
  }
  function patches(T, P, n, R, nx, ny, cx, cy) {
    const out = [];
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const x = Math.round((T.w - n) * i / (nx - 1)), y = Math.round((T.h - n) * j / (ny - 1));
      let s = 0; for (let v = 0; v < n; v += 2) for (let u = 0; u < n; u += 2) s += T.d[(y + v) * T.w + x + u];
      if (s / (n * n / 4) < .012) continue;             // nothing printed here
      const r = shift(T, x, y, P, n, n, R, cx, cy);
      if (r.s > .25) out.push({ x: x + n / 2, y: y + n / 2, dx: r.fx, dy: r.fy, s: r.s });
    }
    return out;
  }
  function robust(ps, tol, w, h) {       // homography from patches with outliers dropped
    if (ps.length < 5) return null;
    let use = ps, H = null;
    let seed = 7; const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647;
    let bestIn = [];
    for (let k = 0; k < 250; k++) {      // affine consensus
      const a = [0, 0, 0].map(() => ps[Math.floor(rnd() * ps.length)]);
      const D = area(a.map(p => [p.x, p.y])); if (D < w * h * .02) continue;
      const M = a.map(p => [p.x, p.y, 1]), u = solve(M.map(r => [...r]), a.map(p => p.x + p.dx)), v = solve(M.map(r => [...r]), a.map(p => p.y + p.dy));
      if (!u || !v || Math.abs(u[0] - 1) > .15 || Math.abs(v[1] - 1) > .15 || Math.abs(u[1]) > .15 || Math.abs(v[0]) > .15) continue;
      const inl = ps.filter(p => Math.hypot(u[0] * p.x + u[1] * p.y + u[2] - p.x - p.dx, v[0] * p.x + v[1] * p.y + v[2] - p.y - p.dy) < tol);
      if (inl.length > bestIn.length) bestIn = inl;
    }
    if (bestIn.length < 4) return null;
    use = bestIn;
    // pull gently towards the current position so few patches cannot fold the page
    const cs = [[0, 0], [w, 0], [w, h], [0, h]];
    const mx = med(use.map(p => p.dx)), my = med(use.map(p => p.dy));
    for (let k = 0; k < 2; k++) {
      H = homography([...use.map(p => [p.x, p.y]), ...cs], [...use.map(p => [p.x + p.dx, p.y + p.dy]), ...cs.map(c => [c[0] + mx, c[1] + my])], [...use.map(p => p.s), ...cs.map(() => .01)]);
      if (!H) return null;
      const n = ps.filter(p => { const q = apply(H, p.x, p.y); return Math.hypot(q[0] - p.x - p.dx, q[1] - p.y - p.dy) < tol; });
      if (n.length >= 4) use = n;
    }
    return H;
  }
  const mul = (A, B) => [0, 1, 2].flatMap(r => [0, 1, 2].map(c => A[r * 3] * B[c] + A[r * 3 + 1] * B[3 + c] + A[r * 3 + 2] * B[6 + c]));
  /* returns H (template -> photo), score (1 or more: trust it), and leftover local shifts for curled paper */
  function align(ref, h, g, corners, blocks, turn) {
    const at = (H, w) => ink(warp(g, H, w, Math.round(h * w / W), W / w));
    let best = null;
    for (let r = 0; r < 4; r++) {
      if (turn !== undefined && r !== turn) continue;   // live camera: keep the way round that worked last time
      const H = homography(rect(h), [0, 1, 2, 3].map(i => corners[(i + r) % 4]));
      const P = pyramid(at(H, 500)), T = ref[125], p = P[125], mx = 9;
      const s = shift(T, mx, mx, p, T.w - 2 * mx, Math.min(T.h, p.h) - 2 * mx, mx);
      if (!best || s.s > best.s.s) best = { s, H, P, r };
    }
    const way = best.r; let { H, P } = best, c = [best.s.dx, best.s.dy];
    for (const [w, n, R, nx, ny, tol] of [[125, 40, 4, 4, 6, 1.6], [250, 44, 5, 6, 9, 1.6], [500, 56, 5, 8, 11, 1.8]]) {
      const T = ref[w], p = P[w], D = robust(patches(T, p, n, R, nx, ny, c[0], c[1]), tol, T.w, T.h);
      const k = W / w;
      let M = D ? [D[0], D[1], D[2] * k, D[3], D[4], D[5] * k, D[6] / k, D[7] / k, 1] : [1, 0, c[0] * k, 0, 1, c[1] * k, 0, 0, 1];
      H = mul(H, M); P = pyramid(at(H, 500)); c = [0, 0];
    }
    const loc = patches(ref[500], P[500], 60, 5, 8, 11, 0, 0).filter(p => p.s > .45 && Math.hypot(p.dx, p.dy) < 5.5);
    const near = (T, p, n, R) => {        // agreement of every printed patch, good or bad
      const o = [];
      for (let j = 0; j < 12; j++) for (let i = 0; i < 8; i++) {
        const x = Math.round((T.w - n) * i / 7), y = Math.round((T.h - n) * j / 11);
        let s = 0; for (let v = 0; v < n; v += 2) for (let u = 0; u < n; u += 2) s += T.d[(y + v) * T.w + x + u];
        if (s / (n * n / 4) >= .012) o.push(shift(T, x, y, p, n, n, R).s);
      }
      return o;
    };
    const L = loc.map(p => ({ x: p.x * 2, y: p.y * 2, dx: p.dx * 2, dy: p.dy * 2, s: p.s }));
    const o = near(ref[500], P[500], 60, 4), page = o.length ? o.filter(s => s > .4).length / o.length : 0;
    let hit = 0, all = 0;                 // printed outlines must sit where the template says
    for (const b of blocks) for (let r = 0; r < b.ys.length; r++) for (let c = 0; c < b.xs.length; c++) {
      const [x, y] = centre(b, r, c), s = localShift(L, x, y), n = Math.round(b.bw * .75), m = Math.round(b.bh * .75);
      const X = Math.round(x / 2 - n / 2), Y = Math.round(y / 2 - m / 2), X2 = Math.round((x + s[0]) / 2 - n / 2), Y2 = Math.round((y + s[1]) / 2 - m / 2), T = ref[500], p = P[500];
      if (X < 1 || Y < 1 || X2 < 1 || Y2 < 1 || X + n >= T.w - 1 || X2 + n >= T.w - 1 || Y + m >= T.h - 1 || Y2 + m >= p.h - 1) { all++; continue; }
      const v = shift(T, X, Y, p, n, m, 1, X2 - X, Y2 - Y).s; all++; if (v > .35) hit++;
    }
    const rings = all ? hit / all : 0;
    return { H, turn: way, score: Math.min(page / .58, rings / .68), page, rings, local: L };
  }
  function localShift(L, x, y) {
    let sw = .15, sx = 0, sy = 0;
    for (const p of L) { const w = p.s * Math.exp(-((p.x - x) ** 2 + (p.y - y) ** 2) / (2 * 95 * 95)); sw += w; sx += w * p.dx; sy += w * p.dy; }
    return [sx / sw, sy / sw];
  }

  /* ---------- reading marks ---------- */
  function levels(im, blocks, L) {       // mean ink inside every bubble
    return blocks.map(b => {
      const v = [], rx = b.bw * .4, ry = b.bh * .4;
      for (let r = 0; r < b.ys.length; r++) for (let c = 0; c < b.xs.length; c++) {
        let [x, y] = centre(b, r, c);
        if (L) { const s = localShift(L, x, y); x += s[0]; y += s[1]; }
        let t = 0, n = 0;
        for (let j = Math.ceil(y - ry); j <= y + ry; j++) for (let i = Math.ceil(x - rx); i <= x + rx; i++) {
          if (((i + .5 - x) / rx) ** 2 + ((j + .5 - y) / ry) ** 2 > 1 || i < 0 || j < 0 || i >= im.w || j >= im.h) continue;
          t += im.d[j * im.w + i]; n++;
        }
        v.push(n ? t / n : 0);
      }
      return v;
    });
  }
  function base(g, corners, h, blocks) { // ink the blank sheet already has (printed letters)
    return levels(ink(warp(g, homography(rect(h), corners), W, h)), blocks, null).map(v => { const m = med(v); return v.map(x => +Math.min(x, m + .12).toFixed(3)); });
  }
  /* full read. sens: -1 strict .. 1 sensitive */
  function read(g, tpl, corners, sens = 0, alts = [], turn) {
    let a = align(tpl.ref, tpl.h, g, corners, tpl.blocks, turn);
    if (a.score < 1.05) for (const c of alts) { const b = align(tpl.ref, tpl.h, g, c, tpl.blocks); if (b.score > a.score + .02) a = b; if (a.score > 1.1) break; }
    const flat = warp(g, a.H, W, tpl.h), lv = levels(ink(flat), tpl.blocks, a.local);
    const all = [];
    const v = lv.map((l, i) => { const e = l.map((x, k) => x - tpl.base[i][k]), m = med(e); const r = e.map(x => x - m); all.push(...r); return r; });
    // threshold between empty and marked, from this sheet's own spread
    const s = [...all].sort((x, y) => x - y), lo = s[Math.floor(s.length * .5)], hi = med(s.filter(x => x > .14));
    const T = Math.max(.1, Math.min(.26, hi ? lo + (hi - lo) * .42 : .16)) * (1 - .4 * sens);
    const q = [], id = [];
    tpl.blocks.forEach((b, i) => {
      const R = b.ys.length, C = b.xs.length, row = b.kind === 'q' && b.dir === 'row';
      const items = row ? R : C, opts = row ? C : R;
      const list = [];
      for (let k = 0; k < items; k++) {
        const x = Array.from({ length: opts }, (_, o) => v[i][row ? k * C + o : o * C + k]);
        list.push(judge(x, T));
      }
      if (b.kind === 'q') list.forEach((j, k) => q.push({ n: b.start + k, opts, ...j }));
      else id.push(...list.map(j => ({ ...j, digit: j.a.length === 1 ? (j.a[0] + b.zero) % 10 : null })));
    });
    q.sort((x, y) => x.n - y.n);
    return { q, id, H: a.H, turn: a.turn, score: a.score, page: a.page, rings: a.rings, flat, local: a.local, T, v };
  }
  /* a: chosen options; flag: '' | 'blank' | 'multi' | 'faint' | 'erased' */
  function judge(x, T) {
    const o = x.map((v, i) => [v, i]).sort((p, q) => q[0] - p[0]), [t, i] = o[0], s = o[1] ? o[1][0] : 0;
    if (t < T) return t > T * .6 && t - s > T * .3 ? { a: [i], flag: 'faint' } : { a: [], flag: 'blank' };
    if (s < T * .85) return { a: [i], flag: t < T * 1.2 ? 'faint' : '' };
    if (s < t * .55) return { a: [i], flag: 'erased' };
    return { a: o.filter(p => p[0] >= Math.max(T * .85, t * .55)).map(p => p[1]).sort((p, q) => p - q), flag: 'multi' };
  }
  return { W, gray, resize, findPage, findMarks, findEdges, frame, order, detect, pageHeight, refMap, refInk, base, read, centre, warp, homography, rect, apply, localShift, ink };
})();
if (typeof module !== 'undefined') module.exports = OMR;
