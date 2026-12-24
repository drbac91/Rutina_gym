/* ==========================================================================
   cloud.js — Login con Google y sincronización con Firestore
   --------------------------------------------------------------------------
   Es lo ÚNICO que habla con Firebase. Si Firebase no está disponible (sin
   SDK, sin config, abierto con file://) la app sigue funcionando solo local.

   Modelo en la nube (por usuario):
     users/{uid}/routine/main        → { routine, weightUnit, updatedAt }
     users/{uid}/sessions/{id}       → la sesión + updatedAt

   Cómo sincroniza:
   - localStorage sigue siendo la copia local que usa la app (rápida y offline).
   - Cada cambio local se compara con lo último subido (por "hash") y se suben
     solo los documentos que cambiaron (con un pequeño retraso para agrupar).
   - Los cambios que llegan de la nube se aplican si son más nuevos
     (gana el cambio más reciente de cada documento).
   - Lo que se borra en un lado se borra en el otro.
   ========================================================================== */
(function (global) {
  'use strict';
  const S = global.Store;

  const OWNER_KEY = 'gymapp.owner';      // uid dueño de los datos locales
  const PUSHED_KEY = 'gymapp.pushed';    // { clave: hash } de lo ya subido
  const SKIP_KEY = 'gymapp.skipLogin';   // eligió "usar sin cuenta"
  const SIGNED_KEY = 'gymapp.signedIn';  // la última vez quedó con la sesión iniciada
  const SLOW_MS = 10000;                 // sin respuesta de la cuenta en este tiempo: se avisa
  const PUSH_DELAY = 1200;               // ms de espera para agrupar cambios

  const Cloud = {
    available: false,       // hay Firebase y config
    user: null,             // { uid, email, name } si inició sesión
    status: 'off',          // off | syncing | synced | offline | error
    lastError: '',
    deniedReason: '',                        // 'network': no se pudo verificar la cuenta
    checking: false,        // todavía no se sabe si hay sesión iniciada (con mala señal puede tardar)
    slow: false,            // checking hace más de SLOW_MS
    skipped: false,
    deniedEmail: '',        // cuenta que entró pero no está habilitada en la nube (se cerró su sesión)
    onChange: null,         // la UI se entera de cambios de login/estado
    onRemote: null,         // la UI se entera de datos nuevos de la nube
    confirm: (msg) => global.confirm(msg),
  };

  let auth = null, db = null, uid = null;
  let unsubs = [];
  let pushed = {};                         // lo CONFIRMADO por la nube: 'routine' y 's:<id>' ('?' enviado sin confirmar, 'del' borrado sin confirmar)
  let inflight = {};                       // lo enviado en esta ejecución y todavía sin respuesta (para no mandarlo dos veces)
  let remoteIds = new Set();               // sesiones que existen en la nube
  let remoteDocs = new Map();              // id → última versión vista en la nube (para el freno de subida masiva)
  let remoteRoutine = null, routineExists = false;
  let serverSeen = { routine: false, sessions: false };
  let reconciled = false;                  // ya se hizo la primera conciliación con el servidor
  let pushTimer = null, hasPending = false, hadError = false;

  /* ---------- utilidades ---------- */

  /** Hash corto de un texto (para saber si algo cambió desde la última subida). */
  function hash(str) {
    let h = 5381;
    for (let i = 0; i < str.length; i++) h = ((h << 5) + h + str.charCodeAt(i)) | 0;
    return (h >>> 0).toString(36) + str.length.toString(36);
  }
  /** Huella del documento de rutina. Los comentarios por ejercicio entran SOLO si hay alguno:
   *  así, para quien no tiene comentarios la huella es idéntica a la de versiones anteriores
   *  y un dispositivo recién actualizado no cree que su rutina cambió (y no pisa la de la nube). */
  /** Texto canónico: claves ordenadas, sin campos vacíos (null, false, ''), textos en NFC.
   *  Así dos versiones con el mismo CONTENIDO dan la misma huella aunque los campos
   *  estén en otro orden o falte un campo opcional. */
  function canon(v) {
    if (Array.isArray(v)) return '[' + v.map(canon).join(',') + ']';
    if (v && typeof v === 'object') {
      return '{' + Object.keys(v).sort()
        .filter((k) => v[k] != null && v[k] !== false && v[k] !== '')
        .map((k) => JSON.stringify(k) + ':' + canon(v[k])).join(',') + '}';
    }
    return typeof v === 'string' ? JSON.stringify(v.normalize('NFC')) : JSON.stringify(v);
  }
  /** Huella del documento de rutina (comentarios incluidos si hay alguno). */
  const routineDocHash = (routine, weightUnit, comments, bodyweights, aliases) => {
    const doc = { routine: S.canonRoutine(routine), weightUnit: weightUnit || 'kg' };
    if (comments && Object.keys(comments).length) doc.exerciseComments = S.normComments(comments);
    const bw = S.normBodyweights(bodyweights);          // peso corporal: solo si hay registros
    if (bw.length) doc.bodyweights = bw;
    const al = S.normAliases(aliases);                  // ejercicios unidos: solo si hay alguno
    if (Object.keys(al).length) doc.exerciseAliases = al;
    return hash(canon(doc));
  };
  const routineHash = () => routineDocHash(S.state.routine, S.state.weightUnit, S.state.exerciseComments, S.state.bodyweights, S.state.exerciseAliases);
  /** Huella de una sesión (sin updatedAt, que es solo la marca de tiempo de la subida). */
  const sessionHash = (s) => hash(canon(S.canonSession(s)));

  /* Huellas de la versión anterior (texto crudo, sensible al orden). Solo se usan UNA vez,
     en la transición, para saber qué estaba realmente sincronizado. */
  const HASH_VERSION = '2';
  const HASHV_KEY = 'gymapp.hashv';
  const oldSessionHash = (s) => { const { updatedAt, ...rest } = s; return hash(JSON.stringify(rest)); };
  const oldRoutineHash = () => {
    const doc = { routine: S.state.routine, weightUnit: S.state.weightUnit };
    const c = S.state.exerciseComments;
    if (c && Object.keys(c).length) doc.exerciseComments = c;
    return hash(JSON.stringify(doc));
  };
  /** Documentos cuya huella vieja no coincidía al pasar a la nueva: se resuelven al ver la nube. */
  let transitional = new Set();

  /** Antes de reemplazar algo de acá por lo de la nube queda una copia que se ve en Opciones (una por tanda). */
  let copied = false;
  const keepCopy = () => { if (!copied) { copied = true; S.backup('nube'); } };

  /* El documento de rutina junta cuatro cosas. `pushed.base` guarda cómo estaba cada una la última vez que este
     dispositivo y la nube coincidieron: así se sabe quién cambió qué y anotar el peso no pisa una rutina nueva. */
  const splitDoc = (d) => ({
    routine: hash(canon({ r: S.canonRoutine(d.routine), u: d.weightUnit || 'kg' })),
    exerciseComments: S.normComments(d.exerciseComments || {}),
    bodyweights: Object.fromEntries(S.normBodyweights(d.bodyweights).map((x) => [x.date, x.kg])),
    exerciseAliases: S.normAliases(d.exerciseAliases || {}),
  });
  const same = (a, b) => canon(a === undefined ? null : a) === canon(b === undefined ? null : b);
  /** El documento de la nube, con lo local en los campos que una versión vieja no mandaba. */
  const withLocal = (data) => {
    const st = S.state, out = { ...data };
    ['exerciseComments', 'bodyweights', 'exerciseAliases'].forEach((f) => { if (out[f] === undefined) out[f] = st[f]; });
    return out;
  };
  const docHashOf = (d) => routineDocHash(d.routine, d.weightUnit, d.exerciseComments, d.bodyweights, d.exerciseAliases);
  /** Por clave: lo que cambió acá manda; en lo demás vale lo de la nube (incluidos los borrados). */
  const merge3 = (base, local, remote) => {
    const out = {};
    new Set([...Object.keys(local), ...Object.keys(remote)]).forEach((k) => {
      const v = same(local[k], base[k]) ? remote[k] : local[k];
      if (v !== undefined) out[k] = v;
    });
    return out;
  };

  /** Firma de una rutina ignorando los ids (para detectar la rutina de fábrica). */
  const sig = (r) => JSON.stringify(r.days.map((d) => [d.name, d.exercises.map((e) => [e.name, e.sets, e.reps, e.targetWeight, e.notes])])).normalize('NFC');

  const store = {
    get: (k) => { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set: (k, v) => { try { localStorage.setItem(k, v); } catch (e) { /* nada */ } },
    del: (k) => { try { localStorage.removeItem(k); } catch (e) { /* nada */ } },
  };
  const loadPushed = () => { try { return JSON.parse(store.get(PUSHED_KEY)) || {}; } catch (e) { return {}; } };
  const savePushed = () => { if (S.isActive()) store.set(PUSHED_KEY, JSON.stringify(pushed)); };   // la pestaña en pausa no escribe

  // Un borrado se anota en el momento: sin señal todavía no hay conciliación y, al reabrir, la nube lo devolvía.
  S.onDelete = (id) => {
    const k = 's:' + id, p = uid ? pushed : loadPushed();
    if (!p[k]) return;
    p[k] = 'del';
    delete inflight[k];
    if (S.isActive()) store.set(PUSHED_KEY, JSON.stringify(p));
  };

  const base = () => db.collection('users').doc(uid);
  const routineRef = () => base().collection('routine').doc('main');
  const sessionRef = (id) => base().collection('sessions').doc(id);

  const notify = () => { if (Cloud.onChange) Cloud.onChange(); };
  const notifyRemote = () => { if (Cloud.onRemote) Cloud.onRemote(); };

  function refreshStatus() {
    let s = 'off';
    if (Cloud.user) {
      s = hadError ? 'error'
        : !navigator.onLine ? 'offline'
        : (hasPending || !reconciled) ? 'syncing' : 'synced';
    }
    if (s !== Cloud.status) { Cloud.status = s; notify(); }
  }

  /* ---------- inicio ---------- */

  /** ¿La última vez quedó con la sesión iniciada? Entonces se muestran sus datos sin esperar a la nube. */
  Cloud.remembered = () => store.get(SIGNED_KEY) === '1';
  /** ¿Los datos de este dispositivo son de una cuenta? */
  Cloud.hasOwner = () => !!store.get(OWNER_KEY);

  /** Devuelve una promesa que se resuelve cuando se sabe si hay sesión iniciada. */
  Cloud.init = function () {
    return new Promise((resolve) => {
      const fb = global.firebase, cfg = global.FIREBASE_CONFIG;
      if (!fb || !cfg || !cfg.apiKey || !/^https?:$/.test(location.protocol)) { resolve(); return; }
      try {
        fb.initializeApp(cfg);
        auth = fb.auth();
        db = fb.firestore();
        // Caché offline de Firestore; si el navegador no la soporta, igual funciona.
        Promise.resolve(db.enablePersistence({ synchronizeTabs: true })).catch(() => {});
        Cloud.available = true;
        Cloud.checking = true;
      } catch (e) {
        console.warn('Firebase no se pudo iniciar:', e);
        resolve();
        return;
      }
      Cloud.skipped = store.get(SKIP_KEY) === '1';

      setTimeout(() => { if (Cloud.checking) { Cloud.slow = true; notify(); } }, SLOW_MS);
      let first = true;
      auth.onAuthStateChanged(async (user) => {
        try {
          if (user) await startSync(user); else { store.del(SIGNED_KEY); stopSync(); }
        } catch (e) {
          console.error(e);
          Cloud.lastError = e.message || String(e);
          hadError = true;
          refreshStatus();
        }
        Cloud.checking = Cloud.slow = false;
        if (first) { first = false; resolve(); }
        notify();
      });

      global.addEventListener('online', () => { refreshStatus(); schedulePush(); });
      global.addEventListener('offline', refreshStatus);
      // Al ocultar la app (cambiar de app, bloquear) se sube lo pendiente ya mismo.
      document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') pushDiff(); });
    });
  };

  Cloud.signIn = async function () {
    const provider = new global.firebase.auth.GoogleAuthProvider();
    provider.setCustomParameters({ prompt: 'select_account' });
    try {
      await auth.signInWithPopup(provider);
    } catch (e) {
      if (e.code === 'auth/popup-blocked' || e.code === 'auth/operation-not-supported-in-this-environment') {
        await auth.signInWithRedirect(provider);          // plan B si el navegador bloquea el popup
        return;
      }
      if (e.code === 'auth/popup-closed-by-user' || e.code === 'auth/cancelled-popup-request') return;
      throw e;
    }
  };

  Cloud.signOut = async function () {
    pushDiff();                                           // intenta subir lo pendiente antes de salir
    await auth.signOut();
  };

  /** ¿Hay algo en este dispositivo que la nube todavía no confirmó? */
  function unsynced() {
    const p = loadPushed();
    const ids = new Set(S.state.sessions.map((s) => 's:' + s.id));
    return p.routine !== routineHash()
      || S.state.sessions.some((s) => p['s:' + s.id] !== sessionHash(s))
      || Object.keys(p).some((k) => k.startsWith('s:') && !ids.has(k));
  }

  Cloud.skip = async function () {
    // Los datos de este dispositivo son de una cuenta que cerró sesión: sin cuenta no se muestran.
    // Siguen en la nube y en una copia automática que solo esa cuenta puede recuperar (listBackups).
    if (store.get(OWNER_KEY)) {
      if (!Cloud.confirm((unsynced() ? 'Hay cambios que no llegaron a la nube. Para subirlos, cancelá y entrá con tu cuenta.\n\n' : '')
        + 'Si seguís sin cuenta, los entrenamientos guardados se quitan de la pantalla y queda una copia en este teléfono. Vuelven al entrar con esa cuenta.\n\n¿Seguir sin cuenta?')) return;
      await S.resetToSeed();
      store.del(OWNER_KEY);
    }
    Cloud.skipped = true;
    store.set(SKIP_KEY, '1');
    notify();
  };

  /** Esta pestaña vuelve a ser la que se usa (había otra abierta): relee lo ya subido y sube lo que falte. */
  Cloud.resume = function () {
    if (!Cloud.user) return;
    pushed = loadPushed();
    schedulePush();
  };

  /** Fuerza la subida inmediata (la usa la app al cerrar sesión). */
  Cloud.flush = () => pushDiff();

  /* ---------- sesión iniciada / cerrada ---------- */

  async function startSync(user) {
    stopSync();
    uid = user.uid;
    // Antes de tocar los datos de este dispositivo, se confirma que la cuenta esté habilitada en la
    // nube (firestore.rules). Si no lo está, se cierra su sesión y los datos locales quedan intactos.
    // Quien ya es dueño de estos datos no espera (con mala señal tardaba y la app no abría): si la nube
    // la rechaza, onListenError la saca. Para cualquier otra cuenta, sin verificar no se toca nada local.
    if (store.get(OWNER_KEY) !== uid) {
      try { await routineRef().get(); } catch (e) {
        await deny(user, e.code === 'permission-denied' ? '' : 'network');
        return;
      }
    }
    Cloud.deniedEmail = '';
    Cloud.deniedReason = '';
    Cloud.user = { uid: user.uid, email: user.email || '', name: user.displayName || '' };
    Cloud.skipped = false;
    store.del(SKIP_KEY);
    store.set(SIGNED_KEY, '1');
    Cloud.lastError = '';
    hadError = false;

    // Si los datos locales son de otra persona, no se mezclan: se parte de cero.
    const owner = store.get(OWNER_KEY);
    if (owner && owner !== uid) {
      await S.resetToSeed();
      pushed = {};
      savePushed();
    } else {
      pushed = owner === uid ? loadPushed() : {};
    }
    store.set(OWNER_KEY, uid);

    // Transición a las huellas por contenido (una sola vez por dispositivo): lo que estaba
    // sincronizado según la huella vieja se marca como sincronizado con la nueva, sin subir nada.
    transitional = new Set();
    if (store.get(HASHV_KEY) !== HASH_VERSION) {
      Object.keys(pushed).forEach((k) => {
        if (k === 'routine') {
          if (pushed.routine === oldRoutineHash()) pushed.routine = routineHash(); else transitional.add('routine');
          return;
        }
        const s = S.find(S.state.sessions, k.slice(2));
        if (!s) return;                                  // borrada acá: se sigue borrando en la nube
        if (pushed[k] === oldSessionHash(s)) pushed[k] = sessionHash(s); else transitional.add(k);
      });
      savePushed();
    }

    S.onCommit = schedulePush;

    unsubs.push(routineRef().onSnapshot({ includeMetadataChanges: true }, onRoutineSnap, onListenError));
    unsubs.push(base().collection('sessions').onSnapshot({ includeMetadataChanges: true }, onSessionsSnap, onListenError));
    refreshStatus();
  }

  function stopSync() {
    unsubs.forEach((u) => { try { u(); } catch (e) { /* nada */ } });
    unsubs = [];
    clearTimeout(pushTimer);
    S.onCommit = null;
    reconciled = false;
    serverSeen = { routine: false, sessions: false };
    remoteIds = new Set();
    remoteDocs = new Map();
    remoteRoutine = null;
    routineExists = false;
    inflight = {};
    hasPending = false;
    Cloud.user = null;
    uid = null;
    refreshStatus();
  }

  /** Cuenta no habilitada: se cierra su sesión sin tocar los datos locales y la app avisa. */
  async function deny(user, reason) {
    Cloud.deniedEmail = (user && user.email) || 'Esta cuenta';
    Cloud.deniedReason = reason || '';
    store.del(SIGNED_KEY);
    stopSync();
    try { await auth.signOut(); } catch (e) { /* nada */ }
    notify();
  }

  function onListenError(err) {
    console.error('Firestore:', err);
    if (err.code === 'permission-denied' && auth.currentUser) { deny(auth.currentUser); return; }
    hadError = true;
    Cloud.lastError = err.code === 'permission-denied'
      ? 'Esta cuenta no tiene permiso para guardar datos.'
      : (err.message || String(err));
    refreshStatus();
  }

  /* ---------- datos que llegan de la nube ---------- */

  function onRoutineSnap(snap) {
    copied = false;
    routineExists = snap.exists;
    if (!snap.metadata.fromCache) serverSeen.routine = true;
    if (!snap.metadata.hasPendingWrites) {               // con cambios pendientes es el eco de lo que escribimos nosotros
      remoteRoutine = snap.exists ? snap.data() : null;
      if (remoteRoutine && reconciled && handleRoutine(remoteRoutine)) notifyRemote();
    }
    maybeReconcile();
  }

  function onSessionsSnap(snap) {
    copied = false;
    let changed = false;
    snap.docChanges().forEach((ch) => {
      if (ch.doc.metadata.hasPendingWrites) return;                      // eco de nuestros propios cambios
      const id = ch.doc.id;
      if (ch.type === 'removed') {
        remoteIds.delete(id); remoteDocs.delete(id);
        const local = S.find(S.state.sessions, id);
        if (reconciled && local && pushed['s:' + id] !== sessionHash(local)) {
          schedulePush();                                // edición local sin subir: gana sobre el borrado, se vuelve a subir
        } else if (reconciled && S.removeSession(id)) { delete pushed['s:' + id]; changed = true; }
      } else {
        remoteIds.add(id); remoteDocs.set(id, ch.doc.data());
        if (applyRemoteSession(id, ch.doc.data())) changed = true;
      }
    });
    snap.docs.forEach((d) => remoteIds.add(d.id));
    if (!snap.metadata.fromCache) serverSeen.sessions = true;
    if (changed) { savePushed(); if (reconciled) notifyRemote(); }
    maybeReconcile();
  }

  /** Aplica una sesión de la nube. Si acá hay cambios sin subir, gana lo local. */
  function applyRemoteSession(id, data) {
    const local = S.find(S.state.sessions, id);
    const k = 's:' + id;
    if (local) {
      const remoteNewer = (Number(data.updatedAt) || 0) > (Number(local.updatedAt) || 0);
      if (pushed[k] !== sessionHash(local)) {
        // Mismo contenido que la nube: ya está sincronizada (no se vuelve a subir).
        if (sessionHash(Object.assign({}, data, { id })) === sessionHash(local)) {
          pushed[k] = sessionHash(local); transitional.delete(k); return false;
        }
        // Sin registro de haberla subido desde acá (dispositivo que no sincronizaba hace mucho, o datos
        // locales viejos): NO es una edición local; gana la más nueva, como en la transición.
        const unknown = pushed[k] === undefined || pushed[k] === '?';
        if (!transitional.has(k) && !unknown) {          // edición local real: gana lo local
          // Si la nube cambió después, no se pierde el RIR/RPE que solo tiene ella; si no cambió, lo que falta se borró acá.
          if (remoteNewer && S.fillEffort(local, data)) S.commit();
          return false;
        }
        transitional.delete(k);
        if (!remoteNewer) {                              // la local es la más nueva: se sube
          if (pushed[k] !== '?' && S.fillEffort(local, data)) S.commit();   // '?' = la mandé yo: lo que falta se borró acá
          return false;
        }
        keepCopy();                                      // gana la nube, copia local de respaldo
      } else if (!remoteNewer) return false;
    } else if (pushed[k] === 'del') return false;        // borrada acá y sin confirmar: no vuelve
    const s = S.upsertSession(Object.assign({}, data, { id }));
    pushed[k] = sessionHash(s);
    // Una versión vieja (sin la marca `fx`) nunca borra el RIR/RPE que había acá: se completa y se vuelve a subir.
    // Con la marca, lo que falta se borró a propósito en el otro dispositivo.
    if (local && !data.fx && S.fillEffort(s, local)) S.commit();
    return true;
  }

  /** Junta lo de la nube con lo de acá, parte por parte. Solo pregunta si la rutina cambió en los dos lados.
   *  Devuelve true si cambió algo acá. */
  function mergeRoutine(data) {
    const st = S.state, base = pushed.base, full = withLocal(data);
    const local = splitDoc(st), remote = splitDoc(full);
    const mine = local.routine !== base.routine;
    let take = remote.routine !== local.routine && remote.routine !== base.routine && remote.routine !== pushed.sentRoutine;
    if (take && mine) {
      take = !Cloud.confirm('La rutina cambió en este dispositivo y también en otro.\n\nAceptar = dejar la de este dispositivo\nCancelar = usar la del otro (la de acá queda guardada como copia)');
      if (take) S.backup('nube');
    } else if (take && local.routine === pushed.sentRoutine) keepCopy();   // la que mandé yo la pisa otro equipo que estaba sin señal
    if (take) delete pushed.sentRoutine;   // aceptada la del otro: si vuelve a la mía, es un cambio suyo y no el eco de mi envío
    const next = {};
    ['exerciseComments', 'bodyweights', 'exerciseAliases'].forEach((f) => { next[f] = merge3(base[f], local[f], remote[f]); });
    const changed = take || Object.keys(next).some((f) => !same(next[f], local[f]));
    if (changed) {
      const before = JSON.parse(JSON.stringify(st.routine.days));
      S.setRoutine(take ? data.routine : st.routine, take ? data.weightUnit : st.weightUnit, data.updatedAt, next.exerciseComments,
        Object.entries(next.bodyweights).map(([date, kg]) => ({ date, kg })), next.exerciseAliases);
      if (take && S.fillRoutineGaps(S.state.routine.days, before)) S.commit();   // no se pierden músculos de acá
    }
    if (!take && S.fillRoutineGaps(S.state.routine.days, data.routine.days)) S.commit();
    pushed.base = remote;
    pushed.routine = docHashOf(full);
    savePushed();
    if (routineHash() !== pushed.routine) schedulePush();
    return changed;
  }

  /** Decide si la rutina de la nube reemplaza a la local. Devuelve true si la reemplazó. */
  function handleRoutine(data) {
    if (!data || !data.routine || !Array.isArray(data.routine.days)) return false;
    if (pushed.base) return mergeRoutine(data);
    // Primera vez con esta versión: todavía no hay `base`; valen las reglas de antes hasta que coincidan.
    const st = S.state;
    let dirty = pushed.routine !== routineHash();
    const remoteNewer = (Number(data.updatedAt) || 0) > (Number(st.routineUpdatedAt) || 0);
    let take = false;

    // Mismo contenido que la nube (los comentarios solo se comparan si la nube los trae): sincronizada.
    if (docHashOf(withLocal(data)) === routineHash()) {
      pushed.routine = routineHash(); pushed.base = splitDoc(st); transitional.delete('routine'); savePushed();
      dirty = false;
    }
    // Sin registro de haber subido la rutina desde acá (dispositivo que no sincronizaba hace mucho):
    // su copia no es una edición local; se trata como la transición (gana la más nueva, con copia local).
    if (dirty && (pushed.routine === undefined || pushed.routine === '?') && (Number(st.routineUpdatedAt) || 0) > 0) transitional.add('routine');
    if (dirty && transitional.has('routine')) {
      transitional.delete('routine');
      if (!remoteNewer) return false;                    // la local es la más nueva: se sube
      keepCopy();
      dirty = false;                                     // transición: gana la nube (con copia local)
    }

    if (!dirty) {
      take = remoteNewer;
    } else if (global.EXAMPLE_DATA && sig(st.routine) === sig(global.EXAMPLE_DATA.routine)) {
      take = true;                                       // rutina de fábrica sin tocar: gana la de la nube
    } else if ((Number(st.routineUpdatedAt) || 0) > 0 && (!remoteNewer || splitDoc(data).routine === splitDoc(st).routine)) {
      take = false;                                      // ya sincronizada antes y editada solo acá: gana lo local
    } else {
      // Rutina personalizada que nunca se subió (o que cambió en los dos lados) y la nube tiene otra: preguntar.
      take = !Cloud.confirm('En la nube ya hay una rutina guardada y en este dispositivo hay otra distinta.\n\nAceptar = dejar la de este dispositivo y subirla\nCancelar = usar la de la nube (la de acá queda guardada como copia)');
      if (take) S.backup('nube');
    }
    if (!take) {
      // Gana lo local, pero se suma lo que la nube tiene y acá falta (peso corporal, comentarios),
      // para que subir esta rutina no lo pise. Se vuelve a subir con la unión.
      if (dirty && S.mergeRemoteExtras(data.bodyweights, data.exerciseComments)) schedulePush();
      if (S.fillRoutineGaps(st.routine.days, data.routine.days)) S.commit();   // músculos que solo tiene la nube
      return false;
    }
    const before = JSON.parse(JSON.stringify(st.routine.days));
    S.setRoutine(data.routine, data.weightUnit, data.updatedAt, data.exerciseComments, data.bodyweights, data.exerciseAliases);   // sin el campo, se conservan los locales
    pushed.routine = routineHash();
    pushed.base = splitDoc(S.state);
    savePushed();
    if (S.fillRoutineGaps(S.state.routine.days, before)) S.commit();   // la de la nube no borra músculos de acá: se sube la unión
    return true;
  }

  /** Primera conciliación: cuando ya se vio el estado real del servidor. */
  function maybeReconcile() {
    if (reconciled || !serverSeen.routine || !serverSeen.sessions) return;
    reconciled = true;
    let changed = false;

    // Antes de quitar algo porque en la nube ya no está, queda una copia recuperable.
    if (S.state.sessions.some((s) => pushed['s:' + s.id] && !remoteIds.has(s.id))) S.backup('nube');

    // Sesiones que ya habíamos subido y ya no están en la nube: se borraron en otro dispositivo.
    S.state.sessions.slice().forEach((s) => {
      const k = 's:' + s.id;
      const clean = pushed[k] === sessionHash(s);
      if (pushed[k] && !remoteIds.has(s.id) && (clean || transitional.has(k))) {
        if (!clean) keepCopy();                          // transición: se respeta el borrado, con copia local
        S.removeSession(s.id);
        delete pushed[k];
        transitional.delete(k);
        changed = true;
      }
    });
    if (remoteRoutine && handleRoutine(remoteRoutine)) changed = true;

    transitional.clear();                               // la transición terminó: de acá en más, reglas normales
    store.set(HASHV_KEY, HASH_VERSION);
    savePushed();
    pushDiff();                                          // sube todo lo local que falte (primer login, cambios offline)
    refreshStatus();
    if (changed) notifyRemote();
    setTimeout(() => weeklyBackup(), 5000);                      // después de que se acomode todo
  }

  /* ---------- copia semanal en la nube ----------
     users/{uid}/backups/{AAAA-Snn} → { at, sessions, state (texto JSON) }. Una por semana, las últimas 8.
     Sirve para volver atrás aunque se pierda el teléfono o un dispositivo pise los datos. */
  const backupsCol = () => base().collection('backups');
  const MAX_CLOUD_BACKUPS = 8;
  const MAX_BACKUP_CHARS = 900000;
  const BACKUP_RETRY = [30000, 120000];                   // con mala señal se reintenta antes de avisar
  const pipe = (data, stream) => new Response(new Blob([data]).stream().pipeThrough(stream));
  const gzip = async (text) => new Uint8Array(await pipe(text, new CompressionStream('gzip')).arrayBuffer());
  const gunzip = (bytes) => pipe(bytes, new DecompressionStream('gzip')).text();
  function weekId(d) {
    const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
    const day = t.getUTCDay() || 7;
    t.setUTCDate(t.getUTCDate() + 4 - day);              // semana ISO: la del jueves
    const y = t.getUTCFullYear(), w = Math.ceil(((t - Date.UTC(y, 0, 1)) / 864e5 + 1) / 7);
    return y + '-S' + String(w).padStart(2, '0');
  }
  async function weeklyBackup(tries = 0) {
    if (!Cloud.user || !reconciled || !S.isActive()) return;
    const st = S.state;
    if (!st.sessions.some((x) => x.finished)) return;
    try {
      const id = weekId(new Date());
      const ref = backupsCol().doc(id);
      if ((await ref.get()).exists) { Cloud.backupError = ''; return; }
      const text = JSON.stringify(st);
      const doc = { at: Date.now(), sessions: st.sessions.filter((x) => x.finished).length };
      // Un documento de Firestore admite ~1 MB: si el texto no entra, va comprimido (ocupa ~10 veces menos).
      if (text.length <= MAX_BACKUP_CHARS) doc.state = text;
      else doc.gz = global.firebase.firestore.Blob.fromUint8Array(await gzip(text));
      await ref.set(doc);
      Cloud.backupError = '';
      const all = await backupsCol().get();
      const old = all.docs.map((d) => d.id).sort().reverse().slice(MAX_CLOUD_BACKUPS);
      await Promise.all(old.map((x) => backupsCol().doc(x).delete()));
    } catch (err) {
      console.warn('Copia semanal en la nube:', err);
      if (tries < BACKUP_RETRY.length) { setTimeout(() => weeklyBackup(tries + 1), BACKUP_RETRY[tries]); return; }
      Cloud.backupError = err && err.code === 'permission-denied' ? 'permiso' : 'error';
    }
  }
  /** Copias semanales de la nube: [{ id, at, sessions }], la más nueva primero. */
  Cloud.listBackups = async function () {
    if (!Cloud.user) return [];
    const all = await backupsCol().get();
    return all.docs.map((d) => ({ id: d.id, at: d.data().at, sessions: d.data().sessions })).sort((a, b) => b.at - a.at);
  };
  /** Vuelve a una copia semanal de la nube (lo de ahora queda como copia local). */
  Cloud.restoreBackup = async function (id) {
    const d = await backupsCol().doc(id).get();
    if (!d.exists) return false;
    const b = d.data();
    return S.restoreState(JSON.parse(b.gz ? await gunzip(b.gz.toUint8Array()) : b.state));
  };

  /* ---------- subir cambios ---------- */

  function schedulePush() {
    clearTimeout(pushTimer);
    pushTimer = setTimeout(pushDiff, PUSH_DELAY);
  }

  /** Sube solo lo que cambió desde la última vez. */
  function pushDiff() {
    clearTimeout(pushTimer);
    if (!Cloud.user || !reconciled || !S.isActive()) return;   // en pausa: sube la pestaña que se está usando
    const st = S.state;
    const ops = [];                                      // { key, ref, data } | { key, ref, del:true }
    const now = Date.now();

    const sent = (k) => (k in inflight ? inflight[k] : pushed[k]);
    const rh = routineHash();
    if (sent('routine') !== rh) {
      st.routineUpdatedAt = now;
      const parts = splitDoc(st);
      // Se mandan solo las partes que cambiaron acá: lo que otro dispositivo haya cambiado mientras tanto queda.
      let fields = null;
      if (pushed.base && routineExists) {
        fields = Object.keys(parts).filter((f) => !same(parts[f], pushed.base[f]));
        Object.keys(parts).forEach((f) => { if (!fields.includes(f)) delete parts[f]; });
        if (parts.routine) fields.push('weightUnit');
        fields.push('updatedAt');
      }
      if (parts.routine) pushed.sentRoutine = parts.routine;
      ops.push({ key: 'routine', hash: rh, ref: routineRef(), fields, parts,
                 data: { routine: st.routine, weightUnit: st.weightUnit, updatedAt: now,
                         exerciseComments: st.exerciseComments || {}, bodyweights: st.bodyweights || [],
                         exerciseAliases: st.exerciseAliases || {} } });
    }
    const seen = new Set();
    st.sessions.forEach((s) => {
      const k = 's:' + s.id;
      seen.add(k);
      const h = sessionHash(s);
      if (sent(k) !== h) {
        s.updatedAt = now;
        ops.push({ key: k, hash: h, ref: sessionRef(s.id), data: { ...JSON.parse(JSON.stringify(s)), fx: 1 } });
      }
    });
    Object.keys(Object.assign({}, pushed, inflight)).forEach((k) => {
      if (k.startsWith('s:') && !seen.has(k) && inflight[k] !== 'del') ops.push({ key: k, hash: 'del', ref: sessionRef(k.slice(2)), del: true });
    });
    if (!ops.length) return;
    if (brake(ops)) return;

    // Nada se da por subido hasta que la nube lo confirma: si la app se cierra antes, al volver
    // sigue marcado como pendiente y no se confunde con algo borrado en otro dispositivo.
    ops.forEach((o) => { inflight[o.key] = o.hash; pushed[o.key] = o.del ? 'del' : '?'; });
    savePushed();
    S.commit(true);                                      // guarda los updatedAt sin disparar otra subida

    const who = uid;
    const settle = (chunk, ok) => {
      if (uid !== who) return false;                     // cambió la cuenta mientras tanto
      chunk.forEach((o) => {
        if (inflight[o.key] !== o.hash) return;          // ya hay un envío más nuevo de este documento
        delete inflight[o.key];
        if (!ok) return;                                 // queda '?' / 'del': se vuelve a pedir
        if (o.del) delete pushed[o.key]; else pushed[o.key] = o.hash;
        if (o.parts) pushed.base = { ...pushed.base, ...o.parts };
      });
      savePushed();
      hasPending = Object.keys(inflight).length > 0;
      return true;
    };

    hasPending = true;
    refreshStatus();
    // Firestore permite hasta 500 operaciones por lote; se usan lotes de 400.
    for (let i = 0; i < ops.length; i += 400) {
      const chunk = ops.slice(i, i + 400);
      const batch = db.batch();
      chunk.forEach((o) => (o.del ? batch.delete(o.ref) : o.fields ? batch.set(o.ref, o.data, { mergeFields: o.fields }) : batch.set(o.ref, o.data)));
      batch.commit().then(() => {
        if (!settle(chunk, true)) return;
        hadError = false; Cloud.lastError = '';
        refreshStatus();
      }, (err) => {
        console.error('Error al subir:', err);           // se reintenta en el próximo cambio
        if (!settle(chunk, false)) return;
        hadError = true;
        Cloud.lastError = err.code === 'permission-denied'
          ? 'Esta cuenta no tiene permiso para guardar datos.'
          : (err.message || String(err));
        refreshStatus();
      });
    }
  }

  /** Freno de subida masiva: si esta subida reemplazaría o borraría más de MASS_LIMIT sesiones que ya
   *  están en la nube, sin que se haya pedido (recuperar una copia o importar un archivo), se pregunta antes.
   *  Así un dispositivo con datos viejos no pisa todo (lo que pasó el 7/12/2026 con RIR y RPE).
   *  Devuelve true si NO hay que subir (se eligió la nube). */
  const MASS_LIMIT = 3;
  function brake(ops) {
    const hit = ops.filter((o) => o.key.startsWith('s:') && (o.del || remoteDocs.has(o.key.slice(2))));
    if (hit.length <= MASS_LIMIT || S.takeBulkOk()) return false;
    const dels = hit.filter((o) => o.del).length, reps = hit.length - dels;
    const what = [reps ? `reemplazar ${reps} sesión(es)` : '', dels ? `borrar ${dels} sesión(es)` : ''].filter(Boolean).join(' y ');
    const useCloud = !Cloud.confirm(`Este dispositivo quiere ${what} en la nube de una sola vez. Eso pasa cuando los datos de acá están viejos.\n\nAceptar = subir lo de este dispositivo y reemplazar lo de la nube\nCancelar = usar lo de la nube (recomendado; lo de acá queda como copia)`);
    if (!useCloud) return false;
    S.backup('nube');                                  // lo de este dispositivo queda como copia
    hit.forEach((o) => {
      const id = o.key.slice(2), data = remoteDocs.get(id);
      if (!data) return;
      const s = S.upsertSession(Object.assign({}, data, { id }));
      pushed[o.key] = sessionHash(s);
    });
    savePushed();
    notifyRemote();
    schedulePush();                                    // el resto (la rutina, sesiones nuevas) sigue su curso
    return true;
  }

  global.Cloud = Cloud;
})(window);
