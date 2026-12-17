/* Field-Level 3-Way Merge Engine for Schema v2 Project Documents */

function cleanStr(v) {
  return String(v ?? '').replace(/\r/g, '').trim();
}

function mergeScalar(baseVal, serverVal, localVal) {
  const b = baseVal ?? '';
  const s = serverVal ?? '';
  const l = localVal ?? '';
  if (l !== b) return l;
  return s;
}

function taskFieldsEqual(f1 = {}, f2 = {}) {
  const keys = new Set([...Object.keys(f1 || {}), ...Object.keys(f2 || {})]);
  for (const k of keys) {
    if (cleanStr(f1?.[k]) !== cleanStr(f2?.[k])) return false;
  }
  return true;
}

function isTaskModified(baseTask, curTask) {
  if (!baseTask || !curTask) return true;
  const scalars = ['parentId', 'flowNodeId', 'system', 'module', 'title', 'note'];
  for (const k of scalars) {
    if (cleanStr(baseTask[k]) !== cleanStr(curTask[k])) return true;
  }
  return !taskFieldsEqual(baseTask.fields, curTask.fields);
}

function arrayOrderChanged(baseIds, curIds) {
  const commonBase = baseIds.filter((id) => curIds.includes(id));
  const commonCur = curIds.filter((id) => baseIds.includes(id));
  if (commonBase.length !== commonCur.length) return false;
  for (let i = 0; i < commonBase.length; i++) {
    if (commonBase[i] !== commonCur[i]) return true;
  }
  return false;
}

function mergeWorkspaceV2(baseWs, serverWs, localWs, stats) {
  const bWs = baseWs || { columns: [], tasks: [], relations: [] };
  const sWs = serverWs || { columns: [], tasks: [], relations: [] };
  const lWs = localWs || { columns: [], tasks: [], relations: [] };

  // 1. Merge Columns by stable col.id
  const bCols = new Map((bWs.columns || []).map((c) => [c.id, c]));
  const sCols = new Map((sWs.columns || []).map((c) => [c.id, c]));
  const lCols = new Map((lWs.columns || []).map((c) => [c.id, c]));

  const survivingColIds = new Set();
  const allColIds = new Set([...bCols.keys(), ...sCols.keys(), ...lCols.keys()]);
  for (const cid of allColIds) {
    const inB = bCols.has(cid);
    const inS = sCols.has(cid);
    const inL = lCols.has(cid);
    if (inS && inL) {
      survivingColIds.add(cid);
    } else if (!inB && inL) {
      survivingColIds.add(cid); // Added locally
    } else if (!inB && inS) {
      survivingColIds.add(cid); // Added on server
    } else if (inB && inS && !inL) {
      // Deleted locally: keep only if server renamed it
      if (cleanStr(sCols.get(cid).name) !== cleanStr(bCols.get(cid).name)) {
        survivingColIds.add(cid);
      }
    } else if (inB && inL && !inS) {
      // Deleted on server: keep only if local renamed it
      if (cleanStr(lCols.get(cid).name) !== cleanStr(bCols.get(cid).name)) {
        survivingColIds.add(cid);
      }
    }
  }

  const bColOrder = (bWs.columns || []).map((c) => c.id);
  const sColOrder = (sWs.columns || []).map((c) => c.id);
  const lColOrder = (lWs.columns || []).map((c) => c.id);
  const localReorderedCols = arrayOrderChanged(bColOrder, lColOrder);

  const primaryOrder = localReorderedCols ? lColOrder : sColOrder;
  const secondaryOrder = localReorderedCols ? sColOrder : lColOrder;
  const finalColOrder = [];
  const seenCols = new Set();
  for (const cid of [...primaryOrder, ...secondaryOrder]) {
    if (survivingColIds.has(cid) && !seenCols.has(cid)) {
      seenCols.add(cid);
      finalColOrder.push(cid);
    }
  }

  const mergedColumns = finalColOrder.map((cid) => {
    const bc = bCols.get(cid);
    const sc = sCols.get(cid);
    const lc = lCols.get(cid);
    const name = mergeScalar(bc?.name, sc?.name, lc?.name) || cid;
    const type = mergeScalar(bc?.type, sc?.type, lc?.type) || 'text';
    return { id: cid, name, type };
  });

  // 2. Merge Tasks by stable task.id
  const bTasks = new Map((bWs.tasks || []).map((t) => [t.id, t]));
  const sTasks = new Map((sWs.tasks || []).map((t) => [t.id, t]));
  const lTasks = new Map((lWs.tasks || []).map((t) => [t.id, t]));

  const survivingTasks = new Map();
  const allTaskIds = new Set([...bTasks.keys(), ...sTasks.keys(), ...lTasks.keys()]);

  for (const tid of allTaskIds) {
    const bt = bTasks.get(tid);
    const st = sTasks.get(tid);
    const lt = lTasks.get(tid);

    if (st && lt) {
      const mergedFields = {};
      const fieldKeys = new Set([
        ...Object.keys(bt?.fields || {}),
        ...Object.keys(st.fields || {}),
        ...Object.keys(lt.fields || {})
      ]);
      for (const cid of fieldKeys) {
        if (!survivingColIds.has(cid)) continue;
        const bv = cleanStr(bt?.fields?.[cid]);
        const sv = cleanStr(st.fields?.[cid]);
        const lv = cleanStr(lt.fields?.[cid]);
        let val;
        if (lv !== bv) {
          val = lv;
          if (sv !== bv && sv !== lv) stats.cellConflicts++;
        } else {
          val = sv;
          if (sv !== bv) stats.serverFieldsKept++;
        }
        if (val !== '') mergedFields[cid] = val;
      }

      const mergedTask = {
        id: tid,
        parentId: (mergeScalar(bt?.parentId || null, st.parentId || null, lt.parentId || null)) || null,
        flowNodeId: (mergeScalar(bt?.flowNodeId || null, st.flowNodeId || null, lt.flowNodeId || null)) || null,
        system: cleanStr(mergeScalar(cleanStr(bt?.system), cleanStr(st.system), cleanStr(lt.system))),
        module: cleanStr(mergeScalar(cleanStr(bt?.module), cleanStr(st.module), cleanStr(lt.module))),
        title: cleanStr(mergeScalar(cleanStr(bt?.title), cleanStr(st.title), cleanStr(lt.title))),
        note: cleanStr(mergeScalar(cleanStr(bt?.note), cleanStr(st.note), cleanStr(lt.note))),
        fields: mergedFields
      };
      survivingTasks.set(tid, mergedTask);
    } else if (!bt && lt) {
      // Added locally
      const cleanFields = {};
      for (const [cid, v] of Object.entries(lt.fields || {})) {
        if (survivingColIds.has(cid) && cleanStr(v) !== '') cleanFields[cid] = cleanStr(v);
      }
      survivingTasks.set(tid, { ...lt, fields: cleanFields });
      stats.localTasksAdded++;
    } else if (!bt && st) {
      // Added on server
      const cleanFields = {};
      for (const [cid, v] of Object.entries(st.fields || {})) {
        if (survivingColIds.has(cid) && cleanStr(v) !== '') cleanFields[cid] = cleanStr(v);
      }
      survivingTasks.set(tid, { ...st, fields: cleanFields });
      stats.serverTasksAdded++;
    } else if (bt && st && !lt) {
      // Deleted locally: keep if server actively edited it
      if (isTaskModified(bt, st)) {
        survivingTasks.set(tid, st);
        stats.serverTasksAdded++;
      }
    } else if (bt && lt && !st) {
      // Deleted on server: keep if local actively edited it
      if (isTaskModified(bt, lt)) {
        survivingTasks.set(tid, lt);
        stats.localTasksAdded++;
      }
    }
  }

  // Drop orphaned subtasks whose parent was deleted
  for (const [tid, task] of [...survivingTasks.entries()]) {
    if (task.parentId && !survivingTasks.has(task.parentId)) {
      survivingTasks.delete(tid);
    }
  }

  // Build ordered task array: honor local parent reordering if user explicitly reordered parents,
  // otherwise keep server order and insert local additions near parent/predecessor
  const bParentOrder = (bWs.tasks || []).filter((t) => !t.parentId).map((t) => t.id);
  const lParentOrder = (lWs.tasks || []).filter((t) => !t.parentId).map((t) => t.id);
  const localReorderedParents = arrayOrderChanged(bParentOrder, lParentOrder);

  const mergedTasks = [];
  const placed = new Set();

  if (localReorderedParents) {
    const subsByParent = new Map();
    const allOrderedForSubs = [...(sWs.tasks || []), ...(lWs.tasks || [])];
    const seenSub = new Set();
    for (const t of allOrderedForSubs) {
      if (!t.parentId || !survivingTasks.has(t.id) || seenSub.has(t.id)) continue;
      seenSub.add(t.id);
      if (!subsByParent.has(t.parentId)) subsByParent.set(t.parentId, []);
      subsByParent.get(t.parentId).push(survivingTasks.get(t.id));
    }
    const pushParentBlock = (pid) => {
      if (!survivingTasks.has(pid) || placed.has(pid)) return;
      mergedTasks.push(survivingTasks.get(pid));
      placed.add(pid);
      for (const st of (subsByParent.get(pid) || [])) {
        if (!placed.has(st.id)) {
          mergedTasks.push(st);
          placed.add(st.id);
        }
      }
    };
    for (const lt of (lWs.tasks || [])) {
      if (!lt.parentId) pushParentBlock(lt.id);
    }
    for (const st of (sWs.tasks || [])) {
      if (!st.parentId) pushParentBlock(st.id);
    }
  } else {
    for (const st of (sWs.tasks || [])) {
      if (survivingTasks.has(st.id) && !placed.has(st.id)) {
        mergedTasks.push(survivingTasks.get(st.id));
        placed.add(st.id);
      }
    }
    const localTaskList = lWs.tasks || [];
    for (let i = 0; i < localTaskList.length; i++) {
      const lt = localTaskList[i];
      if (!survivingTasks.has(lt.id) || placed.has(lt.id)) continue;
      const taskObj = survivingTasks.get(lt.id);
      let insertAt = mergedTasks.length;
      if (taskObj.parentId) {
        const pIdx = mergedTasks.findIndex((x) => x.id === taskObj.parentId);
        if (pIdx >= 0) {
          insertAt = pIdx + 1;
          while (insertAt < mergedTasks.length && mergedTasks[insertAt].parentId === taskObj.parentId) {
            insertAt++;
          }
        }
      } else if (i > 0) {
        const prevId = localTaskList[i - 1]?.id;
        const prevIdx = mergedTasks.findIndex((x) => x.id === prevId);
        if (prevIdx >= 0) insertAt = prevIdx + 1;
      }
      mergedTasks.splice(insertAt, 0, taskObj);
      placed.add(lt.id);
    }
  }

  // 3. Merge Relations by stable rel.id
  const bRels = new Map((bWs.relations || []).map((r) => [r.id, r]));
  const sRels = new Map((sWs.relations || []).map((r) => [r.id, r]));
  const lRels = new Map((lWs.relations || []).map((r) => [r.id, r]));

  const mergedRelations = [];
  const seenRels = new Set();
  const considerRel = (rel) => {
    if (!rel || seenRels.has(rel.id)) return;
    if (rel.kind !== 'module') {
      const fr = rel.fromTaskId || rel.fromRowId;
      const tr = rel.toTaskId || rel.toRowId;
      if (!fr || !tr || !survivingTasks.has(fr) || !survivingTasks.has(tr)) return;
    }
    seenRels.add(rel.id);
    mergedRelations.push(rel);
  };

  for (const sr of (sWs.relations || [])) {
    const inB = bRels.has(sr.id);
    const lr = lRels.get(sr.id);
    if (inB && !lr) continue; // deleted locally
    if (lr) {
      const br = bRels.get(sr.id);
      considerRel({
        ...sr,
        type: mergeScalar(br?.type, sr.type, lr.type),
        pill: mergeScalar(br?.pill, sr.pill, lr.pill),
        desc: mergeScalar(br?.desc, sr.desc, lr.desc)
      });
    } else {
      considerRel(sr);
    }
  }
  for (const lr of (lWs.relations || [])) {
    if (seenRels.has(lr.id)) continue;
    const inB = bRels.has(lr.id);
    if (inB && !sRels.has(lr.id)) continue; // deleted on server
    considerRel(lr);
  }

  const bFl = bWs.flowLayout ?? null;
  const sFl = sWs.flowLayout ?? null;
  const lFl = lWs.flowLayout ?? null;
  const mergedFlowLayout = (JSON.stringify(lFl) !== JSON.stringify(bFl)) ? lFl : sFl;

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
  return mergedWs;
}

export function mergeProjectV2(baseDoc, serverDoc, localDoc) {
  const stats = {
    serverFieldsKept: 0,
    serverTasksAdded: 0,
    localTasksAdded: 0,
    cellConflicts: 0
  };

  const bProj = baseDoc?.project || {};
  const sProj = serverDoc?.project || {};
  const lProj = localDoc?.project || {};

  const mergedProject = {
    ...sProj,
    name: mergeScalar(bProj.name, sProj.name, lProj.name) || sProj.name || lProj.name,
    code: mergeScalar(bProj.code, sProj.code, lProj.code),
    category: mergeScalar(bProj.category, sProj.category, lProj.category),
    status: mergeScalar(bProj.status, sProj.status, lProj.status),
    owner: mergeScalar(bProj.owner, sProj.owner, lProj.owner),
    targetMilestone: mergeScalar(bProj.targetMilestone, sProj.targetMilestone, lProj.targetMilestone),
    description: mergeScalar(bProj.description, sProj.description, lProj.description),
    templateType: mergeScalar(bProj.templateType, sProj.templateType, lProj.templateType) || sProj.templateType || 'generic'
  };

  const bWsMap = baseDoc?.workspaces || {};
  const sWsMap = serverDoc?.workspaces || {};
  const lWsMap = localDoc?.workspaces || {};
  const wsKeys = new Set([...Object.keys(sWsMap), ...Object.keys(lWsMap)]);
  const mergedWorkspaces = {};

  for (const k of wsKeys) {
    const inB = !!bWsMap[k];
    const inS = !!sWsMap[k];
    const inL = !!lWsMap[k];
    if (inB && !inL && inS) continue;
    if (inB && !inS && inL) continue;
    mergedWorkspaces[k] = mergeWorkspaceV2(bWsMap[k], sWsMap[k], lWsMap[k], stats);
  }

  return {
    doc: {
      schemaVersion: 2,
      project: mergedProject,
      workspaces: mergedWorkspaces
    },
    stats
  };
}
