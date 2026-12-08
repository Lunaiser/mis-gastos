/* Mis Gastos · comunicación con el Apps Script y cola de sincronización */
'use strict';
const API = (() => {
  let conf = null; // { url, clave }
  const TIMEOUT = 30000;

  function err(code, message) { const e = new Error(message || code); e.code = code; return e; }

  async function req(url, opts) {
    const ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const t = ctl ? setTimeout(() => ctl.abort(), TIMEOUT) : null;
    let r;
    try {
      r = await fetch(url, Object.assign({ redirect: 'follow', cache: 'no-store' }, opts, ctl ? { signal: ctl.signal } : {}));
    } catch (e) {
      throw err('red', 'No hay conexión con el servidor.');
    } finally { if (t) clearTimeout(t); }
    let j;
    try { j = await r.json(); } catch (e) { throw err('respuesta', 'El servidor respondió algo inesperado. Revisa la URL del Apps Script.'); }
    if (!j || j.ok !== true) { const e = err((j && j.error) || 'servidor', (j && j.error) || 'Error del servidor'); e.donde = j && j.donde; throw e; }
    return j;
  }
  function need() { if (!conf || !conf.url || !conf.clave) throw err('sin_config', 'Falta conectar la app con tu hoja.'); }

  return {
    set(c) { conf = c; },
    get conf() { return conf; },
    ping(url, clave) { return req(`${url}?action=ping&k=${encodeURIComponent(clave)}&t=${Date.now()}`, { method: 'GET' }); },
    snapshot() { need(); return req(`${conf.url}?k=${encodeURIComponent(conf.clave)}&t=${Date.now()}`, { method: 'GET' }); },
    post(body) {
      need();
      // text/plain evita la verificación CORS previa; el script parsea el JSON
      return req(conf.url, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(Object.assign({}, body, { k: conf.clave })) });
    }
  };
})();

// Traduce códigos de error a mensajes entendibles
function textoError(e) {
  const c = (e && (e.code || e.message)) || '';
  if (c === 'red') return 'Sin conexión con el servidor. Se reintentará automáticamente.';
  if (c === 'clave_incorrecta') return 'La clave no coincide con la del Apps Script. Revísala en Ajustes.';
  if (c === 'clave_no_configurada') return 'Falta la propiedad CLAVE en el Apps Script.';
  if (c === 'sin_config') return 'Falta conectar la app con tu hoja (Ajustes).';
  if (c === 'respuesta') return e.message;
  if (c === 'ocupado_reintenta') return 'El servidor estaba ocupado. Se reintentará.';
  if (c === 'no_encontrado') return 'Ese registro ya no existe en la hoja. Actualiza.';
  if (c === 'categoria_protegida') return 'Esa categoría no se puede renombrar ni eliminar.';
  if (String(c).indexOf('categoria_en_uso') === 0) { const n = String(c).split(':')[1]; return `No se puede eliminar: tiene ${n} movimiento(s) o recurrente(s). Renómbrala o mueve esos registros.`; }
  if (c === 'ya_existe') return 'Ya existe uno con ese nombre.';
  if (c === 'maximo_10_categorias') return 'Ya tienes 10 categorías, el máximo.';
  if (c === 'maximo_20_subcategorias') return 'Esta categoría ya tiene 20 subcategorías, el máximo.';
  if (c === 'maximo_10_metodos') return 'Ya tienes 10 métodos, el máximo.';
  if (c === 'fecha_invalida') return 'La fecha no es válida.';
  if (c === 'monto_invalido') return 'El monto no es válido.';
  return 'Algo falló: ' + c + (e && e.donde ? ` (${e.donde})` : '');
}

const Sync = (() => {
  let corriendo = false, repetir = false, fallos = 0, timer = null, proximo = 0;
  const LOTE = 50;
  const listeners = [];
  const estado = { online: navigator.onLine, subiendo: false, ultimo: null, error: null, proximo: 0 };

  function avisar() { listeners.forEach(f => { try { f(estado); } catch (e) { /* noop */ } }); }
  function programar(ms) {
    clearTimeout(timer);
    proximo = Date.now() + ms; estado.proximo = proximo;
    timer = setTimeout(() => ejecutar(false), ms);
  }

  const COMPLETA = 30 * 60000; // cada 30 min se descarga todo aunque no haya cambios (por si editaste la hoja a mano)

  // Marca el resultado de un lote sin pisar lo que el usuario cambió mientras viajaba
  async function marcar(lote, procesados, fallidos) {
    const ok = new Set(procesados || []), mal = {};
    (fallidos || []).forEach(f => { mal[f.id] = f; });
    const actuales = {}; (await DB.cola()).forEach(o => { actuales[o.id] = o; });
    const ahora = Date.now();
    for (const o of lote) {
      const cur = actuales[o.id];
      if (!cur) continue;
      if (cur.actualizadoEn !== o.actualizadoEn) { // cambió durante el envío: se queda pendiente con su versión nueva
        if (ok.has(o.id) && cur.operacion === 'crear') { cur.operacion = 'editar'; await DB.put(cur); }
        continue;
      }
      if (ok.has(o.id)) { cur.estado = 'enviado'; cur.error = null; }
      else if (mal[o.id]) { cur.estado = 'error'; cur.error = textoError({ code: mal[o.id].error, donde: mal[o.id].donde }); cur.intentos = (cur.intentos || 0) + 1; }
      else continue;
      cur.actualizadoEn = ahora; o.actualizadoEn = ahora; await DB.put(cur);
    }
  }

  // Servidor anterior (sin versiones): las ediciones y borrados van una por una
  async function legado(o) {
    try {
      if (o.operacion === 'borrar') await API.post({ action: 'movBorrar', id: o.id });
      else await API.post({ action: 'movEditar', id: o.id, data: o.data });
    } catch (e) { if (e.code !== 'no_encontrado') throw e; }
  }

  async function guardarDatos(datos, rev) {
    await DB.set('snapshot', Object.assign({}, datos, { rev: rev || null }));
    await DB.set('ultimaCompleta', Date.now());
  }

  // Un solo viaje: sube los pendientes (en lote y en orden) y recibe los datos solo si cambiaron
  async function ejecutar(manual) {
    if (corriendo) { repetir = true; return; }
    estado.online = navigator.onLine;
    if (!estado.online) { avisar(); return; }
    if (!API.conf) return;
    corriendo = true; repetir = false; estado.subiendo = true; estado.error = null; avisar();
    try {
      const snap = await DB.get('snapshot');
      const completa = (await DB.get('ultimaCompleta')) || 0;
      const forzar = !!manual || !snap || !snap.rev || Date.now() - completa > COMPLETA;
      let cola = (await DB.cola()).filter(o => o.estado !== 'enviado');
      let v2 = !!(snap && snap.rev), r = null;
      do {
        const lote = cola.slice(0, LOTE), ultimo = cola.length <= LOTE;
        const enviar = v2 ? lote : lote.filter(o => (o.operacion || 'crear') === 'crear');
        try {
          r = await API.post({ action: 'sync', ops: enviar.map(o => ({ id: o.id, operacion: o.operacion || 'crear', data: o.data })), rev: snap && snap.rev, leer: ultimo, forzar });
        } catch (e) {
          if (e.code === 'red' || e.code === 'ocupado_reintenta' || e.code === 'servidor') {
            const ahora = Date.now();
            for (const o of lote) { const c = (await DB.cola()).find(x => x.id === o.id); if (c && c.actualizadoEn === o.actualizadoEn) { c.estado = 'error'; c.error = textoError(e); c.intentos = (c.intentos || 0) + 1; c.actualizadoEn = ahora; await DB.put(c); } }
          }
          throw e;
        }
        if (!r.rev) { // script anterior: igual funciona, con más viajes
          v2 = false;
          const procesados = (r.procesados || []).slice();
          for (const o of lote) if ((o.operacion || 'crear') !== 'crear') { await legado(o); procesados.push(o.id); }
          await marcar(lote, procesados, []);
        } else { v2 = true; await marcar(lote, r.procesados, r.fallidos); }
        cola = cola.slice(LOTE);
      } while (cola.length);
      if (r && r.datos) await guardarDatos(r.datos, r.rev);
      else if (!r || !r.rev || !snap) { const s = await API.snapshot(); await guardarDatos(s, s.rev); }
      // lo confirmado ya viene en la copia nueva (o ya estaba en la que tenemos)
      for (const o of await DB.cola()) if (o.estado === 'enviado') await DB.del(o.id);
      fallos = 0; estado.ultimo = Date.now(); await DB.set('ultimaSync', estado.ultimo);
      clearTimeout(timer); estado.proximo = 0; proximo = 0;
    } catch (e) {
      fallos++;
      estado.error = textoError(e);
      if (e.code === 'red') estado.online = navigator.onLine;
      // espera creciente: 5 s, 10 s, 20 s… hasta 5 min
      if (e.code !== 'clave_incorrecta' && e.code !== 'sin_config') programar(Math.min(300000, 5000 * Math.pow(2, fallos - 1)));
    } finally {
      corriendo = false; estado.subiendo = false; avisar();
      // si hubo cambios mientras se sincronizaba, otro viaje corto
      if (!estado.error && (repetir || (await DB.cola()).some(o => o.estado === 'pendiente'))) { repetir = false; setTimeout(() => ejecutar(false), 300); }
    }
  }

  window.addEventListener('online', () => { estado.online = true; fallos = 0; avisar(); ejecutar(false); });
  window.addEventListener('offline', () => { estado.online = false; avisar(); });
  // al volver a la app: solo si hay pendientes o pasaron más de 5 minutos (sin revisiones cada minuto)
  document.addEventListener('visibilitychange', async () => {
    if (document.visibilityState !== 'visible' || !navigator.onLine || corriendo) return;
    if (proximo && Date.now() < proximo) return;
    const pend = (await DB.cola()).some(o => o.estado !== 'enviado');
    if (pend || !estado.ultimo || Date.now() - estado.ultimo > 5 * 60000) ejecutar(false);
  });

  return {
    estado,
    alCambiar(f) { listeners.push(f); },
    ahora(forzar) { fallos = 0; return ejecutar(!!forzar); },
    async cargarUltima() { estado.ultimo = (await DB.get('ultimaSync')) || null; }
  };
})();
