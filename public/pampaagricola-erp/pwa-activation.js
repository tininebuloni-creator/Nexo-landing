/* pwa-activation.js — Activación de licencias PAMPAN1 en PWAs (Celular / Navegador)
 * Conecta con POST https://pages.dev para registrar el cupo
 * en LICENSE_ACTIVATIONS, guarda la licencia en localStorage para uso 100% offline,
 * y agrega el botón de activación en el cartel de trial finalizado.
 */
(function (global) {
  'use strict';

  var ACTIVATE_URL = 'https://pages.dev';

  var APP_MAP = [
    { match: /agro/i, product: 'pampa-agro', key: 'nexoAgroLicense' },
    { match: /ganaderia/i, product: 'pampa-ganaderia', key: 'nexoGanaderiaLicense' },
    { match: /tambo/i, product: 'pampa-tambo', key: 'tambo_license' },
    { match: /porcinos/i, product: 'pampa-porcinos', key: 'PampaPorcinosLicense' },
    { match: /precision/i, product: 'pampa-precision', key: 'PampaPrecisionLicense' },
    { match: /biogas/i, product: 'pampa-biogas', key: 'nexoBiogasLicense' },
    { match: /hidroponia/i, product: 'pampa-hidroponia', key: 'nexoHidroponiaLicense' }
  ];

  function isDesktop() {
    return Boolean(
      global.PAMPA_DESKTOP_MODE ||
      global.electronAPI ||
      /\bElectron\//.test((global.navigator && global.navigator.userAgent) || '') ||
      global.location.protocol === 'file:'
    );
  }

  function detectApp() {
    if (global.PAMPA_PRODUCT && global.PAMPA_LICENSE_STORAGE_KEY) {
      return { product: global.PAMPA_PRODUCT, key: global.PAMPA_LICENSE_STORAGE_KEY };
    }
    var hint = (global.location.pathname || '') + ' ' + ((global.document && global.document.title) || '');
    for (var i = 0; i < APP_MAP.length; i++) {
      if (APP_MAP[i].match.test(hint)) return APP_MAP[i];
    }
    return { product: '', key: 'pampa-license-cache' };
  }

  function getDeviceId() {
    var id = null;
    try { id = global.localStorage.getItem('pampa_device_id'); } catch (e) {}
    if (!id) {
      id = (global.crypto && global.crypto.randomUUID)
        ? global.crypto.randomUUID()
        : 'dev-' + Date.now() + '-' + Math.random().toString(36).slice(2, 10);
      try { global.localStorage.setItem('pampa_device_id', id); } catch (e) {}
    }
    return id;
  }

  function activatePwa(rawToken, options) {
    options = options || {};
    var token = String(rawToken || '').replace(/\s+/g, '');
    var app = {
      product: options.product || detectApp().product,
      key: options.storageKey || detectApp().key
    };

    if (!token || token.indexOf('PAMPAN1.') !== 0) {
      return Promise.resolve({ ok: false, error: 'El código debe empezar con PAMPAN1.' });
    }

    var verifyPromise = (global.PampaLicenseSigned && global.PampaLicenseSigned.verifyLicense)
      ? global.PampaLicenseSigned.verifyLicense(token, { product: app.product || undefined })
      : Promise.resolve({ valid: true, token: token });

    return verifyPromise.then(function (check) {
      if (!check.valid) {
        return { ok: false, error: check.error || 'Licencia inválida o vencida.' };
      }

      var deviceId = getDeviceId();
      return fetch(ACTIVATE_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          token: token,
          deviceId: deviceId,
          product: app.product || check.product || ''
        })
      }).then(function (res) {
        return res.json().catch(function () { return {}; }).then(function (data) {
          if (!res.ok || !data.ok) {
            var errores = {
              MAX_DEVICES_REACHED: 'Se alcanzó el límite de ' + (data.maxUsers || '') + ' dispositivos permitidos.',
              LICENSE_REVOKED: 'Esta licencia fue revocada o suspendida.',
              LICENSE_EXPIRED: 'Esta licencia se encuentra vencida.',
              PRODUCT_MISMATCH: 'Esta licencia pertenece a otra aplicación de PAMPA N.',
              INVALID_SIGNATURE: 'La firma digital de la licencia no es válida.'
            };
            return { ok: false, error: errores[data.error] || 'No se pudo validar el cupo en el servidor.' };
          }

          var record = Object.assign({}, check, {
            token: token,
            key: token,
            raw: token,
            deviceId: deviceId,
            licenseId: data.licenseId,
            product: data.product || app.product,
            plan: data.plan || check.plan,
            maxUsers: data.maxUsers,
            expiresAt: data.expiresAt || check.expiresAt,
            activatedAt: new Date().toISOString(),
            offline: true
          });

          try {
            global.localStorage.setItem(app.key, JSON.stringify(record));
            global.PAMPA_PAID_LICENSE = record;
          } catch (e) {}

          return { ok: true, license: record };
        });
      }).catch(function () {
        return { ok: false, error: 'Necesitás conexión a internet la primera vez para activar este celular.' };
      });
    });
  }

  function hasActiveLicense() {
    var app = detectApp();
    var claves = [app.key, 'nexoAgroLicense', 'nexoGanaderiaLicense', 'tambo_license', 'PampaPorcinosLicense', 'PampaPrecisionLicense', 'pampa-license-cache'];
    for (var i = 0; i < claves.length; i++) {
      try {
        var r = JSON.parse(global.localStorage.getItem(claves[i]) || 'null');
        if (!r || r.trial || r.type === 'trial') continue;
        var token = r.token || r.key || '';
        if (String(token).indexOf('PAMPAN1.') !== 0) continue;
        var vence = r.expiresAt || (r.payload && r.payload.expiresAt);
        if (vence && new Date(String(vence).slice(0, 10) + 'T23:59:59Z') < new Date()) continue;
        global.PAMPA_PAID_LICENSE = r;
        return r;
      } catch (e) {}
    }
    return null;
  }

  function openModal() {
    if (document.getElementById('pampaPwaActModal')) return;
    var overlay = document.createElement('div');
    overlay.id = 'pampaPwaActModal';
    overlay.style.cssText = 'position:fixed;inset:0;z-index:2147483649;display:grid;place-items:center;padding:16px;background:rgba(15,23,42,.92);font:14px Arial,sans-serif';
    overlay.innerHTML =
      '<div style="background:#fff;color:#172033;border-radius:10px;padding:20px;max-width:460px;width:100%;box-shadow:0 18px 48px rgba(0,0,0,.35)">' +
        '<h3 style="margin:0 0 8px;font-size:18px">Activar licencia PAMPA N</h3>' +
        '<p style="margin:0 0 10px;line-height:1.4;color:#475569">Pegá el código de licencia (<b>PAMPAN1....</b>) para habilitar este dispositivo. Solo necesitás internet esta primera vez.</p>' +
        '<textarea id="pampaPwaTokenInput" rows="4" spellcheck="false" placeholder="PAMPAN1...." style="width:100%;box-sizing:border-box;padding:8px;border:1px solid #cbd5e1;border-radius:6px;font:12px monospace"></textarea>' +
        '<div id="pampaPwaActMsg" style="min-height:18px;margin-top:8px;font-size:12px;color:#b91c1c"></div>' +
        '<div style="display:flex;gap:8px;justify-content:flex-end;margin-top:12px">' +
          '<button type="button" id="pampaPwaActCancel" style="padding:9px 14px;border:0;border-radius:6px;background:#e2e8f0;color:#172033;font-weight:700;cursor:pointer">Cancelar</button>' +
          '<button type="button" id="pampaPwaActSubmit" style="padding:9px 14px;border:0;border-radius:6px;background:#16a34a;color:#fff;font-weight:700;cursor:pointer">Activar ahora</button>' +
        '</div>' +
      '</div>';

    document.body.appendChild(overlay);
    document.getElementById('pampaPwaActCancel').onclick = function () { overlay.remove(); };
    document.getElementById('pampaPwaActSubmit').onclick = function () {
      /** @type {HTMLTextAreaElement} */
      var inputElement = /** @type {HTMLTextAreaElement} */ (document.getElementById('pampaPwaTokenInput'));
      var input = inputElement.value;
      /** @type {HTMLElement} */
      var msg = document.getElementById('pampaPwaActMsg');
      /** @type {HTMLButtonElement} */
      var btn = /** @type {HTMLButtonElement} */ (document.getElementById('pampaPwaActSubmit'));
      msg.style.color = '#475569';
      msg.textContent = 'Validando licencia y cupo de dispositivo...';
      btn.disabled = true;

      activatePwa(input).then(function (res) {
        btn.disabled = false;
        if (res.ok) {
          overlay.remove();
          if (typeof global.showToast === 'function') global.showToast('Licencia activada correctamente.', 'success');
          global.location.reload();
        } else {
          msg.style.color = '#b91c1c';
          msg.textContent = res.error;
        }
      });
    };
  }

  // Inyecta el botón "Tengo una licencia" dentro del cartel #pampaTrialAgotado
  // o elimina ese cartel si el usuario ya activó su licencia paga.
  function enhanceTrialBanner() {
    var banner = document.getElementById('pampaTrialAgotado');
    if (!banner) return;

    if (hasActiveLicense()) {
      banner.remove();
      return;
    }

    if (banner.querySelector('[data-pampa-activate-btn]')) return;
    var section = banner.querySelector('section');
    if (!section) return;

    var btn = document.createElement('button');
    btn.type = 'button';
    btn.setAttribute('data-pampa-activate-btn', '1');
    btn.textContent = 'Tengo una licencia';
    btn.style.cssText = 'display:inline-block;margin-left:8px;padding:10px 14px;border:0;border-radius:6px;background:#16a34a;color:#fff;font-weight:700;font-size:16px;cursor:pointer';
    btn.onclick = openModal;
    section.appendChild(btn);
  }

  function bypassTrialIfPaid() {
    if (!hasActiveLicense()) return;
    var existing = document.getElementById('pampaTrialAgotado');
    if (existing) existing.remove();
    if (global.PampaTrialGuard && typeof global.PampaTrialGuard.mostrarAgotado === 'function') {
      global.PampaTrialGuard.mostrarAgotado = function () {};
    }
  }

  function initObserver() {
    bypassTrialIfPaid();
    enhanceTrialBanner();
    if (typeof MutationObserver === 'function' && document.documentElement) {
      var obs = new MutationObserver(function () {
        bypassTrialIfPaid();
        enhanceTrialBanner();
      });
obs.observe(document.documentElement, { childList: true, subtree: true });
}
}
global.PampaPwaActivation = {
activate: activatePwa,
hasActiveLicense: hasActiveLicense,
getDeviceId: getDeviceId,
openModal: openModal,
isDesktop: isDesktop
};
hasActiveLicense();
if (document.readyState === 'loading') {
document.addEventListener('DOMContentLoaded', initObserver, { once: true });
} else {
initObserver();
}
})(typeof window !== 'undefined' ? window : globalThis);