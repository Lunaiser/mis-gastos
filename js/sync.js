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
    if (!j || j.ok !== true) throw err((j && j.error) || 'servidor', (j && j.error) || 'Error del servidor');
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
  return 'Algo falló: ' + c;
}

const Sync = (() => {
  let corriendo = false, fallos = 0, timer = null, proximo = 0;
  const LOTE = 50;
  const listeners = [];
  const estado = { online: navigator.onLine, subiendo: false, ultimo: null, error: null, proximo: 0 };

  function avisar() { listeners.forEach(f => { try { f(estado); } catch (e) { /* noop */ } }); }
  function programar(ms) {
    clearTimeout(timer);
    proximo = Date.now() + ms; estado.proximo = proximo;
    timer = setTimeout(() => ejecutar(false), ms);
  }

  // Sube los pendientes (en lote y en orden) y luego descarga la copia nueva
  async function ejecutar(manual) {
    if (corriendo) return;
    estado.online = navigator.onLine;
    if (!estado.online) { avisar(); return; }
    if (!API.conf) return;
    corriendo = true; estado.subiendo = true; estado.error = null; avisar();
    try {
      let cola = (await DB.cola()).filter(o => o.estado !== 'enviado');
      while (cola.length) {
        const lote = cola.slice(0, LOTE);
        let r;
        try {
          r = await API.post({ action: 'sync', ops: lote.map(o => ({ id: o.id, operacion: o.operacion, data: o.data })) });
        } catch (e) {
          const ahora = Date.now();
          for (const o of lote) { o.estado = 'error'; o.error = textoError(e); o.intentos = (o.intentos || 0) + 1; o.actualizadoEn = ahora; await DB.put(o); }
          throw e;
        }
        const ok = new Set(r.procesados || []), ahora = Date.now();
        for (const o of lote) if (ok.has(o.id)) { o.estado = 'enviado'; o.error = null; o.actualizadoEn = ahora; await DB.put(o); }
        cola = cola.slice(LOTE);
      }
      const snap = await API.snapshot();
      await DB.set('snapshot', snap);
      // lo ya confirmado por el servidor se muestra desde la copia nueva; si ya no está ahí es porque se borró
      for (const o of await DB.cola()) if (o.estado === 'enviado') await DB.del(o.id);
      fallos = 0; estado.ultimo = Date.now(); await DB.set('ultimaSync', estado.ultimo);
      clearTimeout(timer); estado.proximo = 0;
    } catch (e) {
      fallos++;
      estado.error = textoError(e);
      if (e.code === 'red') estado.online = navigator.onLine;
      // espera creciente: 5 s, 10 s, 20 s… hasta 5 min
      if (e.code !== 'clave_incorrecta' && e.code !== 'sin_config') programar(Math.min(300000, 5000 * Math.pow(2, fallos - 1)));
    } finally {
      corriendo = false; estado.subiendo = false; avisar();
    }
  }

  window.addEventListener('online', () => { estado.online = true; fallos = 0; avisar(); ejecutar(false); });
  window.addEventListener('offline', () => { estado.online = false; avisar(); });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && navigator.onLine) ejecutar(false); });
  // revisión periódica mientras la app está abierta
  setInterval(async () => {
    if (!navigator.onLine || corriendo || document.visibilityState !== 'visible') return;
    if (proximo && Date.now() < proximo) return;
    const pend = (await DB.cola()).filter(o => o.estado !== 'enviado').length;
    const viejo = !estado.ultimo || Date.now() - estado.ultimo > 5 * 60000;
    if (pend || viejo) ejecutar(false);
  }, 60000);

  return {
    estado,
    alCambiar(f) { listeners.push(f); },
    ahora() { fallos = 0; return ejecutar(true); },
    async cargarUltima() { estado.ultimo = (await DB.get('ultimaSync')) || null; }
  };
})();
