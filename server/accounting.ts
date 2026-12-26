import { db } from './db.ts';
import { newId, type AuthContext, branchFilterSql, getCompanyPolicies } from './security.ts';

export const DEFAULT_ACCOUNTS = [
  // Assets
  { code: '1010', name: 'Cash on Hand', name_ar: 'النقدية بالصندوق', name_fr: 'Caisse', type: 'asset', subtype: 'cash', is_system: 1, is_reconcilable: 1 },
  { code: '1020', name: 'Main Bank Account', name_ar: 'الحساب البنكي الرئيسي', name_fr: 'Banque principale', type: 'asset', subtype: 'bank', is_system: 1, is_reconcilable: 1 },
  { code: '1030', name: 'Card Clearing & POS Terminal', name_ar: 'تسويات البطاقات ونقاط البيع', name_fr: 'Encaissements cartes', type: 'asset', subtype: 'bank', is_system: 1, is_reconcilable: 1 },
  { code: '1100', name: 'Accounts Receivable', name_ar: 'العملاء والذمم المدينة', name_fr: 'Clients', type: 'asset', subtype: 'receivable', is_system: 1, is_reconcilable: 1 },
  { code: '1150', name: 'Installment Portfolio Receivable', name_ar: 'ذمم عقود التقسيط', name_fr: 'Créances sur ventes à tempérament', type: 'asset', subtype: 'receivable', is_system: 1, is_reconcilable: 1 },
  { code: '1200', name: 'Merchandise Inventory', name_ar: 'مخزون البضائع', name_fr: 'Stocks de marchandises', type: 'asset', subtype: 'inventory', is_system: 1, is_reconcilable: 0 },
  { code: '1210', name: 'Raw Materials Inventory', name_ar: 'مخزون المواد الخام', name_fr: 'Stocks de matières premières', type: 'asset', subtype: 'inventory', is_system: 1, is_reconcilable: 0 },
  { code: '1220', name: 'Finished Goods Inventory', name_ar: 'مخزون الإنتاج التام', name_fr: 'Stocks de produits finis', type: 'asset', subtype: 'inventory', is_system: 1, is_reconcilable: 0 },
  { code: '1300', name: 'VAT Input Tax Recoverable', name_ar: 'ضريبة المدخلات القابلة للاسترداد', name_fr: 'TVA déductible', type: 'asset', subtype: 'tax', is_system: 1, is_reconcilable: 0 },
  { code: '1500', name: 'Property, Plant & Equipment', name_ar: 'الممتلكات والآلات والمعدات', name_fr: 'Immobilisations corporelles', type: 'asset', subtype: 'fixed_asset', is_system: 0, is_reconcilable: 0 },
  // Liabilities
  { code: '2010', name: 'Accounts Payable', name_ar: 'الموردون والذمم الدائنة', name_fr: 'Fournisseurs', type: 'liability', subtype: 'payable', is_system: 1, is_reconcilable: 1 },
  { code: '2100', name: 'VAT Output Tax Payable', name_ar: 'ضريبة القيمة المضافة المستحقة', name_fr: 'TVA collectée', type: 'liability', subtype: 'tax', is_system: 1, is_reconcilable: 0 },
  { code: '2200', name: 'Salaries & Wages Payable', name_ar: 'الرواتب والأجور المستحقة', name_fr: 'Salaires à payer', type: 'liability', subtype: 'payable', is_system: 1, is_reconcilable: 0 },
  { code: '2300', name: 'Deferred Financing Interest', name_ar: 'فوائد تمويل مؤجلة', name_fr: 'Intérêts financiers différés', type: 'liability', subtype: 'deferred', is_system: 1, is_reconcilable: 0 },
  // Equity
  { code: '3010', name: 'Share Capital', name_ar: 'رأس المال المدفوع', name_fr: 'Capital social', type: 'equity', subtype: 'equity', is_system: 1, is_reconcilable: 0 },
  { code: '3100', name: 'Retained Earnings', name_ar: 'الأرباح المبقاة', name_fr: 'Report à nouveau', type: 'equity', subtype: 'equity', is_system: 1, is_reconcilable: 0 },
  // Revenue
  { code: '4010', name: 'Sales Revenue', name_ar: 'إيرادات المبيعات', name_fr: 'Chiffre d’affaires ventes', type: 'revenue', subtype: 'operating', is_system: 1, is_reconcilable: 0 },
  { code: '4020', name: 'POS Retail Sales', name_ar: 'مبيعات نقاط البيع', name_fr: 'Ventes point de vente', type: 'revenue', subtype: 'operating', is_system: 1, is_reconcilable: 0 },
  { code: '4050', name: 'Sales Returns & Allowances', name_ar: 'مردودات ومسموحات المبيعات', name_fr: 'Retours sur ventes', type: 'revenue', subtype: 'contra', is_system: 1, is_reconcilable: 0 },
  { code: '4100', name: 'Financing Interest Income', name_ar: 'إيرادات فوائد التمويل والتقسيط', name_fr: 'Produits financiers', type: 'revenue', subtype: 'financial', is_system: 1, is_reconcilable: 0 },
  { code: '4110', name: 'Administrative Fee Income', name_ar: 'إيرادات الرسوم الإدارية', name_fr: 'Commissions et frais de dossier', type: 'revenue', subtype: 'financial', is_system: 1, is_reconcilable: 0 },
  // Expenses
  { code: '5010', name: 'Cost of Goods Sold', name_ar: 'تكلفة البضاعة المباعة', name_fr: 'Coût des marchandises vendues', type: 'expense', subtype: 'cogs', is_system: 1, is_reconcilable: 0 },
  { code: '5050', name: 'Manufacturing Labor & Overhead', name_ar: 'تكاليف التصنيع والأجور المباشرة', name_fr: 'Main-d’œuvre et frais généraux', type: 'expense', subtype: 'cogs', is_system: 1, is_reconcilable: 0 },
  { code: '5100', name: 'Inventory Adjustments & Shrinkage', name_ar: 'تسويات وفروقات المخزون', name_fr: 'Écarts d’inventaire', type: 'expense', subtype: 'operating', is_system: 1, is_reconcilable: 0 },
  { code: '5200', name: 'Salaries & Employee Benefits', name_ar: 'الرواتب ومزايا الموظفين', name_fr: 'Charges de personnel', type: 'expense', subtype: 'operating', is_system: 1, is_reconcilable: 0 },
  { code: '5300', name: 'Rent & Facilities', name_ar: 'الإيجارات والمرافق', name_fr: 'Loyers et charges locatives', type: 'expense', subtype: 'operating', is_system: 0, is_reconcilable: 0 },
  { code: '5400', name: 'Utilities & Communications', name_ar: 'الكهرباء والاتصالات', name_fr: 'Énergie et télécommunications', type: 'expense', subtype: 'operating', is_system: 0, is_reconcilable: 0 },
  { code: '5500', name: 'Logistics & Distribution', name_ar: 'الشحن والنقل والتوزيع', name_fr: 'Transport et logistique', type: 'expense', subtype: 'operating', is_system: 0, is_reconcilable: 0 },
];

export const DEFAULT_ROLES = [
  { code: 'super_admin', name: 'Super Administrator', description: 'Unrestricted access across all modules and companies.', permissions: ['*'] },
  { code: 'company_owner', name: 'Company Owner', description: 'Full executive and configuration access for the company.', permissions: ['*'] },
  {
    code: 'general_manager',
    name: 'General Manager',
    description: 'Operational and financial oversight across all branches.',
    permissions: ['dashboard:*', 'accounting:view', 'accounting:approve', 'accounting:export', 'inventory:*', 'sales:*', 'purchasing:*', 'hr:*', 'pos:*', 'manufacturing:*', 'installments:*', 'reports:*', 'settings:view'],
  },
  {
    code: 'branch_manager',
    name: 'Branch Manager',
    description: 'Manages operations, stock, sales, and staff within assigned branches.',
    permissions: ['dashboard:view', 'inventory:*', 'sales:*', 'purchasing:*', 'hr:view', 'hr:approve', 'pos:*', 'installments:view', 'installments:create', 'reports:view'],
  },
  {
    code: 'accountant',
    name: 'Accountant',
    description: 'Full double-entry accounting, journal posting, reconciliation, and financial reports.',
    permissions: ['dashboard:view', 'accounting:*', 'sales:view', 'purchasing:view', 'installments:view', 'hr:view', 'reports:*'],
  },
  {
    code: 'hr_manager',
    name: 'HR Manager',
    description: 'Manages employee profiles, leave requests, and payroll processing.',
    permissions: ['dashboard:view', 'hr:*', 'reports:view'],
  },
  {
    code: 'warehouse_manager',
    name: 'Warehouse Manager',
    description: 'Controls stock balances, transfers, adjustments, receipts, and lots.',
    permissions: ['dashboard:view', 'inventory:*', 'purchasing:view', 'purchasing:receive', 'manufacturing:view'],
  },
  {
    code: 'sales_manager',
    name: 'Sales Manager',
    description: 'Manages customers, quotations, sales orders, invoices, returns, and credit limits.',
    permissions: ['dashboard:view', 'sales:*', 'inventory:view', 'pos:view', 'installments:*', 'reports:view'],
  },
  {
    code: 'cashier',
    name: 'Cashier',
    description: 'Operates POS shifts, barcode checkout, and receipts.',
    permissions: ['pos:*', 'inventory:view'],
  },
  {
    code: 'purchasing_officer',
    name: 'Purchasing Officer',
    description: 'Creates supplier records, purchase requests, orders, and returns.',
    permissions: ['dashboard:view', 'purchasing:view', 'purchasing:create', 'purchasing:edit', 'inventory:view'],
  },
];

export const DEFAULT_SEQUENCES = [
  { doc_type: 'journal', prefix: 'JE-2026-', next_number: 1 },
  { doc_type: 'sales_invoice', prefix: 'INV-2026-', next_number: 1 },
  { doc_type: 'sales_return', prefix: 'SRT-2026-', next_number: 1 },
  { doc_type: 'sales_order', prefix: 'SO-2026-', next_number: 1 },
  { doc_type: 'sales_quote', prefix: 'QT-2026-', next_number: 1 },
  { doc_type: 'purchase_order', prefix: 'PO-2026-', next_number: 1 },
  { doc_type: 'purchase_return', prefix: 'PRT-2026-', next_number: 1 },
  { doc_type: 'purchase_request', prefix: 'PR-2026-', next_number: 1 },
  { doc_type: 'payment', prefix: 'PAY-2026-', next_number: 1 },
  { doc_type: 'pos_receipt', prefix: 'POS-2026-', next_number: 1 },
  { doc_type: 'transfer', prefix: 'TR-2026-', next_number: 1 },
  { doc_type: 'production', prefix: 'MO-2026-', next_number: 1 },
  { doc_type: 'installment', prefix: 'FIN-2026-', next_number: 1 },
  { doc_type: 'payroll', prefix: 'PRL-2026-', next_number: 1 },
];

export function nextDocNumber(companyId: string, docType: string): string {
  const row = db
    .prepare(`SELECT prefix, next_number, padding FROM document_sequences WHERE company_id = ? AND doc_type = ?`)
    .get(companyId, docType) as { prefix: string; next_number: number; padding: number } | undefined;

  if (!row) {
    const fallbackPrefix = `${docType.toUpperCase().slice(0, 3)}-2026-`;
    db.prepare(
      `INSERT INTO document_sequences (company_id, doc_type, prefix, next_number, padding) VALUES (?, ?, ?, 2, 4)`
    ).run(companyId, docType, fallbackPrefix);
    return `${fallbackPrefix}0001`;
  }

  db.prepare(
    `UPDATE document_sequences SET next_number = next_number + 1 WHERE company_id = ? AND doc_type = ?`
  ).run(companyId, docType);

  return `${row.prefix}${String(row.next_number).padStart(row.padding, '0')}`;
}

export function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

export function getAccountIdByCode(companyId: string, code: string): string {
  const row = db
    .prepare(`SELECT id FROM accounts WHERE company_id = ? AND code = ?`)
    .get(companyId, code) as { id: string } | undefined;
  if (!row) {
    throw new Error(`Required account code ${code} not found in Chart of Accounts`);
  }
  return row.id;
}

export function assertFiscalYearOpen(companyId: string, entryDate: string): void {
  const closedFy = db
    .prepare(
      `SELECT name FROM fiscal_years
       WHERE company_id = ? AND status = 'closed' AND ? BETWEEN start_date AND end_date`
    )
    .get(companyId, entryDate) as { name: string } | undefined;
  if (closedFy) {
    throw new Error(`Fiscal year ${closedFy.name} is closed for entry date ${entryDate}.`);
  }
}

export function getWarehouseUnitCost(
  companyId: string,
  warehouseId: string,
  productId: string,
  fallbackCost: number
): number {
  const bal = db
    .prepare(`SELECT avg_cost, quantity FROM stock_balances WHERE company_id = ? AND warehouse_id = ? AND product_id = ?`)
    .get(companyId, warehouseId, productId) as { avg_cost: number; quantity: number } | undefined;
  if (bal && bal.avg_cost > 0) return round2(bal.avg_cost);
  return round2(fallbackCost || 0);
}

export interface JournalLineInput {
  accountId?: string;
  accountCode?: string;
  costCenterId?: string | null;
  partyType?: 'customer' | 'supplier' | 'employee' | null;
  partyId?: string | null;
  description?: string;
  debit: number;
  credit: number;
}

export interface CreateJournalInput {
  companyId: string;
  branchId: string;
  entryDate: string;
  reference?: string;
  description: string;
  sourceModule?: string;
  sourceId?: string | null;
  status?: 'draft' | 'posted';
  createdBy?: string | null;
  reversalOfId?: string | null;
  lines: JournalLineInput[];
}

export function createJournalEntry(input: CreateJournalInput): { id: string; entry_number: string } {
  if (!input.lines || input.lines.length < 2) {
    throw new Error('A journal entry must contain at least two lines.');
  }

  let totalDebit = 0;
  let totalCredit = 0;
  const resolvedLines = input.lines
    .filter((l) => round2(l.debit) > 0 || round2(l.credit) > 0)
    .map((l) => {
      const debit = round2(l.debit);
      const credit = round2(l.credit);
      if (debit < 0 || credit < 0) throw new Error('Debit and credit amounts must be non-negative.');
      if (debit > 0 && credit > 0) throw new Error('A journal line cannot have both debit and credit values.');
      totalDebit = round2(totalDebit + debit);
      totalCredit = round2(totalCredit + credit);

      let accountId = l.accountId;
      if (!accountId && l.accountCode) {
        accountId = getAccountIdByCode(input.companyId, l.accountCode);
      }
      if (!accountId) throw new Error('Each journal line requires a valid account.');

      const accExists = db
        .prepare(`SELECT id FROM accounts WHERE id = ? AND company_id = ?`)
        .get(accountId, input.companyId);
      if (!accExists) throw new Error('Referenced account does not belong to this company.');

      if (l.costCenterId) {
        const ccExists = db
          .prepare(`SELECT id FROM cost_centers WHERE id = ? AND company_id = ?`)
          .get(l.costCenterId, input.companyId);
        if (!ccExists) throw new Error('Referenced cost center does not belong to this company.');
      }

      return {
        accountId,
        costCenterId: l.costCenterId || null,
        partyType: l.partyType || null,
        partyId: l.partyId || null,
        description: l.description || input.description,
        debit,
        credit,
      };
    });

  if (resolvedLines.length < 2) {
    throw new Error('A journal entry must contain at least two non-zero lines.');
  }

  if (Math.abs(totalDebit - totalCredit) >= 0.005) {
    throw new Error(`Journal entry is out of balance (Debit: ${totalDebit.toFixed(2)}, Credit: ${totalCredit.toFixed(2)}).`);
  }

  assertFiscalYearOpen(input.companyId, input.entryDate);

  const status = input.status === 'draft' ? 'draft' : 'posted';
  const id = newId('je');
  const entryNumber = nextDocNumber(input.companyId, 'journal');
  const postedAt = status === 'posted' ? new Date().toISOString() : null;

  db.prepare(
    `INSERT INTO journal_entries
      (id, company_id, branch_id, entry_number, entry_date, reference, description,
       source_module, source_id, status, reversal_of_id, total_debit, total_credit,
       created_by, posted_by, posted_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    input.companyId,
    input.branchId,
    entryNumber,
    input.entryDate,
    input.reference || '',
    input.description,
    input.sourceModule || 'manual',
    input.sourceId || null,
    status,
    input.reversalOfId || null,
    totalDebit,
    totalCredit,
    input.createdBy || null,
    status === 'posted' ? input.createdBy || null : null,
    postedAt
  );

  const insertLine = db.prepare(
    `INSERT INTO journal_lines
      (id, journal_entry_id, company_id, account_id, cost_center_id, party_type, party_id, description, debit, credit)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  for (const line of resolvedLines) {
    insertLine.run(
      newId('jl'),
      id,
      input.companyId,
      line.accountId,
      line.costCenterId,
      line.partyType,
      line.partyId,
      line.description,
      line.debit,
      line.credit
    );
  }

  return { id, entry_number: entryNumber };
}

export function reverseJournalEntry(companyId: string, entryId: string, userId: string): { id: string; entry_number: string } {
  const original = db
    .prepare(`SELECT * FROM journal_entries WHERE id = ? AND company_id = ?`)
    .get(entryId, companyId) as {
    id: string;
    branch_id: string;
    entry_number: string;
    description: string;
    status: string;
    reversed_by_id: string | null;
  } | undefined;

  if (!original) throw new Error('Journal entry not found.');
  if (original.status !== 'posted') throw new Error('Only posted journal entries can be reversed.');
  if (original.reversed_by_id) throw new Error('Journal entry has already been reversed.');

  const lines = db
    .prepare(`SELECT * FROM journal_lines WHERE journal_entry_id = ? AND company_id = ?`)
    .all(entryId, companyId) as Array<{
    account_id: string;
    cost_center_id: string | null;
    party_type: 'customer' | 'supplier' | 'employee' | null;
    party_id: string | null;
    description: string;
    debit: number;
    credit: number;
  }>;

  const today = new Date().toISOString().slice(0, 10);
  const reversal = createJournalEntry({
    companyId,
    branchId: original.branch_id,
    entryDate: today,
    reference: `REV-${original.entry_number}`,
    description: `Reversal of ${original.entry_number}: ${original.description}`,
    sourceModule: 'reversal',
    sourceId: original.id,
    status: 'posted',
    createdBy: userId,
    reversalOfId: original.id,
    lines: lines.map((l) => ({
      accountId: l.account_id,
      costCenterId: l.cost_center_id,
      partyType: l.party_type,
      partyId: l.party_id,
      description: `Reversal: ${l.description}`,
      debit: l.credit,
      credit: l.debit,
    })),
  });

  db.prepare(`UPDATE journal_entries SET status = 'reversed', reversed_by_id = ? WHERE id = ?`).run(
    reversal.id,
    original.id
  );

  return reversal;
}

export function adjustStockBalance(params: {
  companyId: string;
  branchId: string;
  warehouseId: string;
  productId: string;
  movementType: 'receipt' | 'issue' | 'transfer_in' | 'transfer_out' | 'adjustment' | 'production_in' | 'production_out' | 'return' | 'damage';
  deltaQty: number;
  unitCost?: number;
  lotNumber?: string | null;
  expiryDate?: string | null;
  reference?: string;
  sourceModule?: string;
  sourceId?: string | null;
  notes?: string;
  createdBy?: string | null;
}): void {
  const existing = db
    .prepare(`SELECT quantity, avg_cost FROM stock_balances WHERE company_id = ? AND product_id = ? AND warehouse_id = ?`)
    .get(params.companyId, params.productId, params.warehouseId) as { quantity: number; avg_cost: number } | undefined;

  const product = db
    .prepare(`SELECT name, cost_price, reorder_point FROM products WHERE id = ? AND company_id = ?`)
    .get(params.productId, params.companyId) as { name: string; cost_price: number; reorder_point: number } | undefined;

  const currentQty = existing?.quantity ?? 0;
  const currentAvg = existing?.avg_cost ?? product?.cost_price ?? 0;
  const cost = params.unitCost !== undefined ? params.unitCost : currentAvg;
  const newQty = round2(currentQty + params.deltaQty);

  if (params.deltaQty < 0 && newQty < -0.0001) {
    const { allowNegativeStock } = getCompanyPolicies(params.companyId);
    if (!allowNegativeStock) {
      throw new Error(
        `Insufficient stock for ${product?.name || 'product'}: available ${currentQty}, requested ${Math.abs(params.deltaQty)}.`
      );
    }
  }

  let newAvg = currentAvg;
  if (params.deltaQty > 0 && newQty > 0) {
    const baseQty = Math.max(currentQty, 0);
    newAvg = round2(((baseQty * currentAvg) + (params.deltaQty * cost)) / (baseQty + params.deltaQty));
  }

  if (existing) {
    db.prepare(
      `UPDATE stock_balances SET quantity = ?, avg_cost = ?, updated_at = datetime('now')
       WHERE company_id = ? AND product_id = ? AND warehouse_id = ?`
    ).run(newQty, newAvg, params.companyId, params.productId, params.warehouseId);
  } else {
    db.prepare(
      `INSERT INTO stock_balances (company_id, product_id, warehouse_id, quantity, avg_cost)
       VALUES (?, ?, ?, ?, ?)`
    ).run(params.companyId, params.productId, params.warehouseId, newQty, newAvg);
  }

  db.prepare(
    `INSERT INTO stock_movements
      (id, company_id, branch_id, warehouse_id, product_id, movement_type, quantity, unit_cost,
       lot_number, reference, source_module, source_id, notes, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    newId('sm'),
    params.companyId,
    params.branchId,
    params.warehouseId,
    params.productId,
    params.movementType,
    params.deltaQty,
    cost,
    params.lotNumber || null,
    params.reference || '',
    params.sourceModule || 'inventory',
    params.sourceId || null,
    params.notes || '',
    params.createdBy || null
  );

  if (params.lotNumber && params.deltaQty > 0) {
    const existingLot = db
      .prepare(`SELECT id FROM stock_lots WHERE company_id = ? AND product_id = ? AND warehouse_id = ? AND lot_number = ?`)
      .get(params.companyId, params.productId, params.warehouseId, params.lotNumber) as { id: string } | undefined;
    if (existingLot) {
      db.prepare(`UPDATE stock_lots SET quantity = quantity + ?, status = 'available' WHERE id = ?`).run(params.deltaQty, existingLot.id);
    } else {
      db.prepare(
        `INSERT INTO stock_lots (id, company_id, product_id, warehouse_id, lot_number, expiry_date, quantity, unit_cost, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'available')`
      ).run(newId('lot'), params.companyId, params.productId, params.warehouseId, params.lotNumber, params.expiryDate || null, params.deltaQty, cost);
    }
  } else if (params.lotNumber && params.deltaQty < 0) {
    db.prepare(
      `UPDATE stock_lots SET quantity = MAX(0, quantity + ?), status = CASE WHEN quantity + ? <= 0 THEN 'sold' ELSE status END
       WHERE company_id = ? AND product_id = ? AND warehouse_id = ? AND lot_number = ?`
    ).run(params.deltaQty, params.deltaQty, params.companyId, params.productId, params.warehouseId, params.lotNumber);
  }

  if (product && params.deltaQty < 0 && newQty <= product.reorder_point && currentQty > product.reorder_point) {
    createNotification({
      companyId: params.companyId,
      branchId: params.branchId,
      category: 'low_stock',
      title: `Low Stock: ${product.name}`,
      message: `Remaining quantity (${newQty}) reached the reorder point (${product.reorder_point}).`,
      severity: newQty <= 0 ? 'critical' : 'warning',
      linkModule: 'inventory',
    });
  }
}

export function logAudit(params: {
  companyId: string;
  branchId?: string | null;
  userId?: string | null;
  userName?: string;
  module: string;
  action: string;
  entityType: string;
  entityId?: string | null;
  summary: string;
}): void {
  db.prepare(
    `INSERT INTO audit_logs (id, company_id, branch_id, user_id, user_name, module, action, entity_type, entity_id, summary)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    newId('aud'),
    params.companyId,
    params.branchId || null,
    params.userId || null,
    params.userName || 'System',
    params.module,
    params.action,
    params.entityType,
    params.entityId || null,
    params.summary
  );
}

export function createNotification(params: {
  companyId: string;
  branchId?: string | null;
  userId?: string | null;
  category: string;
  title: string;
  message: string;
  severity?: 'info' | 'warning' | 'critical';
  linkModule?: string;
}): void {
  db.prepare(
    `INSERT INTO notifications (id, company_id, branch_id, user_id, category, title, message, severity, link_module)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    newId('ntf'),
    params.companyId,
    params.branchId || null,
    params.userId || null,
    params.category,
    params.title,
    params.message,
    params.severity || 'info',
    params.linkModule || null
  );
}

export function computeTrialBalance(auth: AuthContext, fromDate?: string, toDate?: string) {
  const bf = branchFilterSql(auth, 'je.branch_id');
  const dateParams: string[] = [];
  let dateClause = '';
  if (fromDate) {
    dateClause += ` AND je.entry_date >= ?`;
    dateParams.push(fromDate);
  }
  if (toDate) {
    dateClause += ` AND je.entry_date <= ?`;
    dateParams.push(toDate);
  }

  const rows = db
    .prepare(
      `SELECT a.id, a.code, a.name, a.name_ar, a.name_fr, a.type, a.subtype,
              COALESCE(SUM(CASE WHEN je.status IN ('posted','reversed') THEN jl.debit ELSE 0 END), 0) AS total_debit,
              COALESCE(SUM(CASE WHEN je.status IN ('posted','reversed') THEN jl.credit ELSE 0 END), 0) AS total_credit
       FROM accounts a
       LEFT JOIN journal_lines jl ON jl.account_id = a.id AND jl.company_id = a.company_id
       LEFT JOIN journal_entries je ON je.id = jl.journal_entry_id AND je.company_id = a.company_id ${bf.clause} ${dateClause}
       WHERE a.company_id = ?
       GROUP BY a.id
       ORDER BY a.code ASC`
    )
    .all(...bf.params, ...dateParams, auth.companyId) as Array<{
    id: string;
    code: string;
    name: string;
    name_ar: string;
    name_fr: string;
    type: 'asset' | 'liability' | 'equity' | 'revenue' | 'expense';
    subtype: string;
    total_debit: number;
    total_credit: number;
  }>;

  const formatted = rows.map((r) => {
    const debit = round2(r.total_debit);
    const credit = round2(r.total_credit);
    const net = round2(debit - credit);
    return {
      ...r,
      total_debit: debit,
      total_credit: credit,
      debit_balance: net > 0 ? net : 0,
      credit_balance: net < 0 ? Math.abs(net) : 0,
      balance: r.type === 'asset' || r.type === 'expense' ? net : round2(credit - debit),
    };
  });

  const totals = formatted.reduce(
    (acc, r) => ({
      total_debit: round2(acc.total_debit + r.total_debit),
      total_credit: round2(acc.total_credit + r.total_credit),
      debit_balance: round2(acc.debit_balance + r.debit_balance),
      credit_balance: round2(acc.credit_balance + r.credit_balance),
    }),
    { total_debit: 0, total_credit: 0, debit_balance: 0, credit_balance: 0 }
  );

  const balanced = Math.abs(totals.total_debit - totals.total_credit) < 0.01;
  return {
    rows: formatted,
    totals,
    totalDebit: totals.total_debit,
    totalCredit: totals.total_credit,
    balanced,
  };
}

export function bootstrapCompanyDefaults(companyId: string, currency: string, enabledModules: string[]): Record<string, string> {
  const insMod = db.prepare(`INSERT OR REPLACE INTO company_modules (company_id, module_key, enabled) VALUES (?, ?, 1)`);
  const mandatory = new Set(['dashboard', 'admin', 'settings', ...enabledModules]);
  for (const mod of mandatory) {
    insMod.run(companyId, mod);
  }

  const insAcc = db.prepare(
    `INSERT OR IGNORE INTO accounts (id, company_id, code, name, name_ar, name_fr, type, subtype, is_system, is_reconcilable, currency)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  for (const acc of DEFAULT_ACCOUNTS) {
    insAcc.run(newId('acc'), companyId, acc.code, acc.name, acc.name_ar, acc.name_fr, acc.type, acc.subtype, acc.is_system, acc.is_reconcilable, currency);
  }

  const insSeq = db.prepare(
    `INSERT OR IGNORE INTO document_sequences (company_id, doc_type, prefix, next_number, padding) VALUES (?, ?, ?, ?, 4)`
  );
  for (const seq of DEFAULT_SEQUENCES) {
    insSeq.run(companyId, seq.doc_type, seq.prefix, seq.next_number);
  }

  db.prepare(
    `INSERT OR IGNORE INTO fiscal_years (id, company_id, name, start_date, end_date, status)
     VALUES (?, ?, 'FY 2026', '2026-01-01', '2026-12-31', 'open')`
  ).run(newId('fy'), companyId);

  const roleMap: Record<string, string> = {};
  const insRole = db.prepare(
    `INSERT OR IGNORE INTO roles (id, company_id, code, name, description, is_system, permissions_json)
     VALUES (?, ?, ?, ?, ?, 1, ?)`
  );
  for (const role of DEFAULT_ROLES) {
    const existing = db
      .prepare(`SELECT id FROM roles WHERE company_id = ? AND code = ?`)
      .get(companyId, role.code) as { id: string } | undefined;
    if (existing) {
      roleMap[role.code] = existing.id;
    } else {
      const rid = newId('rol');
      insRole.run(rid, companyId, role.code, role.name, role.description, JSON.stringify(role.permissions));
      roleMap[role.code] = rid;
    }
  }
  return roleMap;
}
