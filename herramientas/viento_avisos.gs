/**
 * Canelo Wind — AVISOS DE VIENTO (Apps Script en la cuenta de Canelo Wind, windcanelo@gmail.com).
 * Alguien se "da de alta" en un spot desde la app; cada día, un disparador automático mira la previsión
 * de ese spot y, si en los próximos días va a hacer Bueno o Muy bueno, le manda un aviso de verdad al móvil
 * (Firebase Cloud Messaging), aunque tenga la app cerrada. No pide ni guarda nombre, email ni teléfono.
 *
 * Cómo se instala (una sola vez):
 *  1. Proyecto nuevo en https://script.google.com (en la cuenta windcanelo@gmail.com), pegar este código y guardar.
 *  2. ⚙️ Configuración del proyecto → Zona horaria → (GMT+00:00) hora de Europa occidental – Canarias.
 *  3. Ejecutar «prepararAvisosViento» (crea la hoja privada). Dar permiso.
 *  4. En Propiedades del script añadir FB_PROJECT_ID, FB_CLIENT_EMAIL y FB_PRIVATE_KEY (los mismos datos
 *     de la cuenta de servicio de Firebase que los otros dos Apps Script; nunca subir ese archivo a ningún sitio).
 *  5. Ejecutar «crearDisparadorDiario» una vez (deja el aviso diario puesto a las 7 de la mañana). Dar permiso.
 *  6. Implementar → Nueva implementación → Aplicación web · Ejecutar como: yo · Acceso: cualquier usuario.
 *     La dirección que acaba en /exec → config.js (CONFIG.vientoApp.url).
 *
 * La app manda aquí (POST, texto JSON):
 *  - {accion:"seguir_viento", spotId, token}  → se da de alta en los avisos de ese spot
 *  - {accion:"dejar_viento", spotId, token}   → se da de baja
 */

function prepararAvisosViento() {
  const P = PropertiesService.getScriptProperties();
  if (!P.getProperty('HOJA')) {
    const ss = SpreadsheetApp.create('Canelo Wind · Avisos de viento (seguidores)');
    const h = ss.getSheets()[0]; h.setName('Seguidores');
    h.appendRow(['Fecha', 'SpotId', 'Token', 'UltimaAvisada']);
    h.setFrozenRows(1);
    P.setProperties({ HOJA: ss.getId() });
    // Esta hoja NO se comparte: solo la ve la cuenta de Canelo Wind.
  }
  Logger.log('Hoja (privada): https://docs.google.com/spreadsheets/d/' + P.getProperty('HOJA') + '/edit');
}

function crearDisparadorDiario() {
  ScriptApp.getProjectTriggers().forEach(function (tr) { if (tr.getHandlerFunction() === 'comprobarVientoDiario') ScriptApp.deleteTrigger(tr); });
  ScriptApp.newTrigger('comprobarVientoDiario').timeBased().everyDays(1).atHour(7).create();
  Logger.log('Disparador diario creado (7:00).');
}

function hoja_() {
  return SpreadsheetApp.openById(PropertiesService.getScriptProperties().getProperty('HOJA')).getSheetByName('Seguidores');
}
function txt_(v, n) { return String(v == null ? '' : v).replace(/[\r\n\t]+/g, ' ').trim().slice(0, n); }

function doPost(e) {
  let r;
  const lock = LockService.getScriptLock();
  lock.waitLock(25000);
  try { r = atender_(JSON.parse(e.postData.contents)); }
  catch (err) { r = { ok: false, error: String((err && err.message) || err) }; }
  finally { lock.releaseLock(); }
  return ContentService.createTextOutput(JSON.stringify(r)).setMimeType(ContentService.MimeType.JSON);
}
function doGet() {
  return ContentService.createTextOutput(JSON.stringify({ ok: true, app: 'Canelo Wind · Avisos de viento' })).setMimeType(ContentService.MimeType.JSON);
}

function filasSpotToken_(h, spotId, token) {
  const n = h.getLastRow();
  if (n < 2) return [];
  const vals = h.getRange(2, 1, n - 1, 4).getValues();
  const out = [];
  vals.forEach(function (f, i) { if (String(f[1]) === spotId && String(f[2]) === token) out.push(i + 2); });
  return out;
}

function atender_(d) {
  const h = hoja_(), ahora = new Date().toISOString();
  const spotId = txt_(d.spotId, 40), token = txt_(d.token, 300);
  if (!spotId || !token) throw new Error('datos');

  if (d.accion === 'seguir_viento') {
    if (!filasSpotToken_(h, spotId, token).length) h.appendRow([ahora, spotId, token, '']);
    return { ok: true };
  }
  if (d.accion === 'dejar_viento') {
    const filas = filasSpotToken_(h, spotId, token);
    filas.reverse().forEach(function (fila) { h.deleteRow(fila); });
    return { ok: true };
  }
  throw new Error('accion');
}

// ---- Trae los spots y consejos directamente de la web publicada (siempre al día, sin duplicar datos) ----
function obtenerSpots_() {
  const ctx = {};
  const spotsJs = UrlFetchApp.fetch('https://canelowind.com/spots.js', { muteHttpExceptions: true }).getContentText();
  const consejosJs = UrlFetchApp.fetch('https://canelowind.com/consejos.js', { muteHttpExceptions: true }).getContentText();
  const SPOTS = Function('"use strict"; ' + spotsJs + '; return SPOTS;')();
  const CONSEJOS = Function('"use strict"; ' + consejosJs + '; return CONSEJOS;')();
  return { SPOTS: SPOTS, CONSEJOS: CONSEJOS };
}

// ---- La misma regla de "Muy malo / Malo / Regular / Bueno / Muy bueno" que usa la app (ver index.html: evaluar) ----
const GRADOS_ = { N: 0, NE: 45, E: 90, SE: 135, S: 180, SO: 225, O: 270, NO: 315 };
function enDirecciones_(lista, g) { return lista.some(function (d) { return Math.abs(((g - GRADOS_[d]) + 540) % 360 - 180) <= 30; }); }
function evaluarNota_(spot, peligro, w, g, d, ola, codigo) {
  const experto = /experto/i.test(spot.nivel), aprender = /iniciaci|todos/i.test(spot.nivel);
  let n;
  if (w < 8) n = 0;
  else if (w < 11) n = 1;
  else if (w < 14) n = 2;
  else if (w < 18) n = 3;
  else if (w <= (experto ? 38 : 28)) n = 4;
  else if (w <= (experto ? 45 : 34)) n = 3;
  else if (w <= (experto ? 50 : 40)) n = 1;
  else n = 0;
  if (w >= 6 && peligro.length && enDirecciones_(peligro, d)) n = 0;
  else if (w >= 8 && !enDirecciones_(spot.buenos, d)) n = Math.min(n, 1);
  if (w >= 12 && g - w >= 12) n = Math.max(0, n - 1);
  if (ola != null && aprender && ola >= 2) n = Math.max(0, n - 1);
  if (ola != null && ola >= 3.5 && !experto) n = Math.max(0, n - 1);
  if (codigo >= 95) n = 0;
  return n;
}

const MESES_ = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
function fechaBonita_(iso) { const p = iso.split('-'); return parseInt(p[2], 10) + ' de ' + MESES_[parseInt(p[1], 10) - 1]; }

// ---- Avisos de verdad con Firebase Cloud Messaging (HTTP v1) ----
function tokenAcceso_() {
  const cache = CacheService.getScriptCache();
  const cacheado = cache.get('FB_TOKEN');
  if (cacheado) return cacheado;
  const P = PropertiesService.getScriptProperties();
  const email = P.getProperty('FB_CLIENT_EMAIL');
  const clave = (P.getProperty('FB_PRIVATE_KEY') || '').replace(/\\n/g, '\n');
  if (!email || !clave) return null;
  const ahora = Math.floor(Date.now() / 1000);
  const b64 = function (obj) { return Utilities.base64EncodeWebSafe(JSON.stringify(obj)).replace(/=+$/, ''); };
  const base = b64({ alg: 'RS256', typ: 'JWT' }) + '.' + b64({
    iss: email, scope: 'https://www.googleapis.com/auth/firebase.messaging',
    aud: 'https://oauth2.googleapis.com/token', exp: ahora + 3600, iat: ahora,
  });
  const firma = Utilities.base64EncodeWebSafe(Utilities.computeRsaSha256Signature(base, clave)).replace(/=+$/, '');
  const resp = UrlFetchApp.fetch('https://oauth2.googleapis.com/token', {
    method: 'post',
    payload: { grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: base + '.' + firma },
    muteHttpExceptions: true,
  });
  const datos = JSON.parse(resp.getContentText());
  if (!datos.access_token) return null;
  cache.put('FB_TOKEN', datos.access_token, (datos.expires_in || 3600) - 60);
  return datos.access_token;
}
function enviarPush_(token, titulo, cuerpo, url) {
  try {
    const P = PropertiesService.getScriptProperties();
    const proyecto = P.getProperty('FB_PROJECT_ID');
    const acceso = tokenAcceso_();
    if (!proyecto || !acceso) return;
    UrlFetchApp.fetch('https://fcm.googleapis.com/v1/projects/' + proyecto + '/messages:send', {
      method: 'post',
      contentType: 'application/json',
      headers: { Authorization: 'Bearer ' + acceso },
      payload: JSON.stringify({ message: { token: token, notification: { title: titulo, body: cuerpo }, webpush: { fcm_options: { link: url } } } }),
      muteHttpExceptions: true,
    });
  } catch (e) { /* un aviso que falla no debe romper el disparador */ }
}

// ---- El disparador diario: por cada spot con seguidores, mira si viene un día Bueno o Muy bueno ----
function comprobarVientoDiario() {
  const h = hoja_();
  const n = h.getLastRow();
  if (n < 2) return;
  const filas = h.getRange(2, 1, n - 1, 4).getValues();
  const porSpot = {};
  filas.forEach(function (f, i) {
    const spotId = String(f[1]);
    if (!porSpot[spotId]) porSpot[spotId] = [];
    porSpot[spotId].push({ fila: i + 2, token: String(f[2]), ultima: String(f[3] || '') });
  });
  const spotIds = Object.keys(porSpot);
  if (!spotIds.length) return;

  const datos = obtenerSpots_();
  const mapaSpots = {}; datos.SPOTS.forEach(function (s) { mapaSpots[s.id] = s; });

  spotIds.forEach(function (spotId) {
    const spot = mapaSpots[spotId];
    if (!spot) return; // el spot ya no existe (o es "Mis spots", que no vive en el servidor)
    const peligro = (datos.CONSEJOS[spotId] || {}).peligro || [];
    try {
      const uv = 'https://api.open-meteo.com/v1/forecast?latitude=' + spot.lat + '&longitude=' + spot.lon +
        '&hourly=wind_speed_10m,wind_gusts_10m,wind_direction_10m,weather_code&wind_speed_unit=kn&timezone=Atlantic%2FCanary&forecast_days=4&cell_selection=' + (spot.interior ? 'land' : 'sea');
      const v = JSON.parse(UrlFetchApp.fetch(uv, { muteHttpExceptions: true }).getContentText());
      let olasPorHora = {};
      if (!spot.interior) {
        const uo = 'https://marine-api.open-meteo.com/v1/marine?latitude=' + spot.lat + '&longitude=' + spot.lon +
          '&hourly=wave_height&timezone=Atlantic%2FCanary&forecast_days=4';
        const o = JSON.parse(UrlFetchApp.fetch(uo, { muteHttpExceptions: true }).getContentText());
        if (o.hourly) o.hourly.time.forEach(function (t, i) { olasPorHora[t] = o.hourly.wave_height[i]; });
      }
      const hoyISO = Utilities.formatDate(new Date(), 'Atlantic/Canary', 'yyyy-MM-dd');
      const porDia = {};
      v.hourly.time.forEach(function (iso, i) {
        const fecha = iso.split('T')[0];
        if (fecha === hoyISO) return; // de hoy no avisamos, solo de los próximos días
        const hora = parseInt(iso.split('T')[1], 10);
        if (hora < 9 || hora > 19) return;
        const w = v.hourly.wind_speed_10m[i], g = v.hourly.wind_gusts_10m[i], d = v.hourly.wind_direction_10m[i], cod = v.hourly.weather_code[i];
        const ola = olasPorHora[iso] != null ? olasPorHora[iso] : null;
        const nn = evaluarNota_(spot, peligro, w, g, d, ola, cod);
        if (!porDia[fecha]) porDia[fecha] = 0;
        porDia[fecha] = Math.max(porDia[fecha], nn);
      });
      const diaBueno = Object.keys(porDia).sort().find(function (f) { return porDia[f] >= 3; });
      if (!diaBueno) return;
      porSpot[spotId].forEach(function (seg) {
        if (seg.ultima === diaBueno) return; // ya se avisó de este mismo día
        enviarPush_(seg.token, 'Canelo Wind', 'Pinta ' + (porDia[diaBueno] >= 4 ? 'muy bueno' : 'bueno') + ' en ' + spot.nombre + ' el ' + fechaBonita_(diaBueno), 'https://canelowind.com/#spot=' + spotId);
        h.getRange(seg.fila, 4).setValue(diaBueno);
      });
    } catch (e) { /* si falla un spot, seguimos con los demás */ }
  });
}
