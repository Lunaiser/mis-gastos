/**
 * Mis Gastos · puente entre la app del teléfono y la hoja "Control de gastos personales".
 *
 * Publicar: Implementar > Nueva implementación > Aplicación web
 *   Ejecutar como: Yo   ·   Quién tiene acceso: Cualquier usuario
 * Clave: Configuración del proyecto > Propiedades del script > CLAVE = (tu clave secreta)
 *
 * GET  ?k=CLAVE                      -> copia de los datos (snapshot)
 * POST {"action":"sync","ops":[...],"rev":"...","leer":true}
 *      -> aplica crear/editar/borrar y, en el mismo viaje, devuelve los datos solo si cambiaron
 * GET  ?k=CLAVE&action=ping          -> prueba de conexión
 * POST body (text/plain, JSON): {"k":"CLAVE","action":"...", ...}
 */

const HOJA = {
  registro: 'Registro',
  config: 'Configuración',
  fijos: 'Ingresos fijos',
  recur: 'Gastos recurrentes'
};
const FILA0 = 5; // primera fila de datos (la fila 4 es el encabezado)

// Fórmulas que se calculan solas en cada fila nueva de Registro
const F_MES  = '=IF(INDEX(A:A,ROW())="","",MONTH(INDEX(A:A,ROW())))';
const F_ANIO = '=IF(INDEX(A:A,ROW())="","",YEAR(INDEX(A:A,ROW())))';
const F_TIPO = '=IF(INDEX(E:E,ROW())="","",IFERROR(INDEX(\'Configuración\'!$B$14:$B$23,MATCH(INDEX(E:E,ROW()),\'Configuración\'!$A$14:$A$23,0)),"Revisar categoría"))';
const F_FIJO_DES = '=IF(INDEX(C:C,ROW())="","",YEAR(INDEX(C:C,ROW()))*100+MONTH(INDEX(C:C,ROW())))';
const F_FIJO_HAS = '=IF(INDEX(D:D,ROW())="","",YEAR(INDEX(D:D,ROW()))*100+MONTH(INDEX(D:D,ROW())))';
const F_REC_DES  = '=IF(INDEX(G:G,ROW())="","",YEAR(INDEX(G:G,ROW()))*100+MONTH(INDEX(G:G,ROW())))';
const F_REC_HAS  = '=IF(INDEX(H:H,ROW())="","",YEAR(INDEX(H:H,ROW()))*100+MONTH(INDEX(H:H,ROW())))';

// ---------------------------------------------------------------- entrada

function doGet(e) {
  try {
    const p = (e && e.parameter) || {};
    revisarClave(p.k);
    if (p.action === 'ping') return json({ ok: true, ping: 'pong', hora: new Date().toISOString() });
    return json(Object.assign({ ok: true, rev: rev() }, leerTodo()));
  } catch (err) {
    return json({ ok: false, error: String(err.message || err) });
  }
}

function doPost(e) {
  let body;
  try {
    body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
  } catch (err) {
    return json({ ok: false, error: 'json_invalido' });
  }
  try {
    revisarClave(body.k);
  } catch (err) {
    return json({ ok: false, error: String(err.message || err) });
  }
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(25000)) return json({ ok: false, error: 'ocupado_reintenta' });
  try {
    const r = ejecutar(body);
    if (body.action !== 'sync') subirRev(); // cualquier cambio hecho desde la app cambia la versión
    SpreadsheetApp.flush();
    return json(Object.assign({ ok: true }, r || {}));
  } catch (err) {
    console.error(err && err.stack || err);
    return json({ ok: false, error: String(err.message || err), donde: lineaDe(err) });
  } finally {
    lock.releaseLock();
  }
}

function lineaDe(err) { const m = String(err && err.stack || '').match(/Code(?:\.gs)?:(\d+)/); return m ? 'línea ' + m[1] : ''; }
function json(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

function revisarClave(k) {
  const clave = PropertiesService.getScriptProperties().getProperty('CLAVE');
  if (!clave) throw new Error('clave_no_configurada');
  if (!k || String(k) !== clave) throw new Error('clave_incorrecta');
}

// ---------------------------------------------------------------- acciones

function ejecutar(b) {
  switch (b.action) {
    case 'sync':        return sincronizar(b.ops || [], b);
    case 'movEditar':   return movEditar(b.id, b.data);
    case 'movBorrar':   return movBorrar(b.id);
    case 'fijoAgregar': return fijoAgregar(b.data);
    case 'fijoEditar':  return fijoEditar(b.id, b.data);
    case 'fijoCambiar': return fijoCambiar(b.id, b.nuevoId, b.monto, b.desde);
    case 'fijoTerminar':return fijoTerminar(b.id, b.hasta);
    case 'fijoEliminar':return borrarPorId(HOJA.fijos, 8, b.id);
    case 'recAgregar':  return recAgregar(b.data);
    case 'recEditar':   return recEditar(b.id, b.data);
    case 'recTerminar': return recTerminar(b.id, b.hasta);
    case 'recEliminar': return borrarPorId(HOJA.recur, 12, b.id);
    case 'catAgregar':  return catAgregar(b.nombre, b.tipo);
    case 'catEditar':   return catEditar(b.anterior, b.nombre, b.tipo);
    case 'catEliminar': return catEliminar(b.nombre);
    case 'catColor':    return catColor(b.nombre, b.color);
    case 'subAgregar':  return subAgregar(b.cat, b.nombre);
    case 'subRenombrar':return subRenombrar(b.cat, b.anterior, b.nombre);
    case 'subEliminar': return subEliminar(b.cat, b.nombre);
    case 'metAgregar':  return metAgregar(b.nombre);
    case 'metRenombrar':return metRenombrar(b.anterior, b.nombre);
    case 'metEliminar': return metEliminar(b.nombre);
    default: throw new Error('accion_desconocida');
  }
}

// --- movimientos (Registro, columnas A:K, K = id)

// Aplica la cola del teléfono y, en el mismo viaje, devuelve los datos si cambiaron desde la versión que tiene el teléfono
function sincronizar(ops, b) {
  const sh = hoja(HOJA.registro);
  const procesados = [], fallidos = [];
  let cambios = 0;
  // 1) ediciones y borrados, uno por uno y en orden (el más reciente gana)
  ops.forEach(function (op) {
    if (!op || !op.id || (op.operacion !== 'editar' && op.operacion !== 'borrar')) return;
    try {
      if (op.operacion === 'borrar') { if (!borrarPorId(HOJA.registro, 11, op.id).yaNoExistia) cambios++; }
      else {
        let fila = null;
        try { fila = filaPorId(sh, 11, op.id); } catch (e) { if (String(e.message) !== 'no_encontrado') throw e; }
        if (fila) { escribirMov(sh, fila, [filaMov(op.data || {}, op.id)]); formatoMov(sh, fila, 1); cambios++; }
      }
      procesados.push(op.id);
    } catch (e) { fallidos.push({ id: op.id, error: String(e.message || e), donde: lineaDe(e) }); }
  });
  // 2) movimientos nuevos, todos juntos; si el id ya existe (reintento) se actualiza en vez de duplicarse
  const ids = idsDe(sh, 11), filas = [];
  ops.forEach(function (op) {
    if (!op || !op.id || (op.operacion && op.operacion !== 'crear')) return;
    try {
      const f = filaMov(op.data || {}, op.id);
      if (ids[op.id]) {
        const fila = filaPorId(sh, 11, op.id);
        escribirMov(sh, fila, [f]); formatoMov(sh, fila, 1);
      } else if (!filas.some(function (x) { return x[10] === op.id; })) filas.push(f);
      procesados.push(op.id); cambios++;
    } catch (e) { fallidos.push({ id: op.id, error: String(e.message || e), donde: lineaDe(e) }); }
  });
  if (filas.length) {
    const fila = ultimaFila(sh, 1) + 1;
    escribirMov(sh, fila, filas);
    formatoMov(sh, fila, filas.length);
  }
  if (cambios) { SpreadsheetApp.flush(); subirRev(); }
  const out = { procesados: procesados, fallidos: fallidos, agregados: filas.length, rev: rev() };
  if (b && b.leer) {
    if (!b.forzar && b.rev && b.rev === out.rev) out.sinCambios = true;
    else out.datos = leerTodo();
  }
  return out;
}

// --- versión de los datos: cambia con cada escritura, para que el teléfono solo descargue cuando hay algo nuevo
function rev() {
  const p = PropertiesService.getScriptProperties();
  let r = p.getProperty('REV');
  if (!r) { r = nuevaRev(); p.setProperty('REV', r); }
  return r;
}
function subirRev() { PropertiesService.getScriptProperties().setProperty('REV', nuevaRev()); }
function nuevaRev() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }
// Si editas la hoja a mano, la versión también cambia
function onEdit(e) { try { subirRev(); } catch (err) { /* noop */ } }

function filaMov(d, id) {
  const f = fechaPartes(d.fecha);
  return [
    '=DATE(' + f.y + ',' + f.m + ',' + f.d + ')', F_MES, F_ANIO, F_TIPO,
    texto(d.cat), texto(d.sub), texto(d.desc), numero(d.monto), texto(d.met), texto(d.notas), id
  ];
}

// La hoja tiene una tabla de Google en A:J y el id va en K, fuera de la tabla.
// Google no deja escribir un rango que cruza el borde de una tabla, así que se escribe en dos partes.
function escribirMov(sh, fila, filas) {
  sh.getRange(fila, 1, filas.length, 10).setValues(filas.map(function (f) { return f.slice(0, 10); }));
  sh.getRange(fila, 11, filas.length, 1).setValues(filas.map(function (f) { return [f[10]]; }));
}

// El formato es solo visual. La tabla de Google solo acepta formato columna por columna,
// y los cambios se aplican al hacer flush; por eso va de a una columna y con su propio flush.
function formatoMov(sh, fila, n) {
  [[1, 'dd/mm/yyyy'], [2, '0'], [3, '0'], [8, '"Q"#,##0.00']].forEach(function (c) {
    try { sh.getRange(fila, c[0], n, 1).setNumberFormat(c[1]); SpreadsheetApp.flush(); }
    catch (e) { console.warn('formato col ' + c[0] + ': ' + e.message); }
  });
}

function movEditar(id, d) {
  const sh = hoja(HOJA.registro), fila = filaPorId(sh, 11, id);
  escribirMov(sh, fila, [filaMov(d || {}, id)]);
  formatoMov(sh, fila, 1);
  return { id: id };
}

function movBorrar(id) { return borrarPorId(HOJA.registro, 11, id); }

// --- ingresos fijos (A:H, H = id)

function filaFijo(d, id) {
  return [texto(d.nombre), numero(d.monto), mesInicio(d.desde), d.hasta ? mesFin(d.hasta) : '', texto(d.notas), F_FIJO_DES, F_FIJO_HAS, id];
}
function fijoAgregar(d) {
  const sh = hoja(HOJA.fijos);
  if (!d || !d.id) throw new Error('falta_id');
  if (idsDe(sh, 8)[d.id]) return { id: d.id, repetido: true };
  const fila = ultimaFila(sh, 1) + 1;
  sh.getRange(fila, 1, 1, 8).setValues([filaFijo(d, d.id)]);
  formatoFijo(sh, fila);
  return { id: d.id };
}
function fijoEditar(id, d) {
  const sh = hoja(HOJA.fijos), fila = filaPorId(sh, 8, id);
  sh.getRange(fila, 1, 1, 8).setValues([filaFijo(d || {}, id)]);
  formatoFijo(sh, fila);
  return { id: id };
}
function fijoCambiar(id, nuevoId, monto, desde) {
  const sh = hoja(HOJA.fijos), fila = filaPorId(sh, 8, id);
  const v = sh.getRange(fila, 1, 1, 8).getValues()[0];
  const desdeAnt = aaaamm(v[2]), nuevo = aaaammTxt(desde);
  if (!nuevo) throw new Error('mes_invalido');
  if (nuevo <= desdeAnt) { // empieza el mismo mes: solo cambia el monto
    sh.getRange(fila, 2).setValue(numero(monto));
    return { id: id, mismoMes: true };
  }
  if (!nuevoId) throw new Error('falta_id');
  if (idsDe(sh, 8)[nuevoId]) return { id: nuevoId, repetido: true };
  const hastaAnt = esFecha(v[3]) ? aaaamm(v[3]) : null;
  sh.getRange(fila, 4).setValue(mesFin(mesAnterior(nuevo)));
  const f2 = ultimaFila(sh, 1) + 1;
  sh.getRange(f2, 1, 1, 8).setValues([filaFijo({
    nombre: v[0], monto: monto, desde: desde,
    hasta: hastaAnt && hastaAnt >= nuevo ? mmTxt(hastaAnt) : '', notas: v[4]
  }, nuevoId)]);
  formatoFijo(sh, f2);
  return { id: nuevoId };
}
function fijoTerminar(id, hasta) {
  const sh = hoja(HOJA.fijos), fila = filaPorId(sh, 8, id);
  sh.getRange(fila, 4).setValue(mesFin(hasta));
  return { id: id };
}
function formatoFijo(sh, fila) {
  sh.getRange(fila, 2).setNumberFormat('"Q"#,##0.00');
  sh.getRange(fila, 3, 1, 2).setNumberFormat('dd/mm/yyyy');
}

// --- gastos recurrentes (A:M, L = id, M = cada cuántos meses: 1 mensual, 3, 6, 12 anual)

function filaRec(d, id) {
  return [texto(d.nombre), texto(d.cat), texto(d.sub), numero(d.monto), d.dia ? Number(d.dia) : '', texto(d.met),
    mesInicio(d.desde), d.hasta ? mesFin(d.hasta) : '', texto(d.notas), F_REC_DES, F_REC_HAS, id, cadaMeses(d.cada)];
}
function cadaMeses(v) { const n = parseInt(v, 10); return [1, 2, 3, 4, 6, 12].indexOf(n) >= 0 ? n : 1;
}
function recAgregar(d) {
  const sh = hoja(HOJA.recur);
  if (!d || !d.id) throw new Error('falta_id');
  if (idsDe(sh, 12)[d.id]) return { id: d.id, repetido: true };
  const fila = ultimaFila(sh, 1) + 1;
  sh.getRange(fila, 1, 1, 13).setValues([filaRec(d, d.id)]);
  formatoRec(sh, fila);
  return { id: d.id };
}
function recEditar(id, d) {
  const sh = hoja(HOJA.recur), fila = filaPorId(sh, 12, id);
  sh.getRange(fila, 1, 1, 13).setValues([filaRec(d || {}, id)]);
  formatoRec(sh, fila);
  return { id: id };
}
function recTerminar(id, hasta) {
  const sh = hoja(HOJA.recur), fila = filaPorId(sh, 12, id);
  sh.getRange(fila, 8).setValue(mesFin(hasta));
  return { id: id };
}
function formatoRec(sh, fila) {
  sh.getRange(fila, 4).setNumberFormat('"Q"#,##0.00');
  sh.getRange(fila, 7, 1, 2).setNumberFormat('dd/mm/yyyy');
}

// --- categorías, subcategorías y métodos (Configuración)
// Categorías: A14:B23 (A14 = Ingresos). Subcategorías: columna j de A27:J46 (j = fila de categoría - 14).
// Métodos de pago: M14:M23.

const PROTEGIDAS = ['Ingresos', 'Inversiones', 'Deudas'];

function cats() {
  const v = hoja(HOJA.config).getRange('A14:B23').getValues();
  return v.map(function (r, i) { return { nombre: String(r[0]).trim(), tipo: String(r[1]).trim(), fila: 14 + i }; });
}
function catFila(nombre) {
  const c = cats().filter(function (x) { return x.nombre === nombre; })[0];
  if (!c) throw new Error('categoria_no_encontrada');
  return c.fila;
}
function usosCategoria(nombre) {
  const reg = hoja(HOJA.registro), rec = hoja(HOJA.recur);
  const n1 = valoresCol(reg, 5).filter(function (x) { return x === nombre; }).length;
  const n2 = valoresCol(rec, 2).filter(function (x) { return x === nombre; }).length;
  return n1 + n2;
}
function catAgregar(nombre, tipo) {
  nombre = limpio(nombre);
  const cs = cats();
  if (cs.some(function (c) { return c.nombre.toLowerCase() === nombre.toLowerCase(); })) throw new Error('ya_existe');
  const libre = cs.filter(function (c) { return c.fila > 14 && !c.nombre; })[0];
  if (!libre) throw new Error('maximo_10_categorias');
  const sh = hoja(HOJA.config), col = libre.fila - 14 + 1;
  sh.getRange(27, col, 20, 1).clearContent();
  sh.getRange(libre.fila, 1, 1, 2).setValues([[nombre, tipo || 'Gasto']]);
  sh.getRange(libre.fila, 4).clearContent();
  return { nombre: nombre };
}
function catEditar(anterior, nombre, tipo) {
  nombre = limpio(nombre);
  const fila = catFila(anterior), sh = hoja(HOJA.config);
  if (nombre !== anterior) {
    if (PROTEGIDAS.indexOf(anterior) >= 0) throw new Error('categoria_protegida');
    if (cats().some(function (c) { return c.nombre.toLowerCase() === nombre.toLowerCase(); })) throw new Error('ya_existe');
  }
  sh.getRange(fila, 1, 1, 2).setValues([[nombre, tipo || sh.getRange(fila, 2).getValue()]]);
  let n = 0;
  if (nombre !== anterior) {
    n += reemplazarEnCol(hoja(HOJA.registro), 5, anterior, nombre);
    n += reemplazarEnCol(hoja(HOJA.recur), 2, anterior, nombre);
  }
  return { nombre: nombre, actualizados: n };
}
function catEliminar(nombre) {
  if (PROTEGIDAS.indexOf(nombre) >= 0) throw new Error('categoria_protegida');
  const n = usosCategoria(nombre);
  if (n) throw new Error('categoria_en_uso:' + n);
  const fila = catFila(nombre), sh = hoja(HOJA.config), col = fila - 14 + 1;
  sh.getRange(fila, 1, 1, 4).clearContent();
  sh.getRange(27, col, 20, 1).clearContent();
  return { nombre: nombre };
}
// Color de la categoría para el Visual (Configuración, columna D). Vacío = color automático.
function catColor(nombre, color) {
  const c = String(color || '').trim().toUpperCase();
  if (c && !/^#[0-9A-F]{6}$/.test(c)) throw new Error('color_invalido');
  hoja(HOJA.config).getRange(catFila(nombre), 4).setValue(c);
  return { nombre: nombre, color: c };
}
function subRango(cat) { return hoja(HOJA.config).getRange(27, catFila(cat) - 14 + 1, 20, 1); }
function subAgregar(cat, nombre) {
  nombre = limpio(nombre);
  const r = subRango(cat), v = r.getValues().map(function (x) { return String(x[0]).trim(); });
  if (v.some(function (x) { return x.toLowerCase() === nombre.toLowerCase(); })) throw new Error('ya_existe');
  const i = v.indexOf('');
  if (i < 0) throw new Error('maximo_20_subcategorias');
  r.getCell(i + 1, 1).setValue(nombre);
  return { nombre: nombre };
}
function subRenombrar(cat, anterior, nombre) {
  nombre = limpio(nombre);
  const r = subRango(cat), v = r.getValues().map(function (x) { return String(x[0]).trim(); });
  const i = v.indexOf(anterior);
  if (i < 0) throw new Error('subcategoria_no_encontrada');
  if (v.some(function (x) { return x.toLowerCase() === nombre.toLowerCase(); })) throw new Error('ya_existe');
  r.getCell(i + 1, 1).setValue(nombre);
  const n = reemplazarDonde(hoja(HOJA.registro), 6, 5, cat, anterior, nombre) + reemplazarDonde(hoja(HOJA.recur), 3, 2, cat, anterior, nombre);
  return { nombre: nombre, actualizados: n };
}
function subEliminar(cat, nombre) {
  const r = subRango(cat), v = r.getValues().map(function (x) { return String(x[0]).trim(); });
  const i = v.indexOf(nombre);
  if (i < 0) throw new Error('subcategoria_no_encontrada');
  r.getCell(i + 1, 1).clearContent();
  return { nombre: nombre };
}
function metRango() { return hoja(HOJA.config).getRange('M14:M23'); }
function metAgregar(nombre) {
  nombre = limpio(nombre);
  const r = metRango(), v = r.getValues().map(function (x) { return String(x[0]).trim(); });
  if (v.some(function (x) { return x.toLowerCase() === nombre.toLowerCase(); })) throw new Error('ya_existe');
  const i = v.indexOf('');
  if (i < 0) throw new Error('maximo_10_metodos');
  r.getCell(i + 1, 1).setValue(nombre);
  return { nombre: nombre };
}
function metRenombrar(anterior, nombre) {
  nombre = limpio(nombre);
  const r = metRango(), v = r.getValues().map(function (x) { return String(x[0]).trim(); });
  const i = v.indexOf(anterior);
  if (i < 0) throw new Error('metodo_no_encontrado');
  if (v.some(function (x) { return x.toLowerCase() === nombre.toLowerCase(); })) throw new Error('ya_existe');
  r.getCell(i + 1, 1).setValue(nombre);
  const n = reemplazarEnCol(hoja(HOJA.registro), 9, anterior, nombre) + reemplazarEnCol(hoja(HOJA.recur), 6, anterior, nombre);
  return { nombre: nombre, actualizados: n };
}
function metEliminar(nombre) {
  const r = metRango(), v = r.getValues().map(function (x) { return String(x[0]).trim(); });
  const i = v.indexOf(nombre);
  if (i < 0) throw new Error('metodo_no_encontrado');
  r.getCell(i + 1, 1).clearContent();
  return { nombre: nombre };
}

// ---------------------------------------------------------------- lectura

function leerTodo() {
  const ss = SpreadsheetApp.getActive(), tz = ss.getSpreadsheetTimeZone();
  const conf = hoja(HOJA.config);
  const c = conf.getRange('A14:D23').getValues();
  const subs = conf.getRange('A27:J46').getValues();
  const met = conf.getRange('M14:M23').getValues();
  const categorias = c.map(function (r, i) {
    const col = String(r[3]).trim().toUpperCase();
    return { nombre: String(r[0]).trim(), tipo: String(r[1]).trim(), fila: 14 + i, color: /^#[0-9A-F]{6}$/.test(col) ? col : '',
      subs: subs.map(function (s) { return String(s[i]).trim(); }) };
  });
  const metodos = met.map(function (r) { return String(r[0]).trim(); });

  const reg = hoja(HOJA.registro), nReg = ultimaFila(reg, 1) - FILA0 + 1;
  const registro = nReg > 0 ? reg.getRange(FILA0, 1, nReg, 11).getValues().filter(function (r) { return esFecha(r[0]) && r[10]; }).map(function (r) {
    return { id: String(r[10]), fecha: Utilities.formatDate(r[0], tz, 'yyyy-MM-dd'), tipo: String(r[3]), cat: String(r[4]), sub: String(r[5]),
      desc: String(r[6]), monto: Number(r[7]) || 0, met: String(r[8]), notas: String(r[9]) };
  }) : [];

  const fj = hoja(HOJA.fijos), nF = ultimaFila(fj, 1) - FILA0 + 1;
  const fijos = nF > 0 ? fj.getRange(FILA0, 1, nF, 8).getValues().filter(function (r) { return r[0] && esFecha(r[2]) && r[7]; }).map(function (r) {
    return { id: String(r[7]), nombre: String(r[0]), monto: Number(r[1]) || 0, desde: aaaamm(r[2]),
      hasta: esFecha(r[3]) ? aaaamm(r[3]) : null, notas: String(r[4]) };
  }) : [];

  const rc = hoja(HOJA.recur), nR = ultimaFila(rc, 1) - FILA0 + 1;
  const recurrentes = nR > 0 ? rc.getRange(FILA0, 1, nR, Math.min(13, rc.getMaxColumns())).getValues().filter(function (r) { return r[0] && esFecha(r[6]) && r[11]; }).map(function (r) {
    const dia = parseInt(r[4], 10);
    return { id: String(r[11]), nombre: String(r[0]), cat: String(r[1]), sub: String(r[2]), monto: Number(r[3]) || 0,
      dia: dia >= 1 && dia <= 31 ? dia : null, met: String(r[5]), desde: aaaamm(r[6]),
      hasta: esFecha(r[7]) ? aaaamm(r[7]) : null, notas: String(r[8]), cada: cadaMeses(r[12]) };
  }) : [];

  return { hora: new Date().toISOString(), categorias: categorias, metodos: metodos, registro: registro, fijos: fijos, recurrentes: recurrentes };
}

// ---------------------------------------------------------------- utilidades

// En Apps Script las fechas que vienen de la hoja no siempre pasan "instanceof Date"; esta revisión sí funciona
function esFecha(v) { return Object.prototype.toString.call(v) === '[object Date]' && !isNaN(v.getTime()); }

function hoja(nombre) {
  const sh = SpreadsheetApp.getActive().getSheetByName(nombre);
  if (!sh) throw new Error('no_existe_la_hoja_' + nombre);
  return sh;
}
function ultimaFila(sh, col) {
  const max = sh.getMaxRows();
  if (max < FILA0) return FILA0 - 1;
  const v = sh.getRange(FILA0, col, max - FILA0 + 1, 1).getValues();
  for (let i = v.length - 1; i >= 0; i--) if (v[i][0] !== '' && v[i][0] !== null) return FILA0 + i;
  return FILA0 - 1;
}
function valoresCol(sh, col) {
  const n = ultimaFila(sh, 1) - FILA0 + 1;
  return n > 0 ? sh.getRange(FILA0, col, n, 1).getValues().map(function (r) { return String(r[0]).trim(); }) : [];
}
function idsDe(sh, col) {
  const o = {};
  valoresCol(sh, col).forEach(function (x) { if (x) o[x] = true; });
  return o;
}
function filaPorId(sh, col, id) {
  if (!id) throw new Error('falta_id');
  const v = valoresCol(sh, col), i = v.indexOf(String(id));
  if (i < 0) throw new Error('no_encontrado');
  return FILA0 + i;
}
function borrarPorId(nombreHoja, col, id) {
  const sh = hoja(nombreHoja);
  let fila;
  try { fila = filaPorId(sh, col, id); } catch (e) { if (String(e.message) === 'no_encontrado') return { id: id, yaNoExistia: true }; throw e; }
  sh.deleteRow(fila);
  return { id: id };
}
function reemplazarEnCol(sh, col, anterior, nuevo) {
  const n = ultimaFila(sh, 1) - FILA0 + 1;
  if (n <= 0) return 0;
  const r = sh.getRange(FILA0, col, n, 1), v = r.getValues();
  let c = 0;
  v.forEach(function (x) { if (String(x[0]).trim() === anterior) { x[0] = nuevo; c++; } });
  if (c) r.setValues(v);
  return c;
}
function reemplazarDonde(sh, col, colCat, cat, anterior, nuevo) {
  const n = ultimaFila(sh, 1) - FILA0 + 1;
  if (n <= 0) return 0;
  const cv = sh.getRange(FILA0, colCat, n, 1).getValues();
  const r = sh.getRange(FILA0, col, n, 1), v = r.getValues();
  let c = 0;
  v.forEach(function (x, i) { if (String(cv[i][0]).trim() === cat && String(x[0]).trim() === anterior) { x[0] = nuevo; c++; } });
  if (c) r.setValues(v);
  return c;
}
// Texto seguro: evita que algo escrito por el usuario se convierta en fórmula
function texto(s) { s = String(s == null ? '' : s).trim(); return /^[=+\-@]/.test(s) ? "'" + s : s; }
function limpio(s) { s = String(s == null ? '' : s).trim(); if (!s) throw new Error('nombre_vacio'); return texto(s); }
function numero(n) { const v = Number(n); if (!isFinite(v) || v < 0) throw new Error('monto_invalido'); return Math.round(v * 100) / 100; }
function fechaPartes(s) {
  const m = String(s || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) throw new Error('fecha_invalida');
  return { y: +m[1], m: +m[2], d: +m[3] };
}
function aaaammTxt(s) { const m = String(s || '').match(/^(\d{4})-(\d{1,2})$/); return m ? (+m[1]) * 100 + (+m[2]) : null; }
function mmTxt(ym) { return Math.floor(ym / 100) + '-' + ('0' + (ym % 100)).slice(-2); }
function aaaamm(d) { const tz = SpreadsheetApp.getActive().getSpreadsheetTimeZone(); return Number(Utilities.formatDate(d, tz, 'yyyyMM')); }
function mesAnterior(ym) { return ym % 100 === 1 ? (Math.floor(ym / 100) - 1) * 100 + 12 : ym - 1; }
function mesInicio(s) { const ym = typeof s === 'number' ? s : aaaammTxt(s); if (!ym) throw new Error('mes_invalido'); return '=DATE(' + Math.floor(ym / 100) + ',' + (ym % 100) + ',1)'; }
function mesFin(s) { const ym = typeof s === 'number' ? s : aaaammTxt(s); if (!ym) throw new Error('mes_invalido'); return '=DATE(' + Math.floor(ym / 100) + ',' + (ym % 100 + 1) + ',0)'; }

// ---------------------------------------------------------------- prueba manual
// Ejecuta esta función desde el editor (botón Ejecutar) para revisar que la lectura funciona.
function probarLectura() {
  const d = leerTodo();
  Logger.log('Categorías: ' + d.categorias.filter(function (c) { return c.nombre; }).length +
    ' · Movimientos: ' + d.registro.length + ' · Ingresos fijos: ' + d.fijos.length + ' · Recurrentes: ' + d.recurrentes.length);
}
