/* Shared Authentication & Cloud Storage Client (Netlify Functions + Local Preview Fallback) */
(function (global) {
  'use strict';

  const SESSION_KEY = 'pmp_auth_session_v2';
  const LOCAL_CATALOG_KEY = 'pmp_local_catalog_v2';
  const LOCAL_DOC_PREFIX = 'pmp_local_doc_v2:';
  const DEFAULT_PROJECT_ID = 'pdms-trial-migration';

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
    // Static servers without Netlify Functions return 404 HTML for /api/*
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

  // ==================== AUTH ====================
  async function login(username, password, displayName = '', remember = true) {
    const u = String(username || '').trim();
    const p = String(password || '');
    const dn = String(displayName || '').trim() || u;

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
      if (u === 'pharmaron' && p === '123456') {
        const sess = {
          token: 'local-preview-token',
          user: { username: u, displayName: dn },
          expiresAt: new Date(Date.now() + 7 * 86400000).toISOString(),
          mode: 'local'
        };
        detectedMode = 'local';
        saveSession(sess, remember);
        return { ok: true, session: sess, mode: 'local' };
      }
      return { ok: false, error: '账号或密码不正确（默认账号：pharmaron）' };
    }
  }

  async function verifySession() {
    const sess = getSession();
    if (!sess) return null;
    if (sess.mode === 'local' || isLocalFileProtocol()) {
      detectedMode = 'local';
      return sess;
    }
    try {
      const res = await apiFetch('/api/auth', { method: 'GET' });
      detectedMode = 'cloud';
      return { ...sess, user: res.user, mode: 'cloud' };
    } catch (err) {
      if (err.isNetworkFallback) {
        detectedMode = 'local';
        return { ...sess, mode: 'local' };
      }
      if (err.status === 401) {
        clearSession();
        return null;
      }
      return sess;
    }
  }

  function logout() {
    clearSession();
    window.location.href = 'index.html';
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
      updatedBy: p.updatedBy || 'pharmaron',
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
      const who = sess?.user?.displayName || 'pharmaron';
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

  async function saveProject(projectId, doc, baseRevision = null, force = false) {
    try {
      const res = await apiFetch(`/api/projects?id=${encodeURIComponent(projectId)}`, {
        method: 'PUT',
        body: JSON.stringify({ doc, baseRevision, force })
      });
      return { ...res, mode: 'cloud' };
    } catch (err) {
      if (!err.isNetworkFallback) throw err;
      detectedMode = 'local';
      const catalog = await ensureLocalSeeded();
      const sess = getSession();
      const who = sess?.user?.displayName || 'pharmaron';
      const nowIso = new Date().toISOString();
      const prevRaw = localStorage.getItem(LOCAL_DOC_PREFIX + projectId);
      const prevRev = prevRaw ? (JSON.parse(prevRaw)?.project?.revision || 1) : 1;
      const nextDoc = {
        ...doc,
        schemaVersion: 2,
        project: {
          ...(doc.project || {}),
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
      return { ok: true, revision: nextDoc.project.revision, updatedAt: nowIso, updatedBy: who, project: entry, mode: 'local' };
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
    logout,
    listProjects,
    getProject,
    getProjectMeta,
    createProject,
    saveProject,
    updateProjectMeta,
    deleteProject
  };
})(window);
