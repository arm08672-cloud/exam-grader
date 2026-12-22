/* Item analysis. p = share of all students who got the item right.
   r = share right in the top group minus share right in the bottom group (27%, or half when under 40 students).
   Students tied on the cut-off share the remaining places, so the order of the list never changes a result. */
const Items = (() => {
  function run(scores, right, n) {       // scores[s], right[s][i] boolean or null when the item has no key
    const N = scores.length, share = N < 40 ? .5 : .27, k = Math.max(1, share === .5 ? Math.floor(N / 2) : Math.round(N * .27));
    const weights = dir => {
      const w = Array(N).fill(0); let left = k;
      for (const v of [...new Set(scores)].sort((a, b) => dir * (a - b))) { const g = scores.flatMap((s, i) => s === v ? [i] : []), t = Math.min(1, left / g.length); g.forEach(i => w[i] = t); left -= g.length * t; if (left <= 1e-9) break; }
      return w;
    };
    const hi = weights(-1), lo = weights(1), items = [];
    for (let i = 0; i < n; i++) {
      if (!N || right[0][i] === null) { items.push(null); continue; }
      let c = 0, h = 0, l = 0; right.forEach((r, s) => { if (r[i]) { c++; h += hi[s]; l += lo[s]; } });
      const p = Math.round(c / N * 100) / 100, r = N < 4 ? null : Math.round((h - l) / k * 100) / 100 + 0;
      items.push({ p, r, h, l, level: p > .8 ? 'ง่ายมาก' : p > .6 ? 'ค่อนข้างง่าย' : p >= .4 ? 'ปานกลาง' : p >= .2 ? 'ค่อนข้างยาก' : 'ยากมาก',
        power: r === null ? '–' : r >= .4 ? 'ดีมาก' : r >= .3 ? 'ดี' : r >= .2 ? 'พอใช้' : r >= 0 ? 'ต่ำ' : 'ติดลบ',
        verdict: r === null ? '–' : r < 0 ? 'ตรวจเฉลย' : p >= .2 && p <= .8 && r >= .2 ? 'ใช้ได้' : 'ปรับปรุง' });
    }
    return { items, k, share, N };
  }
  return { run };
})();
if (typeof module !== 'undefined') module.exports = Items;
