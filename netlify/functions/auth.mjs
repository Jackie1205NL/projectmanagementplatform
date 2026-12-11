import {
  CORS_HEADERS,
  issueToken,
  jsonResponse,
  verifyTokenFromRequest
} from './_auth.mjs';
import {
  authenticateUser,
  getUserByUsername
} from './_users.mjs';

export default async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }

  try {
    if (req.method === 'GET') {
      const tokenUser = verifyTokenFromRequest(req);
      if (!tokenUser) {
        return jsonResponse({ ok: false, error: '未登录或会话已过期' }, 401);
      }
      const stored = await getUserByUsername(tokenUser.username, req);
      if (!stored) {
        return jsonResponse({ ok: false, error: '账号已被移除或会话已失效' }, 401);
      }
      return jsonResponse({
        ok: true,
        user: {
          username: stored.username,
          displayName: tokenUser.displayName || stored.displayName,
          role: stored.role
        }
      });
    }

    if (req.method === 'POST') {
      let body;
      try {
        body = await req.json();
      } catch {
        return jsonResponse({ ok: false, error: '请求格式错误' }, 400);
      }
      const { username, password, displayName } = body || {};
      const authed = await authenticateUser(username, password, req);
      if (!authed) {
        return jsonResponse({ ok: false, error: '账号或密码不正确' }, 401);
      }
      const finalName = String(displayName || '').trim() || authed.displayName || authed.username;
      const issued = issueToken(authed.username, finalName, authed.role);
      return jsonResponse({ ok: true, ...issued });
    }

    return jsonResponse({ ok: false, error: 'Method Not Allowed' }, 405);
  } catch (err) {
    console.error('[auth function error]', err);
    return jsonResponse({ ok: false, error: `登录服务异常：${err?.message || '未知错误'}` }, 500);
  }
};
