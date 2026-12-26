import { Router } from 'express';
import { db } from '../db.ts';
import {
  assertFiscalYearOpen,
  computeTrialBalance,
  createJournalEntry,
  logAudit,
  nextDocNumber,
  reverseJournalEntry,
  round2,
} from '../accounting.ts';
import { assertBranchAccess, branchFilterSql, newId, requireAuth, requirePermission } from '../security.ts';

export const financeRouter = Router();
financeRouter.use(requireAuth);

financeRouter.get('/accounts', requirePermission('accounting:view'), (req, res) => {
  const tb = computeTrialBalance(req.auth!);
  const meta = db.prepare(`SELECT id, is_system, is_reconcilable, currency, status FROM accounts WHERE company_id = ?`).all(req.auth!.companyId) as Array<{ id: string; is_system: number; is_reconcilable: number; currency: string; status: string }>;
  const metaMap = new Map(meta.map((m) => [m.id, m]));
  res.json(tb.rows.map((r) => ({ ...r, ...metaMap.get(r.id) })));
});

financeRouter.post('/accounts', requirePermission('accounting:create'), (req, res) => {
  const { code, name, name_ar = '', name_fr = '', type, subtype = 'general', is_reconcilable = false } = req.body || {};
  if (!code || !name || !['asset', 'liability', 'equity', 'revenue', 'expense'].includes(type)) {
    res.status(400).json({ error: 'Valid code, name, and account type are required.' });
    return;
  }
  const comp = db.prepare(`SELECT currency FROM companies WHERE id = ?`).get(req.auth!.companyId) as { currency: string };
  const id = newId('acc');
  try {
    db.prepare(`INSERT INTO accounts (id, company_id, code, name, name_ar, name_fr, type, subtype, is_system, is_reconcilable, currency) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`).run(
      id, req.auth!.companyId, String(code).trim(), String(name).trim(), name_ar, name_fr, type, subtype, is_reconcilable ? 1 : 0, comp.currency
    );
    logAudit({ companyId: req.auth!.companyId, userId: req.auth!.user.id, userName: req.auth!.user.full_name, module: 'accounting', action: 'create', entityType: 'account', entityId: id, summary: `Added account ${code} — ${name}.` });
    res.status(201).json({ id });
  } catch { res.status(409).json({ error: 'Account code already exists.' }); }
});

financeRouter.get('/journal-entries', requirePermission('accounting:view'), (req, res) => {
  const bf = branchFilterSql(req.auth!, 'je.branch_id');
  const entries = db.prepare(`SELECT je.*, b.name AS branch_name, u.full_name AS created_by_name FROM journal_entries je JOIN branches b ON b.id = je.branch_id LEFT JOIN users u ON u.id = je.created_by WHERE je.company_id = ? ${bf.clause} ORDER BY je.entry_date DESC, je.created_at DESC LIMIT 200`).all(req.auth!.companyId, ...bf.params) as Array<Record<string, unknown> & { id: string }>;
  const linesStmt = db.prepare(`SELECT jl.*, a.code AS account_code, a.name AS account_name, cc.code AS cost_center_code FROM journal_lines jl JOIN accounts a ON a.id = jl.account_id LEFT JOIN cost_centers cc ON cc.id = jl.cost_center_id WHERE jl.journal_entry_id = ? AND jl.company_id = ?`);
  res.json(entries.map((e) => ({ ...e, lines: linesStmt.all(e.id, req.auth!.companyId) })));
});

financeRouter.post('/journal-entries', requirePermission('accounting:create'), (req, res) => {
  const { branchId, entryDate, reference = '', description, status = 'posted', lines } = req.body || {};
  if (!branchId || !entryDate || !description || !Array.isArray(lines)) {
    res.status(400).json({ error: 'Branch, date, description, and journal lines are required.' });
    return;
  }
  if (!assertBranchAccess(req.auth!, branchId)) { res.status(403).json({ error: 'Access denied to selected branch.' }); return; }
  try {
    const created = db.transaction(() => {
      const je = createJournalEntry({ companyId: req.auth!.companyId, branchId, entryDate, reference, description, sourceModule: 'manual', status: status === 'draft' ? 'draft' : 'posted', createdBy: req.auth!.user.id, lines });
      logAudit({ companyId: req.auth!.companyId, branchId, userId: req.auth!.user.id, userName: req.auth!.user.full_name, module: 'accounting', action: status === 'draft' ? 'draft' : 'post', entityType: 'journal_entry', entityId: je.id, summary: `Created journal entry ${je.entry_number}: ${description}` });
      return je;
    })();
    res.status(201).json(created);
  } catch (err) { res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to create journal entry.' }); }
});

financeRouter.post('/journal-entries/:id/post', requirePermission('accounting:post'), (req, res) => {
  const entry = db.prepare(`SELECT * FROM journal_entries WHERE id = ? AND company_id = ?`).get(req.params.id, req.auth!.companyId) as { id: string; branch_id: string; entry_number: string; entry_date: string; status: string; total_debit: number; total_credit: number } | undefined;
  if (!entry || entry.status !== 'draft') { res.status(400).json({ error: 'Only draft entries can be posted.' }); return; }
  if (!assertBranchAccess(req.auth!, entry.branch_id)) { res.status(403).json({ error: 'Access denied to entry branch.' }); return; }
  if (Math.abs(entry.total_debit - entry.total_credit) >= 0.005) { res.status(400).json({ error: 'Entry is not balanced.' }); return; }
  try {
    assertFiscalYearOpen(req.auth!.companyId, entry.entry_date);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Fiscal year is closed.' });
    return;
  }
  db.prepare(`UPDATE journal_entries SET status = 'posted', posted_by = ?, posted_at = datetime('now') WHERE id = ?`).run(req.auth!.user.id, entry.id);
  logAudit({ companyId: req.auth!.companyId, branchId: entry.branch_id, userId: req.auth!.user.id, userName: req.auth!.user.full_name, module: 'accounting', action: 'post', entityType: 'journal_entry', entityId: entry.id, summary: `Posted journal entry ${entry.entry_number}.` });
  res.json({ ok: true });
});

financeRouter.post('/journal-entries/:id/reverse', requirePermission('accounting:post'), (req, res) => {
  try {
    const rev = db.transaction(() => {
      const r = reverseJournalEntry(req.auth!.companyId, req.params.id, req.auth!.user.id);
      logAudit({ companyId: req.auth!.companyId, userId: req.auth!.user.id, userName: req.auth!.user.full_name, module: 'accounting', action: 'reverse', entityType: 'journal_entry', entityId: r.id, summary: `Reversed journal entry with ${r.entry_number}.` });
      return r;
    })();
    res.json(rev);
  } catch (err) { res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to reverse entry.' }); }
});

financeRouter.get('/ledger', requirePermission('accounting:view'), (req, res) => {
  const accountId = typeof req.query.accountId === 'string' ? req.query.accountId : '';
  const bf = branchFilterSql(req.auth!, 'je.branch_id');
  const params: unknown[] = [req.auth!.companyId, ...bf.params];
  let extra = '';
  if (accountId) { extra += ` AND jl.account_id = ?`; params.push(accountId); }
  const rows = db.prepare(`SELECT jl.id, jl.debit, jl.credit, jl.description, jl.reconciled, je.entry_number, je.entry_date, je.reference, je.source_module, a.code AS account_code, a.name AS account_name, a.type AS account_type, b.name AS branch_name FROM journal_lines jl JOIN journal_entries je ON je.id = jl.journal_entry_id JOIN accounts a ON a.id = jl.account_id JOIN branches b ON b.id = je.branch_id WHERE je.company_id = ? AND je.status IN ('posted','reversed') ${bf.clause} ${extra} ORDER BY je.entry_date ASC, je.created_at ASC LIMIT 500`).all(...params) as Array<{ id: string; debit: number; credit: number; account_type: string } & Record<string, unknown>>;
  let running = 0;
  res.json(rows.map((r) => {
    running = round2(running + (r.account_type === 'asset' || r.account_type === 'expense' ? r.debit - r.credit : r.credit - r.debit));
    return { ...r, running_balance: running };
  }));
});

financeRouter.patch('/ledger/:lineId/reconcile', requirePermission('accounting:post'), (req, res) => {
  const line = db.prepare(`SELECT jl.id, je.status FROM journal_lines jl JOIN journal_entries je ON je.id = jl.journal_entry_id WHERE jl.id = ? AND jl.company_id = ?`).get(req.params.lineId, req.auth!.companyId) as { id: string; status: string } | undefined;
  if (!line || line.status === 'draft') { res.status(404).json({ error: 'Posted ledger line not found.' }); return; }
  db.prepare(`UPDATE journal_lines SET reconciled = ? WHERE id = ? AND company_id = ?`).run(req.body?.reconciled ? 1 : 0, req.params.lineId, req.auth!.companyId);
  res.json({ ok: true });
});

financeRouter.get('/statements/trial-balance', requirePermission('accounting:view'), (req, res) => {
  res.json(computeTrialBalance(req.auth!));
});

financeRouter.get('/statements/income', requirePermission('accounting:view'), (req, res) => {
  const tb = computeTrialBalance(req.auth!);
  const revenues = tb.rows.filter((r) => r.type === 'revenue' && (r.total_debit !== 0 || r.total_credit !== 0));
  const cogs = tb.rows.filter((r) => r.type === 'expense' && r.subtype === 'cogs' && (r.total_debit !== 0 || r.total_credit !== 0));
  const operatingExpenses = tb.rows.filter((r) => r.type === 'expense' && r.subtype !== 'cogs' && (r.total_debit !== 0 || r.total_credit !== 0));
  const totalRevenue = round2(revenues.reduce((s, r) => s + r.balance, 0));
  const totalCogs = round2(cogs.reduce((s, r) => s + r.balance, 0));
  const grossProfit = round2(totalRevenue - totalCogs);
  const totalOpex = round2(operatingExpenses.reduce((s, r) => s + r.balance, 0));
  res.json({ revenues, cogs, operatingExpenses, totalRevenue, totalCogs, grossProfit, totalOpex, netIncome: round2(grossProfit - totalOpex) });
});

financeRouter.get('/statements/balance-sheet', requirePermission('accounting:view'), (req, res) => {
  const tb = computeTrialBalance(req.auth!);
  const assets = tb.rows.filter((r) => r.type === 'asset' && r.balance !== 0);
  const liabilities = tb.rows.filter((r) => r.type === 'liability' && r.balance !== 0);
  const equity = tb.rows.filter((r) => r.type === 'equity' && r.balance !== 0);
  const netIncome = round2(tb.rows.filter((r) => r.type === 'revenue').reduce((s, r) => s + r.balance, 0) - tb.rows.filter((r) => r.type === 'expense').reduce((s, r) => s + r.balance, 0));
  const totalAssets = round2(assets.reduce((s, r) => s + r.balance, 0));
  const totalLiabilities = round2(liabilities.reduce((s, r) => s + r.balance, 0));
  const totalEquity = round2(equity.reduce((s, r) => s + r.balance, 0) + netIncome);
  res.json({ assets, liabilities, equity, currentPeriodEarnings: netIncome, totalAssets, totalLiabilities, totalEquity, totalLiabilitiesAndEquity: round2(totalLiabilities + totalEquity) });
});

financeRouter.get('/statements/cash-flow', requirePermission('accounting:view'), (req, res) => {
  const bf = branchFilterSql(req.auth!, 'je.branch_id');
  const rows = db
    .prepare(
      `SELECT je.source_module, SUM(jl.debit - jl.credit) AS net_cash
       FROM journal_lines jl
       JOIN journal_entries je ON je.id = jl.journal_entry_id
       JOIN accounts a ON a.id = jl.account_id
       WHERE je.company_id = ? AND je.status IN ('posted','reversed')
         AND a.code IN ('1010','1020','1030') ${bf.clause}
       GROUP BY je.source_module`
    )
    .all(req.auth!.companyId, ...bf.params) as Array<{ source_module: string; net_cash: number }>;

  const operatingModules = new Set(['sales', 'purchasing', 'payment', 'pos', 'payroll', 'installments', 'manual', 'reversal', 'sales_return', 'purchase_return']);
  const financingModules = new Set(['opening']);
  const operating = rows.filter((r) => operatingModules.has(r.source_module)).map((r) => ({ label: r.source_module, amount: round2(r.net_cash) }));
  const financing = rows.filter((r) => financingModules.has(r.source_module)).map((r) => ({ label: r.source_module, amount: round2(r.net_cash) }));
  const totalOperating = round2(operating.reduce((s, r) => s + r.amount, 0));
  const totalFinancing = round2(financing.reduce((s, r) => s + r.amount, 0));
  res.json({ operating, financing, totalOperating, totalFinancing, netCashChange: round2(totalOperating + totalFinancing) });
});

financeRouter.get('/fiscal-years', requirePermission('accounting:view'), (req, res) => {
  res.json(db.prepare(`SELECT * FROM fiscal_years WHERE company_id = ? ORDER BY start_date DESC`).all(req.auth!.companyId));
});

financeRouter.patch('/fiscal-years/:id', requirePermission('accounting:post'), (req, res) => {
  const fy = db.prepare(`SELECT id, name, status FROM fiscal_years WHERE id = ? AND company_id = ?`).get(req.params.id, req.auth!.companyId) as { id: string; name: string; status: string } | undefined;
  if (!fy) { res.status(404).json({ error: 'Fiscal year not found.' }); return; }
  const nextStatus = req.body?.status === 'closed' ? 'closed' : 'open';
  db.prepare(`UPDATE fiscal_years SET status = ? WHERE id = ? AND company_id = ?`).run(nextStatus, req.params.id, req.auth!.companyId);
  logAudit({ companyId: req.auth!.companyId, userId: req.auth!.user.id, userName: req.auth!.user.full_name, module: 'accounting', action: nextStatus === 'closed' ? 'close_fy' : 'reopen_fy', entityType: 'fiscal_year', entityId: fy.id, summary: `${nextStatus === 'closed' ? 'Closed' : 'Reopened'} fiscal year ${fy.name}.` });
  res.json({ ok: true });
});

financeRouter.post('/fiscal-years/:id/close', requirePermission('accounting:post'), (req, res) => {
  const fy = db.prepare(`SELECT * FROM fiscal_years WHERE id = ? AND company_id = ?`).get(req.params.id, req.auth!.companyId) as { id: string; name: string; start_date: string; end_date: string; status: string } | undefined;
  if (!fy) { res.status(404).json({ error: 'Fiscal year not found.' }); return; }
  if (fy.status === 'closed') { res.status(400).json({ error: 'Fiscal year is already closed.' }); return; }
  const mainBranch = db.prepare(`SELECT id FROM branches WHERE company_id = ? ORDER BY is_main DESC, code ASC LIMIT 1`).get(req.auth!.companyId) as { id: string } | undefined;
  if (!mainBranch) { res.status(400).json({ error: 'No branch found for closing entry.' }); return; }

  try {
    const result = db.transaction(() => {
      const tb = computeTrialBalance({ ...req.auth!, selectedBranchId: null, branchScopeIds: null }, fy.start_date, fy.end_date);
      const closingLines: Array<{ accountCode: string; debit: number; credit: number; description?: string }> = [];
      let netToRetained = 0;

      for (const row of tb.rows) {
        if (row.type === 'revenue' && Math.abs(row.balance) >= 0.01) {
          // Zero out revenue (normal credit balance -> debit to close, contra revenue normal debit -> credit to close)
          if (row.balance > 0) {
            closingLines.push({ accountCode: row.code, debit: round2(row.balance), credit: 0, description: `Close ${row.name}` });
            netToRetained = round2(netToRetained + row.balance);
          } else {
            closingLines.push({ accountCode: row.code, debit: 0, credit: round2(Math.abs(row.balance)), description: `Close ${row.name}` });
            netToRetained = round2(netToRetained + row.balance);
          }
        } else if (row.type === 'expense' && Math.abs(row.balance) >= 0.01) {
          // Zero out expense (normal debit balance -> credit to close)
          if (row.balance > 0) {
            closingLines.push({ accountCode: row.code, debit: 0, credit: round2(row.balance), description: `Close ${row.name}` });
            netToRetained = round2(netToRetained - row.balance);
          } else {
            closingLines.push({ accountCode: row.code, debit: round2(Math.abs(row.balance)), credit: 0, description: `Close ${row.name}` });
            netToRetained = round2(netToRetained - row.balance);
          }
        }
      }

      let closingEntryNumber: string | null = null;
      if (closingLines.length > 0 && Math.abs(netToRetained) >= 0.01) {
        if (netToRetained > 0) {
          closingLines.push({ accountCode: '3100', debit: 0, credit: round2(netToRetained), description: `Net profit transferred to Retained Earnings (${fy.name})` });
        } else {
          closingLines.push({ accountCode: '3100', debit: round2(Math.abs(netToRetained)), credit: 0, description: `Net loss transferred to Retained Earnings (${fy.name})` });
        }
        const je = createJournalEntry({
          companyId: req.auth!.companyId,
          branchId: mainBranch.id,
          entryDate: fy.end_date,
          reference: `CLOSE-${fy.name.replace(/\s+/g, '-')}`,
          description: `Fiscal Year Closing Entry — ${fy.name}`,
          sourceModule: 'closing',
          sourceId: fy.id,
          createdBy: req.auth!.user.id,
          lines: closingLines,
        });
        closingEntryNumber = je.entry_number;
      }

      db.prepare(`UPDATE fiscal_years SET status = 'closed' WHERE id = ? AND company_id = ?`).run(fy.id, req.auth!.companyId);
      logAudit({ companyId: req.auth!.companyId, branchId: mainBranch.id, userId: req.auth!.user.id, userName: req.auth!.user.full_name, module: 'accounting', action: 'close_fy', entityType: 'fiscal_year', entityId: fy.id, summary: `Closed ${fy.name} with net ${netToRetained.toFixed(2)} transferred to Retained Earnings.` });
      return { ok: true, netIncome: netToRetained, closing_entry_number: closingEntryNumber };
    })();
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to close fiscal year.' });
  }
});

financeRouter.get('/payments', requirePermission('accounting:view'), (req, res) => {
  const bf = branchFilterSql(req.auth!, 'p.branch_id');
  res.json(db.prepare(`SELECT p.*, b.name AS branch_name, CASE WHEN p.party_type = 'customer' THEN (SELECT name FROM customers WHERE id = p.party_id) WHEN p.party_type = 'supplier' THEN (SELECT name FROM suppliers WHERE id = p.party_id) ELSE 'Employee' END AS party_name FROM payments p JOIN branches b ON b.id = p.branch_id WHERE p.company_id = ? ${bf.clause} ORDER BY p.payment_date DESC, p.created_at DESC LIMIT 150`).all(req.auth!.companyId, ...bf.params));
});

financeRouter.post('/payments', requirePermission('accounting:create'), (req, res) => {
  const { branchId, paymentType, partyType, partyId, paymentDate, amount, method = 'bank', reference = '', sourceDocId = null } = req.body || {};
  const amt = round2(Number(amount));
  if (!branchId || !partyId || !paymentDate || !(amt > 0) || !['inbound', 'outbound'].includes(paymentType) || !['customer', 'supplier'].includes(partyType)) {
    res.status(400).json({ error: 'Valid payment parameters are required.' });
    return;
  }
  if ((partyType === 'customer' && paymentType !== 'inbound') || (partyType === 'supplier' && paymentType !== 'outbound')) {
    res.status(400).json({ error: 'Payment direction must match party type (customer=inbound, supplier=outbound).' });
    return;
  }
  if (!assertBranchAccess(req.auth!, branchId)) { res.status(403).json({ error: 'Access denied to branch.' }); return; }

  const partyExists = partyType === 'customer'
    ? db.prepare(`SELECT id FROM customers WHERE id = ? AND company_id = ?`).get(partyId, req.auth!.companyId)
    : db.prepare(`SELECT id FROM suppliers WHERE id = ? AND company_id = ?`).get(partyId, req.auth!.companyId);
  if (!partyExists) {
    res.status(404).json({ error: `${partyType === 'customer' ? 'Customer' : 'Supplier'} not found in this company.` });
    return;
  }

  const cashCode = method === 'cash' ? '1010' : method === 'card' ? '1030' : '1020';

  try {
    const result = db.transaction(() => {
      if (sourceDocId) {
        if (partyType === 'customer') {
          const inv = db.prepare(`SELECT id, customer_id, total_amount, paid_amount, doc_type, status FROM sales_orders WHERE id = ? AND company_id = ?`).get(sourceDocId, req.auth!.companyId) as { id: string; customer_id: string; total_amount: number; paid_amount: number; doc_type: string; status: string } | undefined;
          if (!inv || inv.customer_id !== partyId || inv.doc_type !== 'invoice' || !['posted', 'partial'].includes(inv.status)) {
            throw new Error('Source invoice is invalid or does not belong to this customer.');
          }
          const remaining = round2(inv.total_amount - inv.paid_amount);
          if (amt > remaining + 0.01) {
            throw new Error(`Payment (${amt.toFixed(2)}) exceeds remaining invoice balance (${remaining.toFixed(2)}).`);
          }
        } else {
          const po = db.prepare(`SELECT id, supplier_id, total_amount, paid_amount, doc_type, status FROM purchase_orders WHERE id = ? AND company_id = ?`).get(sourceDocId, req.auth!.companyId) as { id: string; supplier_id: string; total_amount: number; paid_amount: number; doc_type: string; status: string } | undefined;
          if (!po || po.supplier_id !== partyId || po.doc_type === 'return' || !['received', 'partial'].includes(po.status)) {
            throw new Error('Source purchase order is invalid or does not belong to this supplier.');
          }
          const remaining = round2(po.total_amount - po.paid_amount);
          if (amt > remaining + 0.01) {
            throw new Error(`Payment (${amt.toFixed(2)}) exceeds remaining payable balance (${remaining.toFixed(2)}).`);
          }
        }
      }

      const payId = newId('pay');
      const payNum = nextDocNumber(req.auth!.companyId, 'payment');
      const lines = partyType === 'customer'
        ? [{ accountCode: cashCode, debit: amt, credit: 0 }, { accountCode: '1100', debit: 0, credit: amt, partyType: 'customer' as const, partyId }]
        : [{ accountCode: '2010', debit: amt, credit: 0, partyType: 'supplier' as const, partyId }, { accountCode: cashCode, debit: 0, credit: amt }];
      const je = createJournalEntry({ companyId: req.auth!.companyId, branchId, entryDate: paymentDate, reference: payNum, description: `${paymentType === 'inbound' ? 'Receipt' : 'Disbursement'} ${payNum} ${reference}`.trim(), sourceModule: 'payment', sourceId: payId, createdBy: req.auth!.user.id, lines });
      db.prepare(`INSERT INTO payments (id, company_id, branch_id, payment_number, payment_type, party_type, party_id, payment_date, amount, method, account_code, reference, source_doc_id, journal_entry_id, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(payId, req.auth!.companyId, branchId, payNum, paymentType, partyType, partyId, paymentDate, amt, method, cashCode, reference, sourceDocId, je.id, req.auth!.user.id);

      if (partyType === 'customer') {
        db.prepare(`UPDATE customers SET balance = balance - ? WHERE id = ? AND company_id = ?`).run(amt, partyId, req.auth!.companyId);
        if (sourceDocId) {
          const inv = db.prepare(`SELECT total_amount, paid_amount FROM sales_orders WHERE id = ? AND company_id = ?`).get(sourceDocId, req.auth!.companyId) as { total_amount: number; paid_amount: number };
          const newPaid = round2(inv.paid_amount + amt);
          db.prepare(`UPDATE sales_orders SET paid_amount = ?, status = ? WHERE id = ?`).run(newPaid, newPaid >= inv.total_amount - 0.01 ? 'paid' : 'partial', sourceDocId);
        }
      } else {
        db.prepare(`UPDATE suppliers SET balance = balance - ? WHERE id = ? AND company_id = ?`).run(amt, partyId, req.auth!.companyId);
        if (sourceDocId) {
          const po = db.prepare(`SELECT total_amount, paid_amount FROM purchase_orders WHERE id = ? AND company_id = ?`).get(sourceDocId, req.auth!.companyId) as { total_amount: number; paid_amount: number };
          const newPaid = round2(po.paid_amount + amt);
          db.prepare(`UPDATE purchase_orders SET paid_amount = ?, status = ? WHERE id = ?`).run(newPaid, newPaid >= po.total_amount - 0.01 ? 'paid' : 'partial', sourceDocId);
        }
      }
      logAudit({ companyId: req.auth!.companyId, branchId, userId: req.auth!.user.id, userName: req.auth!.user.full_name, module: 'accounting', action: 'payment', entityType: 'payment', entityId: payId, summary: `Recorded ${paymentType} payment ${payNum} (${amt.toFixed(2)}).` });
      return { id: payId, payment_number: payNum, journal_entry_number: je.entry_number };
    })();
    res.status(201).json(result);
  } catch (err) { res.status(400).json({ error: err instanceof Error ? err.message : 'Payment failed.' }); }
});
