import { Router } from 'express';
import { z } from 'zod';
import { checkDatabaseIntegrity, db, dbPath } from '../db.ts';
import {
  bootstrapCompanyDefaults,
  computeTrialBalance,
  createJournalEntry,
  logAudit,
  round2,
} from '../accounting.ts';
import {
  authRateLimit,
  branchFilterSql,
  buildSessionPayload,
  createSession,
  hashPassword,
  hashToken,
  hasPermission,
  newId,
  requireAuth,
  requirePermission,
  revokeSession,
  verifyPassword,
} from '../security.ts';
import { ensureDemoWorkspace, ensureEmptyTestWorkspace } from '../seed.ts';
import { INDUSTRY_PRESETS, type IndustryKey } from '../../shared/types.ts';

export const coreRouter = Router();

coreRouter.get('/health', (_req, res) => {
  res.json({ ok: true, database: dbPath, integrity: checkDatabaseIntegrity(), timestamp: new Date().toISOString() });
});

const registerSchema = z.object({
  fullName: z.string().trim().min(2).max(120),
  email: z.string().trim().email().max(160),
  password: z.string().min(8).max(128),
  companyName: z.string().trim().min(2).max(160),
  language: z.enum(['en', 'ar', 'fr']).optional().default('ar'),
});

coreRouter.post('/auth/register', authRateLimit, (req, res) => {
  const parsed = registerSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Please provide valid registration details (password minimum 8 characters).' });
    return;
  }
  const { fullName, email, password, companyName, language } = parsed.data;
  const normalizedEmail = email.toLowerCase();

  const existing = db.prepare(`SELECT id FROM users WHERE email = ?`).get(normalizedEmail);
  if (existing) {
    res.status(409).json({ error: 'An account with this email already exists.' });
    return;
  }

  const payload = db.transaction(() => {
    const userId = newId('usr');
    db.prepare(
      `INSERT INTO users (id, email, password_hash, full_name, language, status, is_demo)
       VALUES (?, ?, ?, ?, ?, 'active', 0)`
    ).run(userId, normalizedEmail, hashPassword(password), fullName, language);

    const companyId = newId('cmp');
    const code = `CMP-${newId('').slice(0, 6).toUpperCase()}`;
    db.prepare(
      `INSERT INTO companies (id, code, name, legal_name, industry, currency, tax_rate, onboarding_completed, is_demo, workspace_type)
       VALUES (?, ?, ?, ?, 'wholesale', 'USD', 15, 0, 0, 'standard')`
    ).run(companyId, code, companyName, companyName);

    const roleMap = bootstrapCompanyDefaults(companyId, 'USD', [
      'dashboard', 'accounting', 'inventory', 'sales', 'purchasing', 'reports', 'admin', 'settings',
    ]);

    const branchId = newId('br');
    db.prepare(`INSERT INTO branches (id, company_id, code, name, is_main) VALUES (?, ?, 'BR-01', 'Headquarters', 1)`).run(branchId, companyId);
    db.prepare(`INSERT INTO warehouses (id, company_id, branch_id, code, name, type) VALUES (?, ?, ?, 'WH-01', 'Main Warehouse', 'main')`).run(newId('wh'), companyId, branchId);
    db.prepare(`INSERT INTO cost_centers (id, company_id, branch_id, code, name, type) VALUES (?, ?, ?, 'CC-100', 'Headquarters', 'branch')`).run(newId('cc'), companyId, branchId);
    db.prepare(`INSERT INTO user_company_access (id, user_id, company_id, role_id, allowed_branch_ids_json, is_default) VALUES (?, ?, ?, ?, NULL, 1)`).run(newId('uca'), userId, companyId, roleMap['company_owner']);

    logAudit({ companyId, branchId, userId, userName: fullName, module: 'admin', action: 'register', entityType: 'company', entityId: companyId, summary: `Registered new company ${companyName}.` });
    const token = createSession(userId, companyId);
    return buildSessionPayload(token, userId, companyId);
  })();

  res.status(201).json(payload);
});

const loginSchema = z.object({
  email: z.string().trim().email(),
  password: z.string().min(1),
});

coreRouter.post('/auth/login', authRateLimit, (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Email and password are required.' });
    return;
  }
  const user = db
    .prepare(`SELECT id, password_hash, status, is_demo FROM users WHERE email = ?`)
    .get(parsed.data.email.toLowerCase()) as { id: string; password_hash: string; status: string; is_demo: number } | undefined;

  if (!user || user.is_demo === 1 || user.status !== 'active' || !verifyPassword(parsed.data.password, user.password_hash)) {
    res.status(401).json({ error: 'Invalid email or password.' });
    return;
  }
  const access = db
    .prepare(`SELECT company_id FROM user_company_access WHERE user_id = ? ORDER BY is_default DESC LIMIT 1`)
    .get(user.id) as { company_id: string } | undefined;
  if (!access) {
    res.status(403).json({ error: 'No company access assigned.' });
    return;
  }
  const token = createSession(user.id, access.company_id);
  res.json(buildSessionPayload(token, user.id, access.company_id));
});

// Clean EMPTY test account (zero business data, all modules enabled)
coreRouter.post('/auth/sandbox-empty', authRateLimit, (_req, res) => {
  const { userId, companyId } = ensureEmptyTestWorkspace(false);
  const token = createSession(userId, companyId);
  res.json(buildSessionPayload(token, userId, companyId));
});

// Populated multi-company demo workspace
coreRouter.post('/auth/demo', authRateLimit, (_req, res) => {
  const { userId, companyId } = ensureDemoWorkspace(false);
  const token = createSession(userId, companyId);
  res.json(buildSessionPayload(token, userId, companyId));
});

coreRouter.post('/auth/demo/reset', requireAuth, (req, res) => {
  const comp = db
    .prepare(`SELECT is_demo, workspace_type FROM companies WHERE id = ?`)
    .get(req.auth!.companyId) as { is_demo: number; workspace_type: string } | undefined;
  if (!comp || comp.is_demo !== 1) {
    res.status(403).json({ error: 'Reset is only permitted in sandbox workspaces.' });
    return;
  }
  if (comp.workspace_type === 'demo_empty') {
    const { userId, companyId } = ensureEmptyTestWorkspace(true);
    const token = createSession(userId, companyId);
    res.json(buildSessionPayload(token, userId, companyId));
    return;
  }
  const { userId, companyId } = ensureDemoWorkspace(true);
  const token = createSession(userId, companyId);
  res.json(buildSessionPayload(token, userId, companyId));
});

coreRouter.post('/auth/logout', requireAuth, (req, res) => {
  revokeSession(req.auth!.token);
  res.json({ ok: true });
});

coreRouter.get('/auth/me', requireAuth, (req, res) => {
  res.json(buildSessionPayload(req.auth!.token, req.auth!.user.id, req.auth!.companyId));
});

coreRouter.post('/auth/switch-company', requireAuth, (req, res) => {
  const companyId = typeof req.body?.companyId === 'string' ? req.body.companyId : '';
  const hasAccess = db
    .prepare(`SELECT 1 FROM user_company_access WHERE user_id = ? AND company_id = ?`)
    .get(req.auth!.user.id, companyId);
  if (!hasAccess) {
    res.status(403).json({ error: 'You do not have access to this company.' });
    return;
  }
  db.prepare(`UPDATE sessions SET active_company_id = ? WHERE token_hash = ?`).run(companyId, hashToken(req.auth!.token));
  res.json(buildSessionPayload(req.auth!.token, req.auth!.user.id, companyId));
});

coreRouter.patch('/auth/language', requireAuth, (req, res) => {
  const lang = req.body?.language;
  if (!['en', 'ar', 'fr'].includes(lang)) {
    res.status(400).json({ error: 'Unsupported language.' });
    return;
  }
  db.prepare(`UPDATE users SET language = ? WHERE id = ?`).run(lang, req.auth!.user.id);
  res.json({ ok: true, language: lang });
});

const onboardingSchema = z.object({
  name: z.string().trim().min(2).max(160),
  legalName: z.string().trim().max(200).optional().default(''),
  industry: z.string().min(2),
  companySize: z.string().optional().default('medium'),
  country: z.string().min(2).max(4).default('AE'),
  currency: z.string().min(3).max(4).default('USD'),
  taxId: z.string().max(80).optional().default(''),
  taxRate: z.number().min(0).max(50).default(15),
  accountingMethod: z.enum(['accrual', 'cash']).default('accrual'),
  branchNames: z.array(z.string().trim().min(1)).min(1).max(10),
  warehouseCount: z.number().int().min(1).max(10).default(1),
  enabledModules: z.array(z.string()).min(1),
  openingCapital: z.number().min(0).optional().default(0),
});

coreRouter.post('/onboarding/complete', requireAuth, (req, res) => {
  const parsed = onboardingSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid onboarding configuration.' });
    return;
  }
  const d = parsed.data;
  const industryKey = (d.industry in INDUSTRY_PRESETS ? d.industry : 'wholesale') as IndustryKey;
  const preset = INDUSTRY_PRESETS[industryKey];
  const companyId = req.auth!.companyId;

  db.transaction(() => {
    db.prepare(
      `UPDATE companies
       SET name = ?, legal_name = ?, industry = ?, company_size = ?, country = ?, currency = ?,
           tax_id = ?, tax_rate = ?, accounting_method = ?, onboarding_completed = 1, settings_json = ?
       WHERE id = ?`
    ).run(d.name, d.legalName || d.name, industryKey, d.companySize, d.country.toUpperCase(), d.currency.toUpperCase(), d.taxId, d.taxRate, d.accountingMethod, JSON.stringify(preset.features), companyId);

    db.prepare(`UPDATE accounts SET currency = ? WHERE company_id = ?`).run(d.currency.toUpperCase(), companyId);
    db.prepare(`UPDATE company_modules SET enabled = 0 WHERE company_id = ?`).run(companyId);
    const insMod = db.prepare(`INSERT OR REPLACE INTO company_modules (company_id, module_key, enabled) VALUES (?, ?, 1)`);
    for (const m of new Set(['dashboard', 'admin', 'settings', ...d.enabledModules])) {
      insMod.run(companyId, m);
    }

    const existingBranches = db.prepare(`SELECT id FROM branches WHERE company_id = ? ORDER BY is_main DESC, code ASC`).all(companyId) as Array<{ id: string }>;
    let mainBranchId = existingBranches[0]?.id;
    if (mainBranchId) {
      db.prepare(`UPDATE branches SET name = ? WHERE id = ?`).run(d.branchNames[0], mainBranchId);
    } else {
      mainBranchId = newId('br');
      db.prepare(`INSERT INTO branches (id, company_id, code, name, is_main) VALUES (?, ?, 'BR-01', ?, 1)`).run(mainBranchId, companyId, d.branchNames[0]);
    }
    for (let i = 1; i < d.branchNames.length; i++) {
      const bid = newId('br');
      const code = `BR-${String(i + 1).padStart(2, '0')}`;
      if (!db.prepare(`SELECT id FROM branches WHERE company_id = ? AND code = ?`).get(companyId, code)) {
        db.prepare(`INSERT INTO branches (id, company_id, code, name, is_main) VALUES (?, ?, ?, ?, 0)`).run(bid, companyId, code, d.branchNames[i]);
        db.prepare(`INSERT OR IGNORE INTO cost_centers (id, company_id, branch_id, code, name, type) VALUES (?, ?, ?, ?, ?, 'branch')`).run(newId('cc'), companyId, bid, `CC-${(i + 1) * 100}`, d.branchNames[i]);
      }
    }

    const currentWh = (db.prepare(`SELECT COUNT(*) AS cnt FROM warehouses WHERE company_id = ?`).get(companyId) as { cnt: number }).cnt;
    const allBranches = db.prepare(`SELECT id, name FROM branches WHERE company_id = ? ORDER BY is_main DESC, code ASC`).all(companyId) as Array<{ id: string; name: string }>;
    for (let w = currentWh + 1; w <= d.warehouseCount; w++) {
      const tb = allBranches[(w - 1) % allBranches.length];
      db.prepare(`INSERT OR IGNORE INTO warehouses (id, company_id, branch_id, code, name, type) VALUES (?, ?, ?, ?, ?, 'main')`).run(newId('wh'), companyId, tb.id, `WH-${String(w).padStart(2, '0')}`, `${tb.name} Store ${w}`);
    }

    if (d.openingCapital > 0 && mainBranchId) {
      createJournalEntry({
        companyId, branchId: mainBranchId, entryDate: new Date().toISOString().slice(0, 10),
        reference: 'OPEN-CAP', description: 'Opening Share Capital Deposit', sourceModule: 'opening',
        createdBy: req.auth!.user.id,
        lines: [{ accountCode: '1020', debit: d.openingCapital, credit: 0 }, { accountCode: '3010', debit: 0, credit: d.openingCapital }],
      });
    }

    logAudit({ companyId, branchId: mainBranchId, userId: req.auth!.user.id, userName: req.auth!.user.full_name, module: 'settings', action: 'configure', entityType: 'company', entityId: companyId, summary: `Completed onboarding for ${d.name} (${industryKey}).` });
  })();

  res.json(buildSessionPayload(req.auth!.token, req.auth!.user.id, companyId));
});

coreRouter.post('/companies', requireAuth, requirePermission('admin:manage'), (req, res) => {
  const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
  const industry = typeof req.body?.industry === 'string' ? req.body.industry : 'wholesale';
  const currency = typeof req.body?.currency === 'string' ? req.body.currency.trim().toUpperCase() : 'USD';
  if (name.length < 2) {
    res.status(400).json({ error: 'Company name is required.' });
    return;
  }
  const preset = INDUSTRY_PRESETS[(industry in INDUSTRY_PRESETS ? industry : 'wholesale') as IndustryKey];
  const currentComp = db.prepare(`SELECT is_demo, workspace_type FROM companies WHERE id = ?`).get(req.auth!.companyId) as { is_demo: number; workspace_type: string };
  const newCompanyId = newId('cmp');
  db.transaction(() => {
    db.prepare(
      `INSERT INTO companies (id, code, name, legal_name, industry, currency, tax_rate, onboarding_completed, is_demo, workspace_type, settings_json)
       VALUES (?, ?, ?, ?, ?, ?, 15, 0, ?, ?, ?)`
    ).run(newCompanyId, `CMP-${newId('').slice(0, 6).toUpperCase()}`, name, name, preset.key, currency, currentComp?.is_demo ?? 0, currentComp?.workspace_type ?? 'standard', JSON.stringify(preset.features));
    const roleMap = bootstrapCompanyDefaults(newCompanyId, currency, preset.recommendedModules);
    const bid = newId('br');
    db.prepare(`INSERT INTO branches (id, company_id, code, name, is_main) VALUES (?, ?, 'BR-01', 'Headquarters', 1)`).run(bid, newCompanyId);
    db.prepare(`INSERT INTO warehouses (id, company_id, branch_id, code, name, type) VALUES (?, ?, ?, 'WH-01', 'Main Warehouse', 'main')`).run(newId('wh'), newCompanyId, bid);
    db.prepare(`INSERT INTO cost_centers (id, company_id, branch_id, code, name, type) VALUES (?, ?, ?, 'CC-100', 'Headquarters', 'branch')`).run(newId('cc'), newCompanyId, bid);
    db.prepare(`INSERT INTO user_company_access (id, user_id, company_id, role_id, allowed_branch_ids_json, is_default) VALUES (?, ?, ?, ?, NULL, 0)`).run(newId('uca'), req.auth!.user.id, newCompanyId, roleMap['company_owner']);
    db.prepare(`UPDATE sessions SET active_company_id = ? WHERE token_hash = ?`).run(newCompanyId, hashToken(req.auth!.token));
  })();

  res.status(201).json(buildSessionPayload(req.auth!.token, req.auth!.user.id, newCompanyId));
});

coreRouter.get('/dashboard', requireAuth, (req, res) => {
  const auth = req.auth!;
  const tb = computeTrialBalance(auth);
  const sumType = (type: string) => round2(tb.rows.filter((r) => r.type === type).reduce((s, r) => s + r.balance, 0));
  const sumCodes = (codes: string[]) => round2(tb.rows.filter((r) => codes.includes(r.code)).reduce((s, r) => s + r.balance, 0));

  const revenue = sumType('revenue');
  const expenses = sumType('expense');
  const netProfit = round2(revenue - expenses);
  const cashPosition = sumCodes(['1010', '1020', '1030']);
  const receivables = sumCodes(['1100', '1150']);
  const payables = sumCodes(['2010']);
  const ledgerInventory = sumCodes(['1200', '1210', '1220']);

  const bf = branchFilterSql(auth, 'je.branch_id');
  const monthlyRows = db
    .prepare(
      `SELECT substr(je.entry_date, 1, 7) AS month,
              SUM(CASE WHEN a.type = 'revenue' THEN jl.credit - jl.debit ELSE 0 END) AS revenue,
              SUM(CASE WHEN a.type = 'expense' THEN jl.debit - jl.credit ELSE 0 END) AS expenses
       FROM journal_entries je
       JOIN journal_lines jl ON jl.journal_entry_id = je.id
       JOIN accounts a ON a.id = jl.account_id
       WHERE je.company_id = ? AND je.status IN ('posted','reversed') ${bf.clause}
       GROUP BY substr(je.entry_date, 1, 7)
       ORDER BY month ASC`
    )
    .all(auth.companyId, ...bf.params) as Array<{ month: string; revenue: number; expenses: number }>;

  const bbf = branchFilterSql(auth, 'b.id');
  const branchComparison = db
    .prepare(
      `SELECT b.id, b.name,
              COALESCE(SUM(CASE WHEN a.type = 'revenue' AND je.status IN ('posted','reversed') THEN jl.credit - jl.debit ELSE 0 END), 0) AS revenue,
              COALESCE(SUM(CASE WHEN a.type = 'expense' AND je.status IN ('posted','reversed') THEN jl.debit - jl.credit ELSE 0 END), 0) AS expenses
       FROM branches b
       LEFT JOIN journal_entries je ON je.branch_id = b.id AND je.company_id = b.company_id
       LEFT JOIN journal_lines jl ON jl.journal_entry_id = je.id
       LEFT JOIN accounts a ON a.id = jl.account_id
       WHERE b.company_id = ? ${bbf.clause}
       GROUP BY b.id
       ORDER BY revenue DESC`
    )
    .all(auth.companyId, ...bbf.params) as Array<{ id: string; name: string; revenue: number; expenses: number }>;

  const wbf = branchFilterSql(auth, 'w.branch_id');
  const pobf = branchFilterSql(auth, 'branch_id');
  const lowStockCount = (db.prepare(`SELECT COUNT(*) AS cnt FROM (SELECT p.id, p.reorder_point, COALESCE(SUM(sb.quantity), 0) AS qty FROM products p LEFT JOIN stock_balances sb ON sb.product_id = p.id AND sb.warehouse_id IN (SELECT w.id FROM warehouses w WHERE w.company_id = ? ${wbf.clause}) WHERE p.company_id = ? AND p.product_type != 'service' GROUP BY p.id HAVING qty <= p.reorder_point)`).get(auth.companyId, ...wbf.params, auth.companyId) as { cnt: number }).cnt;
  const expiringLotsCount = (db.prepare(`SELECT COUNT(*) AS cnt FROM stock_lots sl JOIN warehouses w ON w.id = sl.warehouse_id WHERE sl.company_id = ? AND sl.quantity > 0 AND sl.expiry_date IS NOT NULL AND sl.expiry_date <= date('now', '+60 days') ${wbf.clause}`).get(auth.companyId, ...wbf.params) as { cnt: number }).cnt;
  const pendingApprovals =
    (db.prepare(`SELECT COUNT(*) AS cnt FROM purchase_orders WHERE company_id = ? AND status = 'pending_approval' ${pobf.clause}`).get(auth.companyId, ...pobf.params) as { cnt: number }).cnt +
    (db.prepare(`SELECT COUNT(*) AS cnt FROM leave_requests WHERE company_id = ? AND status = 'pending' ${pobf.clause}`).get(auth.companyId, ...pobf.params) as { cnt: number }).cnt;
  const activeContracts = db.prepare(`SELECT COUNT(*) AS cnt, COALESCE(SUM(remaining_balance), 0) AS portfolio FROM installment_contracts WHERE company_id = ? AND status IN ('active','delinquent') ${pobf.clause}`).get(auth.companyId, ...pobf.params) as { cnt: number; portfolio: number };

  const recentJournal = db.prepare(`SELECT je.id, je.entry_number, je.entry_date, je.description, je.source_module, je.total_debit, je.status, b.name AS branch_name FROM journal_entries je JOIN branches b ON b.id = je.branch_id WHERE je.company_id = ? ${bf.clause} ORDER BY je.entry_date DESC, je.created_at DESC LIMIT 8`).all(auth.companyId, ...bf.params);
  const recentAudit = db.prepare(`SELECT id, user_name, module, action, summary, created_at FROM audit_logs WHERE company_id = ? ${pobf.clause} ORDER BY created_at DESC LIMIT 8`).all(auth.companyId, ...pobf.params);

  res.json({
    kpis: {
      revenue, expenses, netProfit, cashPosition, inventoryValuation: ledgerInventory,
      receivables, payables, lowStockCount, expiringLotsCount, pendingApprovals,
      activeInstallmentsCount: activeContracts.cnt, installmentPortfolio: round2(activeContracts.portfolio),
    },
    monthlyTrend: monthlyRows.slice(-8).map((m) => ({ month: m.month, revenue: round2(m.revenue), expenses: round2(m.expenses), profit: round2(m.revenue - m.expenses) })),
    branchComparison: branchComparison.map((b) => ({ ...b, revenue: round2(b.revenue), expenses: round2(b.expenses), profit: round2(b.revenue - b.expenses) })),
    recentJournal,
    recentAudit,
  });
});

coreRouter.get('/notifications', requireAuth, (req, res) => {
  res.json(db.prepare(`SELECT * FROM notifications WHERE company_id = ? AND (user_id IS NULL OR user_id = ?) ORDER BY created_at DESC LIMIT 50`).all(req.auth!.companyId, req.auth!.user.id));
});

coreRouter.post('/notifications/read-all', requireAuth, (req, res) => {
  db.prepare(`UPDATE notifications SET is_read = 1 WHERE company_id = ? AND (user_id IS NULL OR user_id = ?)`).run(req.auth!.companyId, req.auth!.user.id);
  res.json({ ok: true });
});

coreRouter.get('/audit', requireAuth, requirePermission('reports:view'), (req, res) => {
  const bf = branchFilterSql(req.auth!, 'branch_id');
  res.json(db.prepare(`SELECT * FROM audit_logs WHERE company_id = ? ${bf.clause} ORDER BY created_at DESC LIMIT 150`).all(req.auth!.companyId, ...bf.params));
});

coreRouter.get('/admin/overview', requireAuth, (req, res) => {
  if (!hasPermission(req.auth!.user, 'admin:view') && !hasPermission(req.auth!.user, 'admin:manage') && !hasPermission(req.auth!.user, 'settings:view')) {
    res.status(403).json({ error: 'Insufficient permissions' });
    return;
  }
  const cid = req.auth!.companyId;
  res.json({
    users: db.prepare(`SELECT u.id, u.email, u.full_name, u.status, u.language, u.created_at, r.id AS role_id, r.code AS role_code, r.name AS role_name, uca.allowed_branch_ids_json FROM user_company_access uca JOIN users u ON u.id = uca.user_id JOIN roles r ON r.id = uca.role_id WHERE uca.company_id = ? ORDER BY u.created_at ASC`).all(cid),
    roles: db.prepare(`SELECT * FROM roles WHERE company_id = ? ORDER BY is_system DESC, name ASC`).all(cid),
    branches: db.prepare(`SELECT * FROM branches WHERE company_id = ? ORDER BY is_main DESC, code ASC`).all(cid),
    warehouses: db.prepare(`SELECT w.*, b.name AS branch_name FROM warehouses w JOIN branches b ON b.id = w.branch_id WHERE w.company_id = ? ORDER BY w.code ASC`).all(cid),
    costCenters: db.prepare(`SELECT * FROM cost_centers WHERE company_id = ? ORDER BY code ASC`).all(cid),
    sequences: db.prepare(`SELECT * FROM document_sequences WHERE company_id = ? ORDER BY doc_type ASC`).all(cid),
    customFields: db.prepare(`SELECT * FROM custom_fields WHERE company_id = ? ORDER BY entity_type, label`).all(cid),
  });
});

coreRouter.post('/admin/branches', requireAuth, requirePermission('admin:manage'), (req, res) => {
  const { code, name, city = '', address = '', phone = '' } = req.body || {};
  if (!code || !name) { res.status(400).json({ error: 'Branch code and name are required.' }); return; }
  const id = newId('br');
  try {
    db.prepare(`INSERT INTO branches (id, company_id, code, name, city, address, phone) VALUES (?, ?, ?, ?, ?, ?, ?)`).run(id, req.auth!.companyId, String(code).trim().toUpperCase(), String(name).trim(), city, address, phone);
    db.prepare(`INSERT OR IGNORE INTO cost_centers (id, company_id, branch_id, code, name, type) VALUES (?, ?, ?, ?, ?, 'branch')`).run(newId('cc'), req.auth!.companyId, id, `CC-${String(code).trim().toUpperCase()}`, String(name).trim());
    logAudit({ companyId: req.auth!.companyId, branchId: id, userId: req.auth!.user.id, userName: req.auth!.user.full_name, module: 'admin', action: 'create', entityType: 'branch', entityId: id, summary: `Created branch ${name} (${code}).` });
    res.status(201).json({ id });
  } catch { res.status(409).json({ error: 'Branch code already exists.' }); }
});

coreRouter.post('/admin/warehouses', requireAuth, requirePermission('admin:manage'), (req, res) => {
  const { branchId, code, name, location = '', type = 'main' } = req.body || {};
  if (!branchId || !code || !name) { res.status(400).json({ error: 'Branch, code, and warehouse name are required.' }); return; }
  if (!db.prepare(`SELECT id FROM branches WHERE id = ? AND company_id = ?`).get(branchId, req.auth!.companyId)) { res.status(403).json({ error: 'Invalid branch for this company.' }); return; }
  const id = newId('wh');
  try {
    db.prepare(`INSERT INTO warehouses (id, company_id, branch_id, code, name, location, type) VALUES (?, ?, ?, ?, ?, ?, ?)`).run(id, req.auth!.companyId, branchId, String(code).trim().toUpperCase(), String(name).trim(), location, type);
    res.status(201).json({ id });
  } catch { res.status(409).json({ error: 'Warehouse code already exists.' }); }
});

coreRouter.post('/admin/cost-centers', requireAuth, requirePermission('admin:manage'), (req, res) => {
  const { branchId = null, code, name, type = 'department' } = req.body || {};
  if (!code || !name) { res.status(400).json({ error: 'Cost center code and name are required.' }); return; }
  if (branchId && !db.prepare(`SELECT id FROM branches WHERE id = ? AND company_id = ?`).get(branchId, req.auth!.companyId)) { res.status(403).json({ error: 'Invalid branch for this company.' }); return; }
  const id = newId('cc');
  try {
    db.prepare(`INSERT INTO cost_centers (id, company_id, branch_id, code, name, type) VALUES (?, ?, ?, ?, ?, ?)`).run(id, req.auth!.companyId, branchId || null, String(code).trim().toUpperCase(), String(name).trim(), type);
    res.status(201).json({ id });
  } catch { res.status(409).json({ error: 'Cost center code already exists.' }); }
});

coreRouter.post('/admin/users', requireAuth, requirePermission('admin:manage'), (req, res) => {
  const { fullName, email, password, roleId, allowedBranchIds = null } = req.body || {};
  if (!fullName || !email || !password || String(password).length < 8 || !roleId) { res.status(400).json({ error: 'Full name, email, password (min 8 chars), and role are required.' }); return; }
  if (!db.prepare(`SELECT id FROM roles WHERE id = ? AND company_id = ?`).get(roleId, req.auth!.companyId)) { res.status(400).json({ error: 'Invalid role selected.' }); return; }
  const uid = newId('usr');
  try {
    db.transaction(() => {
      db.prepare(`INSERT INTO users (id, email, password_hash, full_name, language, is_demo) VALUES (?, ?, ?, ?, 'ar', 0)`).run(uid, String(email).trim().toLowerCase(), hashPassword(String(password)), String(fullName).trim());
      db.prepare(`INSERT INTO user_company_access (id, user_id, company_id, role_id, allowed_branch_ids_json, is_default) VALUES (?, ?, ?, ?, ?, 1)`).run(newId('uca'), uid, req.auth!.companyId, roleId, Array.isArray(allowedBranchIds) && allowedBranchIds.length > 0 ? JSON.stringify(allowedBranchIds) : null);
      logAudit({ companyId: req.auth!.companyId, userId: req.auth!.user.id, userName: req.auth!.user.full_name, module: 'admin', action: 'create', entityType: 'user', entityId: uid, summary: `Created user ${fullName} (${email}).` });
    })();
    res.status(201).json({ id: uid });
  } catch { res.status(409).json({ error: 'Email is already registered.' }); }
});

coreRouter.patch('/admin/branches/:id', requireAuth, requirePermission('admin:manage'), (req, res) => {
  const { name, city, address, phone, status } = req.body || {};
  const row = db.prepare(`SELECT id FROM branches WHERE id = ? AND company_id = ?`).get(req.params.id, req.auth!.companyId);
  if (!row) { res.status(404).json({ error: 'Branch not found.' }); return; }
  db.prepare(`UPDATE branches SET name = COALESCE(?, name), city = COALESCE(?, city), address = COALESCE(?, address), phone = COALESCE(?, phone), status = COALESCE(?, status) WHERE id = ? AND company_id = ?`).run(
    name ?? null, city ?? null, address ?? null, phone ?? null, status === 'inactive' ? 'inactive' : status === 'active' ? 'active' : null, req.params.id, req.auth!.companyId
  );
  res.json({ ok: true });
});

coreRouter.patch('/admin/warehouses/:id', requireAuth, requirePermission('admin:manage'), (req, res) => {
  const { name, location, type, status } = req.body || {};
  const row = db.prepare(`SELECT id FROM warehouses WHERE id = ? AND company_id = ?`).get(req.params.id, req.auth!.companyId);
  if (!row) { res.status(404).json({ error: 'Warehouse not found.' }); return; }
  db.prepare(`UPDATE warehouses SET name = COALESCE(?, name), location = COALESCE(?, location), type = COALESCE(?, type), status = COALESCE(?, status) WHERE id = ? AND company_id = ?`).run(
    name ?? null, location ?? null, type ?? null, status === 'inactive' ? 'inactive' : status === 'active' ? 'active' : null, req.params.id, req.auth!.companyId
  );
  res.json({ ok: true });
});

coreRouter.patch('/admin/users/:id/role', requireAuth, requirePermission('admin:manage'), (req, res) => {
  const { roleId, allowedBranchIds } = req.body || {};
  if (!db.prepare(`SELECT id FROM roles WHERE id = ? AND company_id = ?`).get(roleId, req.auth!.companyId)) {
    res.status(400).json({ error: 'Invalid role selected.' });
    return;
  }
  const branchJson = Array.isArray(allowedBranchIds) && allowedBranchIds.length > 0 ? JSON.stringify(allowedBranchIds) : null;
  const info = db.prepare(`UPDATE user_company_access SET role_id = ?, allowed_branch_ids_json = ? WHERE user_id = ? AND company_id = ?`).run(roleId, branchJson, req.params.id, req.auth!.companyId);
  if (info.changes === 0) { res.status(404).json({ error: 'User not found in company.' }); return; }
  logAudit({ companyId: req.auth!.companyId, userId: req.auth!.user.id, userName: req.auth!.user.full_name, module: 'admin', action: 'update', entityType: 'user_role', entityId: req.params.id, summary: 'Updated user role and branch scope.' });
  res.json({ ok: true });
});

coreRouter.patch('/settings/modules', requireAuth, requirePermission('admin:manage'), (req, res) => {
  const { moduleKey, enabled } = req.body || {};
  if (!moduleKey || ['dashboard', 'admin', 'settings'].includes(moduleKey)) { res.status(400).json({ error: 'Core modules cannot be disabled.' }); return; }
  db.prepare(`INSERT OR REPLACE INTO company_modules (company_id, module_key, enabled) VALUES (?, ?, ?)`).run(req.auth!.companyId, moduleKey, enabled ? 1 : 0);
  res.json(buildSessionPayload(req.auth!.token, req.auth!.user.id, req.auth!.companyId));
});

coreRouter.patch('/settings/company', requireAuth, requirePermission('admin:manage'), (req, res) => {
  const { name, legalName, taxId, taxRate, currency, accountingMethod, allowNegativeStock, strictPoApproval } = req.body || {};
  const existing = db.prepare(`SELECT settings_json FROM companies WHERE id = ?`).get(req.auth!.companyId) as { settings_json: string };
  let settingsObj: Record<string, unknown> = {};
  try { settingsObj = JSON.parse(existing?.settings_json || '{}'); } catch { settingsObj = {}; }
  if (typeof allowNegativeStock === 'boolean') settingsObj.allowNegativeStock = allowNegativeStock;
  if (typeof strictPoApproval === 'boolean') settingsObj.strictPoApproval = strictPoApproval;

  db.prepare(`UPDATE companies SET name = COALESCE(?, name), legal_name = COALESCE(?, legal_name), tax_id = COALESCE(?, tax_id), tax_rate = COALESCE(?, tax_rate), currency = COALESCE(?, currency), accounting_method = COALESCE(?, accounting_method), settings_json = ? WHERE id = ?`).run(
    name ?? null, legalName ?? null, taxId ?? null, taxRate ?? null, currency ?? null, accountingMethod ?? null, JSON.stringify(settingsObj), req.auth!.companyId
  );
  res.json(buildSessionPayload(req.auth!.token, req.auth!.user.id, req.auth!.companyId));
});

coreRouter.post('/settings/custom-fields', requireAuth, requirePermission('admin:manage'), (req, res) => {
  const { entityType, fieldKey, label, fieldType = 'text', required = false } = req.body || {};
  if (!entityType || !fieldKey || !label) { res.status(400).json({ error: 'Entity type, key, and label are required.' }); return; }
  const cleanKey = String(fieldKey).trim().toLowerCase().replace(/[^a-z0-9_]/g, '_');
  const id = newId('cf');
  try {
    db.prepare(`INSERT INTO custom_fields (id, company_id, entity_type, field_key, label, field_type, required) VALUES (?, ?, ?, ?, ?, ?, ?)`).run(id, req.auth!.companyId, entityType, cleanKey, String(label).trim(), fieldType, required ? 1 : 0);
    res.status(201).json({ id });
  } catch { res.status(409).json({ error: 'Field key already exists.' }); }
});
