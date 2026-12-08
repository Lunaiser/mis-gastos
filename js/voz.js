/* Mis Gastos · interpreta lo que escribes o dictas con reglas simples (sin internet, sin costo).
   Devuelve una lista de movimientos para revisar en el formulario. Nunca guarda nada por sí solo. */
'use strict';
const Voz = (() => {
  const norm = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

  // ---- números en palabras
  const NUM = {
    cero: 0, un: 1, uno: 1, una: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9,
    diez: 10, once: 11, doce: 12, trece: 13, catorce: 14, quince: 15, dieciseis: 16, diecisiete: 17, dieciocho: 18, diecinueve: 19,
    veinte: 20, veintiun: 21, veintiuno: 21, veintiuna: 21, veintidos: 22, veintitres: 23, veinticuatro: 24, veinticinco: 25,
    veintiseis: 26, veintisiete: 27, veintiocho: 28, veintinueve: 29,
    treinta: 30, cuarenta: 40, cincuenta: 50, sesenta: 60, setenta: 70, ochenta: 80, noventa: 90,
    cien: 100, ciento: 100, doscientos: 200, docientos: 200, doscientas: 200, trescientos: 300, trescientas: 300,
    cuatrocientos: 400, cuatrocientas: 400, quinientos: 500, quinientas: 500, seiscientos: 600, seiscientas: 600,
    setecientos: 700, sietecientos: 700, setecientas: 700, ochocientos: 800, ochocientas: 800,
    novecientos: 900, nuevecientos: 900, novecientas: 900, mil: 1000, millon: 1e6, millones: 1e6
  };
  const ART = new Set(['un', 'una', 'uno']);
  const MONEDA = new Set(['q', 'quetzal', 'quetzales', 'varos', 'pesos', 'bolas', 'len', 'lenes']);
  const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
  const DIAS = ['domingo', 'lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado'];
  const SEP = new Set(['y', 'e', 'tambien', 'luego', 'despues', 'ademas', 'mas']);
  const STOP = new Set(['en', 'de', 'del', 'por', 'para', 'con', 'el', 'la', 'los', 'las', 'un', 'una', 'a', 'al', 'que', 'y', 'e', 'me', 'mi', 'se', 'lo']);
  const INGRESO = ['gane', 'ganamos', 'me pagaron', 'me depositaron', 'me deposito', 'recibi', 'me cayo', 'me cayeron', 'cobre', 'me dieron', 'me regalaron', 'me transfirieron', 'ingreso', 'ingresaron', 'vendi'];
  const GASTO = ['gaste', 'pague', 'compre', 'me cobraron', 'me cobro', 'salio', 'invert', 'ahorre', 'abone', 'done', 'gastamos', 'pagamos'];
  const VERBOS_QUITAR = new Set(['gaste', 'pague', 'compre', 'gane', 'ganamos', 'recibi', 'cobre', 'pagaron', 'depositaron', 'deposito', 'cayo', 'cayeron', 'cobraron', 'cobro', 'dieron', 'transfirieron', 'ingresaron', 'gastamos', 'pagamos', 'abone', 'ahorre', 'invertí', 'inverti', 'done']);

  // palabras clave -> nombre de subcategoría (solo se usan si esa subcategoría existe en tu hoja)
  const CLAVES = {
    'Salidas a comer': ['comida', 'comer', 'almuerzo', 'almorzar', 'almorce', 'cena', 'cenar', 'cene', 'desayuno', 'desayunar', 'desayune', 'restaurante', 'wendys', 'wendy s', 'wendy', 'mcdonalds', 'mc donalds', 'burger king', 'campero', 'pollo campero', 'pizza', 'pizzas', 'cafe', 'starbucks', 'tacos', 'sushi', 'hamburguesa', 'hamburguesas', 'pupusas', 'shucos', 'shuco', 'helado', 'antojitos', 'comida con amigos', 'coreana', 'china'],
    'Fiestas': ['fiesta', 'bar', 'cerveza', 'cervezas', 'tragos', 'guaro', 'discoteca', 'antro', 'concierto'],
    'Regalos': ['regalo', 'regalos', 'cumpleanos'],
    'Viajes': ['viaje', 'hotel', 'vuelo', 'airbnb', 'boleto de avion'],
    'Luz': ['luz', 'energia', 'electricidad', 'eegsa', 'energuate'],
    'Agua': ['agua', 'empagua'],
    'Internet': ['internet', 'wifi', 'cable'],
    'Teléfono': ['telefono', 'celular', 'recarga', 'saldo', 'plan del telefono'],
    'Streaming': ['streaming', 'netflix', 'spotify', 'disney', 'hbo', 'max', 'prime video', 'youtube premium', 'apple music'],
    'Gimnasio': ['gimnasio', 'gym', 'crossfit'],
    'Transporte/gasolina': ['uber', 'indrive', 'taxi', 'gasolina', 'combustible', 'diesel', 'bus', 'camioneta', 'parqueo', 'parqueos', 'peaje', 'transmetro', 'transporte'],
    'Supermercado': ['super', 'supermercado', 'walmart', 'paiz', 'despensa', 'pricesmart', 'la torre', 'mercado'],
    'Salud': ['salud', 'farmacia', 'medicina', 'medicinas', 'doctor', 'medico', 'consulta', 'hospital', 'dentista', 'laboratorio', 'examenes'],
    'Ropa': ['ropa', 'zapatos', 'tenis', 'camisa', 'pantalon', 'vestido', 'playera', 'calcetines'],
    'Imprevistos': ['imprevisto', 'imprevistos', 'emergencia'],
    'Fondo de emergencia': ['fondo de emergencia'],
    'Ahorro a plazo': ['ahorro', 'ahorre', 'plazo fijo'],
    'Acciones': ['acciones', 'bolsa de valores'],
    'Tarjeta de crédito': ['pago de tarjeta', 'pago de la tarjeta', 'abono a la tarjeta'],
    'Préstamo': ['prestamo', 'cuota'],
    'Aguinaldo': ['aguinaldo'],
    'Bono 14': ['bono 14', 'bono catorce'],
    'Bonos': ['bono', 'bonos', 'bonificacion'],
    'Trabajo extra': ['freelance', 'trabajo extra', 'proyecto', 'chamba', 'chambita'],
    '@venta': ['vendi', 'vender', 'venta', 'ventas'],
    'Otro ingreso': ['apuesta', 'premio', 'rifa', 'loteria', 'regalaron', 'devolucion', 'reembolso']
  };

  // ---- tokens
  function tokenizar(text) {
    let t = String(text || '')
      .replace(/(\d),(\d{3})(?!\d)/g, '$1$2')            // 1,250 -> 1250
      .replace(/\bq\.?\s*(\d)/gi, '$1')                  // Q125 -> 125
      .replace(/(\d+)\s+con\s+(\d{1,2})\s+centavos/gi, (m, a, b) => `${a}.${b.padStart(2, '0')}`);
    return t.split(/\s+/).filter(Boolean).map(o => {
      const p = /[,.;:!?]$/.test(o) && !/\d[.,]\d/.test(o);
      const clean = o.replace(/^[¿¡"'(]+|[,.;:!?"')]+$/g, '');
      return { o: clean, n: norm(clean), punct: p, num: null, uso: null };
    }).filter(x => x.o);
  }

  // convierte números en palabras a valores; marca los tokens usados
  function numeros(tk) {
    for (let i = 0; i < tk.length; i++) {
      const t = tk[i];
      const dig = t.n.match(/^\d+(\.\d{1,2})?$/);
      if (dig) { t.num = parseFloat(t.n); continue; }
      if (!(t.n in NUM)) continue;
      if (ART.has(t.n)) { const nx = tk[i + 1]; if (!nx || !(nx.n === 'mil' || MONEDA.has(nx.n) || nx.n === 'millon')) continue; }
      let total = 0, cur = 0, j = i, prev = null;
      while (j < tk.length) {
        const w = tk[j].n;
        if (w === 'y' && prev !== null && prev >= 30 && prev % 10 === 0 && prev < 100 && tk[j + 1] && NUM[tk[j + 1].n] > 0 && NUM[tk[j + 1].n] < 10) { j++; continue; }
        if (!(w in NUM)) break;
        const v = NUM[w];
        if (v === 1000) { cur = (cur || 1) * 1000; total += cur; cur = 0; }
        else if (v === 1e6) { cur = (cur || 1) * 1e6; total += cur; cur = 0; }
        else cur += v;
        prev = v; j++;
      }
      t.num = total + cur;
      for (let k = i + 1; k < j; k++) tk[k].uso = 'num-parte';
      i = j - 1;
    }
    return tk.filter(t => t.uso !== 'num-parte');
  }

  function iso(d) { return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }

  // detecta fechas en un tramo de tokens y las marca como usadas
  function fecha(tk, hoy) {
    let res = null;
    const marca = (a, b) => { for (let k = a; k <= b; k++) if (tk[k]) tk[k].uso = 'fecha'; };
    for (let i = 0; i < tk.length; i++) {
      const w = tk[i].n, nx = tk[i + 1] ? tk[i + 1].n : '';
      if (w === 'hoy') { res = new Date(hoy); marca(i, i); }
      else if (w === 'ayer') { if (i > 1 && tk[i - 1].n === 'de' && tk[i - 2].n === 'antes') { res = addD(hoy, -2); marca(i - 2, i); } else { res = addD(hoy, -1); marca(i, i); } }
      else if (w === 'antier' || w === 'anteayer') { res = addD(hoy, -2); marca(i, i); }
      else if (w === 'hace' && tk[i + 1] && tk[i + 1].num && /^dias?$/.test(tk[i + 2] ? tk[i + 2].n : '')) { res = addD(hoy, -tk[i + 1].num); marca(i, i + 2); }
      else if (DIAS.includes(w)) {
        const back = (hoy.getDay() - DIAS.indexOf(w) + 7) % 7;
        res = addD(hoy, -back);
        let a = i, b = i;
        if (i > 0 && (tk[i - 1].n === 'el' || tk[i - 1].n === 'este')) a = i - 1;
        if (nx === 'pasado') b = i + 1;
        marca(a, b);
      }
      else if (w === 'el' && tk[i + 1] && tk[i + 1].num && tk[i + 1].num >= 1 && tk[i + 1].num <= 31 && !(tk[i + 2] && MONEDA.has(tk[i + 2].n))) {
        let d = tk[i + 1].num, m = hoy.getMonth(), y = hoy.getFullYear(), b = i + 1;
        if (tk[i + 2] && tk[i + 2].n === 'de' && tk[i + 3] && MESES.includes(tk[i + 3].n)) { m = MESES.indexOf(tk[i + 3].n); b = i + 3; }
        let cand = new Date(y, m, d);
        if (cand > hoy) cand = b > i + 1 ? new Date(y - 1, m, d) : new Date(y, m - 1, d);
        res = cand; marca(i, b);
      }
    }
    return res;
  }
  function addD(d, n) { const x = new Date(d); x.setDate(x.getDate() + n); return x; }

  // método de pago
  function metodo(tk, pagos) {
    const txt = ' ' + tk.map(t => t.n).join(' ') + ' ';
    const pn = pagos.map(p => ({ p, n: norm(p) }));
    const busca = f => { const h = pn.filter(x => f(x.n)); return h.length ? h[0].p : ''; };
    let m = '';
    const exact = pn.filter(x => txt.includes(' ' + x.n + ' ')).sort((a, b) => b.n.length - a.n.length)[0];
    if (exact) m = exact.p;
    else if (/ (efectivo|cash|billete) /.test(txt)) m = busca(n => n.includes('efectivo'));
    else if (/ debito /.test(txt)) m = busca(n => n.includes('debito'));
    else if (/ credito /.test(txt)) m = busca(n => n.includes('credito'));
    else if (/ (transferencia|transferi|deposito|deposite|banca) /.test(txt)) m = busca(n => n.includes('transfer') || n.includes('deposito'));
    else if (/ tarjeta /.test(txt)) { const t = pn.filter(x => x.n.includes('tarjeta')); if (t.length === 1) m = t[0].p; }
    const W = new Set(['efectivo', 'cash', 'tarjeta', 'debito', 'credito', 'transferencia', 'transferi', 'deposito', 'deposite', 'banca']);
    pn.forEach(x => x.n.split(' ').forEach(w => { if (w.length > 3) W.add(w); }));
    for (let i = 0; i < tk.length; i++) {
      if (!W.has(tk[i].n)) continue;
      tk[i].uso = 'metodo';
      if (tk[i - 1] && ['con', 'por', 'en', 'via', 'mediante', 'de'].includes(tk[i - 1].n) && !tk[i - 1].uso) tk[i - 1].uso = 'metodo';
    }
    return m;
  }

  // categoría y subcategoría por palabras clave
  function categoria(tk, ctx, esIngreso) {
    const txt = ' ' + tk.filter(t => !t.uso).map(t => t.n).join(' ') + ' ';
    const cands = []; // { cat, sub, peso }
    const cats = ctx.cats.filter(c => (ctx.tipo[c] === 'Ingreso') === esIngreso);
    const subsDe = c => ctx.subs[c] || [];
    const encuentra = nombreSub => { for (const c of cats) for (const s of subsDe(c)) if (norm(s) === norm(nombreSub)) return { cat: c, sub: s }; return null; };
    // 1) nombres de subcategoría escritos tal cual (incluye las que tú agregues)
    cats.forEach(c => subsDe(c).forEach(s => norm(s).split('/').forEach(part => {
      const k = part.trim(); if (k && txt.includes(' ' + k + ' ')) cands.push({ cat: c, sub: s, peso: k.length + 100 });
    })));
    // 2) palabras clave
    Object.keys(CLAVES).forEach(nom => {
      let dest = nom === '@venta' ? (encuentra('Ventas') || encuentra('Venta') || encuentra('Otro ingreso')) : encuentra(nom);
      if (!dest) return;
      CLAVES[nom].forEach(k => { if (txt.includes(' ' + k + ' ')) cands.push(Object.assign({ peso: k.length }, dest)); });
    });
    // 3) nombre de la categoría
    cats.forEach(c => { if (txt.includes(' ' + norm(c) + ' ')) cands.push({ cat: c, sub: '', peso: 1 }); });
    cands.sort((a, b) => b.peso - a.peso);
    if (cands.length) return cands[0];
    if (esIngreso) { const o = encuentra('Otro ingreso'); return o || { cat: cats[0] || '', sub: '' }; }
    return { cat: cats.includes('Otros gastos') ? 'Otros gastos' : (cats[0] || ''), sub: '' };
  }

  function descripcion(tk) {
    let w = tk.filter(t => !t.uso && t.num === null && !MONEDA.has(t.n) && !VERBOS_QUITAR.has(t.n)).map(t => t.o);
    // quita "me" antes de verbos y palabras vacías al inicio/final
    while (w.length && STOP.has(norm(w[0]))) w.shift();
    while (w.length && STOP.has(norm(w[w.length - 1]))) w.pop();
    w = w.slice(0, 7);
    const s = w.join(' ');
    return s ? s.charAt(0).toUpperCase() + s.slice(1) : '';
  }

  function tipoTramo(tk) {
    const t = ' ' + tk.map(x => x.n).join(' ') + ' ';
    const i = INGRESO.some(v => t.includes(' ' + v));
    const g = GASTO.some(v => t.includes(' ' + v));
    if (i && !g) return 'i';
    if (g && !i) return 'g';
    return null;
  }

  // divide en tramos cuando hay varios montos ("350 de luz y 120 de gasolina")
  function tramos(tk) {
    const esMonto = t => t.num !== null && t.uso !== 'fecha';
    const out = []; let cur = [];
    for (let i = 0; i < tk.length; i++) {
      const t = tk[i];
      const corte = SEP.has(t.n) || (i > 0 && tk[i - 1].punct);
      if (corte && cur.some(esMonto) && tk.slice(i + (SEP.has(t.n) ? 1 : 0)).some(esMonto)) {
        out.push(cur); cur = [];
        if (SEP.has(t.n)) continue;
      }
      cur.push(t);
    }
    if (cur.length) out.push(cur);
    return out;
  }

  /* ctx: { modo:'g'|'i', cats:[], tipo:{cat:tipo}, subs:{cat:[subs]}, pagos:[], hoy: Date } */
  function interpretar(texto, ctx) {
    const hoy = ctx.hoy || new Date();
    let tk = numeros(tokenizar(texto));
    const fechaGlobal = fecha(tk, hoy);
    const partes = tramos(tk);
    const tipoGlobal = tipoTramo(tk);
    const res = [];
    partes.forEach(p => {
      const montoTk = p.find(t => t.num !== null && t.uso !== 'fecha');
      if (!montoTk || !(montoTk.num > 0)) return;
      montoTk.uso = 'monto';
      const f = fecha(p, hoy) || fechaGlobal || hoy;
      const met = metodo(p, ctx.pagos || []);
      const tipo = tipoTramo(p) || tipoGlobal || ctx.modo;
      const c = categoria(p, ctx, tipo === 'i');
      const d = descripcion(p);
      res.push({ tipo, fecha: iso(f), categoria: c.cat, subcategoria: c.sub, descripcion: d || c.sub || c.cat, monto: Math.round(montoTk.num * 100) / 100, metodo: met, notas: '' });
    });
    return res;
  }

  return { interpretar, _norm: norm };
})();
if (typeof module !== 'undefined') module.exports = Voz;
