const PUBLIC_KEY_PEM = `-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEAq7tUZMWSHD1Q36bRapLV6adFdCUzm9mwrV94npOEW3c=
-----END PUBLIC KEY-----`;

function decodeBase64Url(value) {
  const base64 = String(value).replace(/-/g, '+').replace(/_/g, '/');
  const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, '=');
  const binary = atob(padded);
  return Uint8Array.from(binary, (c) => c.charCodeAt(0));
}

async function verifyPampaToken(token) {
  const parts = String(token || '').trim().split('.');
  if (parts.length !== 3 || parts[0] !== 'PAMPAN1') return null;

  const pemBody = PUBLIC_KEY_PEM.replace(/-----BEGIN [^-]+-----|-----END [^-]+-----|\s+/g, '');
  const keyBytes = Uint8Array.from(atob(pemBody), (c) => c.charCodeAt(0));
  const publicKey = await crypto.subtle.importKey('spki', keyBytes, { name: 'Ed25519' }, false, ['verify']);

  const payloadBytes = decodeBase64Url(parts[1]);
  const signatureBytes = decodeBase64Url(parts[2]);
  const isValid = await crypto.subtle.verify({ name: 'Ed25519' }, publicKey, signatureBytes, payloadBytes);
  if (!isValid) return null;

  return JSON.parse(new TextDecoder().decode(payloadBytes));
}

export async function onRequestPost({ request, env }) {
  try {
    const { token, deviceId, product } = await request.json();
    if (!token || !deviceId) {
      return Response.json({ ok: false, error: 'MISSING_PARAMS' }, { status: 400 });
    }

    const payload = await verifyPampaToken(token);
    if (!payload || !payload.licenseId) {
      return Response.json({ ok: false, error: 'INVALID_SIGNATURE' }, { status: 401 });
    }

    if (product && payload.product !== product) {
      return Response.json({ ok: false, error: 'PRODUCT_MISMATCH' }, { status: 403 });
    }

    const kvKey = `license:${payload.licenseId}`;
    const rawRecord = await env.LICENSE_ACTIVATIONS.get(kvKey);
    const record = rawRecord ? JSON.parse(rawRecord) : {
      licenseId: payload.licenseId,
      product: payload.product,
      plan: payload.plan,
      maxUsers: Number(payload.maxUsers),
      expiresAt: payload.expiresAt,
      status: 'active',
      devices: []
    };

    if (record.status === 'revoked') {
      return Response.json({ ok: false, error: 'LICENSE_REVOKED' }, { status: 403 });
    }

    const effectiveExpiry = record.expiresAt || payload.expiresAt;
    if (new Date(`${effectiveExpiry}T23:59:59Z`) < new Date()) {
      return Response.json({ ok: false, error: 'LICENSE_EXPIRED', expiresAt: effectiveExpiry }, { status: 403 });
    }

    const devices = Array.isArray(record.devices) ? record.devices : [];
    const maxUsers = Number(record.maxUsers ?? payload.maxUsers);

    if (!devices.includes(deviceId)) {
      if (maxUsers !== -1 && devices.length >= maxUsers) {
        return Response.json({
          ok: false,
          error: 'MAX_DEVICES_REACHED',
          maxUsers,
          activeDevices: devices.length
        }, { status: 403 });
      }
      devices.push(deviceId);
      record.devices = devices;
      record.updatedAt = new Date().toISOString();
      await env.LICENSE_ACTIVATIONS.put(kvKey, JSON.stringify(record));
    }

    return Response.json({
      ok: true,
      licenseId: payload.licenseId,
      product: payload.product,
      plan: payload.plan,
      maxUsers,
      expiresAt: effectiveExpiry,
      activeDevices: devices.length
    });
  } catch {
    return Response.json({ ok: false, error: 'INTERNAL_ERROR' }, { status: 500 });
  }
}
