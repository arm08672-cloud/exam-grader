/* Item analysis with a high group (H) and a low group (L) of k students each:
     p = (H + L) / 2k      r = (H - L) / k
   k is 27% of the students, or half of them when there are fewer than 40.
   Students are ranked by score; equal scores keep the order given (the app sends them by student number). */
const Items = (() => {
  function run(scores, right, n) {       // scores[s], right[s][i] boolean or null when the item has no key
    const N = scores.length, share = N < 40 ? .5 : .27, k = Math.max(1, share === .5 ? Math.floor(N / 2) : Math.round(N * .27));
    const rank = scores.map((_, i) => i).sort((a, b) => scores[b] - scores[a] || a - b), hi = rank.slice(0, k), lo = rank.slice(-k), items = [];
    for (let i = 0; i < n; i++) {
      if (!N || right[0][i] === null) { items.push(null); continue; }
      const c = right.filter(r => r[i]).length, h = hi.filter(s => right[s][i]).length, l = lo.filter(s => right[s][i]).length;
      const p = Math.round((N < 4 ? c / N : (h + l) / (2 * k)) * 100) / 100, r = N < 4 ? null : Math.round((h - l) / k * 100) / 100 + 0;
      items.push({ p, r, h, l, R: h + l, c, level: p > .8 ? 'ง่ายมาก' : p > .6 ? 'ค่อนข้างง่าย' : p >= .4 ? 'ปานกลาง' : p >= .2 ? 'ค่อนข้างยาก' : 'ยากมาก',
        power: r === null ? '–' : r >= .4 ? 'ดีมาก' : r >= .3 ? 'ดี' : r >= .2 ? 'พอใช้' : r >= 0 ? 'ต่ำ' : 'ติดลบ', good: r !== null && p >= .2 && p <= .8 && r >= .2,
        verdict: r === null ? '–' : r < 0 ? 'ตรวจเฉลย' : p >= .2 && p <= .8 && r >= .2 ? 'ใช้ได้' : 'ปรับปรุง' });
    }
    return { items, k, share, N };
  }
  return { run };
})();
if (typeof module !== 'undefined') module.exports = Items;
