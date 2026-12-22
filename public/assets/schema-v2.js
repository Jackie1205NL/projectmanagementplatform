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
      flowLayout: ws?.flowLayout ? JSON.parse(JSON.stringify(ws.flowLayout)) : null,
      ganttFoldRanges: Array.isArray(ws?.ganttFoldRanges) ? JSON.parse(JSON.stringify(ws.ganttFoldRanges)) : [],
      arrowRoutes: (ws?.arrowRoutes && typeof ws.arrowRoutes === 'object') ? JSON.parse(JSON.stringify(ws.arrowRoutes)) : {},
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

    const outWs = {
      key: wsMeta?.key || 'main',
      label: wsMeta?.label || '主工作表',
      description: wsMeta?.description || '',
      columns,
      tasks,
      relations
    };
    if (wb?.flowLayout && Array.isArray(wb.flowLayout.systems)) {
      outWs.flowLayout = JSON.parse(JSON.stringify(wb.flowLayout));
    }
    if (Array.isArray(wb?.ganttFoldRanges) && wb.ganttFoldRanges.length > 0) {
      outWs.ganttFoldRanges = JSON.parse(JSON.stringify(wb.ganttFoldRanges));
    }
    if (wb?.arrowRoutes && typeof wb.arrowRoutes === 'object' && Object.keys(wb.arrowRoutes).length > 0) {
      outWs.arrowRoutes = JSON.parse(JSON.stringify(wb.arrowRoutes));
    }
    return outWs;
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

  // ==================== 3-WAY FIELD-LEVEL MERGE ====================
  function mergeScalar(b, s, l) {
    const bv = b ?? '', sv = s ?? '', lv = l ?? '';
    return lv !== bv ? lv : sv;
  }
  function isTaskModified(bt, ct) {
    if (!bt || !ct) return true;
    for (const k of ['parentId', 'flowNodeId', 'system', 'module', 'title', 'note']) {
      if (cleanCell(bt[k]) !== cleanCell(ct[k])) return true;
    }
    const keys = new Set([...Object.keys(bt.fields || {}), ...Object.keys(ct.fields || {})]);
    for (const k of keys) {
      if (cleanCell(bt.fields?.[k]) !== cleanCell(ct.fields?.[k])) return true;
    }
    return false;
  }
  function arrayOrderChanged(baseIds, curIds) {
    const cb = baseIds.filter((id) => curIds.includes(id));
    const cc = curIds.filter((id) => baseIds.includes(id));
    if (cb.length !== cc.length) return false;
    for (let i = 0; i < cb.length; i++) if (cb[i] !== cc[i]) return true;
    return false;
  }
  function mergeWorkspaceV2(baseWs, serverWs, localWs, stats) {
    const bWs = baseWs || { columns: [], tasks: [], relations: [] };
    const sWs = serverWs || { columns: [], tasks: [], relations: [] };
    const lWs = localWs || { columns: [], tasks: [], relations: [] };

    const bCols = new Map((bWs.columns || []).map((c) => [c.id, c]));
    const sCols = new Map((sWs.columns || []).map((c) => [c.id, c]));
    const lCols = new Map((lWs.columns || []).map((c) => [c.id, c]));
    const survivingColIds = new Set();
    for (const cid of new Set([...bCols.keys(), ...sCols.keys(), ...lCols.keys()])) {
      const inB = bCols.has(cid), inS = sCols.has(cid), inL = lCols.has(cid);
      if ((inS && inL) || (!inB && inL) || (!inB && inS)) survivingColIds.add(cid);
      else if (inB && inS && !inL && cleanCell(sCols.get(cid).name) !== cleanCell(bCols.get(cid).name)) survivingColIds.add(cid);
      else if (inB && inL && !inS && cleanCell(lCols.get(cid).name) !== cleanCell(bCols.get(cid).name)) survivingColIds.add(cid);
    }
    const bColOrder = (bWs.columns || []).map((c) => c.id);
    const sColOrder = (sWs.columns || []).map((c) => c.id);
    const lColOrder = (lWs.columns || []).map((c) => c.id);
    const localReordered = arrayOrderChanged(bColOrder, lColOrder);
    const orderedColIds = [];
    const seenCols = new Set();
    for (const cid of [...(localReordered ? lColOrder : sColOrder), ...(localReordered ? sColOrder : lColOrder)]) {
      if (survivingColIds.has(cid) && !seenCols.has(cid)) { seenCols.add(cid); orderedColIds.push(cid); }
    }
    const mergedColumns = orderedColIds.map((cid) => ({
      id: cid,
      name: mergeScalar(bCols.get(cid)?.name, sCols.get(cid)?.name, lCols.get(cid)?.name) || cid,
      type: mergeScalar(bCols.get(cid)?.type, sCols.get(cid)?.type, lCols.get(cid)?.type) || 'text'
    }));

    const bTasks = new Map((bWs.tasks || []).map((t) => [t.id, t]));
    const sTasks = new Map((sWs.tasks || []).map((t) => [t.id, t]));
    const lTasks = new Map((lWs.tasks || []).map((t) => [t.id, t]));
    const survivingTasks = new Map();
    for (const tid of new Set([...bTasks.keys(), ...sTasks.keys(), ...lTasks.keys()])) {
      const bt = bTasks.get(tid), st = sTasks.get(tid), lt = lTasks.get(tid);
      if (st && lt) {
        const fields = {};
        for (const cid of new Set([...Object.keys(bt?.fields || {}), ...Object.keys(st.fields || {}), ...Object.keys(lt.fields || {})])) {
          if (!survivingColIds.has(cid)) continue;
          const bv = cleanCell(bt?.fields?.[cid]), sv = cleanCell(st.fields?.[cid]), lv = cleanCell(lt.fields?.[cid]);
          let val;
          if (lv !== bv) { val = lv; if (sv !== bv && sv !== lv) stats.cellConflicts++; }
          else { val = sv; if (sv !== bv) stats.serverFieldsKept++; }
          if (val !== '') fields[cid] = val;
        }
        survivingTasks.set(tid, {
          id: tid,
          parentId: mergeScalar(bt?.parentId || null, st.parentId || null, lt.parentId || null) || null,
          flowNodeId: mergeScalar(bt?.flowNodeId || null, st.flowNodeId || null, lt.flowNodeId || null) || null,
          system: cleanCell(mergeScalar(cleanCell(bt?.system), cleanCell(st.system), cleanCell(lt.system))),
          module: cleanCell(mergeScalar(cleanCell(bt?.module), cleanCell(st.module), cleanCell(lt.module))),
          title: cleanCell(mergeScalar(cleanCell(bt?.title), cleanCell(st.title), cleanCell(lt.title))),
          note: cleanCell(mergeScalar(cleanCell(bt?.note), cleanCell(st.note), cleanCell(lt.note))),
          fields
        });
      } else if (!bt && lt) {
        const fields = {};
        for (const [cid, v] of Object.entries(lt.fields || {})) if (survivingColIds.has(cid) && cleanCell(v) !== '') fields[cid] = cleanCell(v);
        survivingTasks.set(tid, { ...lt, fields });
        stats.localTasksAdded++;
      } else if (!bt && st) {
        const fields = {};
        for (const [cid, v] of Object.entries(st.fields || {})) if (survivingColIds.has(cid) && cleanCell(v) !== '') fields[cid] = cleanCell(v);
        survivingTasks.set(tid, { ...st, fields });
        stats.serverTasksAdded++;
      } else if (bt && st && !lt && isTaskModified(bt, st)) {
        survivingTasks.set(tid, st);
        stats.serverTasksAdded++;
      } else if (bt && lt && !st && isTaskModified(bt, lt)) {
        survivingTasks.set(tid, lt);
        stats.localTasksAdded++;
      }
    }
    for (const [tid, task] of [...survivingTasks.entries()]) {
      if (task.parentId && !survivingTasks.has(task.parentId)) survivingTasks.delete(tid);
    }

    const bParentOrder = (bWs.tasks || []).filter((t) => !t.parentId).map((t) => t.id);
    const lParentOrder = (lWs.tasks || []).filter((t) => !t.parentId).map((t) => t.id);
    const localReorderedParents = arrayOrderChanged(bParentOrder, lParentOrder);

    const mergedTasks = [];
    const placed = new Set();
    if (localReorderedParents) {
      const subsByParent = new Map();
      const seenSub = new Set();
      for (const t of [...(sWs.tasks || []), ...(lWs.tasks || [])]) {
        if (!t.parentId || !survivingTasks.has(t.id) || seenSub.has(t.id)) continue;
        seenSub.add(t.id);
        if (!subsByParent.has(t.parentId)) subsByParent.set(t.parentId, []);
        subsByParent.get(t.parentId).push(survivingTasks.get(t.id));
      }
      const pushBlock = (pid) => {
        if (!survivingTasks.has(pid) || placed.has(pid)) return;
        mergedTasks.push(survivingTasks.get(pid));
        placed.add(pid);
        for (const st of (subsByParent.get(pid) || [])) {
          if (!placed.has(st.id)) { mergedTasks.push(st); placed.add(st.id); }
        }
      };
      for (const lt of (lWs.tasks || [])) if (!lt.parentId) pushBlock(lt.id);
      for (const st of (sWs.tasks || [])) if (!st.parentId) pushBlock(st.id);
    } else {
      for (const st of (sWs.tasks || [])) {
        if (survivingTasks.has(st.id) && !placed.has(st.id)) { mergedTasks.push(survivingTasks.get(st.id)); placed.add(st.id); }
      }
      const localList = lWs.tasks || [];
      for (let i = 0; i < localList.length; i++) {
        const lt = localList[i];
        if (!survivingTasks.has(lt.id) || placed.has(lt.id)) continue;
        const obj = survivingTasks.get(lt.id);
        let insertAt = mergedTasks.length;
        if (obj.parentId) {
          const pIdx = mergedTasks.findIndex((x) => x.id === obj.parentId);
          if (pIdx >= 0) {
            insertAt = pIdx + 1;
            while (insertAt < mergedTasks.length && mergedTasks[insertAt].parentId === obj.parentId) insertAt++;
          }
        } else if (i > 0) {
          const prevIdx = mergedTasks.findIndex((x) => x.id === localList[i - 1]?.id);
          if (prevIdx >= 0) insertAt = prevIdx + 1;
        }
        mergedTasks.splice(insertAt, 0, obj);
        placed.add(lt.id);
      }
    }

    const bRels = new Map((bWs.relations || []).map((r) => [r.id, r]));
    const sRels = new Map((sWs.relations || []).map((r) => [r.id, r]));
    const lRels = new Map((lWs.relations || []).map((r) => [r.id, r]));
    const mergedRelations = [];
    const seenRels = new Set();
    const considerRel = (rel) => {
      if (!rel || seenRels.has(rel.id)) return;
      if (rel.kind !== 'module') {
        const fr = rel.fromTaskId || rel.fromRowId, tr = rel.toTaskId || rel.toRowId;
        if (!fr || !tr || !survivingTasks.has(fr) || !survivingTasks.has(tr)) return;
      }
      seenRels.add(rel.id);
      mergedRelations.push(rel);
    };
    for (const sr of (sWs.relations || [])) {
      const lr = lRels.get(sr.id);
      if (bRels.has(sr.id) && !lr) continue;
      if (lr) {
        const br = bRels.get(sr.id);
        considerRel({ ...sr, type: mergeScalar(br?.type, sr.type, lr.type), pill: mergeScalar(br?.pill, sr.pill, lr.pill), desc: mergeScalar(br?.desc, sr.desc, lr.desc) });
      } else considerRel(sr);
    }
    for (const lr of (lWs.relations || [])) {
      if (seenRels.has(lr.id)) continue;
      if (bRels.has(lr.id) && !sRels.has(lr.id)) continue;
      considerRel(lr);
    }

    const bFl = bWs.flowLayout ?? null;
    const sFl = sWs.flowLayout ?? null;
    const lFl = lWs.flowLayout ?? null;
    const mergedFlowLayout = (JSON.stringify(lFl) !== JSON.stringify(bFl)) ? lFl : sFl;

    const bGfr = Array.isArray(bWs.ganttFoldRanges) ? bWs.ganttFoldRanges : [];
    const sGfr = Array.isArray(sWs.ganttFoldRanges) ? sWs.ganttFoldRanges : [];
    const lGfr = Array.isArray(lWs.ganttFoldRanges) ? lWs.ganttFoldRanges : [];
    const mergedGanttFoldRanges = (JSON.stringify(lGfr) !== JSON.stringify(bGfr)) ? lGfr : sGfr;

    const bAr = (bWs.arrowRoutes && typeof bWs.arrowRoutes === 'object') ? bWs.arrowRoutes : {};
    const sAr = (sWs.arrowRoutes && typeof sWs.arrowRoutes === 'object') ? sWs.arrowRoutes : {};
    const lAr = (lWs.arrowRoutes && typeof lWs.arrowRoutes === 'object') ? lWs.arrowRoutes : {};
    const mergedArrowRoutes = {};
    for (const ak of new Set([...Object.keys(bAr), ...Object.keys(sAr), ...Object.keys(lAr)])) {
      const bv = bAr[ak] ?? null, sv = sAr[ak] ?? null, lv = lAr[ak] ?? null;
      const chosen = (JSON.stringify(lv) !== JSON.stringify(bv)) ? lv : sv;
      if (chosen && typeof chosen === 'object') mergedArrowRoutes[ak] = JSON.parse(JSON.stringify(chosen));
    }

    const mergedWs = {
      key: mergeScalar(bWs.key, sWs.key, lWs.key) || sWs.key || lWs.key,
      label: mergeScalar(bWs.label, sWs.label, lWs.label) || sWs.label || lWs.label,
      description: mergeScalar(bWs.description, sWs.description, lWs.description) || '',
      columns: mergedColumns,
      tasks: mergedTasks,
      relations: mergedRelations
    };
    if (mergedFlowLayout && Array.isArray(mergedFlowLayout.systems)) {
      mergedWs.flowLayout = JSON.parse(JSON.stringify(mergedFlowLayout));
    }
    if (mergedGanttFoldRanges.length > 0) {
      mergedWs.ganttFoldRanges = JSON.parse(JSON.stringify(mergedGanttFoldRanges));
    }
    if (Object.keys(mergedArrowRoutes).length > 0) {
      mergedWs.arrowRoutes = mergedArrowRoutes;
    }
    return mergedWs;
  }

  function mergeProjectV2(baseDoc, serverDoc, localDoc) {
    const stats = { serverFieldsKept: 0, serverTasksAdded: 0, localTasksAdded: 0, cellConflicts: 0 };
    const bp = baseDoc?.project || {}, sp = serverDoc?.project || {}, lp = localDoc?.project || {};
    const project = {
      ...sp,
      name: mergeScalar(bp.name, sp.name, lp.name) || sp.name || lp.name,
      code: mergeScalar(bp.code, sp.code, lp.code),
      category: mergeScalar(bp.category, sp.category, lp.category),
      status: mergeScalar(bp.status, sp.status, lp.status),
      owner: mergeScalar(bp.owner, sp.owner, lp.owner),
      targetMilestone: mergeScalar(bp.targetMilestone, sp.targetMilestone, lp.targetMilestone),
      description: mergeScalar(bp.description, sp.description, lp.description),
      templateType: mergeScalar(bp.templateType, sp.templateType, lp.templateType) || sp.templateType || 'generic'
    };
    const bW = baseDoc?.workspaces || {}, sW = serverDoc?.workspaces || {}, lW = localDoc?.workspaces || {};
    const workspaces = {};
    for (const k of new Set([...Object.keys(sW), ...Object.keys(lW)])) {
      if (bW[k] && !lW[k] && sW[k]) continue;
      if (bW[k] && !sW[k] && lW[k]) continue;
      workspaces[k] = mergeWorkspaceV2(bW[k], sW[k], lW[k], stats);
    }
    return { doc: { schemaVersion: 2, project, workspaces }, stats };
  }

  global.PMPSchema = {
    SCHEMA_VERSION,
    inferColType,
    v2WorkspaceToWorkbench,
    workbenchToV2Workspace,
    upgradeLegacyV1ToV2Workspace,
    computeDocStats,
    mergeProjectV2,
    exportProjectV2JSON,
    exportWorkspaceCSV,
    formatTimeDisplay,
    downloadBlob,
    todayStr
  };
})(window);
