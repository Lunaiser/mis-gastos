# Mis Gastos

App para tu teléfono (PWA) que registra gastos e ingresos, **funciona sin conexión** y sincroniza con tu hoja de Google Sheets "Control de gastos personales".

## Qué hay en esta carpeta

| Archivo | Para qué sirve |
|---|---|
| `index.html` | La pantalla de la app |
| `css/app.css` | Diseño (modo claro y oscuro automático) |
| `js/db.js` | Guarda todo en el teléfono (IndexedDB) |
| `js/sync.js` | Sube los pendientes a tu hoja y descarga la copia actualizada |
| `js/voz.js` | Interpreta lo que escribes o dictas (reglas, sin internet ni costo) |
| `js/app.js` | Lógica de las pantallas: Gastos, Ingresos, Visual, recurrentes, historial |
| `sw.js` | Guarda la app en el teléfono para que abra sin internet |
| `manifest.webmanifest` | Nombre, colores e ícono para instalarla |
| `fonts/` | Tipografías descargadas (no se cargan de internet) |
| `icons/` | Íconos en todos los tamaños y `vista-previa.png` |
| `apps-script/Code.gs` | El puente con tu hoja (se pega en Apps Script) |

## Cómo funciona

- **Agregar, editar y borrar gastos e ingresos extra** (y marcar recurrentes como pagados o pendientes) funciona **sin internet** y se ve al instante: se guarda primero en el teléfono con un `id` único y queda "por subir". Si cambias el mismo movimiento varias veces, gana el cambio más reciente.
- **Sincronización en un solo viaje:** la app sube lo pendiente y en la misma respuesta recibe los datos, pero solo si cambiaron (la hoja lleva un número de versión). Revisa al abrir, al volver el internet, al guardar y al regresar a la app después de 5 minutos; cada 30 minutos, o con "Sincronizar ahora", descarga todo por si editaste la hoja a mano.
- Al volver el internet, la app sube los pendientes **sola**, en orden y en lote. También al abrir la app, con el botón **Sincronizar ahora** y cada minuto mientras está abierta. Si falla, reintenta con espera creciente (5 s, 10 s, 20 s… hasta 5 min).
- **No hay duplicados:** el Apps Script revisa el `id` antes de escribir. Si un envío se corta a la mitad y se reintenta, la fila no se repite.
- **Ingresos fijos, recurrentes (agregar/editar/terminar) y categorías** necesitan conexión. Sin internet la app te avisa y no hace nada a medias.
- **Consultar** (saldo, Visual, historial, calendario) funciona sin internet con la última copia descargada más lo que tengas pendiente.
- La barra de arriba muestra: conexión, cuántos pendientes hay, última sincronización y errores.

## Voz

- Con internet aparece el botón 🎙 (reconocimiento de voz de Chrome, español de Guatemala).
- Sin internet usa el **micrófono del teclado** (Gboard). Para que funcione sin conexión: Ajustes del teléfono → Sistema → Teclado → Gboard → Escritura por voz → **Reconocimiento de voz sin conexión** → descarga **Español (Latinoamérica)**. Prueba: modo avión, abre la app, toca el cuadro de texto y el micrófono del teclado.
- Ejemplos que entiende: "gasté ciento veinticinco quetzales en wendys ayer", "ayer gasté 350 de luz por transferencia y 120 de gasolina en efectivo", "gané 200 quetzales ayer por vender un juguete".
- Siempre llena el formulario para que lo revises. **Nunca guarda directo.**

## Instalar en el teléfono

1. Abre en **Chrome** la dirección de GitHub Pages (`https://TU-USUARIO.github.io/mis-gastos/`).
2. Menú ⋮ → **Agregar a la pantalla principal** → **Instalar**.
3. Abre **Mis Gastos** desde el ícono. La primera vez pega la **URL del Apps Script** y tu **clave**. Se guardan solo en ese teléfono.

## Actualizar la app

1. Cambia los archivos (o pídeselo a Claude).
2. En `sw.js` sube el número de `VERSION` (por ejemplo `mis-gastos-v1.0.1`). Así el teléfono descarga la versión nueva.
3. Sube los archivos al repositorio. GitHub Pages publica en 1 o 2 minutos.
4. En el teléfono, abre la app (o vuelve a ella): detecta la versión nueva y se recarga sola en unos segundos. Si estás a media captura, espera a que termines.

## Actualizar el Apps Script sin cambiar la URL

Apps Script → **Implementar → Gestionar implementaciones** → lápiz ✏️ → Versión: **Nueva versión** → **Implementar**.

## Respaldo

- Tus datos viven en tu **Google Sheet**. Para respaldar: Archivo → Descargar → Microsoft Excel (.xlsx), o Archivo → Hacer una copia.
- Antes de borrar los datos de Chrome o desinstalar la app, revisa que diga **"Todo al día"** (0 pendientes). Lo que esté "por subir" solo existe en el teléfono hasta que se sincroniza.

## Seguridad

- La URL y la clave **no** están en el código. Quedan guardadas en el teléfono.
- El Apps Script rechaza cualquier petición sin la clave correcta.
- Si crees que alguien tiene tu clave: Apps Script → Configuración del proyecto → Propiedades del script → cambia `CLAVE`, y después actualízala en la app (Ajustes de conexión).

## Lista de pruebas

- [ ] Se instala con el ícono y el nombre **Mis Gastos** y abre a pantalla completa.
- [ ] En **modo avión** abre, y los gastos registrados quedan como "por subir".
- [ ] En modo avión el botón 🎙 desaparece y el micrófono del teclado sí funciona.
- [ ] Al quitar el modo avión, los pendientes suben solos y el contador llega a 0.
- [ ] Un corte a mitad de la sincronización no crea filas duplicadas.
- [ ] Cerrar la app con pendientes y volver a abrirla: no se pierde nada.
- [ ] Las filas en la hoja tienen fecha dd/mm/aaaa, monto en quetzales e `id`.
- [ ] Una petición sin la clave es rechazada (abre la URL del Apps Script en el navegador sin `?k=`: debe decir `clave_incorrecta`).
