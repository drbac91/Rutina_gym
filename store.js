/* ==========================================================================
   store.js — Capa de datos
   --------------------------------------------------------------------------
   Es lo ÚNICO que toca localStorage. La UI (app.js) pide y modifica datos
   a través de `Store`. Cada cambio se guarda solo (autoguardado).

   Formato = el de ejemplo.json, más:
     - ejercicio.id (interno, se agrega al cargar)
     - sesiones: { id, created, date, dayId, dayName, finished,
                   exercises:[{ name, done, target:{sets,reps,weight},
                                sets:[{ weight, reps, note, done }] }] }
   Las sesiones guardan una COPIA del nombre del día/ejercicio y del objetivo,
   así que cambiar la rutina nunca altera el historial.
   ========================================================================== */
(function (global) {
  'use strict';

  const KEY = 'gymapp.v1';
  const BACKUP_KEY = 'gymapp.v1.backup';   // copias automáticas previas a importar/restaurar (lista)
  const MAX_BACKUPS = 3;
  const OWNER_KEY = 'gymapp.owner';        // lo escribe cloud.js: cuenta dueña de los datos locales
  let state = null;

  /* Varias pestañas o ventanas abiertas a la vez: cada una tiene su copia en memoria y, si todas
     guardaran, la última pisaría lo de las otras. Por eso escribe UNA sola, la última que se usó
     (TAB_KEY); las demás quedan en pausa sin guardar. Cada guardado cambia REV_KEY: si antes de
     guardar el valor no es el que esta pestaña dejó, otra guardó en el medio y esta no la pisa. */
  const TAB_KEY = 'gymapp.tab';
  const REV_KEY = 'gymapp.rev';
  const tabId = Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  let active = true, lastRev = null, revN = 0;

  /** Barras disponibles en el gimnasio (kg), en el orden en que se ofrecen en "Barra de hoy". */
  const BARS = [25, 20, 17.5, 7.5];
  /** Peso de cada bloque de las máquinas (kg). */
  const BRICK_KG = 5;
  /** Discos disponibles (kg). Ejercicios "con disco" (vuelos frontales) se hacen con UN disco: solo existen estos pesos. */
  const DISCS = [1.25, 2.5, 5, 10, 15, 20];
  const discsOf = (name) => (/\bdisco\b/i.test(String(name)) ? DISCS : null);
  // Guías ACSM (Guidelines for Exercise Testing and Prescription, 12.ª ed., cap. 5): subir de 2,5 a 5 % del 1RM por vez.
  // Se tolera hasta 10 % porque los discos y las mancuernas no dan saltos más chicos.
  const PROG_MAX_JUMP = 0.1;   // salto de peso máximo (fracción) que se sugiere sin haber pasado la meta
  // Descarga: cuando se nota el cansancio (2+ ejercicios trabados o bajando) tras 3 semanas, y a las 6 aunque no se note.
  // Consenso Delphi de Bell 2023 (cada 4 a 6 semanas, fija o según respuesta) y Helms, Pyramid 2.0, cap. 3.
  const DELOAD_AFTER_WEEKS = 3, DELOAD_MAX_WEEKS = 6, DELOAD_TIRED = 2;
  // Series semanales por músculo: ACSM 2026 (unas 10 para ganar músculo) y Helms, Pyramid 2.0, cap. 2 (10 a 20).
  const SETS_MIN = 10, SETS_MAX = 20;
  const VOLUME_WEEKS = 4;         // se promedian las últimas semanas completas, hasta esta cantidad
  const MAIN_GROUPS = ['Pecho', 'Espalda', 'Hombros', 'B\u00edceps', 'Tr\u00edceps', 'Cu\u00e1driceps', 'Isquiotibiales', 'Gl\u00fateos', 'Pantorrillas'];

  /* ---------- umbrales de las métricas de Progreso (ajustables) ---------- */
  /** El 1RM estimado solo se calcula con series de hasta estas repeticiones. */
  const E1RM_MAX_REPS = 10;
  // Doble progresión (avisos de la tarjeta y de Progreso): primero reps dentro del rango, después peso.
  const SKIP_ALERT_OF = 4, SKIP_ALERT_MIN = 3;   // aviso: sin hacer en 3 de las últimas 4 sesiones de su día
  const PROG_STALL_SESSIONS = 3;   // sesiones seguidas con el mismo peso sin más reps para hablar de estancamiento
  const PROG_MAX_DAYS = 35;        // parate largo: la vuelta arranca más abajo (PROG_BACK_LONG)
  const PROG_BREAK_DAYS = 14;      // sin entrenarlo desde hace esto, se sugiere volver con menos peso
  const PROG_BACK = 0.9, PROG_BACK_LONG = 0.8;   // fracción del último peso al volver (parate corto / largo)
  /** Cuánto cuenta una serie para cada músculo SECUNDARIO (el principal cuenta 1). */
  const SECONDARY_MUSCLE_FACTOR = 0.5;
  /** Una serie es "efectiva" si te quedaron como mucho estas repeticiones en reserva (RIR). */
  const EFFECTIVE_RIR_MAX = 3;
  /** Duraciones mayores se descartan (probablemente la sesión quedó abierta). */
  const MAX_SESSION_MINUTES = 360;
  const REST_MAX_MIN = 15;     // el contador de descanso se esconde si pasó más que esto (ya no es un descanso)

  /** Grupos musculares que se pueden asignar a cada ejercicio. */
  const MUSCLES = ['Pecho', 'Dorsales', 'Espalda media', 'Trapecios', 'Lumbar', 'Hombros', 'B\u00edceps', 'Tr\u00edceps', 'Antebrazos',
    'Core', 'Cu\u00e1driceps', 'Isquiotibiales', 'Gl\u00fateos', 'Aductores', 'Abductores', 'Pantorrillas', 'Cuello'];
  /** Nombres de la lista anterior que ya no se ofrecen pero se siguen leyendo (hay que revisarlos a mano): Espalda se partió en 4. */
  const LEGACY_MUSCLES = ['Espalda'];
  const BACK_MUSCLES = ['Dorsales', 'Espalda media', 'Trapecios', 'Lumbar'];

  /* ---------- utilidades ---------- */

  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  const MAX_SETS = 50;                        // tope de series por ejercicio al normalizar
  const isDateStr = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
  /** El id de sesión es un documento de Firestore: sin "/" ni nombres reservados. Igual id, igual resultado. */
  const safeDocId = (v) => {
    const id = String(v == null ? '' : v).replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 64);
    return id && !/^__.*__$/.test(id) ? id : uid();
  };

  /** Nombre normalizado: sin tildes, minúsculas, espacios simples.
   *  Es la clave para que "Banco plano" de Día 1 y Día 3 compartan historial. */
  const normName = (s) =>
    String(s == null ? '' : s).normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .toLowerCase().replace(/\s+/g, ' ').trim();

  /** Clave de un ejercicio para el historial: el nombre normalizado, siguiendo los alias que
   *  eligió el usuario ("biceps maquina" -> "biceps en maquina"). Es lo que une las sesiones viejas
   *  con el nombre nuevo sin tocarlas. */
  const exKey = (name) => {
    let k = normName(name);
    const al = (state && state.exerciseAliases) || {};
    for (let i = 0; i < 10 && Object.prototype.hasOwnProperty.call(al, k); i++) k = al[k];
    return k;
  };

  /** Convierte texto a número aceptando coma o punto.
   *  Devuelve: número (>=0) | null si está vacío | NaN si es inválido/negativo. */
  function parseNum(v) {
    if (v === null || v === undefined) return null;
    const s = String(v).trim().replace(',', '.');
    if (s === '') return null;
    if (!/^(\d+\.?\d*|\.\d+)$/.test(s)) return NaN;   // rechaza "-5", "abc", "1.2.3"
    return Number(s);
  }

  function todayStr() {
    const d = new Date();
    const p = (n) => String(n).padStart(2, '0');
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
  }

  /* ---------- normalización / validación de datos ---------- */

  function normExercise(e) {
    e = e || {};
    const muscles = normMuscles(e.muscles);
    const usesBar = !!e.usesBar || (e.bar != null && e.bar !== '');
    const sets = parseInt(e.sets, 10);
    const tw = e.targetWeight == null ? null : Number(e.targetWeight);
    return withOptional({
      id: e.id ? String(e.id) : uid(),
      name: String(e.name || '').trim() || 'Ejercicio',
      sets: sets >= 1 ? Math.min(sets, MAX_SETS) : 3,
      reps: e.reps == null ? '' : String(e.reps),
      targetWeight: Number.isFinite(tw) && tw >= 0 ? tw : null,
      notes: String(e.notes || ''),
      original: String(e.original || ''),
      group: String(e.group || ''),          // misma marca en ejercicios consecutivos = superserie
      usesBar,                                // lleva barra: se cargan discos por lado
      usesBricks: !usesBar && !!e.usesBricks,  // máquina con bloques (excluyente con barra)
    }, 'muscles', muscles);                   // grupos musculares (opcional)
  }

  /** Músculos de un ejercicio: { primary:[], secondary:[] } o null si no tiene.
   *  Solo nombres de la lista MUSCLES (o los viejos de LEGACY_MUSCLES); un músculo no puede ser principal y secundario a la vez. */
  function normMuscles(m) {
    if (typeof m === 'string' || Array.isArray(m)) m = { primary: m };   // "Pecho, Tríceps" o ["Pecho"]: todo principal
    if (!m || typeof m !== 'object') return null;
    const list = (v) => (Array.isArray(v) ? v : typeof v === 'string' ? v.split(/[,;\/]| y /) : []);
    const pick = (arr) => list(arr)
      .map(canonMuscle).filter((x, i, a) => x && a.indexOf(x) === i);
    const primary = pick(m.primary);
    const secondary = pick(m.secondary).filter((x) => !primary.includes(x));
    return primary.length || secondary.length ? { primary, secondary } : null;
  }

  /** Nombre de músculo tal como lo escribe una persona o una IA ("biceps", "Deltoides", "Gemelos", "lats") → el de la lista.
   *  '' si no se reconoce. "Espalda" sola sigue siendo la vieja (se revisa con su aviso). */
  const plainKey = (x) => String(x).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z ]/g, ' ').replace(/\s+/g, ' ').trim();
  const MUSCLE_SYNONYMS = {
    'Pecho': ['pecho', 'pectoral', 'pectorales', 'pectoral mayor', 'chest', 'pecs'],
    'Dorsales': ['dorsales', 'dorsal', 'dorsal ancho', 'dorsales anchos', 'lats', 'lat', 'latissimus'],
    'Espalda media': ['espalda media', 'espalda alta', 'romboides', 'middle back', 'upper back'],
    'Trapecios': ['trapecios', 'trapecio', 'traps', 'trapezius'],
    'Lumbar': ['lumbar', 'lumbares', 'espalda baja', 'zona lumbar', 'erectores', 'erectores espinales', 'lower back'],
    'Hombros': ['hombros', 'hombro', 'deltoides', 'deltoide', 'deltoides anterior', 'deltoides lateral', 'deltoides medio',
      'deltoides posterior', 'deltoide posterior', 'deltoide anterior', 'deltoide lateral', 'shoulders', 'delts'],
    'Bíceps': ['biceps', 'bicep', 'braquial', 'braquial anterior'],
    'Tríceps': ['triceps', 'tricep'],
    'Antebrazos': ['antebrazos', 'antebrazo', 'forearms', 'braquiorradial', 'agarre'],
    'Core': ['core', 'abdominales', 'abdominal', 'abdomen', 'abs', 'oblicuos', 'oblicuo', 'recto abdominal', 'abdominals'],
    'Cuádriceps': ['cuadriceps', 'cuadricep', 'cuads', 'quads', 'quadriceps'],
    'Isquiotibiales': ['isquiotibiales', 'isquiotibial', 'isquios', 'femorales', 'femoral', 'hamstrings'],
    'Glúteos': ['gluteos', 'gluteo', 'gluteo mayor', 'gluteo medio', 'glutes'],
    'Aductores': ['aductores', 'aductor', 'adductors'],
    'Abductores': ['abductores', 'abductor', 'abductors'],
    'Pantorrillas': ['pantorrillas', 'pantorrilla', 'gemelos', 'gemelo', 'soleo', 'calves', 'calf'],
    'Cuello': ['cuello', 'neck'],
    'Espalda': ['espalda', 'back'],
  };
  const MUSCLE_BY_KEY = new Map();
  Object.keys(MUSCLE_SYNONYMS).forEach((m) => MUSCLE_SYNONYMS[m].forEach((k) => MUSCLE_BY_KEY.set(k, m)));
  function canonMuscle(x) {
    const s = String(x == null ? '' : x).normalize('NFC').trim();
    if (MUSCLES.includes(s) || LEGACY_MUSCLES.includes(s)) return s;
    return MUSCLE_BY_KEY.get(plainKey(s)) || '';
  }

  /** Agrega un campo opcional SOLO si tiene valor (así los datos viejos y su huella
   *  de sincronización no cambian). */
  function withOptional(obj, key, value) {
    if (value != null) obj[key] = value;
    return obj;
  }

  function normSet(s) {
    s = s || {};
    const num = (v) => { const n = v == null ? null : Number(v); return Number.isFinite(n) && n >= 0 ? n : null; };
    // "drop": segunda parte de la MISMA serie, sin pausa, con menos peso (ej.: 10×20 kg + 10×15 kg).
    const drop = s.drop && typeof s.drop === 'object' ? { weight: num(s.drop.weight), reps: num(s.drop.reps), side: num(s.drop.side), bricks: num(s.drop.bricks) } : null;
    const out = {
      weight: num(s.weight),            // SIEMPRE el total (barra + discos): historial y gráficos usan esto
      side: num(s.side),                // discos por lado, solo en ejercicios con barra
      bricks: num(s.bricks),            // bloques, solo en máquinas con bloques (weight = bricks × 5)
      reps: num(s.reps),
      drop: drop && (drop.weight != null || drop.reps != null) ? drop : null,
      note: String(s.note || ''),
      done: s.done !== false,          // datos viejos sin "done" cuentan como hechos
    };
    const rir = num(s.rir);
    return withOptional(out, 'rir', rir != null && rir <= 10 ? Math.round(rir) : null);   // repeticiones en reserva (opcional)
  }

  /** ¿Este ejercicio de la rutina se hace con drop set? Reps tipo "10-10" (dos números
   *  iguales) o la palabra "drop" en las notas. Un rango como "12-15" NO es drop set. */
  function isDropExercise(ex) {
    const m = String(ex.reps || '').match(/^\s*(\d+)\s*[-–]\s*(\d+)\s*$/);
    return !!(m && m[1] === m[2]) || /drop/i.test(String(ex.notes || ''));
  }

  /** Segunda parte vacía para una serie con drop: peso a completar, reps = 2º número de "10-10". */
  function blankDrop(reps) {
    const m = String(reps || '').match(/\d+/g);
    return { weight: null, reps: m && m.length > 1 ? Number(m[1]) : (m ? Number(m[0]) : null), side: null, bricks: null };
  }

  /** Volumen de una serie (peso × reps, más la parte drop si la tiene). */
  /** Superseries: rachas de ejercicios CONSECUTIVOS con la misma marca "group".
   *  Devuelve listas de índices; una racha de 1 es un ejercicio normal. */
  /** Estado de cada parada de la sesión (ejercicio o superserie). Solo lectura. `cur` = índice del que se está usando. */
  function routeState(list, cur) {
    const stops = groupRuns(list).map((idxs) => {
      const exs = idxs.map((i) => list[i]), total = Math.max(0, ...exs.map((e) => e.sets.length));
      let done = 0, pending = -1;
      for (let j = 0; j < total; j++) {
        if (roundDone(exs, j)) done++;
        else if (pending < 0) pending = j;
      }
      return { i: idxs[0], idxs, done, total, pending, touched: exs.some((e) => e.sets.some((st) => st.done)) };
    });
    const full = (p) => p.total > 0 && p.done === p.total;
    const now = stops.find((p) => p.i === cur && p.touched && !full(p)) || stops.find((p) => !full(p));
    stops.forEach((p, k) => {
      const behind = stops.slice(k + 1).some((q) => q.touched);
      p.late = p !== now && !full(p) && p.done > 0 && behind;   // empezado y dejado atrás: se puede avisar
      p.state = full(p) ? 'hecho' : p === now ? 'ahora' : behind ? 'atras' : p.touched ? 'parcial' : 'falta';
    });
    return stops;
  }

  /** Serie de `e` en la vuelta j de su superserie. Si tiene menos series que las demás (entró a mitad de
   *  camino), las suyas son las ÚLTIMAS vueltas: las primeras ya se hicieron con otro. */
  const setIdx = (exs, e, j) => j + e.sets.length - Math.max(...exs.map((x) => x.sets.length));
  const setAt = (exs, e, j) => e.sets[setIdx(exs, e, j)];
  const roundDone = (exs, j) => exs.every((e) => { const st = setAt(exs, e, j); return !st || st.done; });

  function groupRuns(list) {
    const runs = [];
    list.forEach((e, i) => {
      const last = runs[runs.length - 1];
      if (e.group && last && list[last[last.length - 1]].group === e.group) last.push(i);
      else runs.push([i]);
    });
    return runs;
  }

  const setVolume = (st) => (st.weight || 0) * (st.reps || 0) + (st.drop ? (st.drop.weight || 0) * (st.drop.reps || 0) : 0);

  function normSession(s) {
    s = s || {};
    const out = {
      id: safeDocId(s.id),
      created: Number(s.created) || Date.now(),
      updatedAt: Number(s.updatedAt) || 0,                 // marca de tiempo para la sincronización
      date: isDateStr(s.date) ? s.date : todayStr(),
      dayId: String(s.dayId || ''),
      dayName: String(s.dayName || ''),
      ...(s.routineId ? { routineId: String(s.routineId) } : {}),   // rutina con la que se hizo (opcional)
      ...(s.deload === true ? { deload: true } : {}),   // semana de descarga: no cuenta para decidir si subir (opcional)
      ...(s.extra === true ? { extra: true } : {}),   // complemento de otra sesión: no cuenta como día del ciclo (opcional)
      finished: s.finished !== false,
      exercises: (Array.isArray(s.exercises) ? s.exercises : []).map((ex) => {
        const t = (ex && ex.target) || {};
        const w = t.weight == null ? null : Number(t.weight);
        const rpe = ex && ex.rpe != null ? Number(ex.rpe) : null;
        const o = {
          name: String((ex && ex.name) || 'Ejercicio'),
          done: !!(ex && ex.done),
          drop: !!(ex && ex.drop),             // este ejercicio se registra con drop set
          group: String((ex && ex.group) || ''),   // superserie (misma marca en ejercicios consecutivos)
          usesBar: !!(ex && (ex.usesBar || ex.bar != null)),
          usesBricks: !!(ex && ex.usesBricks) && !(ex.usesBar || ex.bar != null),
          bar: ex && ex.bar != null && Number.isFinite(Number(ex.bar)) ? Number(ex.bar) : null,   // barra elegida ese día (kg)
          target: {
            sets: Number(t.sets) || 0,
            reps: t.reps == null ? '' : String(t.reps),
            weight: Number.isFinite(w) ? w : null,
          },
          sets: (ex && Array.isArray(ex.sets) ? ex.sets : []).map(normSet),
        };
        // cambiado en la sesión por otro (opcional): nombre original y músculos del nuevo si no está en la rutina
        withOptional(o, 'swappedFrom', ex && ex.swappedFrom ? String(ex.swappedFrom).slice(0, 200) : null);
        withOptional(o, 'muscles', ex ? normMuscles(ex.muscles) : null);
        // esfuerzo del ejercicio, de 1 a 10 en pasos de 0,5 (opcional: solo se guarda con valor)
        return withOptional(o, 'rpe', Number.isFinite(rpe) && rpe >= 1 && rpe <= 10 ? Math.round(rpe * 2) / 2 : null);
      }),
    };
    const bw = Number(s.bodyweight), fin = Number(s.finishedAt);
    withOptional(out, 'bodyweight', Number.isFinite(bw) && bw > 0 ? bw : null);   // peso corporal ese día (opcional)
    withOptional(out, 'finishedAt', Number.isFinite(fin) && fin > 0 ? fin : null);   // hora de fin (opcional)
    // ejercicios que quedaron sin hacer al finalizar (opcional: solo si faltó alguno)
    const sk = Array.isArray(s.skipped) ? s.skipped.map((x) => String(x).slice(0, 200)).filter(Boolean) : [];
    return withOptional(out, 'skipped', sk.length ? sk : null);
  }

  /** Limpia el mapa de comentarios: claves normalizadas, sin textos vacíos. */
  function normComments(c) {
    const out = {};
    if (c && typeof c === 'object' && !Array.isArray(c)) {
      Object.keys(c).forEach((k) => {
        const v = String(c[k] == null ? '' : c[k]).trim();
        if (v && normName(k)) out[normName(k)] = v.slice(0, 2000);
      });
    }
    return out;
  }

  /** Limpia los alias de ejercicios: { clave vieja: clave nueva }, sin vacíos, sin apuntarse a sí mismos
   *  y sin dar vueltas (A -> B -> A). */
  function normAliases(a) {
    const out = {};
    if (a && typeof a === 'object' && !Array.isArray(a)) {
      Object.keys(a).sort().forEach((k) => {
        const from = normName(k), to = normName(a[k]);
        if (!from || !to || from === to) return;
        let t = to;
        for (let i = 0; i < 10 && out[t]; i++) t = out[t];
        if (t === from) return;
        out[from] = to;
      });
    }
    return out;
  }

  /** Limpia el registro de peso corporal: fechas válidas, kg razonables, uno por fecha, en orden. */
  function normBodyweights(list) {
    const byDate = new Map();
    (Array.isArray(list) ? list : []).forEach((x) => {
      const kg = Number(x && x.kg);
      if (x && isDateStr(x.date) && Number.isFinite(kg) && kg > 0 && kg < 500) byDate.set(x.date, kg);
    });
    return [...byDate].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([date, kg]) => ({ date, kg }));
  }

  /** La unidad de peso solo puede ser 'kg' o 'lb': se muestra en pantalla y no debe traer texto ajeno. */
  const normUnit = (u) => (u === 'lb' ? 'lb' : 'kg');

  /** Valida y limpia un objeto con formato ejemplo.json. Lanza Error en español. */
  const normDays = (days) => days.map((day, i) => ({
    id: String((day && day.id) || uid()),
    name: String((day && day.name) || 'Día ' + (i + 1)),
    exercises: ((day && Array.isArray(day.exercises)) ? day.exercises : []).map(normExercise),
  }));

  /** Rutina activa y, opcionales (solo desde el primer cambio de rutina): su id, `legacy` = la rutina
   *  de las sesiones viejas sin rutina anotada, y `saved` = "Mis rutinas" (las anteriores, nunca se pierden). */
  function normRoutine(r) {
    const out = { days: normDays(r.days) };
    withOptional(out, 'id', r.id ? String(r.id) : null);
    withOptional(out, 'legacy', r.legacy ? String(r.legacy) : null);
    const saved = (Array.isArray(r.saved) ? r.saved : []).filter((x) => x && Array.isArray(x.days))
      .map((x) => ({ id: String(x.id || uid()), savedAt: Number(x.savedAt) || 0, days: normDays(x.days) }));
    return withOptional(out, 'saved', saved.length ? saved : null);
  }

  function normalize(d) {
    if (!d || typeof d !== 'object') throw new Error('El archivo no es un JSON de rutina válido.');
    const days = d.routine && d.routine.days;
    if (!Array.isArray(days)) throw new Error('Falta "routine.days" en el archivo.');
    return {
      version: 1,
      weightUnit: normUnit(d.weightUnit),
      routineUpdatedAt: Number(d.routineUpdatedAt) || 0,   // marca de tiempo para la sincronización
      // Comentarios por ejercicio para próximas sesiones: { nombreNormalizado: texto }.
      // Viven FUERA de routine.days, así "Importar solo la rutina" no los borra.
      exerciseComments: normComments(d.exerciseComments),
      // Ejercicios unidos: { clave vieja: clave nueva }. También fuera de routine.
      exerciseAliases: normAliases(d.exerciseAliases),
      // Registro de peso corporal [{ date, kg }]: cada valor rige hasta el siguiente. Fuera de routine.
      bodyweights: normBodyweights(d.bodyweights),
      routine: normRoutine(d.routine),
      sessions: (Array.isArray(d.sessions) ? d.sessions : []).map(normSession),
    };
  }

  /* ---------- persistencia ---------- */

  /** Guarda todo el estado. Se llama después de cada cambio. */
  function commit(silent) {
    if (!canWrite()) return false;
    let ok = true;
    try {
      localStorage.setItem(KEY, JSON.stringify(state));
    } catch (err) {
      // Sin lugar: lo actual vale más que las copias automáticas. Primero se deja solo la más nueva;
      // si tampoco alcanza, se sacan todas. Se reintenta en cada paso.
      try {
        try { localStorage.removeItem(DAILY_KEY); localStorage.setItem(KEY, JSON.stringify(state)); if (ok) markWritten(); if (!silent && Store.onCommit) Store.onCommit(); return ok; } catch (e0) { /* sigue */ }
        const list = readBackups();
        if (!list.length) throw err;
        try {
          localStorage.setItem(BACKUP_KEY, JSON.stringify(list.slice(0, 1)));
          localStorage.setItem(KEY, JSON.stringify(state));
        } catch (err1) {
          localStorage.removeItem(BACKUP_KEY);
          localStorage.setItem(KEY, JSON.stringify(state));
        }
      } catch (err2) {
        ok = false;
        if (Store.onSaveError) Store.onSaveError(err2);
      }
    }
    if (ok) markWritten();
    // Avisa a cloud.js para que suba los cambios. Los guardados "silenciosos"
    // (los que vienen de la nube) no lo disparan, para no generar un ciclo.
    if (!silent && Store.onCommit) Store.onCommit();
    return ok;
  }

  /** ¿Esta pestaña puede guardar? No, si otra tomó el control o guardó después que esta. */
  function canWrite() {
    if (active) {
      let rev = null;
      try { rev = localStorage.getItem(REV_KEY); } catch (e) { return true; }
      if (rev === lastRev) return true;
    }
    if (active) { active = false; if (Store.onInactive) Store.onInactive(); }
    return false;
  }

  /** Deja la marca de "guardé yo, versión N". */
  function markWritten() {
    const rev = tabId + ':' + (++revN);
    try { localStorage.setItem(REV_KEY, rev); lastRev = rev; } catch (e) {
      try { lastRev = localStorage.getItem(REV_KEY); } catch (e2) { /* nada */ }
    }
  }

  /** Esta pestaña pasa a ser la que guarda (se abrió, se volvió a ella o se tocó el aviso).
   *  Si otra guardó mientras tanto, recarga esos datos. Devuelve true si recargó. */
  function claimTab() {
    let rev = null, raw = null;
    try { rev = localStorage.getItem(REV_KEY); raw = localStorage.getItem(KEY); } catch (e) { /* nada */ }
    let reloaded = false;
    if (rev !== lastRev && raw) {
      try { state = normalize(JSON.parse(raw)); reloaded = true; } catch (e) { /* se queda con lo que tiene */ }
    }
    lastRev = rev;
    active = true;
    try { localStorage.setItem(TAB_KEY, tabId + ':' + Date.now()); } catch (e) { /* nada */ }
    return reloaded;
  }

  // Otra pestaña tomó el control: esta queda en pausa (deja de guardar) hasta que se vuelva a usar.
  global.addEventListener('storage', (e) => {
    if (e.key === TAB_KEY && e.newValue && e.newValue.split(':')[0] !== tabId && active) {
      active = false;
      if (Store.onInactive) Store.onInactive();
    }
  });

  /** Copias automáticas guardadas: [{ at, reason, owner, state }], la más nueva primero.
   *  Acepta el formato viejo (una sola copia = el estado crudo). */
  function readBackups() {
    try {
      const raw = JSON.parse(localStorage.getItem(BACKUP_KEY));
      if (Array.isArray(raw)) return raw.filter((b) => b && b.state);
      if (raw && raw.routine) return [{ at: 0, reason: '', owner: null, state: raw }];
    } catch (e) { /* nada */ }
    return [];
  }

  /** Copia de seguridad local del estado actual (antes de sobrescribirlo). Se guardan las últimas
   *  MAX_BACKUPS, así una segunda operación no pisa la copia de la primera. reason: 'import' |
   *  'reset-routine' | 'cuenta' | 'nube' | 'recuperar'. owner = la cuenta dueña de esos datos. */
  function backup(reason) {
    let owner = null;
    try { owner = localStorage.getItem(OWNER_KEY); } catch (e) { /* nada */ }
    const list = readBackups();
    const snap = JSON.stringify(state), sig = contentSig(state);
    if (list.some((b) => contentSig(b.state) === sig)) return;   // ya hay una copia con lo mismo: no se repite
    list.unshift({ at: Date.now(), reason: reason || '', owner, state: JSON.parse(snap) });
    // Las MAX_BACKUPS más nuevas + una de resguardo: la más nueva que tenga al menos ANCHOR_DAYS días (o, si no hay,
    // la más vieja). Así varias copias seguidas (ej. al recuperar datos) no descartan la de antes de un problema.
    const old = list.slice(MAX_BACKUPS), limit = Date.now() - ANCHOR_DAYS * 864e5;
    const anchor = old.find((b) => (b.at || 0) <= limit) || old[old.length - 1];
    const keep = list.slice(0, MAX_BACKUPS).concat(anchor ? [anchor] : []);
    // Si no entran todas se descartan las del medio: quedan las más nuevas y la más vieja (con lugar para una, la nueva).
    for (let n = keep.length; n > 0; n--) {
      try { localStorage.setItem(BACKUP_KEY, JSON.stringify(n > 1 ? [...keep.slice(0, n - 1), keep[keep.length - 1]] : keep.slice(0, 1))); return; } catch (e) { /* probar con menos */ }
    }
  }
  const ANCHOR_DAYS = 7;
  /** Huella del CONTENIDO de un estado (sin marcas de tiempo de sincronización): dos copias con la misma huella
   *  tienen los mismos datos. */
  function contentSig(st) {
    if (!st) return '';
    const txt = JSON.stringify({ ...st, routineUpdatedAt: 0,
      sessions: (Array.isArray(st.sessions) ? st.sessions : []).map((x) => (x ? { ...x, updatedAt: 0 } : x)) });
    let h = 5381;
    for (let i = 0; i < txt.length; i++) h = ((h << 5) + h + txt.charCodeAt(i)) | 0;
    return txt.length + ':' + h;
  }

  /* Copias diarias: una por día (la primera vez que se abre la app ese día), las últimas 7. Van aparte
     de las 3 copias por acciones, así ninguna acción las descarta. */
  const DAILY_KEY = 'gymapp.v1.daily';
  const MAX_DAILY = 7;
  function readDaily() {
    try { const l = JSON.parse(localStorage.getItem(DAILY_KEY)); return Array.isArray(l) ? l.filter((b) => b && b.state) : []; }
    catch (e) { return []; }
  }
  function dailyBackup() {
    if (!state || !state.sessions.some((s) => s.finished)) return;
    const day = todayStr(), list = readDaily();
    if (list[0] && (list[0].day === day || contentSig(list[0].state) === contentSig(state))) return;   // ya hay de hoy, o nada cambió
    let owner = null;
    try { owner = localStorage.getItem(OWNER_KEY); } catch (e) { /* nada */ }
    list.unshift({ at: Date.now(), day, reason: 'diaria', owner, state: JSON.parse(JSON.stringify(state)) });
    for (let n = Math.min(list.length, MAX_DAILY); n > 0; n--) {   // si no entran todas, menos (nunca a costa de los datos)
      try { localStorage.setItem(DAILY_KEY, JSON.stringify(list.slice(0, n))); return; } catch (e) { /* probar con menos */ }
    }
  }
  const summary = (b, cur) => ({
    at: b.at, reason: b.reason, mine: !b.owner || b.owner === cur, sig: contentSig(b.state),
    sessions: Array.isArray(b.state.sessions) ? b.state.sessions.filter((s) => s && s.finished !== false).length : 0,
    days: b.state.routine && Array.isArray(b.state.routine.days) ? b.state.routine.days.length : 0,
  });
  const listDaily = () => readDaily().map((b) => summary(b, localOwner()));
  /** Vuelve a la copia `at` de esa lista, si es de esta cuenta. */
  function restoreFrom(list, at) {
    const b = list.find((x) => x.at === at);
    return !!b && summary(b, localOwner()).mine && restoreState(b.state);
  }
  const restoreDaily = (at) => restoreFrom(readDaily(), at);
  const restoreBackup = (at) => restoreFrom(readBackups(), at);

  /** Sesiones que en alguna copia local (automática o diaria, de esta cuenta) estaban marcadas como complemento
   *  y ahora no: la subida de un dispositivo con una versión anterior a los complementos (gym-v63) les sacó la
   *  marca, y cada una repite un día y deja ciclos incompletos. [{ id, date, dayName }] */
  function lostExtras() {
    let cur = null;
    try { cur = localStorage.getItem(OWNER_KEY); } catch (e) { /* nada */ }
    const out = new Map();
    [...readBackups(), ...readDaily()].forEach((b) => {
      if (!summary(b, cur).mine || !Array.isArray(b.state.sessions)) return;
      b.state.sessions.forEach((old) => {
        if (!old || old.extra !== true || out.has(old.id)) return;
        const s = find(state.sessions, old.id);
        if (s && s.finished && !s.extra) out.set(s.id, { id: s.id, date: s.date, dayName: s.dayName });
      });
    });
    return [...out.values()].sort((a, b) => (a.date < b.date ? -1 : 1));
  }
  /** Vuelve a marcar como complemento las sesiones de lostExtras(). Solo cambia esa marca (no quita ejercicios).
   *  Devuelve cuántas marcó. */
  function recoverExtras() {
    const list = lostExtras();
    if (!list.length) return 0;
    list.forEach((x) => { find(state.sessions, x.id).extra = true; });
    allowBulk();                                 // cambio pedido a propósito: puede tocar más de 3 sesiones
    commit();
    return list.length;
  }

  /** Lo que la subida de una versión vieja (anterior a "Mis rutinas", gym-v54) le pudo sacar a los datos y que
   *  sirve para medir los ciclos: con qué rutina se hizo cada sesión (routineId), las rutinas guardadas
   *  (routine.saved), cuál era la de antes (routine.legacy) y el id de la actual. Sin eso, las sesiones de una
   *  rutina vieja de 3 días se miden con la actual de 4 y todos esos ciclos quedan incompletos.
   *  Lo busca en las copias locales de esta cuenta (de la más nueva a la más vieja) y solo completa lo que falta.
   *  Devuelve { sessions, saved, legacy, id } (cantidades / booleanos) o null si no hay nada que recuperar. */
  function lostRoutineInfo(apply) {
    let cur = null;
    try { cur = localStorage.getItem(OWNER_KEY); } catch (e) { /* nada */ }
    const r = state.routine, out = { sessions: 0, saved: 0, legacy: false, id: false };
    const sameDays = (a, b) => a.length === b.length && a.every((d) => b.some((x) => x && x.id === d.id));
    const touched = new Set(), have = new Set((r.saved || []).map((x) => x.id));
    let id = r.id || null, legacy = r.legacy || null;
    const saved = (r.saved || []).slice();
    [...readBackups(), ...readDaily()].sort((a, b) => (b.at || 0) - (a.at || 0)).forEach((b) => {
      if (!summary(b, cur).mine) return;
      const br = b.state.routine || {};
      if (!id && br.id && Array.isArray(br.days) && sameDays(r.days, br.days)) { id = String(br.id); out.id = true; }
      if (!legacy && br.legacy) { legacy = String(br.legacy); out.legacy = true; }
      (Array.isArray(br.saved) ? br.saved : []).forEach((x) => {
        if (!x || !x.id || have.has(x.id) || x.id === id || !Array.isArray(x.days)) return;
        have.add(x.id); saved.push({ id: String(x.id), savedAt: Number(x.savedAt) || 0, days: normDays(x.days) }); out.saved++;
      });
      (Array.isArray(b.state.sessions) ? b.state.sessions : []).forEach((old) => {
        if (!old || !old.routineId || touched.has(old.id)) return;
        const s = find(state.sessions, old.id);
        if (!s || s.routineId) return;
        touched.add(s.id); out.sessions++;
        if (apply) s.routineId = String(old.routineId);
      });
    });
    if (!out.sessions && !out.saved && !out.legacy && !out.id) return null;
    if (apply) {
      const next = { days: r.days };
      withOptional(next, 'id', id);
      withOptional(next, 'legacy', legacy);
      state.routine = withOptional(next, 'saved', saved.length ? saved : null);
      allowBulk();                               // pedido a propósito: puede tocar muchas sesiones
      commit();
    }
    return out;
  }
  const recoverRoutineInfo = () => lostRoutineInfo(true);

  /** Cuando no hay copia para recuperar la rutina anterior (lostRoutineInfo = null) y nada dice de qué rutina es
   *  cada sesión: ¿desde qué fecha se usa la actual? Propone el comienzo del ciclo en que apareció por primera vez
   *  el último día que se agregó (ej.: Día 4). null si no hace falta (hay rutina anterior anotada o no hay datos). */
  function routineSplitSuggestion() {
    const r = state.routine;
    if (r.legacy || (r.saved || []).length) return null;
    const fin = sortedSessions().filter((s) => s.finished && !s.extra);
    if (!fin.length || fin.some((s) => s.routineId)) return null;
    const days = r.days.filter((d) => d.exercises.length);
    const firstOf = days.map((d) => fin.findIndex((s) => isDay(s, d))).filter((i) => i > 0);
    if (!firstOf.length) return null;
    const i = Math.max(...firstOf);
    const c = cycles().list.find((x) => x.ids.includes(fin[i].id));
    return c ? c.start : fin[i].date;
  }

  /** Arma la rutina anterior con las sesiones de antes de `date` (sus días y, de cada uno, los ejercicios de su
   *  última sesión), la deja en "Mis rutinas" como dueña de esas sesiones (legacy) y anota la actual en las de
   *  `date` en adelante. Así cada ciclo se mide con su rutina. Devuelve { before, after } o null. */
  function splitRoutineAt(date) {
    if (!isDateStr(date)) return null;
    const r = state.routine;
    const fin = sortedSessions().filter((s) => s.finished);
    const before = fin.filter((s) => s.date < date), after = state.sessions.filter((s) => s.date >= date);
    if (!before.length) return null;
    const byDay = new Map();
    before.forEach((s) => byDay.set(s.dayId || normName(s.dayName), s));            // queda la última de cada día
    const oldDays = [...byDay.values()]
      .sort((a, b) => String(a.dayName).localeCompare(String(b.dayName), 'es', { numeric: true }))
      .map((s) => ({ id: s.dayId || uid(), name: s.dayName || 'Día',
        exercises: s.exercises.map((ex) => ({ name: ex.name, sets: (ex.target && ex.target.sets) || ex.sets.length || 3,
          reps: (ex.target && ex.target.reps) || '' })) }));
    backup('rutina');
    const oldId = uid(), curId = r.id || uid();
    const next = { days: r.days, id: curId, legacy: oldId };
    state.routine = withOptional(next, 'saved', [...(r.saved || []), { id: oldId, savedAt: Date.now(), days: normDays(oldDays) }]);
    after.forEach((s) => { if (!s.routineId) s.routineId = curId; });
    allowBulk();
    commit();
    return { before: before.length, after: after.length };
  }

  /** Vuelve a un estado completo (una copia local o de la nube). Lo de ahora queda como copia. */
  function restoreState(raw) {
    let next;
    try { next = normalize(raw); } catch (e) { return false; }
    allowBulk();
    backup('recuperar');
    state = next;
    commit();
    return true;
  }

  /** Resumen de las copias para mostrarlas en Datos (sin el estado completo). mine = es de la cuenta
   *  actual (o de nadie): las de otra cuenta de este teléfono no se ofrecen, para no mezclar datos. */
  const listBackups = () => readBackups().map((b) => summary(b, localOwner()));

  /** Músculos de la rutina: los ejercicios de `dstDays` sin músculos los toman de `srcDays` (mismo id o,
   *  si no, mismo nombre). Así una versión de la rutina sin músculos no borra los que había. Devuelve cuántos. */
  function fillRoutineGaps(dstDays, srcDays) {
    const src = (srcDays || []).flatMap((d) => (d && d.exercises) || []).filter((e) => e && e.muscles);
    let n = 0;
    (dstDays || []).forEach((d) => (d.exercises || []).forEach((e) => {
      if (e.muscles) return;
      const o = src.find((x) => x.id === e.id) || src.find((x) => exKey(x.name) === exKey(e.name));
      const m = o && normMuscles(o.muscles);
      if (m) { e.muscles = m; n++; }
    }));
    return n;
  }

  /** Completa RIR (por serie) y RPE (por ejercicio) que falten en `dst` tomándolos de `src`, otra versión de
   *  la MISMA sesión (una copia automática o la de la nube). Solo donde coinciden el ejercicio (mismo nombre,
   *  en orden) y la serie (misma posición, peso y reps). Nunca pisa un valor que ya está. No guarda.
   *  Devuelve cuántos valores completó. */
  function fillEffort(dst, src) {
    if (!dst || !Array.isArray(dst.exercises) || !src || !Array.isArray(src.exercises)) return 0;
    const from = normSession(src);
    const used = new Set();
    const same = (a, b) => (a == null ? null : Number(a)) === (b == null ? null : Number(b));
    let n = 0;
    dst.exercises.forEach((ex) => {
      const j = from.exercises.findIndex((x, k) => !used.has(k) && exKey(x.name) === exKey(ex.name));
      if (j < 0) return;
      used.add(j);
      const sx = from.exercises[j];
      if (ex.rpe == null && sx.rpe != null) { ex.rpe = sx.rpe; n++; }
      (ex.sets || []).forEach((st, i) => {
        const ss = sx.sets[i];
        if (!st || !ss || st.rir != null || ss.rir == null) return;
        if (!same(st.weight, ss.weight) || !same(st.reps, ss.reps)) return;
        st.rir = ss.rir; n++;
      });
      (ex.sets || []).forEach((st, i) => {              // notas de la serie: tampoco se pierden
        const ss = sx.sets[i];
        if (st && ss && !st.note && ss.note && same(st.weight, ss.weight) && same(st.reps, ss.reps)) { st.note = ss.note; n++; }
      });
    });
    return n;
  }

  /** Carga la rutina de ejemplo (la de quien instala la app por primera vez): primero ejemplo.json
   *  por fetch; si no se puede (por ej. al abrir index.html con file://), su copia en seed.js. */
  async function loadSeed() {
    try {
      const res = await fetch('ejemplo.json', { cache: 'no-store' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return await res.json();
    } catch (e) {
      if (global.EXAMPLE_DATA) return global.EXAMPLE_DATA;
      throw new Error('No se pudo cargar la rutina de ejemplo.');
    }
  }

  /** Inicializa: lee localStorage o, en el primer inicio, carga el seed. */
  async function init() {
    let raw = null;
    try { raw = localStorage.getItem(KEY); lastRev = localStorage.getItem(REV_KEY); } catch (e) { /* sin acceso */ }
    try { localStorage.setItem(TAB_KEY, tabId + ':' + Date.now()); } catch (e) { /* nada */ }   // ahora escribe esta
    if (raw) {
      try {
        state = normalize(JSON.parse(raw));
        return state;
      } catch (e) {
        // Datos dañados: los guardo aparte y arranco de cero.
        try { localStorage.setItem(KEY + '.corrupt', raw); } catch (e2) { /* nada */ }
      }
    }
    state = normalize(await loadSeed());
    commit();
    return state;
  }

  /* ---------- rutina: días ---------- */

  const find = (arr, id) => arr.find((x) => x.id === id);
  function move(arr, idx, dir) {
    const j = idx + dir;
    if (idx < 0 || j < 0 || j >= arr.length) return;
    [arr[idx], arr[j]] = [arr[j], arr[idx]];
  }

  function addDay() {
    const day = { id: uid(), name: 'Día ' + (state.routine.days.length + 1), exercises: [] };
    state.routine.days.push(day);
    commit();
    return day;
  }
  function deleteDay(id) {
    state.routine.days = state.routine.days.filter((d) => d.id !== id);
    commit();
  }
  /** Deshacer un borrado: vuelve a poner el día en su lugar. */
  function reinsertDay(day, index) {
    if (find(state.routine.days, day.id)) return false;
    state.routine.days.splice(Math.min(index, state.routine.days.length), 0, day);
    commit();
    return true;
  }
  function moveDay(id, dir) {
    move(state.routine.days, state.routine.days.findIndex((d) => d.id === id), dir);
    commit();
  }

  /* ---------- barra: discos por lado ↔ total ---------- */

  const round2 = (n) => Math.round(n * 100) / 100;
  /** Total = barra + 2 × discos por lado. */
  const barTotal = (bar, side) => (side == null || bar == null ? null : round2(bar + 2 * side));
  /** Discos por lado de una serie: el guardado o, si falta (datos viejos), deducido del total. */
  function sideOf(st, bar) {
    if (!st) return null;
    if (st.side != null) return st.side;
    if (st.weight == null || bar == null) return null;
    return st.weight >= bar ? round2((st.weight - bar) / 2) : null;
  }

  /* ---------- bloques: cantidad ↔ total ---------- */

  /** Total de una máquina con bloques: bloques × 5 kg. */
  const bricksTotal = (bricks) => (bricks == null ? null : round2(bricks * BRICK_KG));
  /** Ladrillos de una serie: los guardados o, si faltan (datos viejos), deducidos del total. */
  function bricksOf(st) {
    if (!st) return null;
    if (st.bricks != null) return st.bricks;
    return st.weight != null ? round2(st.weight / BRICK_KG) : null;
  }

  /** Series de calentamiento sugeridas antes de un peso de trabajo: [{ w, reps }]. Solo se muestran,
   *  nunca se guardan. mode 'bar' (bar = peso de la barra), 'bricks' o 'plain'; step = salto de carga. */
  function warmupRamp(work, mode, bar, step, discs) {
    if (!(work > 0)) return [];
    const fit = (w) => discs ? ([...discs].reverse().find((d) => d <= w) ?? 0) : mode === 'bar' ? bar + 2 * Math.floor((w - bar) / 2 / 1.25) * 1.25   // discos de a 1,25 por lado
      : mode === 'bricks' ? Math.floor(w / BRICK_KG) * BRICK_KG : Math.floor(w / step) * step;
    const out = mode === 'bar' && bar > 0 && bar <= work * 0.6 ? [{ w: bar, reps: 10 }] : [];
    for (const [pct, reps] of [[0.5, 8], [0.7, 5], [0.85, 3]]) {
      const w = round2(fit(work * pct));
      if (w > 0 && w < work && (mode !== 'bar' || w >= bar) && (!out.length || w > out[out.length - 1].w)) out.push({ w, reps });
    }
    return out;
  }

  /** Cambia la barra de un ejercicio en la sesión: se conservan los discos por lado
   *  y se recalculan los totales (también los del drop). */
  function setSessionBar(ex, bar) {
    const old = ex.bar;
    ex.bar = bar;
    ex.sets.forEach((st) => {
      st.side = sideOf(st, old);
      if (st.side != null) st.weight = barTotal(bar, st.side);
      if (st.drop) {
        st.drop.side = sideOf(st.drop, old);
        if (st.drop.side != null) st.drop.weight = barTotal(bar, st.drop.side);
      }
    });
    commit();
  }

  /** Barras (kg) ya usadas en un ejercicio, para ofrecerlas como botones. */
  function barsUsed(name) {
    const key = exKey(name), out = new Set();
    state.sessions.forEach((s) => s.exercises.forEach((ex) => {
      if (ex.bar != null && exKey(ex.name) === key) out.add(ex.bar);
    }));
    return [...out];
  }

  /* ---------- rutina: ejercicios ---------- */

  /** Vincula / desvincula un ejercicio con el SIGUIENTE como superserie. */
  function toggleSuperset(dayId, exId) {
    const day = find(state.routine.days, dayId);
    if (!day) return;
    const list = day.exercises;
    const i = list.findIndex((e) => e.id === exId);
    if (i < 0 || i >= list.length - 1) return;
    const runs = groupRuns(list);
    const run = (k) => runs.find((r) => r.includes(k));
    if (list[i].group && list[i].group === list[i + 1].group) {
      // Desvincular: se corta la racha entre i e i+1 (cada parte con 2+ ejercicios sigue siendo superserie).
      const left = run(i).filter((k) => k <= i), right = run(i).filter((k) => k > i);
      [left, right].forEach((part) => { const g = part.length >= 2 ? uid() : ''; part.forEach((k) => { list[k].group = g; }); });
    } else {
      const g = list[i].group || list[i + 1].group || uid();
      [...run(i), ...run(i + 1)].forEach((k) => { list[k].group = g; });
    }
    commit();
  }

  function addExercise(dayId) {
    const day = find(state.routine.days, dayId);
    if (!day) return null;
    const ex = normExercise({ name: 'Nuevo ejercicio', sets: 3, reps: '10' });
    day.exercises.push(ex);
    commit();
    return ex;
  }
  function deleteExercise(dayId, exId) {
    const day = find(state.routine.days, dayId);
    if (day) { day.exercises = day.exercises.filter((e) => e.id !== exId); commit(); }
  }
  /** Deshacer un borrado: vuelve a poner el ejercicio en su lugar (false si el día ya no existe). */
  function reinsertExercise(dayId, ex, index) {
    const day = find(state.routine.days, dayId);
    if (!day || find(day.exercises, ex.id)) return false;
    day.exercises.splice(Math.min(index, day.exercises.length), 0, ex);
    commit();
    return true;
  }
  function moveExercise(dayId, exId, dir) {
    const day = find(state.routine.days, dayId);
    if (day) { move(day.exercises, day.exercises.findIndex((e) => e.id === exId), dir); commit(); }
  }

  /** Mueve un ejercicio a una posición exacta del mismo día (equivale a varios Subir/Bajar seguidos). */
  function moveExerciseTo(dayId, exId, to) {
    const day = find(state.routine.days, dayId);
    if (!day) return;
    const from = day.exercises.findIndex((e) => e.id === exId);
    if (from < 0 || to < 0 || to >= day.exercises.length || to === from) return;
    day.exercises.splice(to, 0, day.exercises.splice(from, 1)[0]);
    commit();
  }

  /** Pasa un ejercicio a otro día (al final), conservando todo: nombre, series, notas y músculos.
   *  Si estaba en una superserie, sale de ella. Devuelve true si lo movió. */
  function moveExerciseToDay(dayId, exId, toDayId) {
    const from = find(state.routine.days, dayId), to = find(state.routine.days, toDayId);
    if (!from || !to || from === to) return false;
    const i = from.exercises.findIndex((e) => e.id === exId);
    if (i < 0) return false;
    const ex = from.exercises.splice(i, 1)[0];
    const g = ex.group;
    if (g) {
      ex.group = '';
      const rest = from.exercises.filter((e) => e.group === g);
      if (rest.length < 2) rest.forEach((e) => { e.group = ''; });   // una superserie de uno solo deja de serlo
    }
    to.exercises.push(ex);
    commit();
    return true;
  }

  /* ---------- ejercicios unidos (alias) ---------- */

  /** Une el ejercicio `fromKey` con `toKey`: el historial viejo se ve junto con el nuevo. No cambia sesiones.
   *  Los comentarios de los dos se juntan en el nuevo. Devuelve true si se unió. */
  function joinExercises(fromKey, toKey) {
    const from = exKey(fromKey), to = exKey(toKey);
    if (!from || !to || from === to) return false;
    backup('unir');
    const al = state.exerciseAliases || (state.exerciseAliases = {});
    al[from] = to;
    const c = state.exerciseComments || (state.exerciseComments = {});
    if (c[from]) {
      c[to] = c[to] && c[to] !== c[from] ? (c[to] + '\n' + c[from]).slice(0, 2000) : c[from];
      delete c[from];
    }
    commit();
    return true;
  }

  /** Separa un ejercicio unido: vuelve a ser uno aparte. (El comentario que se juntó queda en el nuevo.) */
  function splitExercise(fromKey) {
    const al = state.exerciseAliases || {};
    if (!al[fromKey]) return false;
    delete al[fromKey];
    commit();
    return true;
  }

  /** Ejercicios que están unidos a `key`: [{ key, name }] (name = el último nombre con el que se guardó). */
  function aliasesOf(key) {
    const al = state.exerciseAliases || {};
    return Object.keys(al).filter((f) => exKey(f) === key).map((f) => {
      let name = f;
      sortedSessions().forEach((s) => s.exercises.forEach((ex) => { if (normName(ex.name) === f) name = ex.name; }));
      return { key: f, name };
    });
  }

  /* ---------- sesiones ---------- */

  const sortedSessions = () =>
    state.sessions.slice().sort((a, b) => (a.date === b.date ? a.created - b.created : a.date < b.date ? -1 : 1));

  /** Último registro del ejercicio (por nombre normalizado), excluyendo una sesión.
   *  Prioriza la última sesión del MISMO día de rutina (así "Banco plano" del Día 1
   *  se prellena con lo que hiciste el Día 1, no con el Día 3); si ese día nunca lo
   *  hizo, usa la más reciente de cualquier día. El historial para el gráfico sigue
   *  compartido por nombre. Devuelve { date, dayId, dayName, sets:[...hechas] } o null. */
  function lastEntry(name, excludeId, dayId) {
    const key = exKey(name);
    const list = sortedSessions().reverse();
    const search = (onlyDay) => {
      for (const s of list) {
        if (s.id === excludeId) continue;
        if (onlyDay && s.dayId !== dayId) continue;
        for (const ex of s.exercises) {
          if (exKey(ex.name) !== key) continue;
          const done = ex.sets.filter((st) => st.done);
          if (done.length) {
            return { date: s.date, dayId: s.dayId, dayName: s.dayName, bar: ex.bar != null ? ex.bar : null, rpe: ex.rpe ?? null,
                     sets: done.map((st) => Object.assign({}, st, { drop: st.drop ? Object.assign({}, st.drop) : null })) };
          }
        }
      }
      return null;
    };
    return (dayId && search(true)) || search(false);
  }

  const firstInt = (txt) => {
    const m = String(txt || '').match(/\d+/);
    return m ? Number(m[0]) : null;
  };

  /** Series de un ejercicio al empezar: con lo de la última vez (`last`) o, si no hay, lo de la rutina.
   *  ex: { usesBar, usesBricks, reps, targetWeight }. */
  function buildSets(ex, last, nSets, drop) {
    const lastBar = ex.usesBar && last && last.bar != null ? last.bar : null;
    const sets = [];
    for (let i = 0; i < nSets; i++) {
      const src = last ? (last.sets[i] || last.sets[last.sets.length - 1]) : null;
      const set = {
        weight: src ? src.weight : ex.targetWeight,
        side: null,
        bricks: null,                    // mismo orden de campos que normSet (ver huella de sincronización)
        reps: src ? src.reps : firstInt(ex.reps),
        drop: drop ? (src && src.drop ? Object.assign({}, src.drop) : blankDrop(ex.reps)) : null,
        note: '', done: false,
      };
      if (ex.usesBar) {
        // Con barra se recuerdan los DISCOS por lado. La barra arranca con la última usada
        // en este ejercicio (se cambia al entrenar); sin barra conocida, el total queda pendiente.
        set.side = src ? sideOf(src, lastBar) : null;
        set.weight = set.side != null ? barTotal(lastBar, set.side) : (src ? null : ex.targetWeight);
        if (set.drop) {
          set.drop.side = sideOf(set.drop, lastBar);
          if (set.drop.side != null) set.drop.weight = barTotal(lastBar, set.drop.side);
        }
      } else if (ex.usesBricks) {
        // Máquina con bloques: se recuerdan los LADRILLOS de la última sesión; total = bloques × 5.
        set.bricks = src ? bricksOf(src) : (ex.targetWeight != null ? round2(ex.targetWeight / BRICK_KG) : null);
        set.weight = bricksTotal(set.bricks);
        if (set.drop) {
          set.drop.bricks = bricksOf(set.drop);
          if (set.drop.bricks != null) set.drop.weight = bricksTotal(set.drop.bricks);
        }
      }
      sets.push(set);
    }
    return sets;
  }

  /** Crea una sesión en curso para el día, prellenando con la última sesión. */
  function startSession(dayId) {
    const day = find(state.routine.days, dayId);
    if (!day) return null;
    const runs = groupRuns(day.exercises);
    const session = {
      id: uid(), created: Date.now(), date: todayStr(),
      dayId: day.id, dayName: day.name,
      ...(state.routine.id ? { routineId: state.routine.id } : {}),   // mismo orden que normSession
      ...(deloadWeek() ? { deload: true } : {}),   // la descarga dura toda la semana; se puede desmarcar
      finished: false,
      exercises: day.exercises.map((ex, idx) => {
        const last = lastEntry(ex.name, null, day.id);
        // Superserie: los ejercicios de la racha comparten número de series (el mayor) y no usan drop.
        const run = runs.find((r) => r.includes(idx));
        const group = run.length > 1 ? ex.group : '';
        const nSets = run.length > 1 ? Math.max(...run.map((k) => day.exercises[k].sets)) : ex.sets;
        const drop = !group && isDropExercise(ex);
        const lastBar = ex.usesBar && last && last.bar != null ? last.bar : null;
        const sets = buildSets(ex, last, nSets, drop);
        return { name: ex.name, done: false, drop, group, usesBar: !!ex.usesBar,
                 usesBricks: !!ex.usesBricks && !ex.usesBar, bar: lastBar,   // mismo orden que normSession
                 target: { sets: nSets, reps: ex.reps, weight: ex.targetWeight }, sets };
      }),
    };
    state.sessions.push(session);
    commit();
    return session;
  }

  /** Map id de la tabla de fotos -> nombre que ya usa la persona. */
  function ownNames(idOf) {
    const mine = new Map();
    [...exerciseNames(), ...state.routine.days.flatMap((d) => d.exercises)].forEach(({ name }) => {
      const id = idOf(name);
      if (id && !mine.has(id)) mine.set(id, name);
    });
    return mine;
  }

  /** Ejercicios del mismo músculo principal para cambiar el de la sesión: [{ name, eq }], el más parecido primero.
   *  Sale de la tabla revisada (fotos.js). Si la persona ya usa uno, va con SU nombre: así sigue el mismo historial. */
  function alternatives(session, idx) {
    const ex = session && session.exercises[idx];
    if (!ex || typeof Fotos === 'undefined' || !Fotos.ALTS) return [];
    const idOf = (name) => (Fotos.of(exKey(name)) || {}).id;
    const cur = Fotos.ALTS.find((a) => a.id === idOf(ex.name)), mus = muscleFinder()(ex);
    const prim = (mus ? mus.primary : cur ? [cur.muscle] : []).flatMap((m) => (m === 'Espalda' ? BACK_MUSCLES : [m]));
    const today = new Set(session.exercises.map((e) => idOf(e.name)));
    const mine = ownNames(idOf);
    // Primero el mismo tipo de movimiento, después los que ya usa y, a igualdad, los de otro equipo (la máquina está ocupada).
    const score = (a) => (cur && a.comp === cur.comp ? 4 : 0) + (mine.has(a.id) ? 2 : 0) + (cur && a.eq !== cur.eq ? 1 : 0);
    return Fotos.ALTS.filter((a) => prim.includes(a.muscle) && !today.has(a.id))
      .sort((a, b) => prim.indexOf(a.muscle) - prim.indexOf(b.muscle) || score(b) - score(a))
      .map((a) => ({ name: mine.get(a.id) || a.name, eq: a.eq }));
  }

  /* Reemplazos cuando un ejercicio molesta, del más parecido al más suave. Base: Somerset y Pope, "Rock Solid Resilience"
     (2026), cap. 8, escaleras 8.1 a 8.5 y 8.7. Lo que no está en esas figuras (fondos, aperturas, jalones, remo con barra,
     prensa, estocadas, abdominales) sigue los mismos principios del capítulo. */
  const REMOS = ['Dumbbell_Incline_Row', 'One-Arm_Dumbbell_Row'];
  const PAIN = [
    { zone: 'Hombro', from: ['Barbell_Bench_Press_-_Medium_Grip', 'Barbell_Incline_Bench_Press_-_Medium_Grip', 'Decline_Barbell_Bench_Press', 'Close-Grip_Barbell_Bench_Press'],
      to: ['Close-Grip_Barbell_Bench_Press', 'Dumbbell_Floor_Press', 'Barbell_Incline_Bench_Press_-_Medium_Grip', 'Dumbbell_Bench_Press', 'Pushups', ...REMOS] },
    { zone: 'Hombro', from: ['Dumbbell_Bench_Press', 'Incline_Dumbbell_Press', 'Machine_Bench_Press', 'Dumbbell_Flyes', 'Incline_Dumbbell_Flyes', 'Butterfly', 'Cable_Crossover',
      'Dips_-_Triceps_Version', 'Bench_Dips', 'Dumbbell_Floor_Press', 'Pushups'],
      to: ['Dumbbell_Floor_Press', 'Pushups', ...REMOS] },
    { zone: 'Hombro', from: ['Barbell_Shoulder_Press', 'Arnold_Dumbbell_Press', 'Machine_Shoulder_Military_Press', 'Dumbbell_Shoulder_Press'],
      to: ['Dumbbell_Shoulder_Press', 'Incline_Dumbbell_Press', ...REMOS] },
    { zone: 'Hombro', from: ['Pullups', 'Chin-Up', 'V-Bar_Pullup'],
      to: ['Chin-Up', 'V-Bar_Pullup', 'Close-Grip_Front_Lat_Pulldown', 'Inverted_Row', 'Seated_Cable_Rows'] },
    { zone: 'Hombro', from: ['Wide-Grip_Lat_Pulldown', 'Wide-Grip_Pulldown_Behind_The_Neck', 'Close-Grip_Front_Lat_Pulldown'],
      to: ['Close-Grip_Front_Lat_Pulldown', 'Seated_Cable_Rows', 'Inverted_Row'] },
    { zone: 'Espalda baja', from: ['Barbell_Deadlift', 'Romanian_Deadlift', 'Good_Morning', 'One-Arm_Kettlebell_Swings', 'Sumo_Deadlift', 'Trap_Bar_Deadlift', 'Kettlebell_One-Legged_Deadlift'],
      to: ['Sumo_Deadlift', 'Trap_Bar_Deadlift', 'Barbell_Hip_Thrust', 'Kettlebell_One-Legged_Deadlift'] },
    { zone: 'Espalda baja', from: ['Barbell_Full_Squat', 'Smith_Machine_Squat', 'Hack_Squat', 'Barbell_Squat_To_A_Bench', 'Front_Barbell_Squat', 'Goblet_Squat'],
      to: ['Front_Barbell_Squat', 'Goblet_Squat', 'Split_Squat_with_Dumbbells', 'Dumbbell_Step_Ups', 'Barbell_Hip_Thrust'] },
    { zone: 'Espalda baja', from: ['Bent_Over_Barbell_Row', 'Reverse_Grip_Bent-Over_Rows'], to: [...REMOS, 'Lying_T-Bar_Row'] },
    { zone: 'Espalda baja', from: ['Tuck_Crunch', 'Cable_Crunch', 'Air_Bike', 'Russian_Twist', 'Flat_Bench_Lying_Leg_Raise', 'Hanging_Leg_Raise', 'Ab_Roller'],
      to: ['Plank', 'Dead_Bug', 'Pallof_Press'] },   // cap. 3 y 5: sin doblar ni girar la espalda con carga
    { zone: 'Rodilla', from: ['Barbell_Full_Squat', 'Front_Barbell_Squat', 'Smith_Machine_Squat', 'Hack_Squat', 'Goblet_Squat', 'Plie_Dumbbell_Squat', 'Split_Squat_with_Dumbbells',
      'Dumbbell_Lunges', 'Bodyweight_Walking_Lunge', 'Dumbbell_Step_Ups', 'Leg_Press', 'Leg_Extensions', 'Barbell_Squat_To_A_Bench'],
      to: ['Barbell_Squat_To_A_Bench', 'Romanian_Deadlift', 'Barbell_Deadlift', 'Good_Morning'] }
  ];

  /** Si un ejercicio molesta: [{ zone, alts: [{ name, eq }] }], solo las zonas que corresponden a ese ejercicio.
   *  Empieza en el escalón siguiente al actual y saltea lo que ya está en la sesión. No se guarda nada. */
  function painAlternatives(session, idx) {
    const ex = session && session.exercises[idx];
    if (!ex || typeof Fotos === 'undefined' || !Fotos.ALTS) return [];
    const idOf = (name) => (Fotos.of(exKey(name)) || {}).id, id = idOf(ex.name);
    const today = new Set(session.exercises.map((e) => idOf(e.name))), mine = ownNames(idOf);
    return PAIN.filter((p) => p.from.includes(id)).map((p) => ({ zone: p.zone,
      alts: p.to.slice(p.to.indexOf(id) + 1).filter((x) => !today.has(x))
        .map((x) => { const a = Fotos.ALTS.find((y) => y.id === x); return { name: mine.get(x) || a.name, eq: a.eq }; }) }))
      .filter((p) => p.alts.length);
  }

  /** Cambia un ejercicio de la sesión en curso por otro, SOLO en esta sesión (la rutina no se toca).
   *  Las series ya hechas quedan en el original; el nuevo va después con las que faltan y arranca con lo
   *  de su última vez. En una superserie el nuevo toma el lugar del original, que pasa aparte, antes de ella.
   *  Devuelve el índice del nuevo o -1. */
  function swapExercise(session, idx, name) {
    const ex = session && session.exercises[idx];
    name = String(name || '').trim().slice(0, 200);
    if (!ex || session.finished || !name || exKey(name) === exKey(ex.name)) return -1;
    const done = ex.sets.filter((st) => st.done);
    const nSets = Math.max(1, ex.sets.length - done.length);
    const last = lastEntry(name, session.id, session.dayId);
    const re = state.routine.days.flatMap((d) => d.exercises).find((e) => exKey(e.name) === exKey(name));
    const usesBar = last ? last.bar != null : !!(re && re.usesBar);
    const usesBricks = !usesBar && (last ? last.sets.some((st) => st.bricks != null) : !!(re && re.usesBricks));
    const reps = ex.target.reps;
    const nx = { name, done: false, drop: ex.drop, group: ex.group, usesBar, usesBricks,
                 bar: usesBar && last ? last.bar : null,   // mismo orden que normSession
                 // Series del plan, no las que quedaron: «Usar» ya pudo sacar una y el aviso la restaría de nuevo.
                 target: { sets: Math.max(nSets, (ex.target.sets || 0) - done.length), reps, weight: null },
                 sets: buildSets({ usesBar, usesBricks, reps, targetWeight: null }, last, nSets, ex.drop) };
    const from = ex.swappedFrom || ex.name;
    withOptional(nx, 'swappedFrom', exKey(from) === exKey(name) ? null : from);   // volver al original lo deja limpio
    if (!muscleMap().has(exKey(name))) withOptional(nx, 'muscles', normMuscles(suggestMuscles(name)));
    if (done.length) {
      ex.sets = done; ex.done = true;
      const first = groupRuns(session.exercises).find((r) => r.includes(idx))[0];
      session.exercises[idx] = nx;
      session.exercises.splice(first, 0, Object.assign(ex, { group: '' }));
    } else session.exercises[idx] = nx;
    commit();
    return done.length ? idx + 1 : idx;
  }

  /** Cierra la sesión: descarta series sin marcar y ejercicios vacíos. */
  function finishSession(id) {
    const s = find(state.sessions, id);
    if (!s) return null;
    s.exercises.forEach((ex) => { ex.sets = ex.sets.filter((st) => st.done); });
    // Los ejercicios sin ninguna serie se quitan, pero se anotan en `skipped` para que se vea que faltaron.
    // Al editar se suman a los anotados la primera vez (esos ya no están en la sesión).
    const gone = s.exercises.filter((ex) => !ex.sets.length).map((ex) => ex.name);
    s.exercises = s.exercises.filter((ex) => ex.sets.length > 0);
    const here = new Set(s.exercises.map((ex) => exKey(ex.name)));
    const skipped = [...new Set([...(s.skipped || []), ...gone])].filter((n) => !here.has(exKey(n)));
    delete s.skipped;
    // Solo la primera vez (no al editar). Si la sesión quedó abierta más del tope, la hora de fin no
    // es real (se terminó mucho después): no se guarda, para no inventar una duración.
    if (!s.finished && !s.finishedAt && Date.now() - s.created <= MAX_SESSION_MINUTES * 60000) s.finishedAt = Date.now();
    s.finished = true;
    withOptional(s, 'skipped', skipped.length ? skipped : null);   // último campo, como en normSession
    commit();
    return s;
  }

  function deleteSession(id) {
    state.sessions = state.sessions.filter((s) => s.id !== id);
    if (commit() && Store.onDelete) Store.onDelete(id);
  }
  /** Deshacer un borrado: vuelve a poner la sesión en el historial. */
  function reinsertSession(s) {
    if (find(state.sessions, s.id)) return false;
    state.sessions.push(s);
    commit();
    return true;
  }

  /* ---------- progresión ---------- */

  /** Lista de ejercicios con datos: [{ key, name }] ordenada alfabéticamente. */
  function exerciseNames() {
    const map = new Map(), canon = new Set();
    sortedSessions().forEach((s) => {
      if (!s.finished) return;
      s.exercises.forEach((ex) => {
        if (!ex.sets.some((st) => st.done)) return;
        const k = exKey(ex.name);
        // Queda el nombre más reciente; si hay ejercicios unidos, gana el nombre al que se unieron.
        if (normName(ex.name) === k || !canon.has(k)) map.set(k, ex.name);
        if (normName(ex.name) === k) canon.add(k);
      });
    });
    return Array.from(map, ([key, name]) => ({ key, name }))
      .sort((a, b) => a.name.localeCompare(b.name, 'es'));
  }

  /** Puntos por sesión terminada: peso máximo y volumen (Σ peso × reps). */
  function progress(key) {
    const points = [];
    let best = null;
    sortedSessions().forEach((s) => {
      if (!s.finished) return;
      let max = 0, maxReps = 0, vol = 0, found = false;
      s.exercises.forEach((ex) => {
        if (exKey(ex.name) !== key) return;
        ex.sets.forEach((st) => {
          if (!st.done) return;
          found = true;
          const w = st.weight || 0, r = st.reps || 0;
          vol += setVolume(st);
          if (w > max) { max = w; maxReps = r; } else if (w === max && r > maxReps) maxReps = r;
        });
      });
      if (!found) return;
      points.push({ date: s.date, maxWeight: max, volume: vol });
      if (!best || max > best.weight || (max === best.weight && maxReps > best.reps)) {
        best = { weight: max, reps: maxReps, date: s.date };
      }
    });
    return { points, best };
  }

  /* ---------- comentarios por ejercicio ---------- */

  /** Comentario guardado para un ejercicio (por nombre normalizado, igual que el historial). */
  const getExerciseComment = (name) => (state.exerciseComments || {})[exKey(name)] || '';

  /** Guarda (o borra, si queda vacío) el comentario de un ejercicio. Devuelve true si cambió. */
  function setExerciseComment(name, text) {
    const key = exKey(name);
    if (!key) return false;
    const v = String(text == null ? '' : text).trim().slice(0, 2000);
    const c = state.exerciseComments || (state.exerciseComments = {});
    if ((c[key] || '') === v) return false;
    if (v) c[key] = v; else delete c[key];
    commit();                                            // se sincroniza junto con la rutina
    return true;
  }

  /* ---------- volumen por sesión, por día y por ciclo ---------- */

  /** Volumen total de una sesión: Σ peso × reps de las series hechas (incluye la parte drop). */
  const sessionVolume = (s) => s.exercises.reduce((a, ex) =>
    a + ex.sets.filter((st) => st.done).reduce((b, st) => b + setVolume(st), 0), 0);

  /** ¿La sesión es de ese día de la rutina? Por identificador o, si no coincide (rutina reimportada
   *  con otros identificadores), por el nombre del día. */
  const isDay = (s, day) => s.dayId === day.id || (!!s.dayName && normName(s.dayName) === normName(day.name));

  /** Complementos que completan la sesión `s`: los `extra` de su día hasta la siguiente sesión real de ese día. */
  function extrasOf(s, sorted) {
    const day = { id: s.dayId, name: s.dayName }, out = [];
    if (s.extra || !s.finished || !state.sessions.some((o) => o.extra)) return out;
    const all = sorted || sortedSessions();
    for (let i = all.findIndex((o) => o.id === s.id) + 1; i > 0 && i < all.length; i++) {
      if (!all[i].finished || !isDay(all[i], day)) continue;
      if (!all[i].extra) break;
      out.push(all[i]);
    }
    return out;
  }

  /** Lo que de verdad quedó sin hacer en `s`, descontando lo completado por sus complementos. */
  function stillSkipped(s) {
    if (!(s.skipped || []).length) return [];
    const done = new Set(extrasOf(s).flatMap((o) => o.exercises.filter((ex) => ex.sets.some((st) => st.done)).map((ex) => exKey(ex.name))));
    return s.skipped.filter((n) => !done.has(exKey(n)));
  }

  /** Sesiones terminadas de un día de rutina, en orden: [{ date, volume }]. Un complemento se suma a su sesión. */
  const dayVolumes = (dayId) => {
    const day = find(state.routine.days, dayId);
    return sortedSessions()
      .filter((s) => s.finished && (day ? isDay(s, day) : s.dayId === dayId))
      .reduce((out, s) => {
        const v = sessionVolume(s), base = out[out.length - 1];
        if (s.extra && base) base.volume = round2(base.volume + v);
        else out.push({ date: s.date, volume: round2(v), skipped: stillSkipped(s), ...(s.deload ? { deload: true } : {}) });
        return out;
      }, []);
  };

  /** Por cada día de la rutina: última vez que se hizo ({ date, order } u null) y cuántas veces en
   *  los últimos `days` días. `order` = posición en el historial, para saber cuál se hizo antes.
   *  Los complementos no cuentan: recuperar un ejercicio de Día 2 el día de Día 4 no es "hacer Día 2"
   *  (si contaran, Día 2 pasaría a ser el más reciente y el sugerido saltaría a otro día). */
  function dayStats(days) {
    const fin = sortedSessions().filter((s) => s.finished && !s.extra), from = daysAgoStr(days || 28);
    const out = {};
    state.routine.days.forEach((d) => {
      let last = null, recent = 0;
      fin.forEach((s, i) => { if (isDay(s, d)) { last = { date: s.date, order: i }; if (s.date >= from) recent++; } });
      out[d.id] = { last, recent };
    });
    return out;
  }

  /** Ciclos: una vuelta por todos los días de la rutina, en cualquier orden. Se recorren las sesiones
   *  terminadas y el ciclo se cierra cuando:
   *   - ya estuvieron todos los días → completo;
   *   - se repite un día que ya estaba → incompleto (faltaron días; quedan en `missing`).
   *  Así un día salteado no deja el ciclo abierto para siempre, y si después se edita la rutina los
   *  límites de los ciclos viejos no cambian (solo qué días figuran como faltantes).
   *  El volumen del ciclo suma todas sus sesiones. */
  function cycles() {
    const r = state.routine;
    const daysOf = (R) => (R ? R.days.filter((d) => d.exercises.length) : []);   // un día vacío no se puede "hacer"
    const curDays = daysOf(r);
    const total = curDays.length;
    const list = [];
    if (!total) return { complete: 0, incomplete: 0, current: 0, total: 0, list, missing: [], since: null };
    // Cada sesión se mide con los días de SU rutina (la activa o una de "Mis rutinas"). Sin rutina
    // anotada: la de `legacy` (la que estaba activa al primer cambio) o, si nunca se cambió, la actual.
    const byId = new Map([[r.id || '', r], ...(r.saved || []).map((x) => [x.id, x])]);
    // Importada con gym-v52 y nunca cambiada después: lo de antes de importar es de la copia local.
    const loc = !r.id && !r.legacy && myRoutineBackup();
    const routineOf = (s) => {
      if (loc && !s.routineId && s.created < loc.at) return loc.routine;
      const k = s.routineId || r.legacy || r.id || '';
      return byId.has(k) ? byId.get(k) : null;
    };
    const keyOf = (s, days) => { const d = days.find((x) => isDay(s, x)); return d ? d.id : 'x:' + (normName(s.dayName) || s.dayId); };
    let acc = new Set(), tramo = [], R;
    const sorted = sortedSessions();
    const close = (changed) => {
      const days = daysOf(R);
      const volume = round2(tramo.flatMap((x) => [x, ...extrasOf(x, sorted)]).reduce((a, x) => a + sessionVolume(x), 0));
      // De otra rutina, o ninguna sesión es de un día de la rutina (rutina vieja, sin datos): no se le "piden" días.
      const old = R !== r || !days.some((d) => acc.has(d.id));
      const unknown = !R || !days.some((d) => acc.has(d.id));
      const missing = unknown ? [] : days.filter((d) => !acc.has(d.id)).map((d) => d.name);
      list.push({ n: list.length + 1, start: tramo[0].date, end: tramo[tramo.length - 1].date, sessions: tramo.length,
                  volume, avg: round2(volume / tramo.length), complete: !changed && !missing.length, missing, old, changed, unknown, ids: tramo.map((x) => x.id) });
      acc = new Set(); tramo = [];
    };
    sorted.forEach((s) => {
      if (!s.finished || s.extra) return;                  // un complemento no ocupa el lugar de un día
      const Rs = routineOf(s);
      if (tramo.length && Rs !== R) close(true);           // cambio de rutina: el ciclo se corta, no es incompleto
      R = Rs;
      const days = daysOf(R), k = keyOf(s, days);
      if (acc.has(k)) close(false);                        // se repitió un día: el ciclo anterior queda incompleto
      acc.add(k); tramo.push(s);
      if (days.length && days.every((d) => acc.has(d.id))) close(false);   // ya estuvieron todos: completo
    });
    const mine = R === r && tramo.length;                  // el ciclo en curso es de la rutina activa
    return {
      complete: list.filter((c) => c.complete && !c.unknown).length,   // de cualquier rutina conocida
       incomplete: list.filter((c) => !c.complete && !c.changed).length,
      current: mine ? curDays.filter((d) => acc.has(d.id)).length : 0, total, list,
      missing: mine ? curDays.filter((d) => !acc.has(d.id)).map((d) => d.name) : [],   // lo que falta del ciclo en curso
      since: mine ? tramo[0].date : null,
      open: mine ? tramo.map((x) => x.id) : [],            // sesiones del ciclo en curso
    };
  }

  /* ---------- métricas de Progreso ---------- */

  /** 1RM estimado (fórmula de Epley). Solo con series de 1 a E1RM_MAX_REPS reps. */
  function e1rm(weight, reps) {
    if (!(weight > 0) || !(reps >= 1) || reps > E1RM_MAX_REPS) return null;
    return reps === 1 ? weight : round2(weight * (1 + reps / 30));
  }

  /** Mejor 1RM estimado de cada sesión terminada de un ejercicio: [{ date, e1rm, weight, reps }].
   *  Usa la parte principal de cada serie (la parte drop se hace con fatiga y no cuenta). */
  function e1rmSeries(key) {
    const out = [];
    sortedSessions().forEach((s) => {
      if (!s.finished) return;
      let best = null;
      s.exercises.forEach((ex) => {
        if (exKey(ex.name) !== key) return;
        ex.sets.forEach((st) => {
          const v = st.done ? e1rm(st.weight, st.reps) : null;
          if (v != null && (!best || v > best.e1rm)) best = { date: s.date, e1rm: v, weight: st.weight, reps: st.reps };
        });
      });
      if (best) out.push(best);
    });
    return out;
  }

  /** Marcas nuevas de una sesión recién terminada: por ejercicio, si superó el mayor peso, el mejor 1RM
   *  estimado o el mayor volumen de las otras sesiones. Un ejercicio sin historial previo no cuenta
   *  (la primera vez no es un récord). [{ name, kinds: ['peso'|'1RM'|'volumen'], weight, e1rm, volume }] */
  function sessionPRs(id) {
    const s = find(state.sessions, id);
    if (!s || !s.finished) return [];
    const stat = (sess, key) => {
      let w = 0, e = 0, v = 0, any = false;
      sess.exercises.forEach((ex) => {
        if (exKey(ex.name) !== key) return;
        ex.sets.forEach((st) => {
          if (!st.done) return;
          any = true; v += setVolume(st);
          if ((st.weight || 0) > w) w = st.weight;
          const x = e1rm(st.weight, st.reps); if (x != null && x > e) e = x;
        });
      });
      return any ? { w, e, v } : null;
    };
    const others = sortedSessions().filter((o) => o.finished && o.id !== id);
    const out = [];
    s.exercises.forEach((ex) => {
      const key = exKey(ex.name), now = stat(s, key);
      if (!now || out.some((o) => o.key === key)) return;
      const prev = others.map((o) => stat(o, key)).filter(Boolean);
      if (!prev.length) return;
      const top = (f) => Math.max(...prev.map(f));
      const kinds = [];
      if (now.w > top((x) => x.w)) kinds.push('peso');
      const prevE = top((x) => x.e);
      if (prevE > 0 && now.e > prevE) kinds.push('1RM');   // sin 1RM anterior (todo a más de 10 reps) no es récord
      if (now.v > top((x) => x.v)) kinds.push('volumen');
      if (kinds.length) out.push({ key, name: ex.name, kinds, weight: now.w, e1rm: round2(now.e), volume: round2(now.v),
        before: { weight: top((x) => x.w), e1rm: round2(prevE), volume: round2(top((x) => x.v)) } });
    });
    return out;
  }

  /** Récords de un ejercicio: mayor peso, mejor 1RM estimado y mayor volumen en una sesión. */
  function records(key) {
    const { points, best } = progress(key);
    const e = e1rmSeries(key);
    const topE = e.reduce((a, x) => (!a || x.e1rm > a.e1rm ? x : a), null);
    const topV = points.reduce((a, x) => (!a || x.volume > a.volume ? x : a), null);
    return { weight: best, e1rm: topE, volume: topV ? { value: round2(topV.volume), date: topV.date } : null };
  }

  /** "YYYY-MM-DD" de hace n días. */
  function daysAgoStr(n) {
    const d = new Date(); d.setDate(d.getDate() - n);
    const p = (x) => String(x).padStart(2, '0');
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
  }

  /** Meta de reps de un ejercicio: [min, max] si la rutina escribe un rango ("8-12"); [n, n] si dice un
   *  número (o un drop set "10-10"): la meta es completar eso, no se inventa un rango. Tiempo → null. */
  function repRange(text, fallback) {
    const t = String(text ?? '').trim();
    const m = /^(\d+)\s*(?:[-–]\s*(\d+))?$/.exec(t);
    if (t && !m) return null;
    const a = m ? Number(m[1]) : Number(fallback) || 0, b = m && m[2] ? Number(m[2]) : 0;
    if (!(a >= 1)) return null;
    return [a, b > a ? b : a];
  }

  /** Drop set: la meta es completar las dos partes en todas las series del plan. `hist` son sesiones del mismo
   *  ejercicio (con .all = sus series hechas); `plan` = { sets, a, b } (reps de cada parte). */
  /** ¿El próximo salto es demasiado grande (>10 %) y todavía no pasó la meta en todas las series? Antes de subir, una rep más.
   *  Vale igual para series normales y drop sets. */
  const bigJump = (p, step) => step / p.weight > PROG_MAX_JUMP && Math.min(...p.reps) <= p.range[1];

  function dropProgression(hist, plan) {
    const { sets, a, b } = plan, cur = hist[hist.length - 1], prev = hist[hist.length - 2];
    const reps = (x) => x.all.reduce((n, st) => n + Math.min(a, st.reps || 0) + Math.min(b, (st.drop && st.drop.reps) || 0), 0);
    const full = (x) => x.all.filter((st) => st.weight >= x.weight && st.reps >= a && st.drop && st.drop.reps >= b).length >= sets;
    const hard = (x) => (x.rir != null ? x.rir <= 0.5 : x.rpe != null && x.rpe >= 9.5);
    const easy = (x) => (x.rir != null ? x.rir >= 2 : x.rpe != null && x.rpe <= 8);
    const spare = (x) => (x.rir != null ? x.rir >= 1 : x.rpe != null && x.rpe <= 9);   // al menos 1 rep de reserva
    const low = cur.all.filter((st) => st.weight === cur.weight && st.drop && st.drop.weight > 0).map((st) => st.drop.weight);
    const r = { verdict: 'reps', weight: cur.weight, range: [a, a], reps: cur.reps, sessions: 0, why: 'faltan reps para completar el plan',
                effort: cur.rir != null || cur.rpe != null,
                drop: { weight: low.length ? Math.max(...low) : null, reps: b, sets, done: reps(cur), total: sets * (a + b) } };
    const out = (verdict, why) => Object.assign(r, { verdict, why });
    if (cur.weight < prev.weight) return out('progresa', 'bajaste el peso');
    if (full(cur)) {
      if (cur.weight > prev.weight) return out('progresa', 'subiste el peso');
      if (!hard(cur) && (spare(cur) || full(prev))) return out('subir', 'completaste todas las series');
      return out('consolidar', hard(cur) ? 'completaste todo, pero al límite' : 'primera vez que completás todo');
    }
    if (cur.weight > prev.weight) return out('consolidar', 'subiste el peso y todavía no completás todas las reps');
    if (reps(cur) > reps(prev)) return out('reps', 'sumaste reps con el mismo peso');
    let n = 1;
    for (let i = hist.length - 2; i >= 0 && hist[i].weight === cur.weight && reps(hist[i]) >= reps(hist[i + 1]); i--) n++;
    r.sessions = n;
    return n >= PROG_STALL_SESSIONS && !easy(cur) ? out('estancado', `${n} sesiones con el mismo peso sin sumar reps`) : r;
  }

  /** Lo de una sesión de un ejercicio al peso de trabajo (el más alto con 2+ series hechas; si no, el más
   *  alto). Solo la parte principal de cada serie. null si no hay series hechas con peso y reps.
   *  rir = el de la serie más dura (el mínimo), no el promedio: RIR 3, 0, 0 es "al límite". rirs = el de cada serie. */
  function workSets(ex) {
    const done = ex.sets.filter((st) => st.done && st.weight > 0 && st.reps > 0);
    if (!done.length) return null;
    const count = new Map();
    done.forEach((st) => count.set(st.weight, (count.get(st.weight) || 0) + 1));
    const ws = [...count.keys()].sort((a, b) => b - a);
    const w = ws.find((x) => count.get(x) >= 2) ?? ws[0];
    const at = done.filter((st) => st.weight === w), rirs = at.filter((st) => st.rir != null).map((st) => st.rir);
    return { weight: w, reps: at.map((st) => st.reps), avg: at.reduce((a, st) => a + st.reps, 0) / at.length,
             rir: rirs.length ? Math.min(...rirs) : null, rirs: at.map((st) => st.rir ?? null), rpe: ex.rpe ?? null };
  }

  /** Doble progresión de un ejercicio: qué conviene hacer la próxima vez, según las últimas sesiones.
   *  Devuelve { verdict, weight, range, reps, sessions, why } o null (sin datos, tiempo o datos viejos).
   *  Capacidad de una serie = reps + RIR (lo que daba); manda la serie más floja. Subir = todas las series en el
   *  tope y capacidad ≥ tope + 1 (12 a RIR 1 = 13 a RIR 0 = listo). Sin RIR ni RPE: pasar la meta o completar el
   *  tope dos veces seguidas. Por debajo del tope, `next` = reps a buscar dejando 1 de reserva (mínimo +1).
   *  verdict: 'subir' (tope del rango con reserva: subí un salto y volvé al piso) · 'consolidar' (tope al
   *  límite: repetí el peso) · 'reps' (mismo peso, buscá +1 rep) · 'progresa' (subiste peso o reps) ·
   *  'estancado' (varias sesiones iguales con esfuerzo alto: no subas peso) · 'retroceso' (bajan las reps con
   *  esfuerzo alto: posible fatiga).
   *  Compara drop set solo con drop set y normal con normal; sin `drop`, el tipo de la última sesión. */
  function progressionOf(key, drop) {
    let hist = [], lastDate = '';   // lastDate: la última vez que lo hizo, con o sin drop, también en descarga
    sortedSessions().forEach((s) => {
      if (!s.finished) return;
      const ex = s.exercises.find((e) => exKey(e.name) === key);
      const w = ex && workSets(ex);
      if (w) lastDate = s.date;
      if (w && !s.deload) hist.push(Object.assign(w, { date: s.date, target: ex.target.reps, sets: ex.target.sets || ex.sets.length, drop: ex.drop,
                                          all: ex.sets.filter((st) => st.done) }));
    });
    if (!hist.length) return null;
    const kind = drop ?? hist[hist.length - 1].drop;
    hist = hist.filter((x) => x.drop === kind);
    if (!hist.length) return null;
    const cur = hist[hist.length - 1];
    const re = [state.routine, ...(state.routine.saved || [])].flatMap((r) => r.days).flatMap((d) => d.exercises).find((e) => exKey(e.name) === key);
    const text = String((re ? re.reps : cur.target) ?? '').trim(), sets = Number(re ? re.sets : cur.sets) || cur.sets;
    const range = repRange(text, hist[0].reps[0]);
    // Parate: hace mucho que no se hace. Se vuelve con menos peso, sin importar lo de antes.
    // Cuenta la última vez que lo hizo de cualquier forma: si la rutina pasó de drop set a series normales
    // (o al revés), las sesiones del otro tipo no se comparan, pero tampoco es un parate.
    if (lastDate <= daysAgoStr(PROG_BREAK_DAYS) && range) {
      const days = Math.round((Date.parse(todayStr()) - Date.parse(lastDate)) / 864e5);
      return { verdict: 'volver', weight: cur.weight, range, sets, reps: cur.reps, sessions: 0, days, effort: true,
               back: lastDate < daysAgoStr(PROG_MAX_DAYS) ? PROG_BACK_LONG : PROG_BACK, why: `hace ${days} días que no lo hacés` };
    }
    // Si el profe cambió el plan (series o reps), las sesiones con el plan viejo no se comparan (idea de openGym).
    let i = hist.length - 1;
    while (i > 0 && hist[i - 1].target === cur.target && hist[i - 1].sets === cur.sets) i--;
    hist = hist.slice(i);
    const prev = hist.length > 1 ? hist[hist.length - 2] : null;
    const d = kind && /^(\d+)(?:\s*[-–]\s*\1)?$/.exec(text);
    if (d) return prev ? dropProgression(hist, { sets, a: Number(d[1]), b: Number(d[1]) }) : null;
    if (!range) return null;
    const [lo, hi] = range;
    const hard = (x) => (x.rir != null ? x.rir <= 0.5 : x.rpe != null && x.rpe >= 9.5);   // al límite
    const easy = (x) => (x.rir != null ? x.rir >= 2 : x.rpe != null && x.rpe <= 8);      // con reserva
    // Capacidad: reps + RIR de cada serie (serie sin RIR: sus reps); sin RIR, RPE del ejercicio (RIR ≈ 10 − RPE).
    const cap = (x) => (x.rir != null ? Math.min(...x.reps.map((r, j) => r + (x.rirs[j] ?? 0)))
      : x.rpe != null ? Math.min(...x.reps) + Math.max(0, 10 - x.rpe) : null);
    // Con número fijo, "completar" es hacer todas las series del plan.
    const atTop = (x) => x.reps.every((r) => r >= hi) && (lo < hi || x.reps.length >= sets);
    const over = (x) => atTop(x) && x.reps.every((r) => r > hi);   // pasaste la meta en todas: esas reps de más son la reserva
    const ready = (x) => atTop(x) && (cap(x) != null ? cap(x) > hi : over(x));   // listo para subir con lo de una sola sesión
    const minR = Math.min(...cur.reps), c = cap(cur);
    const next = Math.min(hi, Math.max(minR + 1, c != null ? c - 1 : 0));   // reps a buscar con el mismo peso
    const out = (verdict, why) => ({ verdict, weight: cur.weight, range, sets, reps: cur.reps, sessions: 0, why, next,
                                     effort: cur.rir != null || cur.rpe != null });   // false: sin RIR ni RPE anotados
    if (prev && cur.weight > prev.weight && !ready(cur)) {   // subir y quedar debajo del rango = el salto fue grande: repetir antes de seguir
      return minR < lo ? out('consolidar', `subiste el peso y quedaste debajo de ${lo} reps`) : out('progresa', 'subiste el peso');
    }
    if (prev && cur.weight < prev.weight) return out('progresa', 'bajaste el peso');
    if (atTop(cur)) {
      // Peso que da las reps de la meta con el mismo 1RM estimado (Epley), con tope +10%: cuánto subir si sobró capacidad.
      const fit = (k) => Math.min(cur.weight * 1.1, cur.weight * (1 + k / 30) / (1 + hi / 30));
      const passed = `pasaste la meta (${minR} reps, meta ${hi})`;
      const n = (k) => `${k} ${k === 1 ? 'rep' : 'reps'}`;
      if (c != null) {
        // Regla "2 por 2" del ACSM: subir tras +2 reps sobre lo prescrito en dos sesiones seguidas. Acá, con la capacidad
        // (reps + RIR): 2 reps de más de una vez, o 1 rep de más en dos sesiones con el mismo peso (reps realmente hechas sobre la meta: sube igual, decisión de Bryan 2026-12-05). El RIR cerca del fallo es más fiable.
        if (c > hi && c < hi + 2 && minR <= hi && !(prev && prev.weight === cur.weight && ready(prev))) {
          return Object.assign(out('consolidar', `llegaste a ${hi} con ${n(c - hi)} de reserva`), { plus: true });
        }
        if (c > hi) return Object.assign(out('subir', minR > hi ? passed + (c > minR ? ` con ${n(c - minR)} de reserva` : '')
          : `llegaste a ${hi} con ${n(c - hi)} de reserva`), { fit: fit(c) });
        return out('consolidar', lo < hi ? 'llegaste al tope del rango, pero al límite (RIR 0)' : 'completaste todo, pero al límite (RIR 0)');
      }
      if (over(cur)) return Object.assign(out('subir', passed), { fit: fit(minR) });
      if (prev && atTop(prev)) return out('subir', (lo < hi ? 'llegaste al tope del rango' : 'completaste el plan') + ' dos veces seguidas');
      return out('consolidar', lo < hi ? 'primera vez en el tope del rango' : 'primera vez que completás todo');
    }
    if (!prev) return null;   // una sola sesión con este plan, sin completarlo: todavía no se opina
    if (cur.avg > prev.avg) return out('reps', 'sumaste reps con el mismo peso');
    // Mismo peso sin más reps: cuántas sesiones seguidas así (desde la última mejora).
    let n = 1;
    for (let i = hist.length - 2; i >= 0 && hist[i].weight === cur.weight && hist[i].avg >= hist[i + 1].avg; i--) n++;
    const r = out('reps', 'mismo peso y mismas reps');
    r.sessions = n;
    if (cur.avg < prev.avg && hard(cur) && hist.length >= 3 && hist[hist.length - 3].weight === cur.weight
        && prev.avg < hist[hist.length - 3].avg) return Object.assign(r, { verdict: 'retroceso', why: 'bajan las reps dos veces seguidas, al límite' });
    if (n >= PROG_STALL_SESSIONS && !easy(cur)) return Object.assign(r, { verdict: 'estancado', why: `${n} sesiones con el mismo peso sin sumar reps` });
    return r;
  }

  /** Descanso entre series sugerido según las reps de la tarjeta (ACSM, tabla 5.7; nunca menos de 90 s: Helms, cap. 5), o null. */
  function restSuggest(repsText) {
    const r = repRange(String(repsText ?? '').trim(), null);
    const hi = r ? r[1] : null;
    if (!(hi > 0)) return null;
    return hi <= 6 ? '2 a 5 min' : hi >= 15 ? '90 s a 2 min' : '90 s a 3 min';
  }

  /** Ejercicios de la rutina actual que vienen trabados o bajando. */
  function stuckExercises() {
    const mine = new Set(state.routine.days.flatMap((d) => d.exercises.map((e) => exKey(e.name))));
    return exerciseNames().filter(({ key }) => mine.has(key) && ['estancado', 'retroceso'].includes((progressionOf(key) || {}).verdict));
  }

  /** ¿Ya hubo una sesión de descarga esta semana? */
  function deloadWeek() {
    const cur = weekStart(todayStr());
    return sortedSessions().some((s) => s.finished && s.deload && weekStart(s.date) === cur);
  }

  /** ¿Toca una descarga? Semanas seguidas entrenadas sin una sesión de descarga.
   *  { weeks, tired } con cansancio desde DELOAD_AFTER_WEEKS o siempre desde DELOAD_MAX_WEEKS; si no, null.
   *  Una semana sin sesiones corta la cuenta. */
  function deloadDue() {
    const weeks = new Map();   // lunes de la semana → ¿hubo una sesión de descarga?
    sortedSessions().filter((s) => s.finished && !s.extra).forEach((s) => {
      const w = weekStart(s.date);
      weeks.set(w, !!weeks.get(w) || !!s.deload);
    });
    const prevWeek = (w) => {
      const [y, m, d] = w.split('-').map(Number), dt = new Date(y, m - 1, d - 7), p = (x) => String(x).padStart(2, '0');
      return dt.getFullYear() + '-' + p(dt.getMonth() + 1) + '-' + p(dt.getDate());
    };
    let w = weekStart(todayStr()), n = 0;
    if (!weeks.has(w)) w = prevWeek(w);   // esta semana todavía sin entrenar: se mira desde la anterior
    while (weeks.has(w) && !weeks.get(w)) { n++; w = prevWeek(w); }
    if (n < DELOAD_AFTER_WEEKS) return null;
    const tired = stuckExercises().length;
    return n >= DELOAD_MAX_WEEKS || tired >= DELOAD_TIRED ? { weeks: n, tired } : null;
  }

  /** Grupos que trabaja un ejercicio: Map grupo → 1 (principal) o SECONDARY_MUSCLE_FACTOR. Dorsales y Espalda media van juntos. */
  function groupsOf(mu) {
    const w = new Map(), g = (m) => DAY_GROUP[m] || m;
    if (mu) { mu.secondary.forEach((m) => w.set(g(m), SECONDARY_MUSCLE_FACTOR)); mu.primary.forEach((m) => w.set(g(m), 1)); }
    return w;
  }

  /** Series semanales promedio por grupo en las últimas semanas completas (sin la actual, las de descarga ni las de otra rutina).
   *  { perWeek, days, skipping, groups: [{ group, sets, days, status: 'low'|'ok'|'high', stuck }] } o null si hay menos de 2.
   *  Solo los grupos grandes que la rutina trabaja como principales. skipping = faltan días: eso va antes que sumar series. */
  function volumeCheck() {
    const first = new Date(), p = (x) => String(x).padStart(2, '0');
    first.setDate(first.getDate() - 7 * VOLUME_WEEKS);
    const from = weekStart(`${first.getFullYear()}-${p(first.getMonth() + 1)}-${p(first.getDate())}`), cur = weekStart(todayStr());
    const weeks = new Map();
    sortedSessions().filter((s) => s.finished && s.date >= from && s.date < cur).forEach((s) => {
      const k = weekStart(s.date);
      weeks.set(k, [...(weeks.get(k) || []), s]);
    });
    const other = (s) => s.routineId && state.routine.id && s.routineId !== state.routine.id;
    const list = [...weeks.values()].filter((w) => !w.some((s) => s.deload || other(s)));
    if (list.length < 2) return null;
    const of = muscleFinder(), tot = new Map(), days = new Map();
    list.flat().forEach((s) => {
      const today = new Set();
      s.exercises.forEach((ex) => {
        const n = ex.sets.filter((st) => st.done).length;
        if (n) groupsOf(of(ex)).forEach((f, g) => { tot.set(g, (tot.get(g) || 0) + n * f); if (f === 1) today.add(g); });
      });
      today.forEach((g) => days.set(g, (days.get(g) || 0) + 1));
    });
    const mains = (ex) => [...groupsOf(of(ex))].filter(([, f]) => f === 1).map(([g]) => g);
    const planned = new Set(state.routine.days.flatMap((d) => d.exercises.flatMap(mains)));
    const stuck = new Set(stuckExercises().flatMap(mains));
    const perWeek = list.flat().filter((s) => !s.extra).length / list.length, nDays = state.routine.days.length;
    return { perWeek: Math.round(perWeek), days: nDays, skipping: perWeek < nDays * 0.75,
             groups: MAIN_GROUPS.filter((g) => planned.has(g)).map((g) => {
               const sets = Math.round((tot.get(g) || 0) / list.length);
               return { group: g, sets, days: Math.round((days.get(g) || 0) / list.length), stuck: stuck.has(g),
                        status: sets < SETS_MIN ? 'low' : sets > SETS_MAX ? 'high' : 'ok' };
             }) };
  }

  /** Para un ejercicio trabado: 'low' (le faltan series a su músculo), 'high' (le sobran) o 'ok'. */
  let volMemo = null;   // una sola cuenta por dibujo de pantalla: se borra al terminar la tarea en curso
  function volumeStatus(ex) {
    if (!volMemo) {
      const v = volumeCheck();
      volMemo = { v: v && !v.skipping && !deloadWeek() && !deloadDue() ? v : null };   // con descarga no se suman series
      Promise.resolve().then(() => { volMemo = null; });
    }
    const { v } = volMemo;
    if (!v) return 'ok';
    const mine = groupsOf(muscleFinder()(ex)), g = v.groups.filter((x) => mine.get(x.group) === 1);
    return (g.find((x) => x.status !== 'ok') || { status: 'ok' }).status;
  }

  /** Lunes (YYYY-MM-DD) de la semana de una fecha. */
  function weekStart(dateStr) {
    const [y, m, d] = dateStr.split('-').map(Number);
    const dt = new Date(y, m - 1, d);
    dt.setDate(dt.getDate() - ((dt.getDay() + 6) % 7));
    const p = (x) => String(x).padStart(2, '0');
    return dt.getFullYear() + '-' + p(dt.getMonth() + 1) + '-' + p(dt.getDate());
  }

  /** Duración de una sesión en minutos (null si falta la hora de fin o es implausible). */
  function sessionMinutes(s) {
    if (!s.finishedAt || !s.created) return null;
    const m = (s.finishedAt - s.created) / 60000;
    return m >= 1 && m <= MAX_SESSION_MINUTES ? Math.round(m) : null;
  }

  /** Resumen por semana (de lunes a domingo): sesiones, series hechas, volumen,
   *  series efectivas (RIR ≤ EFFECTIVE_RIR_MAX), RIR promedio y duración promedio. */
  function weeklyStats() {
    const map = new Map();
    sortedSessions().forEach((s) => {
      if (!s.finished) return;
      const k = weekStart(s.date);
      const w = map.get(k) || { week: k, sessions: 0, sets: 0, volume: 0, effective: 0, rirSum: 0, rirN: 0, minSum: 0, minN: 0 };
      w.sessions++;
      w.volume += sessionVolume(s);
      s.exercises.forEach((ex) => ex.sets.forEach((st) => {
        if (!st.done) return;
        w.sets++;
        if (st.rir != null) { w.rirN++; w.rirSum += st.rir; if (st.rir <= EFFECTIVE_RIR_MAX) w.effective++; }
      }));
      const mins = sessionMinutes(s);
      if (mins != null) { w.minN++; w.minSum += mins; }
      map.set(k, w);
    });
    return [...map.values()].sort((a, b) => (a.week < b.week ? -1 : 1)).map((w) => ({
      week: w.week, sessions: w.sessions, sets: w.sets, volume: round2(w.volume), effective: w.effective,
      rirN: w.rirN, rirAvg: w.rirN ? round2(w.rirSum / w.rirN) : null, minutesAvg: w.minN ? Math.round(w.minSum / w.minN) : null,
    }));
  }

  /** Datos para el resumen que se manda al profe: la semana de hoy si ya hay sesiones terminadas, y si no la última
   *  semana con sesiones. null si no hay ninguna. Sin peso corporal ni nada fuera de lo entrenado. */
  function weekReport() {
    const fin = sortedSessions().filter((s) => s.finished);
    if (!fin.length) return null;
    const cur = weekStart(todayStr());
    const week = fin.some((s) => weekStart(s.date) === cur) ? cur : weekStart(fin[fin.length - 1].date);
    const inWeek = fin.filter((s) => weekStart(s.date) === week);
    const merged = new Set(inWeek.flatMap((s) => extrasOf(s).map((o) => o.id)));   // van dentro de su día
    const sessions = inWeek.filter((s) => !merged.has(s.id)).map((s) => ({
      id: s.id, dayName: s.dayName || 'Sesión', date: s.date, minutes: sessionMinutes(s), skipped: stillSkipped(s),
      sets: [s, ...extrasOf(s)].flatMap((o) => o.exercises).reduce((n, ex) => n + ex.sets.filter((x) => x.done).length, 0),
    }));
    const stalled = exerciseNames().map(({ key, name }) => ({ name, p: progressionOf(key) }))
      .filter((x) => x.p && (x.p.verdict === 'estancado' || x.p.verdict === 'retroceso'))
      .map((x) => ({ name: x.name, verdict: x.p.verdict, weight: x.p.weight, sessions: x.p.sessions }));
    return { week, current: week === cur, sessions, stalled };
  }

  /** Músculos de cada ejercicio según la rutina ACTUAL (por nombre normalizado). */
  function muscleMap() {
    const m = new Map();
    [state.routine, ...(state.routine.saved || [])].flatMap((r) => r.days).forEach((d) => d.exercises.forEach((e) => {
      const k = exKey(e.name);
      if (e.muscles && !m.has(k)) m.set(k, e.muscles);
    }));
    return m;
  }

  /** Sugerencia de músculos para un nombre de ejercicio (muscles.js): { primary, secondary, match, score } o null.
   *  Solo propone; quien llama decide si guardarla. */
  function suggestMuscles(name) {
    if (typeof MuscleMatch === 'undefined') return null;
    const r = MuscleMatch.suggest(name);
    const m = r && normMuscles(r);
    return m ? Object.assign({}, m, { match: r.match, score: r.score }) : null;
  }

  /** Para un ejercicio que todavía dice 'Espalda' (lista vieja): sus músculos con 'Espalda' cambiada por los de espalda
   *  que sugiere la base. Conserva todo lo demás que cargó la persona. null si no hay sugerencia o no tiene 'Espalda'. */
  function backReplacement(ex) {
    const cur = ex.muscles;
    if (!cur || !(cur.primary.includes('Espalda') || cur.secondary.includes('Espalda'))) return null;
    const sug = suggestMuscles(ex.name);
    if (!sug) return null;
    const bp = sug.primary.filter((x) => BACK_MUSCLES.includes(x)), bs = sug.secondary.filter((x) => BACK_MUSCLES.includes(x));
    if (!bp.length && !bs.length) return null;
    const wasPrimary = cur.primary.includes('Espalda');
    const addP = wasPrimary ? (bp.length ? bp : bs) : [];
    const addS = wasPrimary ? (bp.length ? bs : []) : [...bp, ...bs];
    return normMuscles({
      primary: [...cur.primary.filter((x) => x !== 'Espalda'), ...addP],
      secondary: [...cur.secondary.filter((x) => x !== 'Espalda'), ...addS],
    });
  }
  const hasLegacyMuscle = (ex) => !!ex.muscles && LEGACY_MUSCLES.some((m) => ex.muscles.primary.includes(m) || ex.muscles.secondary.includes(m));

  /** Devuelve una función: ejercicio → sus músculos (o null). Los de la sesión (ejercicio cambiado fuera de la rutina);
   *  si no, los de la rutina; si no, los que sugiere el nombre (rutinas cargadas antes de la sugerencia automática).
   *  Solo se calcula, no se guarda. */
  function muscleFinder(mm = muscleMap()) {
    return (ex) => {
      const k = exKey(ex.name);
      if (!ex.muscles && !mm.has(k)) mm.set(k, suggestMuscles(ex.name));
      return ex.muscles || mm.get(k) || null;
    };
  }

  /** Series por músculo en una semana: principal = 1, secundario = SECONDARY_MUSCLE_FACTOR.
   *  Los ejercicios sin músculos asignados se suman en "unassigned". */
  function muscleSets(week) {
    const mm = muscleMap(), of = muscleFinder(mm), tot = new Map();
    let unassigned = 0;
    sortedSessions().forEach((s) => {
      if (!s.finished || weekStart(s.date) !== week) return;
      s.exercises.forEach((ex) => {
        const n = ex.sets.filter((st) => st.done).length;
        if (!n) return;
        const mu = of(ex);
        if (!mu) { unassigned += n; return; }
        mu.primary.forEach((x) => tot.set(x, (tot.get(x) || 0) + n));
        mu.secondary.forEach((x) => tot.set(x, (tot.get(x) || 0) + n * SECONDARY_MUSCLE_FACTOR));
      });
    });
    // Músculos que la rutina trabaja y esa semana no tuvieron series: van al final, en 0 (para ver el desequilibrio).
    mm.forEach((mu) => mu && [...mu.primary, ...mu.secondary].forEach((x) => { if (!tot.has(x)) tot.set(x, 0); }));
    return { list: [...tot].map(([muscle, sets]) => ({ muscle, sets: round2(sets) })).sort((a, b) => b.sets - a.sets), unassigned };
  }

  /* Grupos musculares de un día, para mostrarlos junto a su nombre ("Pecho · Tríceps · Hombros").
     Umbrales elegidos con 23 días de rutinas reales y típicas (push/pull/piernas, torso/pierna, cuerpo completo,
     por grupo): ver el PR que los agregó. */
  /** Dorsales y Espalda media se muestran juntos como "Espalda" (un día de espalda reparte sus series entre los dos). */
  const DAY_GROUP = { Dorsales: 'Espalda', 'Espalda media': 'Espalda' };
  /** El 3.er grupo aparece solo si sus series como músculo PRINCIPAL llegan a esta fracción del 1.º
   *  (así no entra un músculo que solo suma como secundario, como Hombros en los remos). */
  const DAY_THIRD_MIN = 0.35;
  /** "Cuerpo completo": el tren superior y el inferior tienen cada uno al menos esta parte de las series principales,
   *  Y hay empuje (pecho, hombros, tríceps) y tirón (espalda, bíceps, trapecios), cada uno con al menos esta parte de las
   *  series del día (secundario = medio). Así piernas + espalda sin empuje no es cuerpo completo. */
  const DAY_FULL_MIN = 0.15;
  const PUSH = new Set(['Pecho', 'Hombros', 'Tr\u00edceps']), PULL = new Set(['Espalda', 'B\u00edceps', 'Trapecios']);
  const UPPER = new Set(['Pecho', 'Espalda', 'Hombros', 'B\u00edceps', 'Tr\u00edceps', 'Trapecios', 'Antebrazos']);
  const LOWER = new Set(['Cu\u00e1driceps', 'Isquiotibiales', 'Gl\u00fateos', 'Pantorrillas', 'Aductores', 'Abductores']);

  /** Ranking de grupos de un día por series planificadas: principal = 1, secundario = SECONDARY_MUSCLE_FACTOR
   *  (un ejercicio suma a cada grupo una sola vez). Sin músculos cargados usa la sugerencia por nombre (no la guarda).
   *  Devuelve { groups: ['Pecho', …] (2 o 3), full: bool } o null si ningún ejercicio tiene músculos. */
  function dayMuscles(day) {
    const tot = new Map(), pri = new Map(), first = new Map();
    let sets = 0, push = 0, pull = 0;
    (day && day.exercises || []).forEach((e, i) => {
      const mu = e.muscles || suggestMuscles(e.name);
      if (!mu) return;
      const g = (m) => DAY_GROUP[m] || m, w = new Map();
      mu.secondary.forEach((m) => w.set(g(m), Math.max(w.get(g(m)) || 0, SECONDARY_MUSCLE_FACTOR)));
      mu.primary.forEach((m) => w.set(g(m), 1));
      const part = (set) => Math.max(0, ...[...w].filter(([k]) => set.has(k)).map(([, f]) => f));
      sets += e.sets; push += part(PUSH) * e.sets; pull += part(PULL) * e.sets;
      w.forEach((f, k) => {
        tot.set(k, (tot.get(k) || 0) + f * e.sets);
        if (!first.has(k)) first.set(k, i);
        if (f === 1) pri.set(k, (pri.get(k) || 0) + e.sets);
      });
    });
    if (!tot.size) return null;
    const list = [...tot].map(([m, v]) => ({ m, v, p: pri.get(m) || 0 }))
      .sort((a, b) => b.v - a.v || b.p - a.p || first.get(a.m) - first.get(b.m));   // empate: el que aparece antes en el día
    let up = 0, lo = 0;
    list.forEach((x) => { if (UPPER.has(x.m)) up += x.p; else if (LOWER.has(x.m)) lo += x.p; });
    const full = up + lo > 0 && Math.min(up, lo) / (up + lo) >= DAY_FULL_MIN
      && push >= DAY_FULL_MIN * sets && pull >= DAY_FULL_MIN * sets;
    const groups = list.slice(0, 2).map((x) => x.m);
    if (list[2] && list[2].p >= DAY_THIRD_MIN * list[0].v) groups.push(list[2].m);
    return { groups, full };
  }

  /** Peso corporal registrado en las sesiones: [{ date, kg }] en orden. */
  /** Peso corporal en el tiempo: el registro de Progreso más (por compatibilidad) los pesos
   *  que se hayan cargado dentro de alguna sesión. Si coinciden en fecha, gana el registro. */
  function bodyweightSeries() {
    const byDate = new Map();
    sortedSessions().forEach((s) => { if (s.bodyweight) byDate.set(s.date, s.bodyweight); });
    (state.bodyweights || []).forEach((x) => byDate.set(x.date, x.kg));
    return [...byDate].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([date, kg]) => ({ date, kg }));
  }

  /** Registra (o corrige) el peso corporal de una fecha. */
  function setBodyweight(date, kg) {
    state.bodyweights = normBodyweights([...(state.bodyweights || []), { date, kg }]);
    commit();                                            // se sincroniza junto con la rutina
  }

  /** Borra el registro de peso de una fecha. */
  function deleteBodyweight(date) {
    state.bodyweights = (state.bodyweights || []).filter((x) => x.date !== date);
    commit();
  }

  /** Último peso corporal registrado en o antes de una fecha (o el primero, si no hay antes). */
  function bodyweightAt(date) {
    const all = bodyweightSeries();
    const prev = all.filter((x) => x.date <= date).pop();
    return prev ? prev.kg : (all[0] ? all[0].kg : null);
  }

  const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);

  /** Avance del peso corporal hasta hoy: { pts, first, last, total, month } o null sin registros.
   *  `month` compara con la pesada más cercana a 4 semanas antes de la última (de 3 a 6 semanas); null si no hay
   *  o si la última pesada ya tiene más de 2 semanas. */
  function bodyweightTrend() {
    const today = todayStr(), pts = bodyweightSeries().filter((x) => x.date <= today);
    if (!pts.length) return null;
    const first = pts[0], last = pts[pts.length - 1];
    const off = (x) => Math.abs(daysBetween(x.date, last.date) - 28);
    const ref = daysBetween(last.date, today) > 14 ? null : pts.filter((x) => {
      const n = daysBetween(x.date, last.date);
      return n >= 21 && n <= 42;
    }).sort((a, b) => off(a) - off(b))[0];
    return { pts, first, last, total: round2(last.kg - first.kg), month: ref ? round2(last.kg - ref.kg) : null };
  }

  /** Peso y fuerza en el mismo período: entre la última pesada y la primera de las 12 semanas previas.
   *  Fuerza = mediana del cambio de 1RM estimado por ejercicio (mejor de sus 2 primeras sesiones contra
   *  mejor de las 2 últimas). null si faltan datos: 3 semanas entre pesadas y 3 ejercicios con 4 sesiones.
   *  Los asistidos no cuentan: ahí más kilos es más ayuda. */
  function weightVsStrength() {
    const t = bodyweightTrend();
    if (!t) return null;
    const to = t.last.date, from = t.pts.find((x) => daysBetween(x.date, to) <= 84);
    if (daysBetween(from.date, to) < 21) return null;
    const changes = [];
    exerciseNames().forEach(({ key, name }) => {
      if (/asistid/i.test(name)) return;
      const pts = e1rmSeries(key).filter((p) => p.date >= from.date && p.date <= to);
      if (pts.length < 4 || daysBetween(pts[0].date, pts[pts.length - 1].date) < 21) return;
      const best = (list) => Math.max(...list.map((p) => p.e1rm));
      changes.push((best(pts.slice(-2)) / best(pts.slice(0, 2)) - 1) * 100);
    });
    if (changes.length < 3) return null;
    changes.sort((a, b) => a - b);
    const m = changes.length >> 1;
    return { from: from.date, to, kg: round2(t.last.kg - from.kg), kgPct: (t.last.kg / from.kg - 1) * 100,
      strengthPct: changes.length % 2 ? changes[m] : (changes[m - 1] + changes[m]) / 2, exercises: changes.length };
  }

  /** Ejercicios que la sesión `s` puede completar como complemento: los "sin hacer" (`skipped`) de la última
   *  sesión del mismo día, solo si esa sesión es del ciclo en curso o del ciclo anterior (cualquier día)
   *  y `s` es la 1ª o 2ª del ciclo nuevo. Los que ya completó otro complemento no vuelven a salir.
   *  Devuelve { from, names } o null. */
  function pendingFor(s) {
    const c = cycles(), last = c.list[c.list.length - 1];
    const ids = new Set(c.open || []);
    if (last && ids.size < 2) last.ids.forEach((id) => ids.add(id));
    const day = { id: s.dayId, name: s.dayName };
    const all = sortedSessions().filter((o) => o.finished && o.id !== s.id);
    const prev = all.filter((o) => !o.extra && ids.has(o.id) && isDay(o, day)).pop();
    if (!prev || !(prev.skipped || []).length) return null;
    const done = new Set();
    all.slice(all.indexOf(prev) + 1).filter((o) => o.extra && isDay(o, day)).forEach((o) =>
      o.exercises.forEach((ex) => { if (ex.sets.some((st) => st.done)) done.add(exKey(ex.name)); }));
    const names = prev.skipped.filter((n) => !done.has(exKey(n)));
    return names.length ? { from: prev, names } : null;
  }

  /** Marca (o desmarca) una sesión como complemento de otra: no cuenta como día del ciclo. Al marcarla
   *  quedan en la sesión solo los ejercicios pendientes (`pendingFor`); los demás se quitan si no tienen
   *  series hechas. Devuelve los nombres pendientes (o null si no había nada y la sesión quedó como estaba).
   *  Desmarcar no vuelve a poner lo quitado. */
  /** Marca (o desmarca) una sesión como de descarga: queda fuera de la doble progresión. */
  function setSessionDeload(s, on) {
    if (on) s.deload = true; else delete s.deload;
    commit();
  }
  function setSessionExtra(s, on) {
    delete s.extra;
    let pending = null;
    if (on) {
      s.extra = true;
      const p = pendingFor(s);
      const keys = new Set(p ? p.names.map(exKey) : []);
      if (keys.size && s.exercises.some((ex) => keys.has(exKey(ex.name)))) {
        s.exercises = s.exercises.filter((ex) => keys.has(exKey(ex.name)) || ex.sets.some((st) => st.done));
        pending = s.exercises.filter((ex) => keys.has(exKey(ex.name))).map((ex) => ex.name);
      }
    }
    commit();
    return pending;
  }

  /** Ejercicios que se vienen salteando: "sin hacer" en SKIP_ALERT_MIN de las últimas SKIP_ALERT_OF
   *  sesiones de su día (los complementos no cuentan). [{ name, count, of }] */
  function skipPatterns() {
    const fin = sortedSessions().filter((s) => s.finished && !s.extra);
    const out = new Map();
    fin.forEach((s) => (s.skipped || []).forEach((n) => {
      const k = exKey(n);
      if (out.has(k)) return;
      const day = { id: s.dayId, name: s.dayName };
      const recent = fin.filter((o) => isDay(o, day)).slice(-SKIP_ALERT_OF);
      const count = recent.filter((o) => (o.skipped || []).some((x) => exKey(x) === k)).length;
      out.set(k, { name: n, count, of: recent.length });
    }));
    return [...out.values()].filter((x) => x.count >= SKIP_ALERT_MIN);
  }

  /** Guarda el RIR de una serie (vacío = se borra). */
  /** RPE del ejercicio (1 a 10, pasos de 0,5); vacío lo quita. */
  function setExRpe(ex, rpe) {
    delete ex.rpe;
    if (rpe != null) ex.rpe = rpe;
    commit();
  }

  function setSetRir(st, rir) {
    delete st.rir;
    if (rir != null) st.rir = rir;
    commit();
  }

  /* ---------- exportar / importar ---------- */

  const exportJSON = () => JSON.stringify(state, null, 2);

  /* Preferencias de ESTE dispositivo (no se sincronizan): ayudas ya leídas, ejercicio elegido en Progreso. */
  const PREFS_KEY = 'gymapp.prefs';
  const readPrefs = () => { try { return JSON.parse(localStorage.getItem(PREFS_KEY)) || {}; } catch (e) { return {}; } };
  const getPref = (k) => readPrefs()[k];
  function setPref(k, v) {
    const p = readPrefs();
    p[k] = v;
    try { localStorage.setItem(PREFS_KEY, JSON.stringify(p)); } catch (e) { /* nada */ }
  }

  /* Opciones de visualización de ESTE dispositivo (no se sincronizan ni tocan los datos):
     esconder algo nunca borra lo guardado. Cada opción trae su valor de fábrica. */
  const OPTION_DEFAULTS = { rir: true, rirPrev: true, rpe: false, e1rmHist: true, help: true, rest: false, warmup: true, fotos: true };
  function opt(k) { const v = getPref('opt.' + k); return v === undefined ? !!OPTION_DEFAULTS[k] : !!v; }
  function setOpt(k, on) { if (k in OPTION_DEFAULTS) setPref('opt.' + k, !!on); }
  /* Contador de descanso: hora en que se marcó la última serie. Solo en este dispositivo (preferencias),
     nunca en la sesión: así no cambia la huella de sync y sobrevive si el sistema cierra la app. */
  function restStart(sid) { setPref('rest', { sid, at: Date.now() }); }
  function restClear() { if (getPref('rest') !== undefined) setPref('rest', null); }
  /** Segundos desde la última serie de ESA sesión; null si no hay o ya pasó demasiado. */
  function restGet(sid) {
    const r = getPref('rest');
    if (!r || r.sid !== sid || !(r.at > 0)) return null;
    const s = Math.floor((Date.now() - r.at) / 1000);
    return s >= 0 && s <= REST_MAX_MIN * 60 ? s : null;
  }
  /** Vuelve a mostrar las ayudas ⓘ que ya se leyeron. */
  function resetHelp() {
    const p = readPrefs();
    Object.keys(p).filter((k) => k.indexOf('help.') === 0).forEach((k) => { delete p[k]; });
    try { localStorage.setItem(PREFS_KEY, JSON.stringify(p)); } catch (e) { /* nada */ }
  }

  /* Recordatorio de backup: cuántas sesiones terminadas había al último "Exportar backup". */
  const EXPORT_KEY = 'gymapp.lastExport';
  const finishedCount = () => state.sessions.filter((s) => s.finished).length;
  function markExported() { try { localStorage.setItem(EXPORT_KEY, String(finishedCount())); } catch (e) { /* nada */ } }
  /** Sesiones terminadas desde el último backup exportado (todas, si nunca se exportó). */
  function sessionsSinceExport() {
    let n = 0;
    try { n = Number(localStorage.getItem(EXPORT_KEY)) || 0; } catch (e) { /* nada */ }
    return Math.max(0, finishedCount() - n);
  }

  /** Valida el texto y devuelve el estado limpio SIN aplicarlo (para confirmar antes). */
  function parseImport(text) {
    let data;
    try { data = JSON.parse(text); } catch (e) { throw new Error('El archivo no es JSON válido.'); }
    return normalize(data);
  }

  /** Reemplaza todo el estado (guardando antes un respaldo del actual). */
  /* Cambios grandes pedidos a propósito (recuperar una copia, importar un archivo): la próxima subida
     no pasa por el freno de subida masiva de cloud.js. */
  let bulkOk = 0;                              // hora del pedido: vale un minuto
  const allowBulk = () => { bulkOk = Date.now(); };
  const takeBulkOk = () => { const v = Date.now() - bulkOk < 60000; bulkOk = 0; return v; };

  function replaceAll(newState, reason) {
    allowBulk();
    backup(reason || 'import');
    state = newState;
    commit();
  }

  /** Vuelve a la rutina de ejemplo conservando el historial. */
  async function resetRoutine() {
    const seed = normalize(await loadSeed());
    backup('reset-routine');
    swapIn({ days: seed.routine.days });
    commit();
  }

  /* ---------- usados por cloud.js (datos que llegan de la nube) ---------- */

  /** Reemplaza la rutina con la de la nube, sin disparar una nueva subida. */
  function setRoutine(routine, weightUnit, updatedAt, comments, bodyweights, aliases) {
    state.routine = normalize({ routine }).routine;
    if (weightUnit) state.weightUnit = normUnit(weightUnit);
    if (comments !== undefined) state.exerciseComments = normComments(comments);   // si no vienen, se conservan
    if (bodyweights !== undefined) state.bodyweights = normBodyweights(bodyweights); // ídem
    if (aliases !== undefined) state.exerciseAliases = normAliases(aliases);         // ídem
    state.routineUpdatedAt = Number(updatedAt) || 0;
    commit(true);
  }

  /** Suma lo que la nube tiene y acá falta (peso corporal por fecha, comentarios por ejercicio).
   *  Lo local manda si hay un mismo dato en los dos. Así una edición de rutina hecha en un
   *  dispositivo desactualizado no pisa lo cargado en otro. Devuelve true si agregó algo. */
  function mergeRemoteExtras(bodyweights, comments) {
    let added = false;
    if (Array.isArray(bodyweights)) {
      const have = new Set((state.bodyweights || []).map((x) => x.date));
      const extra = normBodyweights(bodyweights).filter((x) => !have.has(x.date));
      if (extra.length) { state.bodyweights = normBodyweights([...(state.bodyweights || []), ...extra]); added = true; }
    }
    if (comments && typeof comments === 'object') {
      const cur = state.exerciseComments || {};
      const extra = normComments(comments);
      const miss = Object.keys(extra).filter((k) => !(k in cur));
      if (miss.length) {
        const next = Object.assign({}, cur);
        miss.forEach((k) => { next[k] = extra[k]; });
        state.exerciseComments = normComments(next);
        added = true;
      }
    }
    if (added) commit(true);
    return added;
  }

  /** Agrega o reemplaza una sesión que vino de la nube. */
  function upsertSession(raw) {
    const s = normSession(raw);
    const i = state.sessions.findIndex((x) => x.id === s.id);
    if (i >= 0) state.sessions[i] = s; else state.sessions.push(s);
    commit(true);
    return s;
  }

  /** Quita una sesión borrada en otro dispositivo. Devuelve true si existía. */
  function removeSession(id) {
    const n = state.sessions.length;
    state.sessions = state.sessions.filter((s) => s.id !== id);
    if (state.sessions.length === n) return false;
    commit(true);
    return true;
  }

  /** Vuelve al estado inicial (otra persona inició sesión en este dispositivo). */
  async function resetToSeed() {
    backup('cuenta');
    state = normalize(await loadSeed());
    commit(true);
  }

  /* ---------- importar SOLO la rutina (el historial no se toca) ---------- */

  const ROUTINE_BACKUP_KEY = 'gymapp.v1.routine-backup';

  /** Valida un JSON con la rutina. Acepta el formato completo de ejemplo.json
   *  ({ routine:{days} }) o solo { days }. Devuelve la rutina limpia SIN aplicarla. */
  function parseRoutineImport(text) {
    let data;
    try { data = JSON.parse(text); } catch (e) {
      // Lo que devuelve una IA suele traer ```json ... ``` o una frase antes/después: probar del primer { al último }.
      const t = String(text || ''), a = t.indexOf('{'), b = t.lastIndexOf('}');
      try { data = a >= 0 && b > a ? JSON.parse(t.slice(a, b + 1)) : null; } catch (e2) { data = null; }
      if (!data) throw new Error('El texto no es un JSON válido.');
    }
    const days = data && (data.routine ? data.routine.days : data.days);
    if (!Array.isArray(days) || !days.length) throw new Error('No encontré días de rutina ("routine.days") en el JSON.');
    if (!days.every((d) => d && Array.isArray(d.exercises))) throw new Error('Cada día tiene que tener una lista "exercises".');
    // Un día sin identificador que se llama igual que uno actual conserva su identificador: así no se
    // desconectan del historial los ciclos ni el gráfico por día.
    const used = new Set(days.map((d) => d.id).filter(Boolean));
    const withIds = days.map((d) => {
      if (d.id) return d;
      const same = state.routine.days.find((x) => normName(x.name) === normName(d.name) && !used.has(x.id));
      if (!same) return d;
      used.add(same.id);
      return Object.assign({}, d, { id: same.id });
    });
    const routine = normalize({ routine: { days: withIds } }).routine;
    keepEquipment(routine.days);               // barra / bloques de los ejercicios que ya existían, como los tenías
    fillMuscles(routine.days);                 // los que no traen músculos (o traen nombres que no se reconocen)
    return routine;
  }

  /** Barra / bloques que corresponden a un ejercicio por su nombre, según lo que ya configuraste: primero la
   *  rutina actual, después "Mis rutinas" (la más nueva primero) y, si no, la última sesión en que lo hiciste.
   *  null si no hay nada con barra ni bloques. `skip`: ejercicio que no cuenta (el mismo que se busca). */
  function knownEquipment(name, skip) {
    const key = exKey(name);
    const routines = [state.routine, ...(state.routine.saved || []).slice().sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0))];
    for (const r of routines) {
      for (const d of r.days || []) {
        const e = (d.exercises || []).find((x) => x !== skip && exKey(x.name) === key && (x.usesBar || x.usesBricks));
        if (e) return { usesBar: !!e.usesBar, usesBricks: !e.usesBar && !!e.usesBricks };
      }
    }
    const list = sortedSessions().reverse();
    for (const ses of list) {
      if (!ses.finished) continue;
      const e = ses.exercises.find((x) => exKey(x.name) === key);
      if (e) return e.usesBar || e.usesBricks ? { usesBar: !!e.usesBar, usesBricks: !e.usesBar && !!e.usesBricks } : null;
    }
    return null;
  }

  /** Al cargar una rutina: los ejercicios que ya tenías conservan su barra / bloques (la IA no los conoce). */
  function keepEquipment(days) {
    (days || []).forEach((d) => d.exercises.forEach((e) => {
      const k = knownEquipment(e.name, e);
      if (k) { e.usesBar = k.usesBar; e.usesBricks = k.usesBricks; }
    }));
  }

  /** Ejercicios de la rutina actual sin barra ni bloques que antes sí los tenían (en otra rutina o en tus
   *  sesiones): [{ day, ex, eq }]. Solo mira los que están "sin nada", así no pisa lo que cambiaste a mano. */
  const equipmentGaps = () => state.routine.days.flatMap((d) => d.exercises
    .filter((e) => !e.usesBar && !e.usesBricks)
    .map((e) => ({ day: d, ex: e, eq: knownEquipment(e.name, e) }))
    .filter((x) => x.eq));

  /** Recupera barra / bloques de esos ejercicios. Sin copia nueva (no descarta la más vieja). Devuelve cuántos. */
  function fillEquipment(only) {
    const gaps = equipmentGaps().filter((g) => !only || only(g.ex));
    gaps.forEach((g) => { g.ex.usesBar = g.eq.usesBar; g.ex.usesBricks = g.eq.usesBricks; });
    if (gaps.length) commit();
    return gaps.length;
  }

  /** Completa los músculos de los ejercicios que no tienen ninguno, con la sugerencia por nombre (muscles.js).
   *  No toca los que ya tienen. Devuelve cuántos completó. No guarda: quien llama hace commit(). */
  function fillMuscles(days) {
    let n = 0;
    (days || []).forEach((d) => d.exercises.forEach((e) => {
      if (e.muscles) return;
      const sug = suggestMuscles(e.name);
      if (sug) { e.muscles = { primary: sug.primary, secondary: sug.secondary }; n++; }
    }));
    return n;
  }
  /** Ejercicios de la rutina actual sin músculos: [{ day, ex, sug }] (sug = sugerencia o null). */
  const missingMuscles = () => state.routine.days.flatMap((d) => d.exercises.filter((e) => !e.muscles)
    .map((e) => ({ day: d, ex: e, sug: suggestMuscles(e.name) })));

  /** Reemplaza solo la rutina. La anterior queda en "Mis rutinas" (y en una copia automática). */
  function replaceRoutine(routine) {
    backup('rutina');
    swapIn(routine);
    commit();                                  // dispara la subida a la nube
  }

  const localOwner = () => { try { return localStorage.getItem(OWNER_KEY) || ''; } catch (e) { return ''; } };
  /** Copia de "Deshacer" de versiones anteriores (solo en este teléfono y de la cuenta actual). */
  const myRoutineBackup = () => {
    try {
      const b = JSON.parse(localStorage.getItem(ROUTINE_BACKUP_KEY));
      return b && (b.owner || '') === localOwner() && b.routine && Array.isArray(b.routine.days) ? b : null;
    } catch (e) { return null; }
  };

  /** Pone `next` ({ days, id? }) como rutina activa. La actual pasa a "Mis rutinas" con su id, así sus
   *  sesiones siguen midiéndose con sus días. `fromId`: la guardada que se está usando (sale de la lista). */
  function swapIn(next, fromId) {
    const cur = state.routine;
    const saved = (cur.saved || []).filter((x) => x.id !== fromId);
    const curId = cur.id || uid(), nextId = next.id || uid();
    // Copia local de gym-v52 = la rutina de ANTES de la última importación: dueña de las sesiones viejas.
    const loc = myRoutineBackup();
    const locId = fromId === 'local' ? nextId : uid();
    // Primer cambio: las sesiones sin rutina anotada son de la de antes de importar (si hay copia local) o de la actual.
    const legacy = cur.legacy || (cur.id ? null : loc ? locId : curId);
    if (cur.days.some((d) => d.exercises.length)) saved.unshift({ id: curId, savedAt: Date.now(), days: cur.days });
    if (loc) {
      if (fromId !== 'local') saved.push({ id: locId, savedAt: Number(loc.at) || 0, days: normDays(loc.routine.days) });
      try { localStorage.removeItem(ROUTINE_BACKUP_KEY); } catch (e) { /* nada */ }
    }
    const out = { days: next.days, id: nextId };   // mismo orden que normRoutine
    withOptional(out, 'legacy', legacy);
    state.routine = withOptional(out, 'saved', saved.length ? saved : null);
  }

  /** "Mis rutinas": las guardadas (sincronizadas) y, si queda, la copia local de versiones anteriores. */
  function savedRoutines() {
    const list = (state.routine.saved || []).slice();
    const loc = myRoutineBackup();
    if (loc) list.push({ id: 'local', savedAt: Number(loc.at) || 0, days: loc.routine.days, local: true });
    return list;
  }

  /** Usa una rutina guardada; la actual queda guardada. Devuelve true si pudo. */
  function useSavedRoutine(id) {
    const x = savedRoutines().find((r) => r.id === id);
    if (!x) return false;
    backup('rutina');
    swapIn({ days: normDays(x.days), id: x.local ? null : x.id }, x.id);
    commit();
    return true;
  }

  /** Borra una rutina guardada (antes, copia automática). */
  function deleteSavedRoutine(id) {
    backup('borrar rutina');
    if (id === 'local') { try { localStorage.removeItem(ROUTINE_BACKUP_KEY); } catch (e) { /* nada */ } }
    const saved = (state.routine.saved || []).filter((x) => x.id !== id);
    if (saved.length) state.routine.saved = saved; else delete state.routine.saved;
    commit();
  }

  /** CSV (separador ";" y coma decimal para abrir bien en Excel es-AR). */
  function exportCSV() {
    // Un apóstrofo adelante evita que Excel tome un nombre importado como fórmula.
    const q = (v) => '"' + String(v == null ? '' : v).replace(/^[=+\-@\t\r]/, "'$&").replace(/"/g, '""') + '"';
    const n = (v) => (v == null ? '' : String(v).replace('.', ','));
    const rows = [['Fecha', 'Día', 'Ejercicio', 'Serie', 'Peso (' + state.weightUnit + ')', 'Reps', 'Peso drop (' + state.weightUnit + ')', 'Reps drop', 'Nota'].map(q).join(';')];
    sortedSessions().forEach((s) => {
      if (!s.finished) return;
      s.exercises.forEach((ex) => {
        ex.sets.forEach((st, i) => {
          if (!st.done) return;
          rows.push([q(s.date), q(s.dayName), q(ex.name), i + 1, n(st.weight), n(st.reps),
                     n(st.drop && st.drop.weight), n(st.drop && st.drop.reps), q(st.note)].join(';'));
        });
      });
    });
    return '\ufeff' + rows.join('\r\n');   // BOM para que Excel respete los acentos
  }

  /* ---------- API pública ---------- */

  const Store = {
    init, commit, uid, normName, parseNum, todayStr,
    get state() { return state; },
    claimTab, isActive: () => active,
    sessions: sortedSessions,
    find,
    suggestMuscles, backReplacement, hasLegacyMuscle, fillMuscles, missingMuscles, equipmentGaps, fillEquipment,
    addDay, deleteDay, reinsertDay, moveDay,
    addExercise, deleteExercise, reinsertExercise, moveExercise, moveExerciseTo, moveExerciseToDay,
    exKey, joinExercises, splitExercise, aliasesOf, normAliases,
    BARS, BRICK_KG, MUSCLES, LEGACY_MUSCLES, BACK_MUSCLES, E1RM_MAX_REPS, SECONDARY_MUSCLE_FACTOR, EFFECTIVE_RIR_MAX,
    e1rm, e1rmSeries, records, sessionPRs, repRange, progressionOf, extrasOf, stillSkipped, PROG_STALL_SESSIONS, weekStart, weeklyStats, weekReport, muscleSets, muscleFinder, dayMuscles, DAY_THIRD_MIN, DAY_FULL_MIN, sessionMinutes,
    mergeRemoteExtras, bodyweightSeries, bodyweightAt, bodyweightTrend, weightVsStrength, setBodyweight, deleteBodyweight, normBodyweights, setSessionExtra, setSessionDeload, pendingFor, skipPatterns, setSetRir, setExRpe, normMuscles,
    isDropExercise, blankDrop, setVolume, groupRuns, setIdx, setAt, roundDone, routeState, toggleSuperset, barTotal, sideOf, setSessionBar, barsUsed,
    bricksTotal, bricksOf, warmupRamp, discsOf, DISCS, PROG_MAX_JUMP, bigJump, restSuggest, deloadDue, deloadWeek, volumeCheck, volumeStatus, SETS_MIN, SETS_MAX, getExerciseComment, setExerciseComment, sessionVolume, dayVolumes, dayStats, cycles,
    lastEntry, startSession, finishSession, deleteSession, reinsertSession,
    exerciseNames, progress,
    exportJSON, parseImport, replaceAll, resetRoutine, exportCSV, markExported, sessionsSinceExport, getPref, setPref, opt, setOpt, resetHelp, restStart, restClear, restGet,
    backup, listBackups, restoreBackup, restoreState, dailyBackup, listDaily, restoreDaily, lostExtras, recoverExtras, currentSig: () => contentSig(state), lostRoutineInfo: () => lostRoutineInfo(false), recoverRoutineInfo, routineSplitSuggestion, splitRoutineAt, fillEffort, fillRoutineGaps, allowBulk, takeBulkOk, setRoutine, upsertSession, removeSession, resetToSeed,
    swapExercise, alternatives, painAlternatives, parseRoutineImport, replaceRoutine, savedRoutines, useSavedRoutine, deleteSavedRoutine,
    /** Forma normalizada (para que cloud.js compare CONTENIDO, sin importar orden ni campos vacíos). */
    canonSession: (x) => { const { updatedAt, ...rest } = normSession(x); return rest; },
    canonRoutine: (r) => normalize({ routine: r }).routine,
    normComments,
    onSaveError: null,
    onInactive: null,      // otra pestaña o ventana tomó el control (lo asigna app.js)
    onCommit: null,        // lo asigna cloud.js
    onDelete: null,        // ídem: anota el borrado aunque no haya conexión
  };
  global.Store = Store;
})(window);
