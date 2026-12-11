import crypto from 'node:crypto';

const DEFAULT_USER = 'pharmaron';
const DEFAULT_PASS = '123456';
const DEFAULT_SECRET = 'pmp-pharmaron-pdms-netlify-v2-secret-2026';
const TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

export function getAuthConfig() {
  return {
    username: process.env.PMP_USERNAME || DEFAULT_USER,
    password: process.env.PMP_PASSWORD || DEFAULT_PASS,
    secret: process.env.PMP_AUTH_SECRET || process.env.SITE_ID || DEFAULT_SECRET
  };
}

function safeEqual(a, b) {
  const bufA = Buffer.from(String(a || ''), 'utf8');
  const bufB = Buffer.from(String(b || ''), 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function verifyCredentials(username, password) {
  const cfg = getAuthConfig();
  return safeEqual(String(username || '').trim(), cfg.username)
    && safeEqual(String(password || ''), cfg.password);
}

function b64urlEncode(str) {
  return Buffer.from(str, 'utf8')
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

function b64urlDecode(str) {
  const pad = str.length % 4 === 0 ? '' : '='.repeat(4 - (str.length % 4));
  const b64 = str.replace(/-/g, '+').replace(/_/g, '/') + pad;
  return Buffer.from(b64, 'base64').toString('utf8');
}

function sign(payloadB64, secret) {
  return crypto
    .createHmac('sha256', secret)
    .update(payloadB64)
    .digest('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

export function issueToken(username, displayName = '') {
  const cfg = getAuthConfig();
  const now = Date.now();
  const payload = {
    sub: username,
    name: String(displayName || username).trim().slice(0, 32) || username,
    iat: now,
    exp: now + TOKEN_TTL_MS
  };
  const payloadB64 = b64urlEncode(JSON.stringify(payload));
  const sig = sign(payloadB64, cfg.secret);
  return {
    token: `${payloadB64}.${sig}`,
    user: { username: payload.sub, displayName: payload.name },
    expiresAt: new Date(payload.exp).toISOString()
  };
}

export function verifyTokenFromRequest(req) {
  const authHeader = req.headers.get('authorization') || req.headers.get('Authorization') || '';
  const m = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!m) return null;
  const raw = m[1].trim();
  const parts = raw.split('.');
  if (parts.length !== 2) return null;
  const [payloadB64, sig] = parts;
  const cfg = getAuthConfig();
  const expectedSig = sign(payloadB64, cfg.secret);
  if (!safeEqual(sig, expectedSig)) return null;
  try {
    const payload = JSON.parse(b64urlDecode(payloadB64));
    if (!payload || !payload.sub || !payload.exp || Date.now() > payload.exp) return null;
    return { username: payload.sub, displayName: payload.name || payload.sub };
  } catch {
    return null;
  }
}

export const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  'Cache-Control': 'no-store'
};

export function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...CORS_HEADERS
    }
  });
}
