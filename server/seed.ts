import crypto from 'crypto';
import { checkpointDatabase, db } from './db.ts';
import {
  adjustStockBalance,
  bootstrapCompanyDefaults,
  createJournalEntry,
  createNotification,
  logAudit,
  nextDocNumber,
  round2,
} from './accounting.ts';
import { hashPassword, newId } from './security.ts';

const EMPTY_TEST_EMAIL = 'test-empty@meridian-sandbox.local';
const EMPTY_COMPANY_CODE = 'TEST-EMPTY';

const DEMO_USER_EMAIL = 'demo@meridian-sandbox.local';
const DEMO_COMPANY_1_CODE = 'DEMO-ALNOOR';
const DEMO_COMPANY_2_CODE = 'DEMO-ATLAS';

const ALL_MODULES = [
  'dashboard', 'accounting', 'inventory', 'sales', 'purchasing',
  'hr', 'pos', 'manufacturing', 'installments', 'reports', 'admin', 'settings',
];

/**
 * Clean Empty Test Account:
 * ZERO business records (0 products, 0 customers, 0 suppliers, 0 invoices, 0 purchases,
 * 0 returns, 0 employees, 0 journal entries, 0 stock, 0 POS orders, 0 contracts).
 * Only structural prerequisites exist: Chart of Accounts, 1 Branch, 1 Warehouse, 1 Cost Center,
 * Document Sequences, FY 2026 open, and all 12 ERP modules enabled.
 */
export function ensureEmptyTestWorkspace(reset = false): { userId: string; companyId: string } {
  const tx = db.transaction(() => {
    if (reset) {
      db.prepare(`DELETE FROM sessions WHERE active_company_id IN (SELECT id FROM companies WHERE workspace_type = 'demo_empty')`).run();
      db.prepare(`DELETE FROM companies WHERE workspace_type = 'demo_empty'`).run();
      db.prepare(`DELETE FROM users WHERE email = ?`).run(EMPTY_TEST_EMAIL);
    }

    const existingCompany = db
      .prepare(`SELECT id FROM companies WHERE code = ? AND workspace_type = 'demo_empty'`)
      .get(EMPTY_COMPANY_CODE) as { id: string } | undefined;
    const existingUser = db
      .prepare(`SELECT id FROM users WHERE email = ?`)
      .get(EMPTY_TEST_EMAIL) as { id: string } | undefined;

    if (existingCompany && existingUser && !reset) {
      return { userId: existingUser.id, companyId: existingCompany.id };
    }

    const userId = existingUser?.id || newId('usr');
    if (!existingUser) {
      db.prepare(
        `INSERT INTO users (id, email, password_hash, full_name, language, status, is_demo)
         VALUES (?, ?, ?, ?, 'ar', 'active', 1)`
      ).run(userId, EMPTY_TEST_EMAIL, hashPassword(crypto.randomBytes(24).toString('hex')), 'حساب اختبار فارغ (Test Admin)');
    }

    const companyId = newId('cmp');
    db.prepare(
      `INSERT INTO companies (id, code, name, legal_name, industry, company_size, country, currency, tax_id, tax_rate, accounting_method, onboarding_completed, is_demo, workspace_type, settings_json)
       VALUES (?, ?, ?, ?, 'multi_branch_enterprise', 'medium', 'AE', 'USD', '', 15, 'accrual', 1, 1, 'demo_empty', ?)`
    ).run(
      companyId,
      EMPTY_COMPANY_CODE,
      'شركة اختبار فارغة',
      'Clean Empty Test Workspace',
      JSON.stringify({
        batchExpiry: true,
        serialImei: true,
        warranty: true,
        installments: true,
        bom: true,
        pos: true,
        creditLimits: true,
        variants: true,
        allowNegativeStock: false,
        strictPoApproval: true,
      })
    );

    const roleMap = bootstrapCompanyDefaults(companyId, 'USD', ALL_MODULES);

    const branchId = newId('br');
    db.prepare(
      `INSERT INTO branches (id, company_id, code, name, city, address, phone, is_main)
       VALUES (?, ?, 'BR-01', 'الفرع الرئيسي / Main Branch', '', '', '', 1)`
    ).run(branchId, companyId);

    db.prepare(
      `INSERT INTO warehouses (id, company_id, branch_id, code, name, location, type)
       VALUES (?, ?, ?, 'WH-01', 'المستودع الرئيسي / Main Warehouse', '', 'main')`
    ).run(newId('wh'), companyId, branchId);

    db.prepare(
      `INSERT INTO cost_centers (id, company_id, branch_id, code, name, type)
       VALUES (?, ?, ?, 'CC-100', 'المركز الرئيسي / Headquarters', 'branch')`
    ).run(newId('cc'), companyId, branchId);

    db.prepare(
      `INSERT INTO user_company_access (id, user_id, company_id, role_id, allowed_branch_ids_json, is_default)
       VALUES (?, ?, ?, ?, NULL, 1)`
    ).run(newId('uca'), userId, companyId, roleMap['super_admin']);

    return { userId, companyId };
  });

  const res = tx();
  checkpointDatabase();
  return res;
}

/**
 * Populated Multi-Company Demo Sandbox (optional preview with realistic balanced transactions).
 */
export function ensureDemoWorkspace(reset = false): { userId: string; companyId: string } {
  const tx = db.transaction(() => {
    if (reset) {
      db.prepare(`DELETE FROM sessions WHERE active_company_id IN (SELECT id FROM companies WHERE workspace_type = 'demo_populated')`).run();
      db.prepare(`DELETE FROM companies WHERE workspace_type = 'demo_populated'`).run();
      db.prepare(`DELETE FROM users WHERE email = ? OR (email LIKE '%@meridian-sandbox.local' AND email != ?)`).run(DEMO_USER_EMAIL, EMPTY_TEST_EMAIL);
    }

    const existingCompany = db
      .prepare(`SELECT id FROM companies WHERE code = ? AND workspace_type = 'demo_populated'`)
      .get(DEMO_COMPANY_1_CODE) as { id: string } | undefined;
    const existingUser = db
      .prepare(`SELECT id FROM users WHERE email = ?`)
      .get(DEMO_USER_EMAIL) as { id: string } | undefined;

    if (existingCompany && existingUser && !reset) {
      return { userId: existingUser.id, companyId: existingCompany.id };
    }

    const demoUserId = existingUser?.id || newId('usr');
    if (!existingUser) {
      db.prepare(
        `INSERT INTO users (id, email, password_hash, full_name, language, status, is_demo)
         VALUES (?, ?, ?, ?, 'en', 'active', 1)`
      ).run(demoUserId, DEMO_USER_EMAIL, hashPassword(crypto.randomBytes(24).toString('hex')), 'Tariq Al-Mansoor');
    }

    const c1 = newId('cmp');
    db.prepare(
      `INSERT INTO companies (id, code, name, legal_name, industry, company_size, country, currency, tax_id, tax_rate, accounting_method, onboarding_completed, is_demo, workspace_type, settings_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 1, 'demo_populated', ?)`
    ).run(
      c1, DEMO_COMPANY_1_CODE, 'Al-Noor Distribution Group', 'Al-Noor Commercial & Medical Trading LLC',
      'multi_branch_enterprise', 'large', 'AE', 'USD', 'TRN-100482910400003', 15, 'accrual',
      JSON.stringify({ batchExpiry: true, serialImei: true, warranty: true, installments: true, bom: true, pos: true, creditLimits: true, allowNegativeStock: false, strictPoApproval: true })
    );

    const r1 = bootstrapCompanyDefaults(c1, 'USD', ALL_MODULES);
    const bHq = newId('br');
    const bRiyadh = newId('br');
    const bCairo = newId('br');
    db.prepare(`INSERT INTO branches (id, company_id, code, name, city, address, phone, is_main) VALUES (?, ?, 'BR-01', 'Dubai Headquarters', 'Dubai', 'Business Bay, Tower 4', '+971 4 555 0140', 1)`).run(bHq, c1);
    db.prepare(`INSERT INTO branches (id, company_id, code, name, city, address, phone, is_main) VALUES (?, ?, 'BR-02', 'Riyadh Regional Branch', 'Riyadh', 'Olaya Commercial District', '+966 11 555 0192', 0)`).run(bRiyadh, c1);
    db.prepare(`INSERT INTO branches (id, company_id, code, name, city, address, phone, is_main) VALUES (?, ?, 'BR-03', 'Casablanca Hub', 'Casablanca', 'Boulevard d’Anfa 84', '+212 522 555 011', 0)`).run(bCairo, c1);

    const wMain = newId('wh');
    const wCold = newId('wh');
    const wRiyadh = newId('wh');
    const wRetail = newId('wh');
    db.prepare(`INSERT INTO warehouses (id, company_id, branch_id, code, name, location, type) VALUES (?, ?, ?, 'WH-DXB-01', 'Dubai Central Logistics', 'Jebel Ali Free Zone', 'main')`).run(wMain, c1, bHq);
    db.prepare(`INSERT INTO warehouses (id, company_id, branch_id, code, name, location, type) VALUES (?, ?, ?, 'WH-DXB-COLD', 'Pharma Cold-Chain Vault', 'Al Quoz Zone 3', 'cold_chain')`).run(wCold, c1, bHq);
    db.prepare(`INSERT INTO warehouses (id, company_id, branch_id, code, name, location, type) VALUES (?, ?, ?, 'WH-RUH-01', 'Riyadh Distribution Depot', 'Sulay Industrial Area', 'main')`).run(wRiyadh, c1, bRiyadh);
    db.prepare(`INSERT INTO warehouses (id, company_id, branch_id, code, name, location, type) VALUES (?, ?, ?, 'WH-CAS-RET', 'Casablanca Showroom Store', 'Anfa Ground Floor', 'retail')`).run(wRetail, c1, bCairo);

    const ccHq = newId('cc');
    const ccRuh = newId('cc');
    const ccCas = newId('cc');
    db.prepare(`INSERT INTO cost_centers (id, company_id, branch_id, code, name, type) VALUES (?, ?, ?, 'CC-100', 'Dubai HQ Operations', 'branch')`).run(ccHq, c1, bHq);
    db.prepare(`INSERT INTO cost_centers (id, company_id, branch_id, code, name, type) VALUES (?, ?, ?, 'CC-200', 'Riyadh Branch', 'branch')`).run(ccRuh, c1, bRiyadh);
    db.prepare(`INSERT INTO cost_centers (id, company_id, branch_id, code, name, type) VALUES (?, ?, ?, 'CC-300', 'Casablanca Hub', 'branch')`).run(ccCas, c1, bCairo);

    db.prepare(`INSERT INTO user_company_access (id, user_id, company_id, role_id, allowed_branch_ids_json, is_default) VALUES (?, ?, ?, ?, NULL, 1)`).run(newId('uca'), demoUserId, c1, r1['super_admin']);

    // Opening balance
    createJournalEntry({
      companyId: c1, branchId: bHq, entryDate: '2026-01-01', reference: 'OPEN-2026',
      description: 'Opening balances for Fiscal Year 2026', sourceModule: 'opening', createdBy: demoUserId,
      lines: [
        { accountCode: '1010', debit: 45000, credit: 0, costCenterId: ccHq },
        { accountCode: '1020', debit: 420000, credit: 0, costCenterId: ccHq },
        { accountCode: '1200', debit: 185000, credit: 0, costCenterId: ccHq },
        { accountCode: '1500', debit: 260000, credit: 0, costCenterId: ccHq },
        { accountCode: '2010', debit: 0, credit: 60000, costCenterId: ccHq },
        { accountCode: '3010', debit: 0, credit: 700000, costCenterId: ccHq },
        { accountCode: '3100', debit: 0, credit: 150000, costCenterId: ccHq },
      ],
    });

    const monthlySeries = [
      { month: '2026-08', branch: bRiyadh, cc: ccRuh, rev: 128500, cogs: 71200, opex: 24500 },
      { month: '2026-09', branch: bHq, cc: ccHq, rev: 139000, cogs: 78000, opex: 25100 },
      { month: '2026-10', branch: bCairo, cc: ccCas, rev: 147200, cogs: 82400, opex: 26800 },
      { month: '2026-11', branch: bRiyadh, cc: ccRuh, rev: 164800, cogs: 91500, opex: 28900 },
    ];
    for (const m of monthlySeries) {
      createJournalEntry({
        companyId: c1, branchId: m.branch, entryDate: `${m.month}-28`, reference: `CLOSE-${m.month}`,
        description: `Monthly consolidated trading summary ${m.month}`, sourceModule: 'sales', createdBy: demoUserId,
        lines: [
          { accountCode: '1020', debit: round2(m.rev * 0.85), credit: 0, costCenterId: m.cc },
          { accountCode: '1100', debit: round2(m.rev * 0.15), credit: 0, costCenterId: m.cc },
          { accountCode: '4010', debit: 0, credit: m.rev, costCenterId: m.cc },
          { accountCode: '5010', debit: m.cogs, credit: 0, costCenterId: m.cc },
          { accountCode: '1200', debit: 0, credit: m.cogs, costCenterId: m.cc },
          { accountCode: '5300', debit: m.opex, credit: 0, costCenterId: m.cc },
          { accountCode: '1020', debit: 0, credit: m.opex, costCenterId: m.cc },
        ],
      });
    }

    const pMed = newId('prd');
    const pMob = newId('prd');
    const pOlv = newId('prd');
    const pRm = newId('prd');
    const pFg = newId('prd');
    db.prepare(`INSERT INTO products (id, company_id, sku, barcode, name, name_ar, name_fr, category, brand, uom, tracking_mode, product_type, cost_price, sale_price, tax_rate, min_stock, reorder_point, warranty_months) VALUES (?, ?, 'MED-101', '6291001100012', 'Amoxicillin 500mg Capsules', 'أموكسيسيلين 500 ملغ', 'Amoxicilline 500 mg', 'Pharmaceutical', 'Julphar', 'Box', 'batch_expiry', 'storable', 14, 24, 15, 25, 50, 0)`).run(pMed, c1);
    db.prepare(`INSERT INTO products (id, company_id, sku, barcode, name, name_ar, name_fr, category, brand, uom, tracking_mode, product_type, cost_price, sale_price, tax_rate, min_stock, reorder_point, warranty_months) VALUES (?, ?, 'MOB-16P', '195949038221', 'iPhone 16 Pro 256GB', 'آيفون 16 برو 256 جيجا', 'iPhone 16 Pro 256 Go', 'Mobile Devices', 'Apple', 'Unit', 'serial_imei', 'storable', 920, 1199, 15, 5, 10, 12)`).run(pMob, c1);
    db.prepare(`INSERT INTO products (id, company_id, sku, barcode, name, name_ar, name_fr, category, brand, uom, tracking_mode, product_type, cost_price, sale_price, tax_rate, min_stock, reorder_point, warranty_months) VALUES (?, ?, 'RET-OLV', '6111035001240', 'Extra Virgin Olive Oil 1L', 'زيت زيتون بكر ممتاز 1 لتر', 'Huile d’Olive Vierge 1L', 'Retail', 'Atlas Grove', 'Bottle', 'batch_expiry', 'storable', 6.5, 12, 15, 30, 60, 0)`).run(pOlv, c1);
    db.prepare(`INSERT INTO products (id, company_id, sku, barcode, name, name_ar, name_fr, category, brand, uom, tracking_mode, product_type, cost_price, sale_price, tax_rate, min_stock, reorder_point, warranty_months) VALUES (?, ?, 'RM-ALU', '900100200101', 'Aluminum Enclosure Frame', 'هيكل ألمنيوم للتصنيع', 'Châssis Aluminium', 'Raw Materials', 'Internal', 'Unit', 'none', 'raw_material', 42, 0, 15, 25, 50, 0)`).run(pRm, c1);
    db.prepare(`INSERT INTO products (id, company_id, sku, barcode, name, name_ar, name_fr, category, brand, uom, tracking_mode, product_type, cost_price, sale_price, tax_rate, min_stock, reorder_point, warranty_months) VALUES (?, ?, 'FG-POS1', '900900100501', 'Meridian POS Terminal', 'جهاز نقطة بيع ميريديان', 'Terminal POS Meridian', 'Finished Goods', 'Meridian HW', 'Unit', 'serial_imei', 'finished_good', 162, 320, 15, 5, 10, 24)`).run(pFg, c1);

    adjustStockBalance({ companyId: c1, branchId: bHq, warehouseId: wCold, productId: pMed, movementType: 'receipt', deltaQty: 240, unitCost: 14, lotNumber: 'BCH-2026-A88', expiryDate: '2027-06-30', reference: 'OPEN-STOCK', createdBy: demoUserId });
    adjustStockBalance({ companyId: c1, branchId: bHq, warehouseId: wMain, productId: pMob, movementType: 'receipt', deltaQty: 24, unitCost: 920, lotNumber: '356891204451001', reference: 'OPEN-STOCK', createdBy: demoUserId });
    adjustStockBalance({ companyId: c1, branchId: bCairo, warehouseId: wRetail, productId: pOlv, movementType: 'receipt', deltaQty: 180, unitCost: 6.5, lotNumber: 'OLV-2026-09', expiryDate: '2028-03-01', reference: 'OPEN-STOCK', createdBy: demoUserId });
    adjustStockBalance({ companyId: c1, branchId: bHq, warehouseId: wMain, productId: pRm, movementType: 'receipt', deltaQty: 120, unitCost: 42, reference: 'OPEN-STOCK', createdBy: demoUserId });

    const cu1 = newId('cus');
    const su1 = newId('sup');
    db.prepare(`INSERT INTO customers (id, company_id, branch_id, code, name, customer_type, email, phone, credit_limit, balance) VALUES (?, ?, ?, 'CUS-001', 'Al-Shifa Pharmacies', 'pharmacy', 'procurement@alshifa.example', '+971 4 321 8810', 150000, 0)`).run(cu1, c1, bHq);
    db.prepare(`INSERT INTO suppliers (id, company_id, code, name, email, phone) VALUES (?, ?, 'SUP-001', 'Emirates Pharma Logistics', 'sales@epl.example', '+971 7 246 1100')`).run(su1, c1);

    const invId = newId('so');
    const docNum = nextDocNumber(c1, 'sales_invoice');
    const je = createJournalEntry({
      companyId: c1, branchId: bHq, entryDate: '2026-12-12', reference: docNum, description: `Sales Invoice ${docNum}`, sourceModule: 'sales', sourceId: invId, createdBy: demoUserId,
      lines: [
        { accountCode: '1100', debit: 2760, credit: 0, partyType: 'customer', partyId: cu1 },
        { accountCode: '4010', debit: 0, credit: 2400 },
        { accountCode: '2100', debit: 0, credit: 360 },
        { accountCode: '5010', debit: 1400, credit: 0 },
        { accountCode: '1200', debit: 0, credit: 1400 },
      ],
    });
    db.prepare(`INSERT INTO sales_orders (id, company_id, branch_id, warehouse_id, customer_id, doc_number, doc_type, doc_date, due_date, status, subtotal, tax_amount, total_amount, paid_amount, journal_entry_id, created_by) VALUES (?, ?, ?, ?, ?, ?, 'invoice', '2026-12-12', '2027-01-11', 'posted', 2400, 360, 2760, 0, ?, ?)`).run(invId, c1, bHq, wCold, cu1, docNum, je.id, demoUserId);
    db.prepare(`INSERT INTO sales_order_lines (id, sales_order_id, product_id, description, quantity, unit_price, unit_cost, tax_rate, line_total) VALUES (?, ?, ?, 'Amoxicillin 500mg Capsules', 100, 24, 14, 15, 2760)`).run(newId('sol'), invId, pMed);
    db.prepare(`UPDATE customers SET balance = 2760 WHERE id = ?`).run(cu1);

    const dOps = newId('dep');
    db.prepare(`INSERT INTO departments (id, company_id, branch_id, cost_center_id, name, manager_name) VALUES (?, ?, ?, ?, 'Operations', 'Claire Moreau')`).run(dOps, c1, bHq, ccHq);
    db.prepare(`INSERT INTO employees (id, company_id, branch_id, department_id, employee_code, full_name, job_title, hire_date, base_salary, allowances, deductions) VALUES (?, ?, ?, ?, 'EMP-001', 'Nadia Benali', 'Chief Accountant', '2023-02-15', 5200, 800, 300)`).run(newId('emp'), c1, bHq, dOps);

    const wcId = newId('wc');
    const bomId = newId('bom');
    db.prepare(`INSERT INTO work_centers (id, company_id, branch_id, code, name, hourly_cost, capacity_per_day, efficiency_pct) VALUES (?, ?, ?, 'WC-ASM-01', 'Assembly Line A', 45, 8, 95)`).run(wcId, c1, bHq);
    db.prepare(`INSERT INTO boms (id, company_id, code, name, product_id, output_qty, labor_cost, overhead_cost) VALUES (?, ?, 'BOM-POS-1', 'Meridian POS Assembly', ?, 1, 35, 20)`).run(bomId, c1, pFg);
    db.prepare(`INSERT INTO bom_lines (id, bom_id, component_product_id, quantity) VALUES (?, ?, ?, 1)`).run(newId('bl'), bomId, pRm);

    createNotification({ companyId: c1, branchId: bHq, category: 'system', title: 'Demo Workspace Ready', message: 'Populated sample company loaded with balanced entries.', severity: 'info', linkModule: 'dashboard' });
    logAudit({ companyId: c1, branchId: bHq, userId: demoUserId, userName: 'Tariq Al-Mansoor', module: 'accounting', action: 'post', entityType: 'fiscal_year', summary: 'Initialized FY 2026 demo workspace.' });

    // Second company for multi-company switch
    const c2 = newId('cmp');
    db.prepare(`INSERT INTO companies (id, code, name, legal_name, industry, company_size, country, currency, tax_id, tax_rate, accounting_method, onboarding_completed, is_demo, workspace_type, settings_json) VALUES (?, ?, 'Atlas Industrial Manufacturing', 'Atlas Precision S.A.', 'manufacturing', 'medium', 'MA', 'EUR', 'IF-40291844', 20, 'accrual', 1, 1, 'demo_populated', '{}')`).run(c2, DEMO_COMPANY_2_CODE);
    const r2 = bootstrapCompanyDefaults(c2, 'EUR', ALL_MODULES);
    const b2 = newId('br');
    db.prepare(`INSERT INTO branches (id, company_id, code, name, city, is_main) VALUES (?, ?, 'PLT-01', 'Tangier Plant', 'Tangier', 1)`).run(b2, c2);
    db.prepare(`INSERT INTO warehouses (id, company_id, branch_id, code, name, type) VALUES (?, ?, ?, 'WH-TNG-01', 'Plant Store', 'raw_materials')`).run(newId('wh'), c2, b2);
    db.prepare(`INSERT INTO cost_centers (id, company_id, branch_id, code, name, type) VALUES (?, ?, ?, 'CC-PLT', 'Tangier Plant', 'branch')`).run(newId('cc'), c2, b2);
    db.prepare(`INSERT INTO user_company_access (id, user_id, company_id, role_id, allowed_branch_ids_json, is_default) VALUES (?, ?, ?, ?, NULL, 0)`).run(newId('uca'), demoUserId, c2, r2['company_owner']);

    return { userId: demoUserId, companyId: c1 };
  });

  const res = tx();
  checkpointDatabase();
  return res;
}
