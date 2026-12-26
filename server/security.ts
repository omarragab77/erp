import crypto from 'crypto';
import type { NextFunction, Request, Response } from 'express';
import { db } from './db.ts';
import type { AuthUser, Branch, Company, CostCenter, ModuleKey, SessionPayload, Warehouse } from '../shared/types.ts';

export function newId(prefix = ''): string {
  const raw = crypto.randomUUID().replace(/-/g, '').slice(0, 16);
  return prefix ? `${prefix}_${raw}` : raw;
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(expectedHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function createSession(userId: string, companyId: string): string {
  const rawToken = crypto.randomBytes(32).toString('base64url');
  const tokenHash = hashToken(rawToken);
  const expiresAt = new Date(Date.now() + 1000 * 60 * 60 * 24 * 7).toISOString();
  db.prepare(
    `INSERT INTO sessions (token_hash, user_id, active_company_id, expires_at) VALUES (?, ?, ?, ?)`
  ).run(tokenHash, userId, companyId, expiresAt);
  return rawToken;
}

export function revokeSession(token: string): void {
  db.prepare(`DELETE FROM sessions WHERE token_hash = ?`).run(hashToken(token));
}

export interface AuthContext {
  token: string;
  user: AuthUser;
  companyId: string;
  branchScopeIds: string[] | null;
  selectedBranchId: string | null;
}

declare global {
  namespace Express {
    interface Request {
      auth?: AuthContext;
    }
  }
}

export function buildSessionPayload(token: string, userId: string, activeCompanyId: string): SessionPayload | null {
  const userRow = db
    .prepare(`SELECT id, email, full_name, language, status FROM users WHERE id = ?`)
    .get(userId) as { id: string; email: string; full_name: string; language: 'en' | 'ar' | 'fr'; status: string } | undefined;
  if (!userRow || userRow.status !== 'active') return null;

  const accessRows = db
    .prepare(
      `SELECT uca.company_id, uca.allowed_branch_ids_json, uca.is_default,
              r.code AS role_code, r.name AS role_name, r.permissions_json
       FROM user_company_access uca
       JOIN roles r ON r.id = uca.role_id
       WHERE uca.user_id = ?`
    )
    .all(userId) as Array<{
    company_id: string;
    allowed_branch_ids_json: string | null;
    is_default: number;
    role_code: string;
    role_name: string;
    permissions_json: string;
  }>;

  if (accessRows.length === 0) return null;

  const currentAccess = accessRows.find((a) => a.company_id === activeCompanyId) || accessRows[0];
  const companyIds = accessRows.map((a) => a.company_id);
  const placeholders = companyIds.map(() => '?').join(',');
  const companies = db
    .prepare(`SELECT * FROM companies WHERE id IN (${placeholders}) ORDER BY created_at ASC`)
    .all(...companyIds) as Company[];

  const company = companies.find((c) => c.id === currentAccess.company_id) || companies[0];
  if (!company) return null;

  const permissions = JSON.parse(currentAccess.permissions_json || '[]') as string[];
  const allowedBranchIds = currentAccess.allowed_branch_ids_json
    ? (JSON.parse(currentAccess.allowed_branch_ids_json) as string[])
    : null;

  let branches: Branch[];
  if (allowedBranchIds && allowedBranchIds.length > 0) {
    const bp = allowedBranchIds.map(() => '?').join(',');
    branches = db
      .prepare(`SELECT * FROM branches WHERE company_id = ? AND id IN (${bp}) ORDER BY is_main DESC, code ASC`)
      .all(company.id, ...allowedBranchIds) as Branch[];
  } else {
    branches = db
      .prepare(`SELECT * FROM branches WHERE company_id = ? ORDER BY is_main DESC, code ASC`)
      .all(company.id) as Branch[];
  }

  let warehouses: Warehouse[];
  if (allowedBranchIds && allowedBranchIds.length > 0) {
    const bp = allowedBranchIds.map(() => '?').join(',');
    warehouses = db
      .prepare(
        `SELECT w.*, b.name AS branch_name FROM warehouses w
         JOIN branches b ON b.id = w.branch_id
         WHERE w.company_id = ? AND w.branch_id IN (${bp})
         ORDER BY w.code ASC`
      )
      .all(company.id, ...allowedBranchIds) as Warehouse[];
  } else {
    warehouses = db
      .prepare(
        `SELECT w.*, b.name AS branch_name FROM warehouses w
         JOIN branches b ON b.id = w.branch_id
         WHERE w.company_id = ?
         ORDER BY w.code ASC`
      )
      .all(company.id) as Warehouse[];
  }

  const costCenters = db
    .prepare(`SELECT * FROM cost_centers WHERE company_id = ? ORDER BY code ASC`)
    .all(company.id) as CostCenter[];

  const moduleRows = db
    .prepare(`SELECT module_key FROM company_modules WHERE company_id = ? AND enabled = 1`)
    .all(company.id) as Array<{ module_key: ModuleKey }>;

  const unreadRow = db
    .prepare(
      `SELECT COUNT(*) AS cnt FROM notifications
       WHERE company_id = ? AND is_read = 0 AND (user_id IS NULL OR user_id = ?)`
    )
    .get(company.id, userRow.id) as { cnt: number };

  const user: AuthUser = {
    id: userRow.id,
    email: userRow.email,
    full_name: userRow.full_name,
    language: userRow.language,
    role_code: currentAccess.role_code,
    role_name: currentAccess.role_name,
    permissions,
    company_id: company.id,
    allowed_branch_ids: allowedBranchIds,
    is_super_admin: permissions.includes('*'),
  };

  return {
    token,
    user,
    company,
    companies,
    branches,
    warehouses,
    costCenters,
    enabledModules: moduleRows.map((m) => m.module_key),
    unreadNotifications: unreadRow.cnt,
  };
}

export function requireAuth(req: Request, res: Response, next: NextFunction): void {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }
  const token = header.slice(7).trim();
  if (!token) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }
  const tokenHash = hashToken(token);
  const session = db
    .prepare(`SELECT user_id, active_company_id, expires_at FROM sessions WHERE token_hash = ?`)
    .get(tokenHash) as { user_id: string; active_company_id: string; expires_at: string } | undefined;

  if (!session || new Date(session.expires_at).getTime() < Date.now()) {
    if (session) db.prepare(`DELETE FROM sessions WHERE token_hash = ?`).run(tokenHash);
    res.status(401).json({ error: 'Session expired' });
    return;
  }

  const payload = buildSessionPayload(token, session.user_id, session.active_company_id);
  if (!payload) {
    res.status(401).json({ error: 'Invalid session' });
    return;
  }

  const requestedBranch =
    (typeof req.headers['x-branch-id'] === 'string' && req.headers['x-branch-id'].trim()) ||
    (typeof req.query.branchId === 'string' && req.query.branchId.trim()) ||
    null;

  let selectedBranchId: string | null = null;
  if (requestedBranch && requestedBranch !== 'all') {
    const allowed = payload.branches.some((b) => b.id === requestedBranch);
    if (!allowed) {
      res.status(403).json({ error: 'Access denied to requested branch' });
      return;
    }
    selectedBranchId = requestedBranch;
  }

  req.auth = {
    token,
    user: payload.user,
    companyId: payload.company.id,
    branchScopeIds: payload.user.allowed_branch_ids,
    selectedBranchId,
  };
  next();
}

export function hasPermission(user: AuthUser, permission: string): boolean {
  if (user.permissions.includes('*')) return true;
  if (user.permissions.includes(permission)) return true;
  const [mod] = permission.split(':');
  if (mod && user.permissions.includes(`${mod}:*`)) return true;
  return false;
}

export function requirePermission(permission: string) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!req.auth) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    if (!hasPermission(req.auth.user, permission)) {
      res.status(403).json({ error: 'Insufficient permissions' });
      return;
    }
    next();
  };
}

export function branchFilterSql(
  auth: AuthContext,
  columnExpr = 'branch_id'
): { clause: string; params: string[] } {
  if (auth.selectedBranchId) {
    return { clause: `AND ${columnExpr} = ?`, params: [auth.selectedBranchId] };
  }
  if (auth.branchScopeIds && auth.branchScopeIds.length > 0) {
    const ph = auth.branchScopeIds.map(() => '?').join(',');
    return { clause: `AND ${columnExpr} IN (${ph})`, params: [...auth.branchScopeIds] };
  }
  return { clause: '', params: [] };
}

export function assertBranchAccess(auth: AuthContext, branchId: string): boolean {
  const row = db
    .prepare(`SELECT id FROM branches WHERE id = ? AND company_id = ?`)
    .get(branchId, auth.companyId) as { id: string } | undefined;
  if (!row) return false;
  if (auth.branchScopeIds && auth.branchScopeIds.length > 0) {
    return auth.branchScopeIds.includes(branchId);
  }
  return true;
}

export function assertWarehouseInBranch(
  auth: AuthContext,
  warehouseId: string,
  branchId: string
): { id: string; branch_id: string; name: string } | null {
  if (!assertBranchAccess(auth, branchId)) return null;
  const wh = db
    .prepare(`SELECT id, branch_id, name FROM warehouses WHERE id = ? AND company_id = ? AND branch_id = ?`)
    .get(warehouseId, auth.companyId, branchId) as { id: string; branch_id: string; name: string } | undefined;
  return wh || null;
}

export function getCompanyPolicies(companyId: string): { allowNegativeStock: boolean; strictPoApproval: boolean } {
  const row = db
    .prepare(`SELECT settings_json FROM companies WHERE id = ?`)
    .get(companyId) as { settings_json: string } | undefined;
  if (!row) return { allowNegativeStock: false, strictPoApproval: true };
  try {
    const parsed = JSON.parse(row.settings_json || '{}') as Record<string, unknown>;
    return {
      allowNegativeStock: parsed.allowNegativeStock === true,
      strictPoApproval: parsed.strictPoApproval !== false,
    };
  } catch {
    return { allowNegativeStock: false, strictPoApproval: true };
  }
}


const rateBuckets = new Map<string, { count: number; resetAt: number }>();

export function authRateLimit(req: Request, res: Response, next: NextFunction): void {
  const ip = req.ip || req.socket.remoteAddress || 'unknown';
  const now = Date.now();
  const windowMs = 60_000;
  const maxReqs = 60;
  const entry = rateBuckets.get(ip);
  if (!entry || entry.resetAt <= now) {
    rateBuckets.set(ip, { count: 1, resetAt: now + windowMs });
    next();
    return;
  }
  entry.count += 1;
  if (entry.count > maxReqs) {
    res.status(429).json({ error: 'Too many requests. Please try again shortly.' });
    return;
  }
  next();
}
