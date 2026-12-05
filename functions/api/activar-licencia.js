// functions/api/activar-licencia.js
const PUBLIC_KEY_PEM = `-----BEGIN PUBLIC KEY-----
...pega aquí el contenido de packages/core-licensing/security/license-public-key.js...
-----END PUBLIC KEY-----`;

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
};

// Manejar preflight CORS del navegador
export async function onRequestOptions() {
  return new Response(null, { headers: corsHeaders });
}

// Manejar activación POST
export async function onRequestPost(context) {
  const { request, env } = context;

  try {
    const { licenseKey, deviceId, appId } = await request.json();

    if (!licenseKey || !deviceId || !licenseKey.startsWith('PAMPAN1.')) {
      return jsonResponse({ ok: false, error: 'Formato de licencia o dispositivo inválido.' }, 400);
    }

    // 1. Verificar firma Ed25519
    const payload = await verificarFirmaPampa(licenseKey);
    if (!payload) {
      return jsonResponse({ ok: false, error: 'Licencia alterada o firma inválida.' }, 403);
    }

    // 2. Verificar aplicación y vencimiento
    if (appId && payload.app && payload.app !== appId) {
      return jsonResponse({ ok: false, error: `Esta licencia pertenece a ${payload.app}.` }, 403);
    }

    if (payload.expiresAt && Date.now() > new Date(payload.expiresAt).getTime()) {
      return jsonResponse({ ok: false, error: 'La licencia se encuentra vencida.' }, 403);
    }

    // 3. Controlar límite de usuarios en LICENSE_ACTIVATIONS
    const maxUsuarios = Number(payload.usuarios || payload.max_users || 1);

    // Plan ilimitado (-1): aprueba directo sin consumir escrituras en KV
    if (maxUsuarios === -1) {
      return jsonResponse({ ok: true, payload, deviceId, ilimitado: true });
    }

    const keyHash = await sha256Hex(licenseKey);
    const registroRaw = await env.LICENSE_ACTIVATIONS.get(keyHash);
    let dispositivos = registroRaw ? JSON.parse(registroRaw) : [];

    if (!dispositivos.includes(deviceId)) {
      if (dispositivos.length >= maxUsuarios) {
        return jsonResponse({
          ok: false,
          error: `Cupo completo: esta licencia admite hasta ${maxUsuarios} dispositivos.`
        }, 403);
      }
      dispositivos.push(deviceId);
      await env.LICENSE_ACTIVATIONS.put(keyHash, JSON.stringify(dispositivos));
    }

    return jsonResponse({
      ok: true,
      payload,
      deviceId,
      cuposUsados: dispositivos.length,
      cuposTotales: maxUsuarios
    });

  } catch (err) {
    return jsonResponse({ ok: false, error: 'Error al procesar la activación.' }, 500);
  }
}

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json', ...corsHeaders }
  });
}

async function sha256Hex(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
}

async function verificarFirmaPampa(licenseKey) {
  const sinPrefijo = licenseKey.replace(/^PAMPAN1\./, '');
  const [payloadB64, firmaB64] = sinPrefijo.split('.');
  if (!payloadB64 || !firmaB64) return null;

  const pemClean = PUBLIC_KEY_PEM.replace(/-----[^-]+-----/g, '').replace(/\s+/g, '');
  const keyBuf = Uint8Array.from(atob(pemClean), c => c.charCodeAt(0));

  const publicKey = await crypto.subtle.importKey(
    'spki',
    keyBuf.buffer,
    { name: 'Ed25519' },
    false,
    ['verify']
  );

  const firmaBytes = base64UrlToBytes(firmaB64);
  const dataBytes = new TextEncoder().encode(payloadB64);

  const valida = await crypto.subtle.verify({ name: 'Ed25519' }, publicKey, firmaBytes, dataBytes);
  if (!valida) return null;

  return JSON.parse(new TextDecoder().decode(base64UrlToBytes(payloadB64)));
}

function base64UrlToBytes(b64url) {
  const b64 = b64url.replace(/-/g, '+').replace(/_/g, '/');
  const pad = b64.length % 4 === 0 ? '' : '='.repeat(4 - (b64.length % 4));
  return Uint8Array.from(atob(b64 + pad), c => c.charCodeAt(0));
}
