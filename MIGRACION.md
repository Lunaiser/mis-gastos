# Mis Gastos: resumen de traspaso para la migración a Supabase + Cloudflare

> Para retomar: abre un chat nuevo, adjunta este archivo y escribe **"Continúa la migración de Mis Gastos desde el paso 1"**.

## 1. Qué es hoy la app (versión 1.9.1)

- **PWA instalable** ("Mis Gastos", Samsung S23+, Chrome). Tema oscuro #0A0A0A con acentos anaranjado/verde. Idioma español, quetzales (Q), fechas dd/mm/aaaa, hora de Guatemala.
- **Código:** repositorio `Lunaiser/mis-gastos` (rama `main`), publicado en GitHub Pages: https://lunaiser.github.io/mis-gastos/
  - `index.html`, `css/app.css`, `js/app.js` (interfaz), `js/sync.js` (API + sincronización), `js/db.js` (IndexedDB), `js/voz.js` (dictado por reglas), `sw.js` (service worker, versión en `VERSION`), `manifest.webmanifest`, `icons/`, `fonts/`, `apps-script/Code.gs`, `LEEME.md`.
  - Cada versión nueva: subir `VERSION` en `sw.js` y el texto "versión X" en `index.html`. La app se recarga sola al detectar versión nueva.
- **Datos hoy:** Google Sheet `1_2SfHzqs4mF7kpJhQnc1HM_tvVgWeozTiS3s4QKUdWQ`, con un Apps Script publicado como web app (puente con clave secreta; la URL y la clave viven solo en el teléfono, **no** están aquí).
  - **Registro** (A:K, K = id): Fecha, Mes, Año, Tipo, Categoría, Subcategoría, Descripción, Monto, Método, Notas, id. Tiene una "tabla de Google" en A:J (por eso el script escribe A:J y K por separado y da formato columna por columna).
  - **Configuración:** categorías A14:A23 (B = tipo, C = presupuesto mensual, D = color hex), subcategorías A27:J46 (una columna por categoría), métodos de pago M14:M23. Categorías protegidas: Ingresos, Inversiones, Deudas. Máximo 10 categorías, 20 subcategorías por categoría y 10 métodos.
  - **Ingresos fijos** (A:H, H = id): nombre, monto, vigente desde/hasta (aaaamm).
  - **Gastos recurrentes** (A:M, L = id, M = cada cuántos meses: 1, 3, 6 o 12): nombre, categoría, subcategoría, monto, día de cobro, método, desde/hasta, notas. Se marcan como pagados creando un movimiento con la nota "Recurrente: <nombre>".
  - Otras hojas (Resumen mensual, Resumen anual, Comparativo, Dashboard, Deudas, Meses) son reportes con fórmulas.
- **Funciones actuales que se deben conservar:**
  - Sin internet: agregar, editar y borrar movimientos se aplica al instante, va a una cola en IndexedDB y se sube después (sin duplicar por id; gana el cambio más reciente). Ingresos fijos, recurrentes y listas requieren conexión.
  - Sincronización en un solo viaje con número de versión (solo descarga si algo cambió).
  - Pestañas Gastos / Ingresos / Visual con contorno de estado (verde al día, cometa amarillo sincronizando, gris sin internet, rojo con error y detalle) y botón de sincronizar a la derecha; menú lateral ☰ con **Info** (última sincronización, ajustes de conexión) y **Configuración** (bloqueo con huella/llave de acceso o PIN, solo en ese teléfono, en localStorage).
  - Selector de mes compartido y fijo arriba; saldo disponible con "barra de vida" (verde = saldo, anaranjado = salidas, rayado = recurrentes por cobrar, rojo = gastado de más; lo anaranjado entra desde la derecha); se minimiza al bajar.
  - Gastos: formulario + "Escribir o dictar" (Gboard + reglas), categoría sugerida por gastos anteriores, últimos 5 del mes, historial por semanas con búsqueda por texto o monto, editar/borrar al tocar.
  - Recurrentes: mensuales, trimestrales, semestrales o anuales; calendario con contorno; "Marcar como pagado"/"pendiente"; opciones al tocar; pregunta de cobro solo en el mes actual.
  - Ingresos: fijos con vigencia y extras.
  - Visual: diagrama de flujo (Sankey), etiquetas de categorías a la izquierda de su tronco, sin etiqueta de fuentes, colores por categoría (paleta, rueda y código hex), zoom en una categoría al tocarla (Atrás o tocar fuera regresa).
  - Botón Atrás de Android cierra ventanas y el zoom en vez de salir.

## 2. Decisiones de la migración

- **Objetivo:** velocidad, escalabilidad y varios usuarios. Dejar de depender de Google Sheets **y** de GitHub.
- **Datos, inicio de sesión y servidor:** Supabase. **App:** Cloudflare Pages.
- **Todo se hace desde el teléfono** (Lunaiser no usará computadora).
- **Restricción técnica:** desde el entorno de Claude **no hay acceso** a `*.supabase.co`, `api.supabase.com` ni `api.cloudflare.com` (bloqueados por la red). Por eso:
  - El SQL lo prepara Claude y Lunaiser lo pega en **SQL Editor → Run** de Supabase.
  - La app se entrega como **.zip** y Lunaiser la sube en Cloudflare Pages (subida directa, sin GitHub).
- **Seguridad:** nunca pedir ni aceptar la llave `service_role` ni la contraseña de la base de datos. Solo hace falta la **URL del proyecto** y la **llave pública** (publishable/anon), que van dentro de la app; la protección real son las reglas RLS.
- La hoja de Google puede quedar unas semanas como respaldo de solo lectura.

## 3. Proyecto de Supabase ya creado

- Nombre: **Budgeting Project** · URL: `https://vegenagyijyllbarhqiq.supabase.co` · Región: Americas · Tamaño: Nano (plan gratis).
- Opciones elegidas: Data API **activada**, "Grant API access to new tables automatically" **desactivada**, "Enable RLS on new tables automatically" **activada**.
- Contraseña de la base de datos: guardada por Lunaiser (no compartir).
- Plan gratis: se pausa tras 1 semana sin actividad (se reactiva con un clic, sin perder datos).

## 4. Plan paso a paso

1. **Esquema (SQL):** tablas con `user_id uuid default auth.uid()` y RLS "cada usuario solo ve lo suyo"; `grant` explícito al rol `authenticated`:
   - `categorias` (nombre, tipo, presupuesto, color, orden), `subcategorias` (categoria_id, nombre), `metodos` (nombre),
   - `movimientos` (id uuid de la app, fecha, tipo, categoria, subcategoria, descripcion, monto, metodo, notas, creado/actualizado, borrado lógico),
   - `ingresos_fijos` (nombre, monto, desde, hasta, notas), `recurrentes` (nombre, categoria, subcategoria, monto, dia, metodo, desde, hasta, cada, notas),
   - una forma de pedir "solo lo que cambió" (columna `actualizado_en` + índice) para conservar la sincronización rápida.
2. **Inicio de sesión:** Supabase Auth con correo (enlace o código) y/o Google. Configurar la URL del sitio de Cloudflare como permitida.
3. **Pasar los datos:** Claude lee la hoja con el conector de Google Sheets y genera un SQL de `insert` con los datos de Lunaiser (ids conservados), que se pega en el SQL Editor después del primer inicio de sesión (para usar su `user_id`).
4. **Adaptar la app:** reemplazar `js/sync.js`/Apps Script por llamadas a Supabase (supabase-js empaquetado localmente, sin CDN), pantalla de inicio de sesión, mantener IndexedDB + cola sin internet, mismas pantallas y funciones.
5. **Publicar en Cloudflare Pages:** crear el proyecto con subida directa (.zip), probar en el teléfono, reinstalar la app desde la nueva dirección.
6. **Verificar** con la lista de pruebas (agregar sin internet, reabrir sin internet, sincroniza solo, sin duplicados, editar/borrar, recurrentes, Visual, bloqueo) y luego retirar GitHub Pages y el Apps Script.

## 5. Preferencias de trabajo de Lunaiser

- Todo en español, pasos cortos pensados para celular.
- Para cambios visuales: **mostrar primero un visual** y esperar su visto bueno antes de implementar.
- Avisar siempre si un cambio requiere tocar el script/servidor o si es solo de la app.

## 6. Lista de mejoras pendientes (con su número)

1 atajos en el ícono · 2 favoritos · 4 dictar varios · 5 Atrás entre pestañas · 6 presupuesto en la app · 7 recordatorios de cobros · 8 resumen mensual por correo · 10 comparativo en Visual · 11 vista anual · 12 foto del recibo · 13 dólares · 14 metas de ahorro · 15 deudas · 16 exportar · 18 subir con la app cerrada · 19 Visual carga al abrirlo · 20 quitar tabla de Google · 21 varios usuarios · 22 vista horizontal · 23 migración (este documento) · 24 ingresos anuales (aguinaldo, Bono 14) · 25 deslizar para cambiar de mes · 27 más opciones en el menú · 28 proyección del mes.
