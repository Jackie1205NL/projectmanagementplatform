import {
  CORS_HEADERS,
  jsonResponse,
  verifyTokenFromRequest
} from './_auth.mjs';
import {
  authenticateUser,
  createUser,
  deleteUser,
  getUserByUsername,
  listUsers,
  normalizeUsername,
  updateUserPassword
} from './_users.mjs';

export default async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }

  const tokenUser = verifyTokenFromRequest(req);
  if (!tokenUser) {
    return jsonResponse({ ok: false, error: '未登录或会话已过期，请重新登录' }, 401);
  }

  try {
    const currentUser = await getUserByUsername(tokenUser.username, req);
    if (!currentUser) {
      return jsonResponse({ ok: false, error: '当前账号已失效，请重新登录' }, 401);
    }
    const isAdmin = currentUser.role === 'admin';
    const url = new URL(req.url);

    // GET /api/users -> list users (admin sees all; member sees own profile)
    if (req.method === 'GET') {
      const users = isAdmin ? await listUsers(req) : [currentUser];
      return jsonResponse({ ok: true, isAdmin, currentUser, users });
    }

    // POST /api/users -> create user (admin only)
    if (req.method === 'POST') {
      if (!isAdmin) {
        return jsonResponse({ ok: false, error: '仅管理员可执行新增用户操作' }, 403);
      }
      let body;
      try {
        body = await req.json();
      } catch {
        return jsonResponse({ ok: false, error: '请求格式错误' }, 400);
      }
      const res = await createUser({
        username: body?.username,
        password: body?.password,
        displayName: body?.displayName,
        role: body?.role
      }, req);
      if (!res.ok) {
        return jsonResponse({ ok: false, error: res.error }, res.status || 400);
      }
      return jsonResponse({ ok: true, user: res.user }, 201);
    }

    // PUT /api/users -> change password (or admin updates displayName/role)
    if (req.method === 'PUT') {
      let body;
      try {
        body = await req.json();
      } catch {
        return jsonResponse({ ok: false, error: '请求格式错误' }, 400);
      }

      const targetUsername = normalizeUsername(body?.username || currentUser.username);
      const isSelf = targetUsername.toLowerCase() === currentUser.username.toLowerCase();

      if (!isAdmin && !isSelf) {
        return jsonResponse({ ok: false, error: '普通用户仅支持修改自己的资料或密码' }, 403);
      }

      if (!isAdmin) {
        const wantsPwd = body?.newPassword !== undefined && body?.newPassword !== null && String(body.newPassword) !== '';
        const wantsName = body?.displayName !== undefined;
        if (!wantsPwd && !wantsName) {
          return jsonResponse({ ok: false, error: '请提供要修改的显示名称或新密码' }, 400);
        }
        if (wantsPwd) {
          const verified = await authenticateUser(currentUser.username, body?.currentPassword, req);
          if (!verified) {
            return jsonResponse({ ok: false, error: '当前密码不正确' }, 400);
          }
        }
        const res = await updateUserPassword(
          currentUser.username,
          wantsPwd ? body.newPassword : undefined,
          wantsName ? { displayName: body.displayName } : {},
          req
        );
        if (!res.ok) {
          return jsonResponse({ ok: false, error: res.error }, res.status || 400);
        }
        return jsonResponse({ ok: true, user: res.user });
      }

      const res = await updateUserPassword(targetUsername, body?.newPassword, {
        displayName: body?.displayName,
        role: body?.role
      }, req);
      if (!res.ok) {
        return jsonResponse({ ok: false, error: res.error }, res.status || 400);
      }
      return jsonResponse({ ok: true, user: res.user });
    }

    // DELETE /api/users?username=... -> delete user (admin only)
    if (req.method === 'DELETE') {
      if (!isAdmin) {
        return jsonResponse({ ok: false, error: '仅管理员可执行删除用户操作' }, 403);
      }
      const targetUsername = normalizeUsername(url.searchParams.get('username'));
      const res = await deleteUser(targetUsername, currentUser.username, req);
      if (!res.ok) {
        return jsonResponse({ ok: false, error: res.error }, res.status || 400);
      }
      return jsonResponse({ ok: true, deletedUsername: res.deletedUsername });
    }

    return jsonResponse({ ok: false, error: 'Method Not Allowed' }, 405);
  } catch (err) {
    console.error('[users function error]', err);
    return jsonResponse({ ok: false, error: `用户服务异常：${err?.message || '未知错误'}` }, 500);
  }
};
