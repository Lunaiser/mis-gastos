/* Mis Gastos · interfaz. Los datos vienen de la copia local (snapshot + cola) y se sincronizan con Sync. */
'use strict';
(() => {
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pad = n => String(n).padStart(2, '0');
const now = new Date(), CY = now.getFullYear(), CM = now.getMonth() + 1, CYM = CY * 100 + CM;
// mes seleccionado con las flechas (compartido entre Gastos, Ingresos y Visual)
let SY = CY, SM = CM, SYM = CYM, DIM = new Date(CY, CM, 0).getDate();
const today = () => { const t = new Date(); return `${t.getFullYear()}-${pad(t.getMonth() + 1)}-${pad(t.getDate())}`; };
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const ymLbl = ym => ym ? MESES[ym % 100 - 1] + ' ' + Math.floor(ym / 100) : '';
const ymStr = ym => `${Math.floor(ym / 100)}-${pad(ym % 100)}`;
const pYM = s => { const m = String(s || '').match(/^(\d{4})-(\d{1,2})/); return m && +m[2] >= 1 && +m[2] <= 12 ? (+m[1]) * 100 + (+m[2]) : null; };
const fmtQ = n => (n < 0 ? '-' : '') + 'Q' + Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const num = s => { const v = parseFloat(String(s ?? '').replace(/[^0-9.\-]/g, '')); return isFinite(v) ? v : 0; };
const pDate = s => { const m = String(s || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? { y: +m[1], m: +m[2], d: +m[3] } : null; };
const isoF = f => `${f.y}-${pad(f.m)}-${pad(f.d)}`;
const hora = t => { const d = new Date(t); return `${d.getHours()}:${pad(d.getMinutes())}`; };
const fail = m => { throw { code: '_msg', m }; };
const errMsg = e => e && e.code === '_msg' ? e.m : textoError(e);

let snap = null, cola = [], loaded = false;
let recs = [], sub = 'n', isub = 'f', mode = 'g', cfg = { cats: [], tipo: {}, subs: {}, pagos: [], catSlots: [], color: {} }, rows = [], incs = [], queue = [], busy = false, editing = null;

function msg(t, err) { const m = $('msg'); m.textContent = t || ''; m.className = err ? 'err' : ''; }
function imsg(t, err) { const m = $('incMsg'); m.textContent = t || ''; m.className = err ? 'err' : ''; }
function rmsg(t, err) { const m = $('recMsg'); m.textContent = t || ''; m.className = err ? 'err' : ''; }
function emsg(t, err) { const m = $('edMsg'); m.textContent = t || ''; m.className = err ? 'err' : ''; }

// ------------------------------------------------------------ datos locales
function rebuild() {
  const s = snap || { categorias: [], metodos: [], registro: [], fijos: [], recurrentes: [] };
  cfg = { cats: [], tipo: {}, subs: {}, pagos: [], catSlots: [], color: {} };
  (s.categorias || []).forEach(c => {
    cfg.catSlots.push(c.nombre || '');
    if (c.nombre) { cfg.cats.push(c.nombre); cfg.tipo[c.nombre] = c.tipo; if (c.color) cfg.color[c.nombre] = c.color; cfg.subs[c.nombre] = (c.subs || []).filter(Boolean); }
  });
  cfg.pagos = (s.metodos || []).filter(Boolean);
  // n = orden en que se capturó (la hoja guarda en orden de llegada); sirve para mostrar lo más reciente primero
  const byId = new Map();
  rows = (s.registro || []).map((r, i) => { const x = { id: r.id, n: i, f: pDate(r.fecha), cat: r.cat, sub: r.sub, desc: r.desc, monto: r.monto, met: r.met, not: r.notas, tipo: r.tipo }; byId.set(r.id, x); return x; }).filter(r => r.f);
  let n = rows.length;
  cola.forEach(o => {
    if (o.estado === 'enviado' && byId.has(o.id)) return; // ya está en la copia
    const d = o.data || {}, op = o.operacion || 'crear', ex = byId.get(o.id);
    const marca = { pend: true, est: o.estado, err: o.error };
    if (op === 'borrar') { if (ex) ex.oculto = true; return; }
    const datos = { f: pDate(d.fecha), cat: d.cat, sub: d.sub, desc: d.desc, monto: d.monto, met: d.met, not: d.notas, tipo: cfg.tipo[d.cat] || '' };
    if (ex) { Object.assign(ex, datos, marca); return; }
    if (op === 'crear') { const x = Object.assign({ id: o.id, n: n++ }, datos, marca); byId.set(o.id, x); rows.push(x); }
  });
  rows = rows.filter(r => r.f && !r.oculto);
  incs = (s.fijos || []).slice();
  recs = (s.recurrentes || []).slice();
}
async function refresh() {
  try { cola = await DB.cola(); snap = (await DB.get('snapshot')) || null; } catch (e) { console.error(e); }
  rebuild(); loaded = !!snap; renderAll();
}
function renderAll() {
  if (loaded) { fillCats(true); opts($('fMet'), cfg.pagos, true, true); }
  render(); renderInc(); renderRec();
  if (!$('hist').hidden) renderHist();
  if (!$('ed').hidden) renderEd();
  if (mode === 'v') drawVis();
  renderStatus();
}
// guarda un movimiento nuevo en el teléfono y pide sincronizar
async function crearMov(data) {
  const t = Date.now();
  await DB.put({ id: uuid(), creadoEn: t, actualizadoEn: t, estado: 'pendiente', operacion: 'crear', data, intentos: 0, error: null });
  await refresh();
  if (navigator.onLine) Sync.ahora();
}
// editar o borrar un movimiento: se aplica al instante en el teléfono y se sube después (el cambio más reciente gana)
async function cambiarMov(id, operacion, data) {
  const t = Date.now(), c = (await DB.cola()).find(o => o.id === id);
  if (c && c.operacion === 'crear' && c.estado !== 'enviado') {
    // aún no llega a la hoja: si no está viajando, basta con cambiarlo o quitarlo de la cola
    if (operacion === 'borrar' && !Sync.estado.subiendo) await DB.del(id);
    else { if (operacion === 'borrar') c.operacion = 'borrar'; else c.data = data; c.actualizadoEn = t; c.estado = 'pendiente'; c.error = null; await DB.put(c); }
  } else {
    await DB.put({ id, creadoEn: c ? c.creadoEn : t, actualizadoEn: t, estado: 'pendiente', operacion, data: data || null, intentos: 0, error: null });
  }
  await refresh();
  if (navigator.onLine) Sync.ahora();
}
// acciones que requieren conexión (ingresos fijos, recurrentes y listas)
async function enLinea(body) {
  if (!navigator.onLine) fail('Necesitas conexión para esto. Sin internet puedes agregar, editar y borrar gastos e ingresos extra.');
  const r = await API.post(body);
  await Sync.ahora();
  return r;
}
const colaItem = id => cola.find(o => o.id === id && o.estado !== 'enviado');

// ------------------------------------------------------------ estado de sincronización
// Punto amarillo con estela que recorre el contorno de las pestañas
const Cometa = (() => {
  const NS = 'http://www.w3.org/2000/svg', svg = $('cometa'), box = $('ring');
  const capas = [['var(--line)', 100, 1], ['#6f6a66', 30, .55], ['#9a8a62', 20, .75], ['#d6a93c', 11, .9], ['#ffc83d', 5, 1]];
  const rects = capas.map(([col, l, o], i) => {
    const r = document.createElementNS(NS, 'rect');
    [['x', 1], ['y', 1], ['rx', 12.5], ['fill', 'none'], ['stroke-width', 2], ['stroke-opacity', o], ['pathLength', 100], ['stroke-linecap', 'round']].forEach(([k, v]) => r.setAttribute(k, v));
    r.style.stroke = col;
    if (i) { r.setAttribute('stroke-dasharray', `${l} ${100 - l}`); r.dataset.l = l; }
    svg.appendChild(r); return r;
  });
  const quieto = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  function medir() { const w = box.clientWidth, h = box.clientHeight; rects.forEach(r => { r.setAttribute('width', Math.max(0, w - 2)); r.setAttribute('height', Math.max(0, h - 2)); }); }
  medir(); if (window.ResizeObserver) new ResizeObserver(medir).observe(box); else window.addEventListener('resize', medir);
  let on = false, t0 = 0;
  function cuadro(t) { if (!on) return; const p = ((t - t0) / 1800) % 1 * 100; rects.forEach((r, i) => { if (i) r.setAttribute('stroke-dashoffset', (+r.dataset.l) - p); }); requestAnimationFrame(cuadro); }
  return { activo(v) { if (v === on) return; on = v; if (v) { medir(); if (quieto) { rects.forEach((r, i) => { if (i) r.setAttribute('stroke-dashoffset', r.dataset.l); }); } else { t0 = performance.now(); requestAnimationFrame(cuadro); } } } };
})();
function renderStatus() {
  const st = Sync.estado, pend = cola.filter(o => o.estado !== 'enviado'), errs = pend.filter(o => o.estado === 'error').length;
  const dot = $('sDot'); let t = '', c = '';
  if (!API.conf) { t = 'Sin conectar a tu hoja'; c = 'err'; }
  else if (st.subiendo) { t = pend.length ? `Subiendo ${pend.length} registro${pend.length > 1 ? 's' : ''}…` : 'Actualizando…'; c = 'run'; }
  else if (!navigator.onLine) { t = `Sin conexión${pend.length ? ` · ${pend.length} pendiente${pend.length > 1 ? 's' : ''} de subir` : ' · todo guardado en el teléfono'}`; c = 'off'; }
  else if (st.error) { const s = st.proximo ? Math.max(1, Math.round((st.proximo - Date.now()) / 1000)) : 0; t = `${st.error}${pend.length ? ` · ${pend.length} pendiente${pend.length > 1 ? 's' : ''}` : ''}${s ? ` · reintento en ${s} s` : ''}`; c = 'err'; }
  else if (pend.length) { t = `${pend.length} pendiente${pend.length > 1 ? 's' : ''} de subir${errs ? ` (${errs} con error)` : ''}`; c = 'pend'; }
  else t = `Todo al día${st.ultimo ? ' · sincronizado ' + hora(st.ultimo) : ''}`;
  // el texto corto va en la barra; el detalle completo va en un recuadro debajo
  const malos = pend.filter(o => o.estado === 'error' && o.error);
  if (c === 'err' && API.conf) t = `No se pudo sincronizar${pend.length ? ` · ${pend.length} pendiente${pend.length > 1 ? 's' : ''}` : ''}`;
  $('sTxt').textContent = t; dot.className = 'dot ' + c;
  const box = $('sErr'), det = [];
  if (st.error && API.conf) { const s = st.proximo ? Math.max(1, Math.round((st.proximo - Date.now()) / 1000)) : 0; det.push(`${esc(st.error)}${s ? ` <span style="opacity:.75">· reintento en ${s} s</span>` : ''}`); }
  const porMsg = {}; malos.forEach(o => { porMsg[o.error] = (porMsg[o.error] || []).concat(o); });
  const items = Object.entries(porMsg).map(([m, os]) => `<li>${esc(os.map(o => (o.data && (o.data.desc || o.data.cat)) || 'movimiento').slice(0, 3).join(', '))}${os.length > 3 ? ` y ${os.length - 3} más` : ''}: ${esc(m)}</li>`);
  if (det.length || items.length) { box.innerHTML = `<b>Detalle del error</b>${det.join('<br>')}${items.length ? `<ul>${items.join('')}</ul>` : ''}`; box.hidden = false; }
  else { box.hidden = true; box.innerHTML = ''; }
  // contorno de las pestañas = estado: verde al día, cometa amarillo sincronizando/pendiente, gris sin internet, rojo con error
  const s = c === 'err' || errs ? 'err' : c === 'run' || c === 'pend' ? 'load' : c === 'off' ? 'off' : 'ok';
  $('ring').dataset.s = s; Cometa.activo(s === 'load');
  const b = $('syncBtn'); b.className = 'syncb' + (c === 'run' ? ' run' : s === 'err' ? ' err' : s === 'off' ? ' off' : '');
  b.disabled = st.subiendo || !navigator.onLine || !API.conf;
  b.setAttribute('aria-label', s === 'err' ? 'Reintentar sincronización' : 'Sincronizar ahora'); b.title = t;
  $('conn').textContent = st.ultimo ? `${new Date(st.ultimo).toLocaleDateString('es-GT', { day: '2-digit', month: '2-digit', year: 'numeric' })} · ${hora(st.ultimo)}` : (loaded ? 'Aún no, datos guardados en el teléfono' : 'Cargando…');
  $('recUpd').textContent = st.ultimo ? `Actualizado ${hora(st.ultimo)}` : '';
  vozDisponible();
}
setInterval(() => { if (Sync.estado.error && Sync.estado.proximo) renderStatus(); }, 1000);

// ------------------------------------------------------------ formulario y vistas
function opts(sel, list, keep, blank) { const cur = keep ? sel.value : ''; sel.innerHTML = (blank ? '<option value="">—</option>' : '') + list.map(v => `<option>${esc(v)}</option>`).join(''); if (cur && list.includes(cur)) sel.value = cur; }
function fillSubs() { opts($('fSub'), cfg.subs[$('fCat').value] || [], true, true); }
const activeIn = (x, ym) => x.desde <= ym && (!x.hasta || x.hasta >= ym);
const fijoMes = ym => incs.filter(x => activeIn(x, ym)).reduce((s, x) => s + x.monto, 0);
const tipoDe = r => cfg.tipo[r.cat] || r.tipo;
const isInc = c => cfg.tipo[c] === 'Ingreso';
const catsFor = m => cfg.cats.filter(c => m === 'i' ? isInc(c) : !isInc(c));
function fillCats(keep) {
  const list = catsFor(mode); opts($('fCat'), list, keep);
  if (!list.includes($('fCat').value) || !keep) $('fCat').value = mode === 'g' && list.includes('Otros gastos') ? 'Otros gastos' : (list[0] || '');
  fillSubs();
}
function setMode(m, fromEdit) {
  if (m !== 'g' && m !== 'i' && m !== 'v') m = 'g';
  try { if (m !== 'v' && vZoom) salirZoom(); } catch (e) { /* aún no se carga Visual */ }
  if (mode !== m && !fromEdit) { queue = []; setEditing(null); }
  if (mode !== m && !fromEdit) setDict(false);
  mode = m; document.body.dataset.mode = m;
  $('tabG').setAttribute('aria-selected', m === 'g'); $('tabI').setAttribute('aria-selected', m === 'i'); $('tabV').setAttribute('aria-selected', m === 'v');
  try { localStorage.setItem('gastosMode', m); } catch (e) { /* noop */ }
  if (m === 'v') { setHash(); drawVis(); window.scrollTo(0, 0); return; }
  const G = m === 'g';
  $('dTitle').textContent = G ? 'Escribe o dicta el gasto' : 'Escribe o dicta el ingreso extra';
  $('txt').placeholder = G ? 'Ej.: ayer gasté 350 de luz por transferencia y 120 de gasolina en efectivo' : 'Ej.: gané 200 quetzales ayer por vender un juguete';
  $('fTitle').textContent = G ? 'Nuevo gasto' : 'Nuevo ingreso extra';
  $('lTitle').textContent = G ? 'Últimos gastos' : 'Últimos ingresos extra';
  $('metL').textContent = G ? 'Método de pago' : 'Recibido por';
  $('fDesc').placeholder = G ? 'Ej.: recibo de luz' : 'Ej.: aguinaldo';
  if (cfg.cats.length && !fromEdit) fillCats(true);
  if (!fromEdit) msg('');
  setHash(); render();
}
const badge = r => r.pend ? (r.est === 'error' ? `<span class="badge err" title="${esc(r.err || '')}">error al subir</span>` : r.est === 'enviado' ? '' : '<span class="badge">por subir</span>') : '';
const rowLi = r => { const isIn = tipoDe(r) === 'Ingreso'; return `<li data-id="${esc(r.id)}"><div><div>${esc(r.desc || r.sub || r.cat)}${badge(r)}</div><div class="d">${pad(r.f.d)}/${pad(r.f.m)}/${r.f.y} · ${esc(r.cat)}${r.sub ? ' · ' + esc(r.sub) : ''}</div></div><div class="m${isIn ? ' in' : ''}">${isIn ? '+' : ''}${esc(fmtQ(r.monto))}</div><div class="b"><button class="sm" data-edit="${esc(r.id)}">Editar</button><button class="sm" data-del="${esc(r.id)}">Borrar</button></div></li>`; };
const sortKey = r => r.f.y * 1e6 + r.f.m * 1e4 + r.f.d * 100;
function modeRows() { return rows.filter(r => (mode === 'i') === (tipoDe(r) === 'Ingreso')).sort((a, b) => sortKey(b) - sortKey(a) || b.n - a.n); }
function render() {
  updNav();
  const mes = rows.filter(r => r.f.y === SY && r.f.m === SM);
  const extra = mes.filter(r => tipoDe(r) === 'Ingreso').reduce((s, r) => s + r.monto, 0);
  const sal = mes.filter(r => tipoDe(r) !== 'Ingreso').reduce((s, r) => s + r.monto, 0);
  const fijo = fijoMes(SYM), ing = fijo + extra, saldo = ing - sal, pct = ing > 0 ? sal / ing : 0;
  $('bigLbl').textContent = 'Saldo disponible del mes';
  $('saldo').textContent = fmtQ(saldo); $('saldo').className = 'big' + (saldo < 0 ? ' neg' : '');
  if (mode === 'g') {
    $('k2L').textContent = 'Salidas'; $('kGas').textContent = fmtQ(sal);
    $('k3L').textContent = '% usado'; $('kPct').textContent = ing > 0 ? (pct * 100).toFixed(1) + '%' : '—';
  } else {
    $('k1L').textContent = 'Fijos'; $('kIng').textContent = fmtQ(fijo);
    $('k2L').textContent = 'Extra'; $('kGas').textContent = fmtQ(extra);
    $('k3L').textContent = 'Total ingresos'; $('kPct').textContent = fmtQ(ing);
  }
  vida(ing, sal);
  if (!loaded) { $('last').innerHTML = '<li class="empty">Todavía no hay datos descargados.</li>'; return; }
  const list = modeRows().filter(r => r.f.y === SY && r.f.m === SM).slice(0, 5), mN = MESES[SM - 1] + (SY !== CY ? ' ' + SY : '');
  $('last').innerHTML = list.length ? list.map(rowLi).join('') : `<li class="empty">${mode === 'i' ? 'No hay ingresos extra en ' + esc(mN) + '.' : 'No hay gastos en ' + esc(mN) + '.'}</li>`;
}
// Barra tipo "vida": verde = saldo, anaranjado = salidas, rojo encima = lo que se gastó de más
function vida(ing, sal) {
  // recurrentes del mes elegido que todavía no se marcan como pagados (lo que viene)
  const por = loaded ? recs.filter(x => recActive(x) && !recDone(x)).reduce((t, x) => t + x.monto, 0) : 0;
  let s = 0, p = 0, g = 0, d = 0, dp = 0;
  if (ing > 0) {
    g = Math.min(sal, ing) / ing * 100;
    p = Math.min(por, Math.max(0, ing - sal)) / ing * 100;
    s = Math.max(0, 100 - g - p);
    d = sal > ing ? Math.min(100, (sal - ing) / ing * 100) : 0;
    dp = Math.min(100 - d, Math.max(0, sal + por - ing) / ing * 100 - d);
  } else if (sal + por > 0) { d = sal > 0 ? 100 : 0; dp = sal > 0 ? 0 : 100; }
  document.querySelectorAll('#hpBar, #miniBar .hp').forEach(b => {
    const w = (c, v) => { b.querySelector('.' + c).style.width = v + '%'; };
    b.classList.toggle('ing', ing > 0);
    w('s', s); w('p', p); w('g', g); w('d', d); w('dp', dp); b.querySelector('.p').style.right = g + '%'; b.querySelector('.dp').style.right = d + '%';
  });
  $('kPor').textContent = fmtQ(por);
  const leg = $('hpLeg'); leg.hidden = !(por > 0);
  if (por > 0) leg.innerHTML = `<i></i>Recurrentes por cobrar: ${esc(fmtQ(por))}${sal + por > ing ? ` · <span style="color:#ff6b5c">quedarías en <span style="white-space:nowrap">${esc(fmtQ(ing - sal - por))}</span></span>` : ` · te quedarían <span style="white-space:nowrap">${esc(fmtQ(ing - sal - por))}</span>`}`;
  $('hpBar').setAttribute('aria-label', `Saldo ${s.toFixed(0)}%, por cobrar ${p.toFixed(0)}%, salidas ${g.toFixed(0)}%${d ? `, gastado de más ${d.toFixed(0)}%` : ''}`);
}

// ------------------------------------------------------------ ingresos fijos
function incCard(x, hist) {
  const per = `Desde ${ymLbl(x.desde)}${x.hasta ? ' hasta ' + ymLbl(x.hasta) : ''}`;
  const id = esc(x.id);
  const btns = hist ? `<button class="sm" data-ia="fix" data-id="${id}">Corregir</button><button class="sm" data-ia="rm" data-id="${id}">Eliminar</button>`
    : `<button class="sm" data-ia="chg" data-id="${id}">Cambiar monto</button><button class="sm" data-ia="end" data-id="${id}">Terminar</button><button class="sm" data-ia="fix" data-id="${id}">Corregir</button>`;
  return `<div class="card" data-card="inc-${id}"><div class="h"><div><b>${esc(x.nombre)}</b><div class="d">${esc(per)}${x.notas ? ' · ' + esc(x.notas) : ''}</div></div><div class="amt">${esc(fmtQ(x.monto))}</div></div><div class="row acts">${btns}</div><div class="slot"></div></div>`;
}
function renderInc() {
  const act = incs.filter(x => !x.hasta || x.hasta >= SYM), old = incs.filter(x => x.hasta && x.hasta < SYM);
  $('fijoTot').textContent = fmtQ(fijoMes(SYM));
  $('incList').innerHTML = !loaded ? '<p class="hint">Todavía no hay datos descargados.</p>' : act.length ? act.map(x => incCard(x, false)).join('') : '<p class="hint">No tienes ingresos fijos activos.</p>';
  $('histBox').hidden = !old.length; $('histSum').textContent = `Historial (${old.length})`;
  $('incHistList').innerHTML = old.map(x => incCard(x, true)).join('');
}
const cardSlot = key => { const c = document.querySelector(`[data-card="${CSS.escape ? CSS.escape(key) : key}"]`); return c ? c.querySelector('.slot') : null; };
function panel(slot, html) { document.querySelectorAll('.panel').forEach(p => p.remove()); if (!slot) return; const d = document.createElement('div'); d.className = 'panel'; d.innerHTML = html; slot.appendChild(d); const f = d.querySelector('input:not([type=hidden])'); if (f) f.focus(); }
const btnsHtml = ok => `<div class="row"><button class="pri" data-ok="1">${ok}</button><button data-cancel="1">Cancelar</button></div>`;
const offNote = () => navigator.onLine ? '' : '<p class="due" style="margin:0 0 8px">Sin conexión: esta acción se podrá hacer cuando vuelva el internet.</p>';

function openInc(act, id) {
  imsg(''); const x = incs.find(i => i.id === id);
  if (act === 'add') { const b = $('addPanel'); b.dataset.kind = 'inc'; b.dataset.act = 'add'; panel(b, `${offNote()}<div class="grid"><label class="full"><span>Nombre</span><input data-k="nombre" placeholder="Ej.: Trabajo freelance"></label><label><span>Monto mensual (Q)</span><input data-k="monto" inputmode="decimal"></label><label><span>Desde (mes)</span><input type="month" data-k="desde" value="${ymStr(CYM)}"></label><label><span>Hasta (opcional)</span><input type="month" data-k="hasta"></label><label><span>Notas</span><input data-k="notas"></label></div><div style="margin-top:10px">${btnsHtml('Agregar')}</div>`); return; }
  if (!x) return; const slot = cardSlot('inc-' + id); slot.dataset.act = act; slot.dataset.id = id; slot.dataset.kind = 'inc';
  if (act === 'chg') panel(slot, `${offNote()}<p>El monto actual se cierra el mes anterior y el nuevo empieza en el mes que elijas. Los meses pasados no cambian.</p><div class="grid"><label><span>Nuevo monto (Q)</span><input data-k="monto" inputmode="decimal" value="${x.monto}"></label><label><span>Desde (mes)</span><input type="month" data-k="desde" value="${ymStr(Math.max(CYM, x.desde))}"></label></div><div style="margin-top:10px">${btnsHtml('Cambiar')}</div>`);
  if (act === 'end') panel(slot, `${offNote()}<p>Elige el último mes en que recibiste este ingreso.</p><label><span>Último mes</span><input type="month" data-k="hasta" value="${ymStr(CYM)}"></label><div style="margin-top:10px">${btnsHtml('Terminar')}</div>`);
  if (act === 'fix') panel(slot, `${offNote()}<p>Corregir cambia este registro en todos sus meses. Úsalo para errores, no para aumentos.</p><div class="grid"><label class="full"><span>Nombre</span><input data-k="nombre" value="${esc(x.nombre)}"></label><label><span>Monto mensual (Q)</span><input data-k="monto" inputmode="decimal" value="${x.monto}"></label><label><span>Desde (mes)</span><input type="month" data-k="desde" value="${ymStr(x.desde)}"></label><label><span>Hasta (opcional)</span><input type="month" data-k="hasta" value="${x.hasta ? ymStr(x.hasta) : ''}"></label><label><span>Notas</span><input data-k="notas" value="${esc(x.notas)}"></label></div><div style="margin-top:10px">${btnsHtml('Guardar corrección')}</div>`);
  if (act === 'rm') panel(slot, `${offNote()}<p>¿Eliminar "${esc(x.nombre)}" de ${esc(ymLbl(x.desde))} a ${esc(ymLbl(x.hasta))}? Esos meses dejarán de contar este ingreso.</p>${btnsHtml('Sí, eliminar')}`);
}
async function doInc(box) {
  if (busy) return; const act = box.dataset.act, id = box.dataset.id, x = incs.find(i => i.id === id);
  const g = k => { const el = box.querySelector(`[data-k="${k}"]`); return el ? el.value.trim() : ''; };
  const monto = num(g('monto')), desde = pYM(g('desde')), hasta = g('hasta') ? pYM(g('hasta')) : null;
  if ((act === 'add' || act === 'fix') && !g('nombre')) return imsg('Escribe un nombre.', true);
  if ((act === 'add' || act === 'fix' || act === 'chg') && !(monto > 0)) return imsg('Escribe un monto mayor que cero.', true);
  if ((act === 'add' || act === 'fix' || act === 'chg') && !desde) return imsg('Elige el mes de inicio.', true);
  if (act === 'end' && !hasta) return imsg('Elige el último mes.', true);
  if (hasta && desde && hasta < desde) return imsg('"Hasta" no puede ser antes de "Desde".', true);
  if (act === 'end' && x && hasta < x.desde) return imsg('El último mes no puede ser antes de que empezara.', true);
  busy = true; imsg('Guardando…');
  try {
    const data = { nombre: g('nombre'), monto, desde: desde ? ymStr(desde) : '', hasta: hasta ? ymStr(hasta) : '', notas: g('notas') };
    if (act === 'add') { await enLinea({ action: 'fijoAgregar', data: Object.assign({ id: uuid() }, data) }); imsg('Ingreso fijo agregado.'); }
    if (act === 'fix') { await enLinea({ action: 'fijoEditar', id, data }); imsg('Corrección guardada.'); }
    if (act === 'end') { await enLinea({ action: 'fijoTerminar', id, hasta: ymStr(hasta) }); imsg(`${x.nombre} termina en ${ymLbl(hasta)}.`); }
    if (act === 'rm') { await enLinea({ action: 'fijoEliminar', id }); imsg('Ingreso eliminado.'); }
    if (act === 'chg') { const r = await enLinea({ action: 'fijoCambiar', id, nuevoId: uuid(), monto, desde: ymStr(desde) }); imsg(r.mismoMes ? 'Como empieza en el mismo mes, actualicé el monto.' : `${x.nombre}: ${fmtQ(monto)} desde ${ymLbl(desde)}.`); }
    panel(null);
  } catch (e) { imsg(errMsg(e), true); }
  busy = false;
}
document.addEventListener('click', e => {
  const a = e.target.closest('[data-ia]'); if (a) { openInc(a.dataset.ia, a.dataset.id); return; }
  const ra = e.target.closest('[data-ra]'); if (ra) { openRec(ra.dataset.ra, ra.dataset.id); return; }
  const p = e.target.closest('.panel'); if (!p) return;
  if (e.target.closest('[data-cancel]')) { panel(null); imsg(''); rmsg(''); return; }
  if (e.target.closest('[data-ok]')) { const box = p.parentElement; if (box.dataset.kind === 'rec') doRec(box); else doInc(box); }
});
$('addInc').addEventListener('click', () => openInc('add'));

// ------------------------------------------------------------ gastos recurrentes
function setHash() { try { const t = '#' + (mode === 'v' ? 'visual' : mode === 'i' ? 'ingresos' : sub === 'r' ? 'recurrentes' : 'gastos'); if (location.hash !== t) history.replaceState(null, '', t); } catch (e) { /* noop */ } }
function setSub(s, silent) {
  sub = s === 'r' ? 'r' : 'n'; document.body.dataset.sub = sub;
  $('subN').setAttribute('aria-selected', sub === 'n'); $('subR').setAttribute('aria-selected', sub === 'r');
  try { localStorage.setItem('gastosSub', sub); } catch (e) { /* noop */ }
  if (!silent) { setHash(); if (sub === 'r') { panel(null); rmsg(''); } }
}
const recKey = x => 'Recurrente: ' + x.nombre;
const recRows = x => rows.filter(r => r.f.y === SY && r.f.m === SM && String(r.not || '').trim() === recKey(x));
const recDone = x => recRows(x).length > 0;
const recDay = x => x.dia ? Math.min(x.dia, DIM) : 1;
const ymN = ym => Math.floor(ym / 100) * 12 + ym % 100 - 1; // mes como número corrido
const cadaDe = x => x.cada || 1;
const FREC = { 1: 'Mensual', 2: 'Bimestral', 3: 'Trimestral', 4: 'Cuatrimestral', 6: 'Semestral', 12: 'Anual' };
// activo y le toca cobro en el mes elegido (mensual: todos; anual: cada 12 meses desde "Desde")
const recActive = x => x.desde <= SYM && (!x.hasta || x.hasta >= SYM) && (ymN(SYM) - ymN(x.desde)) % cadaDe(x) === 0;
function proxCobro(x) { let n = ymN(Math.max(x.desde, SYM)); const k = cadaDe(x), b = ymN(x.desde); n += (k - (n - b) % k) % k; const ym = Math.floor(n / 12) * 100 + n % 12 + 1; return x.hasta && ym > x.hasta ? null : ym; }
function recState(x) { if (!recActive(x)) return ''; if (recDone(x)) return 'pagado'; if (SYM < CYM) return 'nopag'; if (SYM > CYM) return 'prox'; if (!x.dia) return 'sinf'; const td = new Date().getDate(), d = recDay(x); return d === td ? 'hoy' : d < td ? 'nopag' : 'prox'; }
const canPay = x => ['hoy', 'nopag', 'sinf'].includes(recState(x));
function recCard(x, hist) {
  const info = [cadaDe(x) > 1 ? `${FREC[cadaDe(x)]} · ${MESES[x.desde % 100 - 1]}` + (cadaDe(x) < 12 ? ' y cada ' + cadaDe(x) + ' meses' : '') : 'Mensual', x.dia ? `Día ${x.dia}` : 'Sin día fijo', x.cat, x.sub, x.met].filter(Boolean).map(esc).join(' · ');
  const per = x.desde > SYM ? `Empieza en ${ymLbl(x.desde)}` : x.hasta ? `Hasta ${ymLbl(x.hasta)}` : '';
  const id = esc(x.id);
  let st = '';
  if (!hist && x.desde <= SYM && !recActive(x)) { const pc = proxCobro(x); st = pc ? `<span class="hint" style="margin:0">No toca este mes · próximo cobro en ${esc(ymLbl(pc))}</span>` : ''; }
  else if (!hist) { const s = recState(x); st = { pagado: '<span class="ok">✓ Pagado este mes</span>', hoy: '<span class="due">Se cobra hoy</span>', nopag: `<span class="due">No pagado · venció el día ${recDay(x)}</span>`, prox: `<span class="hint" style="margin:0">Próximo · día ${recDay(x)}</span>`, sinf: '<span class="hint" style="margin:0">Pendiente este mes (sin día fijo)</span>' }[s] || ''; }
  // Editar, Terminar y Eliminar quedan escondidos hasta tocar el recurrente
  const btns = hist ? `<span class="xtra"><button class="sm" data-ra="edit" data-id="${id}">Editar</button><button class="sm" data-ra="rm" data-id="${id}">Eliminar</button></span>`
    : `${canPay(x) ? `<button class="sm pri" data-ra="reg" data-id="${id}">Marcar como pagado</button>` : ''}${recActive(x) && recDone(x) ? `<button class="sm" data-ra="unreg" data-id="${id}">Marcar pendiente</button>` : ''}<span class="xtra"><button class="sm" data-ra="edit" data-id="${id}">Editar</button><button class="sm" data-ra="end" data-id="${id}">Terminar</button><button class="sm" data-ra="rm" data-id="${id}">Eliminar</button></span>`;
  return `<div class="card" data-card="rec-${id}"><div class="h"><div><b>${esc(x.nombre)}</b><div class="d">${info}${per ? ' · ' + esc(per) : ''}</div>${st ? '<div>' + st + '</div>' : ''}</div><div class="amt">${esc(fmtQ(x.monto))}</div></div><div class="row acts">${btns}</div><div class="slot"></div></div>`;
}
function renderRec() {
  const act = recs.filter(x => !x.hasta || x.hasta >= SYM).sort((a, b) => (a.dia || 99) - (b.dia || 99)), old = recs.filter(x => x.hasta && x.hasta < SYM);
  const cur = act.filter(recActive);
  $('recTot').textContent = fmtQ(cur.reduce((s, x) => s + x.monto, 0));
  $('recList').innerHTML = !loaded ? '<p class="hint">Todavía no hay datos descargados.</p>' : act.length ? '<p class="hint" style="margin:0 0 4px">Toca un recurrente para editarlo, terminarlo o eliminarlo.</p>' + act.map(x => recCard(x, false)).join('') : '<p class="hint">Todavía no tienes gastos recurrentes. Agrega tus suscripciones, renta, plan del teléfono, etc.</p>';
  $('recHist').hidden = !old.length; $('recHistSum').textContent = `Terminados (${old.length})`;
  $('recHistList').innerHTML = old.map(x => recCard(x, true)).join('');
  renderCal(); renderAsk();
  const pend = cur.filter(x => !recDone(x)), pb = $('recPend');
  pb.hidden = !cur.length;
  if (cur.length) {
    const np = pend.filter(x => recState(x) === 'nopag').length;
    pb.innerHTML = pend.length ? `<b>${pend.length} de ${cur.length}</b> gastos recurrentes pendientes en ${esc(MESES[SM - 1])}${np ? ` · <span class="due">${np} no pagado${np > 1 ? 's' : ''}</span>` : ''}.`
      : `<span class="ok">✓ Todos los recurrentes de ${esc(MESES[SM - 1])} están pagados.</span>`;
  }
}
const optHtml = (list, cur, blank) => (blank ? '<option value="">—</option>' : '') + list.map(v => `<option${v === cur ? ' selected' : ''}>${esc(v)}</option>`).join('');
function recForm(x) {
  x = x || {}; const cs = catsFor('g'), cat = cs.includes(x.cat) ? x.cat : (cs.includes('Servicios') ? 'Servicios' : cs[0]);
  return `<div class="grid"><label class="full"><span>Nombre</span><input data-k="nombre" value="${esc(x.nombre || '')}" placeholder="Ej.: Netflix, renta, plan del teléfono"></label>
  <label><span>Monto por cobro (Q)</span><input data-k="monto" inputmode="decimal" value="${x.monto || ''}"></label>
  <label><span>Se cobra</span><select data-k="cada">${[1, 3, 6, 12].map(k => `<option value="${k}"${cadaDe(x) === k ? ' selected' : ''}>${FREC[k]}</option>`).join('')}</select></label>
  <div class="full dpick"><span class="dl">Día de cobro</span><input type="hidden" data-k="dia" value="${x.dia || ''}">
    <div class="dgrid">${Array.from({ length: 31 }, (_, i) => `<button type="button" data-day="${i + 1}" aria-pressed="${x.dia === i + 1}">${i + 1}</button>`).join('')}<button type="button" class="nd" data-day="" aria-pressed="${!x.dia}">Sin día fijo</button></div>
    <p class="hint" style="margin-top:6px">Sin día fijo: se descuenta en el mes, pero sin un día específico.</p></div>
  <label><span>Categoría</span><select data-k="cat">${optHtml(cs, cat)}</select></label>
  <label><span>Subcategoría</span><select data-k="sub">${optHtml(cfg.subs[cat] || [], x.sub, true)}</select></label>
  <label><span>Método de pago</span><select data-k="met">${optHtml(cfg.pagos, x.met, true)}</select></label>
  <label><span>Desde (mes del primer cobro)</span><input type="month" data-k="desde" value="${ymStr(x.desde || CYM)}"></label>
  <label><span>Hasta (opcional)</span><input type="month" data-k="hasta" value="${x.hasta ? ymStr(x.hasta) : ''}"></label>
  <label><span>Notas</span><input data-k="notas" value="${esc(x.notas || '')}"></label></div>
  <p class="hint" style="margin-top:6px">Si no es mensual, se cobra en el mes de "Desde" y luego cada vez que le toque (por ejemplo, anual: el mismo mes cada año).</p>`;
}
document.addEventListener('change', e => {
  const s = e.target.closest('.panel select[data-k="cat"]'); if (!s) return;
  const sb = s.closest('.panel').querySelector('select[data-k="sub"]'); if (sb) sb.innerHTML = optHtml(cfg.subs[s.value] || [], '', true);
});
function openRec(act, id, day) {
  rmsg('');
  if (act === 'add') { const box = $('addRecPanel'); box.dataset.kind = 'rec'; box.dataset.act = 'add'; panel(box, offNote() + recForm(day ? { dia: day } : null) + `<div style="margin-top:10px">${btnsHtml('Agregar')}</div>`); return; }
  const x = recs.find(i => i.id === id); if (!x) return; const slot = cardSlot('rec-' + id); if (!slot) return; slot.dataset.kind = 'rec'; slot.dataset.act = act; slot.dataset.id = id;
  if (act === 'edit') panel(slot, `${offNote()}<p>Los cambios aplican a los meses que registres de aquí en adelante; lo ya registrado no cambia.${recDone(x) ? ' Si cambias el nombre, el registro de este mes seguirá con el nombre anterior.' : ''}</p>` + recForm(x) + `<div style="margin-top:10px">${btnsHtml('Guardar cambios')}</div>`);
  if (act === 'reg') { const d = recDay(x); panel(slot, `<p>Se marca como pagado y se agrega como gasto de ${esc(MESES[SM - 1])}. Funciona sin internet.${x.dia ? '' : ' No tiene día fijo: se guarda con fecha del día 1, puedes cambiarla.'}</p><div class="grid"><label><span>Monto (Q)</span><input data-k="monto" inputmode="decimal" value="${x.monto}"></label><label><span>Fecha</span><input type="date" data-k="fecha" value="${SY}-${pad(SM)}-${pad(d)}"></label></div><div style="margin-top:10px">${btnsHtml('Marcar como pagado')}</div>`); }
  if (act === 'unreg') { const rr = recRows(x); panel(slot, `<p>Se borrará ${rr.length > 1 ? 'los ' + rr.length + ' registros' : 'el registro'} de ${esc(MESES[SM - 1])} (${rr.map(r => esc(fmtQ(r.monto)) + ' del ' + r.f.d).join(', ')}) y "${esc(x.nombre)}" volverá a quedar pendiente.</p>${btnsHtml('Sí, marcar pendiente')}`); }
  if (act === 'end') panel(slot, `${offNote()}<p>Elige el último mes en que pagaste este gasto. Después ya no aparecerá como pendiente.</p><label><span>Último mes</span><input type="month" data-k="hasta" value="${ymStr(CYM)}"></label><div style="margin-top:10px">${btnsHtml('Terminar')}</div>`);
  if (act === 'rm') panel(slot, `${offNote()}<p>¿Eliminar "${esc(x.nombre)}" de tus recurrentes? Lo que ya registraste en meses anteriores se queda.</p>${btnsHtml('Sí, eliminar')}`);
}
const recMov = (x, monto, f) => ({ fecha: isoF(f), cat: x.cat, sub: x.sub, desc: x.nombre, monto, met: x.met, notas: recKey(x) });
async function borrarMov(r) { await cambiarMov(r.id, 'borrar'); }
async function doRec(box) {
  if (busy) return; const act = box.dataset.act, id = box.dataset.id, x = recs.find(i => i.id === id);
  const g = k => { const el = box.querySelector(`[data-k="${k}"]`); return el ? el.value.trim() : ''; };
  try {
    if (act === 'add' || act === 'edit') {
      const o = { nombre: g('nombre'), monto: num(g('monto')), cada: parseInt(g('cada'), 10) || 1, dia: parseInt(g('dia'), 10), cat: g('cat'), sub: g('sub'), met: g('met'), desde: pYM(g('desde')), hasta: g('hasta') ? pYM(g('hasta')) : null, notas: g('notas') };
      if (!o.nombre) return rmsg('Escribe un nombre.', true);
      if (!(o.monto > 0)) return rmsg('Escribe un monto mayor que cero.', true);
      if (isNaN(o.dia)) o.dia = null;
      if (!o.cat) return rmsg('Elige una categoría.', true);
      if (!o.desde) return rmsg('Elige el mes de inicio.', true);
      if (o.hasta && o.hasta < o.desde) return rmsg('"Hasta" no puede ser antes de "Desde".', true);
      if (act === 'add' && recs.some(r => r.nombre.toLowerCase() === o.nombre.toLowerCase() && (!r.hasta || r.hasta >= CYM))) return rmsg('Ya tienes un recurrente activo con ese nombre. Usa otro nombre.', true);
      const data = Object.assign({}, o, { desde: ymStr(o.desde), hasta: o.hasta ? ymStr(o.hasta) : '' });
      busy = true; rmsg('Guardando…');
      if (act === 'add') { await enLinea({ action: 'recAgregar', data: Object.assign({ id: uuid() }, data) }); rmsg(`${o.nombre} agregado.`); }
      else { await enLinea({ action: 'recEditar', id, data }); rmsg('Cambios guardados.'); }
    }
    if (act === 'reg') {
      const monto = num(g('monto')), f = pDate(g('fecha'));
      if (!(monto > 0)) return rmsg('Escribe un monto mayor que cero.', true);
      if (!f) return rmsg('Elige una fecha.', true);
      busy = true; await crearMov(recMov(x, monto, f));
      rmsg(`${x.nombre}: ${fmtQ(monto)} pagado${navigator.onLine ? '' : ' (se subirá cuando vuelva el internet)'}.`);
    }
    if (act === 'unreg') {
      const rr = recRows(x); if (!rr.length) return rmsg('Ya estaba pendiente.', true);
      busy = true; rmsg('Marcando como pendiente…');
      for (const r of rr) await borrarMov(r);
      rmsg(`${x.nombre} volvió a pendiente.`);
    }
    if (act === 'end') {
      const hasta = pYM(g('hasta')); if (!hasta) return rmsg('Elige el último mes.', true);
      if (hasta < x.desde) return rmsg('El último mes no puede ser antes de que empezara.', true);
      busy = true; rmsg('Guardando…');
      await enLinea({ action: 'recTerminar', id, hasta: ymStr(hasta) }); rmsg(`${x.nombre} termina en ${ymLbl(hasta)}.`);
    }
    if (act === 'rm') { busy = true; rmsg('Eliminando…'); await enLinea({ action: 'recEliminar', id }); rmsg(`${x.nombre} eliminado.`); }
    panel(null);
  } catch (e) { rmsg(errMsg(e), true); }
  busy = false;
}
$('addRec').addEventListener('click', () => openRec('add'));

// ------------------------------------------------------------ editor de listas
let edKind = null, edCat = null;
const tiposFor = () => mode === 'i' ? ['Ingreso'] : ['Gasto', 'Inversión', 'Pago de deuda'];
function openEd(kind) { edKind = kind; edCat = kind === 'sub' ? ($('fCat').value || catsFor(mode)[0]) : null; emsg(''); renderEd(); abrir('ed'); }
function closeEd(porAtras) { cerrar('ed', porAtras); fillCats(true); opts($('fMet'), cfg.pagos, true, true); }
function renderEd() {
  const I = mode === 'i'; let items = [], hint = '', title = '';
  $('edPick').innerHTML = '';
  if (edKind === 'cat') {
    title = I ? 'Categorías de ingreso' : 'Categorías de gasto';
    items = catsFor(mode).map(n => ({ v: n, t: cfg.tipo[n] }));
    hint = `Máximo 10 categorías en total. Al renombrar, también se actualizan tus movimientos y recurrentes. Solo puedes eliminar una categoría sin movimientos.${I ? '' : ' El tipo decide cómo cuenta: Gasto, Inversión (ahorro) o Pago de deuda.'}`;
  } else if (edKind === 'sub') {
    const cs = catsFor(mode); if (!cs.includes(edCat)) edCat = cs[0];
    title = 'Subcategorías';
    $('edPick').innerHTML = `<label><span>De la categoría</span><select id="edCatSel">${optHtml(cs, edCat)}</select></label>`;
    items = (cfg.subs[edCat] || []).map(v => ({ v }));
    hint = 'Máximo 20 por categoría. Al renombrar, también se actualizan tus movimientos y recurrentes de esa categoría. Si eliminas una, los movimientos que ya la usan la conservan.';
  } else {
    title = I ? 'Formas de recibir dinero' : 'Métodos de pago';
    items = cfg.pagos.map(v => ({ v }));
    hint = 'Máximo 10. Al renombrar, también se actualizan tus movimientos y recurrentes. Si eliminas uno, los movimientos que ya lo usan lo conservan.';
  }
  if (!navigator.onLine) hint = 'Sin conexión: puedes ver la lista, pero editarla necesita internet. ' + hint;
  const wt = edKind === 'cat' && !I;
  $('edTitle').textContent = title; $('edHint').textContent = hint;
  $('edList').innerHTML = items.length ? items.map((it, i) => `<li class="${wt ? 'wt' : ''}" data-i="${i}" data-old="${esc(it.v)}"><input data-f="v" value="${esc(it.v)}" aria-label="Nombre">${wt ? `<select data-f="t" aria-label="Tipo">${optHtml(tiposFor(), it.t)}</select>` : ''}<button class="sm" data-edsave>Guardar</button><button class="sm" data-eddel>Eliminar</button></li>`).join('') : '<li><span class="hint" style="margin:0">La lista está vacía.</span></li>';
  $('edAdd').innerHTML = `<div class="edadd ${wt ? 'wt' : ''}"><input id="edNew" placeholder="Nuevo nombre" aria-label="Nuevo nombre">${wt ? `<select id="edNewT" aria-label="Tipo">${optHtml(tiposFor(), 'Gasto')}</select>` : ''}<button class="pri" id="edAddBtn">Agregar</button></div>`;
}
async function edDo(fn) { if (busy) return; busy = true; emsg('Guardando…'); try { const t = await fn(); emsg(t || 'Listo.'); } catch (e) { emsg(errMsg(e), true); } busy = false; }
const actualizados = r => r && r.actualizados ? `; actualicé ${r.actualizados} registro${r.actualizados > 1 ? 's' : ''}` : '';
function edSave(li) {
  const old = li.dataset.old, nv = li.querySelector('[data-f="v"]').value.trim(), ts = li.querySelector('[data-f="t"]'), nt = ts ? ts.value : null;
  edDo(async () => {
    if (!nv) fail('El nombre no puede quedar vacío.');
    if (edKind === 'cat') {
      if (nv !== old && ['Deudas', 'Inversiones', 'Ingresos'].includes(old)) fail(`"${old}" no se puede renombrar porque las hojas de Deudas, el fondo de emergencia o los ingresos dependen de ese nombre. Puedes cambiar sus subcategorías.`);
      if (nv === old && (!nt || nt === cfg.tipo[old])) return 'Sin cambios.';
      const r = await enLinea({ action: 'catEditar', anterior: old, nombre: nv, tipo: nt || cfg.tipo[old] });
      return nv !== old ? `Categoría renombrada${actualizados(r)}.` : 'Tipo actualizado.';
    }
    if (nv === old) return 'Sin cambios.';
    if (edKind === 'sub') { const r = await enLinea({ action: 'subRenombrar', cat: edCat, anterior: old, nombre: nv }); return `Subcategoría renombrada${actualizados(r)}.`; }
    const r = await enLinea({ action: 'metRenombrar', anterior: old, nombre: nv }); return `Método renombrado${actualizados(r)}.`;
  });
}
function edDel(li) {
  const old = li.dataset.old;
  if (!li.querySelector('.delask')) li.insertAdjacentHTML('beforeend', `<div class="delask" style="grid-column:1/-1;display:flex;gap:8px;align-items:center;flex-wrap:wrap;font-size:14px">¿Eliminar "${esc(old)}"? <button class="sm pri" data-eddelok>Sí, eliminar</button><button class="sm" data-eddelno>Cancelar</button></div>`);
}
function edDelOk(li) {
  const old = li.dataset.old;
  edDo(async () => {
    if (edKind === 'cat') {
      const n = rows.filter(r => r.cat === old).length + recs.filter(x => x.cat === old).length;
      if (n) fail(`No se puede eliminar: "${old}" tiene ${n} movimiento${n > 1 ? 's' : ''} o recurrente${n > 1 ? 's' : ''}. Cámbiale el nombre o mueve esos registros a otra categoría.`);
      if (catsFor(mode).length <= 1) fail('Debe quedar al menos una categoría.');
      await enLinea({ action: 'catEliminar', nombre: old }); return `"${old}" eliminada.`;
    }
    if (edKind === 'sub') { await enLinea({ action: 'subEliminar', cat: edCat, nombre: old }); return `"${old}" eliminada.`; }
    await enLinea({ action: 'metEliminar', nombre: old }); return `"${old}" eliminado.`;
  });
}
function edAdd() {
  const nv = $('edNew').value.trim(), nt = $('edNewT') ? $('edNewT').value : (mode === 'i' ? 'Ingreso' : 'Gasto');
  edDo(async () => {
    if (!nv) fail('Escribe un nombre.');
    if (edKind === 'cat') { if (cfg.cats.some(c => c.toLowerCase() === nv.toLowerCase())) fail('Ya existe una categoría con ese nombre.'); await enLinea({ action: 'catAgregar', nombre: nv, tipo: nt }); return `"${nv}" agregada.${mode === 'g' ? ' Aparecerá también en tus resúmenes.' : ''}`; }
    if (edKind === 'sub') { if ((cfg.subs[edCat] || []).some(s => s.toLowerCase() === nv.toLowerCase())) fail('Ya existe esa subcategoría.'); await enLinea({ action: 'subAgregar', cat: edCat, nombre: nv }); return `"${nv}" agregada a ${edCat}.`; }
    if (cfg.pagos.some(s => s.toLowerCase() === nv.toLowerCase())) fail('Ya existe ese método.');
    await enLinea({ action: 'metAgregar', nombre: nv }); return `"${nv}" agregado.`;
  });
}
document.addEventListener('click', e => { const g = e.target.closest('[data-ed]'); if (g) { e.preventDefault(); if (!loaded) return; openEd(g.dataset.ed); } });
$('closeEd').addEventListener('click', closeEd);
$('ed').addEventListener('click', e => {
  const li = e.target.closest('li[data-old]');
  if (e.target.closest('[data-edsave]')) edSave(li);
  else if (e.target.closest('[data-eddelok]')) edDelOk(li);
  else if (e.target.closest('[data-eddelno]')) li.querySelector('.delask').remove();
  else if (e.target.closest('[data-eddel]')) edDel(li);
  else if (e.target.closest('#edAddBtn')) edAdd();
});
$('ed').addEventListener('change', e => { if (e.target.id === 'edCatSel') { edCat = e.target.value; emsg(''); renderEd(); } });
$('ed').addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.id === 'edNew') { e.preventDefault(); edAdd(); } });

// ------------------------------------------------------------ ventanas (historial, editor, ajustes)
// Cada ventana abierta agrega un paso al historial, así el botón Atrás de Android la cierra en vez de salir de la app
let ignorarAtras = 0;
function abrir(id) {
  const ya = !$(id).hidden;
  $(id).hidden = false; document.body.classList.add('noscroll'); $(id).scrollTop = 0;
  if (!ya) try { history.pushState({ ov: id }, '', location.href); } catch (e) { /* noop */ }
}
function cerrar(id, porAtras) {
  if ($(id).hidden) return;
  $(id).hidden = true; if (['hist', 'ed', 'setup', 'menu', 'info', 'colorSheet', 'conf'].every(k => $(k).hidden)) document.body.classList.remove('noscroll');
  if (!porAtras && history.state && history.state.ov === id) { ignorarAtras++; history.back(); }
}
window.addEventListener('popstate', () => {
  if (ignorarAtras) { ignorarAtras--; return; }
  const top = ['setup', 'colorSheet', 'ed', 'conf', 'info', 'hist', 'menu'].find(k => !$(k).hidden);
  if (!top) { if (vZoom) salirZoom(true); return; }
  if (top === 'setup' && !API.conf) { try { history.pushState({ ov: 'setup' }, '', location.href); } catch (e) { /* noop */ } return; } // primera conexión: no se puede salir
  if (top === 'ed') closeEd(true); else cerrar(top, true);
});
document.addEventListener('keydown', e => { if (e.key !== 'Escape') return; if (!$('ed').hidden) closeEd(); else if (!$('hist').hidden) cerrar('hist'); else if (!$('setup').hidden && API.conf) cerrar('setup'); });

// ------------------------------------------------------------ historial por semana
const MES3 = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
function weekOf(r) { const dt = new Date(r.f.y, r.f.m - 1, r.f.d), mon = new Date(dt); mon.setDate(dt.getDate() - ((dt.getDay() + 6) % 7)); return mon; }
function weekLbl(mon) {
  const sun = new Date(mon); sun.setDate(mon.getDate() + 6);
  const a = mon.getDate(), b = sun.getDate(), ma = MES3[mon.getMonth()], mb = MES3[sun.getMonth()];
  const ys = y => y === CY ? '' : ' ' + y;
  return mon.getMonth() === sun.getMonth() ? `${a} al ${b} ${mb}${ys(sun.getFullYear())}` : `${a} ${ma}${mon.getFullYear() !== sun.getFullYear() ? ' ' + mon.getFullYear() : ''} al ${b} ${mb}${ys(sun.getFullYear())}`;
}
let hM = CM, hY = CY, hIdx = 0, hQ = '';
const normT = s => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
// busca en descripción, categoría, subcategoría, método y notas; o por monto ("125", "125.50", "q125")
function coincide(r, q) {
  const n = q.replace(/^q\s*/, '').replace(/,/g, '');
  if (/^\d+(\.\d+)?$/.test(n)) { const v = parseFloat(n); if (Math.abs(r.monto - v) < 0.005 || (n.indexOf('.') < 0 && Math.floor(r.monto) === v)) return true; }
  const t = normT([r.desc, r.cat, r.sub, r.met, r.not].join(' '));
  return q.split(/\s+/).every(w => t.includes(w));
}
function histWeeksData() {
  const L = hQ ? modeRows().filter(r => coincide(r, hQ)) : modeRows().filter(r => r.f.y === hY && (!hM || r.f.m === hM));
  const g = []; L.forEach(r => { const m = weekOf(r), k = m.getTime(); let w = g[g.length - 1]; if (!w || w.k !== k) { w = { k, mon: m, rows: [] }; g.push(w); } w.rows.push(r); });
  return { L, g };
}
const wShort = mon => { const s = new Date(mon); s.setDate(mon.getDate() + 6); return mon.getMonth() === s.getMonth() ? `${mon.getDate()}–${s.getDate()} ${MES3[s.getMonth()]}` : `${mon.getDate()} ${MES3[mon.getMonth()]}–${s.getDate()} ${MES3[s.getMonth()]}`; };
const wWeek = w => `<div class="wk"><div class="wh"><b>Semana ${esc(weekLbl(w.mon))}</b><span>${esc(fmtQ(w.rows.reduce((s, r) => s + r.monto, 0)))}</span></div><ul class="list hl" style="border-top:0">${w.rows.map(rowLi).join('')}</ul></div>`;
function fillHistFilters() {
  const ys = [...new Set(modeRows().map(r => r.f.y).concat([CY]))].sort((a, b) => b - a); if (!ys.includes(hY)) hY = ys[0];
  $('hAnio').innerHTML = ys.map(y => `<option value="${y}"${y === hY ? ' selected' : ''}>${y}</option>`).join('');
  $('hMes').innerHTML = `<option value="0"${!hM ? ' selected' : ''}>Todo el año</option>` + MESES.map((m, i) => `<option value="${i + 1}"${hM === i + 1 ? ' selected' : ''}>${m.replace(/^./, c => c.toUpperCase())}</option>`).join('');
}
function renderHist() {
  const I = mode === 'i';
  $('histTitle').textContent = I ? 'Historial de ingresos extra' : 'Historial de gastos';
  fillHistFilters();
  const { L, g } = histWeeksData(); if (hIdx >= g.length) hIdx = g.length ? g.length - 1 : 0;
  const per = hQ ? `“${$('hBus').value.trim()}”` : hM ? `${MESES[hM - 1].replace(/^./, c => c.toUpperCase())} ${hY}` : `${hY}`;
  $('hFil').hidden = !!hQ;
  if (hQ && hIdx !== -1) hIdx = -1; // al buscar se ven todos los resultados juntos
  $('wChips').innerHTML = g.length ? `<button role="tab" data-wk="-1" aria-selected="${hIdx === -1}">Todas</button>` + g.map((w, i) => `<button role="tab" data-wk="${i}" aria-selected="${hIdx === i}">${esc(wShort(w.mon))}</button>`).join('') : '';
  const all = hIdx === -1;
  $('wPrev').disabled = all || hIdx >= g.length - 1; $('wNext').disabled = all || hIdx <= 0;
  $('wPos').textContent = !g.length ? '' : all ? `${g.length} semana${g.length > 1 ? 's' : ''}` : `Semana ${g.length - hIdx} de ${g.length}`;
  document.querySelector('.wnav').hidden = !g.length || !!hQ; $('wChips').hidden = !!hQ;
  $('histSumm').textContent = L.length ? `${per}: ${L.length} movimiento${L.length > 1 ? 's' : ''} · total ${fmtQ(L.reduce((s, r) => s + r.monto, 0))}.` : '';
  $('histWeeks').innerHTML = !g.length ? (hQ ? `<p class="empty">No encontré ${I ? 'ingresos extra' : 'gastos'} con ${esc(per)}.</p>` : `<p class="empty">No hay ${I ? 'ingresos extra' : 'gastos'} en ${esc(per)}.</p>`) : all ? g.map(wWeek).join('') : wWeek(g[hIdx]);
  const sel = $('wChips').querySelector('[aria-selected="true"]'); if (sel && sel.scrollIntoView) sel.scrollIntoView({ block: 'nearest', inline: 'center' });
}
$('hMes').addEventListener('change', () => { hM = +$('hMes').value; hIdx = 0; renderHist(); });
let hBusT = 0;
$('hBus').addEventListener('input', () => { clearTimeout(hBusT); hBusT = setTimeout(() => { const q = normT($('hBus').value); if (q === hQ) return; hQ = q; hIdx = q ? -1 : 0; renderHist(); }, 200); });
$('hAnio').addEventListener('change', () => { hY = +$('hAnio').value; hIdx = 0; renderHist(); });
$('wChips').addEventListener('click', e => { const b = e.target.closest('[data-wk]'); if (!b) return; hIdx = +b.dataset.wk; renderHist(); });
$('wPrev').addEventListener('click', () => { hIdx++; renderHist(); $('hist').scrollTop = 0; });
$('wNext').addEventListener('click', () => { hIdx--; renderHist(); $('hist').scrollTop = 0; });
$('openHist').addEventListener('click', () => { hM = SM; hY = SY; hQ = ''; $('hBus').value = ''; hIdx = 0; renderHist(); abrir('hist'); });
$('closeHist').addEventListener('click', () => cerrar('hist'));
$('histWeeks').addEventListener('click', e => { if (e.target.closest('[data-edit]')) cerrar('hist'); listClick(e); });

function setISub(s) { isub = s === 'x' ? 'x' : 'f'; document.body.dataset.isub = isub; $('subF').setAttribute('aria-selected', isub === 'f'); $('subX').setAttribute('aria-selected', isub === 'x'); try { localStorage.setItem('gastosISub', isub); } catch (e) { /* noop */ } if (isub === 'f') { queue = []; if (editing) setEditing(null); } }
$('subF').addEventListener('click', () => setISub('f')); $('subX').addEventListener('click', () => setISub('x'));

// ------------------------------------------------------------ pregunta en el día de cobro
let askOther = false;
const snSet = new Set();
const snKey = x => `snz:${today()}:${x.nombre}`;
const snoozed = x => { try { return localStorage.getItem(snKey(x)) === '1'; } catch (e) { return snSet.has(snKey(x)); } };
function askList() { return recs.filter(x => recState(x) === 'hoy' && !snoozed(x)); }
function renderAsk() {
  const L = loaded && SYM === CYM ? askList() : [], sec = $('askSec'); /* la pregunta de cobro es solo del mes actual */ sec.hidden = !L.length; if (!L.length) { askOther = false; return; }
  const x = L[0], d = recDay(x), id = esc(x.id);
  $('askBox').innerHTML = `${L.length > 1 ? `<div class="cnt">${L.length} cobros hoy</div>` : ''}
  <p class="q">¿Ya te cobraron ${esc(x.nombre)} hoy?</p>
  <div class="meta">${esc(fmtQ(x.monto))} · hoy, día ${d}${x.met ? ' · ' + esc(x.met) : ''}</div>
  ${askOther ? `<div class="grid" style="margin-top:10px"><label><span>Monto cobrado (Q)</span><input id="askMonto" inputmode="decimal" value="${x.monto}"></label><label><span>Fecha</span><input type="date" id="askFecha" value="${CY}-${pad(CM)}-${pad(d)}"></label></div>
  <div class="row"><button class="pri" data-ask="saveother" data-id="${id}">Registrar</button><button data-ask="cancel">Cancelar</button></div>`
    : `<div class="row"><button class="pri" data-ask="yes" data-id="${id}">Sí, pagado</button><button data-ask="other" data-id="${id}">Otro monto</button><button data-ask="no" data-id="${id}">Todavía no</button></div>`}`;
}
document.addEventListener('click', async e => {
  const b = e.target.closest('[data-ask]'); if (!b || busy) return;
  const a = b.dataset.ask, x = recs.find(r => r.id === b.dataset.id);
  if (a === 'other') { askOther = true; renderAsk(); return; }
  if (a === 'cancel') { askOther = false; renderAsk(); return; }
  if (a === 'no' && x) { try { localStorage.setItem(snKey(x), '1'); } catch (err) { snSet.add(snKey(x)); } askOther = false; renderAsk(); rmsg(`Te vuelvo a preguntar por ${x.nombre} mañana.`); return; }
  if ((a === 'yes' || a === 'saveother') && x) {
    let monto = x.monto, f = { y: CY, m: CM, d: recDay(x) };
    if (a === 'saveother') { monto = num($('askMonto').value); f = pDate($('askFecha').value); if (!(monto > 0) || !f) { $('askMonto').focus(); return; } }
    busy = true; b.disabled = true;
    try { await crearMov(recMov(x, monto, f)); askOther = false; msg(`${x.nombre}: ${fmtQ(monto)} registrado.`); }
    catch (err) { b.disabled = false; $('askBox').insertAdjacentHTML('beforeend', `<p class="hint" style="color:var(--acc)">${esc(errMsg(err))}</p>`); }
    busy = false;
  }
});
$('recReload').addEventListener('click', () => Sync.ahora(true));

// ------------------------------------------------------------ calendario de recurrentes
let calSel = null;
const recSt = x => ({ pagado: 'ok', nopag: 'due', hoy: 'due' }[recState(x)] || '');
function renderCal() {
  const cur = recs.filter(recActive), box = $('recCal');
  if (!recs.length) { box.innerHTML = ''; $('calDay').innerHTML = ''; return; }
  const first = (new Date(SY, SM - 1, 1).getDay() + 6) % 7, tdy = SYM === CYM ? new Date().getDate() : 0;
  const byDay = {}; cur.filter(x => x.dia).forEach(x => { const d = recDay(x); (byDay[d] = byDay[d] || []).push(x); });
  let cells = ['L', 'M', 'M', 'J', 'V', 'S', 'D'].map(w => `<div class="wd">${w}</div>`).join('') + '<div></div>'.repeat(first);
  for (let d = 1; d <= DIM; d++) {
    const it = byDay[d] || [], tot = it.reduce((s, x) => s + x.monto, 0);
    cells += `<button data-cal="${d}" class="${d === tdy ? 'td ' : ''}${calSel === d ? 'sel' : ''}" aria-label="${d} de ${MESES[SM - 1]}${it.length ? ', ' + it.length + ' cobro' + (it.length > 1 ? 's' : '') : ''}">${d}${it.length ? `<span class="dots">${it.slice(0, 4).map(x => `<i class="${recSt(x)}"></i>`).join('')}</span><small>${esc('Q' + Math.round(tot).toLocaleString('en-US'))}</small>` : ''}</button>`;
  }
  const nf = cur.filter(x => !x.dia);
  box.innerHTML = `<div class="ch"><b>${esc(MESES[SM - 1].replace(/^./, c => c.toUpperCase()))} ${SY}</b><span class="hint" style="margin:0">Toca un día para ver o programar</span></div><div class="cgrid">${cells}</div>
  ${nf.length ? `<div class="nofix"><b>Sin día fijo este mes</b>${nf.map(x => `<span class="chip"><i class="${recDone(x) ? 'ok' : ''}"></i>${esc(x.nombre)} · ${esc(fmtQ(x.monto))}</span>`).join('')}</div>` : ''}
  <div class="legend">Estado:<i style="background:var(--pos)"></i>pagado<i style="background:var(--acc)"></i>hoy o no pagado<i style="background:var(--mut)"></i>próximo</div>`;
  renderCalDay();
}
function renderCalDay() {
  const p = $('calDay'); if (!calSel) { p.innerHTML = ''; return; }
  const it = recs.filter(x => recActive(x) && x.dia && recDay(x) === calSel);
  p.innerHTML = `<div class="dayp"><div class="row" style="justify-content:space-between"><b>${calSel} de ${esc(MESES[SM - 1])}</b><button class="sm" data-calx>Cerrar</button></div>
  ${it.length ? it.map(x => `<div class="it"><div>${esc(x.nombre)}<div class="hint" style="margin:0">${esc(fmtQ(x.monto))} · ${({ pagado: '✓ pagado', hoy: 'se cobra hoy', nopag: 'no pagado', prox: 'próximo' })[recState(x)] || ''}</div></div><div class="row">${recDone(x) ? `<button class="sm" data-calun="${esc(x.id)}">Marcar pendiente</button>` : canPay(x) ? `<button class="sm pri" data-calreg="${esc(x.id)}">Marcar como pagado</button>` : ''}<button class="sm" data-caled="${esc(x.id)}">Editar</button></div></div>`).join('') : '<p class="hint">No tienes cobros programados este día.</p>'}
  <div class="row" style="margin-top:10px"><button class="sm" data-caladd="${calSel}">Programar un recurrente el día ${calSel}</button></div></div>`;
}
document.addEventListener('click', e => {
  const dp = e.target.closest('.panel [data-day]');
  if (dp) { const pk = dp.closest('.dpick'); pk.querySelector('[data-k="dia"]').value = dp.dataset.day; pk.querySelectorAll('[data-day]').forEach(b => b.setAttribute('aria-pressed', b === dp)); return; }
  const c = e.target.closest('[data-cal]'); if (c) { const d = +c.dataset.cal; calSel = calSel === d ? null : d; renderCal(); return; }
  if (e.target.closest('[data-calx]')) { calSel = null; renderCal(); return; }
  const ca = e.target.closest('[data-caladd]'); if (ca) { openRec('add', null, +ca.dataset.caladd); $('addRecPanel').scrollIntoView({ behavior: 'smooth', block: 'start' }); return; }
  const cr = e.target.closest('[data-calreg]'), ce = e.target.closest('[data-caled]'), cu = e.target.closest('[data-calun]');
  if (cr || ce || cu) { const id = (cr || ce || cu).dataset[cr ? 'calreg' : ce ? 'caled' : 'calun']; openRec(cr ? 'reg' : ce ? 'edit' : 'unreg', id); const s = cardSlot('rec-' + id); if (s) s.parentElement.scrollIntoView({ behavior: 'smooth', block: 'start' }); }
});

// ------------------------------------------------------------ Visual (Sankey)
let vYM = CYM; // mismo que SYM
const CATC = { 'Gastos sociales': '#e8879e', 'Servicios': '#d9a93b', 'Inversiones': '#2f9e6b', 'Deudas': '#c94f4f', 'Otros gastos': '#5fa8d3' };
const PAL = ['#8f7bd6', '#f08a4b', '#6cc3b9', '#b0855a', '#d46fb4', '#7f9c3a'];
const C_IN = '#22a05a', C_FREE = '#8fd4a8', C_GAP = '#ff4a1c';
const colorAuto = c => CATC[c] || PAL[Math.max(0, cfg.cats.indexOf(c)) % PAL.length];
const catColor = c => cfg.color[c] || colorAuto(c);
function minYM() { let m = CYM; rows.forEach(r => { const v = r.f.y * 100 + r.f.m; if (v < m) m = v; }); incs.forEach(x => { if (x.desde < m) m = x.desde; }); return m; }
const nextYM = ym => ym % 100 === 12 ? (Math.floor(ym / 100) + 1) * 100 + 1 : ym + 1;
function visData(ym) {
  const y = Math.floor(ym / 100), m = ym % 100, mr = rows.filter(r => r.f.y === y && r.f.m === m);
  const src = [];
  incs.filter(x => activeIn(x, ym) && x.monto > 0).forEach(x => src.push({ name: x.nombre, val: x.monto, col: C_IN }));
  const ex = {}; mr.filter(r => tipoDe(r) === 'Ingreso').forEach(r => { const k = r.sub || r.desc || r.cat; ex[k] = (ex[k] || 0) + r.monto; });
  Object.entries(ex).forEach(([k, v]) => src.push({ name: k, val: v, col: '#5cc489' }));
  const cm = {};
  mr.filter(r => tipoDe(r) !== 'Ingreso').forEach(r => { const c = r.cat || 'Sin categoría'; cm[c] = cm[c] || { name: c, val: 0, subs: {} }; cm[c].val += r.monto; const s = r.sub || 'Sin subcategoría'; cm[c].subs[s] = (cm[c].subs[s] || 0) + r.monto; });
  const cats = Object.values(cm).sort((a, b) => b.val - a.val).map(c => ({ name: c.name, val: c.val, col: catColor(c.name), subs: Object.entries(c.subs).sort((a, b) => b[1] - a[1]).map(([n, v]) => ({ name: n, val: v })) }));
  const tin = src.reduce((s, x) => s + x.val, 0), tout = cats.reduce((s, x) => s + x.val, 0);
  if (tout > tin) src.push({ name: 'Faltante', val: tout - tin, col: C_GAP });
  else if (tin > tout) cats.push({ name: 'Disponible', val: tin - tout, col: C_FREE, subs: [] });
  return { src, cats, tin, tout, T: Math.max(tin, tout) };
}
let vZoom = null;
function zoomCat(nombre, desde) {
  if (!nombre || nombre === 'Disponible' || nombre === 'Faltante') return;
  const ya = !!vZoom; vZoom = nombre;
  if (desde && desde.getBoundingClientRect) { const r = $('sk').getBoundingClientRect(), b = desde.getBoundingClientRect(); if (r.width && r.height) $('sk').style.setProperty('--zo', `${Math.round((b.left + b.width / 2 - r.left) / r.width * 100)}% ${Math.round((b.top + b.height / 2 - r.top) / r.height * 100)}%`); }
  if (!ya) try { history.pushState({ vz: 1 }, '', location.href); } catch (e) { /* noop */ }
  drawVis(); const s = $('sk'); s.classList.remove('zin'); void s.getBoundingClientRect(); s.classList.add('zin');
  window.scrollTo({ top: 0, behavior: 'smooth' });
}
function salirZoom(porAtras) {
  if (!vZoom) return; vZoom = null;
  if (!porAtras && history.state && history.state.vz) { ignorarAtras++; history.back(); }
  drawVis();
}
function drawZoom() {
  const svg = $('sk'), ym = vYM, y = Math.floor(ym / 100), m = ym % 100, mesN = MESES[m - 1], cat = vZoom, col = catColor(cat);
  const mr = rows.filter(r => r.f.y === y && r.f.m === m && r.cat === cat && tipoDe(r) !== 'Ingreso');
  const d = visData(ym), tot = mr.reduce((s, r) => s + r.monto, 0);
  const sm = {}; mr.forEach(r => { const s = r.sub || 'Sin subcategoría'; sm[s] = (sm[s] || 0) + r.monto; });
  const subs = Object.entries(sm).sort((a, b) => b[1] - a[1]);
  $('vHead').innerHTML = `<span style="color:${col}">${esc(cat)}</span> en ${esc(mesN)}: ${esc(fmtQ(tot))}${d.tin > 0 && tot ? ` · ${(tot / d.tin * 100).toFixed(1)}% de lo que entró` : ''}`;
  document.querySelector('.vk').innerHTML = `<div>Total<b>${esc(fmtQ(tot))}</b></div><div>Movimientos<b>${mr.length}</b></div><div>Promedio<b>${esc(fmtQ(mr.length ? tot / mr.length : 0))}</b></div>`;
  $('vHint').textContent = 'Toca fuera del diagrama o usa Atrás para volver a la vista general.';
  $('vMovs').hidden = !mr.length;
  $('vMovs').innerHTML = mr.slice().sort((a, b) => (b.f.d - a.f.d) || b.n - a.n).map(r => `<li><b>${esc(r.desc || r.sub || r.cat)}</b><span>${pad(r.f.d)}/${pad(r.f.m)} · ${esc(r.sub || 'Sin subcategoría')}${r.met ? ' · ' + esc(r.met) : ''}</span><em>${esc(fmtQ(r.monto))}</em></li>`).join('');
  if (!mr.length) { svg.innerHTML = `<text x="0" y="24">No hay salidas de ${esc(cat)} en ${esc(mesN)}.</text>`; svg.setAttribute('viewBox', '0 0 340 40'); svg.setAttribute('height', 40); $('vTab').innerHTML = ''; return; }
  const avail = $('visSec').querySelector('.wrap').clientWidth || 360, W = Math.max(320, Math.min(avail, 720)), NW = 14, GAP = 10, MIN = 38;
  const k = Math.max(240, subs.length * 62) / tot, X1 = W - Math.min(185, Math.round(W * 0.46));
  const hs = subs.map(([, v]) => Math.max(2, v * k)), colH = hs.reduce((s, x) => s + Math.max(x, MIN), 0) + GAP * (subs.length - 1), th = tot * k, H = Math.max(colH, th) + 20;
  const ty = (H - th) / 2; let yy = (H - colH) / 2, o = 0, out = '';
  subs.forEach(([n, v], i) => {
    const h2 = hs[i], slot = Math.max(h2, MIN), y2 = yy + (slot - h2) / 2, w = v * k, y0 = ty + o, xm = (NW + X1) / 2; o += w;
    out += `<path d="M${NW},${y0}C${xm},${y0} ${xm},${y2} ${X1},${y2}L${X1},${y2 + h2}C${xm},${y2 + h2} ${xm},${y0 + w} ${NW},${y0 + w}Z" fill="${col}" fill-opacity=".42"/>`;
    out += `<rect x="${X1}" y="${y2}" width="${NW}" height="${h2}" rx="2" fill="${col}"/>`;
    const cy = y2 + h2 / 2, lx = X1 + NW + 8;
    out += `<text x="${lx}" y="${cy - 4}">${esc(n.length > 20 ? n.slice(0, 19) + '…' : n)}</text><text class="v" x="${lx}" y="${cy + 14}">${esc(fmtQ(v))} · ${(v / tot * 100).toFixed(0)}%</text>`;
    yy += slot + GAP;
  });
  out += `<rect x="0" y="${ty}" width="${NW}" height="${th}" rx="2" fill="${col}"/>`;
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`); svg.setAttribute('height', H); svg.style.minWidth = '0'; svg.classList.add('cmp', 'zm'); svg.innerHTML = out;
  $('vTab').innerHTML = subs.map(([n, v]) => `<tr><td><i style="background:${col}"></i>${esc(n)}</td><td>${esc(fmtQ(v))}</td><td>${(v / tot * 100).toFixed(1)}%</td></tr>`).join('');
}
function drawVis() {
  if (mode !== 'v') return;
  updNav();
  if (vZoom && loaded) { drawZoom(); return; }
  $('sk').classList.remove('zm');
  $('vMovs').hidden = true; $('vHint').textContent = 'El grosor de cada banda es proporcional al monto. Toca una categoría para verla de cerca.';
  if (!document.querySelector('.vk #vIn')) document.querySelector('.vk').innerHTML = '<div>Entró<b id="vIn">—</b></div><div>Salió<b id="vOut">—</b></div><div>Quedó<b id="vBal">—</b></div>';

  const svg = $('sk');
  if (!loaded) { svg.innerHTML = ''; $('vHead').textContent = 'Todavía no hay datos descargados.'; return; }
  const d = visData(vYM), mesN = MESES[vYM % 100 - 1];
  $('vIn').textContent = fmtQ(d.tin); $('vOut').textContent = fmtQ(d.tout); $('vBal').textContent = fmtQ(d.tin - d.tout);
  const pct = d.tin > 0 ? d.tout / d.tin * 100 : 0;
  $('vHead').innerHTML = d.T === 0 ? `No hay movimientos en ${esc(mesN)}.` : d.tout > d.tin ? `En ${esc(mesN)} gastaste <b>${esc(fmtQ(d.tout - d.tin))}</b> más de lo que entró.` : `En ${esc(mesN)} salió <b>${pct.toFixed(1)}%</b> de lo que entró${d.cats[0] && d.cats[0].name !== 'Disponible' ? `; lo más grande fue ${esc(d.cats[0].name)}.` : '.'}`;
  if (d.T === 0) { svg.innerHTML = ''; svg.setAttribute('height', 0); $('vTab').innerHTML = ''; return; }
  const avail = $('visSec').querySelector('.wrap').clientWidth || 720, compact = avail < 640;
  const W = compact ? Math.max(340, avail) : Math.max(720, avail), NW = compact ? 10 : 12, GAP = compact ? 8 : 10, MIN = compact ? 28 : 30;
  const leaves = d.cats.reduce((s, c) => s + Math.max(1, c.subs.length), 0);
  const k = Math.max(260, leaves * 34, d.src.length * 44) / d.T;
  const cols = [d.src.map(x => Object.assign({}, x)), [{ name: 'Total del mes', val: d.T, col: '#7d8796' }], d.cats.map(x => Object.assign({}, x)), []];
  cols[2].forEach(c => c.subs.forEach(s => cols[3].push({ name: s.name, val: s.val, col: c.col, parent: c })));
  const X = [150, 0, 0, W - 170]; X[1] = X[0] + (X[3] - X[0]) * 0.3; X[2] = X[0] + (X[3] - X[0]) * 0.62;
  if (compact) { X[0] = 0; X[1] = 0; X[3] = W - 112; X[2] = Math.round(X[3] * 0.5); }
  const colH = cols.map(cl => cl.reduce((s, n) => s + Math.max(n.val * k, MIN), 0) + GAP * Math.max(0, cl.length - 1));
  const H = Math.max(...colH) + 24;
  const st = cols.map((cl, i) => (H - colH[i]) / 2); st[3] = Math.min(st[3], st[2]); if (st[3] + colH[3] > H - 12) st[3] = H - 12 - colH[3];
  cols.forEach((cl, i) => { let yy = st[i]; cl.forEach(n => { n.h = Math.max(1.5, n.val * k); n.slot = Math.max(n.h, MIN); n.y = yy + (n.slot - n.h) / 2; n.x = X[i]; n.o = 0; n.ii = 0; yy += n.slot + GAP; }); });
  const links = [];
  if (compact) { cols[0].forEach(s => cols[2].forEach(c => links.push([s, c, s.val * c.val / d.T, c.col]))); }
  else { cols[0].forEach(s => links.push([s, cols[1][0], s.val, s.col])); cols[2].forEach(c => links.push([cols[1][0], c, c.val, c.col])); }
  cols[3].forEach(s => links.push([s.parent, s, s.val, s.col]));
  const zc = n => n && cfg.cats.includes(n.name) ? ` data-cat="${esc(n.name)}"` : '';
  const band = (a, b, v, col) => { const w = v * a.h / a.val, w2 = v * b.h / b.val; const y0 = a.y + a.o, y1 = b.y + b.ii; a.o += w; b.ii += w2; const x0 = a.x + NW, x1 = b.x, xm = (x0 + x1) / 2;
    return `<path${zc(b.parent || b)} d="M${x0},${y0}C${xm},${y0} ${xm},${y1} ${x1},${y1}L${x1},${y1 + w2}C${xm},${y1 + w2} ${xm},${y0 + w} ${x0},${y0 + w}Z" fill="${col}" fill-opacity=".42"/>`; };
  let out = links.map(l => band(...l)).join('');
  cols.forEach((cl, i) => cl.forEach(n => {
    if (compact && i === 1) return;
    const dc = i >= 2 ? zc(n.parent || n) : '';
    out += `<rect${dc} x="${n.x}" y="${n.y}" width="${NW}" height="${n.h}" rx="2" fill="${n.col}"/>`;
    if (i === 0) return; // las fuentes (Salario, etc.) ya se ven en "Entró"
    // categorías: etiqueta a la izquierda de su tronco; subcategorías: a la derecha (no hay nada después)
    const izq = i === 2, cy = n.y + n.h / 2, lx = izq ? n.x - (compact ? 6 : 8) : n.x + NW + (compact ? 5 : 8), anc = izq ? 'end' : 'start', cls = i === 1 ? ' class="c1"' : '';
    out += `<text${dc} x="${lx}" y="${cy - 3}" text-anchor="${anc}"${cls}>${esc(compact && n.name.length > 16 ? n.name.slice(0, 15) + '…' : n.name)}</text><text${dc} class="v" x="${lx}" y="${cy + 12}" text-anchor="${anc}">${esc(fmtQ(n.val))}${i >= 2 && d.tin > 0 ? ' · ' + (n.val / d.tin * 100).toFixed(1) + '%' : ''}</text>`;
  }));
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`); svg.setAttribute('height', H); svg.style.minWidth = compact ? '0' : W + 'px'; svg.classList.toggle('cmp', compact); svg.innerHTML = out;
  $('vTab').innerHTML = d.cats.map(c => `<tr><td>${cfg.cats.includes(c.name) ? `<button class="swb" data-color="${esc(c.name)}" style="background:${c.col}" aria-label="Cambiar color de ${esc(c.name)}"></button><button class="cn" data-zcat="${esc(c.name)}">${esc(c.name)}</button>` : `<i style="background:${c.col}"></i>${esc(c.name)}`}</td><td>${esc(fmtQ(c.val))}</td><td>${d.tin > 0 ? (c.val / d.tin * 100).toFixed(1) + '%' : '—'}</td></tr>`).join('');
}
// selector de mes compartido (fijo arriba en las tres pestañas)
function updNav() {
  const mn = minYM(); if (vYM < mn) vYM = mn; if (vYM > CYM) vYM = CYM;
  if (vYM !== SYM) { SYM = vYM; SY = Math.floor(vYM / 100); SM = vYM % 100; DIM = new Date(SY, SM, 0).getDate(); }
  $('vMes').textContent = ymLbl(vYM).replace(/^./, c => c.toUpperCase());
  $('vPrev').disabled = vYM <= mn; $('vNext').disabled = vYM >= CYM;
}
function irMes(ym) {
  vYM = ym; updNav(); calSel = null;
  if (mode === 'v') drawVis(); else { render(); renderInc(); renderRec(); }
}
$('vPrev').addEventListener('click', () => irMes(vYM % 100 === 1 ? (Math.floor(vYM / 100) - 1) * 100 + 12 : vYM - 1));
$('vNext').addEventListener('click', () => irMes(nextYM(vYM)));
// al bajar, el saldo se minimiza a una barra delgada fija arriba
(() => {
  let pend = false;
  const revisar = () => { pend = false; const navB = document.querySelector('nav.tabs').getBoundingClientRect().bottom, b = $('hpBar').getBoundingClientRect();
    document.body.classList.toggle('mini', mode !== 'v' && b.height > 0 && b.top < navB); };
  const pedir = () => { if (!pend) { pend = true; requestAnimationFrame(revisar); } };
  window.addEventListener('scroll', pedir, { passive: true }); window.addEventListener('resize', pedir); document.addEventListener('touchmove', pedir, { passive: true });
  setInterval(revisar, 700);
})();
if (window.ResizeObserver) { let vW = 0; new ResizeObserver(() => { const w = $('visSec').clientWidth; if (mode === 'v' && Math.abs(w - vW) > 8) { vW = w; drawVis(); } }).observe($('visSec')); }

// ------------------------------------------------------------ formulario de movimiento
function setForm(mv) {
  $('fFecha').value = mv.fecha || today();
  if (cfg.cats.includes(mv.categoria)) $('fCat').value = mv.categoria;
  fillSubs(); if ((cfg.subs[$('fCat').value] || []).includes(mv.subcategoria)) $('fSub').value = mv.subcategoria;
  $('fDesc').value = mv.descripcion || ''; $('fMonto').value = mv.monto ? String(mv.monto) : '';
  $('fMet').value = cfg.pagos.includes(mv.metodo) ? mv.metodo : ''; $('fNot').value = mv.notas || '';
  $('queue').textContent = queue.length ? `+${queue.length} pendiente${queue.length > 1 ? 's' : ''}` : '';
}
function setEditing(id) { editing = id; $('formSec').classList.toggle('editing', !!id); $('save').textContent = id ? 'Guardar cambios' : 'Guardar'; }
function clearForm() { setEditing(null); setForm({}); fillCats(false); catTocada = false; $('fSug').hidden = true; }
// Sugiere categoría, subcategoría y método según gastos anteriores con una descripción parecida
let catTocada = false, sugT = 0;
function sugerir() {
  const q = normT($('fDesc').value), box = $('fSug');
  if (editing || catTocada || q.length < 3) { box.hidden = true; return; }
  const w0 = q.split(/\s+/)[0], cand = [];
  rows.forEach(r => {
    if ((tipoDe(r) === 'Ingreso') !== (mode === 'i') || !r.desc || !cfg.cats.includes(r.cat)) return;
    const t = normT(r.desc); let s = 0;
    if (t === q) s = 3; else if (t.startsWith(q) || q.startsWith(t)) s = 2; else if (w0.length >= 3 && t.split(/\s+/)[0] === w0) s = 1;
    if (s) cand.push({ r, s });
  });
  if (!cand.length) { box.hidden = true; return; }
  const top = Math.max(...cand.map(c => c.s)), cnt = {};
  cand.filter(c => c.s === top).forEach(c => { const k = [c.r.cat, c.r.sub || '', c.r.met || ''].join('|'); cnt[k] = cnt[k] || { n: 0, ult: 0, r: c.r }; cnt[k].n++; cnt[k].ult = Math.max(cnt[k].ult, c.r.n || 0); });
  const best = Object.values(cnt).sort((a, b) => b.n - a.n || b.ult - a.ult)[0].r;
  if (!catsFor(mode).includes(best.cat)) { box.hidden = true; return; }
  $('fCat').value = best.cat; fillSubs();
  if ((cfg.subs[best.cat] || []).includes(best.sub)) $('fSub').value = best.sub;
  if (best.met && cfg.pagos.includes(best.met) && !$('fMet').value) $('fMet').value = best.met;
  box.innerHTML = `Sugerido por tus gastos anteriores: <b>${esc(best.cat)}${best.sub ? ' › ' + esc(best.sub) : ''}</b><button type="button" class="sm" id="sugNo">Cambiar</button>`;
  box.hidden = false;
}
$('fDesc').addEventListener('input', () => { clearTimeout(sugT); sugT = setTimeout(sugerir, 350); });
$('fDesc').addEventListener('blur', () => { clearTimeout(sugT); sugerir(); });
['fCat', 'fSub'].forEach(id => $(id).addEventListener('change', e => { if (e.isTrusted) { catTocada = true; $('fSug').hidden = true; } }));
$('fSug').addEventListener('click', e => { if (e.target.id === 'sugNo') { catTocada = true; $('fSug').hidden = true; $('fCat').focus(); } });

function interpret() {
  const text = $('txt').value.trim(); if (!text) { msg('Escribe o dicta primero el movimiento.', true); return; }
  if (!loaded) { msg('Primero conecta la app con tu hoja para cargar tus categorías.', true); return; }
  const todos = Voz.interpretar(text, { modo: mode, cats: cfg.cats, tipo: cfg.tipo, subs: cfg.subs, pagos: cfg.pagos, hoy: new Date() });
  const list = todos.filter(x => x.tipo === mode), otros = todos.length - list.length;
  const nota = otros ? ` También detecté ${otros} ${mode === 'g' ? 'ingreso' : 'gasto'}${otros > 1 ? 's' : ''}: ${mode === 'g' ? 'regístralo en Ingresos → Ingresos extra' : 'regístralo en Gastos'}.` : '';
  if (!list.length) { msg((todos.length ? `Eso parece ${mode === 'g' ? 'un ingreso' : 'un gasto'}.` : 'No encontré un monto. Prueba con algo como "gasté 125 en comida ayer".') + nota, true); return; }
  setEditing(null); queue = list.slice(1); setForm(list[0]); $('txt').value = ''; setDict(false);
  msg((list.length > 1 ? `Detecté ${list.length} movimientos. Revisa y guarda uno por uno.` : 'Revisa los datos y toca Guardar.') + nota);
}

async function save(ev) {
  ev.preventDefault(); if (busy) return;
  if (!loaded) { msg('Primero conecta la app con tu hoja (Ajustes de conexión).', true); return; }
  const f = pDate($('fFecha').value), monto = num($('fMonto').value), cat = $('fCat').value;
  if (!f) { msg('Elige una fecha.', true); return; }
  if (!(monto > 0)) { msg('Escribe un monto mayor que cero.', true); return; }
  if (!cat) { msg('Elige una categoría.', true); return; }
  const data = { fecha: isoF(f), cat, sub: $('fSub').value, desc: $('fDesc').value.trim(), monto: Math.round(monto * 100) / 100, met: $('fMet').value, notas: $('fNot').value.trim() };
  busy = true; $('save').disabled = true; const lbl = $('save').textContent; $('save').textContent = 'Guardando…'; msg('');
  try {
    if (editing) {
      await cambiarMov(editing, 'editar', data);
      msg(`Cambios guardados: ${fmtQ(data.monto)} en ${cat}${navigator.onLine ? '' : ' · se subirán cuando vuelva el internet'}.`); clearForm();
    } else {
      await crearMov(data);
      msg(`Guardado: ${fmtQ(data.monto)} en ${cat}${navigator.onLine ? '' : ' · se subirá cuando vuelva el internet'}.`);
      if (queue.length) setForm(queue.shift()); else clearForm();
    }
  } catch (e) { msg(errMsg(e), true); $('save').textContent = lbl; }
  busy = false; $('save').disabled = false; if (!editing) $('save').textContent = 'Guardar';
}
function startEdit(id) {
  const r = rows.find(x => x.id === id); if (!r) return; queue = [];
  const m = tipoDe(r) === 'Ingreso' ? 'i' : 'g'; if (m !== mode) { setMode(m, true); fillCats(true); } if (m === 'g' && sub !== 'n') setSub('n'); if (m === 'i' && isub !== 'x') setISub('x');
  setEditing(id); opts($('fCat'), cfg.cats.filter(c => isInc(c) === (m === 'i')).concat(cfg.cats.includes(r.cat) ? [] : [r.cat]), false);
  setForm({ fecha: isoF(r.f), categoria: r.cat, subcategoria: r.sub, descripcion: r.desc, monto: r.monto, metodo: r.met, notas: r.not });
  msg('Cambia lo que necesites y toca Guardar cambios.');
  $('formSec').scrollIntoView({ behavior: 'smooth', block: 'start' });
}
async function del(id) {
  const r = rows.find(x => x.id === id); if (!r || busy) return; busy = true; msg('Borrando…');
  try { await borrarMov(r); if (editing === id) clearForm(); msg('Movimiento borrado.'); }
  catch (e) { msg(errMsg(e), true); }
  busy = false;
}
function listClick(e) {
  if (!e.target.closest('button')) { const li = e.target.closest('li[data-id]'); if (li) { const was = li.classList.contains('open'); document.querySelectorAll('.list li.open').forEach(x => { x.classList.remove('open'); const a = x.querySelector('.delask'); if (a) a.remove(); }); if (!was) li.classList.add('open'); return; } }
  const ed = e.target.closest('[data-edit]'), d = e.target.closest('[data-del]'), ok = e.target.closest('[data-delok]'), no = e.target.closest('[data-delno]');
  if (ed) { startEdit(ed.dataset.edit); return; }
  if (d) { const li = d.closest('li'); if (li.querySelector('.delask')) return; const a = document.createElement('div'); a.className = 'delask'; a.innerHTML = `¿Borrar este movimiento? <button data-delok="${esc(li.dataset.id)}" class="pri">Sí, borrar</button><button data-delno>Cancelar</button>`; li.appendChild(a); }
  if (ok) del(ok.dataset.delok);
  if (no) no.closest('.delask').remove();
}
$('last').addEventListener('click', listClick);
$('fCat').addEventListener('change', fillSubs);
$('f').addEventListener('submit', save);
$('clr').addEventListener('click', () => { queue = []; clearForm(); msg(''); });
$('interp').addEventListener('click', interpret);
function setDict(open) { $('dictBox').hidden = !open; $('dTog').setAttribute('aria-expanded', open); $('dTog').textContent = open ? '✕ Cerrar' : '🎙 Escribir o dictar'; if (open) $('txt').focus(); }
$('dTog').addEventListener('click', () => setDict($('dictBox').hidden));

// ------------------------------------------------------------ voz (Web Speech API, requiere internet)
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
let recog = null, escuchando = false;
function vozDisponible() {
  const on = !!SR && navigator.onLine;
  $('mic').hidden = !on;
  $('aiHint').textContent = on ? 'Toca 🎙 o usa el micrófono del teclado. La app interpreta el texto y llena el formulario para que lo revises antes de guardar.'
    : 'Sin internet: usa el micrófono del teclado (funciona sin conexión si tienes el español descargado en tu teclado). La app interpreta el texto y llena el formulario.';
  if (!on && escuchando && recog) recog.stop();
}
$('mic').addEventListener('click', () => {
  if (!SR) return;
  if (escuchando && recog) { recog.stop(); return; }
  recog = new SR(); recog.lang = 'es-GT'; recog.interimResults = true; recog.continuous = false; recog.maxAlternatives = 1;
  recog.onresult = ev => {
    let fin = '', par = '';
    for (let i = ev.resultIndex; i < ev.results.length; i++) { const t = ev.results[i][0].transcript; if (ev.results[i].isFinal) fin += t; else par += t; }
    const p = $('partial'); p.hidden = !par; p.textContent = par;
    if (fin) { const t = $('txt'); t.value = (t.value ? t.value.trim() + ' ' : '') + fin.trim(); }
  };
  recog.onerror = ev => { msg(ev.error === 'not-allowed' ? 'Permite el micrófono para dictar, o usa el del teclado.' : ev.error === 'network' ? 'El dictado necesita internet. Usa el micrófono del teclado.' : 'No se pudo usar el micrófono. Usa el del teclado.', true); };
  recog.onend = () => { escuchando = false; $('mic').classList.remove('on'); $('mic').setAttribute('aria-label', 'Dictar'); $('partial').hidden = true; };
  try { recog.start(); escuchando = true; $('mic').classList.add('on'); $('mic').setAttribute('aria-label', 'Detener dictado'); } catch (e) { escuchando = false; }
});

// ------------------------------------------------------------ ajustes de conexión
function smsg(t, c) { const m = $('setMsg'); m.textContent = t || ''; m.className = c || ''; }
function openSetup(primera) {
  const c = API.conf || {};
  $('setUrl').value = c.url || ''; $('setKey').value = c.clave || '';
  $('closeSet').hidden = !!primera; smsg('');
  $('setInfo').innerHTML = primera ? '' : '<p>Los datos que ya están en el teléfono se conservan al cambiar la conexión.</p>';
  abrir('setup');
}
$('openSet').addEventListener('click', () => openSetup(false));
$('closeSet').addEventListener('click', () => cerrar('setup'));
$('setForm').addEventListener('submit', async e => {
  e.preventDefault();
  const url = $('setUrl').value.trim(), clave = $('setKey').value.trim();
  if (!/^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(url)) { smsg('La URL debe empezar con https://script.google.com/macros/s/ y terminar en /exec.', 'err'); return; }
  if (!clave) { smsg('Escribe tu clave secreta.', 'err'); return; }
  if (!navigator.onLine) { smsg('Necesitas internet para probar la conexión.', 'err'); return; }
  $('setBtn').disabled = true; smsg('Probando conexión…');
  try {
    await API.ping(url, clave);
    API.set({ url, clave }); await DB.set('conf', { url, clave });
    smsg('Conectado. Descargando tus datos…', 'ok');
    await Sync.ahora(true);
    if (Sync.estado.error) smsg(Sync.estado.error, 'err');
    else { smsg('¡Listo! Ya puedes usar la app, incluso sin internet.', 'ok'); setTimeout(() => cerrar('setup'), 900); }
  } catch (err) { smsg(textoError(err), 'err'); }
  $('setBtn').disabled = false;
});
$('syncBtn').addEventListener('click', () => Sync.ahora(true));
// menú lateral
$('menuBtn').addEventListener('click', () => { abrir('menu'); $('menuBtn').setAttribute('aria-expanded', 'true'); });
const cerrarMenu = () => { cerrar('menu'); $('menuBtn').setAttribute('aria-expanded', 'false'); };
$('menuClose').addEventListener('click', cerrarMenu); $('menuBg').addEventListener('click', cerrarMenu);
$('goInfo').addEventListener('click', () => {
  // el menú se cambia por Info en el mismo paso del historial (Atrás cierra Info)
  $('menu').hidden = true; $('menuBtn').setAttribute('aria-expanded', 'false');
  $('info').hidden = false; $('info').scrollTop = 0;
  try { history.replaceState({ ov: 'info' }, '', location.href); } catch (e) { /* noop */ }
});
$('closeInfo').addEventListener('click', () => cerrar('info'));
// tocar el estado muestra el mensaje completo
$('reload').addEventListener('click', () => Sync.ahora(true));

// ------------------------------------------------------------ navegación
$('tabG').addEventListener('click', () => setMode('g')); $('tabI').addEventListener('click', () => setMode('i')); $('tabV').addEventListener('click', () => setMode('v'));
$('subN').addEventListener('click', () => setSub('n')); $('subR').addEventListener('click', () => setSub('r'));
function fromHash() { const h = location.hash; if (h === '#visual') return ['v', null]; if (h === '#ingresos') return ['i', null]; if (h === '#recurrentes') return ['g', 'r']; if (h === '#gastos') return ['g', 'n']; return [null, null]; }
window.addEventListener('hashchange', () => { const [m, s] = fromHash(); if (m && m !== mode) setMode(m); if (s && s !== sub) setSub(s); });

// ------------------------------------------------------------ arranque
Sync.alCambiar(() => { if (!Sync.estado.subiendo) refresh(); else renderStatus(); });
window.addEventListener('online', renderStatus); window.addEventListener('offline', () => { renderStatus(); if (!$('ed').hidden) renderEd(); });
(async () => {
  let [m0, s0] = fromHash();
  try { if (!m0) { m0 = localStorage.getItem('gastosMode'); s0 = localStorage.getItem('gastosSub'); } setISub(localStorage.getItem('gastosISub') || 'f'); } catch (e) { setISub('f'); }
  sub = s0 === 'r' ? 'r' : 'n'; document.body.dataset.sub = sub; setSub(sub, true);
  setMode(m0 || 'g');
  $('fFecha').value = today();
  try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist(); } catch (e) { /* noop */ }
  let conf = null;
  try { conf = await DB.get('conf'); } catch (e) { msg('Este navegador no permite guardar datos en el teléfono. Abre la app en Chrome.', true); }
  if (conf) API.set(conf);
  await Sync.cargarUltima();
  await refresh();
  if (!conf) openSetup(true);
  else if (navigator.onLine) Sync.ahora();
})();

// service worker: guarda la app para abrir sin internet
if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  // Al haber versión nueva se aplica sola (si no estás a media captura), sin tener que abrir la app dos veces
  const habia = !!navigator.serviceWorker.controller;
  let recargando = false;
  const aplicar = () => {
    if (recargando) return;
    const ocupado = busy || editing || $('fMonto').value.trim() || $('txt').value.trim() || !['hist', 'ed', 'menu', 'info', 'colorSheet', 'conf'].every(k => $(k).hidden) || document.documentElement.classList.contains('locked');
    if (!ocupado) { recargando = true; location.reload(); return; }
    msg('Hay una versión nueva de la app. Se aplicará cuando termines lo que estás haciendo.');
    setTimeout(aplicar, 5000);
  };
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (habia) aplicar(); });
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then(reg => {
      // revisa si hay versión nueva cada vez que vuelves a la app
      document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && navigator.onLine) reg.update().catch(() => { /* noop */ }); });
    }).catch(() => { /* noop */ });
  });
}

// ------------------------------------------------------------ color de categorías (Visual)
const PALETA = ['#E24B4A', '#FF4F1F', '#EF9F27', '#FAC775', '#97C459', '#2F9E63', '#1D9E75', '#5DCAA5', '#378ADD', '#185FA5', '#7F77DD', '#534AB7', '#D4537E', '#ED93B1', '#D85A30', '#B0855A', '#888780', '#F3EEE9'];
let csCat = null, csCur = '', csH = 0, csS = 0, csV = 1, csAuto = false;
const hsvAHex = (h, s, v) => { const f = n => { const k = (n + h / 60) % 6; return Math.round((v - v * s * Math.max(0, Math.min(k, 4 - k, 1))) * 255); }; return '#' + [f(5), f(3), f(1)].map(x => x.toString(16).padStart(2, '0')).join('').toUpperCase(); };
function hexAHsv(c) { const m = /^#([0-9a-f]{6})$/i.exec(c); if (!m) return null; const n = parseInt(m[1], 16), r = (n >> 16 & 255) / 255, g = (n >> 8 & 255) / 255, b = (n & 255) / 255, mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn; let hh = 0; if (d) { hh = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; hh *= 60; if (hh < 0) hh += 360; } return [hh, mx ? d / mx : 0, mx]; }
function usadoPor(c) { return cfg.cats.find(n => n !== csCat && catColor(n).toUpperCase() === c); }
function csPintarRueda() {
  const cv = $('csWheel'), cx = cv.getContext('2d'), S = cv.width, R = S / 2, img = cx.createImageData(S, S);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const dx = x - R, dy = y - R, d = Math.hypot(dx, dy), i = (y * S + x) * 4; if (d > R) continue;
    const c = parseInt(hsvAHex((Math.atan2(dy, dx) * 180 / Math.PI + 360) % 360, d / R, csV).slice(1), 16);
    img.data[i] = c >> 16 & 255; img.data[i + 1] = c >> 8 & 255; img.data[i + 2] = c & 255; img.data[i + 3] = 255;
  }
  cx.putImageData(img, 0, 0);
  const a = csH * Math.PI / 180; cx.beginPath(); cx.arc(R + Math.cos(a) * csS * R, R + Math.sin(a) * csS * R, 14, 0, 7); cx.lineWidth = 5; cx.strokeStyle = '#fff'; cx.stroke();
}
function csPoner(c, desdeRueda) {
  csCur = c.toUpperCase();
  $('csPrev').style.background = csCur; $('csPrev2').style.background = csCur;
  if (document.activeElement !== $('csHex')) $('csHex').value = csCur;
  [...$('csPal').children].forEach(b => b.classList.toggle('sel', b.dataset.c === csCur));
  const u = usadoPor(csCur); $('csWarn').textContent = u ? `Ese color ya lo usa ${u}.` : '';
  if (!desdeRueda) { const t = hexAHsv(csCur); if (t) { [csH, csS, csV] = t; $('csBri').value = Math.round(csV * 100); if (!$('csAdv').hidden) csPintarRueda(); } }
}
function csModo(avanzado) { $('csAdv').hidden = !avanzado; $('csPalBox').hidden = avanzado; if (avanzado) csPintarRueda(); }
function abrirColor(nombre) {
  csCat = nombre; csAuto = false;
  $('csTitle').textContent = 'Color de ' + nombre;
  $('csPal').innerHTML = PALETA.map(c => `<button type="button" data-c="${c}" style="background:${c}" aria-label="Color ${c}"${usadoPor(c) ? ' class="used"' : ''}></button>`).join('');
  csModo(false); csPoner(catColor(nombre)); abrir('colorSheet');
}
$('vTab').addEventListener('click', e => { const b = e.target.closest('[data-color]'); if (b) abrirColor(b.dataset.color); });
$('csPal').addEventListener('click', e => { const b = e.target.closest('[data-c]'); if (b) { csAuto = false; csPoner(b.dataset.c); } });
$('csMore').addEventListener('click', () => csModo(true));
$('csAdvX').addEventListener('click', () => csModo(false));
$('csBg').addEventListener('click', () => cerrar('colorSheet'));
(() => {
  const cv = $('csWheel'); let dn = false;
  const tomar = e => { const r = cv.getBoundingClientRect(), x = (e.clientX - r.left) / r.width * 2 - 1, y = (e.clientY - r.top) / r.height * 2 - 1;
    csH = (Math.atan2(y, x) * 180 / Math.PI + 360) % 360; csS = Math.min(1, Math.hypot(x, y)); csAuto = false; csPoner(hsvAHex(csH, csS, csV), true); csPintarRueda(); };
  cv.addEventListener('pointerdown', e => { dn = true; cv.setPointerCapture(e.pointerId); tomar(e); });
  cv.addEventListener('pointermove', e => { if (dn) tomar(e); });
  cv.addEventListener('pointerup', () => { dn = false; });
})();
$('csBri').addEventListener('input', e => { csV = e.target.value / 100; csAuto = false; csPoner(hsvAHex(csH, csS, csV), true); csPintarRueda(); });
$('csHex').addEventListener('input', () => { let t = $('csHex').value.trim(); if (t[0] !== '#') t = '#' + t; if (/^#[0-9a-f]{6}$/i.test(t)) { csAuto = false; csPoner(t); } });
$('csReset').addEventListener('click', () => { csAuto = true; csPoner(colorAuto(csCat)); $('csWarn').textContent = 'Vuelve al color automático al guardar.'; });
$('csSave').addEventListener('click', async () => {
  if (busy) return;
  const color = csAuto ? '' : csCur, antes = cfg.color[csCat];
  if ((antes || '') === color || (!antes && color === colorAuto(csCat).toUpperCase())) { cerrar('colorSheet'); return; }
  if (!navigator.onLine) { $('csWarn').textContent = 'Necesitas conexión para guardar el color en tu hoja.'; return; }
  busy = true; $('csSave').textContent = 'Guardando…';
  try {
    if (color) cfg.color[csCat] = color; else delete cfg.color[csCat];
    drawVis(); cerrar('colorSheet');
    await enLinea({ action: 'catColor', nombre: csCat, color });
  } catch (e) {
    if (antes) cfg.color[csCat] = antes; else delete cfg.color[csCat]; drawVis();
    const c = csCur, n = csCat; abrirColor(n); csPoner(c); $('csWarn').textContent = 'No se pudo guardar: ' + errMsg(e);
  } finally { busy = false; $('csSave').textContent = 'Guardar'; }
});
// tocar un recurrente muestra u oculta sus opciones
document.addEventListener('click', e => {
  const c = e.target.closest('.card[data-card^="rec-"]');
  if (!c || e.target.closest('button, a, input, select, textarea, label, .slot')) return;
  const was = c.classList.contains('open');
  document.querySelectorAll('.card[data-card^="rec-"].open').forEach(x => x.classList.remove('open'));
  c.classList.toggle('open', !was);
});
// zoom de categorías en Visual: tocar una categoría la abre; tocar fuera del diagrama regresa
document.addEventListener('click', e => {
  if (mode !== 'v' || e.target.closest('.cs, #menu, #info, #hist, #ed, #setup')) return;
  const z = e.target.closest('[data-cat], [data-zcat]');
  if (!vZoom) { if (z && !e.target.closest('[data-color]')) zoomCat(z.getAttribute('data-cat') || z.getAttribute('data-zcat'), z); return; }
  if (e.target.closest('nav.tabs') || e.target.closest('#sk')) return;
  salirZoom();
});
// ------------------------------------------------------------ configuración: bloqueo con huella o PIN (solo este teléfono)
const LK = 'mg-bloqueo', USO = 'mg-uso';
const lkLeer = () => { try { return JSON.parse(localStorage.getItem(LK) || 'null') || { on: false, metodo: 'huella', min: 5 }; } catch (e) { return { on: false, metodo: 'huella', min: 5 }; } };
const lkGuardar = c => { try { localStorage.setItem(LK, JSON.stringify(c)); } catch (e) { /* noop */ } };
const marcarUso = () => { try { localStorage.setItem(USO, String(Date.now())); } catch (e) { /* noop */ } };
const b64 = buf => btoa(String.fromCharCode(...new Uint8Array(buf)));
const deB64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const azar = n => crypto.getRandomValues(new Uint8Array(n));
let lkOcupado = false, lkHasta = 0, lkFallos = 0, lkPausa = 0;
async function huellaDisponible() { try { return !!(window.PublicKeyCredential && await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable()); } catch (e) { return false; } }
async function crearHuella() {
  const cred = await navigator.credentials.create({ publicKey: {
    challenge: azar(32), rp: { name: 'Mis Gastos', id: location.hostname },
    user: { id: azar(16), name: 'Mis Gastos', displayName: 'Mis Gastos' },
    pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
    authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required', residentKey: 'discouraged' }, timeout: 60000 } });
  return b64(cred.rawId);
}
async function pedirHuella(id) {
  await navigator.credentials.get({ publicKey: { challenge: azar(32), rpId: location.hostname, allowCredentials: [{ type: 'public-key', id: deB64(id) }], userVerification: 'required', timeout: 60000 } });
}
async function hashPin(pin, sal) {
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits']);
  return b64(await crypto.subtle.deriveBits({ name: 'PBKDF2', salt: deB64(sal), iterations: 150000, hash: 'SHA-256' }, k, 256));
}
// pide la verificación del método actual (para desbloquear o para cambiar la configuración)
async function verificar(c, pin) {
  if (c.metodo === 'pin') { if (!pin) throw new Error('falta_pin'); if (await hashPin(pin, c.sal) !== c.hash) throw new Error('pin_mal'); return; }
  await pedirHuella(c.cred);
}
const lkErr = e => e && e.message === 'pin_mal' ? 'PIN incorrecto.' : e && e.message === 'falta_pin' ? 'Escribe tu PIN.' : e && e.name === 'NotAllowedError' ? 'Se canceló o no se reconoció. Intenta otra vez.' : 'No se pudo verificar. Intenta otra vez.';

// --- pantalla de bloqueo
function bloquear() {
  const c = lkLeer(); if (!c.on) return;
  document.documentElement.classList.add('locked'); $('lock').hidden = false;
  $('lockPin').hidden = c.metodo !== 'pin'; $('lockPinIn').value = ''; $('lockMsg').textContent = ''; $('lockHelp').hidden = true;
  if (c.metodo === 'pin') setTimeout(() => $('lockPinIn').focus(), 100); else setTimeout(desbloquear, 250);
}
async function desbloquear() {
  const c = lkLeer(); if (lkOcupado) return;
  if (Date.now() < lkPausa) { $('lockMsg').textContent = `Demasiados intentos. Espera ${Math.ceil((lkPausa - Date.now()) / 1000)} s.`; return; }
  lkOcupado = true;
  try {
    await verificar(c, $('lockPinIn').value.trim());
    lkFallos = 0; lkHasta = Date.now() + 4000; marcarUso();
    document.documentElement.classList.remove('locked'); $('lock').hidden = true;
  } catch (e) {
    if (e.message === 'pin_mal' && ++lkFallos >= 5) { lkPausa = Date.now() + 30000; lkFallos = 0; }
    $('lockMsg').textContent = lkErr(e); $('lockPinIn').value = '';
  } finally { lkOcupado = false; }
}
$('lockGo').addEventListener('click', desbloquear);
$('lockPinIn').addEventListener('keydown', e => { if (e.key === 'Enter') desbloquear(); });
$('lockPinIn').addEventListener('input', () => { const v = $('lockPinIn').value; if (v.length === 6) desbloquear(); });
$('lockFor').addEventListener('click', () => { $('lockHelp').hidden = !$('lockHelp').hidden; });
$('lockReset').addEventListener('click', async () => {
  if (!confirm('¿Reiniciar Mis Gastos en este teléfono? Se borra lo guardado aquí y tendrás que conectar la app de nuevo.')) return;
  try { localStorage.clear(); } catch (e) { /* noop */ }
  try { indexedDB.deleteDatabase('misgastos'); } catch (e) { /* noop */ }
  try { (await caches.keys()).forEach(k => caches.delete(k)); } catch (e) { /* noop */ }
  location.reload();
});
// al volver a la app (o abrirla) después del tiempo elegido, se bloquea
document.addEventListener('visibilitychange', () => {
  const c = lkLeer(); if (!c.on) return;
  if (document.visibilityState === 'hidden') { if (!document.documentElement.classList.contains('locked')) marcarUso(); return; }
  if (lkOcupado || Date.now() < lkHasta || document.documentElement.classList.contains('locked')) return;
  const u = +localStorage.getItem(USO) || 0;
  if (!c.min || Date.now() - u >= c.min * 60000) bloquear();
});
setInterval(() => { if (document.visibilityState === 'visible' && !document.documentElement.classList.contains('locked')) marcarUso(); }, 20000);
if (document.documentElement.classList.contains('locked')) bloquear(); else marcarUso();

// --- pantalla de Configuración
function pintarConf() {
  const c = lkLeer();
  [...$('lkOn').children].forEach(b => b.setAttribute('aria-checked', String((b.dataset.v === '1') === !!c.on)));
  [...$('lkMet').children].forEach(b => b.setAttribute('aria-checked', String(c.on && b.dataset.v === c.metodo)));
  $('lkOpts').hidden = !c.on && $('lkPinNew').hidden; $('lkMin').value = String(c.min);
}
$('goConf').addEventListener('click', () => {
  $('menu').hidden = true; $('menuBtn').setAttribute('aria-expanded', 'false');
  $('lkPinNew').hidden = true; $('lkMsg').textContent = ''; pintarConf();
  $('conf').hidden = false; $('conf').scrollTop = 0;
  try { history.replaceState({ ov: 'conf' }, '', location.href); } catch (e) { /* noop */ }
});
$('closeConf').addEventListener('click', () => cerrar('conf'));
const lkMsg = (t, ok) => { $('lkMsg').textContent = t; $('lkMsg').style.color = ok ? 'var(--pos)' : ''; };
// para quitar o cambiar el bloqueo hay que verificar primero el método actual
async function confirmarActual() {
  const c = lkLeer(); if (!c.on) return true;
  const pin = c.metodo === 'pin' ? prompt('Escribe tu PIN actual de Mis Gastos') : null;
  if (c.metodo === 'pin' && pin === null) return false;
  try { lkHasta = Date.now() + 60000; await verificar(c, pin); return true; } catch (e) { lkMsg(lkErr(e)); return false; } finally { lkHasta = Date.now() + 4000; }
}
async function activarHuella(c) {
  if (!await huellaDisponible()) { lkMsg('Este teléfono no permite usar la huella aquí. Usa el PIN de Mis Gastos.'); return false; }
  try { lkHasta = Date.now() + 90000; const id = await crearHuella(); lkGuardar({ on: true, metodo: 'huella', min: c.min, cred: id }); lkMsg('Listo: Mis Gastos pedirá tu huella en este teléfono.', true); return true; }
  catch (e) { lkMsg(e && e.name === 'NotAllowedError' ? 'Se canceló. El bloqueo no se activó.' : 'No se pudo activar la huella en este teléfono.'); return false; }
  finally { lkHasta = Date.now() + 4000; }
}
$('lkOn').addEventListener('click', async e => {
  const b = e.target.closest('[data-v]'); if (!b) return; const c = lkLeer(), si = b.dataset.v === '1';
  if (si === !!c.on) return;
  if (!si) { if (await confirmarActual()) { lkGuardar({ on: false, metodo: c.metodo, min: c.min }); $('lkPinNew').hidden = true; lkMsg('Bloqueo desactivado en este teléfono.', true); } pintarConf(); return; }
  $('lkOpts').hidden = false; lkMsg('Elige el método de bloqueo.', true);
  [...$('lkOn').children].forEach(x => x.setAttribute('aria-checked', String(x === b)));
});
$('lkMet').addEventListener('click', async e => {
  const b = e.target.closest('[data-v]'); if (!b) return; const c = lkLeer(), m = b.dataset.v;
  if (c.on && c.metodo === m) return;
  if (c.on && !await confirmarActual()) return;
  [...$('lkMet').children].forEach(x => x.setAttribute('aria-checked', String(x === b)));
  if (m === 'huella') { $('lkPinNew').hidden = true; await activarHuella(c); pintarConf(); }
  else { $('lkPinNew').hidden = false; $('lkPin1').value = ''; $('lkPin2').value = ''; $('lkPin1').focus(); lkMsg(''); }
});
$('lkPinSave').addEventListener('click', async () => {
  const a = $('lkPin1').value.trim(), b2 = $('lkPin2').value.trim(), c = lkLeer();
  if (!/^\d{4,6}$/.test(a)) { lkMsg('El PIN debe tener de 4 a 6 números.'); return; }
  if (a !== b2) { lkMsg('Los dos PIN no coinciden.'); return; }
  const sal = b64(azar(16)); lkGuardar({ on: true, metodo: 'pin', min: c.min, sal, hash: await hashPin(a, sal) });
  $('lkPinNew').hidden = true; lkMsg('Listo: Mis Gastos pedirá tu PIN en este teléfono.', true); pintarConf();
});
$('lkMin').addEventListener('change', () => { const c = lkLeer(); c.min = +$('lkMin').value; lkGuardar(c); lkMsg(c.on ? 'Tiempo guardado.' : 'Tiempo guardado; se usará al activar el bloqueo.', true); });

})();
