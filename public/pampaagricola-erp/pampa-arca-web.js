// Pampa · ARCA en las versiones web (prueba sin escritorio). Lo copia scripts/sync-arca-web.js a cada app: no editar las copias.
// El navegador no puede llamar a los servicios de ARCA (no habilitan CORS) y el certificado y la clave no se mandan a ningún
// servidor. Por eso, en la web:
//  - CUIT, ambiente, certificado y clave quedan SOLO en este navegador (IndexedDB) y se validan acá (que sean de ARCA,
//    vigentes, del CUIT y del ambiente elegidos, que la clave corresponda y que firme un pedido de acceso al WSAA);
//  - también se puede seguir sin certificado, en modo demostración;
//  - las operaciones (CTG, COE, CAE...) devuelven respuestas SIMULADAS marcadas "sin validez fiscal", con numeración propia
//    de este equipo, para recorrer todo el circuito. Las reales se hacen desde la app de escritorio;
//  - los catálogos de ARCA (granos, provincias, localidades) vienen de una copia estática bajada de ARCA (./arca-catalogos/).
// Cada app registra sus rutas con PampaArcaWeb.registrar(app, rutas) y pasa por PampaArcaWeb.pedir(app, metodo, ruta, cuerpo)
// cuando no hay servidor de escritorio. Requiere vendor/forge.min.js solo para validar certificados.
(function () {
  'use strict';
  if (window.PampaArcaWeb) return;
  const AVISO = 'SIMULACIÓN de la prueba web: sin validez fiscal. Las operaciones reales con ARCA se hacen desde la app de escritorio.';
  const DB = 'pampa-arca-web';
  const rutasPorApp = {};
  const configs = {};

  // ---------- Almacenamiento local ----------
  function idb() {
    return new Promise((ok, mal) => {
      const req = indexedDB.open(DB, 1);
      req.onupgradeneeded = () => req.result.createObjectStore('config');
      req.onsuccess = () => ok(req.result);
      req.onerror = () => mal(req.error);
    });
  }
  async function leerConfig(app) {
    if (configs[app] !== undefined) return configs[app];
    try {
      const db = await idb();
      configs[app] = await new Promise((ok) => { const r = db.transaction('config').objectStore('config').get(app); r.onsuccess = () => ok(r.result || null); r.onerror = () => ok(null); });
    } catch { configs[app] = null; }
    return configs[app];
  }
  async function guardarConfig(app, cfg) {
    const db = await idb();
    await new Promise((ok, mal) => { const tx = db.transaction('config', 'readwrite'); tx.objectStore('config').put(cfg, app); tx.oncomplete = ok; tx.onerror = () => mal(tx.error); });
    configs[app] = cfg;
    window.dispatchEvent(new CustomEvent('pampa-arca-web', { detail: { app } }));
  }
  async function borrarConfig(app) {
    try { const db = await idb(); db.transaction('config', 'readwrite').objectStore('config').delete(app); } catch { /* */ }
    configs[app] = null;
    window.dispatchEvent(new CustomEvent('pampa-arca-web', { detail: { app } }));
  }
  const claveLocal = (app, que) => `pampa-arca-web:${app}:${que}`;
  function leerLocal(app, que, porDefecto) { try { return JSON.parse(localStorage.getItem(claveLocal(app, que))) ?? porDefecto; } catch { return porDefecto; } }
  function guardarLocal(app, que, valor) { try { localStorage.setItem(claveLocal(app, que), JSON.stringify(valor)); } catch { /* */ } }

  // ---------- Validación del certificado (igual que PampaFiscal) ----------
  function forge() {
    if (window.forge) return Promise.resolve(window.forge);
    return new Promise((ok, mal) => {
      const s = document.createElement('script');
      s.src = './vendor/forge.min.js';
      s.onload = () => ok(window.forge);
      s.onerror = () => mal(new Error('No se pudo cargar el lector de certificados.'));
      document.head.appendChild(s);
    });
  }
  const soloDigitos = (v) => String(v ?? '').replace(/\D/g, '');
  const cuitValido = (c) => {
    const d = soloDigitos(c);
    if (d.length !== 11) return false;
    const m = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2];
    const s = m.reduce((t, x, i) => t + x * Number(d[i]), 0);
    let v = 11 - (s % 11); if (v === 11) v = 0; if (v === 10) v = 9;
    return v === Number(d[10]);
  };
  const fechaCorta = (d) => d.toLocaleDateString('es-AR');
  function leerCertificado(f, texto, binario) {
    if (/-----BEGIN CERTIFICATE-----/.test(texto)) return f.pki.certificateFromPem(texto);
    return f.pki.certificateFromAsn1(f.asn1.fromDer(f.util.createBuffer(binario)));
  }
  function leerClave(f, texto) {
    if (/ENCRYPTED/.test(texto)) throw new Error('La clave está protegida con contraseña: usá la clave privada sin contraseña que generaste para ARCA.');
    return f.pki.privateKeyFromPem(texto);
  }
  async function firmarTra(f, cert, clave, servicio) {
    const ahora = new Date();
    const ms = ahora.getTime();
    const iso = (d) => d.toISOString().replace(/\.\d{3}Z$/, '-00:00');
    const tra = `<?xml version="1.0" encoding="UTF-8"?><loginTicketRequest version="1.0"><header><uniqueId>${Math.floor(ms / 1000)}</uniqueId><generationTime>${iso(new Date(ms - 600000))}</generationTime><expirationTime>${iso(new Date(ms + 600000))}</expirationTime></header><service>${servicio}</service></loginTicketRequest>`;
    const p7 = f.pkcs7.createSignedData();
    p7.content = f.util.createBuffer(tra, 'utf8');
    p7.addCertificate(cert);
    p7.addSigner({ key: clave, certificate: cert, digestAlgorithm: f.pki.oids.sha256, authenticatedAttributes: [{ type: f.pki.oids.contentType, value: f.pki.oids.data }, { type: f.pki.oids.messageDigest }, { type: f.pki.oids.signingTime, value: ahora }] });
    p7.sign();
    return f.util.encode64(f.asn1.toDer(p7.toAsn1()).getBytes());
  }
  async function validar(cfg) {
    const controles = [];
    const ok = (cond, si, no) => { controles.push({ ok: Boolean(cond), texto: cond ? si : no }); return Boolean(cond); };
    ok(cuitValido(cfg.cuit), `CUIT ${cfg.cuit} válido.`, 'El CUIT no es válido (revisá los 11 dígitos).');
    if (cfg.demostracion) {
      ok(true, 'Modo demostración: sin certificado (las operaciones son simuladas igual).', '');
      return { ok: controles.every((c) => c.ok), controles, info: {} };
    }
    const f = await forge();
    let cert = null; let clave = null; const info = {};
    try { cert = leerCertificado(f, cfg.certTexto || '', cfg.certBinario || ''); ok(true, 'Certificado leído.', ''); } catch (e) { ok(false, '', `No se pudo leer el certificado: ${e.message}`); }
    try { clave = cfg.claveTexto ? leerClave(f, cfg.claveTexto) : null; ok(clave, 'Clave privada leída.', cfg.claveTexto ? '' : 'Falta la clave privada (.key).'); } catch (e) { ok(false, '', `No se pudo leer la clave: ${e.message}`); }
    if (cert) {
      const attr = (l, n) => ((l.getField(n) || {}).value || '');
      const serial = ((cert.subject.getField({ type: '2.5.4.5' }) || {}).value) || '';
      info.titular = attr(cert.subject, 'CN') || attr(cert.subject, 'O');
      info.cuitCert = (serial.match(/\d{11}/) || [''])[0];
      info.emisor = [attr(cert.issuer, 'CN'), attr(cert.issuer, 'O')].filter(Boolean).join(' · ');
      info.desde = cert.validity.notBefore; info.hasta = cert.validity.notAfter;
      info.ambienteCert = /test|homo/i.test(info.emisor) ? 'HOMOLOGACION' : 'PRODUCCION';
      ok(/afip|arca|computadores/i.test(info.emisor), `Emitido por ARCA (${info.emisor}).`, `El certificado no parece emitido por ARCA (emisor: ${info.emisor || 'desconocido'}).`);
      const ahora = new Date();
      ok(ahora >= info.desde && ahora <= info.hasta, `Vigente del ${fechaCorta(info.desde)} al ${fechaCorta(info.hasta)}.`, `Fuera de vigencia (del ${fechaCorta(info.desde)} al ${fechaCorta(info.hasta)}).`);
      ok(info.cuitCert && info.cuitCert === soloDigitos(cfg.cuit), `Es del CUIT ${info.cuitCert}.`, `El certificado es del CUIT ${info.cuitCert || 'sin CUIT'}, no del ${cfg.cuit}.`);
      ok(info.ambienteCert === cfg.ambiente, `Corresponde a ${cfg.ambiente === 'PRODUCCION' ? 'producción' : 'homologación'}.`, `Es un certificado de ${info.ambienteCert === 'PRODUCCION' ? 'producción' : 'homologación'} y elegiste ${cfg.ambiente === 'PRODUCCION' ? 'producción' : 'homologación'}.`);
      if (clave) ok(cert.publicKey.n.equals(clave.n), 'La clave privada corresponde al certificado.', 'La clave privada NO corresponde a este certificado.');
    }
    if (cert && clave && controles.every((c) => c.ok)) {
      try { await firmarTra(f, cert, clave, 'wsfe'); ok(true, 'Pedido de acceso al WSAA firmado correctamente (listo para conectarse desde el escritorio).', ''); } catch (e) { ok(false, '', `No se pudo firmar el pedido de acceso: ${e.message}`); }
    }
    return { ok: controles.every((c) => c.ok), controles, info: { ...info, desde: info.desde ? info.desde.toISOString() : '', hasta: info.hasta ? info.hasta.toISOString() : '' } };
  }

  // ---------- Diálogo de configuración ----------
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  function leerArchivo(input, binario) {
    const archivo = input.files && input.files[0];
    if (!archivo) return Promise.resolve('');
    return new Promise((ok, mal) => {
      const r = new FileReader();
      r.onload = () => ok(r.result);
      r.onerror = () => mal(r.error);
      if (binario) r.readAsBinaryString(archivo); else r.readAsText(archivo);
    });
  }
  function configurar(app, { cuitSugerido = '' } = {}) {
    return new Promise((resolver) => {
      const previo = configs[app] || {};
      const fondo = document.createElement('div');
      fondo.setAttribute('role', 'dialog');
      fondo.setAttribute('aria-modal', 'true');
      fondo.setAttribute('aria-label', 'Conexión con ARCA (prueba web)');
      fondo.style.cssText = 'position:fixed;inset:0;z-index:2147483000;background:rgba(0,0,0,.55);display:flex;align-items:center;justify-content:center;padding:16px;font-family:inherit';
      fondo.innerHTML = `<div style="background:#1b1e24;color:#eee;max-width:520px;width:100%;border-radius:12px;padding:20px;border:1px solid #c8932f;max-height:90vh;overflow:auto">
        <h3 style="margin:0 0 6px;color:#f0b44c">Conexión con ARCA · prueba web</h3>
        <p style="margin:0 0 12px;font-size:13px;color:#bbb">En la web las operaciones con ARCA son <strong>simuladas y sin validez fiscal</strong>. El certificado y la clave quedan solo en este navegador: no se envían a ningún servidor.</p>
        <form style="display:grid;gap:10px">
          <label style="display:grid;gap:4px;font-size:13px">CUIT<input name="cuit" inputmode="numeric" value="${esc(previo.cuit || cuitSugerido)}" style="padding:8px;border-radius:6px;border:1px solid #555;background:#111;color:#eee" required></label>
          <label style="display:grid;gap:4px;font-size:13px">Ambiente<select name="ambiente" style="padding:8px;border-radius:6px;border:1px solid #555;background:#111;color:#eee"><option value="HOMOLOGACION">Homologación (pruebas)</option><option value="PRODUCCION">Producción</option></select></label>
          <label style="display:flex;gap:8px;align-items:center;font-size:13px"><input type="checkbox" name="demostracion"> Seguir sin certificado (modo demostración)</label>
          <label style="display:grid;gap:4px;font-size:13px">Certificado de ARCA (.crt / .pem)<input type="file" name="cert" accept=".crt,.pem,.cer,.txt"><textarea name="certPegado" rows="4" spellcheck="false" autocomplete="off" placeholder="…o pegá acá el contenido (-----BEGIN CERTIFICATE----- …)" style="padding:8px;border-radius:6px;border:1px solid #555;background:#111;color:#eee;font-family:monospace;font-size:12px;resize:vertical"></textarea></label>
          <label style="display:grid;gap:4px;font-size:13px">Clave privada (.key)<input type="file" name="clave" accept=".key,.pem,.txt"><textarea name="clavePegada" rows="4" spellcheck="false" autocomplete="off" placeholder="…o pegá acá el contenido (-----BEGIN PRIVATE KEY----- …)" style="padding:8px;border-radius:6px;border:1px solid #555;background:#111;color:#eee;font-family:monospace;font-size:12px;resize:vertical"></textarea></label>
          <div data-resultado style="font-size:13px"></div>
          <div style="display:flex;gap:8px;justify-content:flex-end;flex-wrap:wrap">
            ${previo.cuit ? '<button type="button" data-borrar style="padding:8px 12px;border-radius:6px;border:1px solid #777;background:transparent;color:#eee">Borrar conexión</button>' : ''}
            <button type="button" data-cancelar style="padding:8px 12px;border-radius:6px;border:1px solid #777;background:transparent;color:#eee">Cancelar</button>
            <button type="submit" style="padding:8px 12px;border-radius:6px;border:0;background:#f0b44c;color:#111;font-weight:600">Validar y guardar</button>
          </div>
        </form></div>`;
      document.body.appendChild(fondo);
      const form = fondo.querySelector('form');
      form.elements.ambiente.value = previo.ambiente || 'HOMOLOGACION';
      form.elements.demostracion.checked = Boolean(previo.demostracion);
      const cerrar = (valor) => { fondo.remove(); resolver(valor); };
      fondo.querySelector('[data-cancelar]').onclick = () => cerrar(null);
      const borrar = fondo.querySelector('[data-borrar]');
      if (borrar) borrar.onclick = async () => { await borrarConfig(app); cerrar(null); };
      form.onsubmit = async (e) => {
        e.preventDefault();
        const salida = fondo.querySelector('[data-resultado]');
        salida.textContent = 'Validando…';
        try {
          const cfg = {
            cuit: soloDigitos(form.elements.cuit.value), ambiente: form.elements.ambiente.value, demostracion: form.elements.demostracion.checked,
            certTexto: previo.certTexto || '', certBinario: previo.certBinario || '', claveTexto: previo.claveTexto || ''
          };
          if (form.elements.cert.files.length) { cfg.certBinario = await leerArchivo(form.elements.cert, true); cfg.certTexto = /BEGIN CERTIFICATE/.test(cfg.certBinario) ? cfg.certBinario : ''; }
          if (form.elements.clave.files.length) cfg.claveTexto = await leerArchivo(form.elements.clave, false);
          const certPegado = form.elements.certPegado.value.trim(); const clavePegada = form.elements.clavePegada.value.trim();
          if (certPegado) { cfg.certTexto = certPegado; cfg.certBinario = ''; }
          if (clavePegada) cfg.claveTexto = clavePegada;
          cfg.validacion = await validar(cfg);
          salida.innerHTML = cfg.validacion.controles.map((c) => `<div style="color:${c.ok ? '#8fd18f' : '#ff8a80'}">${c.ok ? '✔' : '✖'} ${esc(c.texto)}</div>`).join('');
          if (!cfg.validacion.ok) return;
          await guardarConfig(app, cfg);
          setTimeout(() => cerrar(cfg), 900);
        } catch (error) {
          salida.innerHTML = `<div style="color:#ff8a80">✖ ${esc(error.message)}</div>`;
        }
      };
    });
  }

  // Igual que el diálogo pero desde un formulario propio de la app (datos cargados en pantalla). Lo que no venga
  // (certificado o clave) se conserva de la configuración anterior. Guarda solo si la validación pasa.
  async function guardar(app, { cuit, ambiente, demostracion = false, certTexto = '', certBinario = '', claveTexto = '' } = {}) {
    const previo = (await leerConfig(app)) || {};
    const cfg = {
      cuit: soloDigitos(cuit), ambiente: ambiente === 'PRODUCCION' ? 'PRODUCCION' : 'HOMOLOGACION', demostracion: Boolean(demostracion),
      certTexto: previo.certTexto || '', certBinario: previo.certBinario || '', claveTexto: previo.claveTexto || ''
    };
    if (String(certTexto).trim()) { cfg.certTexto = String(certTexto).trim(); cfg.certBinario = ''; } else if (certBinario) { cfg.certBinario = certBinario; cfg.certTexto = ''; }
    if (String(claveTexto).trim()) cfg.claveTexto = String(claveTexto).trim();
    cfg.validacion = await validar(cfg);
    if (cfg.validacion.ok) await guardarConfig(app, cfg);
    return cfg.validacion;
  }

  // ---------- Catálogos estáticos de ARCA (WSCPE) ----------
  const cacheCatalogo = {};
  async function catalogo(tabla, provincia) {
    const archivo = tabla === 'localidades' ? `localidades-${soloDigitos(provincia) || '0'}.json` : `${tabla}.json`;
    if (!cacheCatalogo[archivo]) {
      cacheCatalogo[archivo] = fetch(`./arca-catalogos/${archivo}`, { cache: 'force-cache' }).then((r) => {
        if (!r.ok) throw new Error(`No está el catálogo de ARCA "${tabla}" en esta versión web.`);
        return r.json();
      });
    }
    return cacheCatalogo[archivo];
  }
  async function catalogoInfo() {
    try { return await (await fetch('./arca-catalogos/info.json', { cache: 'force-cache' })).json(); } catch { return {}; }
  }

  // ---------- Utilidades para simular ----------
  const azar = (n) => Array.from({ length: n }, () => Math.floor(Math.random() * 10)).join('');
  function siguiente(app, clave) {
    const m = leerLocal(app, 'numeracion', {});
    m[clave] = (m[clave] || 0) + 1;
    guardarLocal(app, 'numeracion', m);
    return m[clave];
  }
  const documentos = {
    listar: (app, tipo) => leerLocal(app, `docs:${tipo}`, []),
    agregar: (app, tipo, doc) => { const l = leerLocal(app, `docs:${tipo}`, []); l.push(doc); guardarLocal(app, `docs:${tipo}`, l); return doc; },
    actualizar: (app, tipo, filtro, cambios) => {
      const l = leerLocal(app, `docs:${tipo}`, []);
      const i = l.findIndex(filtro);
      if (i < 0) return null;
      l[i] = { ...l[i], ...cambios };
      guardarLocal(app, `docs:${tipo}`, l);
      return l[i];
    }
  };
  const util = {
    AVISO, azar, siguiente, documentos, soloDigitos, cuitValido, catalogo, catalogoInfo,
    redondear: (n) => Math.round((Number(n) || 0) * 100) / 100,
    hoy: () => new Date().toISOString().slice(0, 10),
    ctg: () => `10${azar(9)}`,
    coe: () => `3301${azar(8)}`,
    cae: () => `7${azar(13)}`,
    vencimiento: (dias = 10) => { const d = new Date(); d.setDate(d.getDate() + dias); return d.toISOString().slice(0, 10).replace(/-/g, ''); },
    error: (mensaje, status = 422, extra = {}) => Object.assign(new Error(mensaje), { status, ...extra })
  };

  // ---------- Registro de rutas y despacho ----------
  function registrar(app, rutas) { rutasPorApp[app] = (rutasPorApp[app] || []).concat(rutas); }
  function ruteable(app, metodo, ruta) {
    const camino = String(ruta || '').split('?')[0];
    return (rutasPorApp[app] || []).find((r) => r.metodo === String(metodo || 'GET').toUpperCase() && r.patron.test(camino));
  }
  async function pedir(app, metodo, ruta, cuerpo, { cuitSugerido = '' } = {}) {
    const r = ruteable(app, metodo, ruta);
    if (!r) throw util.error('Esta función se usa desde la app de escritorio (en la web no está disponible).', 501);
    let cfg = await leerConfig(app);
    if (!r.sinConfig && !(cfg && cfg.validacion && cfg.validacion.ok)) {
      cfg = await configurar(app, { cuitSugerido });
      if (!cfg) throw util.error('Configurá la conexión con ARCA (o el modo demostración) para simular la operación en la web.', 409);
    }
    const [camino, consulta] = String(ruta).split('?');
    const params = Object.fromEntries(new URLSearchParams(consulta || ''));
    const match = camino.match(r.patron);
    await new Promise((ok) => setTimeout(ok, 400)); // como si respondiera ARCA
    return r.manejar({ match, params, cuerpo: cuerpo || {}, cfg: cfg || {}, app, util });
  }
  async function estado(app) {
    const cfg = await leerConfig(app);
    return { configurada: Boolean(cfg && cfg.validacion && cfg.validacion.ok), demostracion: Boolean(cfg && cfg.demostracion), cuit: cfg ? cfg.cuit : '', ambiente: cfg ? cfg.ambiente : 'HOMOLOGACION', info: cfg && cfg.validacion ? cfg.validacion.info : {} };
  }

  window.PampaArcaWeb = { AVISO, registrar, ruteable, pedir, estado, configurar, guardar, leerConfig, borrarConfig, catalogo, catalogoInfo, util };
})();
