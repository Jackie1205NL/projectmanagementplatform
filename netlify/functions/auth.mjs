import {
  CORS_HEADERS,
  issueToken,
  jsonResponse,
  verifyCredentials,
  verifyTokenFromRequest
} from './_auth.mjs';

export default async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }

  if (req.method === 'GET') {
    const user = verifyTokenFromRequest(req);
    if (!user) {
      return jsonResponse({ ok: false, error: '未登录或会话已过期' }, 401);
    }
    return jsonResponse({ ok: true, user });
  }

  if (req.method === 'POST') {
    let body;
    try {
      body = await req.json();
    } catch {
      return jsonResponse({ ok: false, error: '请求格式错误' }, 400);
    }
    const { username, password, displayName } = body || {};
    if (!verifyCredentials(username, password)) {
      return jsonResponse({ ok: false, error: '账号或密码不正确' }, 401);
    }
    const issued = issueToken(String(username).trim(), displayName);
    return jsonResponse({ ok: true, ...issued });
  }

  return jsonResponse({ ok: false, error: 'Method Not Allowed' }, 405);
};
