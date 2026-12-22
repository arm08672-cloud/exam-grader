/* Reads camera frames off the main thread. In: {tpl} once, then {w,h,buf}. Out: {state:'none'|'move'|'read',...} */
importScripts('omr.js');
let tpl = null, prev = null, turn;
onmessage = ({ data: m }) => {
  if (m.tpl) { tpl = m.tpl; prev = null; turn = undefined; return; }
  try {
    const g = OMR.gray({ width: m.w, height: m.h, data: new Uint8ClampedArray(m.buf) });
    const marks = OMR.findMarks(g), e = marks ? null : OMR.findEdges(g);
    if (!marks && !e.ok) { prev = null; return postMessage({ state: 'none' }); }
    const pts = marks || e.corners, moved = prev ? Math.max(...pts.map((p, i) => Math.hypot(p[0] - prev[i][0], p[1] - prev[i][1]))) / Math.min(g.w, g.h) : 1;
    prev = pts;
    if (moved > .015) return postMessage({ state: 'move', pts });
    const r = OMR.read(g, tpl, marks ? OMR.frame(marks) : pts, 0, [], turn);
    turn = r.score >= 1 ? r.turn : undefined; delete r.v;
    postMessage({ state: 'read', pts, r }, [r.flat.d.buffer]);
  } catch (err) { postMessage({ state: 'none', err: String(err) }); }
};
