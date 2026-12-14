import fs from 'node:fs';
import path from 'node:path';
import {
  CORS_HEADERS,
  jsonResponse,
  verifyTokenFromRequest
} from './_auth.mjs';
import { getWorkspaceStore } from './_users.mjs';
import { mergeProjectV2 } from './_merge.mjs';

const INDEX_KEY = 'catalog/index.json';
const DEFAULT_PROJECT_ID = 'pdms-trial-migration';

function loadDefaultSeedDoc() {
  const candidates = [
    path.resolve(process.cwd(), 'public/data/pdms-trial-migration.v2.json'),
    path.resolve(process.cwd(), 'data/pdms-trial-migration.v2.json'),
    path.resolve(path.dirname(new URL(import.meta.url).pathname), '../../public/data/pdms-trial-migration.v2.json')
  ];
  for (const p of candidates) {
    try {
      if (fs.existsSync(p)) {
        return JSON.parse(fs.readFileSync(p, 'utf8'));
      }
    } catch {
      // try next path
    }
  }
  return {
    schemaVersion: 2,
    project: {
      id: DEFAULT_PROJECT_ID,
      name: 'PDMS试运行数据迁移项目',
      code: 'PMP-PDMS-001',
      category: '系统迁移 · 灰度与试运行',
      status: '进行中',
      owner: 'PMO / 产品架构组',
      targetMilestone: '2027-01 UAT & 试运行',
      description: '报价通 → RPM → PDMS 全链路业务数据准备与老项目 1 月 UAT 迁移。',
      templateType: 'pdms-flow',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      updatedBy: 'admin',
      revision: 1
    },
    workspaces: {
      new: { key: 'new', label: '新项目创建', description: '', columns: [], tasks: [], relations: [] },
      old: { key: 'old', label: '老项目迁移 1月UAT', description: '', columns: [], tasks: [], relations: [] }
    }
  };
}

function computeDocStats(doc) {
  let taskCount = 0;
  let subtaskCount = 0;
  let ddlCount = 0;
  let doneCount = 0;
  let relationCount = 0;
  const wsKeys = Object.keys(doc.workspaces || {});
  wsKeys.forEach((k) => {
    const ws = doc.workspaces[k];
    if (!ws) return;
    const ddlColIds = new Set(
      (ws.columns || [])
        .filter((c) => {
          const n = String(c.name || '');
          return n.toUpperCase().includes('DDL') || n.includes('截止');
        })
        .map((c) => c.id)
    );
    const progColIds = new Set(
      (ws.columns || [])
        .filter((c) => {
          const n = String(c.name || '');
          return n.includes('进度') || n.toLowerCase().includes('progress');
        })
        .map((c) => c.id)
    );
    (ws.tasks || []).forEach((t) => {
      taskCount++;
      if (t.parentId) subtaskCount++;
      const fields = t.fields || {};
      let hasDdl = false;
      let isDone = false;
      for (const cid of ddlColIds) {
        const val = String(fields[cid] || '').trim();
        if (val) {
          hasDdl = true;
          if (/已完成|完成|done/i.test(val)) isDone = true;
          break;
        }
      }
      if (!isDone) {
        for (const cid of progColIds) {
          const raw = String(fields[cid] || '').trim();
          const m = raw.match(/(-?\d+(?:\.\d+)?)\s*%?/);
          if (m && Number(m[1]) >= 100) {
            isDone = true;
            break;
          }
        }
      }
      if (hasDdl) ddlCount++;
      if (isDone) doneCount++;
    });
    relationCount += (ws.relations || []).length;
  });
  return {
    workspaceCount: wsKeys.length,
    workspaceLabels: wsKeys.map((k) => doc.workspaces[k]?.label || k),
    taskCount,
    subtaskCount,
    ddlCount,
    doneCount,
    relationCount
  };
}

function toCatalogEntry(doc) {
  const p = doc.project || {};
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
    stats: computeDocStats(doc)
  };
}

async function ensureSeeded(store) {
  let catalog = await store.get(INDEX_KEY, { type: 'json' });
  if (!catalog || !Array.isArray(catalog.projects) || catalog.projects.length === 0) {
    const seedDoc = loadDefaultSeedDoc();
    await store.setJSON(`project/${DEFAULT_PROJECT_ID}.json`, seedDoc);
    catalog = {
      schemaVersion: 2,
      updatedAt: new Date().toISOString(),
      projects: [toCatalogEntry(seedDoc)]
    };
    await store.setJSON(INDEX_KEY, catalog);
  }
  return catalog;
}

function sanitizeId(raw) {
  return String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 64);
}

export default async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }

  const user = verifyTokenFromRequest(req);
  if (!user) {
    return jsonResponse({ ok: false, error: '未登录或登录已失效，请重新登录' }, 401);
  }

  let store;
  try {
    store = getWorkspaceStore(req);
  } catch (err) {
    return jsonResponse(
      { ok: false, error: 'Netlify Blobs 存储未初始化', detail: err?.message || String(err) },
      503
    );
  }

  const url = new URL(req.url);
  const projectId = url.searchParams.get('id');
  const metaOnly = url.searchParams.get('meta') === '1';

  try {
    // 1. GET: list all projects OR fetch one project (full or metadata-only)
    if (req.method === 'GET') {
      const catalog = await ensureSeeded(store);
      if (!projectId) {
        return jsonResponse({ ok: true, projects: catalog.projects, updatedAt: catalog.updatedAt });
      }
      const doc = await store.get(`project/${projectId}.json`, { type: 'json' });
      if (!doc) {
        return jsonResponse({ ok: false, error: `未找到项目：${projectId}` }, 404);
      }
      if (metaOnly) {
        return jsonResponse({
          ok: true,
          id: doc.project.id,
          revision: doc.project.revision || 1,
          updatedAt: doc.project.updatedAt,
          updatedBy: doc.project.updatedBy || 'admin'
        });
      }
      return jsonResponse({ ok: true, doc });
    }

    // 2. POST: create a new project
    if (req.method === 'POST') {
      const body = await req.json();
      const catalog = await ensureSeeded(store);
      const nowIso = new Date().toISOString();

      let doc;
      if (body && body.doc && body.doc.schemaVersion === 2 && body.doc.project) {
        doc = body.doc;
        const baseId = sanitizeId(doc.project.id || doc.project.name) || `proj-${Date.now()}`;
        let finalId = baseId;
        if (catalog.projects.some((p) => p.id === finalId)) {
          finalId = `${baseId}-${Date.now().toString(36).slice(-4)}`;
        }
        doc.project.id = finalId;
        doc.project.createdAt = nowIso;
        doc.project.updatedAt = nowIso;
        doc.project.updatedBy = user.displayName;
        doc.project.revision = 1;
      } else {
        const name = String(body?.name || '').trim();
        if (!name) return jsonResponse({ ok: false, error: '请输入项目名称' }, 400);
        const baseId = sanitizeId(body?.id || name) || `proj-${Date.now().toString(36)}`;
        let finalId = baseId;
        if (catalog.projects.some((p) => p.id === finalId)) {
          finalId = `${baseId}-${Date.now().toString(36).slice(-4)}`;
        }
        const template = body?.template || 'blank';
        if (template === 'pdms-clone') {
          doc = loadDefaultSeedDoc();
          doc.project = {
            ...doc.project,
            id: finalId,
            name,
            code: String(body?.code || `PMP-${String(catalog.projects.length + 1).padStart(3, '0')}`).trim(),
            category: String(body?.category || '项目管理').trim(),
            status: String(body?.status || '规划中').trim(),
            owner: String(body?.owner || user.displayName).trim(),
            targetMilestone: String(body?.targetMilestone || '').trim(),
            description: String(body?.description || '').trim(),
            templateType: 'pdms-flow',
            createdAt: nowIso,
            updatedAt: nowIso,
            updatedBy: user.displayName,
            revision: 1
          };
        } else {
          doc = {
            schemaVersion: 2,
            project: {
              id: finalId,
              name,
              code: String(body?.code || `PMP-${String(catalog.projects.length + 1).padStart(3, '0')}`).trim(),
              category: String(body?.category || '通用项目').trim(),
              status: String(body?.status || '进行中').trim(),
              owner: String(body?.owner || user.displayName).trim(),
              targetMilestone: String(body?.targetMilestone || '').trim(),
              description: String(body?.description || '').trim(),
              templateType: 'generic',
              createdAt: nowIso,
              updatedAt: nowIso,
              updatedBy: user.displayName,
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
                    fields: { c1: '高', c2: user.displayName, c5: '进行中' }
                  }
                ],
                relations: []
              }
            }
          };
        }
      }

      await store.setJSON(`project/${doc.project.id}.json`, doc);
      const entry = toCatalogEntry(doc);
      catalog.projects.push(entry);
      catalog.updatedAt = nowIso;
      await store.setJSON(INDEX_KEY, catalog);
      return jsonResponse({ ok: true, project: entry, doc }, 201);
    }

    // 3. PUT: update project document (with automatic 3-way field-level merge + ETag atomic retry)
    if (req.method === 'PUT') {
      if (!projectId) return jsonResponse({ ok: false, error: '缺少项目 ID' }, 400);
      const body = await req.json();
      const docKey = `project/${projectId}.json`;
      const baseRevision = body?.baseRevision;
      const baseDoc = (body?.baseDoc && body.baseDoc.schemaVersion === 2) ? body.baseDoc : null;
      const force = !!body?.force;

      const MAX_RETRIES = 4;
      for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
        const entryWithMeta = await store.getWithMetadata(docKey, { type: 'json' });
        if (!entryWithMeta || !entryWithMeta.data) {
          return jsonResponse({ ok: false, error: `项目不存在：${projectId}` }, 404);
        }
        const existing = entryWithMeta.data;
        const etag = entryWithMeta.etag;
        const currentRev = existing.project?.revision || 1;
        const nowIso = new Date().toISOString();

        let nextDoc;
        let wasMerged = false;
        let mergeStats = null;
        const mergedWithBy = existing.project?.updatedBy || '';

        if (body?.metaPatch) {
          nextDoc = {
            ...existing,
            project: {
              ...existing.project,
              ...body.metaPatch,
              id: projectId,
              updatedAt: nowIso,
              updatedBy: user.displayName,
              revision: currentRev + 1
            }
          };
        } else if (body?.doc && body.doc.schemaVersion === 2) {
          const isStale = (!force && typeof baseRevision === 'number' && baseRevision < currentRev);
          if (isStale && !baseDoc) {
            return jsonResponse({
              ok: false,
              conflict: true,
              error: `远端已有更新版本 (Rev #${currentRev})`,
              serverRevision: currentRev,
              serverUpdatedAt: existing.project?.updatedAt,
              serverUpdatedBy: existing.project?.updatedBy
            }, 409);
          }

          let payloadDoc = body.doc;
          if (isStale && baseDoc) {
            const mergedRes = mergeProjectV2(baseDoc, existing, body.doc);
            payloadDoc = mergedRes.doc;
            mergeStats = mergedRes.stats;
            wasMerged = true;
          }

          nextDoc = {
            ...payloadDoc,
            schemaVersion: 2,
            project: {
              ...existing.project,
              ...(payloadDoc.project || {}),
              id: projectId,
              updatedAt: nowIso,
              updatedBy: user.displayName,
              revision: currentRev + 1
            }
          };
        } else {
          return jsonResponse({ ok: false, error: '无效的项目数据格式（需要 Schema v2）' }, 400);
        }

        const writeOpts = etag ? { onlyIfMatch: etag } : undefined;
        const writeRes = await store.setJSON(docKey, nextDoc, writeOpts);
        if (writeOpts && writeRes && writeRes.modified === false) {
          // Another user wrote in the exact same instant; retry loop to merge cleanly against latest
          continue;
        }

        const catalog = await ensureSeeded(store);
        const entry = toCatalogEntry(nextDoc);
        const idx = catalog.projects.findIndex((p) => p.id === projectId);
        if (idx >= 0) catalog.projects[idx] = entry;
        else catalog.projects.push(entry);
        catalog.updatedAt = nowIso;
        await store.setJSON(INDEX_KEY, catalog);

        return jsonResponse({
          ok: true,
          merged: wasMerged,
          mergedFromRevision: wasMerged ? currentRev : null,
          mergedWithBy: wasMerged ? mergedWithBy : null,
          mergeStats,
          revision: nextDoc.project.revision,
          updatedAt: nowIso,
          updatedBy: user.displayName,
          project: entry,
          doc: wasMerged ? nextDoc : undefined
        });
      }

      return jsonResponse({
        ok: false,
        error: '当前多人同时保存较频繁，请稍后自动重试'
      }, 503);
    }

    // 4. DELETE: delete a project
    if (req.method === 'DELETE') {
      if (!projectId) return jsonResponse({ ok: false, error: '缺少项目 ID' }, 400);
      if (projectId === DEFAULT_PROJECT_ID) {
        return jsonResponse({ ok: false, error: '核心默认项目不可删除' }, 400);
      }
      const catalog = await ensureSeeded(store);
      await store.delete(`project/${projectId}.json`);
      catalog.projects = catalog.projects.filter((p) => p.id !== projectId);
      catalog.updatedAt = new Date().toISOString();
      await store.setJSON(INDEX_KEY, catalog);
      return jsonResponse({ ok: true });
    }

    return jsonResponse({ ok: false, error: 'Method Not Allowed' }, 405);
  } catch (err) {
    return jsonResponse(
      { ok: false, error: '云端存储读写失败', detail: err?.message || String(err) },
      500
    );
  }
};
