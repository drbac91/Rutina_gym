/* ==========================================================================
   app.js — Interfaz. Todo el acceso a datos pasa por `Store` (store.js).
   Secciones: utilidades · Entrenar · Historial · Progreso · Rutina · Datos · eventos
   ========================================================================== */
(function () {
  'use strict';
  const S = window.Store;

  /* Estado de la interfaz (no se guarda). */
  const ui = {
    swap: null,          // { sid, i }: ejercicio de la sesión con el cuadro "Cambiar" abierto
    fold: new Map(),     // 'sesión:índice' → plegado a mano
    keep: null,          // 'sesión:índice' que queda abierto aunque esté completo, hasta seguir con otro
    card: null,          // índice de la última tarjeta tocada (ancla de la pantalla al redibujar)
    tab: 'train',
    editId: null,        // id de una sesión ya terminada que se está editando
    open: new Set(),     // ejercicios del editor que están desplegados
    pasteOpen: false,    // caja para pegar la rutina que devolvió la IA
    sel: null,           // Historial: ids elegidos para compartir (null = modo normal)
    progKey: null,       // ejercicio elegido en Progreso
    progDay: null,       // día elegido en el gráfico de volumen por día
    progWeek: null,      // semana elegida en series por músculo
    mopen: new Set(),    // ejercicios del editor con los botones de músculos abiertos
    helpOpen: new Set(), // ayudas ya leídas que se volvieron a abrir con ⓘ
    chart: null,
  };

  const $view = document.getElementById('view');

  /* ---------- utilidades ---------- */

  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  /** Número a texto con coma decimal (es-AR). */
  const fmt = (n) => (n == null || Number.isNaN(n) ? '' : String(Math.round(n * 100) / 100).replace('.', ','));
  const unit = () => (S.state.weightUnit === 'lb' ? 'lb' : 'kg');   // nunca texto libre: se pega en HTML

  /** "2026-10-05" -> Date local (evita el corrimiento por zona horaria). */
  const toDate = (str) => { const [y, m, d] = str.split('-').map(Number); return new Date(y, m - 1, d); };
  const fmtDate = (str) => toDate(str).toLocaleDateString('es-AR', { weekday: 'short', day: 'numeric', month: 'short' });
  const fmtDateYear = (str) => toDate(str).toLocaleDateString('es-AR', { day: 'numeric', month: 'short', year: 'numeric' });
  const fmtShort = (str) => toDate(str).toLocaleDateString('es-AR', { day: 'numeric', month: 'short' });

  const isRevisar = (txt) => /\bREVISAR\b/.test(txt || '');

  /* Íconos de línea (mismo trazo que la barra inferior); el tamaño lo da el texto o el CSS. */
  const icon = (d) => `<svg class="i" viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
  const ICON = {
    check: icon('<path d="M5 12.5l4.5 4.5L19 7.5"/>'),
    close: icon('<path d="M6 6l12 12M18 6L6 18"/>'),
    chevron: icon('<path d="M9.5 5.5L16 12l-6.5 6.5"/>'),
    arrow: icon('<path d="M5 12h14M13 6l6 6-6 6"/>'),
    trash: icon('<path d="M4 7h16M9.5 7V4.5h5V7M6.5 7l1 13h9l1-13"/>'),
    barbell: icon('<path d="M6.5 6.5v11M17.5 6.5v11M3.5 9v6M20.5 9v6M6.5 12h11"/>'),
  };

  /* ---------- el cuerpo: frente y espalda, con los músculos encendidos ----------
     Se dibuja la mitad derecha (el eje está en x = 50) y se espeja. */
  const ARM = 'M67 36.5C75 37 79 43.5 79 52C79.5 60 81 66 82.6 74C84.5 82 86.5 90 87.5 97C88.5 103 83.5 106 81.3 101C78 93 75 86 74 78C72 70 69 62 67 54Z';
  const LEG = 'M50 100L68.5 99C71.5 112 70.5 126 67.8 138C69.5 146 68.5 156 66.5 165C65 173 64 180 63.8 186C66.5 190 68 193 66 195L57 195C56 190 57 184 56.3 176C54 166 54 156 55 146C53.5 132 51.5 118 50 108Z';
  const BASE = `M50 24L55.5 24C55.5 31 60 34.5 68 36.5L70 55C69 66 65 74 64.5 84C65 90 67.5 95 68.5 102L50 108Z${ARM}${LEG}`;
  const HOMBRO = 'M67.5 37.3C75 38 78.6 44 78.4 52C75.5 50 71.5 49.5 69.5 46.5C67.5 43.5 65.5 40 67.5 37.3Z';
  const BRAZO = 'M70.2 50.6C73 51.3 76 52.4 78 54C78.6 60 79.7 65 80.6 69.6C78 71.4 75.5 70.6 74 68.6C71.6 62.5 69.6 56.5 70.2 50.6Z';
  const ANTEBRAZO = 'M75 71.8C77.5 73 80 73 81.6 72C83.4 79.5 85 86.5 86 93.5L82 95C78.5 88 75.5 80 75 71.8Z';
  const CUERPO = [[   // frente
    ['Cuello', 'M50.7 25.5L54.6 25.5C54.7 29.5 56 32 58.5 33.6L50.7 35Z'], ['Hombros', HOMBRO],
    ['Pecho', 'M50.7 37.5L64.8 37.5C66.3 41.5 68 45 69 48.6C67 55 60 57.5 50.7 55.5Z'],
    ['Bíceps', BRAZO], ['Antebrazos', ANTEBRAZO],
    ['Core', 'M50.7 58L59 58.4L59.4 66L50.7 66ZM50.7 67.4L59.4 67.4L59 75.4L50.7 75.4ZM50.7 76.8L58.8 76.8C59 84 57 92 50.7 98.5ZM60.6 58.2C63.5 57.5 66.5 56 68.6 54C68.8 63 65 71 63.4 80C63 84 62 88 60.2 91Z'],
    ['Abductores', 'M64.6 88C66.4 92 67.6 96 68 100C65 100.6 62.5 101.6 60 103.4C61.4 98 62.6 93 64.6 88Z'],
    ['Cuádriceps', 'M57.6 106.4C61 103.6 65 102 68.4 101.8C70.6 114 69.6 126 66.6 136.6C64 140.6 60 140.6 57.4 137.4C55 127 53.8 116 57.6 106.4Z'],
    ['Aductores', 'M50.7 104.5L56 104.5C53.6 111 53.4 119 54.4 128C52.4 120 50.7 112.5 50.7 104.5Z'],
  ], [                // espalda
    ['Cuello', 'M50.7 25.5L54.6 25.5L54.8 29.5L50.7 29.5Z'], ['Hombros', HOMBRO],
    ['Trapecios', 'M50.7 30.8L55 30.8C56.6 33.6 60.5 35.6 66 37.2C59.5 40.5 55.8 48 50.7 62Z'],
    ['Espalda media', 'M65 39.4C66.4 43.4 67.8 46.4 69 49.6C63 50 57.6 52.6 54 57C56.6 49 59.6 42.6 65 39.4Z'],
    ['Dorsales', 'M69.2 51.2C69.6 61 66.4 69.6 62.6 78C57 75 53.4 70.5 52 64.5C55.4 56 61.6 51.6 69.2 51.2Z'],
    ['Tríceps', BRAZO], ['Antebrazos', ANTEBRAZO],
    ['Lumbar', 'M50.7 67.5C53 73 57 77 62.6 79.8C62.6 83.5 62.8 86.5 63.4 89.4C58.4 89 54 91 50.7 94.6Z'],
    ['Glúteos', 'M50.7 97C54.6 91.6 60.6 90.4 65.4 92C68.8 97.6 69.8 104.6 68 110.6C62 114.6 55 114.6 50.7 111Z'],
    ['Isquiotibiales', 'M52.8 114.6C58 116.4 64 116 68.8 112.8C69.6 122 68.6 131 66.6 139C62.6 137 59.6 137.4 57 140.4C55 131 53.4 123 52.8 114.6Z'],
    ['Pantorrillas', 'M56.8 146C59.6 141.4 64.6 141.4 67 145C68.6 153 67 163 64.4 170C61.4 172 58.6 171 57.4 168.4C55.4 160 55.4 152 56.8 146Z'],
  ]];
  /** Color de cada músculo por grupo (--g-… en styles.css): el mismo en el cuerpo y en las listas. Los gráficos usan el acento del tema. */
  const GRUPO = { Pecho: 'pecho', Hombros: 'hombros', Cuello: 'hombros', Core: 'core', 'Bíceps': 'brazos', 'Tríceps': 'brazos', Antebrazos: 'brazos' };
  const groupColor = (m) => `var(--g-${GRUPO[m] || ([...S.BACK_MUSCLES, ...S.LEGACY_MUSCLES].includes(m) ? 'espalda' : 'piernas')})`;
  /** Dibujo decorativo (lo que muestra siempre está también en texto). levels: Map músculo → 0 a 1. */
  function bodySvg(levels, cls = '') {
    const lv = (m) => Math.max(levels.get(m) || 0, S.BACK_MUSCLES.includes(m) ? levels.get('Espalda') || 0 : 0);
    let n = 0;
    const side = (list, dx) => {
      const half = `<path class="b0" d="${BASE}"/>` + list.map(([m, d]) => (lv(m)
        ? `<path class="b1" style="--c:${groupColor(m)};--o:${lv(m).toFixed(2)};--d:${n++}" d="${d}"/>` : `<path class="b2" d="${d}"/>`)).join('');
      return `<g transform="translate(${dx})"><ellipse class="b0" cx="50" cy="13" rx="8.6" ry="10.6"/>${half}<g transform="matrix(-1 0 0 1 100 0)">${half}</g></g>`;
    };
    return `<svg class="body ${cls}" viewBox="10 0 156 198" aria-hidden="true">${side(CUERPO[0], 0)}${side(CUERPO[1], 76)}</svg>`;
  }
  /** Músculos de una lista de { principales/secundarios }: principal = 1, secundario = tenue. */
  function levelsOf(muscles) {
    const lv = new Map(), up = (m, v) => lv.set(m, Math.max(lv.get(m) || 0, v));
    muscles.filter(Boolean).forEach((mu) => { mu.primary.forEach((m) => up(m, 1)); mu.secondary.forEach((m) => up(m, .4)); });
    return lv;
  }
  /** Color del ejercicio: el de su primer músculo principal (gris si no se conoce). */
  const exColor = (find, ex) => { const mu = find(ex); return mu && mu.primary[0] ? groupColor(mu.primary[0]) : 'var(--muted)'; };
  /** Ejercicios de una sesión con alguna serie ✓. */
  const doneExs = (s) => s.exercises.filter((ex) => ex.sets.some((st) => st.done));
  const volumeOf = (s) => s.exercises.reduce((a, ex) => a + ex.sets.filter((x) => x.done).reduce((b, x) => b + S.setVolume(x), 0), 0);
  /** ['Pecho', 'Bíceps', 'Isquiotibiales'] → "pecho, bíceps e isquiotibiales" */
  const joinY = (list) => {
    const l = list.map((x) => x.toLowerCase()), z = l.pop();
    return l.length ? `${l.join(', ')} ${/^h?i/.test(z) ? 'e' : 'y'} ${z}` : z || '';
  };
  /** Pantalla vacía: qué va a aparecer acá y el botón para lograrlo. */
  const emptyState = (title, text, to, label) => `<div class="empty">${bodySvg(new Map(S.MUSCLES.map((m) => [m, 1])))}
      <h2>${title}</h2><p>${text}</p><button class="primary" data-act="go-tab" data-to="${to}">${label}</button></div>`;

  /* Ayudas: se ven abiertas hasta tocar "Entendido" (se recuerda en este dispositivo); después
     queda un ⓘ junto al título que las vuelve a abrir. Los avisos (sesión de ayer, backup) no van acá. */
  const helpSeen = (id) => !!S.getPref('help.' + id);
  const helpBox = (id, html) => (S.opt('help') && (!helpSeen(id) || ui.helpOpen.has(id)) ? `
    <div class="help-box"><div>${html}</div><button class="help-ok" data-act="help-ok" data-help="${id}">Entendido</button></div>` : '');
  const helpBtn = (id) => (S.opt('help') && helpSeen(id) && !ui.helpOpen.has(id)
    ? `<button class="info" data-act="help-show" data-help="${id}" aria-label="Ver ayuda">i</button>` : '');

  /** Casillero de RIR de una serie (opcional; se esconde desde Datos → Opciones, sin borrar lo guardado). */
  const rirInput = (st) => (S.opt('rir')
    ? `<input class="rir" inputmode="numeric" data-f="rir" value="${st.rir ?? ''}" placeholder="RIR" aria-label="Repeticiones en reserva (RIR)">` : '');

  /** Vibración muy corta al completar algo (Android; en iPhone no existe y se ignora). */
  const haptic = (ms) => { try { if (navigator.vibrate) navigator.vibrate(ms); } catch (e) { /* nada */ } };

  let toastTimer;
  /** Aviso breve abajo. Con action ({ label, fn }) suma un botón (ej.: "Deshacer") y dura más. */
  function toast(msg, action) {
    const t = document.getElementById('toast');
    t.textContent = msg;
    t.classList.toggle('act', !!action);
    if (action) {
      const b = document.createElement('button');
      b.textContent = action.label;
      b.onclick = () => { clearTimeout(toastTimer); t.classList.remove('show'); action.fn(); };
      t.appendChild(b);
    }
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('show'), action ? 10000 : 2600);
  }

  /** Destello corto en lo que acaba de cambiar (una fila copiada, la sesión recién guardada). */
  function flash(...els) {
    els.filter(Boolean).forEach((el) => {
      clearTimeout(el.flashT);
      el.classList.remove('flash'); void el.offsetWidth; el.classList.add('flash');
      el.flashT = setTimeout(() => el.classList.remove('flash'), 1200);
    });
  }
  /** Series (sin ✓) del ejercicio i en pantalla: la fila, o su línea si está en superserie. */
  const setRows = (i) => [...$view.querySelectorAll(`.ssline[data-ex="${i}"], .ex[data-ex="${i}"]:not(.superset) .setw`)]
    .filter((x) => !x.closest('.ssset.done') && !x.querySelector('.set.done'));
  const byId = (id) => $view.querySelector(`[data-id="${CSS.escape(id)}"]`);

  /** Error junto al campo que falta: lo marca, lleva hasta ahí y queda hasta que se corrige. */
  function fieldErr(el, msg) {
    if (!el) { toast(msg); return; }
    clearErr();
    const p = document.createElement('p');
    p.className = 'err field-err'; p.setAttribute('role', 'alert'); p.textContent = msg;
    el.closest('.setw, .barpick, .bwform, label').after(p);
    el.classList.add('invalid'); el.setAttribute('aria-invalid', 'true');
    if (el.matches('input')) el.focus({ preventScroll: true });
    el.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  }
  function clearErr() {
    document.querySelectorAll('.field-err').forEach((x) => x.remove());
    document.querySelectorAll('[aria-invalid]').forEach((x) => { x.classList.remove('invalid'); x.removeAttribute('aria-invalid'); });
  }
  $view.addEventListener('input', (e) => { if (e.target.hasAttribute('aria-invalid')) clearErr(); }, true);
  const needBar = (card) => fieldErr(card.querySelector('.barpick.need'), 'Elegí la barra de hoy para poder marcar');
  const needReps = (box) => fieldErr([...box.querySelectorAll('.setw')].concat(box.matches('.setw') ? box : [])
    .filter((w) => !w.querySelector('.set.done, .ssset.done'))
    .flatMap((w) => [...w.querySelectorAll('input[data-f="reps"], input[data-f="dreps"]')]).find((x) => !(S.parseNum(x.value) > 0)
      && (x.dataset.f === 'reps' || x.value || x.closest('.dropline').querySelector('.stepper input').value)), 'Cargá las repeticiones para poder marcar');

  /** Por encima de esto, antes de marcar se pregunta "¿seguro?" (casi siempre es un error de tipeo). */
  const MAX_KG = 400, MAX_REPS = 100;
  /** "1.000" / "2.500": punto de miles, que se leería como 1 kg. Se rechaza: los decimales van con coma. */
  const isThousands = (txt) => /^\d{1,3}\.\d{3}$/.test(String(txt || '').trim());

  /** Ventana con varias opciones (para cuando confirm(), con solo Aceptar/Cancelar, no alcanza).
   *  options: [{ label, value, cls }]. Devuelve una promesa con el value elegido, o null si se
   *  cierra sin elegir (tocar afuera o Esc). Los toques del primer instante se ignoran: así un
   *  doble toque en el botón que la abrió no elige una opción sin querer. */
  /** Ventana modal: lo de atrás queda inerte, el foco entra en la ventana y al cerrar vuelve a donde estaba. */
  function modal(box) {
    const before = document.activeElement;
    const sheet = box.querySelector('.sheet');
    sheet.tabIndex = -1;
    const back = [document.getElementById('view'), document.getElementById('tabs'),
      ...document.querySelectorAll('.sheet-bg:not(.out)')].filter((el) => el !== box && !el.inert);
    back.forEach((el) => { el.inert = true; });
    document.body.appendChild(box);
    sheet.focus({ preventScroll: true });
    return () => {
      box.classList.add('out'); box.inert = true;      // sale con una animación corta; lo de atrás ya responde
      setTimeout(() => box.remove(), 180);
      back.forEach((el) => { el.inert = false; });
      if (before && before.isConnected) before.focus({ preventScroll: true });
    };
  }

  function choose(title, html, options, extra) {
    return new Promise((resolve) => {
      const opened = Date.now();
      const box = document.createElement('div');
      box.className = 'sheet-bg' + (extra ? ' ' + extra.cls : '');
      box.innerHTML = `
        <div class="sheet" role="dialog" aria-modal="true" aria-labelledby="sheet-t">
          <div class="grab" aria-hidden="true"></div>
          ${extra ? `<div class="pr-n">${extra.hero}</div>` : ''}
          <h2 id="sheet-t">${esc(title)}</h2>
          ${!html ? '' : extra ? `<div>${html}</div>` : `<p class="muted">${html}</p>`}
          <div class="stack">${options.map((o, i) =>
            `<button class="block ${o.cls || ''}" data-i="${i}">${esc(o.label)}</button>`).join('')}</div>
        </div>`;
      let open = true, drag = null, dragged = false;
      const close = (v) => { if (!open) return; open = false; document.removeEventListener('keydown', key, true); release(); resolve(v); };
      const key = (ev) => { if (ev.key === 'Escape') { ev.preventDefault(); close(null); } };
      box.addEventListener('click', (ev) => {
        if (dragged || Date.now() - opened < 450) return;
        const b = ev.target.closest('button[data-i]');
        if (b) close(options[+b.dataset.i].value);
        else if (ev.target === box) close(null);
      });
      // Arrastrar hacia abajo desde la manija o el título = tocar afuera (cerrar sin elegir).
      const sheet = box.querySelector('.sheet');
      box.addEventListener('pointerdown', (ev) => {
        dragged = false;
        if (box.matches('.prs') || !ev.isPrimary || !ev.target.closest('.grab, #sheet-t')) return;
        drag = { y: ev.clientY, t: Date.now(), dy: 0 };
      });
      box.addEventListener('pointermove', (ev) => {
        if (!drag) return;
        drag.dy = Math.max(0, ev.clientY - drag.y);
        if (drag.dy > 4) dragged = true;
        sheet.style.cssText = `animation:none;transition:none;transform:translateY(${drag.dy}px)`;
      });
      const drop = (ev) => {
        if (!drag) return;
        const { dy, t } = drag; drag = null;
        if (ev.type === 'pointerup' && (dy > 110 || (dy > 30 && dy / (Date.now() - t) > .5))) {
          sheet.style.animation = ''; close(null);
        } else sheet.style.cssText = 'animation:none';
      };
      box.addEventListener('pointerup', drop); box.addEventListener('pointercancel', drop);
      document.addEventListener('keydown', key, true);
      const release = modal(box);
    });
  }

  /** Recorrido de primer uso: pasos cortos, uno por ventana. Se puede salir en cualquier momento. */
  const TOUR = [
    ['1 de 5 · Entrenar', 'Elegí el día (la app te propone el que toca). Cargá peso y repeticiones de cada serie y tocá ✓. Arriba de cada ejercicio ves "Última vez" para saber qué superar.'],
    ['2 de 5 · Terminar', 'Al final tocá "Terminar". Si quedaron series sin ✓, te pregunto qué hacer con ellas: nada se borra si vos no lo elegís.'],
    ['3 de 5 · Historial y Progreso', 'En Historial ves tus sesiones y podés mandar varios días por WhatsApp. En Progreso hay gráficos, tu 1RM estimado y los ejercicios que se estancaron.'],
    ['4 de 5 · Rutina', 'Cambiá ejercicios, series, repeticiones y notas. Con Enter pasás al campo siguiente. Cambiar la rutina no toca tu historial.'],
    ['5 de 5 · Datos y Opciones', 'Tus datos viven en este dispositivo: exportá un backup de vez en cuando, o entrá con Google para sincronizarlos. En Opciones prendés o apagás RIR, RPE, 1RM y las ayudas.'],
  ];
  async function runTour() {
    for (let i = 0; i < TOUR.length; i++) {
      const last = i === TOUR.length - 1;
      const v = await choose(TOUR[i][0], esc(TOUR[i][1]), [
        { label: last ? 'Listo, empezar' : 'Siguiente', value: 'next', cls: 'primary' },
        ...(i ? [{ label: 'Anterior', value: 'back' }] : []),
        ...(last ? [] : [{ label: 'Salir', value: 'exit' }]),
      ]);
      if (v === 'back') i -= 2;
      else if (v !== 'next') break;
    }
    S.setPref('tour', 1);
    if (ui.tab === 'train') render();
  }

  /** Descarga un archivo generado en el navegador. */
  function download(filename, text, mime) {
    const url = URL.createObjectURL(new Blob([text], { type: mime }));
    const a = document.createElement('a');
    a.href = url; a.download = filename;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  /** Texto de una serie: "20×10" o, con drop set, "20×10 + 15×10". */
  const fmtSet = (st) => `${fmt(st.weight) || '–'}×${st.reps ?? '–'}`
    + (st.drop ? ` + ${fmt(st.drop.weight) || '–'}×${st.drop.reps ?? '–'}` : '');

  /** Una serie es válida para marcarla si tiene reps > 0 y peso vacío o >= 0.
   *  Si tiene parte drop con datos, también necesita reps > 0 (el drop vacío se ignora). */
  const setValid = (st) => st.reps > 0 && (st.weight == null || st.weight >= 0)
    && (!st.drop || (st.drop.weight == null && st.drop.reps == null) || st.drop.reps > 0);

  /** Sincroniza el flag "done" del ejercicio con sus series. */
  const syncEx = (ex) => { ex.done = ex.sets.length > 0 && ex.sets.every((st) => st.done); };

  /* ======================================================================
     ENTRENAR
     ====================================================================== */

  /** Sesión visible: la que se está editando, o la que está en curso. */
  function currentSession() {
    if (ui.editId) return S.find(S.state.sessions, ui.editId) || null;
    return S.state.sessions.find((s) => !s.finished) || null;
  }

  /** Día sugerido: el que hace más tiempo que no se hace (uno que nunca se hizo va primero, en el orden
   *  de la rutina). Con una rotación normal coincide con "el siguiente"; si se saltea un día, lo propone.
   *  Los complementos (ejercicios recuperados de otro día) no cuentan como haber hecho ese día. */
  function suggestedDayId(stats) {
    const days = S.state.routine.days.filter((d) => d.exercises.length);
    if (!days.length) return S.state.routine.days[0] && S.state.routine.days[0].id;
    const st = stats || S.dayStats();
    const order = (d) => (st[d.id].last ? st[d.id].last.order : -1);
    return days.slice().sort((a, b) => order(a) - order(b))[0].id;
  }

  /** "hoy" · "ayer" · "hace 5 días" para una fecha "AAAA-MM-DD". */
  const daysAgo = (date) => Math.round((toDate(S.todayStr()) - toDate(date)) / 864e5);
  const agoText = (date) => { const n = daysAgo(date); return n <= 0 ? 'hoy' : n === 1 ? 'ayer' : `hace ${n} días`; };

  function viewTrain() {
    const s = currentSession();
    return s ? trainSession(s) : trainPicker();
  }

  /** Grupos musculares más trabajados de un día ("Pecho · Tríceps · Hombros"), o '' si no hay músculos cargados
   *  o si el nombre del día ya los dice todos (ej.: "Día 1 · Pecho, hombros y tríceps"). */
  function dayMusclesText(d) {
    const r = S.dayMuscles(d);
    if (!r) return '';
    const norm = (x) => String(x).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    const name = norm(d.name);
    if (r.full) return /complet|full|cuerpo/.test(name) ? '' : 'Cuerpo completo';
    return r.groups.every((g) => name.includes(norm(g).slice(0, 5))) ? '' : r.groups.join(' · ');
  }

  /** Lo que la tarjeta del día le dice a la persona, según cuándo lo hizo por última vez. */
  function heroText(last, trained) {
    if (!trained) return 'Un buen día para arrancar.';
    if (!last) return 'Todavía no lo hiciste nunca. Hoy se estrena.';
    const n = daysAgo(last.date);
    return n <= 0 ? 'Ya lo hiciste hoy. ¿Otra vuelta?' : n > 14 ? `Hace ${n} días que no lo hacés. Te está esperando.` : `La última vez fue ${agoText(last.date)}.`;
  }

  function trainPicker() {
    const days = S.state.routine.days;
    if (!days.length) return '<h1>Entrenar</h1>' + emptyState('Tu rutina está vacía', 'Creá el primer día y sus ejercicios para empezar a entrenar.', 'routine', 'Armar mi rutina');
    const stats = S.dayStats();
    const next = suggestedDayId(stats);
    const trained = S.state.sessions.some((s) => s.finished);
    // Debajo de cada día, cuándo se hizo por última vez (así se ve qué día quedó atrás).
    const when = (d) => (!trained ? '' : stats[d.id].last
      ? ` · ${agoText(stats[d.id].last.date)}` : ' · <span class="warn-txt">nunca</span>');
    const tourCard = !trained && !S.getPref('tour') ? `
      <div class="note"><b>¿Primera vez?</b> Hay un recorrido de 1 minuto.
        <div class="row" style="margin-top:8px"><button class="primary" data-act="tour">Ver recorrido</button>
        <button data-act="tour-skip">Ahora no</button></div></div>` : '';
    const find = S.muscleFinder(), dayBody = (d, cls) => bodySvg(levelsOf(d.exercises.map(find)), cls);
    // El día sugerido es el protagonista; los demás quedan en una lista tranquila.
    const nextDay = days.find((d) => d.id === next);
    // Si hoy ya se entrenó, no se dice «Hoy toca»: la buena noticia y qué sigue.
    const today = S.state.sessions.filter((s) => s.finished && s.date === S.todayStr());
    const skipped = today.reduce((n, s) => n + S.stillSkipped(s).length, 0);
    const hero = nextDay ? `
      <button class="hero block" data-act="start" data-day="${esc(nextDay.id)}">
        <span class="eyebrow">${today.length ? '✓ Ya entrenaste hoy' : 'Hoy toca'}</span>
        <span class="hero-name">${today.length ? 'Sigue: ' : ''}${esc(nextDay.name)}</span>
        <span class="hero-low"><span class="hero-txt">
        ${dayMusclesText(nextDay) ? `<span class="hero-muscles">${esc(dayMusclesText(nextDay))}</span>` : ''}
        <span class="hero-meta">${skipped ? `${skipped === 1 ? 'Quedó 1 ejercicio' : `Quedaron ${skipped} ejercicios`} sin hacer.` : heroText(stats[nextDay.id].last, trained)}</span>
        <span class="hero-meta">${pl(nextDay.exercises.length, 'ejercicio', 'ejercicios')}</span>
        <span class="hero-go">${today.length ? 'Empezar igual' : 'Empezar'} ${ICON.arrow}</span>
        </span>${dayBody(nextDay, 'ink')}</span>
      </button>` : '';
    const others = days.filter((d) => d !== nextDay).map((d) => `
      <button class="day-btn" data-act="start" data-day="${esc(d.id)}">
        ${dayBody(d, 'mini')}
        <span>${esc(d.name)}${dayMusclesText(d) ? `<small class="day-muscles">${esc(dayMusclesText(d))}</small>` : ''}<small>${d.exercises.length} ejercicios${when(d)}</small></span>
        ${ICON.chevron}
      </button>`).join('');
    const dl = S.deloadDue();
    const deloadNote = dl ? `<div class="note"><b>Toca una descarga:</b> ${dl.tired > 1 ? `${dl.tired} ejercicios trabados` : `llevás ${dl.weeks} semanas seguidas`}. Hacé esta semana más liviana y marcá «Semana de descarga» al empezar.</div>` : '';
    return `<h1>¿Qué día entrenás?</h1>${tourCard}${exampleNote()}${deloadNote}${hero}${others ? `<div class="card daylist">${others}</div>` : ''}`;
  }

  /** ¿La rutina es todavía la de fábrica (ejemplo.json) y nunca
   *  se entrenó? Compara días y ejercicios por nombre. */
  function isExampleRoutine() {
    if (S.state.sessions.some((s) => s.finished)) return false;
    const sig = (days) => JSON.stringify(days.map((d) => d.exercises.map((e) => S.normName(e.name))));
    const mine = sig(S.state.routine.days);
    return !!window.EXAMPLE_DATA && sig(window.EXAMPLE_DATA.routine.days) === mine;
  }
  const exampleNote = () => (isExampleRoutine()
    ? `<div class="note"><b>Esta es una rutina de ejemplo.</b> Cambiala en la pestaña Rutina o cargá la tuya en Opciones → Cargar tu rutina. Tocá un día para empezar a anotar.</div>`
    : '');

  /** RIR de la vez anterior, solo si se cargó y las opciones lo permiten. Igual en todas: "RIR 2 en todas". */
  function prevRir(sets) {
    if (!S.opt('rir') || !S.opt('rirPrev') || !sets.some((st) => st.rir != null)) return null;
    const all = sets.every((st) => st.rir != null && st.rir === sets[0].rir);
    return all ? { all: sets[0].rir } : { each: sets.map((st) => (st.rir != null ? st.rir : null)) };
  }

  /** Texto "Última vez (fecha · otro día): series" de un ejercicio. */
  function prevText(s, ex) {
    const last = S.lastEntry(ex.name, s.id, s.dayId);
    if (!last) return 'Sin registros previos';
    const otherDay = last.dayId !== s.dayId && last.dayName ? ' · ' + esc(last.dayName) : '';
    const r = prevRir(last.sets);
    const body = last.sets.map((st, i) => fmtSet(st) + (r && r.each && r.each[i] != null ? ` (RIR ${r.each[i]})` : '')).join(' · ');
    return `Última vez (${fmtShort(last.date)}${otherDay}): ` + body + (r && r.all != null ? ` · RIR ${r.all} en todas` : '')
      + (S.opt('rpe') && last.rpe != null ? ` · RPE ${fmt(last.rpe)}` : '');
  }

  const targetText = (ex) => {
    const t = ex.target || {};
    return `${t.sets || ex.sets.length}×${esc(t.reps)}${t.weight != null ? ' · ' + fmt(t.weight) + ' ' + unit() : ''}`;
  };

  /** Saca de toda la superserie las vueltas sin hacer que sobran para que `ex` quede en `sets` series. */
  function trimRun(run, ex, sets) {
    const left = (e) => e.sets.filter((st) => !st.done).length, keep = Math.max(0, sets - (ex.sets.length - left(ex)));
    run.forEach((e) => { while (left(e) > keep && !e.sets[e.sets.length - 1].done) e.sets.pop(); });
  }

  /** Objetivo de hoy: { w, reps, list } o null. Con el mismo peso, a ninguna serie se le pide menos de lo que
   *  ya hizo: `list` trae la meta serie por serie (la floja sube, las otras se sostienen). */
  function progGoal(ex, p, deload) {
    // Descarga: mismo peso, una serie menos y 2 reps menos (cerca de la mitad del volumen; Helms, Pyramid 2.0, cap. 3).
    if (deload && !p.drop && p.verdict !== 'volver') return { w: p.weight, reps: Math.max(1, Math.min(...p.reps) - 2), sets: Math.max(1, ((ex.target && ex.target.sets) || p.sets) - 1), deload: true };
    const g = goalFor(ex, p);
    // Al volver de un parate, también una serie menos: retomar todo junto es un salto de carga (Rock Solid Resilience, cap. 9).
    if (g && !p.drop && p.verdict === 'volver') g.sets = Math.max(1, ((ex.target && ex.target.sets) || p.sets) - 1);
    if (g && !p.drop && g.w === p.weight) g.list = Array.from({ length: p.sets }, (_, j) => Math.max(g.reps, p.reps[j] || 0));
    return g;
  }
  const goalReps = (g, j) => (g.list && g.list[j]) || g.reps;
  const repsText = (g) => (g.list && g.list.some((r) => r !== g.list[0]) ? g.list.join(' · ') : goalReps(g, 0));

  /** Peso y reps según la doble progresión, sin mirar serie por serie. */
  function goalFor(ex, p) {
    const [lo, hi] = p.range, minR = Math.min(...p.reps);
    const step = loadMode(ex) === 'bricks' ? S.BRICK_KG : unit() === 'lb' ? 5 : 2.5;
    const discs = S.discsOf(ex.name);
    if (discs) {   // un solo disco por vez: solo existen esos pesos
      const up = discs.find((d) => d > p.weight) ?? p.weight, down = [...discs].reverse().find((d) => d <= p.weight * p.back) ?? discs[0];
      if (p.verdict === 'subir') return { w: up, reps: lo };
      if (p.verdict === 'volver') return { w: down, reps: lo };
    }
    // Salto grande (>10 % del peso, típico de mancuernas livianas) sin haber pasado la meta: antes que subir, una rep más.
    if (p.verdict === 'subir' && !discs && S.bigJump(p, step)) return { w: p.weight, reps: hi + 1, micro: true };
    if (p.drop) return { w: p.weight + (p.verdict !== 'subir' ? 0 : step), reps: lo };
    // Si sobraron reps, el salto puede ser más de un escalón (p.fit, con tope); nunca menos de uno.
    if (p.verdict === 'subir') return { w: Math.max(p.weight + step, Math.floor((p.fit || 0) / step) * step), reps: lo };
    if (p.verdict === 'volver') return { w: Math.max(step, Math.floor((p.weight * p.back) / step) * step), reps: lo };
    // Mismo peso: si sobró resto (reps + RIR), apuntá a eso dejando 1 de reserva; nunca menos de +1 ni más que el tope.
    if (p.verdict === 'reps' || p.verdict === 'estancado') return { w: p.weight, reps: p.next ?? Math.min(hi, minR + 1) };
    if (p.verdict === 'consolidar' && p.plus) return { w: p.weight, reps: hi + 1 };   // 2 por 2 (ACSM): primero reps de más
    if (p.verdict === 'consolidar' || p.verdict === 'retroceso') return { w: p.weight, reps: lo < hi ? Math.min(hi, Math.max(lo, minR)) : Math.min(hi, minR + 1) };
    return null;
  }

  /** Aviso de un drop set: habla de las dos partes y de todas las series. */
  function dropText(p, w, who, micro, fix) {
    const d = p.drop, plan = `${p.range[0]} + ${d.reps} en las ${d.sets} series`;
    const kg = `<b>${fmt(w)}${d.weight && (p.verdict !== 'subir' || micro) ? ' + ' + fmt(d.weight) : ''} ${unit()}</b>`;
    if (micro) return `<b>${who}Antes de subir, una rep más:</b> ${kg}, ${p.range[0] + 1} + ${d.reps} en todas las series.`;
    if (p.verdict === 'subir') return `<b>${who}Listo para subir:</b> ${kg}, y subí también la segunda parte.`;
    if (p.verdict === 'estancado') return `<b>${who}Estancado hace ${p.sessions} sesiones:</b> repetí ${kg} y ${fix}.`;
    if (p.verdict === 'progresa') return '';
    if (p.verdict === 'consolidar' && d.done >= d.total) return `<b>${who}Repetí</b> ${kg}${p.why.includes('límite') ? ', sin llegar al límite' : ' una vez más antes de subir'}.`;
    return `<b>${who}Repetí</b> ${kg} y buscá ${plan}.`;
  }

  /** Aviso de progresión en la tarjeta (solo en la sesión en curso): primero reps dentro del rango,
   *  después peso. Si una serie marcada ya cumple el objetivo, lo dice en vez de avisar. */
  function stallNote(s, i, withName) {
    const ex = s.exercises[i];
    const p = !s.finished && S.progressionOf(S.exKey(ex.name), !!ex.drop);
    const g = p && progGoal(ex, p, s.deload);
    if (!g || (s.deload && p.drop)) return '';
    const who = withName ? esc(ex.name) + ': ' : '';
    const attrs = `data-stall="${i}" data-named="${withName ? 1 : ''}"`;
    const [lo, hi] = p.range, mode = loadMode(ex);
    const ok = g.deload ? [] : ex.sets.filter((st) => st.done && st.weight >= g.w && st.reps >= goalReps(g, ex.sets.indexOf(st)) && (!p.drop || (st.drop && st.drop.reps >= p.drop.reps)));
    // Con número fijo o drop set, el objetivo es de todas las series; con rango escrito alcanza una.
    if (ok.length >= (lo < hi ? 1 : ex.sets.length)) return `<div class="note stall-ok" ${attrs}><b>${who}Objetivo cumplido:</b> ${fmt(ok[0].weight)} ${unit()} × ${repsText(g)}${p.drop ? ' + ' + p.drop.reps : ''}${lo < hi ? '' : ' en todas las series'}</div>`;
    const bar = mode === 'bar' && ex.bar != null ? ex.bar : 0;
    const how = bar ? ` (${fmt((g.w - bar) / 2)} por lado)` : mode === 'bricks' ? ` (${fmt(g.w / S.BRICK_KG)} bloques)` : '';
    const goal = `<b>${fmt(g.w)} ${unit()} × ${repsText(g)}</b>${how}`;
    const vol = p.verdict === 'estancado' ? S.volumeStatus(ex) : '';
    const fix = vol === 'low' ? 'sumale una serie' : vol === 'high' ? 'sacale una serie' : 'descansá más entre series';
    const nSets = g.sets ? `, ${g.sets} ${g.sets === 1 ? 'serie' : 'series'}` : '';
    const txt = g.deload ? `<b>${who}Descarga:</b> ${goal}${nSets}.` : p.drop ? dropText(p, g.w, who, g.micro, fix) : {
      subir: `<b>${who}${g.micro ? 'Antes de subir, una rep más' : 'Listo para subir'}:</b> ${goal}.`,
      volver: `<b>${who}Volvés después de ${p.days} días:</b> ${goal}${nSets}.`,
      consolidar: `<b>${who}${p.plus ? 'Sumá una rep antes de subir' : 'Repetí el peso'}:</b> ${goal}.`,
      reps: `<b>${who}Objetivo:</b> ${goal}.`,
      estancado: `<b>${who}Estancado hace ${p.sessions} sesiones:</b> no subas. Buscá ${goal} y ${fix}.`,
      retroceso: `<b>${who}Bajaron tus reps:</b> repetí ${goal} o hacé una semana más liviana.`,
    }[p.verdict];
    if (!txt) return '';
    // Un toque carga lo aconsejado en las series sin ✓ (sin marcarlas): nada se anota hasta que las hagas.
    const use = mode === 'bar' && ex.bar == null ? '' : `<button class="use-goal" data-act="use-goal" data-i="${i}">Usar ${fmt(g.w)} ${unit()} × ${repsText(g)}</button>`;
    const warn = !g.deload && (['estancado', 'retroceso'].includes(p.verdict) || (p.verdict === 'consolidar' && /debajo|todavía/.test(p.why)));
    return `<div class="note ${warn ? 'revisar' : ''}" ${attrs}>${txt}${use}</div>`;
  }

  /** Vuelve a calcular los avisos de una tarjeta sin redibujarla. */
  function refreshStall(card) {
    card.querySelectorAll('[data-stall]').forEach((n) => {
      n.outerHTML = stallNote(sessShown, Number(n.dataset.stall), !!n.dataset.named);
    });
  }

  /** Aviso si el ejercicio se viene salteando seguido (solo en la sesión en curso). */
  function skipNote(s, ex) {
    if (s.finished) return '';
    const k = S.exKey(ex.name), p = S.skipPatterns().find((x) => S.exKey(x.name) === k);
    return p ? `<div class="note revisar"><b>Lo vas salteando:</b> ${p.count} de las últimas ${p.of} sesiones. ¿Lo cambiás o lo sacás?</div>` : '';
  }

  /** Calentamiento sugerido hacia el peso más alto de hoy (series cargadas u objetivo de progresión).
   *  Solo se muestra; se esconde al completar el ejercicio (CSS). */
  function warmupNote(s, ex) {
    if (s.finished || !S.opt('warmup')) return '';
    const mode = loadMode(ex);
    if (mode === 'bar' && ex.bar == null) return '';   // sin barra elegida no se puede armar
    const p = S.progressionOf(S.exKey(ex.name), !!ex.drop), g = p && progGoal(ex, p, s.deload);
    const work = g && p.verdict === 'volver' ? g.w : Math.max(g ? g.w : 0, ...ex.sets.map((st) => st.weight || 0));
    const ramp = S.warmupRamp(work, mode, ex.bar, unit() === 'lb' ? 5 : 2.5, S.discsOf(ex.name));
    if (!ramp.length) return '';
    const load = ({ w }) => mode === 'bar' ? (w === ex.bar ? 'barra sola' : `${fmt((w - ex.bar) / 2)} por lado`)
      : mode === 'bricks' ? `${fmt(w / S.BRICK_KG)} bloques` : `${fmt(w)} ${unit()}`;
    return `<p class="prev warmup"><b>Calentamiento:</b> ${ramp.map((r) => `${load(r)} ×${r.reps}`).join(' · ')}</p>`;
  }

  /** Foto y pasos del ejercicio, solo si está en la tabla revisada (fotos.js). */
  const howOf = (name) => (S.opt('fotos') && window.Fotos ? window.Fotos.of(S.exKey(name)) : null);
  function howBtn(name, withName) {
    return howOf(name) ? `<button class="link-btn how-btn" data-act="how" data-name="${esc(name)}">Cómo se hace${withName ? ': ' + esc(name) : ''}</button>` : '';
  }
  // Foto que no carga (sin conexión): se oculta. Con captura, porque «error» no burbujea; la CSP no deja usar onerror="…".
  document.addEventListener('error', (ev) => {
    const f = ev.target.closest && ev.target.closest('.how-ph figure');
    if (f) f.classList.add('off');
  }, true);
  /** Hoja con las 2 fotos (inicio y final) y los pasos. Las fotos se piden recién al abrirla. */
  function showHow(name) {
    const h = howOf(name);
    if (!h) return;
    const img = (src, alt) => `<figure><img src="${src}" alt="${alt}" loading="lazy"><figcaption>${alt}</figcaption></figure>`;
    choose(name, `<ol class="how-steps">${h.pasos.map((p) => `<li>${esc(p)}</li>`).join('')}</ol>
      <p class="muted how-off">Sin conexión: las fotos se ven cuando haya internet (y después quedan guardadas).</p>`,
      [{ label: 'Cerrar', value: null }],
      { cls: 'how', hero: `<div class="how-ph">${img(h.fotos[0], 'Inicio')}${img(h.fotos[1], 'Final')}</div>` });
  }

  /** Solo queda abierto el primer ejercicio pendiente; tocar el nombre abre o pliega. Al editar, todo abierto. */
  function folded(s, i) {
    if (ui.editId || s.finished) return false;
    const k = s.id + ':' + i;
    if (ui.keep === k) return false;                     // se le acaba de borrar una serie: no se cierra solo
    if (ui.fold.has(k)) return ui.fold.get(k);
    const run = S.groupRuns(s.exercises).find((r) => !r.every((j) => s.exercises[j].done));
    return !run || run[0] !== i;
  }
  const foldBtn = (s, i, label) => (ui.editId || s.finished ? label
    : `<button class="fold" data-act="fold" aria-expanded="${!folded(s, i)}">${label}</button>`);

  /** Tarjeta de un ejercicio normal. */
  function exerciseCard(s, ex, i) {
    return `
      <section class="card ex ${ex.done ? 'done' : ''} ${folded(s, i) ? 'min' : ''}" data-ex="${i}">
        <div class="ex-head"><h3>${foldBtn(s, i, esc(ex.name))}${ex.drop ? helpBtn('drop') : ''}</h3><span class="target">${targetText(ex)}</span></div>
        ${howBtn(ex.name)}
        ${swapNote(ex)}${exerciseNote(s, i)}
        ${stallNote(s, i)}${skipNote(s, ex)}
        <p class="prev">${prevText(s, ex)}</p>
        ${prepBlock(ex, i, warmupNote(s, ex))}
        ${ex.drop ? helpBox('drop', '↳ <b>Drop set:</b> cada serie tiene una segunda parte sin descanso, con menos peso.') : ''}
        <div class="set-head"><span>#</span><span>${weightHead(ex)}</span><span>reps</span><span></span><span></span></div>
        ${ex.sets.map((st, j) => setRow(st, j, ex)).join('')}
        <div class="row" style="margin-top:8px">
          <button data-act="add-set">+ Serie</button>
          <button data-act="complete-ex" class="${ex.done ? '' : 'ok'}">${ex.done ? 'Desmarcar todo' : ICON.check + ' Completar'}</button>
        </div>
        <button class="link-btn" data-act="toggle-drop">${ex.drop ? 'Quitar drop set' : 'Activar drop set'}</button>
        ${swapBox(s, i)}
        ${rpeRow(ex)}
        ${commentBox(ex)}
      </section>`;
  }

  /** Barra y calentamiento juntos, justo antes de las series (lo último que se mira antes de empezar). */
  function prepBlock(ex, i, warm) {
    const bar = barPicker(ex, i), rest = S.opt('rest') ? S.restSuggest(ex.target && ex.target.reps) : null;
    const restP = rest ? `<p class="prev warmup rest-hint"><b>Descanso sugerido:</b> ${rest} entre series</p>` : '';
    return bar || warm || restP ? `<div class="prep">${bar}${warm}${restP}</div>` : '';
  }

  /** Esfuerzo del ejercicio (RPE 1-10). Solo si la opción está prendida. */
  function rpeRow(ex) {
    if (!S.opt('rpe')) return '';
    const vals = []; for (let v = 5; v <= 10; v += 0.5) vals.push(v);
    return `<div class="rpe-row"><label>${esc(ex.name)} · RPE (qué tan duro fue, 10 = al límite)
      <select data-f="rpe" aria-label="RPE de ${esc(ex.name)}"><option value="">–</option>${vals.map((v) => `<option value="${v}" ${ex.rpe === v ? 'selected' : ''}>${fmt(v)}</option>`).join('')}</select></label></div>`;
  }

  /** Tarjeta de superserie: 2+ ejercicios que se alternan. Cada serie lleva una línea por
   *  ejercicio (con su peso y reps) y UN solo tilde para la serie completa. */
  function supersetCard(s, idxs) {
    const exs = idxs.map((i) => s.exercises[i]);
    const allDone = exs.every((e) => e.done);
    const nSets = Math.max(...exs.map((e) => e.sets.length));
    const rows = [];
    for (let j = 0; j < nSets; j++) {
      const lines = idxs.map((i) => {
        const st = S.setAt(exs, s.exercises[i], j);
        if (!st) return '';
        return `
          <div class="ssline" data-ex="${i}">
            <span class="ssname">${esc(s.exercises[i].name)}${{ bar: ' · discos de UN lado', bricks: ' · cantidad de bloques', plain: '' }[loadMode(s.exercises[i])]}</span>
            <div class="ssinputs">
              ${weightField(st, s.exercises[i], false, 'Peso de ' + esc(s.exercises[i].name))}
              <input class="reps" inputmode="numeric" data-f="reps" value="${st.reps ?? ''}" placeholder="0" aria-label="Repeticiones de ${esc(s.exercises[i].name)}, serie ${j + 1}">
              ${totCaption(st, s.exercises[i], false)}
              ${rirInput(st)}
            </div>
          </div>`;
      }).join('');
      const done = S.roundDone(exs, j);
      rows.push(`
        <div class="setw" data-set="${j}">
          <div class="ssset ${done ? 'done' : ''}">
            <span class="n">${j + 1}</span>
            <div class="sslines">${lines}</div>
            <button class="chk" data-act="toggle-set" aria-label="Serie completa ${j + 1} hecha" aria-pressed="${done}">${ICON.check}</button>
            <button class="x" data-act="del-set" aria-label="Quitar serie ${j + 1}">${ICON.close}</button>
          </div>
        </div>`);
    }
    const notes = idxs.map((i) => swapNote(s.exercises[i], true) + exerciseNote(s, i, true)).join('');
    const rpes = idxs.map((i) => `<div data-ex="${i}">${rpeRow(s.exercises[i])}</div>`).join('');
    const prevs = exs.map((e) => `<p class="prev"><b>${esc(e.name)}</b> · ${prevText(s, e)}</p>`).join('');
    return `
      <section class="card ex superset ${allDone ? 'done' : ''} ${folded(s, idxs[0]) ? 'min' : ''}" data-ex="${idxs[0]}" data-group="${idxs.join(',')}">
        <div class="ex-head"><h3>${foldBtn(s, idxs[0], `Superserie<span class="fold-names">: ${exs.map((e) => esc(e.name)).join(' + ')}</span>`)}${helpBtn('superset')}</h3><span class="target">${exs.map(targetText).join(' + ')}</span></div>
        ${helpBox('superset', 'Hacé una serie de cada ejercicio, uno tras otro, y recién ahí descansá. El ✓ marca la vuelta completa.')}
        ${exs.map((e) => howBtn(e.name, true)).join('')}
        ${notes}
        ${prevs}
        ${idxs.map((i) => stallNote(s, i, true)).join('')}
        ${idxs.map((i) => barPicker(s.exercises[i], i, s.exercises[i].name)).join('')}
        ${rows.join('')}
        <div class="row" style="margin-top:8px">
          <button data-act="add-set">+ Serie</button>
          <button data-act="complete-ex" class="${allDone ? '' : 'ok'}">${allDone ? 'Desmarcar todo' : ICON.check + ' Completar'}</button>
        </div>
        ${rpes}
        ${idxs.map((i) => swapBox(s, i, true)).join('')}
        ${exs.map((e) => commentBox(e, true)).join('')}
      </section>`;
  }

  /** "Cambiar ejercicio" solo por hoy (la rutina no se toca). Con el cuadro abierto, pide el nuevo nombre. */
  function swapBox(s, i, withName) {
    const ex = s.exercises[i];
    if (s.finished || ex.done) return '';
    if (!ui.swap || ui.swap.sid !== s.id || ui.swap.i !== i) {
      return `<button class="link-btn" data-act="swap-ex" data-i="${i}">Cambiar ${withName ? esc(ex.name) : 'ejercicio'}</button>`;
    }
    const pains = S.painAlternatives(s, i), pain = pains.find((p) => p.zone === ui.swap.pain);
    const alts = pain ? pain.alts : S.alternatives(s, i), eq = (!pain && ui.swap.eq) || '';
    const eqs = ['Mancuernas', 'Peso corporal'].filter((q) => alts.some((a) => a.eq === q));
    const list = alts.filter((a) => !eq || a.eq === eq).slice(0, pain ? 7 : 5);
    const sug = !alts.length ? '' : `
        <p class="swap-t">Cambiar ${esc(ex.name)} por <span class="muted">(solo hoy)</span></p>
        ${pains.length ? `<div class="chips" role="group" aria-label="Zona que molesta"><span class="muted">Me molesta:</span>${pains.map((p) =>
          `<button class="chip ${p === pain ? 'on' : ''}" aria-pressed="${p === pain}" data-act="swap-pain" data-zone="${p.zone}">${p.zone}</button>`).join('')}</div>` : ''}
        ${pain ? '<p class="swap-p">Primero probá con menos peso y más repeticiones. Si sigue, cambiá:</p>' : ''}
        ${!pain && eqs.length && alts.length > 5 ? `<div class="chips" role="group" aria-label="Equipo">${['', ...eqs].map((q) =>
          `<button class="chip ${q === eq ? 'on' : ''}" aria-pressed="${q === eq}" data-act="swap-eq" data-eq="${q}">${q || 'Todo'}</button>`).join('')}</div>` : ''}
        <div class="swap-alts">${list.map((a) =>
          `<button data-act="swap-go" data-name="${esc(a.name)}"><span>${esc(a.name)}</span><small>${esc(a.eq)}</small></button>`).join('')}</div>
        ${pain ? '<p class="swap-p muted">Si el dolor es fuerte o no mejora en unas semanas, consultá a un médico.</p>' : ''}`;
    return `<div class="stack swap-box">${sug}
        <label>${sug ? 'O escribí otro' : `Cambiar ${esc(ex.name)} por (solo hoy; la rutina no cambia)`}
          <input data-swap list="ex-names" autocomplete="off" enterkeyhint="done" placeholder="Nombre del ejercicio"></label>
        ${nameList()}
        <div class="row"><button class="primary" data-act="swap-go">Cambiar</button><button data-act="swap-cancel">Cancelar</button></div>
      </div>`;
  }

  /** Barra fija de avance de la sesión: series hechas sobre el total. */
  let sessShown = null;   // sesión dibujada (la usa refreshCard para actualizar la barra)
  function sessCount(s) {
    const sets = s.exercises.flatMap((ex) => ex.sets), done = sets.filter((st) => st.done).length;
    return { done, total: sets.length, pct: sets.length ? Math.round((done / sets.length) * 100) : 0 };
  }
  function sessBarHtml(s) {
    const c = sessCount(s);
    return `<span><b>${c.done}</b> de ${c.total} series</span>
      <span class="sess-track"><i style="width:${c.pct}%"></i></span>
      <span class="sess-rest" id="sess-rest" hidden></span>`;
  }

  /* Contador de descanso (opción "rest"): tiempo desde el último ✓. Se calcula con la hora guardada,
     no contando vueltas, y el reloj solo cambia el texto de #sess-rest: nunca redibuja ni toca el foco. */
  let restTimer = null;
  function restTick() {
    const el = document.getElementById('sess-rest');
    const secs = el && sessShown && S.opt('rest') ? S.restGet(sessShown.id) : null;
    if (secs == null) {                                // nada que mostrar: se esconde y el reloj se apaga
      if (el) el.hidden = true;
      clearInterval(restTimer); restTimer = null;
      return;
    }
    el.hidden = false;
    el.textContent = `Descanso ${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`;
  }
  /** Prende el reloj si hay algo para mostrar (tras dibujar la pantalla, tras un ✓ o al volver a la app). */
  function restSync() {
    clearInterval(restTimer); restTimer = null;
    if (!document.getElementById('sess-rest')) return;
    restTick();
    if (!document.getElementById('sess-rest').hidden) restTimer = setInterval(restTick, 1000);
  }
  /** Se terminó una serie: arranca el descanso (no al editar una sesión ya guardada). */
  function restMark(s) {
    if (!S.opt('rest') || s.finished || ui.editId) return;
    S.restStart(s.id); restSync();
  }

  function trainSession(s) {
    const editing = !!ui.editId;
    sessShown = s;
    const exCards = S.groupRuns(s.exercises).map((idxs) =>
      idxs.length > 1 ? supersetCard(s, idxs) : exerciseCard(s, s.exercises[idxs[0]], idxs[0])).join('');

    const anyDone = s.exercises.some((ex) => ex.sets.some((st) => st.done));
    // Se tocó un día por error: mientras no haya nada marcado se puede volver a elegir, sin preguntar.
    const back = !editing && !anyDone ? '<button class="link-btn back-day" data-act="change-day">← Elegir otro día</button>' : '';
    // Quedó abierta desde otro día (se cerró la app a mitad de sesión). Mientras se ve, no se ofrece
    // "Es un complemento": primero se decide qué hacer con la sesión vieja (una decisión a la vez).
    // Al editar una sesión terminada se ofrece siempre, para poder marcarla después (si al hacerla no se ofreció).
    const stale = !editing && s.date < S.todayStr() ? `
      <div class="note revisar">Esta sesión empezó el <b>${esc(fmtDate(s.date))}</b> y no la terminaste.
        <div class="row" style="margin-top:8px">
          <button data-act="finish">Terminarla</button>
          <button data-act="session-today">Seguir hoy</button>
        </div>
      </div>` : '';
    return `
      ${back}
      <h1>${esc(s.dayName || 'Sesión')} ${editing ? '<span class="badge">editando</span>' : ''}${s.deload ? ' <span class="badge">descarga</span>' : ''}${helpBtn('session')}</h1>
      ${stale}
      <div class="date-row">
        <label for="s-date">Fecha</label>
        <input type="date" id="s-date" data-f="date" value="${esc(s.date)}">
      </div>
      ${s.extra || (editing && s.finished) || (!s.finished && !stale && S.pendingFor(s)) ? `<label class="opt"><span><b>Es un complemento</b><small>Ejercicios que quedaron sin hacer en este ciclo. No cuenta como un día más.</small></span>
        <input type="checkbox" data-f="extra"${s.extra ? ' checked' : ''}></label>` : ''}
      <label class="opt"><span><b>Semana de descarga</b><small>Mismo peso, una serie y 2 reps menos por ejercicio. No cuenta para subir.</small></span>
        <input type="checkbox" data-f="deload"${s.deload ? ' checked' : ''}></label>
      <div class="sess-bar" id="sess-bar">${sessBarHtml(s)}</div>
      ${helpBox('session', 'Marcá con ✓ cada serie que terminás; tocá el nombre de otro ejercicio para abrirlo. Al final te pregunto qué hacer con las que queden sin ✓.' + (S.opt('rir') ? ' <b>RIR</b> (opcional) = cuántas repeticiones más podrías haber hecho.' : ''))}
      ${exCards || '<p class="empty">Esta sesión no tiene ejercicios.</p>'}
      <p class="note all-done" hidden>✓ Hiciste todas las series. Falta guardar.</p>
      <div class="stack">
        <button class="primary block" data-act="finish">${editing || s.finished ? 'Guardar cambios' : 'Finalizar sesión'}</button>
        ${editing
          ? '<button class="block" data-act="back">Volver al historial</button>'
          : '<button class="block danger" data-act="discard">Descartar sesión</button>'}
      </div>`;
  }

  /** Notas del ejercicio de la rutina (si existe una con el mismo nombre). */
  function exerciseNote(s, i, withName) {
    const name = S.exKey(s.exercises[i].name);
    const day = S.state.routine.days.find((d) => d.id === s.dayId);
    const re = day && day.exercises.find((e) => S.exKey(e.name) === name);
    if (!re || !re.notes) return '';
    return `<div class="note ${isRevisar(re.notes) ? 'revisar' : ''}">${withName ? '<b>' + esc(s.exercises[i].name) + ':</b> ' : ''}${esc(re.notes)}</div>`;
  }

  /** Aviso de ejercicio cambiado en la sesión: "en lugar de X". */
  const swapNote = (ex, withName) => (ex.swappedFrom
    ? `<div class="note">${withName ? '<b>' + esc(ex.name) + ':</b> ' : ''}En lugar de ${esc(ex.swappedFrom)} (solo hoy)</div>` : '');

  /* ---------- peso: directo, por lado (barra) o en bloques (máquina) ---------- */

  /** Cómo se carga el peso de un ejercicio: 'bar' (discos por lado), 'bricks' (bloques) o 'plain'. */
  const loadMode = (ex) => (ex.usesBar ? 'bar' : ex.usesBricks ? 'bricks' : 'plain');
  /** Campo del modelo según el modo: el total siempre queda en "weight". */
  const LOAD_KEY = { bar: 'side', bricks: 'bricks', plain: 'weight' };

  /** Texto bajo el campo: "= 60 kg" (o qué falta para calcularlo). */
  function totText(st, ex, isDrop) {
    const w = isDrop ? (st.drop && st.drop.weight) : st.weight;
    if (loadMode(ex) === 'bricks') return w != null ? `total ${fmt(w)} ${unit()}` : `${fmt(S.BRICK_KG)} ${unit()} c/bloque`;
    if (ex.bar == null) return 'elegí la barra ↑';
    return w != null ? `total ${fmt(w)} ${unit()}` : `barra ${fmt(ex.bar)} ${unit()}`;
  }

  /** Campo de peso con sus botones −/+. Con barra: discos POR LADO; con bloques: cantidad de BLOQUES. */
  function weightField(st, ex, isDrop, aria) {
    const mode = loadMode(ex);
    const src = isDrop ? (st.drop || {}) : st;
    const f = (isDrop ? 'd' : '') + LOAD_KEY[mode];
    const val = mode === 'bar' ? S.sideOf(src, ex.bar) : mode === 'bricks' ? S.bricksOf(src) : src.weight;
    const ph = mode === 'bar' ? '1 lado' : mode === 'bricks' ? 'cant.' : (isDrop ? 'drop kg' : '0');
    const hint = mode === 'bar' ? ' (discos por lado)' : mode === 'bricks' ? ' (bloques)' : '';
    return `
        <div class="stepper">
          <button data-act="${isDrop ? 'dw-' : 'w-'}" aria-label="Menos peso">−</button>
          <input inputmode="decimal" data-f="${f}" value="${fmt(val)}" placeholder="${ph}" aria-label="${aria}${hint}">
          <button data-act="${isDrop ? 'dw+' : 'w+'}" aria-label="Más peso">+</button>
        </div>`;
  }
  const totCaption = (st, ex, isDrop) => (loadMode(ex) !== 'plain' ? `<span class="tot">${totText(st, ex, isDrop)}</span>` : '');
  /** Encabezado de la columna de peso según el modo. */
  const weightHead = (ex) => ({ bar: unit() + ' de UN lado', bricks: 'cant. de bloques', plain: unit() }[loadMode(ex)]);

  /** Guarda un peso tecleado y recalcula el total:
   *  barra → barra + 2 × lado · bloques → bloques × 5 · directo → tal cual. */
  function setWeight(st, ex, f, v) {
    const isDrop = f.charAt(0) === 'd';
    const key = isDrop ? f.slice(1) : f;
    let t = st;
    if (isDrop) { st.drop = st.drop || S.blankDrop(ex.target && ex.target.reps); t = st.drop; }
    if (key === 'weight') t.weight = v;
    else if (key === 'side') { t.side = v; t.weight = S.barTotal(ex.bar, v); }
    else if (key === 'bricks') { t.bricks = v; t.weight = S.bricksTotal(v); }
  }

  /** Al elegir la barra, las series vacías se completan con lo de la última vez pasado a discos por lado
   *  (si no, al cambiar un ejercicio a "Con barra" se perdía el prellenado). */
  function fillFromLast(s, ex) {
    const last = S.lastEntry(ex.name, s.id, s.dayId);
    if (!last || ex.bar == null) return;
    let changed = false;
    ex.sets.forEach((st, j) => {
      if (st.done || st.side != null || st.weight != null) return;
      const src = last.sets[j] || last.sets[last.sets.length - 1];
      if (!src || src.weight == null || src.weight < ex.bar) return;
      setWeight(st, ex, 'side', Math.round(((src.weight - ex.bar) / 2) * 100) / 100);
      changed = true;
    });
    if (changed) S.commit();
  }

  /** Refresca el "= total" junto al campo, sin redibujar (no se pierde el foco). */
  function updateTot(input, st, ex) {
    const holder = input.closest('.set, .dropline, .ssinputs');
    const t = holder && holder.querySelector('.tot');
    if (t) t.textContent = totText(st, ex, input.dataset.f.charAt(0) === 'd');
  }

  /** Selector de la barra que te tocó hoy: las del gimnasio (BARS) + las ya usadas + otra. */
  function barPicker(ex, i, label) {
    if (!ex.usesBar) return '';
    const extra = S.barsUsed(ex.name).filter((b) => !S.BARS.includes(b)).sort((a, b) => b - a);
    const opts = [...S.BARS, ...extra];
    const other = ex.bar != null && !opts.includes(ex.bar) ? fmt(ex.bar) : '';
    return `
      <div class="barpick ${ex.bar == null ? 'need' : ''}" data-ex="${i}">
        <span class="barlabel">${label ? esc(label) + ' · ' : ''}Barra de hoy</span>
        <div class="chips">
          ${opts.map((b) => `<button class="chip ${ex.bar === b ? 'on' : ''}" data-act="pick-bar" data-bar="${b}">${fmt(b)} kg</button>`).join('')}
          <input class="barother ${other ? 'on' : ''}" data-f="bar" inputmode="decimal" value="${other}" placeholder="otra kg" aria-label="Peso de otra barra">
        </div>
      </div>`;
  }

  /** Comentario persistente del ejercicio (independiente de las notas de la rutina). */
  function commentBox(ex, withName) {
    return `
      <div class="comment">
        <label>${withName ? esc(ex.name) + ' · ' : ''}Comentario para próximas sesiones</label>
        <textarea data-f="comment" data-name="${esc(ex.name)}" aria-label="Comentario de ${esc(ex.name)} para próximas sesiones" rows="2" placeholder="Ej.: la próxima subir 2,5 kg, cuidar la bajada…">${esc(S.getExerciseComment(ex.name))}</textarea>
      </div>`;
  }

  /** Una serie = fila principal + (si el ejercicio es drop set) una segunda línea
   *  "↳" con el peso menor y las reps que se hacen enseguida, sin pausa. */
  function setRow(st, j, ex) {
    const drop = ex.drop ? `
      <div class="dropline">
        <span class="arrow" title="Drop set: sin pausa, con menos peso">↳</span>
        ${weightField(st, ex, true, 'Peso del drop')}
        <input class="reps" inputmode="numeric" data-f="dreps" value="${st.drop && st.drop.reps != null ? st.drop.reps : ''}" placeholder="reps" aria-label="Repeticiones del drop, serie ${j + 1}">
        <span></span><span></span>
        ${totCaption(st, ex, true)}
      </div>` : '';
    return `
    <div class="setw" data-set="${j}">
      <div class="set ${st.done ? 'done' : ''}">
        <span class="n">${j + 1}</span>
        ${weightField(st, ex, false, 'Peso')}
        <input class="reps" inputmode="numeric" data-f="reps" value="${st.reps ?? ''}" placeholder="0" aria-label="Repeticiones, serie ${j + 1}">
        <button class="chk" data-act="toggle-set" aria-label="Serie ${j + 1} hecha" aria-pressed="${!!st.done}">${ICON.check}</button>
        <button class="x" data-act="del-set" aria-label="Quitar serie ${j + 1}">${ICON.close}</button>
        ${totCaption(st, ex, false)}
        ${rirInput(st)}
      </div>${drop}
    </div>`;
  }

  /** Parada del recorrido: clase y estado con signo y texto. Con menos de 3 o más de 7 no hay línea. */
  function paintStop(card, p, on) {
    const was = card.dataset.st, st = on ? p.state : '';
    let tag = card.querySelector('.rt-tag');
    if (!on) { card.classList.remove('rt'); if (tag) tag.remove(); return; }
    card.dataset.st = st;
    card.classList.add('rt');
    if (st === 'hecho' && was && was !== 'hecho') card.classList.add('rt-recien');   // se llena solo al marcar
    else if (st !== 'hecho') card.classList.remove('rt-recien');
    const of = `${p.done} de ${p.total}`;
    const text = { hecho: '✓ Hecho', ahora: '▶ Ahora' + (p.done ? ' · ' + of : ''), parcial: '◐ ' + of,
      atras: '↷ Quedó atrás' + (p.done ? ' · ' + of : ''), falta: '○ Falta' }[st];
    if (!tag) { tag = document.createElement('small'); tag.className = 'rt-tag'; card.querySelector('.ex-head h3').append(tag); }
    if (tag.textContent !== text) tag.textContent = text;
  }

  /** Cartel de «todo hecho» y aviso de serie olvidada. Sin redibujar, así no se pierde el teclado. */
  function paintSession() {
    const s = ui.tab === 'train' && !ui.editId && currentSession();
    const done = $view.querySelector('.all-done');
    if (!s || s.finished) return;
    const c = sessCount(s);
    if (done) done.hidden = !(c.total && c.done === c.total);
    const cards = $view.querySelectorAll('.ex');
    const using = ui.card != null && $view.querySelector(`.ex[data-ex="${ui.card}"]`);
    const top = using && using.getBoundingClientRect().top;
    const stops = S.routeState(s.exercises, ui.card == null ? -1 : +ui.card);
    stops.forEach((p, k) => {
      const card = cards[k];
      if (!card) return;
      paintStop(card, p, stops.length >= 3 && stops.length <= 7);
      const sets = p.idxs.map((i, _, l) => S.setAt(l.map((x) => s.exercises[x]), s.exercises[i], p.pending)).filter(Boolean);
      const show = p.late && sets.every(setValid);
      let box = card.querySelector('.late');
      if (!show) { if (box) box.remove(); return; }
      if (!box) { box = document.createElement('div'); box.className = 'late note revisar'; card.querySelector('.ex-head').after(box); }
      const vals = sets.map((st) => (st.weight != null ? `${fmt(st.weight)} ${unit()} × ${st.reps}` : `${st.reps} reps`)
        + (st.drop && st.drop.reps ? ` + ${st.drop.weight != null ? `${fmt(st.drop.weight)} ${unit()} × ` : ''}${st.drop.reps}` : '')).join(' y ');
      box.innerHTML = `Serie ${p.pending + 1} sin ✓ · ¿${esc(vals)}? <button data-act="late-set" data-j="${p.pending}">Sí, la hice</button>`;
    });
    if (using) $view.scrollTop += using.getBoundingClientRect().top - top;
  }

  /** Actualiza solo las clases de una tarjeta (ejercicio o superserie), sin redibujar
   *  (así no se pierde el foco ni el teclado). */
  function refreshCard(card, exs) {
    const all = exs.every((e) => e.done);
    card.classList.toggle('done', all);
    if (all) { const next = card.parentElement.querySelector('.ex:not(.done)'); if (next && next.classList.contains('min')) { next.classList.remove('min'); next.classList.add('opened'); next.querySelector('.fold').setAttribute('aria-expanded', 'true'); } }   // se abre el que sigue
    card.querySelectorAll('.setw').forEach((w, j) => {
      const done = S.roundDone(exs, j);
      const row = w.querySelector('.set, .ssset');
      if (row) {
        row.classList.toggle('done', done);
        row.querySelector('.chk').setAttribute('aria-pressed', done);
      }
    });
    const back = document.querySelector('.back-day');   // ya hay algo marcado: no se ofrece cambiar de día
    if (back && exs.some((e) => e.sets.some((st) => st.done))) back.remove();
    const btn = card.querySelector('[data-act="complete-ex"]');
    btn.innerHTML = all ? 'Desmarcar todo' : ICON.check + ' Completar';
    btn.classList.toggle('ok', !all);
    refreshStall(card);
    const bar = document.getElementById('sess-bar');   // sin redibujar: el teclado y el foco siguen donde estaban
    if (bar && sessShown) {
      const c = sessCount(sessShown);
      bar.querySelector('b').textContent = c.done;
      const track = bar.querySelector('i');   // al desmarcar no se anima
      track.style.transition = c.pct < parseFloat(track.style.width) ? 'none' : '';
      track.style.width = c.pct + '%';
    }
    paintSession();
  }

  /** Avisos antes de marcar series con valores que suelen ser un error: pesos o reps enormes, o un
   *  total que salta mucho respecto de la última vez (típico: poner el TOTAL en "kg por lado", o los
   *  kg en "bloques"). Devuelve líneas de texto (vacío = todo bien). */
  function warnings(s, ex, sts) {
    const out = new Set();
    const last = S.lastEntry(ex.name, s.id, s.dayId);
    const lastMax = last ? Math.max(0, ...last.sets.map((x) => x.weight || 0)) : 0;
    const was = lastMax ? ` (la última vez: ${fmt(lastMax)} ${unit()})` : '';
    const mode = loadMode(ex);
    sts.forEach((st) => {
      const w = st.weight;
      if (st.reps > MAX_REPS) out.add(`${ex.name}: ${st.reps} repeticiones`);
      if (st.drop && st.drop.weight > MAX_KG) out.add(`${ex.name}: drop de ${fmt(st.drop.weight)} ${unit()}`);
      if (w == null) return;
      if (w > MAX_KG) out.add(`${ex.name}: ${fmt(w)} ${unit()}`);
      else if (mode === 'bar' && (lastMax ? w > lastMax * 1.5 : S.sideOf(st, ex.bar) >= 50)) {
        out.add(`${ex.name}: quedan ${fmt(w)} ${unit()} en total${was}. En el casillero va solo lo de UN lado, sin la barra`);
      } else if (mode === 'bricks' && (lastMax ? w > lastMax * 1.5 : S.bricksOf(st) > 25)) {
        out.add(`${ex.name}: ${fmt(S.bricksOf(st))} bloques = ${fmt(w)} ${unit()}${was}. En el casillero va la cantidad de bloques, no los kg`);
      } else if (mode === 'plain' && lastMax >= 10 && w > lastMax * 2) {
        out.add(`${ex.name}: ${fmt(w)} ${unit()}${was}`);
      }
    });
    return [...out];
  }

  /** Pregunta antes de marcar si hay algo raro. Devuelve true si se puede seguir. */
  const okToMark = (lines) => !lines.length
    || confirm('Revisá antes de marcar:\n\n• ' + lines.join('\n• ') + '\n\n¿Marcar igual?');

  /** Una serie sin ✓ que se puede guardar como hecha: tiene reps y, si lleva barra, la barra está elegida. */
  const markable = (ex, st) => setValid(st) && !(ex.usesBar && ex.bar == null);
  /** Aviso de series que se van a marcar sin peso (o en 0), si ese ejercicio lleva peso: sin historial o con peso antes. */
  function noWeight(s, ex, sts) {
    const last = S.lastEntry(ex.name, s.id, s.dayId);
    const usesWeight = !last || last.sets.some((x) => x.weight > 0);
    const n = sts.filter((st) => !(st.weight > 0)).length;
    return usesWeight && n ? [`${ex.name}: ${n} serie(s) sin peso`] : [];
  }

  /** Cuenta las series: con ✓, cargadas sin ✓ (se pueden guardar) y vacías (sin reps).
   *  "where" = "Press inclinado (3) · Aperturas (4)": dónde quedaron las cargadas sin ✓. */
  function countSets(s) {
    const c = { done: 0, loaded: 0, empty: 0, started: 0, untouched: [] }, by = [];
    s.exercises.forEach((ex) => {
      let n = 0;
      ex.sets.forEach((st) => { if (st.done) c.done++; else if (markable(ex, st)) n++; else c.empty++; });
      if (n) { c.loaded += n; by.push(`${ex.name} (${n})`); }
      if (!ex.sets.some((st) => st.done)) { if (n) c.untouched.push(ex.name); } else c.started += n;   // sin ninguna ✓ = no empezado
    });
    c.where = by.slice(0, 4).join(' · ') + (by.length > 4 ? ` y ${by.length - 4} más` : '');
    return c;
  }

  /** "Finalizar sesión" (sesión nueva) o "Guardar cambios" (sesión del historial).
   *  Nunca borra lo cargado sin preguntar: las series sin ✓ que tienen datos se pueden guardar
   *  como hechas, y la sesión solo se borra si se elige explícitamente "Descartar" / "Borrar". */
  let finishing = false;
  const pl = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`;
  async function finishSession() {
    const s = currentSession();
    if (!s || finishing) return;
    const editing = !!ui.editId;
    const { done, loaded, empty, where, started, untouched } = countSets(s);
    const emptyTxt = empty ? ` Las ${empty} vacías (sin reps) no se guardan.` : '';
    const loadedTxt = `Sin ✓: ${where}. Revisá si las hiciste: pueden tener los números que la app completó sola.${emptyTxt}`;
    let choice = 'save';

    if (loaded && done && untouched.length) {
      // Ejercicios sin ninguna ✓: lo más probable es que no se hicieron. Guardarlos como hechos con los
      // números que completó la app inventaría datos, así que la opción principal los deja afuera.
      choice = await askFinish(`${pl(untouched.length, 'ejercicio', 'ejercicios')} sin marcar`,
        `${untouched.join(', ')}. Si no los hiciste, quedan anotados como "sin hacer" y no cuentan en tu progreso.`
        + (started ? ` En los que sí empezaste ${started === 1 ? 'queda 1 serie' : `quedan ${started} series`} sin ✓.` : '') + emptyTxt, [
        { label: started ? `Guardar sin esos ejercicios (y las ${started} series de los otros)` : 'Guardar sin esos ejercicios', value: 'started', cls: 'primary' },
        ...(started ? [{ label: done === 1 ? 'Guardar solo la serie con ✓' : `Guardar solo las ${done} con ✓`, value: 'save' }] : []),
        { label: `Los hice: guardar las ${done + loaded} series`, value: 'all' },
        { label: 'Volver a la sesión', value: null },
      ]);
    } else if (loaded && done) {
      choice = await askFinish(`${pl(loaded, 'serie', 'series')} sin ✓`, `Marcaste ${done} con ✓. ${loadedTxt}`, [
        { label: `Guardar las ${done + loaded} series`, value: 'all', cls: 'primary' },
        { label: done === 1 ? 'Guardar solo la serie con ✓' : `Guardar solo las ${done} con ✓`, value: 'save' },
        { label: 'Volver a la sesión', value: null },
      ]);
    } else if (loaded) {
      choice = await askFinish('No marcaste ninguna serie con ✓', loadedTxt, [
          { label: `Guardar las ${loaded} series`, value: 'all', cls: 'primary' },
          { label: 'Volver a la sesión', value: null },
          // Al editar una sesión del historial no se ofrece borrarla: para eso está "Borrar" en Historial.
          ...(editing ? [] : [{ label: 'Descartar la sesión', value: 'delete', cls: 'danger' }]),
        ]);
    } else if (!done) {
      choice = editing
        ? await askFinish('Esta sesión quedó vacía',
          'Ninguna serie tiene repeticiones cargadas. Si la borrás, desaparece del historial y no se puede deshacer.', [
            { label: 'Volver a la sesión', value: null, cls: 'primary' },
            { label: 'Borrar del historial', value: 'delete', cls: 'danger' },
          ])
        : await askFinish('No hay nada para guardar', 'Ninguna serie tiene repeticiones cargadas.', [
          { label: 'Volver a la sesión', value: null, cls: 'primary' },
          { label: 'Descartar la sesión', value: 'delete', cls: 'danger' },
        ]);
    }
    if (!choice) return;

    // Mientras la ventana estaba abierta pudo llegar una versión nueva desde la nube: se usa la actual.
    const live = S.find(S.state.sessions, s.id);
    if (!live) { toast('La sesión ya no existe'); ui.editId = null; go('history'); return; }
    if (choice === 'delete') {
      S.deleteSession(live.id); S.restClear(); ui.editId = null;
      toast(editing ? 'Sesión borrada del historial' : 'Sesión descartada');
      go(editing ? 'history' : 'train');
      return;
    }
    if (choice === 'all' || choice === 'started') {
      // 'started': solo en los ejercicios que tienen alguna ✓
      const exs = live.exercises.filter((ex) => choice === 'all' || ex.sets.some((st) => st.done));
      const lines = exs.flatMap((ex) => {
        const toMark = ex.sets.filter((st) => !st.done && markable(ex, st));
        return [...noWeight(live, ex, toMark), ...warnings(live, ex, toMark)];
      });
      if (!okToMark(lines)) return;
      exs.forEach((ex) => { ex.sets.forEach((st) => { if (!st.done && markable(ex, st)) st.done = true; }); syncEx(ex); });
    }
    S.finishSession(live.id);
    S.restClear();
    ui.editId = null;
    toast((editing ? 'Cambios guardados ✓' : 'Sesión guardada ✓') + (empty ? ` · ${empty} vacía(s) sin guardar` : ''));
    go('history');
    if (!editing) await celebrate(live.id);
    // Se ve dónde quedó la sesión guardada (después de las marcas, que tapan toda la pantalla).
    const saved = $view.querySelector(`article[data-sid="${CSS.escape(live.id)}"]`);
    if (saved && editing) saved.scrollIntoView({ block: 'center' });
    flash(saved);
  }

  /** Algo imaginable que pese parecido a los kilos de la sesión: "como levantar 4 autos chicos". */
  const COSAS = [[12000, 'un colectivo', 'colectivos'], [5000, 'un elefante', 'elefantes'], [1000, 'un auto chico', 'autos chicos'],
    [450, 'un piano de cola', 'pianos de cola'], [150, 'una moto', 'motos'], [70, 'una heladera', 'heladeras']];
  function likeWhat(vol) {
    const kg = unit() === 'lb' ? vol * 0.4536 : vol, c = COSAS.find(([w]) => kg >= w);
    if (!c) return '';
    const n = Math.round(kg / c[0]);
    return `más o menos como ${n === 1 ? c[1] : `${n} ${c[2]}`}`;
  }

  /** Cierre de una sesión nueva, a pantalla completa: el cuerpo que se enciende, las marcas y el total. */
  function celebrate(id) {
    const s = S.find(S.state.sessions, id);
    if (!s) return null;
    const LABEL = { peso: ['Más peso que nunca', 'weight'], '1RM': ['Tu máximo estimado (1 rep)', 'e1rm'], volumen: ['Kilos totales levantados', 'volume'] };
    const prs = S.sessionPRs(id), find = S.muscleFinder(), exs = doneExs(s);
    const rows = prs.map((p, i) => `<li style="--i:${i};--c:${exColor(find, p)}"><b>${esc(p.name)}</b>${p.kinds.map((k) => {
      const [label, f] = LABEL[k];
      return `<span>${label}</span><span class="pr-vals">${fmt(p.before[f])} → <em>${fmt(p[f])} ${unit()}</em></span>`;
    }).join('')}</li>`).join('');
    const n = prs.reduce((a, p) => a + p.kinds.length, 0);
    const done = exs.reduce((a, ex) => a + ex.sets.filter((st) => st.done).length, 0), vol = volumeOf(s), min = S.sessionMinutes(s);
    const g = S.dayMuscles({ exercises: exs.map((ex) => ({ name: ex.name, sets: ex.sets.filter((st) => st.done).length, muscles: find(ex) })) });
    const worked = !g ? 'Una sesión más en la cuenta.' : `${s.date === S.todayStr() ? 'Hoy trabajaste' : 'Trabajaste'} ${g.full ? 'todo el cuerpo' : joinY(g.groups)}.`;
    const like = likeWhat(vol);
    return choose(n ? pl(n, 'marca nueva', 'marcas nuevas') : 'Buen entrenamiento', `<p>${worked}${n ? ' Y superaste tus límites.' : ''}</p>
      ${rows ? `<ul>${rows}</ul>` : ''}
      <div class="day-total">${vol ? `<b>${Math.round(vol).toLocaleString('es-AR')} ${unit()}</b><span>levantaste en total${like ? `, ${like}` : ''}</span>` : ''}
        <span>${pl(done, 'serie', 'series')}${min != null ? ` en ${min} min` : ''}</span></div>`,
    [{ label: 'Listo', value: true, cls: 'primary' }], { cls: 'prs', hero: bodySvg(levelsOf(exs.map(find))) });
  }

  /** Abre la ventana de opciones de finalizar, bloqueando un segundo "Finalizar" mientras está abierta. */
  async function askFinish(title, text, options) {
    finishing = true;
    try { return await choose(title, esc(text), options); } finally { finishing = false; }
  }

  /* ======================================================================
     HISTORIAL
     ====================================================================== */

  function viewHistory() {
    const list = S.sessions().reverse();
    if (!list.length) return '<h1>Historial</h1>' + emptyState('Acá van a quedar tus sesiones', 'Cada día que termines aparece con sus series, sus kilos y los músculos que trabajaste.', 'train', 'Empezar un día');
    // Sin cuenta los datos están solo en este teléfono: cada 10 sesiones sin backup, se recuerda.
    const since = S.sessionsSinceExport();
    const remind = !(window.Cloud && (Cloud.user || Cloud.checking)) && since >= 10 ? `
      <div class="note revisar">Hace <b>${since} entrenamientos</b> que no exportás un backup y tus datos están solo en este teléfono.
        <button class="block" style="margin-top:8px" data-act="export-json">Exportar backup ahora</button></div>` : '';
    const sel = ui.sel;
    const bar = sel ? `
      <div class="sharebar"><span><b>${sel.size}</b> elegido(s)</span>
        <button class="primary" data-act="share-go" ${sel.size ? '' : 'disabled'}>Enviar</button>
        <button data-act="share-cancel">Cancelar</button></div>`
      : '<div class="row"><button class="quiet" data-act="share-start">Compartir días por WhatsApp…</button><button class="quiet" data-act="share-week">Resumen de la semana</button></div>';
    const find = S.muscleFinder();
    return '<h1>Historial</h1>' + remind + bar + list.map((s) => {
      const vol = volumeOf(s);
      const exs = s.exercises.map((ex) => {
        const sets = ex.sets.filter((x) => x.done).map(fmtSet).join(', ');
        if (!sets) return '';
        const extra = exMetrics(ex);
        return `<div class="hist-ex"><b><i class="dot" style="background:${exColor(find, ex)}"></i>${esc(ex.name)}</b>${ex.swappedFrom ? ` <span class="muted">(en lugar de ${esc(ex.swappedFrom)})</span>` : ''} ${sets}${ex.bar != null ? ` <span class="muted">(barra ${fmt(ex.bar)})</span>` : ''}${extra ? ` <span class="muted hist-extra">${extra}</span>` : ''}</div>`;
      }).join('');
      return `
      <article class="card ${sel && sel.has(s.id) ? 'picked' : ''}" data-sid="${esc(s.id)}">
        ${sel ? '' : `<details data-id="h:${esc(s.id)}" ${ui.open.has('h:' + s.id) || !s.finished ? 'open' : ''}><summary>`}
        <div class="hist-sum">${bodySvg(levelsOf(doneExs(s).map(find)), 'mini')}<div>
        <div class="ex-head">
          ${sel ? `<label class="pick"><input type="checkbox" data-pick ${sel.has(s.id) ? 'checked' : ''} aria-label="Elegir esta sesión"></label>` : ''}
          <h3>${esc(s.dayName || 'Sesión')} ${s.finished ? '' : '<span class="badge warn">en curso</span>'}</h3>
          <span class="muted">${esc(fmtDate(s.date))}</span>
        </div>
        <p class="muted">Volumen: ${fmt(vol)} ${unit()}${S.sessionMinutes(s) != null ? ' · ' + S.sessionMinutes(s) + ' min' : ''}${s.bodyweight ? ' · peso corporal ' + fmt(s.bodyweight) + ' ' + unit() : ''}</p>
        </div></div>
        ${sel ? '' : '</summary>'}
        ${exs}
        ${S.stillSkipped(s).length ? `<div class="hist-ex muted"><span class="warn-txt">Sin hacer (${S.stillSkipped(s).length} de ${s.skipped.length + s.exercises.length}):</span> ${S.stillSkipped(s).map(esc).join(', ')}</div>` : ''}
        ${sel ? '' : `<div class="row" style="margin-top:10px">
          <button data-act="edit-session">${s.finished ? 'Editar' : 'Continuar'}</button>
          <button data-act="del-session" class="danger">Borrar</button>
        </div></details>`}
      </article>`;
    }).join('');
  }

  /** 1RM, RIR y RPE de un ejercicio, según las opciones activas. Lo usan Historial y WhatsApp. */
  function exMetrics(ex) {
    const best = S.opt('e1rmHist') ? ex.sets.filter((x) => x.done).reduce((m, x) => Math.max(m, S.e1rm(x.weight, x.reps) || 0), 0) : 0;
    const rirs = S.opt('rir') ? ex.sets.filter((x) => x.done && x.rir != null).map((x) => x.rir) : [];
    const rirTxt = rirs.length ? `RIR ${Math.min(...rirs) === Math.max(...rirs) ? Math.min(...rirs) : Math.min(...rirs) + '–' + Math.max(...rirs)}` : '';
    return [best ? `1RM ≈ ${fmt(Math.round(best))} ${unit()}` : '', rirTxt, S.opt('rpe') && ex.rpe != null ? `RPE ${fmt(ex.rpe)}` : ''].filter(Boolean).join(' · ');
  }

  /** Un día completo en texto: lo hecho (con sus complementos adentro) y lo que quedó sin hacer. */
  function dayText(s) {
    const min = S.sessionMinutes(s), extras = S.extrasOf(s);
    const head = `*${s.dayName || 'Sesión'}${s.extra ? ' (complemento)' : ''}* · ${fmtDate(s.date)}${min != null ? ' · ' + min + ' min' : ''}`
      + (extras.length ? ` · completado el ${extras.map((o) => fmtShort(o.date)).join(' y ')}` : '');
    const lines = [s, ...extras].flatMap((o) => o.exercises).map((ex) => {
      const sets = ex.sets.filter((x) => x.done).map(fmtSet).join(', ');
      if (!sets) return '';
      const extra = exMetrics(ex);
      return `• ${ex.name}${ex.swappedFrom ? ` (en lugar de ${ex.swappedFrom})` : ''}: ${sets} ${unit()}${extra ? ' · ' + extra : ''}`;
    }).filter(Boolean);
    const skipped = S.stillSkipped(s);
    if (skipped.length) lines.push(`Sin hacer: ${skipped.join(', ')}`);
    return [head, ...lines].join('\n');
  }

  /** Texto de las sesiones elegidas (del día más viejo al más nuevo), para WhatsApp. */
  function shareText(ids) {
    const list = S.sessions().filter((x) => ids.has(x.id)).sort((a, b) => (a.date < b.date ? -1 : 1));
    const inside = new Set(list.flatMap((s) => S.extrasOf(s).map((o) => o.id)));
    return list.filter((s) => !inside.has(s.id)).map(dayText).join('\n\n');
  }

  /** Manda un texto por el menú de compartir (WhatsApp) o, si no hay, lo copia. */
  async function sendText(text) {
    if (!text) return;
    if (navigator.share) {
      try { await navigator.share({ text }); ui.sel = null; render(); return; }
      catch (err) { if (err && err.name === 'AbortError') return; /* otro error: probar copiar */ }
    }
    try { await navigator.clipboard.writeText(text); toast('Texto copiado. Pegalo en WhatsApp.'); ui.sel = null; render(); }
    catch (err) { toast('No se pudo compartir ni copiar en este navegador.'); }
  }
  const shareSessions = () => sendText(shareText(ui.sel));

  /** Resumen de la semana para el profe: cada día con todo lo que hice, y lo estancado. */
  function weekText() {
    const r = S.weekReport();
    if (!r) return '';
    const end = new Date(r.week + 'T00:00'); end.setDate(end.getDate() + 6);
    const endStr = end.getFullYear() + '-' + String(end.getMonth() + 1).padStart(2, '0') + '-' + String(end.getDate()).padStart(2, '0');
    const sets = r.sessions.reduce((n, s) => n + s.sets, 0);
    const all = S.sessions();
    const lines = [`*Resumen de la semana* (${fmtShort(r.week)} al ${fmtShort(endStr)})`,
      `Entrené ${r.sessions.length} ${r.sessions.length === 1 ? 'día' : 'días'} · ${sets} series`];
    r.sessions.forEach((x) => lines.push('', dayText(all.find((s) => s.id === x.id))));
    if (r.stalled.length) {
      lines.push('', 'Para revisar:');
      r.stalled.forEach((x) => lines.push(x.verdict === 'estancado'
        ? `• ${x.name}: ${x.sessions} sesiones con ${fmt(x.weight)} ${unit()} sin sumar reps`
        : `• ${x.name}: bajan las reps con ${fmt(x.weight)} ${unit()}`));
    }
    return lines.join('\n');
  }

  /* ======================================================================
     PROGRESO
     ====================================================================== */

  /** Ejercicios unidos al elegido, y el botón para unir otro (cuando un ejercicio quedó con dos nombres). */
  function joinBlock() {
    const joined = S.aliasesOf(ui.progKey);
    return `<p class="muted" style="margin-top:8px">${joined.length ? 'Unido con: ' + joined.map((j) =>
        `<b>${esc(j.name)}</b> <button class="link-btn" data-act="split-ex" data-key="${esc(j.key)}">Separar</button>`).join(' · ') + '<br>' : ''}`
      + '<button class="link-btn" data-act="join-ex">¿Es el mismo que otro? Unir…</button></p>';
  }

  function viewProgress() {
    const names = S.exerciseNames();
    if (!names.length) return progPage('');
    if (ui.progKey == null) ui.progKey = S.getPref('progKey');        // el último elegido en este dispositivo
    if (!names.some((n) => n.key === ui.progKey)) {
      // Sin elección guardada: el primer ejercicio de la última sesión terminada (no el primero alfabético).
      const last = S.sessions().filter((s) => s.finished).pop();
      const k = last && last.exercises[0] ? S.exKey(last.exercises[0].name) : null;
      ui.progKey = names.some((n) => n.key === k) ? k : names[0].key;
    }
    const { points, best } = S.progress(ui.progKey);
    const last = points[points.length - 1];

    // Variación % vs. la última sesión de hace 4 semanas o más.
    const ref = new Date(); ref.setDate(ref.getDate() - 28);
    const p = (n) => String(n).padStart(2, '0');
    const refStr = `${ref.getFullYear()}-${p(ref.getMonth() + 1)}-${p(ref.getDate())}`;
    const old = points.filter((x) => x.date <= refStr).pop();
    let varTxt = '–', varCls = '';
    if (old && old !== last && old.maxWeight > 0) {
      const pct = ((last.maxWeight - old.maxWeight) / old.maxWeight) * 100;
      varTxt = (pct > 0 ? '+' : '') + fmt(Math.round(pct * 10) / 10) + '%';
      varCls = pct > 0 ? 'up' : pct < 0 ? 'down' : '';
    }

    return progPage(`
      <div class="card">
        <h2>Por ejercicio</h2>
        <label for="p-ex">Ejercicio</label>
        <select id="p-ex" data-f="prog">${names.map((n) =>
          `<option value="${esc(n.key)}" ${n.key === ui.progKey ? 'selected' : ''}>${esc(n.name)}</option>`).join('')}</select>
        ${joinBlock()}
        <div class="chart-box" style="margin-top:12px"><canvas id="chart"></canvas></div>
        <p class="muted" id="chart-msg"></p>
        <div class="stats">
          <div class="stat"><b>${best ? fmt(best.weight) + ' ' + unit() : '–'}</b><span>Mejor marca${best ? ' · ' + best.reps + ' reps' : ''}</span></div>
          <div class="stat"><b>${last ? fmt(last.maxWeight) + ' ' + unit() : '–'}</b><span>Último peso</span></div>
          <div class="stat"><b class="${varCls}">${varTxt}</b><span>vs. hace 4 sem.${old ? '' : ' (sin datos)'}</span></div>
        </div>
        ${e1rmBlock()}
      </div>`);
  }

  /** Progreso en cuatro secciones, para no recorrer una tira larga (la elegida se recuerda en este dispositivo). */
  const PROG_SECS = [['summary', 'Resumen'], ['exercise', 'Ejercicio'], ['muscles', 'Músculos'], ['body', 'Cuerpo']];
  function progPage(exerciseHtml) {
    if (ui.progSec == null) ui.progSec = S.getPref('progSec');
    if (!PROG_SECS.some(([k]) => k === ui.progSec)) ui.progSec = 'summary';
    const body = {
      summary: () => bentoCard() + cyclesCard() + weekCard() + dayChartCard() + cycleChartCard(),
      exercise: () => exerciseHtml + stallsCard(),
      muscles: () => volumeCard() + muscleCard(),
      body: () => bodyweightCard(),
    };
    const empty = ui.progSec !== 'body' && !S.exerciseNames().length;   // el peso corporal se puede cargar sin haber entrenado
    return `<h1>Progreso</h1>
      <div class="seg" style="--i:${PROG_SECS.findIndex(([k]) => k === ui.progSec)}" role="group" aria-label="Sección de Progreso">${PROG_SECS.map(([k, label]) =>
        `<button data-act="prog-sec" data-sec="${k}" aria-pressed="${k === ui.progSec}">${label}</button>`).join('')}</div>
      ${empty ? emptyState('Tu progreso empieza con una sesión', 'Cuando termines la primera vas a ver acá tus kilos, tus marcas y qué músculos trabajaste.', 'train', 'Empezar un día') : body[ui.progSec]()}`;
  }

  /* ---------- 1RM estimado, semana, músculos, estancamientos y peso corporal ---------- */

  /** 1RM estimado del ejercicio elegido: récords, fuerza relativa y su gráfico. */
  function e1rmBlock() {
    const pts = S.e1rmSeries(ui.progKey);
    const rec = S.records(ui.progKey);
    const last = pts[pts.length - 1];
    const bw = last ? S.bodyweightAt(last.date) : null;
    const rel = last && bw ? fmt(Math.round((last.e1rm / bw) * 100) / 100) + '×' : '–';
    const recLine = [
      rec.weight ? `peso ${fmt(rec.weight.weight)} ${unit()} × ${rec.weight.reps} (${fmtShort(rec.weight.date)})` : '',
      rec.e1rm ? `1RM est. ${fmt(rec.e1rm.e1rm)} ${unit()} (${fmtShort(rec.e1rm.date)})` : '',
      rec.volume ? `volumen ${fmt(rec.volume.value)} ${unit()} (${fmtShort(rec.volume.date)})` : '',
    ].filter(Boolean).join(' · ');
    return `
        <h2 style="margin-top:16px">1RM estimado · ${esc((S.exerciseNames().find((n) => n.key === ui.progKey) || {}).name || '')}${helpBtn('1rm')}</h2>
        ${helpBox('1rm', 'El peso máximo que podrías levantar una sola vez, calculado con tus series de este ejercicio.')}
        <div class="stats">
          <div class="stat"><b>${last ? fmt(last.e1rm) + ' ' + unit() : '–'}</b><span>Último</span></div>
          <div class="stat"><b>${rec.e1rm ? fmt(rec.e1rm.e1rm) + ' ' + unit() : '–'}</b><span>Récord</span></div>
          <div class="stat"><b>${rel}</b><span>Fuerza relativa (1RM ÷ tu peso)${bw ? '' : ' · cargá tu peso en Cuerpo'}</span></div>
        </div>
        ${pts.length >= 2 ? '<div class="svgchart" data-chart="e1rm"></div>'
          : `<p class="muted chart-empty">${pts.length ? 'Con 1 sesión todavía no hay evolución para mostrar.' : `Sin series de hasta ${S.E1RM_MAX_REPS} reps para estimar el 1RM.`}</p>`}
        <p class="muted">Récords: ${recLine || 'sin datos'}. Se calcula solo con series de hasta ${S.E1RM_MAX_REPS} reps.</p>`;
  }

  /** Resumen semanal: volumen y series por semana, y el detalle de la última semana. */
  function weekCard() {
    const weeks = S.weeklyStats();
    if (!weeks.length) return `<div class="card"><h2>Por semana</h2><p class="muted chart-empty">Sin datos todavía: terminá una sesión para ver tu semana.</p></div>`;
    const w = weeks[weeks.length - 1];
    return `
      <div class="card">
        <h2>Por semana</h2>
        ${weeks.length >= 2 ? '<div class="svgchart" data-chart="week"></div>' : '<p class="muted chart-empty">Con una sola semana registrada todavía no hay evolución.</p>'}
        ${S.opt('rir') && w.rirN < w.sets ? `<p class="muted">RIR cargado en ${w.rirN} de ${w.sets} series: las exigentes solo cuentan las que tienen RIR.</p>` : ''}
      </div>`;
  }

  /** Qué sumar o sacar según las series semanales por músculo: a lo sumo 3 líneas, lo más lejos del objetivo primero. */
  function volumeCard() {
    const v = S.volumeCheck();
    if (!v) return '';
    const low = v.groups.filter((g) => g.status === 'low').sort((a, b) => a.sets - b.sets);
    const high = v.groups.filter((g) => g.status === 'high' && g.stuck);   // muchas series solo molesta si no avanza
    const lines = S.deloadWeek() || S.deloadDue() ? ['Primero hacé la semana de descarga.'] : v.skipping ? [`Hacés ${v.perWeek} de ${v.days} días por semana. Completalos antes de sumar series.`]
      : [...high.map((g) => `<b>${esc(g.group)}:</b> ${g.sets} series y trabado. Sacá 2.`),
        ...low.map((g) => `<b>${esc(g.group)}:</b> ${g.sets} series. Sumá ${Math.min(2, S.SETS_MIN - g.sets)}${g.days < 2 ? ' en otro día' : ''}.`)].slice(0, 3);
    return lines.length ? `<div class="card"><h2>Para ajustar</h2>${lines.map((l) => `<div class="hist-ex">${l}</div>`).join('')}</div>` : '';
  }

  /** Series por grupo muscular en la semana elegida (principal 1, secundario 0,5). */
  function muscleCard() {
    const weeks = S.weeklyStats().map((w) => w.week).reverse();
    if (!weeks.length) return '';
    if (!weeks.includes(ui.progWeek)) ui.progWeek = weeks[0];
    const { list, unassigned } = S.muscleSets(ui.progWeek);
    const max = Math.max(1, ...list.map((x) => x.sets));
    const rows = list.map((x) => `
        <div class="mrow ${x.sets ? '' : 'zero'}"><span class="mname">${esc(x.muscle)}${S.LEGACY_MUSCLES.includes(x.muscle) ? ' (por revisar)' : ''}</span>
          <span class="mbar"><i style="width:${Math.round((x.sets / max) * 100)}%;background:${groupColor(x.muscle)}"></i></span>
          <b>${fmt(x.sets)}</b></div>`).join('');
    return `
      <div class="card">
        <h2>Series por músculo</h2>
        <label for="p-week">Semana</label>
        <select id="p-week" data-f="progweek">${weeks.map((w) =>
          `<option value="${esc(w)}" ${w === ui.progWeek ? 'selected' : ''}>Semana del ${esc(fmtShort(w))}</option>`).join('')}</select>
        ${rows ? `${bodySvg(new Map(list.filter((x) => x.sets).map((x) => [x.muscle, .3 + .7 * x.sets / max])), 'week')}<div class="mlist">${rows}</div>` : '<p class="muted chart-empty">Ningún ejercicio de esa semana tiene músculos asignados. Asignalos en Rutina (abrí cada ejercicio).</p>'}
        ${list.some((x) => !x.sets) ? '<p class="muted"><span class="warn-txt">En naranja:</span> músculos de tu rutina que esa semana no entrenaste.</p>' : ''}
        ${unassigned ? `<p class="muted">${unassigned} serie(s) de ejercicios sin músculos asignados no se cuentan.</p>` : ''}
        <p class="muted">Objetivo: ${S.SETS_MIN} a ${S.SETS_MAX} por semana en los músculos grandes. Secundario = ${fmt(S.SECONDARY_MUSCLE_FACTOR)}.</p>
      </div>`;
  }

  /** Estancamientos y próximos pasos (doble progresión): lo que pide atención primero. */
  function stallsCard() {
    const order = ['retroceso', 'estancado', 'consolidar', 'subir'];
    const list = S.exerciseNames().map(({ key, name }) => ({ name, p: S.progressionOf(key) }))
      .filter((x) => x.p && order.includes(x.p.verdict))
      .sort((a, b) => order.indexOf(a.p.verdict) - order.indexOf(b.p.verdict));
    const w = (p) => `${fmt(p.weight)} ${unit()}`;
    const line = ({ name, p }) => ({
      retroceso: `<span class="warn-txt">bajan las reps</span> con ${w(p)}.`,
      estancado: `<span class="warn-txt">estancado</span> en ${w(p)} hace ${p.sessions} sesiones.`,
      consolidar: p.plus ? `una rep más con ${w(p)} antes de subir.` : `repetí ${w(p)}.`,
      subir: `listo para subir de ${w(p)}.`,
    }[p.verdict]);
    const skips = S.skipPatterns().map((x) => `<div class="hist-ex"><b>${esc(x.name)}:</b> <span class="warn-txt">lo vas salteando</span>, ${x.count} de las últimas ${x.of} sesiones.</div>`).join('');
    const body = list.length || skips
      ? skips + list.map((x) => `<div class="hist-ex"><b>${esc(x.name)}:</b> ${line(x)}</div>`).join('')
      : '<p class="muted">Nada para revisar por ahora.</p>';
    return `<div class="card"><h2>Estancamientos y próximos pasos</h2>${body}</div>`;
  }

  const signed = (n, dec = 1) => { const v = Number(n.toFixed(dec)); return (v > 0 ? '+' : v < 0 ? '−' : '') + fmt(Math.abs(v)); };

  /** Avance del peso corporal: cuánto pesa, cuánto cambió y el gráfico. Debajo se carga una pesada nueva. */
  function bodyweightCard() {
    const t = S.bodyweightTrend();
    const recent = S.bodyweightSeries().slice(-5).reverse().map((x) => `
        <div class="bwrow"><span>${esc(fmtDateYear(x.date))}</span><b>${fmt(x.kg)} ${unit()}</b>
          <button class="x" data-act="bw-del" data-date="${esc(x.date)}" aria-label="Borrar el registro del ${esc(fmtShort(x.date))}">${ICON.close}</button></div>`).join('');
    const many = t && t.pts.length >= 2;
    const head = !t ? '' : `
      <div class="bento">
        <div class="tile wide"><b class="tile-num">${fmt(t.last.kg)} ${unit()}</b><span>Tu peso · ${esc(agoText(t.last.date))}</span></div>
        ${many ? `<div class="tile ${t.month == null ? 'wide' : ''}"><b>${signed(t.total)} ${unit()}</b><span>Desde el ${esc(fmtDateYear(t.first.date))}</span></div>
        ${t.month == null ? '' : `<div class="tile"><b>${signed(t.month)} ${unit()}</b><span>En las últimas 4 semanas</span></div>`}` : ''}
      </div>
      <div class="card"><h2>Tu avance</h2>
        ${many ? '<div class="svgchart" data-chart="bw"></div>' : '<p class="muted">Ya tenés el punto de partida. Con la próxima pesada vas a ver acá cómo venís.</p>'}
      </div>
      ${strengthCard()}`;
    return `${head}
      <div class="card">
        <h2>Anotar peso</h2>
        <p class="muted">Una vez por semana, a la mañana y en ayunas.</p>
        <div class="bwform">
          <div><label for="bw-kg">Peso (${unit()})</label><input id="bw-kg" inputmode="decimal" placeholder="ej.: 78,5"></div>
          <div><label for="bw-date">Fecha</label><input id="bw-date" type="date" value="${esc(S.todayStr())}"></div>
        </div>
        <button class="primary block" style="margin-top:10px" data-act="bw-save">Guardar peso</button>
        ${recent ? `<div class="bwlist">${recent}</div>` : ''}
      </div>`;
  }

  /** Peso y fuerza en una frase. Menos de 1% de peso o 2,5% de fuerza se toma como "igual" (variación normal). */
  function strengthCard() {
    const r = S.weightVsStrength();
    if (!r) return `<div class="card"><h2>Peso y fuerza</h2>
        <p class="muted">Faltan datos: dos pesadas con 3 semanas de diferencia y 3 ejercicios con 4 sesiones cada uno en el medio.</p></div>`;
    const kg = `${fmt(Math.abs(Number(r.kg.toFixed(1))))} ${unit()}`;
    const w = Math.abs(r.kgPct) < 1 ? 'Tu peso casi no cambió' : `${r.kg < 0 ? 'Bajaste' : 'Subiste'} ${kg}`;
    const f = Math.abs(r.strengthPct) < 2.5 ? 'tu fuerza se mantuvo' : r.strengthPct > 0 ? 'tu fuerza subió' : 'tu fuerza bajó';
    return `<div class="card"><h2>Peso y fuerza${helpBtn('bwfuerza')}</h2>
        ${helpBox('bwfuerza', 'La fuerza es el cambio típico de tu 1RM estimado: en cada ejercicio, tus dos primeras sesiones del período contra las dos últimas.')}
        <p><b>${w} y ${f}.</b></p>
        <div class="stats two">
          <div class="stat"><b>${signed(r.kgPct)}%</b><span>Peso</span></div>
          <div class="stat"><b>${signed(r.strengthPct)}%</b><span>Fuerza (${r.exercises} ejercicios)</span></div>
        </div>
        <p class="muted">Del ${esc(fmtShort(r.from))} al ${esc(fmtShort(r.to))}.</p></div>`;
  }

  const bwRow = (date) => { const b = $view.querySelector(`[data-act="bw-del"][data-date="${date}"]`); return b && b.parentElement; };

  /** Gráfico de línea en SVG propio (mismo estilo que los demás): 1RM estimado o peso corporal.
   *  Con `dates`, los puntos se separan según los días que pasaron entre uno y otro y, si abarcan
   *  más de un año, una línea punteada marca cada 1 de enero con su año. */
  function svgLine({ labels, values, name, titles, width, dates }) {
    const W = Math.max(240, Math.floor(width)), H = 210;
    const padL = 40, padR = 12, padT = 30, padB = 30;
    const iw = W - padL - padR, ih = H - padT - padB, n = values.length;
    let lo = Math.min(...values), hi = Math.max(...values);
    if (hi === lo) { hi += 1; lo = Math.max(0, lo - 1); }
    const span = hi - lo; lo = Math.max(0, lo - span * 0.15); hi += span * 0.15;
    const ts = dates && dates.map((d) => +toDate(d));
    const x = (i) => padL + (n === 1 ? iw / 2 : iw * (ts ? (ts[i] - ts[0]) / (ts[n - 1] - ts[0]) : i / (n - 1)));
    const y = (v) => padT + ih - ((v - lo) / (hi - lo)) * ih;
    const y0 = dates ? +dates[0].slice(0, 4) : 0, y1 = dates ? +dates[n - 1].slice(0, 4) : 0;
    let g = '';
    for (let yr = y0 + 1; yr <= y1; yr++) {
      const at = (d) => padL + (iw * (+toDate(d) - ts[0])) / (ts[n - 1] - ts[0]);
      const x0 = at(yr + '-01-01'), x1 = yr === y1 ? W - padR : at(yr + 1 + '-01-01');
      g += `<line x1="${x0.toFixed(1)}" x2="${x0.toFixed(1)}" y1="${padT}" y2="${padT + ih}" class="yr"/>`;
      if (x1 - x0 >= 32) g += `<text x="${(x0 + 4).toFixed(1)}" y="${padT + ih - 5}" class="ax">${yr}</text>`;
    }
    for (let k = 0; k <= 4; k += 2) {
      const yy = padT + (ih * k) / 4;
      g += `<line x1="${padL}" x2="${W - padR}" y1="${yy}" y2="${yy}" style="stroke:var(--sep)" stroke-width="1"/>`;
      g += `<text x="${padL - 6}" y="${yy + 3.5}" text-anchor="end" class="ax">${hi - lo < 10 ? fmt(Number((hi - ((hi - lo) * k) / 4).toFixed(1))) : shortNum(hi - ((hi - lo) * k) / 4)}</text>`;
    }
    g += `<path d="${values.map((v, i) => (i ? 'L' : 'M') + x(i).toFixed(1) + ' ' + y(v).toFixed(1)).join(' ')}" class="ln"/>`;
    values.forEach((v, i) => { g += `<circle cx="${x(i).toFixed(1)}" cy="${y(v).toFixed(1)}" r="3" class="pt"><title>${esc(titles[i])}</title></circle>`; });
    const every = Math.max(1, Math.ceil(n / Math.max(1, Math.floor(iw / 48))));
    let lastX = 0;
    labels.forEach((l, i) => {
      const anchor = n > 1 && i === 0 ? 'start' : n > 1 && i === n - 1 ? 'end' : 'middle';
      const show = ts ? i === 0 || i === n - 1 || (x(i) - lastX >= 60 && x(n - 1) - x(i) >= 60) : i % every === 0 || i === n - 1;
      if (show) lastX = x(i) + (i === 0 && y1 > y0 ? 25 : 0);   // la primera lleva el año: ocupa más
      if (show) g += `<text x="${x(i).toFixed(1)}" y="${H - 10}" text-anchor="${anchor}" class="ax">${esc(i === 0 && y1 > y0 ? `${l} ${y0}` : l)}</text>`;
    });
    const lg = `<circle cx="${padL + 4}" cy="12" r="4" class="pt"/><text x="${padL + 12}" y="16" class="lg">${esc(name)}</text>`;
    return `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(name + ': ' + titles.join('. '))}">${lg}${g}</svg>`;
  }

  /* ---------- ciclos y gráficos generales ---------- */

  /** Tablero del Resumen: las cifras del ciclo y de la última semana, en tarjetas de distinto tamaño. */
  function bentoCard() {
    const c = S.cycles();
    const weeks = S.weeklyStats();
    const w = weeks[weeks.length - 1];
    const tile = (value, label, cls = '') => `<div class="tile ${cls}"><b>${value}</b><span>${label}</span></div>`;
    const pct = c.total ? Math.round((c.current / c.total) * 100) : 0;
    return `
      <div class="bento">
        <div class="tile wide">
          <b class="tile-num">${c.current}/${c.total}</b><span>Ciclo en curso</span>
          <div class="tile-bar"><i style="width:${pct}%"></i></div>
        </div>
        ${tile(c.complete, 'Ciclos completos', c.incomplete ? '' : 'wide')}
        ${c.incomplete ? tile(c.incomplete, 'Ciclos incompletos', 'warn') : ''}
        ${w ? `
        <h2 class="bento-sub">Semana del ${esc(fmtShort(w.week))}</h2>
        ${tile(shortNum(w.volume), `Volumen: peso × reps (${unit()})`, 'wide')}
        ${tile(w.sessions, 'Sesiones')}
        ${tile(w.sets, 'Series hechas')}
        ${S.opt('rir') ? tile(w.rirN ? w.effective : '–', `Exigentes (te quedaban ${S.EFFECTIVE_RIR_MAX} o menos)`)
          + tile(w.rirAvg != null ? fmt(w.rirAvg) : '–', 'RIR promedio') : ''}
        ${w.minutesAvg != null ? tile(w.minutesAvg + ' min', 'Duración promedio', 'wide') : ''}` : ''}
      </div>`;
  }

  /** Resumen de ciclos: un ciclo = hiciste todos los días de la rutina actual. */
  function cyclesCard() {
    const c = S.cycles();
    const stats = S.dayStats(28);
    const days = S.state.routine.days.filter((d) => d.exercises.length);
    const trained = S.state.sessions.some((s) => s.finished);
    // Lo que falta del ciclo en curso y desde cuándo está abierto.
    const open = c.since ? daysAgo(c.since) : 0;
    const lastTxt = (d) => (stats[d.id].last ? agoText(stats[d.id].last.date) : 'nunca');
    const missDays = c.current ? days.filter((d) => c.missing.includes(d.name)) : [];
    const missing = missDays.length ? `
        <div class="note revisar">Falta en este ciclo: ${missDays.map((d) => `<b>${esc(d.name)}</b> (última vez: ${esc(lastTxt(d))})`).join(', ')}${open > 14 ? ` · el ciclo empezó ${esc(agoText(c.since))}` : ''}.</div>` : '';
    // Otros días que quedaron atrás: hace más de 14 días que no se hacen (o nunca).
    const behind = trained ? days.filter((d) => !missDays.includes(d) && (!stats[d.id].last || daysAgo(stats[d.id].last.date) > 14)) : [];
    const behindTxt = behind.length ? `<p class="muted"><span class="warn-txt">Sin hacer hace más de 2 semanas:</span> ${behind.map((d) =>
      `${esc(d.name)} (${esc(lastTxt(d))})`).join(' · ')}</p>` : '';
    const perDay = trained ? `<p class="muted">Últimas 4 semanas: ${days.map((d) => {
      const n = stats[d.id].recent;
      return `${esc(d.name)} <b class="${n ? '' : 'warn-txt'}">×${n}</b>`;
    }).join(' · ')}</p>` : '';
    // Complementos que perdieron la marca (subida de una versión vieja): se pueden recuperar de una copia.
    const lost = S.lostExtras();
    // Rutina anterior y "con qué rutina se hizo cada sesión" borrados por la misma subida: también desde una copia.
    const ri = S.lostRoutineInfo();
    const riTxt = ri ? `
        <div class="note revisar"><b>Se perdió de qué rutina es cada sesión</b>${ri.saved ? ` (y ${ri.saved} rutina(s) de «Mis rutinas»)` : ''}: las sesiones de tu rutina anterior se miden con la actual y esos ciclos figuran incompletos. Se puede recuperar de una copia de este teléfono.
          <button class="block" style="margin-top:8px" data-act="recover-routine-info">Recuperar de la copia</button></div>` : '';
    // Sin copia para recuperarlo: se pregunta desde cuándo se usa la rutina actual y se separan las de antes.
    const split = !ri && c.incomplete ? S.routineSplitSuggestion() : null;
    const splitTxt = split ? `
        <div class="note revisar"><b>¿Antes usabas otra rutina?</b> Las sesiones no tienen anotado con qué rutina se hicieron, así que todas se miden con la actual y los ciclos viejos figuran incompletos. Indicá desde qué fecha usás esta rutina: lo de antes queda como tu rutina anterior en «Mis rutinas».
          <div class="date-row" style="margin-top:8px"><label for="split-date">Uso esta rutina desde</label><input type="date" id="split-date" value="${esc(split)}"></div>
          <button class="block" style="margin-top:8px" data-act="split-routine">Separar la rutina anterior</button></div>` : '';
    const lostTxt = lost.length ? `
        <div class="note revisar"><b>${lost.length} complemento(s) perdieron la marca</b> y cuentan como días repetidos, por eso hay ciclos incompletos: ${lost.map((x) => `${esc(x.dayName || 'Sesión')} del ${esc(fmtShort(x.date))}`).join(', ')}.
          <button class="block" style="margin-top:8px" data-act="recover-extras">Volver a marcarlos como complemento</button></div>` : '';
    return `
      <div class="card">
        <h2>Ciclos</h2>
        ${riTxt}${splitTxt}${lostTxt}${missing}${behindTxt}${perDay}
        <p class="muted">Un ciclo es una vuelta por todos los días de tu rutina${c.total ? ` (${c.total})` : ''}. Si repetís uno antes de terminarla, queda incompleto.</p>
      </div>`;
  }

  /** Gráfico de volumen por sesión de un día de la rutina. */
  function dayChartCard() {
    const days = S.state.routine.days;
    if (!days.length) return '';
    if (!days.some((d) => d.id === ui.progDay)) ui.progDay = days[0].id;
    const pts = S.dayVolumes(ui.progDay);
    const msg = pts.length === 0 ? 'Todavía no terminaste ninguna sesión de este día.'
      : pts.length === 1 ? 'Hay 1 sesión de este día: con la próxima vas a ver cómo evoluciona.' : '';
    return `
      <div class="card">
        <h2>Volumen por día de rutina</h2>
        <label for="p-day">Día</label>
        <select id="p-day" data-f="progday">${days.map((d) =>
          `<option value="${esc(d.id)}" ${d.id === ui.progDay ? 'selected' : ''}>${esc(d.name)}</option>`).join('')}</select>
        ${msg ? `<p class="muted chart-empty">${msg}</p>` : '<div class="svgchart" data-chart="day"></div>'}
        <p class="muted">Volumen = peso × reps.${pts.some((p) => p.skipped.length) ? ' <span class="warn-txt">■</span> Naranja = quedaron ejercicios sin hacer.' : ''}</p>
      </div>`;
  }

  /** Gráfico por ciclo completo: volumen total (barras) y promedio por sesión (línea). */
  function cycleChartCard() {
    const list = S.cycles().list;
    return `
      <div class="card">
        <h2>Volumen por ciclo</h2>
        ${list.length ? '<div class="svgchart" data-chart="cycle"></div>'
          : '<p class="muted chart-empty">Todavía no cerraste ningún ciclo.</p>'}
        ${list.some((c) => !c.complete && !c.changed) ? '<p class="muted"><span class="warn-txt">■</span> Naranja = ciclo incompleto. Abajo, cuántas sesiones tuvo.</p>' : ''}
      </div>`;
  }

  /** Número corto para ejes: 950 · 4,3k · 12k. */
  const shortNum = (v) => (v >= 10000 ? Math.round(v / 1000) + 'k'
    : v >= 1000 ? fmt(Math.round(v / 100) / 10) + 'k' : v < 10 ? fmt(Math.round(v * 10) / 10) : fmt(Math.round(v)));

  /** Gráfico de barras (+ línea opcional en eje derecho) en SVG propio, al ancho exacto del contenedor.
   *  Usa los mismos colores del gráfico por ejercicio: barras grises, línea del acento. */
  function svgChart({ labels, bars, line, barName, lineName, titles, width, barCls, sub }) {
    const W = Math.max(240, Math.floor(width)), H = sub ? 242 : 230;
    const padL = 40, padR = line ? 40 : 10, padT = 30, padB = sub ? 42 : 30;
    const iw = W - padL - padR, ih = H - padT - padB, n = labels.length;
    const nice = (v) => {
      if (!(v > 0)) return 1;
      const p = Math.pow(10, Math.floor(Math.log10(v))), m = v / p;
      return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 2.5 ? 2.5 : m <= 5 ? 5 : 10) * p;
    };
    const maxB = nice(Math.max(0, ...bars)), maxL = line ? nice(Math.max(0, ...line)) : 1;
    const x = (i) => padL + (iw * (i + 0.5)) / n;
    const bw = Math.max(3, Math.min(34, (iw / n) * 0.62));
    const yB = (v) => padT + ih - (v / maxB) * ih, yL = (v) => padT + ih - (v / maxL) * ih;
    let g = '';
    for (let k = 0; k <= 4; k += 2) {                    // líneas guía y escalas
      const y = padT + (ih * k) / 4;
      g += `<line x1="${padL}" x2="${W - padR}" y1="${y}" y2="${y}" style="stroke:var(--sep)" stroke-width="1"/>`;
      g += `<text x="${padL - 6}" y="${y + 3.5}" text-anchor="end" class="ax">${shortNum(maxB * (1 - k / 4))}</text>`;
      if (line) g += `<text x="${W - padR + 6}" y="${y + 3.5}" class="ax acc">${shortNum(maxL * (1 - k / 4))}</text>`;
    }
    bars.forEach((v, i) => {
      g += `<rect x="${(x(i) - bw / 2).toFixed(1)}" y="${yB(v).toFixed(1)}" width="${bw.toFixed(1)}" height="${(padT + ih - yB(v)).toFixed(1)}" rx="3" class="bar ${barCls ? barCls[i] : ''}"><title>${esc(titles[i])}</title></rect>`;
    });
    if (line) {
      g += `<path d="${line.map((v, i) => (i ? 'L' : 'M') + x(i).toFixed(1) + ' ' + yL(v).toFixed(1)).join(' ')}" class="ln"/>`;
      line.forEach((v, i) => { g += `<circle cx="${x(i).toFixed(1)}" cy="${yL(v).toFixed(1)}" r="3" class="pt"><title>${esc(titles[i])}</title></circle>`; });
    }
    const every = Math.max(1, Math.ceil(n / Math.max(1, Math.floor(iw / 48))));   // etiquetas sin pisarse
    labels.forEach((l, i) => {
      if (i % every === 0 || i === n - 1) {
        g += `<text x="${x(i).toFixed(1)}" y="${H - (sub ? 22 : 10)}" text-anchor="middle" class="ax">${esc(l)}</text>`;
        if (sub) g += `<text x="${x(i).toFixed(1)}" y="${H - 8}" text-anchor="middle" class="ax">${esc(sub[i])}</text>`;
      }
    });
    let lg = `<circle cx="${padL + 4}" cy="12" r="4" class="bar"/><text x="${padL + 12}" y="16" class="lg">${esc(barName)}</text>`;
    if (line) lg += `<circle cx="${padL + 22 + barName.length * 6.2}" cy="12" r="4" class="pt"/><text x="${padL + 30 + barName.length * 6.2}" y="16" class="lg">${esc(lineName)}</text>`;
    return `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(barName + (line ? ' y ' + lineName : '') + ': ' + titles.join('. '))}">${lg}${g}</svg>`;
  }

  /** Dibuja los gráficos SVG de Progreso al ancho real disponible. */
  function drawSvgCharts() {
    document.querySelectorAll('.svgchart[data-chart]').forEach((el) => {
      const width = el.clientWidth;
      if (el.dataset.chart === 'e1rm') {
        const pts = S.e1rmSeries(ui.progKey);
        el.innerHTML = svgLine({ width, labels: pts.map((p) => fmtShort(p.date)), values: pts.map((p) => p.e1rm),
          name: `1RM estimado (${unit()})`,
          titles: pts.map((p) => `${fmtShort(p.date)}: ${fmt(p.e1rm)} ${unit()} (de ${fmt(p.weight)} × ${p.reps})`) });
        return;
      }
      if (el.dataset.chart === 'bw') {
        const { pts } = S.bodyweightTrend();
        el.innerHTML = svgLine({ width, dates: pts.map((p) => p.date), labels: pts.map((p) => fmtShort(p.date)), values: pts.map((p) => p.kg),
          name: `Peso corporal (${unit()})`, titles: pts.map((p) => `${fmtDateYear(p.date)}: ${fmt(p.kg)} ${unit()}`) });
        return;
      }
      if (el.dataset.chart === 'week') {
        const ws = S.weeklyStats();
        el.innerHTML = svgChart({ width, labels: ws.map((w) => fmtShort(w.week)), bars: ws.map((w) => w.volume),
          line: ws.map((w) => w.sets), barName: `Volumen (${unit()})`, lineName: 'Series',
          titles: ws.map((w) => `Semana del ${fmtShort(w.week)}: ${fmt(w.volume)} ${unit()} · ${w.sets} series · ${w.sessions} sesión/es`) });
        return;
      }
      if (el.dataset.chart === 'day') {
        const pts = S.dayVolumes(ui.progDay);
        el.innerHTML = svgChart({
          width, labels: pts.map((p) => fmtShort(p.date)), bars: pts.map((p) => p.volume),
          barName: `Volumen de la sesión (${unit()})`, barCls: pts.map((p) => (p.skipped.length ? 'inc' : '')),
          titles: pts.map((p) => `${fmtShort(p.date)}: ${fmt(p.volume)} ${unit()}` + (p.skipped.length ? ` · sin hacer: ${p.skipped.join(', ')}` : '')),
        });
      } else {
        const list = S.cycles().list;
        el.innerHTML = svgChart({
          width, labels: list.map((c) => 'C' + c.n), bars: list.map((c) => c.volume), line: list.map((c) => c.avg),
          sub: list.map((c) => c.sessions + ' ses.'), barCls: list.map((c) => (c.complete || c.changed ? '' : 'inc')),
          barName: 'Volumen del ciclo', lineName: 'Promedio por sesión',
          titles: list.map((c) => `Ciclo ${c.n} (${fmtShort(c.start)}–${fmtShort(c.end)}): ${fmt(c.volume)} ${unit()} en ${c.sessions} sesiones · promedio ${fmt(c.avg)} ${unit()}`
            + (c.changed ? ' · cortado por cambio de rutina' : c.complete ? (c.old ? ' · de una rutina anterior' : '') : ` · incompleto, faltó: ${c.missing.join(', ')}`)),
        });
      }
    });
    document.querySelectorAll('.svgchart svg').forEach((svg) => {
      svg.insertAdjacentHTML('beforeend', '<line class="scrub-ln" y1="26" y2="180" visibility="hidden"/>');
      svg.insertAdjacentHTML('afterend', '<p class="scrub">Deslizá el dedo por el gráfico para ver cada valor.</p>');
    });
  }
  /** Valor de cada punto al pasar el dedo (o el mouse): los <title> del SVG no se ven en el celular. */
  function scrub(e) {
    const svg = e.target.closest && e.target.closest('.svgchart svg');
    if (!svg) return;
    const box = svg.getBoundingClientRect(), px = (e.clientX - box.left) * svg.viewBox.baseVal.width / box.width;
    const bars = svg.querySelectorAll('rect.bar'), marks = bars.length ? bars : svg.querySelectorAll('circle.pt:has(title)');
    let best = null, at = 0;
    marks.forEach((m) => {
      const x = m.tagName === 'rect' ? +m.getAttribute('x') + m.getAttribute('width') / 2 : +m.getAttribute('cx');
      if (!best || Math.abs(x - px) < Math.abs(at - px)) { best = m; at = x; }
    });
    if (!best) return;
    const ln = svg.querySelector('.scrub-ln');
    ln.setAttribute('x1', at); ln.setAttribute('x2', at);
    ln.setAttribute('y2', Math.max(...[...svg.querySelectorAll('line:not(.scrub-ln)')].map((l) => +l.getAttribute('y2')))); ln.setAttribute('visibility', 'visible');
    svg.nextElementSibling.textContent = best.querySelector('title').textContent;
  }
  $view.addEventListener('pointerdown', scrub);
  $view.addEventListener('pointermove', scrub);

  /** Dibuja el gráfico: peso máximo (línea) y volumen (barras). */
  function drawChart() {
    const canvas = document.getElementById('chart');
    if (ui.chart) { ui.chart.destroy(); ui.chart = null; }
    if (!canvas) return;
    if (typeof Chart === 'undefined') {
      document.getElementById('chart-msg').textContent = 'No se pudo cargar Chart.js (¿sin conexión?). Las estadísticas de abajo funcionan igual.';
      return;
    }
    const { points } = S.progress(ui.progKey);
    const css = getComputedStyle(document.documentElement);
    const c = (v) => css.getPropertyValue(v).trim();
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', 'Peso máximo y volumen por sesión: '
      + points.map((x) => `${fmtShort(x.date)}: ${fmt(x.maxWeight)} ${unit()}, volumen ${fmt(x.volume)}`).join('. '));
    ui.chart = new Chart(canvas, {
      data: {
        labels: points.map((x) => fmtShort(x.date)),
        datasets: [
          { type: 'line', label: `Peso máx (${unit()})`, data: points.map((x) => x.maxWeight), yAxisID: 'y',
            borderColor: c('--accent'), backgroundColor: c('--accent'), borderWidth: 2.25, tension: .3, pointRadius: 3, order: 0 },
          { type: 'bar', label: 'Volumen', data: points.map((x) => x.volume), yAxisID: 'y1',
            backgroundColor: c('--muted') + '44', borderRadius: 3, order: 1 },
        ],
      },
      options: {
        responsive: true, maintainAspectRatio: false,
        interaction: { mode: 'index', intersect: false },
        plugins: { legend: { align: 'start', labels: { color: c('--muted'), usePointStyle: true, boxWidth: 7, boxHeight: 7, font: { size: 11 } } } },
        scales: {
          x: { ticks: { color: c('--muted'), font: { size: 10 } }, grid: { display: false }, border: { display: false } },
          y: { position: 'left', beginAtZero: true, ticks: { color: c('--accent'), font: { size: 10 }, maxTicksLimit: 4 }, grid: { color: c('--sep') }, border: { display: false } },
          y1: { position: 'right', beginAtZero: true, ticks: { color: c('--muted'), font: { size: 10 }, maxTicksLimit: 4 }, grid: { drawOnChartArea: false }, border: { display: false } },
        },
      },
    });
  }

  /* ======================================================================
     RUTINA (editor)
     ====================================================================== */

  function viewRoutine() {
    const days = S.state.routine.days;
    const pending = days.reduce((n, d) => n + d.exercises.filter((e) => isRevisar(e.notes)).length, 0);
    return `
      <h1>Rutina</h1>
      <p class="muted">Cambiar la rutina no modifica tu historial. El historial se une por nombre de ejercicio: si renombrás uno, el historial viejo queda con el nombre anterior (si te pasa, unilos en Progreso con "Unir…").</p>
      ${nameList()}
      ${pending ? `<div class="note revisar"><b>${pending} nota(s) para revisar.</b> Buscá las marcadas en amarillo.</div>` : ''}
      ${backBanner()}
      ${equipmentBanner()}${missingBanner()}
      ${days.map((d, di) => dayCard(d, di, days.length)).join('')}
      <button class="block primary" data-act="add-day">+ Agregar día</button>`;
  }

  /** Aviso de arriba: ejercicios que todavía dicen "Espalda" (lista vieja de músculos). */
  function backBanner() {
    const found = S.state.routine.days.flatMap((d) => d.exercises.filter((x) => S.hasLegacyMuscle(x)).map((x) => ({ d, x })));
    if (!found.length) return '';
    const fix = found.filter((f) => S.backReplacement(f.x)).length;
    return `<div class="note revisar"><b>${found.length} ejercicio(s) con "Espalda" por revisar.</b> Ahora se separa en Dorsales, Espalda media, Trapecios y Lumbar. Tocá uno para ir a él:
      <div class="chips" style="margin-top:8px">${found.map((f) =>
        `<button class="chip" data-act="go-ex" data-day="${esc(f.d.id)}" data-id="${esc(f.x.id)}">${esc(f.d.name)} · ${esc(f.x.name)}</button>`).join('')}</div>
      ${fix ? `<button class="block" style="margin-top:8px" data-act="muscle-back-all">Usar la sugerencia en ${fix}</button>` : ''}</div>`;
  }

  /** Aviso: ejercicios que perdieron la barra o los bloques (por ejemplo al cargar la rutina con una IA). */
  function equipmentBanner() {
    const ok = S.getPref('equipOk') || [];
    const gaps = S.equipmentGaps().filter((g) => !ok.includes(S.exKey(g.ex.name)));
    if (!gaps.length) return '';
    const what = (g) => (g.eq.usesBar ? 'barra' : 'bloques');
    return `<div class="note revisar"><b>${gaps.length} ejercicio(s) perdieron su barra o bloques:</b>
      ${gaps.map((g) => `${esc(g.ex.name)} (${what(g)})`).join(', ')}. Los que ya corregiste a mano no aparecen.
      <button class="block" style="margin-top:8px" data-act="equip-fill-all">Recuperar barra y bloques</button>
      <button class="block quiet" data-act="equip-ok">Están bien así, no avisar más</button></div>`;
  }

  /** Aviso de arriba: ejercicios sin músculos. Los que el nombre reconoce se completan con un toque; el resto, a mano. */
  function missingBanner() {
    const found = S.missingMuscles();
    if (!found.length) return '';
    const fix = found.filter((f) => f.sug).length, rest = found.filter((f) => !f.sug);
    return `<div class="note revisar"><b>${found.length} ejercicio(s) sin músculos.</b> Sin músculos no cuentan en Progreso → Músculos.
      ${fix ? `<button class="block" style="margin-top:8px" data-act="muscle-fill-all">Completar ${fix} automáticamente</button>` : ''}
      ${rest.length ? `<p class="muted" style="margin-top:8px">${fix ? 'Estos no los reconozco por el nombre' : 'No los reconozco por el nombre'}: elegilos a mano.</p>
      <div class="chips">${rest.map((f) =>
        `<button class="chip" data-act="go-ex" data-day="${esc(f.day.id)}" data-id="${esc(f.ex.id)}">${esc(f.day.name)} · ${esc(f.ex.name)}</button>`).join('')}</div>` : ''}</div>`;
  }

  /** Nombres que ya existen (historial y rutina), para que al escribir un ejercicio se sugiera el mismo nombre. */
  function nameList() {
    const seen = new Map();
    S.exerciseNames().forEach((n) => seen.set(S.exKey(n.name), n.name));
    S.state.routine.days.forEach((d) => d.exercises.forEach((e) => { if (!seen.has(S.exKey(e.name))) seen.set(S.exKey(e.name), e.name); }));
    return `<datalist id="ex-names">${[...seen.values()].map((n) => `<option value="${esc(n)}"></option>`).join('')}</datalist>`;
  }

  function dayCard(d, di, n) {
    return `
    <section class="card" data-day="${esc(d.id)}">
      <div class="row">
        <input class="day-name" data-df="name" value="${esc(d.name)}" aria-label="Nombre del día">
        <button class="fixed icon" data-act="day-up" ${di === 0 ? 'disabled' : ''} aria-label="Subir día">↑</button>
        <button class="fixed icon" data-act="day-down" ${di === n - 1 ? 'disabled' : ''} aria-label="Bajar día">↓</button>
        <button class="fixed icon danger" data-act="del-day" aria-label="Borrar día">${ICON.trash}</button>
      </div>
      ${dayMusclesText(d) ? `<p class="day-muscles">${esc(dayMusclesText(d))}</p>` : ''}
      ${(() => {
        const inSS = new Set(S.groupRuns(d.exercises).filter((r) => r.length > 1).flat());
        return d.exercises.map((e, ei) => exerciseEditor(e, ei, d.exercises.length, inSS.has(ei),
          ei < d.exercises.length - 1 && !!e.group && d.exercises[ei + 1].group === e.group)).join('');
      })()}
      <div class="row" style="margin-top:8px">
        <button data-act="open-all">Desplegar todos</button>
        <button data-act="close-all">Plegar todos</button>
      </div>
      <button class="block" style="margin-top:8px" data-act="add-ex">+ Agregar ejercicio</button>
    </section>`;
  }

  /** Resumen de un ejercicio en el editor: "4×5 · 60 kg · barra 20". */
  const exInfo = (e) => `${e.sets}×${e.reps}${e.targetWeight != null ? ' · ' + fmt(e.targetWeight) + ' ' + unit() : ''}${e.usesBar ? ' · con barra' : e.usesBricks ? ' · con bloques' : ''}`;

  /** "Pecho · Hombros, Tríceps": principales, un punto, secundarios. */
  const muscleText = (e) => {
    const m = e.muscles;
    if (!m) return 'Sin músculos · tocá para elegir';
    return [m.primary.join(', '), m.secondary.join(', ')].filter(Boolean).join(' · ');
  };

  /** Línea de músculos de un ejercicio (se toca para abrir los botones) y, si hace falta, el aviso de "Espalda". */
  function muscleBox(e) {
    const open = ui.mopen.has(e.id);
    let rev = '';
    if (S.hasLegacyMuscle(e)) {
      const rep = S.backReplacement(e);
      rev = `<div class="note revisar"><b>"Espalda" se separó en Dorsales, Espalda media, Trapecios y Lumbar.</b>
        ${rep ? `Sugerencia: ${esc([rep.primary.join(', '), rep.secondary.join(', ')].filter(Boolean).join(' · '))}
        <button class="block" style="margin-top:8px" data-act="muscle-back">Usar la sugerencia</button>` : 'Elegí cuáles corresponden.'}</div>`;
    }
    return `
        <label>Músculos</label>
        <button class="mline ${e.muscles ? '' : 'empty'}" data-act="muscle-toggle" aria-expanded="${open}">
          <span class="mtxt">${esc(muscleText(e))}</span><span class="mchg">${open ? 'Cerrar' : 'Cambiar'}</span></button>
        ${rev}
        ${open ? `<p class="muted">1 toque = principal · 2 = secundario (cuenta ${fmt(S.SECONDARY_MUSCLE_FACTOR)}) · 3 = quitar</p>
        <div class="chips">
          ${[...S.MUSCLES, ...S.LEGACY_MUSCLES.filter((m) => e.muscles && (e.muscles.primary.includes(m) || e.muscles.secondary.includes(m)))].map((m) => {
            const k = e.muscles && e.muscles.primary.includes(m) ? 'p' : e.muscles && e.muscles.secondary.includes(m) ? 's' : '';
            return `<button class="chip ${k === 'p' ? 'on' : k === 's' ? 'sec' : ''}" data-act="muscle" data-m="${esc(m)}">${esc(m)}${k === 's' ? ' · ½' : ''}</button>`;
          }).join('')}
        </div>` : ''}`;
  }

  function exerciseEditor(e, ei, n, inSuperset, linkedNext) {
    const rev = isRevisar(e.notes);
    return `
    <details class="exe ${rev ? 'revisar-box' : ''}" data-id="${esc(e.id)}" ${ui.open.has(e.id) ? 'open' : ''}>
      <summary>
        <button class="drag-handle" tabindex="-1" aria-label="Arrastrar para reordenar">⋮⋮</button>
        <span><b data-sum="name">${esc(e.name)}</b>
          <span class="muted" data-sum="info">${esc(exInfo(e))}</span>
          ${inSuperset ? '<span class="badge">Superserie</span>' : ''}
          ${rev ? '<span class="badge warn">REVISAR</span>' : ''}
          ${S.hasLegacyMuscle(e) ? '<span class="badge warn">ESPALDA</span>' : ''}</span>
      </summary>
      <div class="body">
        <label>Nombre</label>
        <input data-rf="name" aria-label="Nombre" enterkeyhint="next" list="ex-names" autocomplete="off" value="${esc(e.name)}">
        <div class="grid3">
          <div><label>Series</label><input data-rf="sets" aria-label="Series" enterkeyhint="next" inputmode="numeric" value="${e.sets}"></div>
          <div><label>Reps (texto)</label><input data-rf="reps" aria-label="Repeticiones" enterkeyhint="next" value="${esc(e.reps)}" placeholder="10-10"></div>
          <div><label>Peso obj. (${unit()})</label><input data-rf="targetWeight" aria-label="Peso objetivo" enterkeyhint="next" inputmode="decimal" value="${fmt(e.targetWeight)}" placeholder="–"></div>
        </div>
        <label>¿Cómo se carga el peso? (con barra: discos por lado · con bloques: cantidad × ${fmt(S.BRICK_KG)} kg)</label>
        <div class="chips">
          <button class="chip ${!e.usesBar && !e.usesBricks ? 'on' : ''}" data-act="set-load" data-v="plain">Sin barra</button>
          <button class="chip ${e.usesBar ? 'on' : ''}" data-act="set-load" data-v="bar">Con barra</button>
          <button class="chip ${e.usesBricks ? 'on' : ''}" data-act="set-load" data-v="bricks">Máquina con bloques</button>
        </div>
        <div data-mbox>${muscleBox(e)}</div>
        <label>Notas</label>
        <textarea data-rf="notes" aria-label="Notas" class="${rev ? 'revisar-box' : ''}">${esc(e.notes)}</textarea>
        ${e.original ? `<div class="original">Original del PDF: ${esc(e.original)}</div>` : ''}
        ${ei < n - 1 ? `<button class="block" style="margin-top:10px" data-act="toggle-ss">${linkedNext ? 'Quitar superserie con el siguiente' : 'Hacer superserie con el siguiente'}</button>` : ''}
        <div class="row" style="margin-top:10px">
          <button data-act="ex-up" ${ei === 0 ? 'disabled' : ''}>↑ Subir</button>
          <button data-act="ex-down" ${ei === n - 1 ? 'disabled' : ''}>↓ Bajar</button>
          <button data-act="del-ex" class="danger">Borrar</button>
        </div>
        ${S.state.routine.days.length > 1 ? '<button class="block" style="margin-top:8px" data-act="move-day">Mover a otro día</button>' : ''}
      </div>
    </details>`;
  }

  /* ======================================================================
     DATOS (exportar / importar)
     ====================================================================== */

  const STATUS_TXT = {
    synced: '☁ Sincronizado', syncing: '☁ Sincronizando…',
    offline: '☁ Sin conexión (se sube al volver)', error: '☁ Error de sincronización',
  };

  /** Tarjeta de cuenta: estado del login y de la sincronización. */
  function accountCard() {
    if (!window.Cloud || !Cloud.available) {
      return `<div class="card stack"><h2>Cuenta</h2>
        <p class="muted">La sincronización en la nube no está disponible (sin conexión al cargar la app o abierta como archivo). Los datos se guardan solo en este dispositivo.</p></div>`;
    }
    if (Cloud.checking) return '<div class="card stack"><h2>Cuenta</h2><p class="muted">Conectando con tu cuenta… Podés usar la app igual: lo que cargues se guarda en este teléfono y después se sube.</p></div>';
    if (!Cloud.user) {
      return `<div class="card stack"><h2>Cuenta</h2>
        <p class="muted">Sin sesión: los datos se guardan solo en este dispositivo.</p>
        ${deniedText() ? `<p class="err">${esc(deniedText())}</p>` : ''}
        <button class="block" data-act="login">Iniciar sesión con Google</button>
        <p class="muted">Solo para cuentas habilitadas.</p></div>`;
    }
    return `<div class="card stack"><h2>Cuenta</h2>
      <p>${esc(Cloud.user.email)}</p>
      <p class="muted">${STATUS_TXT[Cloud.status] || ''}</p>
      ${Cloud.lastError ? `<p class="err">${esc(Cloud.lastError)}</p>` : ''}
      ${Cloud.backupError ? '<p class="err">La copia semanal en la nube no se pudo guardar. Exportá una copia desde acá, en Opciones.</p>' : ''}
      <button class="block" data-act="logout">Cerrar sesión</button></div>`;
  }

  function viewLogin() {
    const own = Cloud.hasOwner();   // hay datos de una cuenta: seguir sin ella los esconde, así que queda aparte y pregunta
    return `
      <div class="login">
        <div class="logo">${ICON.barbell}</div>
        <h1>Mi Rutina</h1>
        <p class="muted">${own ? 'Tus entrenamientos siguen guardados. Entrá con tu cuenta para verlos.' : 'Anotá tus entrenamientos: series, pesos y repeticiones. Tus datos se guardan en este teléfono.'}</p>
        ${deniedText() ? `<p class="err">${esc(deniedText())}</p>` : ''}
        ${own ? '' : '<button class="primary block" data-act="skip-login">Empezar</button>'}
        <button class="block ${own ? 'primary' : ''}" style="margin-top:10px" data-act="login">Entrar con Google</button>
        ${own ? '<button class="link-btn" data-act="skip-login">Usar sin cuenta</button>' : ''}
        <p class="muted login-sub">Solo para cuentas habilitadas: guarda también en la nube y sincroniza tus dispositivos.</p>
        <p class="err" id="login-err"></p>
      </div>`;
  }

  /** Aviso si se entró con una cuenta de Google que no está habilitada (cloud.js cerró su sesión). */
  const deniedText = () => (window.Cloud && Cloud.deniedEmail
    ? Cloud.deniedReason === 'network'
      ? 'No se pudo verificar tu cuenta. Revisá la conexión y probá de nuevo: tus datos siguen en este teléfono.'
      : Cloud.hasOwner() ? `${Cloud.deniedEmail} no está habilitada para guardar en la nube. Entrá con la cuenta que usás siempre: tus datos siguen en este teléfono.`
      : `${Cloud.deniedEmail} no está habilitada para guardar en la nube. Podés usar la app sin cuenta: tus datos quedan en este teléfono.`
    : '');

  /** Traduce errores de login a mensajes comprensibles. */
  function loginErrorText(e) {
    const m = {
      'auth/unauthorized-domain': 'Esta dirección web no está autorizada en Firebase (Authentication → Configuración → Dominios autorizados).',
      'auth/network-request-failed': 'No hay conexión a internet.',
      'auth/operation-not-allowed': 'El login con Google no está activado en Firebase.',
    };
    return m[e.code] || ('No se pudo iniciar sesión: ' + (e.message || e.code || e));
  }

  /** Paletas probadas (colores en styles.css). `fill` y `text` son para dibujar la muestra. */
  const PALETTES = [
    { id: 'lima', name: 'Lima', fill: '#c6f432', text: '#0b0d02' },
    { id: 'menta', name: 'Menta', fill: '#3ee6b0', text: '#02100c' },
    { id: 'celeste', name: 'Celeste', fill: '#5cc8ff', text: '#020d14' },
    { id: 'violeta', name: 'Violeta', fill: '#b69cff', text: '#0c0816' },
    { id: 'rosa', name: 'Rosa', fill: '#ff7ab8', text: '#16040d' },
  ];
  const currentPalette = () => {
    const id = S.getPref('palette');
    return PALETTES.some((p) => p.id === id) ? id : 'lima';
  };
  const applyPalette = () => {
    const root = document.documentElement;
    root.dataset.palette = currentPalette();
    const bg = getComputedStyle(root).getPropertyValue('--bg').trim();   // la barra del teléfono, del mismo color que el fondo
    if (bg) document.querySelectorAll('meta[name="theme-color"]').forEach((m) => { m.content = bg; });
  };
  applyPalette();
  matchMedia('(prefers-color-scheme: light)').addEventListener('change', () => { applyPalette(); if (ui.tab === 'progress') drawChart(); });

  function paletteRow() {
    const now = currentPalette();
    return `
      <div>
        <b>Color</b>
        <div class="pals" role="radiogroup" aria-label="Color de la app">
          ${PALETTES.map((p) => `<button class="pal" role="radio" aria-checked="${p.id === now}" data-act="palette" data-id="${p.id}">
            <i style="background:${p.fill};color:${p.text}">${p.id === now ? ICON.check : ''}</i>${p.name}</button>`).join('')}
        </div>
      </div>`;
  }

  /** Opciones de qué ver. Son de ESTE dispositivo: no se sincronizan y esconder algo no borra nada. */
  function optionsCard() {
    const row = (k, title, hint) => `
      <label class="opt"><span><b>${title}</b><small>${hint}</small></span>
        <input type="checkbox" role="switch" data-opt="${k}" ${S.opt(k) ? 'checked' : ''}></label>`;
    return `
      <details class="card stack sec" data-id="opts" ${ui.open.has('opts') ? 'open' : ''}>
        <summary><h2>Qué ver y color</h2></summary>
        <p class="muted">Elegí qué ver. Son de este dispositivo: en tu otro teléfono o compu se eligen aparte. Esconder algo no borra lo que ya cargaste.</p>
        ${paletteRow()}
        ${row('rir', 'RIR', 'El casillero para anotar cuántas repeticiones te quedaban, y sus números en Progreso.')}
        ${row('rirPrev', 'RIR de la vez anterior', 'Junto a "Última vez", muestra el RIR que anotaste. Solo se ve si el RIR está prendido.')}
        ${row('rest', 'Contador de descanso', 'En la barra de la sesión, cuánto hace que marcaste la última serie. No suena: se mira.')}
        ${row('rpe', 'RPE por ejercicio', 'Un casillero por ejercicio para anotar qué tan duro fue (1 a 10). También se ve en el Historial.')}
        ${row('fotos', 'Fotos de los ejercicios', 'Un enlace "Cómo se hace" con 2 fotos y los pasos. Las fotos se bajan solo al abrirlo.')}
        ${row('warmup', 'Calentamiento sugerido', 'Antes de las series, una rampa de pesos livianos hacia el peso de hoy. Solo se muestra: no se guarda ni cuenta.')}
        ${row('e1rmHist', '1RM estimado en el Historial', 'Una cifra chica por ejercicio: el 1RM de tu mejor serie de hasta 10 repeticiones.')}
        ${row('help', 'Ayudas y explicaciones', 'Los cuadros de ayuda y el botón ⓘ. Los avisos importantes se ven siempre.')}
        <button class="block" data-act="tour">Ver el recorrido de primer uso</button>
        <button class="block" data-act="help-reset">Volver a mostrar las ayudas leídas</button>
      </details>`;
  }

  function viewData() {
    const n = S.state.sessions.filter((s) => s.finished).length;
    return `
      <h1>Opciones</h1>
      ${accountCard()}
      ${optionsCard()}
      <div class="card stack">
        <h2>Backup</h2>
        <p class="muted">${n === 1 ? '1 sesión guardada' : n + ' sesiones guardadas'}. ${window.Cloud && Cloud.user
          ? 'Se guardan en este dispositivo y en la nube. Igual conviene exportar un backup de vez en cuando.'
          : 'Tus datos viven solo en este dispositivo: hacé un backup de vez en cuando.'}</p>
        <button class="primary block" data-act="export-json">Descargar backup</button>
        <button class="block" data-act="import-json">Restaurar un backup (reemplaza todo)</button>
        <input type="file" id="file" accept="application/json,.json" hidden>
      </div>
      ${backupsCard()}
      <div class="card stack">
        <h2>Planilla</h2>
        <button class="block" data-act="export-csv">Exportar historial (CSV)</button>
      </div>
      <details class="card stack sec" data-id="load" ${ui.open.has('load') || ui.pasteOpen ? 'open' : ''}>
        <summary><h2>Cargar tu rutina</h2></summary>
        <p class="muted">¿Tenés tu rutina en un PDF, una foto o un mensaje del profe? Tu IA (ChatGPT, Gemini, Claude…) la pasa al formato de la app:</p>
        <ol class="muted">
          <li>Tocá <b>Copiar instrucciones para la IA</b>.</li>
          <li>Abrí tu IA, pegá las instrucciones y adjuntá tu rutina (archivo, foto o texto).</li>
          <li>Te va a devolver un recuadro con texto. Tocá su botón <b>Copiar</b> y pegalo acá abajo.</li>
        </ol>
        <p class="muted">Antes de aplicar te muestro un resumen para revisar. <b>Tu historial no se toca</b> y la rutina de ahora queda en "Mis rutinas".</p>
        <button class="primary block" data-act="copy-ai-prompt">Copiar instrucciones para la IA</button>
        <button class="block" data-act="toggle-paste">${ui.pasteOpen ? 'Cancelar' : 'Pegar lo que te dio la IA'}</button>
        ${ui.pasteOpen ? `
          <textarea id="paste-json" aria-label="Rutina que te dio la IA" rows="8" placeholder='Pegá acá lo que te dio la IA' spellcheck="false" autocapitalize="off" autocorrect="off"></textarea>
          <button class="primary block" data-act="apply-paste">Aplicar rutina</button>` : ''}
        <button class="block" data-act="import-routine-file">Cargar desde un archivo</button>
        <input type="file" id="file-routine" accept="application/json,.json" hidden>
      </details>
      ${savedRoutinesCard()}
      <div class="card stack">
        <h2>Rutina de ejemplo</h2>
        <p class="muted">Reemplaza tu rutina por la de ejemplo. No toca el historial y la de ahora queda en "Mis rutinas".</p>
        <button class="block danger" data-act="reset-routine">Volver a la rutina de ejemplo</button>
      </div>`;
  }

  /** "3 días: Día 1, Día 2, Día 3" */
  const routineLabel = (r) => { const d = r.days.filter((x) => x.exercises.length); return `${d.length} día(s): ${d.map((x) => x.name).join(', ')} · ${d.reduce((n, x) => n + x.exercises.length, 0)} ejercicios`; };
  const savedWhen = (r) => (r.savedAt ? 'guardada el ' + new Date(r.savedAt).toLocaleDateString('es-AR', { day: 'numeric', month: 'short' }) : 'guardada antes');

  /** "Mis rutinas": las que se usaron antes. Cambiar entre ellas no borra ninguna ni toca el historial. */
  function savedRoutinesCard() {
    const list = S.savedRoutines();
    if (!list.length) return '';
    return `
      <div class="card stack">
        <h2>Mis rutinas</h2>
        <p class="muted">Ahora usás: <b>${esc(routineLabel(S.state.routine))}</b>. Al cambiar de rutina, la de ahora queda guardada acá. Cada sesión se cuenta en los ciclos de la rutina con la que la hiciste.</p>
        ${list.map((r) => `
          <div class="stack">
            <p><b>${esc(routineLabel(r))}</b><br><small class="muted">${esc(savedWhen(r))}</small></p>
            <div class="row"><button class="primary" data-act="use-routine" data-id="${esc(r.id)}">Usar esta</button><button class="danger" data-act="del-routine" data-id="${esc(r.id)}">Borrar</button></div>
          </div>`).join('')}
      </div>`;
  }

  /** "Volver a una fecha anterior": todas las copias (antes de un cambio, diarias y semanales de la nube) en una
   *  sola lista de fechas. Una por día (la primera de ese día = cómo estaba al empezar), sin las iguales a lo de
   *  ahora ni repetidas. Los detalles (motivo, sesiones, de dónde sale) quedan adentro. */
  function restorePoints() {
    const now = S.currentSig(), seen = new Set([now]), byDay = new Map();
    const add = (p) => {
      if (p.sig && seen.has(p.sig)) return;
      if (p.sig) seen.add(p.sig);
      const day = localDay(p.at);
      const cur = byDay.get(day);
      if (!cur || p.at < cur.at) byDay.set(day, { ...p, day });
    };
    S.listBackups().filter((b) => b.mine && b.at).forEach((b) => add({ at: b.at, sig: b.sig, act: 'restore-backup', key: b.at }));
    S.listDaily().filter((b) => b.mine && b.at).forEach((b) => add({ at: b.at, sig: b.sig, act: 'restore-daily', key: b.at }));
    if (Array.isArray(ui.cloudCopies)) ui.cloudCopies.forEach((b) => b.at && add({ at: b.at, act: 'restore-cloud', key: b.id }));
    return [...byDay.values()].sort((a, b) => b.at - a.at).slice(0, 6);
  }
  const localDay = (at) => { const d = new Date(at), p = (n) => String(n).padStart(2, '0'); return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()); };
  /** "Hoy", "Ayer", "lunes 1 dic". */
  const dayLabel = (at) => {
    const d = new Date(at), n = daysAgo(localDay(at));
    return n <= 0 ? 'Hoy, más temprano' : n === 1 ? 'Ayer' : d.toLocaleDateString('es-AR', { weekday: 'long', day: 'numeric', month: 'short' });
  };

  function backupsCard() {
    const inCloud = window.Cloud && Cloud.user;
    if (inCloud && !ui.cloudCopies) {                  // se piden una vez al abrir Opciones
      ui.cloudCopies = 'cargando';
      Cloud.listBackups().then((l) => { ui.cloudCopies = l; if (ui.tab === 'data') render(); },
        () => { ui.cloudCopies = 'error'; if (ui.tab === 'data') render(); });
    }
    const pts = restorePoints();
    if (!pts.length) return '';
    return `
      <div class="card stack">
        <h2>Volver a una fecha anterior</h2>
        <p class="muted">Si algo se borró o cambió por error, volvé a cómo estaba la app ese día. Lo que cargaste después se borra en todos tus dispositivos; antes queda una copia en este.</p>
        ${pts.map((p) => `<button class="block" data-act="${p.act}" data-at="${esc(String(p.key))}" data-id="${esc(String(p.key))}" data-label="${esc(dayLabel(p.at))}">${esc(dayLabel(p.at))}</button>`).join('')}
      </div>`;
  }

  /** Instrucciones para pasarle a cualquier IA (ChatGPT, Gemini…) junto con la rutina del usuario.
   *  La IA queda afuera de la app: la app solo copia este texto y lee lo que la persona pega de vuelta. */
  const AI_RULES = `Reglas:
1. Devolvé SOLO un bloque de código con el resultado, sin texto adentro ni comentarios.
2. Respetá la rutina tal cual: mismos días, ejercicios, orden, series y repeticiones. No inventes ni agregues nada. Si algo no se lee o es ambiguo, ponelo en "notes" del ejercicio.
3. Cada ejercicio: "name", "sets" (número), "reps" (texto), "targetWeight" (kg como número, o null si no figura), "notes" (técnica, descanso, tempo, RIR o lo que diga la rutina).
4. "reps" es texto libre: "10" = fijas, "12-15" = rango, "30 s" o "1 min" = tiempo.
5. "muscles": "primary" y "secondary", usando solo estos nombres: ${S.MUSCLES.join(', ')}.
6. "usesBar": true si se hace con barra y discos (se cargan discos por lado). "usesBricks": true si es una máquina con bloques. Nunca los dos en el mismo ejercicio; si no es ninguno, no los pongas.
7. DROP SET: en "reps" poné dos números iguales separados por guion: "10-10" = 10 reps con un peso y, sin descansar, otras 10 con menos peso. Si la rutina dice "10+10", escribilo "10-10". Un rango con números distintos ("10-12") es un rango normal, no un drop set. Si las dos partes tienen distintas reps (12 y después 8), poné "12-8" y "Drop set" en "notes". La palabra "drop" en "notes" siempre marca drop set: no la uses en ejercicios que no lo son.
8. SUPERSERIE (biserie, triserie): los ejercicios van seguidos en la lista del día y todos llevan el mismo "group" (ej. "ss1"); otra superserie del mismo día usa otra marca ("ss2"). Sin "group" el ejercicio va solo. Una superserie necesita 2 o más ejercicios; comparten la cantidad de series y no llevan drop set.
9. Ejemplo del formato:
{"routine":{"days":[{"name":"Día 1 · Pecho y tríceps","exercises":[{"name":"Press de banca","sets":4,"reps":"8-10","targetWeight":null,"notes":"","usesBar":true,"muscles":{"primary":["Pecho"],"secondary":["Tríceps","Hombros"]}},{"name":"Extensión de tríceps en polea","sets":3,"reps":"10-10","targetWeight":null,"notes":"Drop set","usesBricks":true,"muscles":{"primary":["Tríceps"],"secondary":[]}},{"name":"Plancha","sets":3,"reps":"30 s","targetWeight":null,"notes":"","group":"ss1","muscles":{"primary":["Core"],"secondary":[]}},{"name":"Elevación de piernas","sets":3,"reps":"12","targetWeight":null,"notes":"","group":"ss1","muscles":{"primary":["Core"],"secondary":[]}}]}]}}`;
  const aiPromptNew = () => `Te voy a pasar mi rutina de gimnasio (archivo, foto o texto). Pasala al formato de mi app «Rutina Gym».
${AI_RULES}
Si entendiste, pedime la rutina.`;

  /** Copia un texto largo (instrucciones para la IA). */
  async function copyText(text, ok) {
    try { await navigator.clipboard.writeText(text); toast(ok); }
    catch (err) { alert('No se pudo copiar en este navegador. Probá desde otro (Safari o Chrome).'); }
  }

  /** Carga solo la rutina desde el texto que devolvió la IA (o un JSON), con resumen y confirmación. */
  function applyRoutineText(text) {
    try {
      const routine = S.parseRoutineImport(text);
      const nEx = routine.days.reduce((n, d) => n + d.exercises.length, 0);
      const resumen = routine.days.map((d) => `• ${d.name}: ${d.exercises.length} ejercicios${d.exercises.length ? '' : '  ⚠ vacío'}`).join('\n');
      if (!confirm(`Vas a REEMPLAZAR tu rutina actual por esta:\n\n${resumen}\n\nTotal: ${nEx} ejercicios.\nTu historial NO se modifica y la de ahora queda en Opciones → Mis rutinas.\n\n¿Continuar?`)) return;
      S.replaceRoutine(routine);
      ui.pasteOpen = false;
      toast('Rutina actualizada ✓ — revisá las notas marcadas');
      go('routine');
    } catch (err) {
      alert(/JSON válido/.test(err.message)
        ? 'No encontré una rutina en ese texto. Copiá el recuadro que te dio la IA con su botón «Copiar». Si no te dio un recuadro, pedile: «Devolvelo en un solo bloque de código».'
        : 'No se pudo cargar la rutina: ' + err.message + '\n\nPedile a tu IA que lo corrija y que devuelva la rutina completa en un solo bloque de código.');
    }
  }

  async function importFile(file) {
    if (!file) return;
    try {
      const next = S.parseImport(await file.text());
      const nS = next.sessions.length, nD = next.routine.days.length;
      // ¿Qué se perdería? Sesiones de acá que el archivo no trae (ej.: eligieron un archivo de solo rutina).
      const ids = new Set(next.sessions.map((s) => s.id));
      const mine = S.state.sessions.filter((s) => s.finished);
      const lost = mine.filter((s) => !ids.has(s.id)).length;
      const lostBw = S.state.bodyweights.length && !next.bodyweights.length;
      if (lost || lostBw) {
        const what = [lost ? `${lost} sesión(es) de tu historial` : '', lostBw ? 'tu registro de peso corporal' : ''].filter(Boolean).join(' y ');
        const choice = await choose('Este archivo te borraría datos',
          esc(`Tenés ${mine.length} sesión(es) guardadas y el archivo trae ${nS}. Si reemplazás todo, se borran ${what}. `
            + 'Si solo querías cambiar los ejercicios, elegí "Importar solo la rutina": tu historial no se toca.'), [
            ...(nD ? [{ label: 'Importar solo la rutina', value: 'routine', cls: 'primary' }] : []),
            { label: 'Cancelar', value: null, cls: nD ? '' : 'primary' },
            { label: 'Reemplazar todo igual', value: 'all', cls: 'danger' },
          ]);
        if (choice === 'routine') {
          S.replaceRoutine(next.routine);
          toast('Rutina actualizada ✓ — tu historial no se tocó');
          go('routine');
          return;
        }
        if (choice !== 'all') return;
      } else if (!confirm(`Vas a REEMPLAZAR todos tus datos actuales con el archivo:\n\n• ${nD} día(s) de rutina\n• ${nS} sesión(es)\n\nLo que tenés ahora queda como copia automática: se puede recuperar desde Opciones. ¿Continuar?`)) return;
      S.replaceAll(next, 'import');
      toast('Backup importado ✓ · lo anterior quedó como copia en Datos');
      go('train');
    } catch (err) {
      alert('No se pudo importar: ' + err.message);
    }
  }

  /* ======================================================================
     NAVEGACIÓN Y RENDER
     ====================================================================== */

  const views = { train: viewTrain, history: viewHistory, progress: viewProgress, routine: viewRoutine, data: viewData };

  /** Hay nube disponible pero todavía no inició sesión ni eligió "sin cuenta". */
  const gated = () => !!(window.Cloud && Cloud.available && !Cloud.checking && !Cloud.user && !Cloud.skipped);

  /** Sesión en curso: baja al primer ejercicio pendiente. Si es el primero, la pantalla queda arriba. */
  function toPending() {
    const s = ui.tab === 'train' && !ui.editId && currentSession();
    const card = s && !s.finished && $view.querySelector('.ex:not(.done)');
    if (card && card !== $view.querySelector('.ex')) card.scrollIntoView({ block: 'start' });
  }

  let opening = true;  // al abrir la app también se va al primer pendiente
  let shownDay = '';   // día de la última pantalla dibujada (para detectar el cambio de día)
  /** Tarjeta que se está usando en la sesión: la última tocada si se ve; si no, la que ocupa el medio. */
  function anchor() {
    const seen = [...$view.querySelectorAll('.ex')].map((el) => ({ i: el.dataset.ex, y: el.offsetTop, r: el.getBoundingClientRect() }))
      .filter((x) => x.r.bottom > 0 && x.r.top < innerHeight);
    const a = seen.find((x) => x.i === ui.card) || seen.find((x) => x.r.bottom > innerHeight / 2);
    return a && { i: a.i, top: a.y - $view.scrollTop };   // offsetTop: no cuenta la animación de entrada
  }
  function render() {
    if (window.Cloud && Cloud.checking && !Cloud.remembered() && !Cloud.skipped) {   // "Cargando…" hasta saber si hay cuenta
      if (!Cloud.slow) return;
      document.body.classList.add('gate');
      $view.innerHTML = `<div class="login"><div class="logo">${ICON.barbell}</div><h1>La conexión está lenta</h1>
        <p class="muted">Todavía no pudimos verificar tu cuenta. Tus entrenamientos siguen guardados en este teléfono.</p>
        <button class="primary block" data-act="app-update">Reintentar</button></div>`;
      return;
    }
    shownDay = S.todayStr();
    document.body.classList.toggle('gate', gated());
    updateSyncBadge();
    if (gated()) { $view.innerHTML = viewLogin(); return; }
    document.querySelectorAll('#tabs button').forEach((b) => {
      const on = b.dataset.tab === ui.tab;
      b.classList.toggle('active', on);
      if (on) b.parentElement.style.setProperty('--i', [...b.parentElement.children].indexOf(b));
      if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
    });
    const y = $view.scrollTop, at = ui.tab === 'train' && anchor();
    $view.innerHTML = updateBar() + views[ui.tab]();
    paintSession();   // antes de acomodar el scroll: agrega alto
    // Lo que se pliega o se abre más arriba no corre lo que estás mirando.
    const same = at && $view.querySelector(`.ex[data-ex="${at.i}"]`);
    if (same) $view.scrollTop = same.offsetTop - at.top;
    if (ui.tab === 'progress') {
      drawChart(); drawSvgCharts();
      $view.scrollTop = y;   // Safari sube la página mientras los gráficos están vacíos
    }
    restSync();
    if (opening) { opening = false; toPending(); }
  }

  /* ---------- actualización automática ----------
     En el iPhone la app instalada puede quedar abierta días sin recargarse, y una versión vieja seguía
     usándose hasta cerrarla del todo. Ahora, cada vez que vuelve a primer plano, se fija si hay un sw.js nuevo.
     Cuando termina de bajarse entero (controllerchange): si no hay una sesión en curso y todavía no tocaste
     nada, se recarga sola; si la estás usando no se interrumpe (aviso al cambiar de pestaña); si estás
     entrenando, aparece un aviso con «Actualizar» (lo cargado ya está guardado). */
  const SW = location.protocol.startsWith('http') ? navigator.serviceWorker : null;
  let updateReady = false, updateLater = false, touched = false;
  document.addEventListener('pointerdown', () => { touched = true; }, true);
  function updateBar() {
    return updateReady ? '<div class="note revisar"><b>Hay una versión nueva de la app.</b> Lo que cargaste ya está guardado.'
      + '<button class="block" style="margin-top:8px" data-act="app-update">Actualizar ahora</button></div>' : '';
  }
  function newVersion() {
    updateLater = true;
    if (touched) return;
    const busy = S.state.sessions.some((x) => !x.finished) || ui.editId
      || (document.activeElement && /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName));
    if (!busy) { location.reload(); return; }
    if (!updateReady) { updateReady = true; render(); }
  }
  // Sin controlador previo es la primera instalación: no hay versión vieja que cambiar.
  if (SW && SW.controller) SW.addEventListener('controllerchange', newVersion);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    touched = false;
    if (updateLater) newVersion();
    else if (SW) SW.getRegistration().then((r) => r && r.update()).catch(() => { /* sin red: la próxima vez */ });
    S.dailyBackup();
  });

  /** Indicador chico arriba a la derecha con el estado de la sincronización. */
  function updateSyncBadge() {
    const el = document.getElementById('sync');
    const st = window.Cloud && Cloud.user ? Cloud.status : window.Cloud && Cloud.slow ? 'offline' : 'off';
    el.hidden = st === 'off';
    el.className = st;
    el.textContent = STATUS_TXT[st] || '';
  }

  function go(tab) {
    if (tab !== 'train') ui.editId = null;   // salir de Entrenar cierra la edición
    if (tab === 'data' && ui.tab !== 'data') ui.cloudCopies = null;   // al entrar a Opciones se vuelven a pedir
    ui.tab = tab; ui.sel = null; ui.keep = null; ui.card = null;
    if (updateLater) updateReady = true;
    render();
    $view.classList.remove('enter'); void $view.offsetWidth; $view.classList.add('enter');
    $view.scrollTop = 0;
    toPending();
  }

  /* ======================================================================
     EVENTOS (delegación: un solo listener por tipo)
     ====================================================================== */

  /** Datos de la serie/ejercicio bajo el elemento clickeado (pestaña Entrenar). */
  function ctx(el) {
    const s = currentSession();
    const card = el.closest('.ex');                 // tarjeta (puede agrupar varios ejercicios: superserie)
    const exEl = el.closest('[data-ex]');           // el ejercicio exacto (en superseries, cada línea)
    const row = el.closest('[data-set]');
    const g = card && card.dataset.group;
    const idxs = card ? (g ? g.split(',').map(Number) : [+card.dataset.ex]) : [];
    const ex = s && exEl ? s.exercises[+exEl.dataset.ex] : null;
    const exs = s ? idxs.map((i) => s.exercises[i]) : [];
    const st = ex && row ? S.setAt(exs, ex, +row.dataset.set) : null;
    return { s, card, row, ex, st, j: row ? +row.dataset.set : -1, idxs, exs };
  }


  /* ---------- un cambio de peso o reps pasa a las series siguientes ----------
     Regla: solo a las series de ESE ejercicio que vienen después, sin ✓, y mientras sigan valiendo
     lo mismo que la serie editada antes del cambio (se corta en la primera distinta). Así no se
     pisa lo que ya editaste a mano ni se aplanan series escalonadas, y las anteriores no se tocan. */
  const sameVal = (a, b) => (a == null || b == null ? a == null && b == null : Math.abs(a - b) < 1e-9);
  /** Valor actual de un campo de la serie (f: weight|side|bricks|reps, con "d" adelante = drop). */
  function fieldVal(st, ex, f) {
    const isDrop = f.charAt(0) === 'd', key = isDrop ? f.slice(1) : f;
    const t = isDrop ? (st.drop || {}) : st;
    return key === 'side' ? S.sideOf(t, ex.bar) : key === 'bricks' ? S.bricksOf(t) : key === 'reps' ? (t.reps ?? null) : (t.weight ?? null);
  }
  function setField(st, ex, f, v) {
    if (f === 'reps') st.reps = v;
    else if (f === 'dreps') { st.drop = st.drop || S.blankDrop(ex.target && ex.target.reps); st.drop.reps = v; }
    else setWeight(st, ex, f, v);
  }
  /** Copia newV a las series siguientes que seguían a oldV. Anota en rec lo cambiado, para poder deshacer. */
  function propagate(el, c, f, oldV, newV, rec) {
    if (newV == null || Number.isNaN(newV) || sameVal(oldV, newV)) return;
    const exEl = el.closest('[data-ex]');
    const own = S.setIdx(c.exs, c.ex, c.j);   // su serie; en una superserie puede no coincidir con la vuelta
    for (let k = own + 1; k < c.ex.sets.length; k++) {
      const st2 = c.ex.sets[k];
      if (st2.done) continue;
      if (!sameVal(fieldVal(st2, c.ex, f), oldV)) break;
      if (!rec.some((r) => r.st === st2 && r.f === f)) rec.push({ st: st2, f, v: fieldVal(st2, c.ex, f) });
      setField(st2, c.ex, f, newV);
      const w = c.card && c.card.querySelector(`.setw[data-set="${k + c.j - own}"]`);
      const scope = w && ((exEl && w.querySelector(`[data-ex="${exEl.dataset.ex}"]`)) || w);
      const inp = scope && scope.querySelector(`input[data-f="${f}"]`);
      if (inp && inp !== document.activeElement) {
        inp.value = f.endsWith('reps') ? (newV ?? '') : fmt(newV);
        if (!f.endsWith('reps')) updateTot(inp, st2, c.ex);
        flash(inp.closest('.stepper') || inp);
      }
    }
    if (rec.length) S.commit();
  }
  /** Aviso con "Deshacer" de lo copiado a las series siguientes. */
  function announceCopy(rec, c) {
    if (!rec.length) return;
    const n = new Set(rec.map((r) => r.st)).size;
    const { s, ex } = c;
    toast(`Se copió a ${n} serie${n > 1 ? 's' : ''} siguiente${n > 1 ? 's' : ''}`, { label: 'Deshacer', fn: () => {
      if (currentSession() !== s) { toast('Ya no se puede deshacer'); return; }
      rec.forEach((r) => setField(r.st, ex, r.f, r.v));
      S.commit(); render();
    } });
  }
  /** Seguimiento de lo que se está tecleando: "1" y después "12" siguen siendo UN solo cambio. */
  let prop = null;
  function flushProp() { if (prop) { announceCopy(prop.rec, prop.c); prop = null; } }
  function trackChange(el, c, f, oldBefore, newV) {
    // Si el valor cambió por otro lado desde la última tecla (deshacer, otra pestaña), arranca un cambio nuevo.
    if (!prop || prop.st !== c.st || prop.f !== f || !sameVal(prop.cur, oldBefore)) { flushProp(); prop = { st: c.st, f, val: oldBefore, cur: oldBefore, rec: [], c }; }
    prop.cur = Number.isNaN(newV) ? prop.cur : newV;
    if (newV == null || Number.isNaN(newV)) return;      // campo vacío o inválido: no se copia nada
    propagate(el, c, f, prop.val, newV, prop.rec);
    prop.val = newV;
  }
  $view.addEventListener('focusout', flushProp);

  document.getElementById('tabs').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-tab]');
    if (!b) return;
    // Editando una sesión vieja, tocar Entrenar sale de la edición (lo cambiado ya quedó guardado).
    if (b.dataset.tab === 'train' && ui.editId) { ui.editId = null; toast('Saliste de la edición: los cambios ya quedaron guardados'); }
    go(b.dataset.tab);
  });

  /* Reordenar ejercicios arrastrando el asa (Pointer Events; funciona con dedo y mouse). */
  $view.addEventListener('click', (e) => {
    if (e.target.closest('.drag-handle')) e.preventDefault();     // que el asa no abra/cierre el ejercicio
  });
  $view.addEventListener('pointerdown', (e) => {
    const handle = e.target.closest('.drag-handle');
    if (!handle || (e.pointerType === 'mouse' && e.button !== 0)) return;
    e.preventDefault();
    const el = handle.closest('details.exe'), section = el.closest('[data-day]');
    const list = () => [...section.querySelectorAll(':scope > details.exe')];
    const from = list().indexOf(el);
    const rect = el.getBoundingClientRect();
    const grab = e.clientY - rect.top;
    const ph = document.createElement('div');
    ph.className = 'exe-ph';
    ph.style.height = rect.height + 'px';
    el.before(ph);
    el.classList.add('dragging');
    Object.assign(el.style, { width: rect.width + 'px', left: rect.left + 'px', top: rect.top + 'px' });
    try { handle.setPointerCapture(e.pointerId); } catch (err) { /* nada */ }
    let y = e.clientY, raf = 0, slot = from;

    const place = () => {
      el.style.top = (y - grab) + 'px';
      const others = list().filter((x) => x !== el);
      slot = others.filter((x) => { const r = x.getBoundingClientRect(); return r.top + r.height / 2 < y; }).length;
      const ref = others[slot] || section.querySelector(':scope > [data-act="add-ex"]');
      if (ph.nextElementSibling !== ref) section.insertBefore(ph, ref);
    };
    const tick = () => {
      const edge = 70, step = 14;
      if (y < edge) $view.scrollBy(0, -step * (1 - Math.max(y, 0) / edge) - 2);
      else if (y > window.innerHeight - edge) $view.scrollBy(0, step * (1 - Math.max(window.innerHeight - y, 0) / edge) + 2);
      place();
      raf = requestAnimationFrame(tick);
    };
    const end = (commitDrop) => {
      cancelAnimationFrame(raf);
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', up);
      handle.removeEventListener('pointercancel', cancel);
      document.removeEventListener('keydown', key, true);
      try { handle.releasePointerCapture(e.pointerId); } catch (err) { /* nada */ }
      el.classList.remove('dragging');
      el.removeAttribute('style');
      const others = list().filter((x) => x !== el);               // vuelve a su lugar original en el DOM
      section.insertBefore(el, others[from] || section.querySelector(':scope > [data-act="add-ex"]'));
      ph.remove();
      if (commitDrop && slot !== from) {
        S.moveExerciseTo(section.dataset.day, el.dataset.id, slot);
        render(); flash(byId(el.dataset.id));
      }
    };
    const move = (ev) => { y = ev.clientY; };
    const up = (ev) => { y = ev.clientY; place(); end(true); };   // toma la posición final aunque no haya dado tiempo a otro cuadro
    const cancel = () => end(false);
    const key = (ev) => { if (ev.key === 'Escape') { ev.preventDefault(); end(false); } };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', up);
    handle.addEventListener('pointercancel', cancel);
    document.addEventListener('keydown', key, true);
    raf = requestAnimationFrame(tick);
  });

  let lastComplete = { card: null, t: 0 };   // último toque en "✓ Completar" (para ignorar el doble toque)
  let lastLate = 0;
  $view.addEventListener('click', async (e) => {
    const sum = e.target.closest('summary');          // al abrir algo plegado, el contenido aparece con suavidad
    if (sum && !sum.parentElement.open) sum.parentElement.classList.add('opened');
    const btn = e.target.closest('[data-act]');
    if (!btn) return;
    clearErr();
    const act = btn.dataset.act;
    const c = ctx(btn);
    if (c.card) ui.card = c.card.dataset.ex;
    if (c.s && c.card && ui.keep !== c.s.id + ':' + ui.card) ui.keep = null;   // siguió con otro ejercicio

    switch (act) {
      /* --- entrenar --- */
      case 'start': S.startSession(btn.dataset.day); render(); $view.scrollTop = 0; break;
      case 'w-': case 'w+': case 'dw-': case 'dw+': {
        const input = btn.parentElement.querySelector('input');
        const f = input.dataset.f;                         // weight | side | bricks (con "d" adelante: drop)
        const key = f.charAt(0) === 'd' ? f.slice(1) : f;
        // por lado: 1,25 (= 2,5 al total) · bloques: 1 · peso directo: 2,5
        const step = key === 'side' ? 1.25 : key === 'bricks' ? 1 : 2.5;
        const cur = S.parseNum(input.value);
        let base = Number.isNaN(cur) ? null : cur;
        if (base == null) {
          // Drop vacío: se parte del peso de la serie principal; si no, de 0.
          base = f.charAt(0) === 'd'
            ? (key === 'side' ? S.sideOf(c.st, c.ex.bar) : key === 'bricks' ? S.bricksOf(c.st) : c.st.weight) || 0
            : 0;
        }
        const next = Math.max(0, Math.round((base + (act.endsWith('+') ? step : -step)) * 100) / 100);
        input.value = fmt(next); input.classList.remove('invalid');
        flushProp();
        const oldV = fieldVal(c.st, c.ex, f);
        setWeight(c.st, c.ex, f, next); S.commit(); updateTot(input, c.st, c.ex);
        const rec = []; propagate(input, c, f, oldV, next, rec); announceCopy(rec, c);
        break;
      }
      case 'pick-bar':
        S.setSessionBar(c.ex, Number(btn.dataset.bar)); fillFromLast(c.s, c.ex); render();
        break;
      case 'change-day':
        if (!c.s.exercises.some((ex) => ex.sets.some((st) => st.done))) { S.deleteSession(c.s.id); render(); $view.scrollTop = 0; }
        break;
      case 'session-today':
        c.s.date = S.todayStr(); c.s.created = Date.now(); S.commit();   // hoy también es el nuevo inicio: la duración cuenta desde ahora
        render(); toast('Sesión pasada a hoy');
        break;
      case 'how': showHow(btn.dataset.name); break;
      case 'fold': {
        const min = c.card.classList.toggle('min'); c.card.classList.add('opened'); ui.keep = null;
        ui.fold.set(c.s.id + ':' + c.card.dataset.ex, min); btn.setAttribute('aria-expanded', !min);
        break;
      }
      case 'use-goal': {
        const s = c.s, ex = s.exercises[+btn.dataset.i];
        const p = S.progressionOf(S.exKey(ex.name), !!ex.drop), g = p && progGoal(ex, p, s.deload);
        if (!g) break;
        const run = S.groupRuns(s.exercises).find((r) => r.includes(s.exercises.indexOf(ex))).map((k) => s.exercises[k]);
        const before = run.map((e) => JSON.stringify(e.sets)), mode = loadMode(ex), step = unit() === 'lb' ? 5 : 2.5;
        const val = (w) => (mode === 'bar' ? Math.round(((w - ex.bar) / 2) * 100) / 100 : mode === 'bricks' ? Math.round(w / S.BRICK_KG) : w);
        ex.sets.forEach((st, j) => {
          if (st.done) return;
          setWeight(st, ex, LOAD_KEY[mode], val(g.w)); st.reps = goalReps(g, j);
          if (p.drop && p.drop.weight != null) {
            setWeight(st, ex, 'd' + LOAD_KEY[mode], val(p.drop.weight + (p.verdict === 'subir' && !g.micro ? step : 0))); st.drop.reps = p.drop.reps;
          }
        });
        // Descarga o vuelta de un parate: saca la serie de más si no está hecha; en superserie, la vuelta completa.
        // Se comparan las que faltan, no el total: un ejercicio cambiado a mitad de camino arranca con menos filas que los demás.
        if (g.sets) trimRun(run, ex, g.sets);
        S.commit(); render(); flash(...setRows(btn.dataset.i));
        toast('Cargado en las series sin ✓', { label: 'Deshacer', fn: () => {
          if (currentSession() !== s) { toast('Ya no se puede deshacer'); return; }
          run.forEach((e, k) => { e.sets = JSON.parse(before[k]); }); S.commit(); render();
        } });
        break;
      }
      case 'toggle-drop':
        c.ex.drop = !c.ex.drop;
        c.ex.sets.forEach((st) => {
          st.drop = c.ex.drop ? (st.drop || S.blankDrop(c.ex.target && c.ex.target.reps)) : null;
        });
        S.commit(); render();
        break;
      case 'late-set': {
        // Mismo camino que tocar el ✓. El corte de 800 ms evita que un doble toque marque también la siguiente.
        if (Date.now() - lastLate < 800) break;
        lastLate = Date.now();
        const { s, exs, card } = c, j = +btn.dataset.j;
        const sts = exs.map((e) => S.setAt(exs, e, j)).filter(Boolean);
        const before = sts.map((x) => x.done);   // en una superserie puede haber un ✓ de antes
        card.querySelector(`.setw[data-set="${j}"] .chk`).click();
        if (sts.every((x) => x.done)) toast(`Serie ${j + 1} anotada`, { label: 'Deshacer', fn: () => {
          if (currentSession() !== s) { toast('Ya no se puede deshacer'); return; }
          sts.forEach((x, k) => { x.done = before[k]; }); exs.forEach(syncEx); S.commit(); render();
        } });
        break;
      }
      case 'toggle-set': {
        // Una serie (o la serie completa de una superserie): todos los ejercicios del grupo a la vez.
        const sts = c.exs.map((e) => S.setAt(c.exs, e, c.j)).filter(Boolean);
        const turnOn = !sts.every((x) => x.done);
        if (turnOn && c.exs.some((e) => e.usesBar && e.bar == null)) { needBar(c.card); break; }
        if (turnOn && !sts.every(setValid)) { needReps(c.row); break; }
        if (turnOn && !okToMark(c.exs.flatMap((e) => { const st = S.setAt(c.exs, e, c.j); return st ? warnings(c.s, e, [st]) : []; }))) break;
        sts.forEach((x) => { x.done = turnOn; });
        c.exs.forEach(syncEx); S.commit(); refreshCard(c.card, c.exs);
        if (turnOn) restMark(c.s);
        if (turnOn) {                                      // pulso en el tilde, en el mismo instante
          const chk = c.row.querySelector('.chk');
          chk.classList.remove('pop'); void chk.offsetWidth; chk.classList.add('pop');
          haptic(12);
        }
        break;
      }
      case 'del-set': {
        const { s, exs, j } = c;
        const at = exs.map((e) => S.setIdx(exs, e, j));
        const removed = exs.map((e, i) => (at[i] < 0 ? undefined : e.sets.splice(at[i], 1)[0]));   // undefined si ese ejercicio tenía menos series
        ui.keep = s.id + ':' + c.card.dataset.ex;
        exs.forEach(syncEx); S.commit(); render();
        toast('Serie borrada', { label: 'Deshacer', fn: () => {
          // Solo si sigue siendo la sesión visible (no se terminó ni la reemplazó una versión de la nube).
          if (currentSession() !== s) { toast('Ya no se puede deshacer'); return; }
          exs.forEach((e, i) => { if (removed[i]) e.sets.splice(Math.min(at[i], e.sets.length), 0, removed[i]); syncEx(e); });
          S.commit(); render();
        } });
        break;
      }
      case 'add-set':
        c.exs.forEach((e) => {
          const prev = e.sets[e.sets.length - 1];
          e.sets.push({
            weight: prev ? prev.weight : null, side: prev ? prev.side ?? null : null,
            bricks: prev ? prev.bricks ?? null : null, reps: prev ? prev.reps : null,   // mismo orden que normSet
            drop: e.drop ? (prev && prev.drop ? Object.assign({}, prev.drop) : S.blankDrop(e.target && e.target.reps)) : null,
            note: '', done: false,
          });
          e.done = false;
        });
        S.commit(); render();
        flash([...$view.querySelectorAll(`.ex[data-ex="${c.idxs[0]}"] .setw`)].pop());
        break;
      case 'complete-ex': {
        // Un doble toque marcaba y enseguida desmarcaba todo (el botón cambia en el mismo lugar).
        if (lastComplete.card === c.card && Date.now() - lastComplete.t < 800) break;
        lastComplete = { card: c.card, t: Date.now() };
        if (c.exs.every((e) => e.done)) {
          c.exs.forEach((e) => { e.sets.forEach((st) => { st.done = false; }); e.done = false; });
        } else {
          if (c.exs.some((e) => e.usesBar && e.bar == null)) { needBar(c.card); break; }
          const lines = c.exs.flatMap((e) => {
            const toMark = e.sets.filter((st) => !st.done && setValid(st));
            return [...noWeight(c.s, e, toMark), ...warnings(c.s, e, toMark)];
          });
          if (!okToMark(lines)) break;
          let skipped = 0;
          c.exs.forEach((e) => { e.sets.forEach((st) => { if (setValid(st)) st.done = true; else skipped++; }); syncEx(e); });
          if (skipped) { S.commit(); refreshCard(c.card, c.exs); needReps(c.card); break; }   // lleva a la primera sin reps
        }
        S.commit(); refreshCard(c.card, c.exs);
        if (c.exs.every((e) => e.done)) { haptic(18); restMark(c.s); }
        break;
      }
      case 'swap-ex':
        ui.swap = { sid: c.s.id, i: +btn.dataset.i }; render();
        { // Con sugerencias no se enfoca el campo: el teclado las taparía.
          const inp = document.querySelector('[data-swap]'), first = document.querySelector('.swap-alts button');
          if (first) { first.focus({ preventScroll: true }); first.closest('.swap-box').scrollIntoView({ block: 'start' }); }
          else if (inp) { inp.focus(); inp.scrollIntoView({ block: 'center' }); } }
        break;
      case 'swap-eq':
        ui.swap.eq = btn.dataset.eq; render();
        { const on = document.querySelector('.swap-box .chip.on'); if (on) on.focus({ preventScroll: true }); }
        break;
      case 'swap-pain':
        ui.swap.pain = ui.swap.pain === btn.dataset.zone ? '' : btn.dataset.zone; render();   // tocarla de nuevo la saca
        { const b = document.querySelector(`.swap-box [data-zone="${btn.dataset.zone}"]`); if (b) b.focus({ preventScroll: true }); }
        break;
      case 'swap-cancel': ui.swap = null; render(); break;
      case 'swap-go': {
        const inp = document.querySelector('[data-swap]');
        const name = btn.dataset.name || (inp ? inp.value.trim() : '');
        const { s } = c, i = ui.swap && ui.swap.sid === (s && s.id) ? ui.swap.i : -1;
        if (!name) { fieldErr(inp, 'Escribí el ejercicio nuevo'); break; }
        const snap = JSON.stringify(s.exercises);
        const ni = S.swapExercise(s, i, name), fold = new Map(ui.fold);
        if (ni < 0) { toast('Es el mismo ejercicio'); break; }
        const first = S.groupRuns(s.exercises).find((r) => r.includes(ni))[0];
        ui.fold.set(s.id + ':' + first, false);   // el nuevo queda abierto y a la vista
        ui.swap = null; render();
        document.querySelector(`.card.ex[data-ex="${first}"]`).scrollIntoView({ block: 'start' });
        toast(`Cambiado solo por hoy`, { label: 'Deshacer', fn: () => {
          if (currentSession() !== s) { toast('Ya no se puede deshacer'); return; }
          s.exercises = JSON.parse(snap); ui.fold = fold; S.commit(); render();
        } });
        break;
      }
      case 'finish': finishSession(); break;
      case 'discard':
        if (confirm('¿Descartar esta sesión? Se pierde lo cargado.')) { S.deleteSession(c.s.id); S.restClear(); toast('Sesión descartada'); render(); }
        break;
      case 'back': ui.editId = null; go('history'); break;

      /* --- historial --- */
      case 'share-start': ui.sel = new Set(); render(); break;
      case 'share-cancel': ui.sel = null; render(); break;
      case 'share-go': shareSessions(); break;
      case 'share-week': sendText(weekText()); break;
      case 'edit-session': {
        const sid = btn.closest('[data-sid]').dataset.sid;
        const s = S.find(S.state.sessions, sid);
        ui.editId = s.finished ? sid : null;   // las "en curso" se retoman directo
        go('train');
        break;
      }
      case 'del-session': {
        const s = S.find(S.state.sessions, btn.closest('[data-sid]').dataset.sid);
        if (s && confirm('¿Borrar esta sesión del historial? Si te arrepentís, tenés unos segundos para deshacerlo.')) {
          S.backup('borrar sesión');
          S.deleteSession(s.id); render();
          toast('Sesión borrada', { label: 'Deshacer', fn: () => {
            toast(S.reinsertSession(s) ? 'Sesión recuperada ✓' : 'Ya no se puede deshacer'); render();
          } });
        }
        break;
      }

      /* --- rutina --- */
      case 'add-day': S.addDay(); render(); break;
      case 'day-up': case 'day-down': S.moveDay(btn.closest('[data-day]').dataset.day, act === 'day-up' ? -1 : 1); render(); break;
      case 'del-day': {
        const d = S.find(S.state.routine.days, btn.closest('[data-day]').dataset.day);
        if (confirm(`¿Borrar "${d.name}" y sus ${d.exercises.length} ejercicios? El historial no se borra. Si te arrepentís, tenés unos segundos para deshacerlo.`)) {
          const index = S.state.routine.days.findIndex((x) => x.id === d.id);
          S.backup('borrar día');
          S.deleteDay(d.id); render();
          toast(`"${d.name}" borrado`, { label: 'Deshacer', fn: () => {
            toast(S.reinsertDay(d, index) ? 'Día recuperado ✓' : 'Ya no se puede deshacer'); render();
          } });
        }
        break;
      }
      case 'bw-save': {
        const kgEl = document.getElementById('bw-kg'), dEl = document.getElementById('bw-date');
        const kg = S.parseNum(kgEl.value);
        if (kg == null || Number.isNaN(kg) || kg <= 0 || kg >= 500) { fieldErr(kgEl, 'Cargá un peso válido, por ejemplo 78,5'); break; }
        if (!/^\d{4}-\d{2}-\d{2}$/.test(dEl.value)) { fieldErr(dEl, 'Elegí una fecha'); break; }
        S.setBodyweight(dEl.value, kg); toast('Peso guardado ✓'); render();
        flash(bwRow(dEl.value));
        break;
      }
      case 'bw-del': {
        const { date } = btn.dataset, old = S.bodyweightSeries().find((x) => x.date === date);
        S.deleteBodyweight(date); render();
        if (old) toast('Peso borrado', { label: 'Deshacer', fn: () => { S.setBodyweight(date, old.kg); render(); flash(bwRow(date)); } });
        break;
      }
      case 'muscle': {                               // ninguno → principal → secundario → ninguno
        const id = btn.closest('[data-id]').dataset.id;
        const ex = S.find(S.find(S.state.routine.days, btn.closest('[data-day]').dataset.day).exercises, id);
        const m = btn.dataset.m, cur = ex.muscles || { primary: [], secondary: [] };
        let p = cur.primary.filter((x) => x !== m), sec = cur.secondary.filter((x) => x !== m);
        if (cur.primary.includes(m)) sec.push(m); else if (!cur.secondary.includes(m)) p.push(m);
        const next = S.normMuscles({ primary: p, secondary: sec });
        delete ex.muscles;
        if (next) ex.muscles = next;                 // se guarda solo si hay alguno
        S.commit(); ui.open.add(id); ui.mopen.add(id); render();
        break;
      }
      case 'muscle-toggle': {
        const id = btn.closest('[data-id]').dataset.id;
        if (ui.mopen.has(id)) ui.mopen.delete(id); else ui.mopen.add(id);
        const ex = S.find(S.find(S.state.routine.days, btn.closest('[data-day]').dataset.day).exercises, id);
        btn.closest('[data-mbox]').innerHTML = muscleBox(ex);
        break;
      }
      case 'split-routine': {
        const el = document.getElementById('split-date');
        const date = el && el.value;
        if (!date) break;
        if (!confirm(`¿Las sesiones de antes del ${fmtShort(date)} son de tu rutina anterior?\n\nSe guarda una copia automática antes. Se puede ver en «Mis rutinas».`)) break;
        const r = S.splitRoutineAt(date);
        toast(r ? `Listo: ${r.before} sesión(es) quedaron con tu rutina anterior` : 'No hay sesiones antes de esa fecha');
        render();
        break;
      }
      case 'recover-routine-info': {
        const r = S.recoverRoutineInfo();
        toast(r ? `Listo: ${r.sessions} sesión(es) vuelven a saber su rutina${r.saved ? ` y volvieron ${r.saved} rutina(s) a «Mis rutinas»` : ''}` : 'No había nada para recuperar');
        render();
        break;
      }
      case 'recover-extras': {
        const n = S.recoverExtras();
        toast(n ? `Listo: ${n} sesión(es) vuelven a ser complemento` : 'No había nada para recuperar');
        render();
        break;
      }
      case 'muscle-back': {                          // reemplazar "Espalda" por la sugerencia de la base
        const id = btn.closest('[data-id]').dataset.id;
        const ex = S.find(S.find(S.state.routine.days, btn.closest('[data-day]').dataset.day).exercises, id);
        const rep = S.backReplacement(ex);
        if (rep) { S.backup('músculos'); ex.muscles = rep; S.commit(); ui.open.add(id); toast('Músculos actualizados ✓'); render(); }
        break;
      }
      case 'go-ex': {                                // desde el aviso: abre el ejercicio y baja hasta él
        ui.open.add(btn.dataset.id); ui.mopen.add(btn.dataset.id); render();
        const box = document.querySelector(`details.exe[data-id="${CSS.escape(btn.dataset.id)}"]`);
        if (box) setTimeout(() => box.scrollIntoView({ block: 'start' }), 0);
        break;
      }
      case 'muscle-back-all': {
        const todo = S.state.routine.days.flatMap((d) => d.exercises).filter((x) => S.backReplacement(x));
        if (!todo.length) break;
        if (!confirm(`¿Reemplazar "Espalda" en ${todo.length} ejercicio(s) por la sugerencia de la base?\n\nSe guarda una copia automática antes. Lo demás que cargaste no se toca.`)) break;
        S.backup('músculos');
        todo.forEach((x) => { x.muscles = S.backReplacement(x); });
        S.commit(); toast(`Listo: ${todo.length} ejercicio(s) actualizados ✓`); render();
        break;
      }
      case 'equip-ok': {                             // los de este aviso quedan como están
        const ok = new Set(S.getPref('equipOk') || []);
        S.equipmentGaps().forEach((g) => ok.add(S.exKey(g.ex.name)));
        S.setPref('equipOk', [...ok]); render();
        break;
      }
      case 'equip-fill-all': {                       // solo los que están sin barra ni bloques; no hace copia nueva
        const ok = S.getPref('equipOk') || [];
        const n = S.fillEquipment((ex) => !ok.includes(S.exKey(ex.name)));
        toast(n ? `Listo: ${n} ejercicio(s) con su barra o bloques ✓` : 'No había nada para recuperar'); render();
        break;
      }
      case 'muscle-fill-all': {                      // completa los que no tienen músculos; no toca los cargados
        S.backup('músculos');
        const n = S.fillMuscles(S.state.routine.days);
        if (n) S.commit();
        toast(n ? `Listo: ${n} ejercicio(s) con músculos ✓ — revisalos si querés` : 'No había nada para completar'); render();
        break;
      }
      case 'set-load': {
        const id = btn.closest('[data-id]').dataset.id;
        const ex = S.find(S.find(S.state.routine.days, btn.closest('[data-day]').dataset.day).exercises, id);
        ex.usesBar = btn.dataset.v === 'bar';                // barra y bloques son excluyentes
        ex.usesBricks = btn.dataset.v === 'bricks';
        S.commit(); ui.open.add(id); render();
        break;
      }
      case 'toggle-ss': {
        const id = btn.closest('[data-id]').dataset.id;
        const day = S.find(S.state.routine.days, btn.closest('[data-day]').dataset.day);
        const i = day.exercises.findIndex((x) => x.id === id), a = day.exercises[i], b = day.exercises[i + 1];
        const linked = a.group && b && a.group === b.group;
        if (!linked && !confirm(`¿Unir "${a.name}" y "${b.name}" en superserie?\n\nSe hacen alternados: una serie de cada uno, uno tras otro, y recién ahí se descansa.`)) break;
        S.toggleSuperset(day.id, id);
        ui.open.add(id); render();
        break;
      }
      case 'open-all': case 'close-all': {
        const day = S.find(S.state.routine.days, btn.closest('[data-day]').dataset.day);
        day.exercises.forEach((x) => (act === 'open-all' ? ui.open.add(x.id) : ui.open.delete(x.id)));
        render(); break;
      }
      case 'add-ex': {
        const ex = S.addExercise(btn.closest('[data-day]').dataset.day);
        ui.open.add(ex.id); render();
        break;
      }
      case 'ex-up': case 'ex-down':
        S.moveExercise(btn.closest('[data-day]').dataset.day, btn.closest('[data-id]').dataset.id, act === 'ex-up' ? -1 : 1);
        render();
        break;
      case 'move-day': {
        const dayId = btn.closest('[data-day]').dataset.day, id = btn.closest('[data-id]').dataset.id;
        const ex = S.find(S.find(S.state.routine.days, dayId).exercises, id);
        const to = await choose(`Mover "${ex.name}"`, 'Pasa al final del día que elijas, con su nombre, series y notas. El historial no se toca.', [
          ...S.state.routine.days.filter((d) => d.id !== dayId).map((d) => ({ label: d.name, value: d.id })),
          { label: 'Cancelar', value: null }]);
        if (to && S.moveExerciseToDay(dayId, id, to)) { ui.open.add(id); toast('Ejercicio movido'); render(); flash(byId(id)); }
        break;
      }
      case 'join-ex': {
        const cur = S.exerciseNames().find((n) => n.key === ui.progKey);
        const others = S.exerciseNames().filter((n) => n.key !== ui.progKey);
        if (!cur || !others.length) { toast('No hay otro ejercicio para unir'); break; }
        const pick = await choose(`Unir con "${cur.name}"`,
          esc('Elegí el ejercicio que es el MISMO pero quedó con otro nombre. Su historial se va a ver junto con el de este. Tus sesiones no se modifican y lo podés separar después.'),
          [...others.map((n) => ({ label: n.name, value: n.key })), { label: 'Cancelar', value: null }]);
        if (pick && S.joinExercises(pick, ui.progKey)) { toast('Ejercicios unidos'); render(); }
        break;
      }
      case 'split-ex':
        if (S.splitExercise(btn.dataset.key)) { toast('Ejercicios separados'); render(); }
        break;
      case 'del-ex': {
        const dayId = btn.closest('[data-day]').dataset.day, id = btn.closest('[data-id]').dataset.id;
        const ex = S.find(S.find(S.state.routine.days, dayId).exercises, id);
        const day = S.find(S.state.routine.days, dayId), index = day.exercises.findIndex((x) => x.id === id);
        S.backup('borrar ejercicio');
        S.deleteExercise(dayId, id); render();
        toast(`"${ex.name}" borrado`, { label: 'Deshacer', fn: () => {
          toast(S.reinsertExercise(dayId, ex, index) ? 'Ejercicio recuperado ✓' : 'Ya no se puede deshacer'); render(); flash(byId(id));
        } });
        break;
      }

      /* --- cuenta --- */
      case 'login':
        btn.disabled = true;
        try { await Cloud.signIn(); } catch (err) {
          const box = document.getElementById('login-err');
          if (box) box.textContent = loginErrorText(err); else alert(loginErrorText(err));
        }
        btn.disabled = false;
        break;
      case 'skip-login': Cloud.deniedEmail = ''; Cloud.skip(); break;
      case 'logout': {
        const pending = Cloud.status === 'syncing' || Cloud.status === 'offline';
        const msg = Cloud.status === 'error'
          ? 'La nube está dando error: puede que tus últimos cambios no se hayan subido. Quedan guardados en este dispositivo. ¿Cerrar sesión?'
          : pending
            ? 'Hay cambios que todavía no se subieron a la nube. Si cerrás sesión ahora se conservan en este dispositivo y se suben la próxima vez que entres. ¿Cerrar sesión?'
            : '¿Cerrar sesión? Tus datos quedan guardados en la nube.';
        if (confirm(msg)) await Cloud.signOut();
        break;
      }

      /* --- datos --- */
      case 'help-reset': S.resetHelp(); ui.helpOpen.clear(); toast(S.opt('help') ? 'Las ayudas vuelven a verse' : 'Listo. Para verlas, prendé "Ayudas y explicaciones"'); render(); break;
      case 'tour': runTour(); break;
      case 'go-tab': go(btn.dataset.to); break;
      case 'tour-skip': S.setPref('tour', 1); render(); break;
      case 'palette': S.setPref('palette', btn.dataset.id); applyPalette(); render(); break;
      case 'help-ok': S.setPref('help.' + btn.dataset.help, 1); ui.helpOpen.delete(btn.dataset.help); render(); break;
      case 'help-show': ui.helpOpen.add(btn.dataset.help); render(); break;
      case 'export-json':
        download(`rutina-gym-backup-${S.todayStr()}.json`, S.exportJSON(), 'application/json');
        S.markExported(); toast('Backup descargado'); if (ui.tab === 'history') render();
        break;
      case 'export-csv': download(`historial-gym-${S.todayStr()}.csv`, S.exportCSV(), 'text/csv;charset=utf-8'); toast('CSV descargado'); break;
      case 'prog-sec': {
        const from = btn.parentElement.style.getPropertyValue('--i');
        ui.progSec = btn.dataset.sec; S.setPref('progSec', ui.progSec); render(); $view.scrollTop = 0;
        const seg = $view.querySelector('.seg'), to = seg.style.getPropertyValue('--i');   // la pastilla sale de donde estaba
        seg.classList.add('still'); seg.style.setProperty('--i', from); void getComputedStyle(seg, '::before').transform;
        seg.classList.remove('still'); seg.style.setProperty('--i', to);
        break;
      }
      case 'import-json': document.getElementById('file').click(); break;
      case 'restore-backup': {
        if (confirm(`¿Volver a cómo estaba la app: ${btn.dataset.label.toLowerCase()}?\n\nLo que cargaste después de esa fecha se borra, también en tus otros dispositivos. Antes queda guardada una copia de lo de ahora en este teléfono.`)) {
          if (S.restoreBackup(Number(btn.dataset.at))) { toast('Listo ✓'); go('history'); } else alert('No se pudo volver a esa fecha.');
        }
        break;
      }
      case 'app-update': location.reload(); break;
      case 'restore-daily': {
        if (confirm(`¿Volver a cómo estaba la app: ${btn.dataset.label.toLowerCase()}?\n\nLo que cargaste después de esa fecha se borra, también en tus otros dispositivos. Antes queda guardada una copia de lo de ahora en este teléfono.`)) {
          if (S.restoreDaily(Number(btn.dataset.at))) { toast('Listo ✓'); go('history'); } else alert('No se pudo volver a esa fecha.');
        }
        break;
      }
      case 'restore-cloud': {
        if (!confirm(`¿Volver a cómo estaba la app: ${btn.dataset.label.toLowerCase()}?\n\nLo que cargaste después de esa fecha se borra, también en tus otros dispositivos. Antes queda guardada una copia de lo de ahora en este teléfono.`)) break;
        const label = btn.innerHTML;
        btn.disabled = true; btn.textContent = 'Trayendo la copia…';
        Cloud.restoreBackup(btn.dataset.id).finally(() => { btn.disabled = false; btn.innerHTML = label; }).then((ok) => { if (ok) { toast('Listo ✓'); go('history'); } else alert('No se pudo volver a esa fecha.'); },
          () => alert('No se pudo leer esa copia de la nube.'));
        break;
      }
      case 'import-routine-file': document.getElementById('file-routine').click(); break;
      case 'toggle-paste': ui.pasteOpen = !ui.pasteOpen; render(); break;
      case 'copy-ai-prompt': copyText(aiPromptNew(), 'Instrucciones copiadas. Pegalas en tu IA y adjuntá tu rutina.'); break;
      case 'apply-paste': applyRoutineText(document.getElementById('paste-json').value); break;
      case 'use-routine': {
        const r = S.savedRoutines().find((x) => x.id === btn.dataset.id);
        if (r && confirm(`¿Usar esta rutina?\n\n${routineLabel(r)}\n\nLa de ahora queda guardada en "Mis rutinas". El historial no se modifica.`)) {
          if (S.useSavedRoutine(r.id)) { toast('Rutina cambiada ✓ — la otra quedó en Mis rutinas'); go('routine'); }
        }
        break;
      }
      case 'del-routine': {
        const r = S.savedRoutines().find((x) => x.id === btn.dataset.id);
        if (r && confirm(`¿Borrar esta rutina guardada?\n\n${routineLabel(r)}\n\nEl historial no se modifica. Queda una copia automática en Datos.`)) {
          S.deleteSavedRoutine(r.id); toast('Rutina borrada'); render();
        }
        break;
      }
      case 'reset-routine':
        if (confirm('¿Reemplazar tu rutina actual por la de ejemplo? El historial se conserva y la de ahora queda en Opciones → Mis rutinas.')) {
          try { await S.resetRoutine(); toast('Rutina de ejemplo cargada'); render(); } catch (err) { alert(err.message); }
        }
        break;
    }
  });

  /* Escritura en inputs: valida y guarda sin redibujar (así no se pierde el foco). */
  $view.addEventListener('input', (e) => {
    const el = e.target;

    // Sesión: peso / reps de una serie
    if (['weight', 'side', 'bricks', 'dweight', 'dside', 'dbricks'].includes(el.dataset.f)) {
      const c = ctx(el), { st, ex } = c;
      if (!st) return;
      const v = isThousands(el.value) ? NaN : S.parseNum(el.value);
      el.classList.toggle('invalid', Number.isNaN(v));
      if (Number.isNaN(v)) return;                 // no guarda valores inválidos
      const oldV = fieldVal(st, ex, el.dataset.f);
      setWeight(st, ex, el.dataset.f, v); S.commit(); updateTot(el, st, ex);
      if (st.done) refreshStall(c.card);
      trackChange(el, c, el.dataset.f, oldV, v);
      return;
    }
    if (el.dataset.f === 'bar') {                  // "otra" barra: se aplica al salir del campo
      const v = S.parseNum(el.value);
      el.classList.toggle('invalid', Number.isNaN(v));
      return;
    }
    if (el.dataset.f === 'rir') {                  // repeticiones en reserva: entero de 0 a 10, opcional
      const { st } = ctx(el);
      if (!st) return;
      let v = S.parseNum(el.value);
      if (v != null && !Number.isNaN(v) && (!Number.isInteger(v) || v > 10)) v = NaN;
      el.classList.toggle('invalid', Number.isNaN(v));
      if (!Number.isNaN(v)) S.setSetRir(st, v);
      return;
    }
    if (el.dataset.f === 'reps') {
      const c = ctx(el), { st } = c;
      if (!st) return;
      let v = S.parseNum(el.value);
      if (!Number.isNaN(v) && v != null && !Number.isInteger(v)) v = NaN;
      el.classList.toggle('invalid', Number.isNaN(v));
      if (Number.isNaN(v)) return;
      const oldV = st.reps ?? null;
      st.reps = v;
      if (st.done && !(v > 0)) { st.done = false; c.exs.forEach(syncEx); refreshCard(c.card, c.exs); }   // sin reps no cuenta como hecha
      S.commit();
      if (st.done) refreshStall(c.card);
      trackChange(el, c, 'reps', oldV, v);
      return;
    }

    // Sesión: peso / reps de la parte drop de una serie
    if (el.dataset.f === 'dreps') {
      const c = ctx(el), { st, ex } = c;
      if (!st) return;
      let v = S.parseNum(el.value);
      if (!Number.isNaN(v) && v != null && !Number.isInteger(v)) v = NaN;
      el.classList.toggle('invalid', Number.isNaN(v));
      if (Number.isNaN(v)) return;
      const oldV = fieldVal(st, ex, 'dreps');
      st.drop = st.drop || S.blankDrop(ex.target && ex.target.reps);
      st.drop.reps = v; S.commit();
      trackChange(el, c, 'dreps', oldV, v);
      return;
    }

    // Rutina: nombre del día
    if (el.dataset.df === 'name') {
      const d = S.find(S.state.routine.days, el.closest('[data-day]').dataset.day);
      el.classList.toggle('invalid', !el.value.trim());
      if (el.value.trim()) { d.name = el.value.trim(); S.commit(); }
      return;
    }

    // Rutina: campos de un ejercicio
    if (el.dataset.rf) {
      const day = S.find(S.state.routine.days, el.closest('[data-day]').dataset.day);
      const box = el.closest('[data-id]');
      const ex = S.find(day.exercises, box.dataset.id);
      const f = el.dataset.rf;
      let ok = true;
      if (f === 'name') { ok = el.value.trim() !== ''; if (ok) ex.name = el.value.trim(); }
      else if (f === 'sets') { const n = Number(el.value); ok = Number.isInteger(n) && n >= 1 && n <= 20; if (ok) ex.sets = n; }
      else if (f === 'reps') { ex.reps = el.value; }
      else if (f === 'targetWeight') { const v = S.parseNum(el.value); ok = !Number.isNaN(v); if (ok) ex.targetWeight = v; }

      else if (f === 'notes') {
        ex.notes = el.value;
        const rev = isRevisar(ex.notes);
        el.classList.toggle('revisar-box', rev); box.classList.toggle('revisar-box', rev);
      }
      el.classList.toggle('invalid', !ok);
      if (ok) {
        S.commit();
        box.querySelector('[data-sum="name"]').textContent = ex.name;
        box.querySelector('[data-sum="info"]').textContent = exInfo(ex);
      }
    }
  });

  /* Al salir de un campo inválido, vuelve al último valor guardado. */
  /* Eligiendo sesiones para mandar: tocar en cualquier parte de la tarjeta la marca. */
  $view.addEventListener('click', (e) => {
    const card = ui.sel && e.target.closest('article[data-sid]');
    if (card && !e.target.closest('.pick')) card.querySelector('input[data-pick]').click();
  });

  $view.addEventListener('change', (e) => {
    const el = e.target;
    if (el.matches && el.matches('input[data-pick]')) {
      const id = el.closest('[data-sid]').dataset.sid;
      el.checked ? ui.sel.add(id) : ui.sel.delete(id);
      render(); return;
    }
    if (el.dataset.f === 'rpe') {
      const { ex } = ctx(el);
      if (ex) S.setExRpe(ex, el.value === '' ? null : Number(el.value));
      return;
    }
    if (el.dataset.opt) {
      S.setOpt(el.dataset.opt, el.checked); render();
      const sw = $view.querySelector(`[data-opt="${el.dataset.opt}"]`);   // se redibujó: la perilla se desliza igual
      if (sw) { sw.classList.add('still'); sw.checked = !el.checked; void getComputedStyle(sw, '::after').transform; sw.classList.remove('still'); sw.checked = el.checked; }
      return;
    }
    if (el.dataset.f === 'date') {
      const s = currentSession();
      if (s && el.value) { s.date = el.value; S.commit(); }
      return;
    }
    if (el.dataset.f === 'deload') {
      const s = currentSession();
      if (s) { S.setSessionDeload(s, el.checked); toast(el.checked ? 'Descarga: no cuenta para subir de peso' : 'Vuelve a contar para la progresión'); render(); }
      return;
    }
    if (el.dataset.f === 'extra') {
      const s = currentSession();
      if (s) {
        const pend = S.setSessionExtra(s, el.checked);
        toast(!el.checked ? 'Vuelve a contar como día del ciclo'
          : pend ? `Quedaron los ${pend.length} ejercicio(s) pendientes. No cuenta como día del ciclo`
          : 'Esta sesión no cuenta como día del ciclo');
        if (pend) render();
      }
      return;
    }
    if (el.dataset.f === 'prog') { ui.progKey = el.value; S.setPref('progKey', el.value); render(); return; }
    if (el.dataset.f === 'progday') { ui.progDay = el.value; render(); return; }
    if (el.dataset.f === 'progweek') { ui.progWeek = el.value; render(); return; }
    if (el.dataset.f === 'comment') {                // se guarda al salir del campo
      if (S.setExerciseComment(el.dataset.name, el.value)) toast('Comentario guardado');
      return;
    }
    if (el.dataset.f === 'bar') {
      const { ex } = ctx(el);
      const v = S.parseNum(el.value);
      if (ex && v != null && !Number.isNaN(v)) S.setSessionBar(ex, v);
      else if (Number.isNaN(v)) toast('Peso de barra no válido');
      render();
      return;
    }
    if (el.id === 'file') { importFile(el.files[0]); el.value = ''; return; }
    if (el.id === 'file-routine') {
      const f = el.files[0]; el.value = '';
      if (f) f.text().then(applyRoutineText);
      return;
    }
    if (el.dataset.rf === 'name' && !el.classList.contains('invalid')) {   // nombre repetido: comparten historial
      const id = el.closest('[data-id]').dataset.id, key = S.normName(el.value);
      const dup = S.state.routine.days.find((d) => d.exercises.some((x) => x.id !== id && S.normName(x.name) === key));
      const day = S.find(S.state.routine.days, el.closest('[data-day]').dataset.day), ex = S.find(day.exercises, id), box = el.closest('[data-id]');
      // Sin músculos, o con otro nombre que al abrir el campo: se propone lo de la base. "Deshacer" devuelve lo anterior.
      const renamed = S.normName(el.defaultValue) !== key;
      if (!ex.muscles || renamed) {
        const sug = S.suggestMuscles(ex.name), prev = ex.muscles;
        if (sug) {
          ex.muscles = { primary: sug.primary, secondary: sug.secondary };
          S.commit();
          box.querySelector('[data-mbox]').innerHTML = muscleBox(ex);
          if (!dup) toast('Músculos sugeridos: ' + muscleText(ex), { label: prev ? 'Deshacer' : 'Quitar', fn: () => {
            if (prev) ex.muscles = prev; else delete ex.muscles;
            S.commit(); box.querySelector('[data-mbox]').innerHTML = muscleBox(ex);
          } });
        }
      }
      el.defaultValue = el.value;
      if (dup) toast(`Ya existe "${el.value.trim()}" en ${dup.name}: van a compartir historial y pesos`);
      return;
    }
    if (el.classList.contains('invalid')) {
      const why = isThousands(el.value) ? 'Para decimales usá coma (ej.: 2,5)'
        : el.dataset.f === 'rir' ? 'RIR va de 0 a 10, sin decimales'
        : ['reps', 'dreps'].includes(el.dataset.f) ? 'Las reps van sin decimales'
        : 'Valor no válido';
      toast(why + ': se restauró el anterior');
      const { st, ex } = ctx(el);
      if (st && ['weight', 'side', 'bricks', 'reps', 'dweight', 'dside', 'dbricks', 'dreps', 'rir'].includes(el.dataset.f)) {
        const d = st.drop || {};
        el.value = {
          weight: fmt(st.weight), side: fmt(S.sideOf(st, ex.bar)), bricks: fmt(S.bricksOf(st)), reps: st.reps ?? '',
          dweight: fmt(d.weight), dside: fmt(S.sideOf(d, ex.bar)), dbricks: fmt(S.bricksOf(d)), dreps: d.reps ?? '',
          rir: st.rir ?? '',
        }[el.dataset.f];
        el.classList.remove('invalid');
      } else render();
    }
  });

  /* Al tocar peso o reps se selecciona todo el contenido: se escribe encima, sin borrar antes.
     (El teclado numérico ya se abre solo por inputmode="decimal"/"numeric".) */
  $view.addEventListener('focusin', (e) => {
    const el = e.target;
    if (el.matches && el.matches('.setw input[data-f], input[data-rf]')) {
      el.dataset.justFocused = '1';
      setTimeout(() => { try { el.select(); el.setSelectionRange(0, 99); } catch (err) { /* nada */ } }, 0);
    }
  });
  /* En el editor de Rutina, Enter pasa al campo siguiente (nombre → series → reps → peso → notas). */
  $view.addEventListener('keydown', (e) => {
    const el = e.target;
    if (e.key === 'Enter' && el.matches && el.matches('input[data-swap]')) {   // Enter en "Cambiar ejercicio" = Cambiar
      e.preventDefault(); el.closest('.swap-box').querySelector('[data-act="swap-go"]:not([data-name])').click(); return;
    }
    if (e.key !== 'Enter' || !el.matches || !el.matches('input[data-rf]')) return;
    const fields = [...el.closest('details.exe').querySelectorAll('[data-rf]')];
    const next = fields[fields.indexOf(el) + 1];
    if (!next) return;
    e.preventDefault();
    next.focus();
  });
  /* El "soltar" del mismo toque que dio el foco movía el cursor y deshacía la selección
     (lo nuevo se mezclaba con lo viejo: "10" → "18.50"). */
  $view.addEventListener('mouseup', (e) => {
    const el = e.target;
    if (el.dataset && el.dataset.justFocused) { e.preventDefault(); delete el.dataset.justFocused; }
  });

  /* Recuerda qué ejercicios del editor están desplegados (el evento "toggle" no burbujea). */
  document.addEventListener('toggle', (e) => {
    const d = e.target;
    if (d.matches && d.matches('details[data-id]')) d.open ? ui.open.add(d.dataset.id) : ui.open.delete(d.dataset.id);
  }, true);

  /* ---------- arranque ---------- */

  let resizeTimer;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => { if (ui.tab === 'progress' && !gated()) drawSvgCharts(); }, 200);
  });

  S.onSaveError = () => toast('⚠ No se pudo guardar (almacenamiento lleno o bloqueado)');

  /* ---------- la app abierta en otra pestaña o ventana ----------
     Guarda una sola a la vez (ver store.js). La que queda en pausa se tapa con un aviso; al
     volver a ella o tocar "Seguir en esta", recarga lo más reciente y pasa a ser la que guarda. */
  function showTabWall() {
    if (document.getElementById('tabwall')) return;
    const w = document.createElement('div');
    w.id = 'tabwall';
    w.className = 'sheet-bg';
    w.innerHTML = `
      <div class="sheet" role="dialog" aria-modal="true" aria-labelledby="tabwall-t">
        <h2 id="tabwall-t">La app está abierta en otra pestaña o ventana</h2>
        <p class="muted">Para no pisar tus datos, se guarda en una sola a la vez. Si seguís acá, se cargan los datos más recientes.</p>
        <div class="stack"><button class="primary block" data-act="tab-claim">Seguir en esta</button></div>
      </div>`;
    w.addEventListener('click', (e) => { if (e.target.closest('[data-act="tab-claim"]')) resumeHere(); });
    closeTabWall = modal(w);
  }
  let closeTabWall = null;
  function resumeHere() {
    if (!S.state) return;                        // todavía arrancando
    const reloaded = S.claimTab();
    if (document.getElementById('tabwall')) closeTabWall();
    // Cambió el día mientras la app seguía abierta: se redibuja para que aparezca el aviso de sesión de otro día.
    if (!reloaded) { if (shownDay !== S.todayStr() && !typing()) render(); return; }
    if (window.Cloud && Cloud.resume) Cloud.resume();
    if (ui.editId && !S.find(S.state.sessions, ui.editId)) ui.editId = null;
    render();
    toast('Datos actualizados con los de la otra pestaña');
  }
  S.onInactive = showTabWall;
  // iOS ignora user-scalable=no: se frena el pellizco a mano.
  document.addEventListener('gesturestart', (e) => e.preventDefault());
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { resumeHere(); restSync(); } });
  window.addEventListener('focus', resumeHere);
  // Al volver con «Atrás», Safari revive la página congelada pero con Firestore ya apagado: solo recargar lo recupera.
  window.addEventListener('pageshow', (e) => { if (e.persisted) location.reload(); });

  /* Datos nuevos de la nube (ej.: cargaste algo desde otro dispositivo). Si estás
     escribiendo en un campo se espera a que termines para no cortarte la edición. */
  let renderPending = false;
  const typing = () => {
    const a = document.activeElement;
    return !!(a && $view.contains(a) && a.matches('input, textarea, select'));
  };
  /* iOS: al cerrar el teclado Safari a veces deja la barra fija donde estaba el borde del teclado.
     Mientras se escribe la barra se esconde (encima del teclado no sirve); se vuelve a mostrar recién
     cuando el teclado terminó de cerrarse, y además la página en sí no se desliza (styles.css), y al cerrar se vuelve a su lugar. */
  const editing = () => { const a = document.activeElement; return !!(a && a.matches && a.matches('input:not([type=checkbox]):not([type=radio]):not([type=date]):not([type=file]), textarea')); };   // solo lo que abre teclado
  let kbTimer = 0;
  /* Con el teclado abierto, el teléfono corre la parte visible sin mover lo fijo arriba: el contador de
     series quedaba fuera de la pantalla. Se baja lo mismo que se corrió. */
  const stickTop = () => {
    const v = window.visualViewport, on = v && document.body.classList.contains('kb');
    document.documentElement.style.setProperty('--vvt', (on ? Math.max(0, v.offsetTop) : 0) + 'px');
  };
  const kbClosed = () => {
    clearTimeout(kbTimer);
    if (!document.body.classList.contains('kb') || editing()) return;
    document.body.classList.remove('kb');
    stickTop();
    // Si iOS corrió la página para mostrar el campo, vuelve a su lugar.
    requestAnimationFrame(() => window.scrollTo(0, 0));
  };
  document.addEventListener('focusin', () => { if (editing()) { document.body.classList.add('kb'); stickTop(); } });
  // Respaldo por si el alto no cambia (teclado físico, Android sin redimensionar): al salir del campo.
  const kbLater = () => { clearTimeout(kbTimer); kbTimer = setTimeout(kbClosed, 700); };
  document.addEventListener('focusout', kbLater);
  // Si un redibujo borra el campo activo, el navegador no avisa con focusout y la barra quedaba escondida.
  new MutationObserver(() => { if (document.body.classList.contains('kb') && !editing()) kbLater(); })
    .observe(document.body, { childList: true, subtree: true });
  if (window.visualViewport) {
    visualViewport.addEventListener('resize', () => {
      if (visualViewport.height > window.innerHeight - 60) kbClosed();
      stickTop();
    });
    visualViewport.addEventListener('scroll', stickTop);
  }

  /* Girar el teléfono: iOS puede dejar la página o el visualViewport corridos y la barra de series queda
     detrás del notch. Al terminar de girar se vuelve todo a su lugar (sin teclado abierto). */
  const afterRotate = () => setTimeout(() => {
    if (editing()) return;
    document.documentElement.style.setProperty('--vvt', '0px');
    window.scrollTo(0, 0);
    document.body.classList.remove('kb');
    const bar = document.querySelector('.sess-bar');
    if (bar) { bar.style.position = 'relative'; void bar.offsetHeight; bar.style.position = ''; }   // obliga a recalcular el sticky
    stickTop();
  }, 350);
  window.addEventListener('orientationchange', afterRotate);
  if (screen.orientation) screen.orientation.addEventListener('change', afterRotate);

  $view.addEventListener('focusout', () => {
    if (!renderPending) return;
    setTimeout(() => { if (!typing()) { renderPending = false; render(); } }, 350);
  });

  if (window.Cloud) {
    let shownDenied = '';
    Cloud.onChange = () => {
      // Cambió el login o el estado: solo se redibuja si cambió algo visible importante
      // (incluido el aviso de cuenta no habilitada, que aparece en la pantalla de inicio).
      const deniedChanged = Cloud.deniedEmail !== shownDenied;
      shownDenied = Cloud.deniedEmail;
      if (deniedChanged || (Cloud.slow && !painted) || gated() !== document.body.classList.contains('gate') || ui.tab === 'data') {
        if (typing()) renderPending = true; else render();
      } else updateSyncBadge();
    };
    Cloud.onRemote = () => { if (typing()) renderPending = true; else render(); };
  }

  let painted = false;   // ya se mostraron los datos sin esperar a la nube
  S.init()
    .then(() => {
      const ready = window.Cloud ? Cloud.init() : null;
      if (window.Cloud && Cloud.checking && Cloud.remembered()) { painted = true; render(); }
      return ready;
    })
    .then(() => { S.dailyBackup(); })
    .then(() => { if (!painted) render(); else if (window.Cloud) Cloud.onChange(); })
    .catch((err) => {
      $view.innerHTML = `<p class="empty">Error al iniciar: ${esc(err.message)}</p>`;
    });

  if (SW) {
    SW.register('sw.js').catch(() => { /* sin offline, pero la app sigue */ });
  }
})();
