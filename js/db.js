/* Mis Gastos · almacenamiento local en IndexedDB
   - kv:   ajustes y copia de los datos (snapshot)
   - cola: movimientos creados en el teléfono que faltan por subir
           { id, creadoEn, actualizadoEn, estado: 'pendiente'|'enviado'|'error', operacion: 'crear', data, intentos, error } */
'use strict';
const DB = (() => {
  let dbp = null;
  function open() {
    if (dbp) return dbp;
    dbp = new Promise((res, rej) => {
      const r = indexedDB.open('misgastos', 1);
      r.onupgradeneeded = () => {
        const d = r.result;
        if (!d.objectStoreNames.contains('kv')) d.createObjectStore('kv');
        if (!d.objectStoreNames.contains('cola')) d.createObjectStore('cola', { keyPath: 'id' });
      };
      r.onsuccess = () => res(r.result);
      r.onerror = () => { dbp = null; rej(r.error); };
      r.onblocked = () => rej(new Error('IndexedDB bloqueado'));
    });
    return dbp;
  }
  function tx(store, mode, fn) {
    return open().then(d => new Promise((res, rej) => {
      const t = d.transaction(store, mode), s = t.objectStore(store);
      let out;
      const r = fn(s);
      if (r) r.onsuccess = () => { out = r.result; };
      t.oncomplete = () => res(out);
      t.onerror = () => rej(t.error);
      t.onabort = () => rej(t.error || new Error('transacción cancelada'));
    }));
  }
  return {
    get: k => tx('kv', 'readonly', s => s.get(k)),
    set: (k, v) => tx('kv', 'readwrite', s => s.put(v, k)),
    cola: () => tx('cola', 'readonly', s => s.getAll()).then(a => (a || []).sort((x, y) => x.creadoEn - y.creadoEn)),
    put: o => tx('cola', 'readwrite', s => s.put(o)),
    del: id => tx('cola', 'readwrite', s => s.delete(id))
  };
})();

// UUID con respaldo para navegadores sin crypto.randomUUID
function uuid() {
  if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
  const b = new Uint8Array(16);
  (window.crypto || window.msCrypto).getRandomValues(b);
  b[6] = (b[6] & 15) | 64; b[8] = (b[8] & 63) | 128;
  const h = [...b].map(x => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
