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
    return { user, collection: user && (name => collection(user.uid, name)) };
  }
  /* Firestore has no nested arrays, so whole documents travel as JSON; results stay a map so two devices can add at once */
  function collection(uid, name) {
    const ref = F.collection(fs, 'users', uid, name), raw = name === 'results';
    return {
      doc: id => { const d = F.doc(ref, id); return { set: o => F.setDoc(d, raw ? o : { json: JSON.stringify(o) }), update: o => F.setDoc(d, o, { merge: true }), delete: () => F.deleteDoc(d) }; },
      onSnapshot: (ok, no) => F.onSnapshot(ref, { includeMetadataChanges: true }, s => ok({ metadata: s.metadata, docs: s.docs.map(d => ({ id: d.id, data: () => { const v = d.data(); return raw ? v : JSON.parse(v.json); } })) }), no)
    };
  }
  async function signIn() { const p = new A.GoogleAuthProvider(); p.setCustomParameters({ prompt: 'select_account' }); await A.signInWithPopup(auth, p); }
  async function signOut() { await F.waitForPendingWrites(fs); await A.signOut(auth); await F.terminate(fs); await F.clearIndexedDbPersistence(fs).catch(() => { }); }
  return { start, signIn, signOut };
})();
