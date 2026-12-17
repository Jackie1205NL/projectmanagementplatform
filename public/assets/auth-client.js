/* Shared Authentication, User Management & Cloud Storage Client (Netlify Functions + Local Preview Fallback) */
(function (global) {
  'use strict';

  const SESSION_KEY = 'pmp_auth_session_v2';
  const LOCAL_CATALOG_KEY = 'pmp_local_catalog_v2';
  const LOCAL_DOC_PREFIX = 'pmp_local_doc_v2:';
  const LOCAL_USERS_KEY = 'pmp_local_users_v2';
  const DEFAULT_PROJECT_ID = 'pdms-trial-migration';
  const USERNAME_RE = /^[a-zA-Z0-9._-]{2,32}$/;

  let detectedMode = null; // 'cloud' | 'local'

  function getSession() {
    try {
      const raw = localStorage.getItem(SESSION_KEY) || sessionStorage.getItem(SESSION_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || !parsed.token || !parsed.user) return null;
      if (parsed.expiresAt && Date.now() > new Date(parsed.expiresAt).getTime()) {
        clearSession();
        return null;
      }
      return parsed;
    } catch {
      return null;
    }
  }

  function saveSession(sessionObj, remember = true) {
    clearSession();
    const raw = JSON.stringify(sessionObj);
    try {
      if (remember) localStorage.setItem(SESSION_KEY, raw);
      else sessionStorage.setItem(SESSION_KEY, raw);
    } catch {
      sessionStorage.setItem(SESSION_KEY, raw);
    }
  }

  function updateSessionUser(patch) {
    const sess = getSession();
    if (!sess) return null;
    const remember = !!localStorage.getItem(SESSION_KEY);
    const next = {
      ...sess,
      user: { ...(sess.user || {}), ...patch }
    };
    saveSession(next, remember);
    return next;
  }

  function clearSession() {
    try { localStorage.removeItem(SESSION_KEY); } catch {}
    try { sessionStorage.removeItem(SESSION_KEY); } catch {}
  }

  function getMode() {
    const s = getSession();
    return detectedMode || s?.mode || 'cloud';
  }

  function isLocalFileProtocol() {
    return window.location.protocol === 'file:';
  }

  async function apiFetch(url, options = {}) {
    if (isLocalFileProtocol()) {
      const err = new Error('LOCAL_FILE_MODE');
      err.isNetworkFallback = true;
      throw err;
    }
    const sess = getSession();
    const headers = { ...(options.headers || {}) };
    if (options.body && !headers['Content-Type']) {
      headers['Content-Type'] = 'application/json';
    }
    if (sess?.token) {
      headers['Authorization'] = `Bearer ${sess.token}`;
    }
    let resp;
    try {
      resp = await fetch(url, { ...options, headers, cache: 'no-store' });
    } catch (e) {
      const err = new Error('API_UNREACHABLE');
      err.isNetworkFallback = true;
      throw err;
    }
    const ct = resp.headers.get('content-type') || '';
    // Static servers without Netlify Functions return 404/501 HTML for /api/*
    if (!ct.includes('application/json')) {
      const err = new Error('API_NOT_DEPLOYED');
      err.isNetworkFallback = true;
      throw err;
    }
    const data = await resp.json();
    if (!resp.ok) {
      const err = new Error(data?.error || `请求失败 (${resp.status})`);
      err.status = resp.status;
      err.data = data;
      throw err;
    }
    detectedMode = 'cloud';
    return data;
  }

  // ==================== LOCAL PREVIEW USER STORE ====================
  function randomHex(len = 16) {
    try {
      const arr = new Uint8Array(len);
      crypto.getRandomValues(arr);
      return Array.from(arr, (b) => b.toString(16).padStart(2, '0')).join('');
    } catch {
      return Math.random().toString(16).slice(2) + Date.now().toString(16);
    }
  }

  function fallbackHash(str) {
    let h1 = 0xdeadbeef ^ str.length;
    let h2 = 0x41c6ce57 ^ str.length;
    for (let i = 0; i < str.length; i++) {
      const ch = str.charCodeAt(i);
      h1 = Math.imul(h1 ^ ch, 2654435761);
      h2 = Math.imul(h2 ^ ch, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (h2 >>> 0).toString(16).padStart(8, '0') + (h1 >>> 0).toString(16).padStart(8, '0');
  }

  async function hashLocalPassword(password, salt = null) {
    const s = salt || randomHex(12);
    const input = `${s}:${String(password || '')}`;
    if (global.crypto && global.crypto.subtle && typeof TextEncoder !== 'undefined') {
      const buf = await global.crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
      const hex = Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
      return `sha256$${s}$${hex}`;
    }
    return `fb$${s}$${fallbackHash(input)}`;
  }

  async function verifyLocalPassword(password, storedHash) {
    if (!storedHash || typeof storedHash !== 'string') return false;
    const parts = storedHash.split('$');
    if (parts.length !== 3) return false;
    const [alg, salt] = parts;
    if (alg === 'sha256') {
      const expected = await hashLocalPassword(password, salt);
      return expected === storedHash;
    }
    if (alg === 'fb') {
      const input = `${salt}:${String(password || '')}`;
      return `fb$${salt}$${fallbackHash(input)}` === storedHash;
    }
    return false;
  }

  function sanitizeUserRecord(u) {
    if (!u) return null;
    return {
      username: u.username,
      displayName: u.displayName || u.username,
      role: u.role === 'admin' ? 'admin' : 'member',
      createdAt: u.createdAt || null,
      updatedAt: u.updatedAt || null
    };
  }

  async function ensureLocalUsersSeeded() {
    let catalog = null;
    try {
      const raw = localStorage.getItem(LOCAL_USERS_KEY);
      if (raw) catalog = JSON.parse(raw);
    } catch {}
    if (!catalog || !Array.isArray(catalog.users) || catalog.users.length === 0) {
      const now = new Date().toISOString();
      const users = [
        {
          username: 'admin',
          displayName: '管理员',
          role: 'admin',
          passwordHash: await hashLocalPassword('123456'),
          createdAt: now,
          updatedAt: now
        },
        {
          username: 'pharmaron',
          displayName: 'pharmaron',
          role: 'member',
          passwordHash: await hashLocalPassword('123456'),
          createdAt: now,
          updatedAt: now
        },
        {
          username: 'pharmaronrpm',
          displayName: 'pharmaronrpm',
          role: 'member',
          passwordHash: await hashLocalPassword('123456'),
          createdAt: now,
          updatedAt: now
        }
      ];
      catalog = { schemaVersion: 1, updatedAt: now, users };
      localStorage.setItem(LOCAL_USERS_KEY, JSON.stringify(catalog));
    }
    return catalog;
  }

  function saveLocalUsersCatalog(catalog) {
    catalog.updatedAt = new Date().toISOString();
    localStorage.setItem(LOCAL_USERS_KEY, JSON.stringify(catalog));
    return catalog;
  }

  // ==================== AUTH ====================
  async function login(username, password, displayName = '', remember = true) {
    const u = String(username || '').trim();
    const p = String(password || '');
    const dn = String(displayName || '').trim();

    try {
      const res = await apiFetch('/api/auth', {
        method: 'POST',
        body: JSON.stringify({ username: u, password: p, displayName: dn })
      });
      const sess = {
        token: res.token,
        user: res.user,
        expiresAt: res.expiresAt,
        mode: 'cloud'
      };
      detectedMode = 'cloud';
      saveSession(sess, remember);
      return { ok: true, session: sess, mode: 'cloud' };
    } catch (err) {
      if (!err.isNetworkFallback) {
        return { ok: false, error: err.message || '账号或密码不正确' };
      }
      // Graceful local preview auth when running without Netlify Functions
      const catalog = await ensureLocalUsersSeeded();
      const found = catalog.users.find((x) => String(x.username || '').toLowerCase() === u.toLowerCase());
      if (found && await verifyLocalPassword(p, found.passwordHash)) {
        const sess = {
          token: 'local-preview-token',
          user: {
            username: found.username,
            displayName: dn || found.displayName || found.username,
            role: found.role === 'admin' ? 'admin' : 'member'
          },
          expiresAt: new Date(Date.now() + 7 * 86400000).toISOString(),
          mode: 'local'
        };
        detectedMode = 'local';
        saveSession(sess, remember);
        return { ok: true, session: sess, mode: 'local' };
      }
      return { ok: false, error: '账号或密码不正确' };
    }
  }

  async function verifySession() {
    const sess = getSession();
    if (!sess) return null;
    if (sess.mode === 'local' || isLocalFileProtocol()) {
      detectedMode = 'local';
      const catalog = await ensureLocalUsersSeeded();
      const found = catalog.users.find(
        (x) => String(x.username || '').toLowerCase() === String(sess.user?.username || '').toLowerCase()
      );
      if (!found) {
        clearSession();
        return null;
      }
      const enriched = updateSessionUser({
        username: found.username,
        displayName: sess.user?.displayName || found.displayName || found.username,
        role: found.role === 'admin' ? 'admin' : 'member'
      });
      return enriched || sess;
    }
    try {
      const res = await apiFetch('/api/auth', { method: 'GET' });
      detectedMode = 'cloud';
      const updated = updateSessionUser(res.user);
      return { ...(updated || sess), user: res.user, mode: 'cloud' };
    } catch (err) {
      if (err.isNetworkFallback) {
        detectedMode = 'local';
        const catalog = await ensureLocalUsersSeeded();
        const found = catalog.users.find(
          (x) => String(x.username || '').toLowerCase() === String(sess.user?.username || '').toLowerCase()
        );
        if (!found) {
          clearSession();
          return null;
        }
        const enriched = updateSessionUser({
          username: found.username,
          displayName: sess.user?.displayName || found.displayName || found.username,
          role: found.role === 'admin' ? 'admin' : 'member'
        });
        return { ...(enriched || sess), mode: 'local' };
      }
      if (err.status === 401) {
        clearSession();
        return null;
      }
      return sess;
    }
  }

  async function verifyCurrentPassword(password) {
    const sess = getSession();
    const username = String(sess?.user?.username || '').trim();
    const pwd = String(password || '');
    if (!username) {
      return { ok: false, error: '当前登录状态无效，请重新登录' };
    }
    if (!pwd) {
      return { ok: false, error: '请输入管理员密码' };
    }

    if (sess.mode === 'local' || isLocalFileProtocol()) {
      const catalog = await ensureLocalUsersSeeded();
      const found = catalog.users.find((x) => String(x.username || '').toLowerCase() === username.toLowerCase());
      if (found && await verifyLocalPassword(pwd, found.passwordHash)) {
        return { ok: true, mode: 'local' };
      }
      return { ok: false, error: '管理员密码不正确，请重新输入' };
    }

    try {
      await apiFetch('/api/auth', {
        method: 'POST',
        body: JSON.stringify({
          username,
          password: pwd,
          displayName: sess.user?.displayName || username
        })
      });
      return { ok: true, mode: 'cloud' };
    } catch (err) {
      if (!err.isNetworkFallback) {
        return { ok: false, error: err.status === 401 ? '管理员密码不正确，请重新输入' : (err.message || '密码验证失败') };
      }
      const catalog = await ensureLocalUsersSeeded();
      const found = catalog.users.find((x) => String(x.username || '').toLowerCase() === username.toLowerCase());
      if (found && await verifyLocalPassword(pwd, found.passwordHash)) {
        return { ok: true, mode: 'local' };
      }
      return { ok: false, error: '管理员密码不正确，请重新输入' };
    }
  }

  function logout() {
    clearSession();
    window.location.href = 'index.html';
  }

  // ==================== USER MANAGEMENT API ====================
  async function listUsers() {
    try {
      const res = await apiFetch('/api/users', { method: 'GET' });
      return {
        users: res.users || [],
        isAdmin: !!res.isAdmin,
        currentUser: res.currentUser,
        mode: 'cloud'
      };
    } catch (err) {
      if (!err.isNetworkFallback) throw err;
      detectedMode = 'local';
      const sess = getSession();
      if (!sess?.user?.username) throw new Error('未登录或会话已过期');
      const catalog = await ensureLocalUsersSeeded();
      const current = catalog.users.find(
        (x) => String(x.username || '').toLowerCase() === String(sess.user.username).toLowerCase()
      );
      if (!current) throw new Error('当前账号已失效，请重新登录');
      const currentSanitized = sanitizeUserRecord(current);
      const isAdmin = currentSanitized.role === 'admin';
      return {
        users: isAdmin ? catalog.users.map(sanitizeUserRecord) : [currentSanitized],
        isAdmin,
        currentUser: currentSanitized,
        mode: 'local'
      };
    }
  }

  async function createUser({ username, password, displayName = '', role = 'member' }) {
    try {
      const res = await apiFetch('/api/users', {
        method: 'POST',
        body: JSON.stringify({ username, password, displayName, role })
      });
      return { ok: true, user: res.user, mode: 'cloud' };
    } catch (err) {
      if (!err.isNetworkFallback) throw err;
      detectedMode = 'local';
      const sess = getSession();
      const catalog = await ensureLocalUsersSeeded();
      const actor = catalog.users.find(
        (x) => String(x.username || '').toLowerCase() === String(sess?.user?.username || '').toLowerCase()
      );
      if (!actor || actor.role !== 'admin') throw new Error('仅管理员可执行新增用户操作');

      const cleanUser = String(username || '').trim();
      if (!USERNAME_RE.test(cleanUser)) {
        throw new Error('账号仅支持 2-32 位字母、数字、点、下划线或连字符');
      }
      const p = String(password || '');
      if (p.length < 4 || p.length > 64) {
        throw new Error('密码长度需在 4-64 位之间');
      }
      if (catalog.users.some((x) => String(x.username || '').toLowerCase() === cleanUser.toLowerCase())) {
        throw new Error(`账号「${cleanUser}」已存在`);
      }

      const now = new Date().toISOString();
      const record = {
        username: cleanUser,
        displayName: String(displayName || '').trim().slice(0, 32) || cleanUser,
        role: role === 'admin' ? 'admin' : 'member',
        passwordHash: await hashLocalPassword(p),
        createdAt: now,
        updatedAt: now
      };
      catalog.users.push(record);
      saveLocalUsersCatalog(catalog);
      return { ok: true, user: sanitizeUserRecord(record), mode: 'local' };
    }
  }

  async function changePassword({ username, newPassword, currentPassword = '', displayName, role }) {
    try {
      const res = await apiFetch('/api/users', {
        method: 'PUT',
        body: JSON.stringify({ username, newPassword, currentPassword, displayName, role })
      });
      const curSess = getSession();
      if (res.user && curSess?.user?.username && String(res.user.username).toLowerCase() === String(curSess.user.username).toLowerCase()) {
        updateSessionUser({ displayName: res.user.displayName, role: res.user.role });
      }
      return { ok: true, user: res.user, mode: 'cloud' };
    } catch (err) {
      if (!err.isNetworkFallback) throw err;
      detectedMode = 'local';
      const sess = getSession();
      const catalog = await ensureLocalUsersSeeded();
      const actor = catalog.users.find(
        (x) => String(x.username || '').toLowerCase() === String(sess?.user?.username || '').toLowerCase()
      );
      if (!actor) throw new Error('当前账号已失效，请重新登录');

      const targetName = String(username || actor.username).trim().toLowerCase();
      const isSelf = targetName === actor.username.toLowerCase();
      const isAdmin = actor.role === 'admin';

      if (!isAdmin && !isSelf) throw new Error('普通用户仅支持修改自己的资料或密码');

      const target = catalog.users.find((x) => String(x.username || '').toLowerCase() === targetName);
      if (!target) throw new Error(`账号「${username}」不存在`);

      const wantsPwd = newPassword !== undefined && newPassword !== null && String(newPassword) !== '';
      if (!isAdmin && wantsPwd) {
        const okCur = await verifyLocalPassword(currentPassword, target.passwordHash);
        if (!okCur) throw new Error('当前密码不正确');
      }

      if (wantsPwd) {
        const p = String(newPassword);
        if (p.length < 4 || p.length > 64) throw new Error('密码长度需在 4-64 位之间');
        target.passwordHash = await hashLocalPassword(p);
      }

      if ((isAdmin || isSelf) && displayName !== undefined) {
        target.displayName = String(displayName || '').trim().slice(0, 32) || target.username;
      }
      if (isAdmin && role !== undefined) {
        const nextRole = role === 'admin' ? 'admin' : 'member';
        if (target.role === 'admin' && nextRole !== 'admin') {
          const adminCnt = catalog.users.filter((x) => x.role === 'admin').length;
          if (adminCnt <= 1) throw new Error('系统至少需要保留一名管理员账号');
        }
        target.role = nextRole;
      }

      target.updatedAt = new Date().toISOString();
      saveLocalUsersCatalog(catalog);
      const sanitized = sanitizeUserRecord(target);
      if (isSelf) {
        updateSessionUser({ displayName: sanitized.displayName, role: sanitized.role });
      }
      return { ok: true, user: sanitized, mode: 'local' };
    }
  }

  async function deleteUser(username) {
    try {
      const res = await apiFetch(`/api/users?username=${encodeURIComponent(username)}`, {
        method: 'DELETE'
      });
      return { ok: true, deletedUsername: res.deletedUsername, mode: 'cloud' };
    } catch (err) {
      if (!err.isNetworkFallback) throw err;
      detectedMode = 'local';
      const sess = getSession();
      const catalog = await ensureLocalUsersSeeded();
      const actor = catalog.users.find(
        (x) => String(x.username || '').toLowerCase() === String(sess?.user?.username || '').toLowerCase()
      );
      if (!actor || actor.role !== 'admin') throw new Error('仅管理员可执行删除用户操作');

      const targetName = String(username || '').trim().toLowerCase();
      if (targetName === actor.username.toLowerCase()) {
        throw new Error('不能删除当前正在登录的账号');
      }
      const idx = catalog.users.findIndex((x) => String(x.username || '').toLowerCase() === targetName);
      if (idx < 0) throw new Error(`账号「${username}」不存在`);

      const target = catalog.users[idx];
      if (target.role === 'admin') {
        const adminCnt = catalog.users.filter((x) => x.role === 'admin').length;
        if (adminCnt <= 1) throw new Error('不能删除最后一个管理员账号');
      }
      catalog.users.splice(idx, 1);
      saveLocalUsersCatalog(catalog);
      return { ok: true, deletedUsername: target.username, mode: 'local' };
    }
  }

  // ==================== LOCAL PREVIEW FALLBACK STORAGE ====================
  async function loadLocalSeedDoc() {
    try {
      const resp = await fetch('./data/pdms-trial-migration.v2.json', { cache: 'no-store' });
      if (resp.ok) return await resp.json();
    } catch {}
    if (global.PMP_EMBEDDED_SEED_DOC) {
      return JSON.parse(JSON.stringify(global.PMP_EMBEDDED_SEED_DOC));
    }
    return null;
  }

  function toLocalCatalogEntry(doc) {
    const p = doc.project || {};
    const stats = global.PMPSchema ? global.PMPSchema.computeDocStats(doc) : {};
    return {
      id: p.id,
      name: p.name || '未命名项目',
      code: p.code || '',
      category: p.category || '项目管理',
      status: p.status || '进行中',
      owner: p.owner || '',
      targetMilestone: p.targetMilestone || '',
      description: p.description || '',
      templateType: p.templateType || 'generic',
      createdAt: p.createdAt || new Date().toISOString(),
      updatedAt: p.updatedAt || new Date().toISOString(),
      updatedBy: p.updatedBy || 'admin',
      revision: p.revision || 1,
      stats
    };
  }

  async function ensureLocalSeeded() {
    let catalog = null;
    try {
      const raw = localStorage.getItem(LOCAL_CATALOG_KEY);
      if (raw) catalog = JSON.parse(raw);
    } catch {}
    if (!catalog || !Array.isArray(catalog.projects) || catalog.projects.length === 0) {
      const seed = await loadLocalSeedDoc();
      if (seed) {
        localStorage.setItem(LOCAL_DOC_PREFIX + DEFAULT_PROJECT_ID, JSON.stringify(seed));
        catalog = {
          schemaVersion: 2,
          updatedAt: new Date().toISOString(),
          projects: [toLocalCatalogEntry(seed)]
        };
        localStorage.setItem(LOCAL_CATALOG_KEY, JSON.stringify(catalog));
      } else {
        catalog = { schemaVersion: 2, updatedAt: new Date().toISOString(), projects: [] };
      }
    } else {
      let dirty = false;
      catalog.projects.forEach((p) => {
        if (p.category === '临床数字化 · 灰度与试运行') {
          p.category = '系统迁移 · 灰度与试运行';
          dirty = true;
        }
        if (p.id === DEFAULT_PROJECT_ID && (p.revision || 1) === 1 && p.updatedBy === 'pharmaron') {
          p.updatedBy = 'admin';
          dirty = true;
        }
      });
      if (dirty) {
        localStorage.setItem(LOCAL_CATALOG_KEY, JSON.stringify(catalog));
      }
      // One-time migration for untouched default project doc cached before 进度% column existed
      try {
        const rawDef = localStorage.getItem(LOCAL_DOC_PREFIX + DEFAULT_PROJECT_ID);
        if (rawDef) {
          const defDoc = JSON.parse(rawDef);
          if (defDoc && (defDoc.project?.revision || 1) === 1 && defDoc.workspaces) {
            let docDirty = false;
            const wsOld = defDoc.workspaces.old;
            if (wsOld && Array.isArray(wsOld.columns) && !wsOld.columns.some((c) => String(c.name || '').includes('进度'))) {
              const c13Idx = wsOld.columns.findIndex((c) => c.id === 'c13' && String(c.name || '').trim() === '自定义列 13');
              if (c13Idx >= 0) {
                wsOld.columns.splice(c13Idx, 1);
              }
              const startIdx = wsOld.columns.findIndex((c) => c.id === 'c11');
              const progCol = { id: 'c13', name: '进度%', type: 'progress' };
              if (startIdx >= 0) wsOld.columns.splice(startIdx + 1, 0, progCol);
              else wsOld.columns.push(progCol);
              docDirty = true;
            }
            const wsNew = defDoc.workspaces.new;
            if (wsNew && Array.isArray(wsNew.columns) && !wsNew.columns.some((c) => String(c.name || '').includes('进度'))) {
              const ddlIdx = wsNew.columns.findIndex((c) => c.id === 'c6');
              const progCol = { id: 'c8', name: '进度%', type: 'progress' };
              if (ddlIdx >= 0) wsNew.columns.splice(ddlIdx + 1, 0, progCol);
              else wsNew.columns.push(progCol);
              docDirty = true;
            }
            if (docDirty) {
              localStorage.setItem(LOCAL_DOC_PREFIX + DEFAULT_PROJECT_ID, JSON.stringify(defDoc));
            }
          }
        }
      } catch {}
    }
    return catalog;
  }

  // ==================== PROJECTS API ====================
  async function listProjects() {
    try {
      const res = await apiFetch('/api/projects', { method: 'GET' });
      return { projects: res.projects || [], mode: 'cloud' };
    } catch (err) {
      if (!err.isNetworkFallback) throw err;
      detectedMode = 'local';
      const catalog = await ensureLocalSeeded();
      return { projects: catalog.projects || [], mode: 'local' };
    }
  }

  async function getProject(projectId) {
    try {
      const res = await apiFetch(`/api/projects?id=${encodeURIComponent(projectId)}`, { method: 'GET' });
      return { doc: res.doc, mode: 'cloud' };
    } catch (err) {
      if (!err.isNetworkFallback) throw err;
      detectedMode = 'local';
      await ensureLocalSeeded();
      const raw = localStorage.getItem(LOCAL_DOC_PREFIX + projectId);
      if (!raw) throw new Error(`未找到项目：${projectId}`);
      return { doc: JSON.parse(raw), mode: 'local' };
    }
  }

  async function getProjectMeta(projectId) {
    if (getMode() === 'local' || isLocalFileProtocol()) return null;
    try {
      return await apiFetch(`/api/projects?id=${encodeURIComponent(projectId)}&meta=1`, { method: 'GET' });
    } catch {
      return null;
    }
  }

  async function createProject(payload) {
    try {
      const res = await apiFetch('/api/projects', {
        method: 'POST',
        body: JSON.stringify(payload)
      });
      return { project: res.project, doc: res.doc, mode: 'cloud' };
    } catch (err) {
      if (!err.isNetworkFallback) throw err;
      detectedMode = 'local';
      const catalog = await ensureLocalSeeded();
      const sess = getSession();
      const who = sess?.user?.displayName || sess?.user?.username || 'admin';
      const nowIso = new Date().toISOString();
      const sanitize = (s) => String(s || '').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '').slice(0, 48);

      let doc;
      if (payload?.doc && payload.doc.schemaVersion === 2) {
        doc = JSON.parse(JSON.stringify(payload.doc));
        let pid = sanitize(doc.project?.id || doc.project?.name) || `proj-${Date.now().toString(36)}`;
        if (catalog.projects.some((p) => p.id === pid)) pid += `-${Date.now().toString(36).slice(-4)}`;
        doc.project.id = pid;
        doc.project.createdAt = nowIso;
        doc.project.updatedAt = nowIso;
        doc.project.updatedBy = who;
        doc.project.revision = 1;
      } else {
        let pid = sanitize(payload?.id || payload?.name) || `proj-${Date.now().toString(36)}`;
        if (catalog.projects.some((p) => p.id === pid)) pid += `-${Date.now().toString(36).slice(-4)}`;
        if (payload?.template === 'pdms-clone') {
          doc = await loadLocalSeedDoc();
          doc.project = {
            ...doc.project,
            id: pid,
            name: payload.name,
            code: payload.code || `PMP-${String(catalog.projects.length + 1).padStart(3, '0')}`,
            category: payload.category || '项目管理',
            status: payload.status || '规划中',
            owner: payload.owner || who,
            targetMilestone: payload.targetMilestone || '',
            description: payload.description || '',
            templateType: 'pdms-flow',
            createdAt: nowIso,
            updatedAt: nowIso,
            updatedBy: who,
            revision: 1
          };
        } else {
          doc = {
            schemaVersion: 2,
            project: {
              id: pid,
              name: payload.name,
              code: payload.code || `PMP-${String(catalog.projects.length + 1).padStart(3, '0')}`,
              category: payload.category || '通用项目',
              status: payload.status || '进行中',
              owner: payload.owner || who,
              targetMilestone: payload.targetMilestone || '',
              description: payload.description || '',
              templateType: 'generic',
              createdAt: nowIso,
              updatedAt: nowIso,
              updatedBy: who,
              revision: 1
            },
            workspaces: {
              main: {
                key: 'main',
                label: '主工作表',
                description: '项目任务拆解、排期甘特图与依赖追踪',
                columns: [
                  { id: 'c1', name: '优先级', type: 'priority' },
                  { id: 'c2', name: '负责人', type: 'person' },
                  { id: 'c3', name: '开始日期', type: 'date' },
                  { id: 'c4', name: 'DDL', type: 'date' },
                  { id: 'c8', name: '进度%', type: 'progress' },
                  { id: 'c5', name: '状态', type: 'stage' },
                  { id: 'c6', name: '交付物', type: 'text' },
                  { id: 'c7', name: '备注', type: 'text' }
                ],
                tasks: [
                  {
                    id: 't1',
                    parentId: null,
                    flowNodeId: null,
                    system: '阶段一',
                    module: '项目启动',
                    title: '需求确认与范围基线',
                    note: '',
                    fields: { c1: '高', c2: who, c5: '进行中' }
                  }
                ],
                relations: []
              }
            }
          };
        }
      }
      localStorage.setItem(LOCAL_DOC_PREFIX + doc.project.id, JSON.stringify(doc));
      const entry = toLocalCatalogEntry(doc);
      catalog.projects.push(entry);
      catalog.updatedAt = nowIso;
      localStorage.setItem(LOCAL_CATALOG_KEY, JSON.stringify(catalog));
      return { project: entry, doc, mode: 'local' };
    }
  }

  async function saveProject(projectId, doc, baseRevision = null, force = false, baseDoc = null) {
    try {
      const res = await apiFetch(`/api/projects?id=${encodeURIComponent(projectId)}`, {
        method: 'PUT',
        body: JSON.stringify({ doc, baseDoc, baseRevision, force })
      });
      return { ...res, mode: 'cloud' };
    } catch (err) {
      if (!err.isNetworkFallback) throw err;
      detectedMode = 'local';
      const catalog = await ensureLocalSeeded();
      const sess = getSession();
      const who = sess?.user?.displayName || sess?.user?.username || 'admin';
      const nowIso = new Date().toISOString();
      const prevRaw = localStorage.getItem(LOCAL_DOC_PREFIX + projectId);
      const prevDoc = prevRaw ? JSON.parse(prevRaw) : null;
      const prevRev = prevDoc?.project?.revision || 1;
      let payloadDoc = doc;
      let wasMerged = false;
      let mergeStats = null;
      const mergedWithBy = prevDoc?.project?.updatedBy || '';
      if (!force && prevDoc && typeof baseRevision === 'number' && baseRevision < prevRev && baseDoc && global.PMPSchema?.mergeProjectV2) {
        const mergedRes = global.PMPSchema.mergeProjectV2(baseDoc, prevDoc, doc);
        payloadDoc = mergedRes.doc;
        mergeStats = mergedRes.stats;
        wasMerged = true;
      }
      const nextDoc = {
        ...payloadDoc,
        schemaVersion: 2,
        project: {
          ...(payloadDoc.project || {}),
          id: projectId,
          updatedAt: nowIso,
          updatedBy: who,
          revision: prevRev + 1
        }
      };
      localStorage.setItem(LOCAL_DOC_PREFIX + projectId, JSON.stringify(nextDoc));
      const entry = toLocalCatalogEntry(nextDoc);
      const idx = catalog.projects.findIndex((p) => p.id === projectId);
      if (idx >= 0) catalog.projects[idx] = entry;
      else catalog.projects.push(entry);
      catalog.updatedAt = nowIso;
      localStorage.setItem(LOCAL_CATALOG_KEY, JSON.stringify(catalog));
      return {
        ok: true,
        merged: wasMerged,
        mergedFromRevision: wasMerged ? prevRev : null,
        mergedWithBy: wasMerged ? mergedWithBy : null,
        mergeStats,
        revision: nextDoc.project.revision,
        updatedAt: nowIso,
        updatedBy: who,
        project: entry,
        doc: wasMerged ? nextDoc : undefined,
        mode: 'local'
      };
    }
  }

  async function updateProjectMeta(projectId, metaPatch) {
    try {
      const res = await apiFetch(`/api/projects?id=${encodeURIComponent(projectId)}`, {
        method: 'PUT',
        body: JSON.stringify({ metaPatch, force: true })
      });
      return { ...res, mode: 'cloud' };
    } catch (err) {
      if (!err.isNetworkFallback) throw err;
      detectedMode = 'local';
      const { doc } = await getProject(projectId);
      doc.project = { ...doc.project, ...metaPatch };
      return await saveProject(projectId, doc, null, true);
    }
  }

  async function deleteProject(projectId) {
    try {
      await apiFetch(`/api/projects?id=${encodeURIComponent(projectId)}`, { method: 'DELETE' });
      return { ok: true, mode: 'cloud' };
    } catch (err) {
      if (!err.isNetworkFallback) throw err;
      detectedMode = 'local';
      const catalog = await ensureLocalSeeded();
      localStorage.removeItem(LOCAL_DOC_PREFIX + projectId);
      catalog.projects = catalog.projects.filter((p) => p.id !== projectId);
      catalog.updatedAt = new Date().toISOString();
      localStorage.setItem(LOCAL_CATALOG_KEY, JSON.stringify(catalog));
      return { ok: true, mode: 'local' };
    }
  }

  global.PMPClient = {
    DEFAULT_PROJECT_ID,
    getSession,
    clearSession,
    getMode,
    login,
    verifySession,
    verifyCurrentPassword,
    logout,
    listUsers,
    createUser,
    changePassword,
    deleteUser,
    listProjects,
    getProject,
    getProjectMeta,
    createProject,
    saveProject,
    updateProjectMeta,
    deleteProject
  };
})(window);
