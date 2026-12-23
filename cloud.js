/* Firebase storage for the public website: Google sign-in, one private area per teacher.
   Gives app.js the same collection().doc() shape as the Claude database. Not used inside Claude. */
window.Cloud = (() => {
  const V = 'https://www.gstatic.com/firebasejs/11.10.0/firebase-';
  let A, F, auth, fs, app;
  /* resolves {user, collection} when signed in, {user: null} when not; throws when Firebase cannot load */
  async function start() {
    let a; [a, A, F] = await Promise.all(['app', 'auth', 'firestore'].map(m => import(V + m + '.js')));
    app = a.initializeApp(window.FIREBASE_CONFIG); auth = A.getAuth(app);
    try { fs = F.initializeFirestore(app, { localCache: F.persistentLocalCache({ tabManager: F.persistentMultipleTabManager() }) }); } catch { fs = F.getFirestore(app); }
    const user = await new Promise((ok, no) => { const off = A.onAuthStateChanged(auth, u => { off(); ok(u); }, no); });
    return { user, collection: user && (name => collection(F.collection(fs, 'users', user.uid, name), name)), school: user && school(user) };
  }
  /* Firestore has no nested arrays, so whole documents travel as JSON; results stay a map so two devices can add at once */
  function collection(ref, name) {
    const raw = name === 'results';
    return {
      doc: id => { const d = F.doc(ref, id); const open = s => s.exists() ? (raw ? s.data() : JSON.parse(s.data().json)) : null;
        return {
          /* a copy already on this device with the wanted stamp costs no read */
          load: async t => { try { const v = open(await F.getDocFromCache(d)); if (v && v.t === t) return v; } catch { } return open(await F.getDoc(d)); },
          set: o => F.setDoc(d, raw ? o : { json: JSON.stringify(o) }), update: o => F.setDoc(d, o, { merge: true }), delete: () => F.deleteDoc(d) }; },
      loadAll: async () => (await F.getDocs(ref)).docs.map(d => [d.id, JSON.parse(d.data().json)]),
      onSnapshot: (ok, no) => F.onSnapshot(ref, { includeMetadataChanges: true }, s => ok({ metadata: s.metadata, docs: s.docs.map(d => ({ id: d.id, data: () => { const v = d.data(); return raw ? v : JSON.parse(v.json); } })) }), no)
    };
  }
  /* the student list everyone shares. The database rules decide who may do what; this only finds out, so no address is written here */
  function school(user) {
    const col = n => F.collection(fs, 'school', 'main', n), list = col('teachers'), KEY = 'omr-role-' + user.uid, denied = e => { if (e?.code !== 'permission-denied') throw e; };
    return {
      email: user.email, collection: n => collection(col(n), n),
      async role() {                       // {role: 'admin' | 'teacher' | 'none', teachers}
        let role = 'none', teachers = [];
        try {
          const all = await F.getDocsFromServer(list).catch(denied);
          if (all) { role = 'admin'; teachers = all.docs.map(d => d.id).sort(); } else if (await F.getDocFromServer(F.doc(col('roomindex'), 'all')).catch(denied)) role = 'teacher';
          try { localStorage.setItem(KEY, role); } catch { }
        } catch (e) { console.error(e); try { role = localStorage.getItem(KEY) || 'none'; } catch { } }   // offline: as last time
        return { role, teachers };
      },
      allow: m => F.setDoc(F.doc(list, m), { t: Date.now() }), deny: m => F.deleteDoc(F.doc(list, m))
    };
  }
  async function signIn() { const p = new A.GoogleAuthProvider(); p.setCustomParameters({ prompt: 'select_account' }); await A.signInWithPopup(auth, p); }
  async function signOut() { await F.waitForPendingWrites(fs); await A.signOut(auth); await F.terminate(fs); await F.clearIndexedDbPersistence(fs).catch(() => { }); }
  /* Google Sheets. The drive.file scope reaches only files this app made, nothing else in the teacher's Drive. */
  const SCOPE = 'https://www.googleapis.com/auth/drive.file', API = 'https://sheets.googleapis.com/v4/spreadsheets'; let key = null;
  async function drive() {
    if (key && key.until > Date.now()) return;
    const p = new A.GoogleAuthProvider(); p.addScope(SCOPE); if (auth.currentUser?.email) p.setCustomParameters({ login_hint: auth.currentUser.email });
    const r = await A.reauthenticateWithPopup(auth.currentUser, p); key = { t: A.GoogleAuthProvider.credentialFromResult(r).accessToken, until: Date.now() + 50 * 60000 };
  }
  async function call(url, body) {
    const r = await fetch(url, { method: 'POST', headers: { Authorization: 'Bearer ' + key.t, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    if (r.ok) return r.json();
    const t = await r.text(), e = Error('Sheets ' + r.status + ' ' + t.slice(0, 300)); if (r.status === 401 || r.status === 403) key = null;
    e.code = r.status === 404 ? 'gone' : /SERVICE_DISABLED|has not been used/.test(t) ? 'api-off' : r.status === 401 || /insufficient|SCOPE/i.test(t) ? 'no-scope' : 'sheets'; throw e;
  }
  /* cells are typed, so a name starting with = stays text and 00101 keeps its zeros */
  const cells = rows => rows.map((r, i) => ({ values: r.map(v => ({ userEnteredValue: typeof v === 'number' ? { numberValue: v } : { stringValue: String(v ?? '') }, ...(i ? {} : { userEnteredFormat: { textFormat: { bold: true } } }) })) }));
  async function sheet(title, tabs, id) {
    const size = t => ({ rowCount: t.rows.length + 20, columnCount: Math.max(...t.rows.map(r => r.length)) + 2, frozenRowCount: 1 });
    if (id) try {                          // same file again: replace the contents of our three tabs
      await call(`${API}/${encodeURIComponent(id)}:batchUpdate`, { requests: tabs.flatMap((t, i) => [{ updateSheetProperties: { properties: { sheetId: i + 1, gridProperties: size(t) }, fields: 'gridProperties(rowCount,columnCount,frozenRowCount)' } }, { updateCells: { range: { sheetId: i + 1 }, fields: 'userEnteredValue' } }, { updateCells: { start: { sheetId: i + 1, rowIndex: 0, columnIndex: 0 }, rows: cells(t.rows), fields: 'userEnteredValue,userEnteredFormat.textFormat.bold' } }]) });
      return id;
    } catch (e) { if (e.code !== 'gone' && !/No grid with id/i.test(e.message)) throw e; }   // deleted, or a tab was removed: make a new file
    const r = await call(API, { properties: { title, locale: 'th_TH', timeZone: 'Asia/Bangkok' }, sheets: tabs.map((t, i) => ({ properties: { sheetId: i + 1, title: t.name, gridProperties: size(t) }, data: [{ startRow: 0, startColumn: 0, rowData: cells(t.rows), columnMetadata: t.w.map(w => ({ pixelSize: w * 8 })) }] })) });
    return r.spreadsheetId;
  }
  return { start, signIn, signOut, drive, sheet };
})();
