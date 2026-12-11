/* Schema v2 Data Model Codec & Export Utilities for Project Management Platform */
(function (global) {
  'use strict';

  const SCHEMA_VERSION = 2;

  function inferColType(name) {
    const n = String(name || '').trim();
    if (n.includes('优先级')) return 'priority';
    if (n.includes('进度') || n.toLowerCase().includes('progress')) return 'progress';
    if (n.includes('是否') || n.includes('脚本') || n.includes('样例') || n.includes('线下')) return 'boolean_cn';
    if (n.toUpperCase().includes('DDL') || n.includes('日期') || n.includes('开始') || n.includes('时间')) return 'date';
    if (n.includes('负责人') || n.includes('用户')) return 'person';
    if (n.includes('Ready') || n.includes('状态') || n.includes('阶段')) return 'stage';
    return 'text';
  }

  function cleanCell(v) {
    return String(v ?? '').replace(/\r/g, '').trim();
  }

  // Convert clean Schema v2 workspace -> runtime workbench state
  function v2WorkspaceToWorkbench(ws) {
    const columns = Array.isArray(ws?.columns) ? ws.columns : [];
    const colIds = columns.map((c, i) => c.id || `c${i + 1}`);
    const customHeaders = columns.map((c, i) => (c.name && String(c.name).trim()) ? String(c.name) : `自定义列 ${i + 1}`);

    const rows = (ws?.tasks || []).map((t) => {
      const fields = t.fields || {};
      const custom = colIds.map((cid) => (fields[cid] !== undefined && fields[cid] !== null) ? String(fields[cid]) : '');
      return {
        id: t.id,
        parentId: t.parentId || null,
        nodeId: t.flowNodeId || null,
        l1: t.system || '',
        l2: t.module || '',
        l3: t.title || '',
        note: t.note || '',
        custom
      };
    });

    const relations = (ws?.relations || []).map((rel) => {
      if (rel.kind === 'module') {
        return {
          id: rel.id,
          type: rel.type || 'sync',
          kind: 'module',
          group: rel.group || 'custom',
          fromNodeId: rel.fromNodeId,
          toNodeId: rel.toNodeId,
          fromLabel: rel.fromLabel || '',
          toLabel: rel.toLabel || '',
          pill: rel.pill || '',
          gutterOffset: rel.gutterOffset || 0,
          desc: rel.desc || ''
        };
      }
      return {
        id: rel.id,
        type: rel.type === 'prereq' ? 'prereq' : 'sync',
        kind: 'item',
        group: rel.group || (rel.type === 'prereq' ? 'dev-dep' : 'custom'),
        route: rel.route || null,
        fromRowId: rel.fromTaskId || rel.fromRowId || null,
        toRowId: rel.toTaskId || rel.toRowId || null,
        fromNodeId: rel.fromNodeId || null,
        toNodeId: rel.toNodeId || null,
        pill: rel.pill || '',
        gutterOffset: rel.gutterOffset || 0,
        desc: rel.desc || ''
      };
    });

    return {
      colIds,
      customHeaders,
      rows,
      relations,
      updatedAt: ws?.updatedAt || null
    };
  }

  // Convert runtime workbench state -> clean Schema v2 workspace (keyed by stable column IDs)
  function workbenchToV2Workspace(wsMeta, wb) {
    const headers = wb?.customHeaders || [];
    const colIds = (wb?.colIds && wb.colIds.length === headers.length)
      ? wb.colIds
      : headers.map((_, i) => `c${i + 1}`);

    const columns = headers.map((name, i) => ({
      id: colIds[i],
      name: String(name || `自定义列 ${i + 1}`).trim() || `自定义列 ${i + 1}`,
      type: inferColType(name)
    }));

    const tasks = (wb?.rows || []).map((r) => {
      const fields = {};
      const custom = r.custom || [];
      colIds.forEach((cid, i) => {
        const val = cleanCell(custom[i]);
        if (val !== '') fields[cid] = val;
      });
      return {
        id: r.id,
        parentId: r.parentId || null,
        flowNodeId: r.nodeId || null,
        system: cleanCell(r.l1),
        module: cleanCell(r.l2),
        title: cleanCell(r.l3),
        note: cleanCell(r.note),
        fields
      };
    });

    const validTaskIds = new Set(tasks.map((t) => t.id));
    const relations = (wb?.relations || []).filter((rel) => {
      if (!rel) return false;
      if (rel.kind === 'module') return !!(rel.fromNodeId && rel.toNodeId);
      const fr = rel.fromRowId || rel.fromTaskId;
      const tr = rel.toRowId || rel.toTaskId;
      if (fr && !validTaskIds.has(fr)) return false;
      if (tr && !validTaskIds.has(tr)) return false;
      return !!(fr && tr);
    }).map((rel) => {
      if (rel.kind === 'module') {
        return {
          id: rel.id,
          type: rel.type || 'sync',
          kind: 'module',
          group: rel.group || 'custom',
          fromNodeId: rel.fromNodeId,
          toNodeId: rel.toNodeId,
          fromLabel: rel.fromLabel || '',
          toLabel: rel.toLabel || '',
          pill: rel.pill || '',
          gutterOffset: rel.gutterOffset || 0,
          desc: rel.desc || ''
        };
      }
      const out = {
        id: rel.id,
        type: rel.type === 'prereq' ? 'prereq' : 'sync',
        kind: 'item',
        group: rel.group || (rel.type === 'prereq' ? 'dev-dep' : 'custom'),
        fromTaskId: rel.fromRowId || rel.fromTaskId,
        toTaskId: rel.toRowId || rel.toTaskId,
        desc: rel.desc || ''
      };
      if (rel.route) out.route = rel.route;
      if (rel.pill) out.pill = rel.pill;
      if (rel.gutterOffset) out.gutterOffset = rel.gutterOffset;
      return out;
    });

    return {
      key: wsMeta?.key || 'main',
      label: wsMeta?.label || '主工作表',
      description: wsMeta?.description || '',
      columns,
      tasks,
      relations
    };
  }

  // Upgrade legacy v1 JSON ({ customHeaders, rows }) to Schema v2 workspace
  function upgradeLegacyV1ToV2Workspace(v1, key = 'main', label = '导入工作表') {
    if (!v1 || !Array.isArray(v1.customHeaders) || !Array.isArray(v1.rows)) return null;
    const wb = {
      colIds: v1.customHeaders.map((_, i) => `c${i + 1}`),
      customHeaders: v1.customHeaders,
      rows: v1.rows,
      relations: Array.isArray(v1.relations) ? v1.relations : []
    };
    return workbenchToV2Workspace({ key, label, description: '' }, wb);
  }

  function computeDocStats(doc) {
    let taskCount = 0;
    let subtaskCount = 0;
    let ddlCount = 0;
    let doneCount = 0;
    let relationCount = 0;
    const wsKeys = Object.keys(doc?.workspaces || {});
    wsKeys.forEach((k) => {
      const ws = doc.workspaces[k];
      if (!ws) return;
      const ddlColIds = new Set(
        (ws.columns || [])
          .filter((c) => String(c.name || '').toUpperCase().includes('DDL'))
          .map((c) => c.id)
      );
      (ws.tasks || []).forEach((t) => {
        taskCount++;
        if (t.parentId) subtaskCount++;
        const fields = t.fields || {};
        for (const cid of ddlColIds) {
          const val = String(fields[cid] || '').trim();
          if (val) {
            ddlCount++;
            if (/已完成|完成|done/i.test(val)) doneCount++;
            break;
          }
        }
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

  function downloadBlob(content, filename, mime) {
    const blob = new Blob([content], { type: mime });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  function todayStr() {
    return new Date().toISOString().slice(0, 10);
  }

  function exportProjectV2JSON(doc) {
    const name = (doc?.project?.name || '项目数据').replace(/[\\/:*?"<>|]/g, '_');
    const json = JSON.stringify(doc, null, 2);
    downloadBlob(json, `${name}_v2_${todayStr()}.json`, 'application/json;charset=utf-8;');
  }

  function exportWorkspaceCSV(projectName, ws) {
    const cols = ws?.columns || [];
    const tasks = ws?.tasks || [];
    const rels = ws?.relations || [];
    const taskMap = new Map(tasks.map((t) => [t.id, t]));

    const relSummaryFor = (tid) => {
      return rels
        .filter((r) => r.kind !== 'module' && (r.fromTaskId === tid || r.toTaskId === tid))
        .map((r) => {
          const isOut = r.fromTaskId === tid;
          const other = taskMap.get(isOut ? r.toTaskId : r.fromTaskId);
          const oName = other ? `${other.system}·${other.title || other.module}` : '';
          if (r.type === 'prereq') return isOut ? `→前置供给:${oName}` : `←前置依赖:${oName}`;
          return isOut ? `→同步至:${oName}` : `←同步自:${oName}`;
        })
        .join('；');
    };

    const headers = ['层级', '第一层（系统）', '第二层（模块/阶段）', '第三层（具体内容）', '关联流向', '说明备注', ...cols.map((c) => c.name)];
    const rows = tasks.map((t) => {
      const fields = t.fields || {};
      return [
        t.parentId ? '子任务' : '主任务',
        t.system || '',
        t.module || '',
        (t.parentId ? '↳ ' : '') + (t.title || ''),
        relSummaryFor(t.id),
        t.note || '',
        ...cols.map((c) => fields[c.id] || '')
      ];
    });
    const csv = '\uFEFF' + [headers, ...rows]
      .map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(','))
      .join('\n');
    const safeName = `${projectName || '项目'}_${ws?.label || '工作表'}`.replace(/[\\/:*?"<>|]/g, '_');
    downloadBlob(csv, `${safeName}_${todayStr()}.csv`, 'text/csv;charset=utf-8;');
  }

  function formatTimeDisplay(iso) {
    if (!iso) return '—';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return String(iso);
    const pad = (n) => String(n).padStart(2, '0');
    return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  global.PMPSchema = {
    SCHEMA_VERSION,
    inferColType,
    v2WorkspaceToWorkbench,
    workbenchToV2Workspace,
    upgradeLegacyV1ToV2Workspace,
    computeDocStats,
    exportProjectV2JSON,
    exportWorkspaceCSV,
    formatTimeDisplay,
    downloadBlob,
    todayStr
  };
})(window);
