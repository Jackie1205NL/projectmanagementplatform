import crypto from 'node:crypto';
import { getStore } from '@netlify/blobs';

const BASE_STORE_NAME = 'pmp-workspace';
const USERS_KEY = 'users/catalog.json';

export function getWorkspaceStoreName(req = null) {
  let host = '';
  try {
    if (req) {
      host = (req.headers?.get?.('x-forwarded-host') || req.headers?.get?.('host') || new URL(req.url).hostname || '').toLowerCase();
    }
  } catch {}
  // Branch deploys & deploy previews on Netlify use "<branch>--<site>.netlify.app"
  const m = host.match(/^([a-z0-9-]+)--/i);
  if (m && m[1]) {
    const prefix = m[1].toLowerCase();
    if (prefix.startsWith('deploy-preview-')) return `${BASE_STORE_NAME}-preview`;
    // Ignore 24-char hex deploy permalink prefixes on production deploys; isolate named branches like "uat"
    if (!/^[0-9a-f]{24}$/.test(prefix)) {
      const safe = prefix.replace(/[^a-z0-9_-]/g, '-').slice(0, 24) || 'preview';
      return `${BASE_STORE_NAME}-${safe}`;
    }
  }
  const ctx = String(process.env.CONTEXT || '').trim().toLowerCase();
  const branch = String(process.env.BRANCH || '').trim().toLowerCase();
  if (!ctx || ctx === 'production') return BASE_STORE_NAME;
  const suffix = (branch || ctx).replace(/[^a-z0-9_-]/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '').slice(0, 24) || 'preview';
  return `${BASE_STORE_NAME}-${suffix}`;
}

export function getWorkspaceStore(req = null) {
  return getStore({ name: getWorkspaceStoreName(req), consistency: 'strong' });
}

const USERNAME_RE = /^[a-zA-Z0-9._-]{2,32}$/;

function getDefaultPassword() {
  return process.env.PMP_PASSWORD || '123456';
}

export function normalizeUsername(username) {
  return String(username || '').trim();
}

export function validateUsername(username) {
  const u = normalizeUsername(username);
  if (!USERNAME_RE.test(u)) {
    return '账号仅支持 2-32 位字母、数字、点、下划线或连字符';
  }
  return null;
}

export function validatePassword(password) {
  const p = String(password || '');
  if (p.length < 4 || p.length > 64) {
    return '密码长度需在 4-64 位之间';
  }
  return null;
}

export function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

export function verifyPassword(password, storedHash) {
  if (!storedHash || typeof storedHash !== 'string') return false;
  const parts = storedHash.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, hexHash] = parts;
  try {
    const derived = crypto.scryptSync(String(password || ''), salt, 64);
    const expected = Buffer.from(hexHash, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

export function sanitizeUser(u) {
  if (!u) return null;
  return {
    username: u.username,
    displayName: u.displayName || u.username,
    role: u.role === 'admin' ? 'admin' : 'member',
    createdAt: u.createdAt || null,
    updatedAt: u.updatedAt || null
  };
}

function buildDefaultUsers() {
  const now = new Date().toISOString();
  const defPass = getDefaultPassword();
  const list = [
    {
      username: 'admin',
      displayName: '管理员',
      role: 'admin',
      passwordHash: hashPassword(defPass),
      createdAt: now,
      updatedAt: now
    },
    {
      username: 'pharmaron',
      displayName: 'pharmaron',
      role: 'member',
      passwordHash: hashPassword(defPass),
      createdAt: now,
      updatedAt: now
    },
    {
      username: 'pharmaronrpm',
      displayName: 'pharmaronrpm',
      role: 'member',
      passwordHash: hashPassword(defPass),
      createdAt: now,
      updatedAt: now
    }
  ];

  const envUser = normalizeUsername(process.env.PMP_USERNAME);
  if (envUser && USERNAME_RE.test(envUser) && !list.some((x) => x.username.toLowerCase() === envUser.toLowerCase())) {
    list.push({
      username: envUser,
      displayName: envUser,
      role: 'admin',
      passwordHash: hashPassword(defPass),
      createdAt: now,
      updatedAt: now
    });
  }
  return list;
}

async function getUserCatalog(store) {
  let catalog = await store.get(USERS_KEY, { type: 'json' });
  if (!catalog || !Array.isArray(catalog.users) || catalog.users.length === 0) {
    catalog = {
      schemaVersion: 1,
      updatedAt: new Date().toISOString(),
      users: buildDefaultUsers()
    };
    await store.setJSON(USERS_KEY, catalog);
  }
  return catalog;
}

async function saveUserCatalog(store, catalog) {
  catalog.updatedAt = new Date().toISOString();
  await store.setJSON(USERS_KEY, catalog);
  return catalog;
}

export async function listUsers(req = null) {
  const store = getWorkspaceStore(req);
  const catalog = await getUserCatalog(store);
  return catalog.users.map(sanitizeUser);
}

export async function getUserByUsername(username, req = null) {
  const u = normalizeUsername(username).toLowerCase();
  if (!u) return null;
  const store = getWorkspaceStore(req);
  const catalog = await getUserCatalog(store);
  const found = catalog.users.find((x) => String(x.username || '').toLowerCase() === u);
  return sanitizeUser(found);
}

export async function authenticateUser(username, password, req = null) {
  const u = normalizeUsername(username).toLowerCase();
  if (!u || !password) return null;
  const store = getWorkspaceStore(req);
  const catalog = await getUserCatalog(store);
  const found = catalog.users.find((x) => String(x.username || '').toLowerCase() === u);
  if (!found) return null;
  if (!verifyPassword(password, found.passwordHash)) return null;
  return sanitizeUser(found);
}

export async function createUser({ username, password, displayName = '', role = 'member' }, req = null) {
  const cleanUser = normalizeUsername(username);
  const uErr = validateUsername(cleanUser);
  if (uErr) return { ok: false, status: 400, error: uErr };
  const pErr = validatePassword(password);
  if (pErr) return { ok: false, status: 400, error: pErr };

  const store = getWorkspaceStore(req);
  const catalog = await getUserCatalog(store);
  if (catalog.users.some((x) => String(x.username || '').toLowerCase() === cleanUser.toLowerCase())) {
    return { ok: false, status: 409, error: `账号「${cleanUser}」已存在` };
  }

  const now = new Date().toISOString();
  const record = {
    username: cleanUser,
    displayName: String(displayName || '').trim().slice(0, 32) || cleanUser,
    role: role === 'admin' ? 'admin' : 'member',
    passwordHash: hashPassword(password),
    createdAt: now,
    updatedAt: now
  };
  catalog.users.push(record);
  await saveUserCatalog(store, catalog);
  return { ok: true, user: sanitizeUser(record) };
}

export async function updateUserPassword(username, newPassword, { displayName, role } = {}, req = null) {
  const target = normalizeUsername(username).toLowerCase();
  if (!target) return { ok: false, status: 400, error: '缺少账号参数' };

  const store = getWorkspaceStore(req);
  const catalog = await getUserCatalog(store);
  const record = catalog.users.find((x) => String(x.username || '').toLowerCase() === target);
  if (!record) return { ok: false, status: 404, error: `账号「${username}」不存在` };

  if (newPassword !== undefined && newPassword !== null && String(newPassword) !== '') {
    const pErr = validatePassword(newPassword);
    if (pErr) return { ok: false, status: 400, error: pErr };
    record.passwordHash = hashPassword(newPassword);
  }

  if (displayName !== undefined) {
    record.displayName = String(displayName || '').trim().slice(0, 32) || record.username;
  }

  if (role !== undefined) {
    const nextRole = role === 'admin' ? 'admin' : 'member';
    if (record.role === 'admin' && nextRole !== 'admin') {
      const adminCount = catalog.users.filter((x) => x.role === 'admin').length;
      if (adminCount <= 1) {
        return { ok: false, status: 400, error: '系统至少需要保留一名管理员账号' };
      }
    }
    record.role = nextRole;
  }

  record.updatedAt = new Date().toISOString();
  await saveUserCatalog(store, catalog);
  return { ok: true, user: sanitizeUser(record) };
}

export async function deleteUser(username, actorUsername = '', req = null) {
  const target = normalizeUsername(username).toLowerCase();
  if (!target) return { ok: false, status: 400, error: '缺少要删除的账号' };
  if (actorUsername && target === normalizeUsername(actorUsername).toLowerCase()) {
    return { ok: false, status: 400, error: '不能删除当前正在登录的账号' };
  }

  const store = getWorkspaceStore(req);
  const catalog = await getUserCatalog(store);
  const idx = catalog.users.findIndex((x) => String(x.username || '').toLowerCase() === target);
  if (idx < 0) return { ok: false, status: 404, error: `账号「${username}」不存在` };

  const record = catalog.users[idx];
  if (record.role === 'admin') {
    const adminCount = catalog.users.filter((x) => x.role === 'admin').length;
    if (adminCount <= 1) {
      return { ok: false, status: 400, error: '不能删除最后一个管理员账号' };
    }
  }

  catalog.users.splice(idx, 1);
  await saveUserCatalog(store, catalog);
  return { ok: true, deletedUsername: record.username };
}
