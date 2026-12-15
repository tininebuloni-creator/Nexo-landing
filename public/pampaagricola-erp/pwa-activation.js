/* pwa-activation.js — Activación universal de licencias PAMPAN1 en PWAs (Celular / Navegador) */
(function (global) {
  'use strict';

  var ACTIVATE_URL = 'https://pages.dev';

  var APP_MAP = [
    { match: /agricola/i, product: 'pampa-agricola', key: 'nexoAgricolaLicense' },
    { match: /agro/i, product: 'pampa-agro', key: 'nexoAgroLicense' },
    { match: /ganaderia/i, product: 'pampa-ganaderia', key: 'nexoGanaderiaLicense' },
    { match: /tambo/i, product: 'pampa-tambo', key: 'tambo_license' },
    { match: /porcinos/i, product: 'pampa-porcinos', key: 'PampaPorcinosLicense' },
    { match: /precision/i, product: 'pampa-precision', key: 'PampaPrecisionLicense' },
    { match: /biogas/i, product: 'pampa-biogas', key: 'nexoBiogasLicense' },
    { match: /hidroponia/i, product: 'pampa-hidroponia', key: 'nexoHidroponiaLicense' },
    { match: /topografia/i, product: 'pampa-topografia', key: 'nexoTopografiaLicense' },
    { match: /coop/i, product: 'pampa-coop', key: 'nexoCoopLicense' },
    { match: /pbp/i, product: 'pampa-pbp', key: 'nexoPbpLicense' },
    { match: /fiscal/i, product: 'pampa-fiscal', key: 'nexoFiscalLicense' }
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
    var docEl = global.document && global.document.documentElement;
    var attrProduct = docEl && docEl.getAttribute('data-app');
    var rawProduct = attrProduct || global.PAMPA_PRODUCT || '';

    if (rawProduct) {
      var norm = String(rawProduct).toLowerCase().replace(/-(basica|profesional|max|premium)$/i, '');
      for (var i = 0; i < APP_MAP.length; i++) {
        if (APP_MAP[i].match.test(norm)) return APP_MAP[i];
      }
      return {
        product: norm,
        key: 'pampa_license_' + norm.replace(/[^a-z0-9]/gi, '_')
      };
    }

    var hint = (global.location.pathname || '') + ' ' + ((global.document && global.document.title) || '');
    for (var j = 0; j < APP_MAP.length; j++) {
      if (APP_MAP[j].match.test(hint)) return APP_MAP[j];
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
    var detected = detectApp();
    var app = {
      product: options.product || detected.product,
      key: options.storageKey || detected.key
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
    try {
      var r = JSON.parse(global.localStorage.getItem(app.key) || 'null');
      if (!r || r.trial || r.type === 'trial') return null;
      var token = r.token || r.key || '';
      if (String(token).indexOf('PAMPAN1.') !== 0) return null;
      if (app.product && r.product && String(r.product).toLowerCase().indexOf(app.product) === -1) return null;
      var vence = r.expiresAt || (r.payload && r.payload.expiresAt);
      if (vence && new Date(String(vence).slice(0, 10) + 'T23:59:59Z') < new Date()) return null;
      global.PAMPA_PAID_LICENSE = r;
      return r;
    } catch (e) {}
    return null;
  }

  function openModal() {
    if (document.getElementById('pampaPwaActModal')) return;
    var overlay = document.createElement('div');
    overlay.id = 'pampaPwaActModal';
    overlay.style.cssText = 'position:fixed;inset:0;z-index:2147483649;display:grid;place-items:center;padding:16px;background:rgba(15,23,42,.95);font:14px Arial,sans-serif';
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
      var input = document.getElementById('pampaPwaTokenInput').value;
      var msg = document.getElementById('pampaPwaActMsg');
      var btn = document.getElementById('pampaPwaActSubmit');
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

  function enhanceTrialBanner() {
    var banner = document.getElementById('pampaTrialAgotado');
    if (!banner) return;

    if (hasActiveLicense()) {
      banner.remove();
      return;
    }

    if (banner.querySelector('[data-pampa-activate-btn]')) return;
    var target = banner.querySelector('section') || banner;

    var btn = document.createElement('button');
    btn.type = 'button';
    btn.setAttribute('data-pampa-activate-btn', '1');
    btn.textContent = 'Tengo una licencia';
    btn.style.cssText = 'display:inline-block;margin:8px 0 0 8px;padding:10px 14px;border:0;border-radius:6px;background:#16a34a;color:#fff;font-weight:700;font-size:16px;cursor:pointer';
    btn.onclick = openModal;
    target.appendChild(btn);
  }

  function ensureFloatingActivateBtn() {
    if (isDesktop() || hasActiveLicense()) return;
    if (document.getElementById('pampaPwaFloatingActBtn')) return;
    if (!document.body) return;

    var btn = document.createElement('button');
    btn.id = 'pampaPwaFloatingActBtn';
    btn.type = 'button';
    btn.textContent = '🔑 Activar Licencia';

btn.style.cssText = 'position:fixed;bottom:14px;right:14px;z-index:2147483640;padding:8px 12px;border:0;border-radius:999px;background:#16a34a;color:#fff;font:bold 12px Arial,sans-serif;box-shadow:0 4px 12px rgba(0,0,0,.25);cursor:pointer';
btn.onclick = openModal;
document.body.appendChild(btn);
}
function bypassTrialIfPaid() {
if (!hasActiveLicense()) return;
var existing = document.getElementById('pampaTrialAgotado');
if (existing) existing.remove();
var floatBtn = document.getElementById('pampaPwaFloatingActBtn');
if (floatBtn) floatBtn.remove();
if (global.PampaTrialGuard && typeof global.PampaTrialGuard.mostrarAgotado === 'function') {
global.PampaTrialGuard.mostrarAgotado = function () {};
}
}
function initObserver() {
bypassTrialIfPaid();
enhanceTrialBanner();
ensureFloatingActivateBtn();
if (typeof MutationObserver === 'function' && document.documentElement) {
var obs = new MutationObserver(function () {
bypassTrialIfPaid();
enhanceTrialBanner();
ensureFloatingActivateBtn();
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
