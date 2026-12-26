import { Router } from 'express';
import { db } from '../db.ts';
import { adjustStockBalance, createJournalEntry, getWarehouseUnitCost, logAudit, nextDocNumber, round2 } from '../accounting.ts';
import { assertBranchAccess, assertWarehouseInBranch, branchFilterSql, newId, requireAuth, requirePermission } from '../security.ts';

export const enterpriseRouter = Router();
enterpriseRouter.use(requireAuth);

// HR & PAYROLL
enterpriseRouter.get('/hr/overview', requirePermission('hr:view'), (req, res) => {
  const cid = req.auth!.companyId;
  const bf = branchFilterSql(req.auth!, 'e.branch_id');
  const lbf = branchFilterSql(req.auth!, 'lr.branch_id');
  const pbf = branchFilterSql(req.auth!, 'pr.branch_id');
  res.json({
    departments: db.prepare(`SELECT * FROM departments WHERE company_id = ? ORDER BY name ASC`).all(cid),
    employees: db.prepare(`SELECT e.*, d.name AS department_name, b.name AS branch_name FROM employees e LEFT JOIN departments d ON d.id = e.department_id JOIN branches b ON b.id = e.branch_id WHERE e.company_id = ? ${bf.clause} ORDER BY e.employee_code ASC`).all(cid, ...bf.params),
    leaves: db.prepare(`SELECT lr.*, e.full_name AS employee_name, e.employee_code, b.name AS branch_name FROM leave_requests lr JOIN employees e ON e.id = lr.employee_id JOIN branches b ON b.id = lr.branch_id WHERE lr.company_id = ? ${lbf.clause} ORDER BY lr.created_at DESC LIMIT 100`).all(cid, ...lbf.params),
    payrollRuns: db.prepare(`SELECT pr.*, b.name AS branch_name FROM payroll_runs pr JOIN branches b ON b.id = pr.branch_id WHERE pr.company_id = ? ${pbf.clause} ORDER BY pr.period_label DESC, pr.created_at DESC LIMIT 50`).all(cid, ...pbf.params),
  });
});

enterpriseRouter.post('/hr/employees', requirePermission('hr:create'), (req, res) => {
  const { branchId, departmentId = null, fullName, jobTitle, email = '', phone = '', hireDate, baseSalary = 0, allowances = 0, deductions = 0 } = req.body || {};
  if (!branchId || !fullName || !jobTitle || !hireDate) { res.status(400).json({ error: 'Branch, full name, job title, and hire date are required.' }); return; }
  if (!assertBranchAccess(req.auth!, branchId)) { res.status(403).json({ error: 'Access denied to branch.' }); return; }
  const id = newId('emp');
  const code = `EMP-${newId('').slice(0, 4).toUpperCase()}`;
  db.prepare(`INSERT INTO employees (id, company_id, branch_id, department_id, employee_code, full_name, email, phone, job_title, hire_date, base_salary, allowances, deductions) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(id, req.auth!.companyId, branchId, departmentId || null, code, String(fullName).trim(), email, phone, String(jobTitle).trim(), hireDate, Number(baseSalary) || 0, Number(allowances) || 0, Number(deductions) || 0);
  res.status(201).json({ id, employee_code: code });
});

enterpriseRouter.post('/hr/leaves', requirePermission('hr:create'), (req, res) => {
  const { employeeId, leaveType = 'annual', startDate, endDate, days = 1, reason = '' } = req.body || {};
  const emp = db.prepare(`SELECT id, branch_id FROM employees WHERE id = ? AND company_id = ?`).get(employeeId, req.auth!.companyId) as { id: string; branch_id: string } | undefined;
  if (!emp || !startDate || !endDate) { res.status(400).json({ error: 'Valid employee and dates required.' }); return; }
  if (!assertBranchAccess(req.auth!, emp.branch_id)) { res.status(403).json({ error: 'Access denied to employee branch.' }); return; }
  const id = newId('lv');
  db.prepare(`INSERT INTO leave_requests (id, company_id, branch_id, employee_id, leave_type, start_date, end_date, days, reason, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending')`).run(id, req.auth!.companyId, emp.branch_id, emp.id, leaveType, startDate, endDate, Math.max(1, Number(days) || 1), reason);
  res.status(201).json({ id });
});

enterpriseRouter.post('/hr/leaves/:id/:decision', requirePermission('hr:approve'), (req, res) => {
  const decision = req.params.decision === 'approve' ? 'approved' : req.params.decision === 'reject' ? 'rejected' : null;
  const lv = db.prepare(`SELECT id, branch_id, employee_id, days, status FROM leave_requests WHERE id = ? AND company_id = ?`).get(req.params.id, req.auth!.companyId) as { id: string; branch_id: string; employee_id: string; days: number; status: string } | undefined;
  if (!decision || !lv || lv.status !== 'pending') { res.status(400).json({ error: 'Invalid leave request action.' }); return; }
  if (!assertBranchAccess(req.auth!, lv.branch_id)) { res.status(403).json({ error: 'Access denied to leave request branch.' }); return; }
  db.transaction(() => {
    db.prepare(`UPDATE leave_requests SET status = ?, approved_by = ? WHERE id = ?`).run(decision, req.auth!.user.id, lv.id);
    if (decision === 'approved') db.prepare(`UPDATE employees SET leave_balance = MAX(0, leave_balance - ?) WHERE id = ?`).run(lv.days, lv.employee_id);
  })();
  res.json({ ok: true });
});

enterpriseRouter.post('/hr/payroll/run', requirePermission('hr:approve'), (req, res) => {
  const { branchId, periodLabel, payDate, payImmediately = true } = req.body || {};
  if (!branchId || !periodLabel || !payDate || !assertBranchAccess(req.auth!, branchId)) { res.status(400).json({ error: 'Valid branch, period, and pay date required.' }); return; }
  const emps = db.prepare(`SELECT base_salary, allowances, deductions FROM employees WHERE company_id = ? AND status = 'active' AND branch_id = ?`).all(req.auth!.companyId, branchId) as Array<{ base_salary: number; allowances: number; deductions: number }>;
  if (emps.length === 0) { res.status(400).json({ error: 'No active employees found for this branch.' }); return; }
  const totalGross = round2(emps.reduce((s, e) => s + e.base_salary + e.allowances, 0));
  const totalDed = round2(emps.reduce((s, e) => s + e.deductions, 0));
  const totalNet = round2(totalGross - totalDed);
  const created = db.transaction(() => {
    const id = newId('prl');
    const runNum = nextDocNumber(req.auth!.companyId, 'payroll');
    const je = createJournalEntry({ companyId: req.auth!.companyId, branchId, entryDate: payDate, reference: runNum, description: `Payroll ${periodLabel} (${emps.length} staff)`, sourceModule: 'payroll', sourceId: id, createdBy: req.auth!.user.id, lines: [{ accountCode: '5200', debit: totalNet, credit: 0 }, { accountCode: payImmediately ? '1020' : '2200', debit: 0, credit: totalNet }] });
    db.prepare(`INSERT INTO payroll_runs (id, company_id, branch_id, run_number, period_label, pay_date, employee_count, total_gross, total_deductions, total_net, status, journal_entry_id, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(id, req.auth!.companyId, branchId, runNum, periodLabel, payDate, emps.length, totalGross, totalDed, totalNet, payImmediately ? 'paid' : 'posted', je.id, req.auth!.user.id);
    return { id, run_number: runNum, total_net: totalNet };
  })();
  res.status(201).json(created);
});

// POS
enterpriseRouter.get('/pos/state', requirePermission('pos:view'), (req, res) => {
  const cid = req.auth!.companyId;
  const bf = branchFilterSql(req.auth!, 'po.branch_id');
  res.json({
    activeShift: db.prepare(`SELECT ps.*, b.name AS branch_name, w.name AS warehouse_name FROM pos_shifts ps JOIN branches b ON b.id = ps.branch_id JOIN warehouses w ON w.id = ps.warehouse_id WHERE ps.company_id = ? AND ps.cashier_id = ? AND ps.status = 'open' LIMIT 1`).get(cid, req.auth!.user.id) || null,
    recentOrders: db.prepare(`SELECT po.*, b.name AS branch_name FROM pos_orders po JOIN branches b ON b.id = po.branch_id WHERE po.company_id = ? ${bf.clause} ORDER BY po.created_at DESC LIMIT 20`).all(cid, ...bf.params),
  });
});

enterpriseRouter.post('/pos/shifts/open', requirePermission('pos:create'), (req, res) => {
  const { branchId, warehouseId, openingCash = 0, terminalName = 'Register 01' } = req.body || {};
  if (!branchId || !warehouseId || !assertWarehouseInBranch(req.auth!, warehouseId, branchId)) {
    res.status(403).json({ error: 'Invalid branch or warehouse does not belong to selected branch.' });
    return;
  }
  if (db.prepare(`SELECT id FROM pos_shifts WHERE company_id = ? AND cashier_id = ? AND status = 'open'`).get(req.auth!.companyId, req.auth!.user.id)) {
    res.status(409).json({ error: 'You already have an open shift.' });
    return;
  }
  const openAmt = round2(Math.max(0, Number(openingCash) || 0));
  const id = newId('shf');
  db.prepare(`INSERT INTO pos_shifts (id, company_id, branch_id, warehouse_id, cashier_id, terminal_name, opening_cash, expected_cash, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'open')`).run(id, req.auth!.companyId, branchId, warehouseId, req.auth!.user.id, terminalName, openAmt, openAmt);
  res.status(201).json({ id });
});

enterpriseRouter.post('/pos/shifts/:id/close', requirePermission('pos:create'), (req, res) => {
  const closingCash = round2(Math.max(0, Number(req.body?.closingCash) || 0));
  const shift = db.prepare(`SELECT * FROM pos_shifts WHERE id = ? AND company_id = ? AND status = 'open'`).get(req.params.id, req.auth!.companyId) as { id: string; branch_id: string; expected_cash: number } | undefined;
  if (!shift) { res.status(404).json({ error: 'Open shift not found.' }); return; }
  if (!assertBranchAccess(req.auth!, shift.branch_id)) { res.status(403).json({ error: 'Access denied to shift branch.' }); return; }
  db.prepare(`UPDATE pos_shifts SET status = 'closed', closed_at = datetime('now'), closing_cash = ? WHERE id = ?`).run(closingCash, shift.id);
  res.json({ ok: true, variance: round2(closingCash - shift.expected_cash) });
});

enterpriseRouter.post('/pos/checkout', requirePermission('pos:create'), (req, res) => {
  const { shiftId, paymentMethod = 'cash', customerId = null, discountAmount = 0, amountTendered = 0, items } = req.body || {};
  const shift = db.prepare(`SELECT * FROM pos_shifts WHERE id = ? AND company_id = ? AND status = 'open'`).get(shiftId, req.auth!.companyId) as { id: string; branch_id: string; warehouse_id: string } | undefined;
  if (!shift || !Array.isArray(items) || items.length === 0) { res.status(400).json({ error: 'Open shift and cart items are required.' }); return; }
  if (!assertBranchAccess(req.auth!, shift.branch_id)) { res.status(403).json({ error: 'Access denied to shift branch.' }); return; }
  if (paymentMethod === 'credit') {
    if (!customerId || !db.prepare(`SELECT id FROM customers WHERE id = ? AND company_id = ?`).get(customerId, req.auth!.companyId)) {
      res.status(400).json({ error: 'Valid customer is required for credit sales.' });
      return;
    }
  }

  try {
    const receipt = db.transaction(() => {
      let subtotal = 0, taxAmount = 0, totalCogs = 0;
      const lines = items.map((it: { productId: string; quantity: number }) => {
        const prod = db.prepare(`SELECT id, name, sale_price, cost_price, tax_rate, product_type FROM products WHERE id = ? AND company_id = ?`).get(it.productId, req.auth!.companyId) as { id: string; name: string; sale_price: number; cost_price: number; tax_rate: number; product_type: string } | undefined;
        if (!prod) throw new Error('Product not found.');
        const qty = Math.max(0.01, Number(it.quantity) || 1);
        const avgCost = prod.product_type === 'service' ? 0 : getWarehouseUnitCost(req.auth!.companyId, shift.warehouse_id, prod.id, prod.cost_price);
        const net = round2(qty * prod.sale_price);
        const tax = round2(net * (prod.tax_rate / 100));
        subtotal = round2(subtotal + net);
        taxAmount = round2(taxAmount + tax);
        totalCogs = round2(totalCogs + qty * avgCost);
        return { prod, qty, avgCost, lineTotal: round2(net + tax) };
      });
      const disc = round2(Math.min(Math.max(0, Number(discountAmount) || 0), subtotal));
      const total = round2(Math.max(0, subtotal - disc + taxAmount));
      const tendered = paymentMethod === 'cash' ? Math.max(total, round2(Number(amountTendered) || total)) : total;
      const changeDue = round2(Math.max(0, tendered - total));
      const orderId = newId('pos');
      const receiptNumber = nextDocNumber(req.auth!.companyId, 'pos_receipt');
      const debitCode = paymentMethod === 'cash' ? '1010' : paymentMethod === 'card' ? '1030' : '1100';

      const jeLines: Array<{ accountCode: string; debit: number; credit: number; partyType?: 'customer'; partyId?: string }> = [
        { accountCode: debitCode, debit: total, credit: 0, ...(paymentMethod === 'credit' && customerId ? { partyType: 'customer' as const, partyId: customerId } : {}) },
        { accountCode: '4020', debit: 0, credit: round2(subtotal - disc) },
      ];
      if (taxAmount > 0) jeLines.push({ accountCode: '2100', debit: 0, credit: taxAmount });
      if (totalCogs > 0) { jeLines.push({ accountCode: '5010', debit: totalCogs, credit: 0 }, { accountCode: '1200', debit: 0, credit: totalCogs }); }
      const je = createJournalEntry({ companyId: req.auth!.companyId, branchId: shift.branch_id, entryDate: new Date().toISOString().slice(0, 10), reference: receiptNumber, description: `POS Sale ${receiptNumber}`, sourceModule: 'pos', sourceId: orderId, createdBy: req.auth!.user.id, lines: jeLines });

      db.prepare(`INSERT INTO pos_orders (id, company_id, branch_id, shift_id, receipt_number, customer_id, payment_method, subtotal, discount_amount, tax_amount, total_amount, amount_tendered, change_due, journal_entry_id, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(orderId, req.auth!.companyId, shift.branch_id, shift.id, receiptNumber, customerId || null, paymentMethod, subtotal, disc, taxAmount, total, tendered, changeDue, je.id, req.auth!.user.id);
      const ins = db.prepare(`INSERT INTO pos_order_lines (id, pos_order_id, product_id, product_name, quantity, unit_price, unit_cost, line_total) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
      for (const l of lines) {
        ins.run(newId('pl'), orderId, l.prod.id, l.prod.name, l.qty, l.prod.sale_price, l.avgCost, l.lineTotal);
        if (l.prod.product_type !== 'service') adjustStockBalance({ companyId: req.auth!.companyId, branchId: shift.branch_id, warehouseId: shift.warehouse_id, productId: l.prod.id, movementType: 'issue', deltaQty: -l.qty, unitCost: l.avgCost, reference: receiptNumber, sourceModule: 'pos', sourceId: orderId, createdBy: req.auth!.user.id });
      }
      if (paymentMethod === 'credit' && customerId) db.prepare(`UPDATE customers SET balance = balance + ? WHERE id = ?`).run(total, customerId);
      db.prepare(`UPDATE pos_shifts SET total_sales = total_sales + ?, order_count = order_count + 1, expected_cash = expected_cash + ? WHERE id = ?`).run(total, paymentMethod === 'cash' ? total : 0, shift.id);
      return { id: orderId, receipt_number: receiptNumber, subtotal, discount_amount: disc, tax_amount: taxAmount, total_amount: total, amount_tendered: tendered, change_due: changeDue, payment_method: paymentMethod, created_at: new Date().toISOString(), items: lines.map((l) => ({ name: l.prod.name, qty: l.qty, price: l.prod.sale_price, total: l.lineTotal })) };
    })();
    res.status(201).json(receipt);
  } catch (err) { res.status(400).json({ error: err instanceof Error ? err.message : 'Checkout failed.' }); }
});

// MANUFACTURING
enterpriseRouter.get('/manufacturing/overview', requirePermission('manufacturing:view'), (req, res) => {
  const cid = req.auth!.companyId;
  const bf = branchFilterSql(req.auth!, 'po.branch_id');
  const wbf = branchFilterSql(req.auth!, 'branch_id');
  const boms = db.prepare(`SELECT b.*, p.sku AS product_sku, p.name AS product_name FROM boms b JOIN products p ON p.id = b.product_id WHERE b.company_id = ? ORDER BY b.code ASC`).all(cid) as Array<Record<string, unknown> & { id: string }>;
  const lineStmt = db.prepare(`SELECT bl.*, p.sku AS component_sku, p.name AS component_name FROM bom_lines bl JOIN products p ON p.id = bl.component_product_id WHERE bl.bom_id = ?`);
  res.json({
    workCenters: db.prepare(`SELECT * FROM work_centers WHERE company_id = ? ${wbf.clause} ORDER BY code ASC`).all(cid, ...wbf.params),
    boms: boms.map((b) => ({ ...b, lines: lineStmt.all(b.id) })),
    orders: db.prepare(`SELECT po.*, bm.code AS bom_code, p.name AS product_name, w.name AS warehouse_name FROM production_orders po JOIN boms bm ON bm.id = po.bom_id JOIN products p ON p.id = bm.product_id JOIN warehouses w ON w.id = po.warehouse_id WHERE po.company_id = ? ${bf.clause} ORDER BY po.created_at DESC LIMIT 100`).all(cid, ...bf.params),
  });
});

enterpriseRouter.post('/manufacturing/boms', requirePermission('manufacturing:create'), (req, res) => {
  const { code, name, productId, outputQty = 1, laborCost = 0, overheadCost = 0, lines } = req.body || {};
  if (!code || !name || !productId || !Array.isArray(lines) || lines.length === 0) { res.status(400).json({ error: 'Code, name, finished product, and components required.' }); return; }
  const id = newId('bom');
  try {
    db.transaction(() => {
      db.prepare(`INSERT INTO boms (id, company_id, code, name, product_id, output_qty, labor_cost, overhead_cost) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(id, req.auth!.companyId, String(code).trim().toUpperCase(), String(name).trim(), productId, Number(outputQty) || 1, Number(laborCost) || 0, Number(overheadCost) || 0);
      const ins = db.prepare(`INSERT INTO bom_lines (id, bom_id, component_product_id, quantity) VALUES (?, ?, ?, ?)`);
      for (const l of lines) ins.run(newId('bl'), id, l.componentProductId, Math.max(0.01, Number(l.quantity) || 1));
    })();
    res.status(201).json({ id });
  } catch { res.status(409).json({ error: 'BOM code already exists.' }); }
});

enterpriseRouter.post('/manufacturing/orders', requirePermission('manufacturing:create'), (req, res) => {
  const { branchId, warehouseId, bomId, workCenterId = null, plannedQty = 1, plannedDate } = req.body || {};
  const qty = Number(plannedQty);
  if (!branchId || !warehouseId || !bomId || !(qty > 0) || !plannedDate || !assertWarehouseInBranch(req.auth!, warehouseId, branchId)) {
    res.status(400).json({ error: 'Invalid production order parameters or warehouse/branch mismatch.' });
    return;
  }
  const bom = db.prepare(`SELECT * FROM boms WHERE id = ? AND company_id = ?`).get(bomId, req.auth!.companyId) as { id: string; output_qty: number; labor_cost: number; overhead_cost: number } | undefined;
  if (!bom) { res.status(404).json({ error: 'BOM not found.' }); return; }
  const lines = db.prepare(`SELECT bl.component_product_id, bl.quantity, p.cost_price FROM bom_lines bl JOIN products p ON p.id = bl.component_product_id WHERE bl.bom_id = ?`).all(bom.id) as Array<{ component_product_id: string; quantity: number; cost_price: number }>;
  const factor = qty / Math.max(bom.output_qty, 0.01);
  const matCost = round2(lines.reduce((s, l) => s + l.quantity * factor * getWarehouseUnitCost(req.auth!.companyId, warehouseId, l.component_product_id, l.cost_price), 0));
  const labCost = round2(bom.labor_cost * factor);
  const ovhCost = round2(bom.overhead_cost * factor);
  const id = newId('mo');
  const orderNumber = nextDocNumber(req.auth!.companyId, 'production');
  db.prepare(`INSERT INTO production_orders (id, company_id, branch_id, warehouse_id, bom_id, work_center_id, order_number, planned_qty, material_cost, labor_cost, overhead_cost, total_cost, planned_date, status, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'planned', ?)`).run(id, req.auth!.companyId, branchId, warehouseId, bomId, workCenterId || null, orderNumber, qty, matCost, labCost, ovhCost, round2(matCost + labCost + ovhCost), plannedDate, req.auth!.user.id);
  res.status(201).json({ id, order_number: orderNumber });
});

enterpriseRouter.post('/manufacturing/orders/:id/complete', requirePermission('manufacturing:approve'), (req, res) => {
  const wasteQty = Math.max(0, Number(req.body?.wasteQty) || 0);
  const mo = db.prepare(`SELECT * FROM production_orders WHERE id = ? AND company_id = ?`).get(req.params.id, req.auth!.companyId) as { id: string; branch_id: string; warehouse_id: string; bom_id: string; order_number: string; planned_qty: number; status: string; material_cost: number; labor_cost: number; overhead_cost: number; total_cost: number } | undefined;
  if (!mo || mo.status === 'completed') { res.status(400).json({ error: 'Production order cannot be completed.' }); return; }
  if (!assertBranchAccess(req.auth!, mo.branch_id)) { res.status(403).json({ error: 'Access denied to production branch.' }); return; }
  const bom = db.prepare(`SELECT * FROM boms WHERE id = ?`).get(mo.bom_id) as { id: string; product_id: string; output_qty: number };
  const bomLines = db.prepare(`SELECT bl.*, p.cost_price FROM bom_lines bl JOIN products p ON p.id = bl.component_product_id WHERE bl.bom_id = ?`).all(bom.id) as Array<{ component_product_id: string; quantity: number; cost_price: number }>;
  const factor = mo.planned_qty / Math.max(bom.output_qty, 0.01);
  const producedQty = Math.max(0, round2(mo.planned_qty - wasteQty));
  try {
    db.transaction(() => {
      let actualMatCost = 0;
      for (const bl of bomLines) {
        const consumeQty = round2(bl.quantity * factor);
        const unitCost = getWarehouseUnitCost(req.auth!.companyId, mo.warehouse_id, bl.component_product_id, bl.cost_price);
        actualMatCost = round2(actualMatCost + consumeQty * unitCost);
        adjustStockBalance({ companyId: req.auth!.companyId, branchId: mo.branch_id, warehouseId: mo.warehouse_id, productId: bl.component_product_id, movementType: 'production_out', deltaQty: -consumeQty, unitCost, reference: mo.order_number, sourceModule: 'manufacturing', sourceId: mo.id, createdBy: req.auth!.user.id });
      }
      const totalCost = round2(actualMatCost + mo.labor_cost + mo.overhead_cost);
      if (producedQty > 0) adjustStockBalance({ companyId: req.auth!.companyId, branchId: mo.branch_id, warehouseId: mo.warehouse_id, productId: bom.product_id, movementType: 'production_in', deltaQty: producedQty, unitCost: round2(totalCost / producedQty), reference: mo.order_number, sourceModule: 'manufacturing', sourceId: mo.id, createdBy: req.auth!.user.id });
      const je = createJournalEntry({ companyId: req.auth!.companyId, branchId: mo.branch_id, entryDate: new Date().toISOString().slice(0, 10), reference: mo.order_number, description: `Production ${mo.order_number}`, sourceModule: 'manufacturing', sourceId: mo.id, createdBy: req.auth!.user.id, lines: [{ accountCode: '1220', debit: totalCost, credit: 0 }, { accountCode: '1200', debit: 0, credit: actualMatCost }, ...(mo.labor_cost + mo.overhead_cost > 0 ? [{ accountCode: '5050', debit: 0, credit: round2(mo.labor_cost + mo.overhead_cost) }] : [])] });
      db.prepare(`UPDATE production_orders SET status = 'completed', qc_status = 'passed', produced_qty = ?, waste_qty = ?, material_cost = ?, total_cost = ?, completed_at = datetime('now'), journal_entry_id = ? WHERE id = ?`).run(producedQty, wasteQty, actualMatCost, totalCost, je.id, mo.id);
    })();
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to complete production order.' });
  }
});

// INSTALLMENTS
enterpriseRouter.get('/installments/contracts', requirePermission('installments:view'), (req, res) => {
  const today = new Date().toISOString().slice(0, 10);
  db.prepare(`UPDATE installment_schedules SET status = 'overdue' WHERE company_id = ? AND status = 'pending' AND due_date < ?`).run(req.auth!.companyId, today);
  db.prepare(`UPDATE installment_contracts SET status = 'delinquent' WHERE company_id = ? AND status = 'active' AND id IN (SELECT DISTINCT contract_id FROM installment_schedules WHERE company_id = ? AND status = 'overdue')`).run(req.auth!.companyId, req.auth!.companyId);

  const bf = branchFilterSql(req.auth!, 'ic.branch_id');
  const rows = db.prepare(`SELECT ic.*, c.name AS customer_name, c.phone AS customer_phone, p.name AS product_name FROM installment_contracts ic JOIN customers c ON c.id = ic.customer_id LEFT JOIN products p ON p.id = ic.product_id WHERE ic.company_id = ? ${bf.clause} ORDER BY ic.created_at DESC LIMIT 150`).all(req.auth!.companyId, ...bf.params) as Array<Record<string, unknown> & { id: string }>;
  const schStmt = db.prepare(`SELECT * FROM installment_schedules WHERE contract_id = ? ORDER BY installment_no ASC`);
  res.json(rows.map((r) => ({ ...r, schedule: schStmt.all(r.id) })));
});

enterpriseRouter.post('/installments/contracts', requirePermission('installments:create'), (req, res) => {
  const { branchId, customerId, productId = null, serialImei = '', startDate, principalAmount, downPayment = 0, adminFee = 0, interestRateAnnual = 12, months = 12 } = req.body || {};
  const principal = round2(Number(principalAmount));
  const down = round2(Math.max(0, Number(downPayment) || 0));
  const fee = round2(Math.max(0, Number(adminFee) || 0));
  const rate = Math.max(0, Number(interestRateAnnual) || 0);
  const term = Math.max(1, Math.min(120, Math.round(Number(months) || 12)));
  if (!branchId || !customerId || !startDate || !(principal > 0) || down >= principal || !assertBranchAccess(req.auth!, branchId)) { res.status(400).json({ error: 'Invalid contract details.' }); return; }
  const customer = db.prepare(`SELECT id, name FROM customers WHERE id = ? AND company_id = ?`).get(customerId, req.auth!.companyId) as { id: string; name: string } | undefined;
  if (!customer) { res.status(404).json({ error: 'Customer not found.' }); return; }
  if (productId && !db.prepare(`SELECT id FROM products WHERE id = ? AND company_id = ?`).get(productId, req.auth!.companyId)) {
    res.status(404).json({ error: 'Referenced product not found in this company.' });
    return;
  }

  const financed = round2(principal - down);
  const interestAmt = round2(financed * (rate / 100) * (term / 12));
  const totalPayable = round2(financed + interestAmt);
  const monthly = round2(totalPayable / term);
  const created = db.transaction(() => {
    const id = newId('fin');
    const contractNum = nextDocNumber(req.auth!.companyId, 'installment');
    const jeLines: Array<{ accountCode: string; debit: number; credit: number; partyType?: 'customer'; partyId?: string }> = [
      { accountCode: '1150', debit: totalPayable, credit: 0, partyType: 'customer', partyId: customerId },
      { accountCode: '4010', debit: 0, credit: principal },
    ];
    if (down + fee > 0) jeLines.push({ accountCode: '1010', debit: round2(down + fee), credit: 0 });
    if (interestAmt > 0) jeLines.push({ accountCode: '2300', debit: 0, credit: interestAmt });
    if (fee > 0) jeLines.push({ accountCode: '4110', debit: 0, credit: fee });
    const je = createJournalEntry({ companyId: req.auth!.companyId, branchId, entryDate: startDate, reference: contractNum, description: `Installment Contract ${contractNum} — ${customer.name}`, sourceModule: 'installments', sourceId: id, createdBy: req.auth!.user.id, lines: jeLines });
    db.prepare(`INSERT INTO installment_contracts (id, company_id, branch_id, customer_id, product_id, contract_number, serial_imei, start_date, principal_amount, down_payment, admin_fee, interest_rate_annual, interest_amount, financed_amount, total_payable, months, monthly_installment, paid_total, remaining_balance, status, journal_entry_id, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, 'active', ?, ?)`).run(id, req.auth!.companyId, branchId, customerId, productId || null, contractNum, serialImei, startDate, principal, down, fee, rate, interestAmt, financed, totalPayable, term, monthly, totalPayable, je.id, req.auth!.user.id);
    const start = new Date(`${startDate}T00:00:00Z`);
    const insSch = db.prepare(`INSERT INTO installment_schedules (id, contract_id, company_id, installment_no, due_date, principal_part, interest_part, total_due, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending')`);
    let accP = 0, accI = 0;
    for (let i = 1; i <= term; i++) {
      const due = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + i, start.getUTCDate())).toISOString().slice(0, 10);
      const pPart = i === term ? round2(financed - accP) : round2(financed / term);
      const iPart = i === term ? round2(interestAmt - accI) : round2(interestAmt / term);
      accP = round2(accP + pPart);
      accI = round2(accI + iPart);
      insSch.run(newId('sch'), id, req.auth!.companyId, i, due, pPart, iPart, round2(pPart + iPart));
    }
    return { id, contract_number: contractNum, monthly_installment: monthly, total_payable: totalPayable };
  })();
  res.status(201).json(created);
});

enterpriseRouter.post('/installments/schedules/:id/pay', requirePermission('installments:create'), (req, res) => {
  const sch = db.prepare(`SELECT * FROM installment_schedules WHERE id = ? AND company_id = ?`).get(req.params.id, req.auth!.companyId) as { id: string; contract_id: string; installment_no: number; interest_part: number; total_due: number; status: string } | undefined;
  if (!sch || sch.status === 'paid') { res.status(400).json({ error: 'Installment already paid or not found.' }); return; }
  const contract = db.prepare(`SELECT * FROM installment_contracts WHERE id = ? AND company_id = ?`).get(sch.contract_id, req.auth!.companyId) as { id: string; branch_id: string; customer_id: string; contract_number: string; total_payable: number } | undefined;
  if (!contract || !assertBranchAccess(req.auth!, contract.branch_id)) { res.status(403).json({ error: 'Access denied to contract branch.' }); return; }
  const today = new Date().toISOString().slice(0, 10);
  db.transaction(() => {
    db.prepare(`UPDATE installment_schedules SET status = 'paid', paid_amount = ?, paid_date = ? WHERE id = ?`).run(sch.total_due, today, sch.id);
    const jeLines: Array<{ accountCode: string; debit: number; credit: number; partyType?: 'customer'; partyId?: string }> = [
      { accountCode: req.body?.method === 'bank' ? '1020' : '1010', debit: sch.total_due, credit: 0 },
      { accountCode: '1150', debit: 0, credit: sch.total_due, partyType: 'customer', partyId: contract.customer_id },
    ];
    if (sch.interest_part > 0) jeLines.push({ accountCode: '2300', debit: sch.interest_part, credit: 0 }, { accountCode: '4100', debit: 0, credit: sch.interest_part });
    createJournalEntry({ companyId: req.auth!.companyId, branchId: contract.branch_id, entryDate: today, reference: `${contract.contract_number}-#${sch.installment_no}`, description: `Installment #${sch.installment_no} collected`, sourceModule: 'installments', sourceId: contract.id, createdBy: req.auth!.user.id, lines: jeLines });
    const paidSum = (db.prepare(`SELECT COALESCE(SUM(paid_amount), 0) AS s FROM installment_schedules WHERE contract_id = ?`).get(contract.id) as { s: number }).s;
    const rem = round2(Math.max(0, contract.total_payable - paidSum));
    const hasOverdue = (db.prepare(`SELECT COUNT(*) AS cnt FROM installment_schedules WHERE contract_id = ? AND status = 'overdue'`).get(contract.id) as { cnt: number }).cnt > 0;
    db.prepare(`UPDATE installment_contracts SET paid_total = ?, remaining_balance = ?, status = CASE WHEN ? <= 0.01 THEN 'settled' WHEN ? THEN 'delinquent' ELSE 'active' END WHERE id = ?`).run(round2(paidSum), rem, rem, hasOverdue ? 1 : 0, contract.id);
  })();
  res.json({ ok: true });
});
