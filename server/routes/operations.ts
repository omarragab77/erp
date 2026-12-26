import { Router } from 'express';
import { db } from '../db.ts';
import {
  adjustStockBalance,
  createJournalEntry,
  createNotification,
  getWarehouseUnitCost,
  logAudit,
  nextDocNumber,
  round2,
} from '../accounting.ts';
import {
  assertBranchAccess,
  assertWarehouseInBranch,
  branchFilterSql,
  getCompanyPolicies,
  newId,
  requireAuth,
  requirePermission,
} from '../security.ts';

export const operationsRouter = Router();
operationsRouter.use(requireAuth);

// INVENTORY
operationsRouter.get('/products', requirePermission('inventory:view'), (req, res) => {
  res.json(
    db.prepare(
      `SELECT p.*,
              COALESCE((SELECT SUM(sb.quantity) FROM stock_balances sb WHERE sb.product_id = p.id AND sb.company_id = p.company_id), 0) AS total_stock,
              COALESCE((SELECT SUM(sb.quantity * sb.avg_cost) FROM stock_balances sb WHERE sb.product_id = p.id AND sb.company_id = p.company_id), 0) AS stock_value
       FROM products p WHERE p.company_id = ? ORDER BY p.category ASC, p.name ASC`
    ).all(req.auth!.companyId)
  );
});

operationsRouter.post('/products', requirePermission('inventory:create'), (req, res) => {
  const { sku, barcode = '', name, name_ar = '', name_fr = '', category = 'General', brand = '', uom = 'Unit', tracking_mode = 'none', product_type = 'storable', cost_price = 0, sale_price = 0, tax_rate = 15, min_stock = 10, reorder_point = 20, warranty_months = 0 } = req.body || {};
  if (!sku || !name) { res.status(400).json({ error: 'SKU and product name are required.' }); return; }
  const id = newId('prd');
  try {
    db.prepare(`INSERT INTO products (id, company_id, sku, barcode, name, name_ar, name_fr, category, brand, uom, tracking_mode, product_type, cost_price, sale_price, tax_rate, min_stock, reorder_point, warranty_months) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
      id, req.auth!.companyId, String(sku).trim().toUpperCase(), String(barcode).trim(), String(name).trim(), name_ar, name_fr, category, brand, uom, tracking_mode, product_type, Math.max(0, Number(cost_price) || 0), Math.max(0, Number(sale_price) || 0), Math.max(0, Number(tax_rate) || 0), Math.max(0, Number(min_stock) || 0), Math.max(0, Number(reorder_point) || 0), Math.max(0, Number(warranty_months) || 0)
    );
    logAudit({ companyId: req.auth!.companyId, userId: req.auth!.user.id, userName: req.auth!.user.full_name, module: 'inventory', action: 'create', entityType: 'product', entityId: id, summary: `Created product ${sku} — ${name}.` });
    res.status(201).json({ id });
  } catch { res.status(409).json({ error: 'Product SKU already exists.' }); }
});

operationsRouter.patch('/products/:id', requirePermission('inventory:edit'), (req, res) => {
  const existing = db.prepare(`SELECT id FROM products WHERE id = ? AND company_id = ?`).get(req.params.id, req.auth!.companyId);
  if (!existing) { res.status(404).json({ error: 'Product not found.' }); return; }
  const { name, barcode, category, cost_price, sale_price, tax_rate, reorder_point, tracking_mode, status } = req.body || {};
  db.prepare(
    `UPDATE products
     SET name = COALESCE(?, name),
         barcode = COALESCE(?, barcode),
         category = COALESCE(?, category),
         cost_price = COALESCE(?, cost_price),
         sale_price = COALESCE(?, sale_price),
         tax_rate = COALESCE(?, tax_rate),
         reorder_point = COALESCE(?, reorder_point),
         tracking_mode = COALESCE(?, tracking_mode),
         status = COALESCE(?, status)
     WHERE id = ? AND company_id = ?`
  ).run(
    name !== undefined ? String(name).trim() : null,
    barcode !== undefined ? String(barcode).trim() : null,
    category !== undefined ? String(category).trim() : null,
    cost_price !== undefined ? Math.max(0, Number(cost_price) || 0) : null,
    sale_price !== undefined ? Math.max(0, Number(sale_price) || 0) : null,
    tax_rate !== undefined ? Math.max(0, Number(tax_rate) || 0) : null,
    reorder_point !== undefined ? Math.max(0, Number(reorder_point) || 0) : null,
    tracking_mode !== undefined ? String(tracking_mode) : null,
    status === 'inactive' ? 'inactive' : status === 'active' ? 'active' : null,
    req.params.id,
    req.auth!.companyId
  );
  logAudit({ companyId: req.auth!.companyId, userId: req.auth!.user.id, userName: req.auth!.user.full_name, module: 'inventory', action: 'update', entityType: 'product', entityId: req.params.id, summary: `Updated product ${req.params.id}.` });
  res.json({ ok: true });
});

operationsRouter.get('/inventory/balances', requirePermission('inventory:view'), (req, res) => {
  const bf = branchFilterSql(req.auth!, 'w.branch_id');
  res.json(db.prepare(`SELECT sb.product_id, sb.warehouse_id, sb.quantity, sb.reserved_qty, sb.avg_cost, p.sku, p.name AS product_name, p.category, p.uom, p.reorder_point, w.code AS warehouse_code, w.name AS warehouse_name, b.name AS branch_name FROM stock_balances sb JOIN products p ON p.id = sb.product_id JOIN warehouses w ON w.id = sb.warehouse_id JOIN branches b ON b.id = w.branch_id WHERE sb.company_id = ? ${bf.clause} ORDER BY p.name ASC`).all(req.auth!.companyId, ...bf.params));
});

operationsRouter.get('/inventory/lots', requirePermission('inventory:view'), (req, res) => {
  const bf = branchFilterSql(req.auth!, 'w.branch_id');
  res.json(db.prepare(`SELECT sl.*, p.sku, p.name AS product_name, p.tracking_mode, w.name AS warehouse_name FROM stock_lots sl JOIN products p ON p.id = sl.product_id JOIN warehouses w ON w.id = sl.warehouse_id WHERE sl.company_id = ? ${bf.clause} ORDER BY COALESCE(sl.expiry_date, '9999-12-31') ASC`).all(req.auth!.companyId, ...bf.params));
});

operationsRouter.get('/inventory/movements', requirePermission('inventory:view'), (req, res) => {
  const bf = branchFilterSql(req.auth!, 'sm.branch_id');
  res.json(db.prepare(`SELECT sm.*, p.sku, p.name AS product_name, w.name AS warehouse_name, b.name AS branch_name FROM stock_movements sm JOIN products p ON p.id = sm.product_id JOIN warehouses w ON w.id = sm.warehouse_id JOIN branches b ON b.id = sm.branch_id WHERE sm.company_id = ? ${bf.clause} ORDER BY sm.created_at DESC LIMIT 200`).all(req.auth!.companyId, ...bf.params));
});

operationsRouter.post('/inventory/adjust', requirePermission('inventory:edit'), (req, res) => {
  const { warehouseId, productId, deltaQty, unitCost, lotNumber = null, expiryDate = null, reason = 'Manual adjustment', movementType = 'adjustment' } = req.body || {};
  const qty = Number(deltaQty);
  if (!warehouseId || !productId || !qty || Number.isNaN(qty)) { res.status(400).json({ error: 'Warehouse, product, and non-zero quantity are required.' }); return; }
  const wh = db.prepare(`SELECT id, branch_id, name FROM warehouses WHERE id = ? AND company_id = ?`).get(warehouseId, req.auth!.companyId) as { id: string; branch_id: string; name: string } | undefined;
  const prod = db.prepare(`SELECT id, name, cost_price FROM products WHERE id = ? AND company_id = ?`).get(productId, req.auth!.companyId) as { id: string; name: string; cost_price: number } | undefined;
  if (!wh || !prod || !assertBranchAccess(req.auth!, wh.branch_id)) { res.status(403).json({ error: 'Invalid warehouse or product.' }); return; }
  const avgFallback = getWarehouseUnitCost(req.auth!.companyId, wh.id, prod.id, prod.cost_price);
  const cost = qty > 0 && Number(unitCost) > 0 ? Number(unitCost) : avgFallback;
  const value = round2(Math.abs(qty) * cost);

  try {
    db.transaction(() => {
      adjustStockBalance({ companyId: req.auth!.companyId, branchId: wh.branch_id, warehouseId: wh.id, productId: prod.id, movementType: movementType === 'damage' ? 'damage' : 'adjustment', deltaQty: qty, unitCost: cost, lotNumber, expiryDate, reference: 'ADJ', notes: reason, createdBy: req.auth!.user.id });
      if (value > 0) {
        createJournalEntry({
          companyId: req.auth!.companyId, branchId: wh.branch_id, entryDate: new Date().toISOString().slice(0, 10), reference: 'ADJ', description: `Inventory ${qty > 0 ? 'surplus' : 'shrinkage'}: ${prod.name} (${qty})`, sourceModule: 'inventory', createdBy: req.auth!.user.id,
          lines: qty > 0 ? [{ accountCode: '1200', debit: value, credit: 0 }, { accountCode: '5100', debit: 0, credit: value }] : [{ accountCode: '5100', debit: value, credit: 0 }, { accountCode: '1200', debit: 0, credit: value }],
        });
      }
      logAudit({ companyId: req.auth!.companyId, branchId: wh.branch_id, userId: req.auth!.user.id, userName: req.auth!.user.full_name, module: 'inventory', action: 'adjust', entityType: 'product', entityId: prod.id, summary: `Adjusted ${prod.name} by ${qty} in ${wh.name}.` });
    })();
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Stock adjustment failed.' });
  }
});

operationsRouter.post('/inventory/transfer', requirePermission('inventory:edit'), (req, res) => {
  const { fromWarehouseId, toWarehouseId, productId, quantity, lotNumber = null, notes = '' } = req.body || {};
  const qty = Number(quantity);
  if (!fromWarehouseId || !toWarehouseId || fromWarehouseId === toWarehouseId || !productId || !(qty > 0)) { res.status(400).json({ error: 'Distinct warehouses, product, and positive quantity are required.' }); return; }
  const fromWh = db.prepare(`SELECT id, branch_id, name FROM warehouses WHERE id = ? AND company_id = ?`).get(fromWarehouseId, req.auth!.companyId) as { id: string; branch_id: string; name: string } | undefined;
  const toWh = db.prepare(`SELECT id, branch_id, name FROM warehouses WHERE id = ? AND company_id = ?`).get(toWarehouseId, req.auth!.companyId) as { id: string; branch_id: string; name: string } | undefined;
  if (!fromWh || !toWh || !assertBranchAccess(req.auth!, fromWh.branch_id) || !assertBranchAccess(req.auth!, toWh.branch_id)) {
    res.status(403).json({ error: 'Invalid warehouse selection or branch access denied.' });
    return;
  }
  const bal = db.prepare(`SELECT quantity, avg_cost FROM stock_balances WHERE company_id = ? AND product_id = ? AND warehouse_id = ?`).get(req.auth!.companyId, productId, fromWh.id) as { quantity: number; avg_cost: number } | undefined;
  if (!bal || bal.quantity < qty) { res.status(400).json({ error: 'Insufficient stock in source warehouse.' }); return; }

  try {
    const ref = db.transaction(() => {
      const trNum = nextDocNumber(req.auth!.companyId, 'transfer');
      adjustStockBalance({ companyId: req.auth!.companyId, branchId: fromWh.branch_id, warehouseId: fromWh.id, productId, movementType: 'transfer_out', deltaQty: -qty, unitCost: bal.avg_cost, lotNumber, reference: trNum, notes: `To ${toWh.name}. ${notes}`, createdBy: req.auth!.user.id });
      adjustStockBalance({ companyId: req.auth!.companyId, branchId: toWh.branch_id, warehouseId: toWh.id, productId, movementType: 'transfer_in', deltaQty: qty, unitCost: bal.avg_cost, lotNumber, reference: trNum, notes: `From ${fromWh.name}. ${notes}`, createdBy: req.auth!.user.id });
      logAudit({ companyId: req.auth!.companyId, branchId: fromWh.branch_id, userId: req.auth!.user.id, userName: req.auth!.user.full_name, module: 'inventory', action: 'transfer', entityType: 'stock_transfer', summary: `Transferred ${qty} units (${trNum}) from ${fromWh.name} to ${toWh.name}.` });
      return trNum;
    })();
    res.json({ ok: true, reference: ref });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Stock transfer failed.' });
  }
});

// CUSTOMERS & SUPPLIERS + STATEMENTS
operationsRouter.get('/customers', requireAuth, (req, res) => {
  res.json(db.prepare(`SELECT * FROM customers WHERE company_id = ? ORDER BY name ASC`).all(req.auth!.companyId));
});

operationsRouter.post('/customers', requirePermission('sales:create'), (req, res) => {
  const { name, customer_type = 'business', email = '', phone = '', credit_limit = 0, payment_terms_days = 30 } = req.body || {};
  if (!name) { res.status(400).json({ error: 'Customer name is required.' }); return; }
  const id = newId('cus');
  const code = `CUS-${newId('').slice(0, 5).toUpperCase()}`;
  db.prepare(`INSERT INTO customers (id, company_id, code, name, customer_type, email, phone, credit_limit, payment_terms_days) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(id, req.auth!.companyId, code, String(name).trim(), customer_type, email, phone, Math.max(0, Number(credit_limit) || 0), Math.max(0, Number(payment_terms_days) || 30));
  res.status(201).json({ id, code });
});

operationsRouter.patch('/customers/:id', requirePermission('sales:create'), (req, res) => {
  const existing = db.prepare(`SELECT id FROM customers WHERE id = ? AND company_id = ?`).get(req.params.id, req.auth!.companyId);
  if (!existing) { res.status(404).json({ error: 'Customer not found.' }); return; }
  const { name, email, phone, credit_limit, payment_terms_days, status } = req.body || {};
  db.prepare(`UPDATE customers SET name = COALESCE(?, name), email = COALESCE(?, email), phone = COALESCE(?, phone), credit_limit = COALESCE(?, credit_limit), payment_terms_days = COALESCE(?, payment_terms_days), status = COALESCE(?, status) WHERE id = ? AND company_id = ?`).run(
    name !== undefined ? String(name).trim() : null,
    email !== undefined ? String(email).trim() : null,
    phone !== undefined ? String(phone).trim() : null,
    credit_limit !== undefined ? Math.max(0, Number(credit_limit) || 0) : null,
    payment_terms_days !== undefined ? Math.max(0, Number(payment_terms_days) || 30) : null,
    status === 'inactive' ? 'inactive' : status === 'active' ? 'active' : null,
    req.params.id,
    req.auth!.companyId
  );
  res.json({ ok: true });
});

operationsRouter.get('/customers/:id/statement', requirePermission('sales:view'), (req, res) => {
  const customer = db.prepare(`SELECT * FROM customers WHERE id = ? AND company_id = ?`).get(req.params.id, req.auth!.companyId);
  if (!customer) { res.status(404).json({ error: 'Customer not found.' }); return; }
  const bf = branchFilterSql(req.auth!, 'branch_id');
  const docs = db.prepare(`SELECT doc_date AS date, doc_number AS reference, doc_type AS type, total_amount AS amount FROM sales_orders WHERE company_id = ? AND customer_id = ? AND doc_type IN ('invoice','return') AND status IN ('posted','partial','paid','returned') ${bf.clause}`).all(req.auth!.companyId, req.params.id, ...bf.params) as Array<{ date: string; reference: string; type: string; amount: number }>;
  const pays = db.prepare(`SELECT payment_date AS date, payment_number AS reference, 'payment' AS type, amount FROM payments WHERE company_id = ? AND party_type = 'customer' AND party_id = ? ${bf.clause}`).all(req.auth!.companyId, req.params.id, ...bf.params) as Array<{ date: string; reference: string; type: string; amount: number }>;
  const rows = [...docs, ...pays].sort((a, b) => a.date.localeCompare(b.date) || a.reference.localeCompare(b.reference));
  let bal = 0;
  const lines = rows.map((r) => {
    const debit = r.type === 'invoice' ? r.amount : 0;
    const credit = r.type === 'invoice' ? 0 : r.amount;
    bal = round2(bal + debit - credit);
    return { ...r, debit, credit, running_balance: bal };
  });
  res.json({ customer, lines, balance: bal });
});

operationsRouter.get('/suppliers', requireAuth, (req, res) => {
  res.json(db.prepare(`SELECT * FROM suppliers WHERE company_id = ? ORDER BY name ASC`).all(req.auth!.companyId));
});

operationsRouter.post('/suppliers', requirePermission('purchasing:create'), (req, res) => {
  const { name, email = '', phone = '', payment_terms_days = 30 } = req.body || {};
  if (!name) { res.status(400).json({ error: 'Supplier name is required.' }); return; }
  const id = newId('sup');
  const code = `SUP-${newId('').slice(0, 5).toUpperCase()}`;
  db.prepare(`INSERT INTO suppliers (id, company_id, code, name, email, phone, payment_terms_days) VALUES (?, ?, ?, ?, ?, ?, ?)`).run(id, req.auth!.companyId, code, String(name).trim(), email, phone, Math.max(0, Number(payment_terms_days) || 30));
  res.status(201).json({ id, code });
});

operationsRouter.patch('/suppliers/:id', requirePermission('purchasing:create'), (req, res) => {
  const existing = db.prepare(`SELECT id FROM suppliers WHERE id = ? AND company_id = ?`).get(req.params.id, req.auth!.companyId);
  if (!existing) { res.status(404).json({ error: 'Supplier not found.' }); return; }
  const { name, email, phone, payment_terms_days, status } = req.body || {};
  db.prepare(`UPDATE suppliers SET name = COALESCE(?, name), email = COALESCE(?, email), phone = COALESCE(?, phone), payment_terms_days = COALESCE(?, payment_terms_days), status = COALESCE(?, status) WHERE id = ? AND company_id = ?`).run(
    name !== undefined ? String(name).trim() : null,
    email !== undefined ? String(email).trim() : null,
    phone !== undefined ? String(phone).trim() : null,
    payment_terms_days !== undefined ? Math.max(0, Number(payment_terms_days) || 30) : null,
    status === 'inactive' ? 'inactive' : status === 'active' ? 'active' : null,
    req.params.id,
    req.auth!.companyId
  );
  res.json({ ok: true });
});

operationsRouter.get('/suppliers/:id/statement', requirePermission('purchasing:view'), (req, res) => {
  const supplier = db.prepare(`SELECT * FROM suppliers WHERE id = ? AND company_id = ?`).get(req.params.id, req.auth!.companyId);
  if (!supplier) { res.status(404).json({ error: 'Supplier not found.' }); return; }
  const bf = branchFilterSql(req.auth!, 'branch_id');
  const docs = db.prepare(`SELECT doc_date AS date, doc_number AS reference, doc_type AS type, total_amount AS amount FROM purchase_orders WHERE company_id = ? AND supplier_id = ? AND status IN ('received','partial','paid','returned') ${bf.clause}`).all(req.auth!.companyId, req.params.id, ...bf.params) as Array<{ date: string; reference: string; type: string; amount: number }>;
  const pays = db.prepare(`SELECT payment_date AS date, payment_number AS reference, 'payment' AS type, amount FROM payments WHERE company_id = ? AND party_type = 'supplier' AND party_id = ? ${bf.clause}`).all(req.auth!.companyId, req.params.id, ...bf.params) as Array<{ date: string; reference: string; type: string; amount: number }>;
  const rows = [...docs, ...pays].sort((a, b) => a.date.localeCompare(b.date) || a.reference.localeCompare(b.reference));
  let bal = 0;
  const lines = rows.map((r) => {
    const credit = r.type === 'order' || r.type === 'invoice' ? r.amount : 0;
    const debit = r.type === 'return' || r.type === 'payment' ? r.amount : 0;
    bal = round2(bal + credit - debit);
    return { ...r, debit, credit, running_balance: bal };
  });
  res.json({ supplier, lines, balance: bal });
});

// SALES & SALES RETURNS
operationsRouter.get('/sales', requirePermission('sales:view'), (req, res) => {
  const bf = branchFilterSql(req.auth!, 'so.branch_id');
  const rows = db.prepare(`SELECT so.*, c.name AS customer_name, c.code AS customer_code, b.name AS branch_name, w.name AS warehouse_name FROM sales_orders so JOIN customers c ON c.id = so.customer_id JOIN branches b ON b.id = so.branch_id JOIN warehouses w ON w.id = so.warehouse_id WHERE so.company_id = ? ${bf.clause} ORDER BY so.doc_date DESC, so.created_at DESC LIMIT 200`).all(req.auth!.companyId, ...bf.params) as Array<Record<string, unknown> & { id: string }>;
  const lineStmt = db.prepare(`SELECT sol.*, p.sku, p.name AS product_name FROM sales_order_lines sol JOIN products p ON p.id = sol.product_id WHERE sol.sales_order_id = ?`);
  res.json(rows.map((r) => ({ ...r, lines: lineStmt.all(r.id) })));
});

operationsRouter.post('/sales', requirePermission('sales:create'), (req, res) => {
  const { branchId, warehouseId, customerId, docType = 'invoice', docDate, notes = '', postImmediately = true, lines } = req.body || {};
  if (!branchId || !warehouseId || !customerId || !docDate || !Array.isArray(lines) || lines.length === 0) {
    res.status(400).json({ error: 'Branch, warehouse, customer, date, and line items are required.' });
    return;
  }
  if (!assertWarehouseInBranch(req.auth!, warehouseId, branchId)) {
    res.status(403).json({ error: 'Invalid branch or warehouse does not belong to selected branch.' });
    return;
  }
  const customer = db.prepare(`SELECT id, name, credit_limit, balance FROM customers WHERE id = ? AND company_id = ?`).get(customerId, req.auth!.companyId) as { id: string; name: string; credit_limit: number; balance: number } | undefined;
  if (!customer) { res.status(404).json({ error: 'Customer not found.' }); return; }

  try {
    const created = db.transaction(() => {
      let subtotal = 0;
      let taxAmount = 0;
      let totalCogs = 0;
      const computedLines = lines.map((l: { productId: string; quantity: number; unitPrice?: number; discountPct?: number; taxRate?: number; lotNumber?: string }) => {
        const prod = db.prepare(`SELECT id, name, sale_price, cost_price, tax_rate, product_type FROM products WHERE id = ? AND company_id = ?`).get(l.productId, req.auth!.companyId) as { id: string; name: string; sale_price: number; cost_price: number; tax_rate: number; product_type: string } | undefined;
        if (!prod) throw new Error('Product not found.');
        const qty = Number(l.quantity);
        if (!(qty > 0)) throw new Error('Quantity must be greater than zero.');
        const price = l.unitPrice !== undefined ? Number(l.unitPrice) : prod.sale_price;
        const disc = Math.min(Math.max(Number(l.discountPct) || 0, 0), 100);
        const rate = l.taxRate !== undefined ? Number(l.taxRate) : prod.tax_rate;
        const avgCost = prod.product_type === 'service' ? 0 : getWarehouseUnitCost(req.auth!.companyId, warehouseId, prod.id, prod.cost_price);
        const net = round2(qty * price * (1 - disc / 100));
        const tax = round2(net * (rate / 100));
        subtotal = round2(subtotal + net);
        taxAmount = round2(taxAmount + tax);
        totalCogs = round2(totalCogs + qty * avgCost);
        return { prod, qty, price, avgCost, disc, rate, lineTotal: round2(net + tax), lotNumber: l.lotNumber || null };
      });
      const totalAmount = round2(subtotal + taxAmount);

      if (docType === 'invoice' && postImmediately && customer.credit_limit > 0 && customer.balance + totalAmount > customer.credit_limit) {
        throw new Error(`Customer credit limit (${customer.credit_limit.toFixed(2)}) would be exceeded.`);
      }

      const soId = newId('so');
      const seqKey = docType === 'quotation' ? 'sales_quote' : docType === 'order' ? 'sales_order' : 'sales_invoice';
      const docNumber = nextDocNumber(req.auth!.companyId, seqKey);
      const status = docType === 'invoice' && postImmediately ? 'posted' : 'draft';

      db.prepare(`INSERT INTO sales_orders (id, company_id, branch_id, warehouse_id, customer_id, doc_number, doc_type, doc_date, due_date, status, subtotal, tax_amount, total_amount, notes, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(soId, req.auth!.companyId, branchId, warehouseId, customerId, docNumber, docType, docDate, docDate, status, subtotal, taxAmount, totalAmount, notes, req.auth!.user.id);
      const insLine = db.prepare(`INSERT INTO sales_order_lines (id, sales_order_id, product_id, description, quantity, unit_price, unit_cost, discount_pct, tax_rate, line_total, lot_number) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
      for (const cl of computedLines) insLine.run(newId('sol'), soId, cl.prod.id, cl.prod.name, cl.qty, cl.price, cl.avgCost, cl.disc, cl.rate, cl.lineTotal, cl.lotNumber);

      if (status === 'posted') {
        for (const cl of computedLines) {
          if (cl.prod.product_type !== 'service') {
            adjustStockBalance({ companyId: req.auth!.companyId, branchId, warehouseId, productId: cl.prod.id, movementType: 'issue', deltaQty: -cl.qty, unitCost: cl.avgCost, lotNumber: cl.lotNumber, reference: docNumber, sourceModule: 'sales', sourceId: soId, createdBy: req.auth!.user.id });
          }
        }
        const jeLines: Array<{ accountCode: string; debit: number; credit: number; partyType?: 'customer'; partyId?: string }> = [
          { accountCode: '1100', debit: totalAmount, credit: 0, partyType: 'customer', partyId: customerId },
          { accountCode: '4010', debit: 0, credit: subtotal },
        ];
        if (taxAmount > 0) jeLines.push({ accountCode: '2100', debit: 0, credit: taxAmount });
        if (totalCogs > 0) {
          jeLines.push({ accountCode: '5010', debit: totalCogs, credit: 0 });
          jeLines.push({ accountCode: '1200', debit: 0, credit: totalCogs });
        }
        const je = createJournalEntry({ companyId: req.auth!.companyId, branchId, entryDate: docDate, reference: docNumber, description: `Sales Invoice ${docNumber} — ${customer.name}`, sourceModule: 'sales', sourceId: soId, createdBy: req.auth!.user.id, lines: jeLines });
        db.prepare(`UPDATE sales_orders SET journal_entry_id = ? WHERE id = ?`).run(je.id, soId);
        db.prepare(`UPDATE customers SET balance = balance + ? WHERE id = ?`).run(totalAmount, customerId);
      }
      logAudit({ companyId: req.auth!.companyId, branchId, userId: req.auth!.user.id, userName: req.auth!.user.full_name, module: 'sales', action: status === 'posted' ? 'post' : 'create', entityType: docType, entityId: soId, summary: `Created ${docType} ${docNumber} (${totalAmount.toFixed(2)}).` });
      return { id: soId, doc_number: docNumber, status, total_amount: totalAmount };
    })();
    res.status(201).json(created);
  } catch (err) { res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to create sales document.' }); }
});

operationsRouter.post('/sales/:id/convert', requirePermission('sales:create'), (req, res) => {
  const so = db.prepare(`SELECT so.*, c.name AS customer_name, c.credit_limit, c.balance FROM sales_orders so JOIN customers c ON c.id = so.customer_id WHERE so.id = ? AND so.company_id = ?`).get(req.params.id, req.auth!.companyId) as { id: string; branch_id: string; warehouse_id: string; customer_id: string; customer_name: string; credit_limit: number; balance: number; doc_number: string; doc_type: string; doc_date: string; status: string; subtotal: number; tax_amount: number; total_amount: number } | undefined;
  if (!so || so.status !== 'draft') { res.status(400).json({ error: 'Only draft sales documents can be converted to posted invoices.' }); return; }
  if (!assertWarehouseInBranch(req.auth!, so.warehouse_id, so.branch_id)) { res.status(403).json({ error: 'Access denied to document branch.' }); return; }

  try {
    const out = db.transaction(() => {
      if (so.credit_limit > 0 && so.balance + so.total_amount > so.credit_limit) {
        throw new Error(`Customer credit limit (${so.credit_limit.toFixed(2)}) would be exceeded.`);
      }
      const lines = db.prepare(`SELECT sol.*, p.product_type, p.cost_price FROM sales_order_lines sol JOIN products p ON p.id = sol.product_id WHERE sol.sales_order_id = ?`).all(so.id) as Array<{ id: string; product_id: string; quantity: number; lot_number: string | null; product_type: string; cost_price: number }>;
      let totalCogs = 0;
      const invoiceNumber = so.doc_type === 'invoice' ? so.doc_number : nextDocNumber(req.auth!.companyId, 'sales_invoice');
      for (const l of lines) {
        if (l.product_type !== 'service') {
          const avgCost = getWarehouseUnitCost(req.auth!.companyId, so.warehouse_id, l.product_id, l.cost_price);
          totalCogs = round2(totalCogs + l.quantity * avgCost);
          adjustStockBalance({ companyId: req.auth!.companyId, branchId: so.branch_id, warehouseId: so.warehouse_id, productId: l.product_id, movementType: 'issue', deltaQty: -l.quantity, unitCost: avgCost, lotNumber: l.lot_number, reference: invoiceNumber, sourceModule: 'sales', sourceId: so.id, createdBy: req.auth!.user.id });
          db.prepare(`UPDATE sales_order_lines SET unit_cost = ? WHERE id = ?`).run(avgCost, l.id);
        }
      }
      const jeLines: Array<{ accountCode: string; debit: number; credit: number; partyType?: 'customer'; partyId?: string }> = [
        { accountCode: '1100', debit: so.total_amount, credit: 0, partyType: 'customer', partyId: so.customer_id },
        { accountCode: '4010', debit: 0, credit: so.subtotal },
      ];
      if (so.tax_amount > 0) jeLines.push({ accountCode: '2100', debit: 0, credit: so.tax_amount });
      if (totalCogs > 0) jeLines.push({ accountCode: '5010', debit: totalCogs, credit: 0 }, { accountCode: '1200', debit: 0, credit: totalCogs });

      const je = createJournalEntry({ companyId: req.auth!.companyId, branchId: so.branch_id, entryDate: new Date().toISOString().slice(0, 10), reference: invoiceNumber, description: `Sales Invoice ${invoiceNumber} — ${so.customer_name}`, sourceModule: 'sales', sourceId: so.id, createdBy: req.auth!.user.id, lines: jeLines });
      db.prepare(`UPDATE sales_orders SET doc_type = 'invoice', doc_number = ?, status = 'posted', journal_entry_id = ? WHERE id = ?`).run(invoiceNumber, je.id, so.id);
      db.prepare(`UPDATE customers SET balance = balance + ? WHERE id = ?`).run(so.total_amount, so.customer_id);
      logAudit({ companyId: req.auth!.companyId, branchId: so.branch_id, userId: req.auth!.user.id, userName: req.auth!.user.full_name, module: 'sales', action: 'convert', entityType: 'invoice', entityId: so.id, summary: `Converted ${so.doc_number} to posted invoice ${invoiceNumber}.` });
      return { ok: true, doc_number: invoiceNumber, status: 'posted' };
    })();
    res.json(out);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to convert sales document.' });
  }
});

operationsRouter.post('/sales/:id/cancel', requirePermission('sales:create'), (req, res) => {
  const so = db.prepare(`SELECT id, branch_id, doc_number, status FROM sales_orders WHERE id = ? AND company_id = ?`).get(req.params.id, req.auth!.companyId) as { id: string; branch_id: string; doc_number: string; status: string } | undefined;
  if (!so || so.status !== 'draft') { res.status(400).json({ error: 'Only draft documents can be cancelled.' }); return; }
  if (!assertBranchAccess(req.auth!, so.branch_id)) { res.status(403).json({ error: 'Access denied.' }); return; }
  db.prepare(`UPDATE sales_orders SET status = 'cancelled' WHERE id = ?`).run(so.id);
  logAudit({ companyId: req.auth!.companyId, branchId: so.branch_id, userId: req.auth!.user.id, userName: req.auth!.user.full_name, module: 'sales', action: 'cancel', entityType: 'sales_order', entityId: so.id, summary: `Cancelled draft ${so.doc_number}.` });
  res.json({ ok: true });
});

operationsRouter.post('/sales/return', requirePermission('sales:create'), (req, res) => {
  const { branchId, warehouseId, customerId, sourceDocId = null, docDate, notes = '', lines } = req.body || {};
  if (!branchId || !warehouseId || !customerId || !docDate || !Array.isArray(lines) || lines.length === 0) {
    res.status(400).json({ error: 'Branch, warehouse, customer, date, and returned lines are required.' });
    return;
  }
  if (!assertWarehouseInBranch(req.auth!, warehouseId, branchId)) {
    res.status(403).json({ error: 'Invalid branch or warehouse does not belong to selected branch.' });
    return;
  }
  const customer = db.prepare(`SELECT id, name FROM customers WHERE id = ? AND company_id = ?`).get(customerId, req.auth!.companyId) as { id: string; name: string } | undefined;
  if (!customer) { res.status(404).json({ error: 'Customer not found.' }); return; }

  try {
    const created = db.transaction(() => {
      // Enforce over-return cap against source invoice if linked
      const maxReturnable = new Map<string, number>();
      const sourceUnitCost = new Map<string, number>();
      if (sourceDocId) {
        const src = db.prepare(`SELECT id, customer_id, doc_type, status FROM sales_orders WHERE id = ? AND company_id = ?`).get(sourceDocId, req.auth!.companyId) as { id: string; customer_id: string; doc_type: string; status: string } | undefined;
        if (!src || src.customer_id !== customerId || src.doc_type !== 'invoice' || !['posted', 'partial', 'paid'].includes(src.status)) {
          throw new Error('Source sales invoice is invalid for return.');
        }
        const srcLines = db.prepare(`SELECT product_id, SUM(quantity) AS qty, MAX(unit_cost) AS cost FROM sales_order_lines WHERE sales_order_id = ? GROUP BY product_id`).all(sourceDocId) as Array<{ product_id: string; qty: number; cost: number }>;
        const priorRets = db.prepare(`SELECT sol.product_id, COALESCE(SUM(sol.quantity), 0) AS qty FROM sales_order_lines sol JOIN sales_orders so ON so.id = sol.sales_order_id WHERE so.company_id = ? AND so.doc_type = 'return' AND so.source_doc_id = ? GROUP BY sol.product_id`).all(req.auth!.companyId, sourceDocId) as Array<{ product_id: string; qty: number }>;
        const priorMap = new Map(priorRets.map((r) => [r.product_id, r.qty]));
        for (const sl of srcLines) {
          maxReturnable.set(sl.product_id, round2(sl.qty - (priorMap.get(sl.product_id) || 0)));
          if (sl.cost > 0) sourceUnitCost.set(sl.product_id, sl.cost);
        }
      }

      let subtotal = 0;
      let taxAmount = 0;
      let totalCogs = 0;
      const requestedByProd = new Map<string, number>();
      const computed = lines.map((l: { productId: string; quantity: number; unitPrice?: number; taxRate?: number }) => {
        const prod = db.prepare(`SELECT id, name, sale_price, cost_price, tax_rate, product_type FROM products WHERE id = ? AND company_id = ?`).get(l.productId, req.auth!.companyId) as { id: string; name: string; sale_price: number; cost_price: number; tax_rate: number; product_type: string } | undefined;
        if (!prod) throw new Error('Product not found.');
        const qty = Number(l.quantity);
        if (!(qty > 0)) throw new Error('Return quantity must be positive.');
        requestedByProd.set(prod.id, round2((requestedByProd.get(prod.id) || 0) + qty));
        if (sourceDocId) {
          const allowed = maxReturnable.get(prod.id) ?? 0;
          if ((requestedByProd.get(prod.id) || 0) > allowed + 0.0001) {
            throw new Error(`Return quantity exceeds remaining returnable quantity (${allowed}) for ${prod.name}.`);
          }
        }
        const price = l.unitPrice !== undefined ? Number(l.unitPrice) : prod.sale_price;
        const rate = l.taxRate !== undefined ? Number(l.taxRate) : prod.tax_rate;
        const unitCost = prod.product_type === 'service' ? 0 : (sourceUnitCost.get(prod.id) ?? getWarehouseUnitCost(req.auth!.companyId, warehouseId, prod.id, prod.cost_price));
        const net = round2(qty * price);
        const tax = round2(net * (rate / 100));
        subtotal = round2(subtotal + net);
        taxAmount = round2(taxAmount + tax);
        totalCogs = round2(totalCogs + qty * unitCost);
        return { prod, qty, price, unitCost, rate, lineTotal: round2(net + tax) };
      });
      const totalAmount = round2(subtotal + taxAmount);

      const retId = newId('so');
      const docNumber = nextDocNumber(req.auth!.companyId, 'sales_return');
      db.prepare(`INSERT INTO sales_orders (id, company_id, branch_id, warehouse_id, customer_id, doc_number, doc_type, source_doc_id, doc_date, due_date, status, subtotal, tax_amount, total_amount, paid_amount, notes, created_by) VALUES (?, ?, ?, ?, ?, ?, 'return', ?, ?, ?, 'returned', ?, ?, ?, 0, ?, ?)`).run(retId, req.auth!.companyId, branchId, warehouseId, customerId, docNumber, sourceDocId || null, docDate, docDate, subtotal, taxAmount, totalAmount, notes, req.auth!.user.id);

      const ins = db.prepare(`INSERT INTO sales_order_lines (id, sales_order_id, product_id, description, quantity, unit_price, unit_cost, discount_pct, tax_rate, line_total) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`);
      for (const cl of computed) {
        ins.run(newId('sol'), retId, cl.prod.id, cl.prod.name, cl.qty, cl.price, cl.unitCost, cl.rate, cl.lineTotal);
        if (cl.prod.product_type !== 'service') {
          adjustStockBalance({ companyId: req.auth!.companyId, branchId, warehouseId, productId: cl.prod.id, movementType: 'return', deltaQty: cl.qty, unitCost: cl.unitCost, reference: docNumber, sourceModule: 'sales_return', sourceId: retId, notes, createdBy: req.auth!.user.id });
        }
      }

      const jeLines: Array<{ accountCode: string; debit: number; credit: number; partyType?: 'customer'; partyId?: string }> = [
        { accountCode: '4050', debit: subtotal, credit: 0 },
        { accountCode: '1100', debit: 0, credit: totalAmount, partyType: 'customer', partyId: customerId },
      ];
      if (taxAmount > 0) jeLines.push({ accountCode: '2100', debit: taxAmount, credit: 0 });
      if (totalCogs > 0) {
        jeLines.push({ accountCode: '1200', debit: totalCogs, credit: 0 });
        jeLines.push({ accountCode: '5010', debit: 0, credit: totalCogs });
      }
      const je = createJournalEntry({ companyId: req.auth!.companyId, branchId, entryDate: docDate, reference: docNumber, description: `Sales Return / Credit Note ${docNumber} — ${customer.name}`, sourceModule: 'sales_return', sourceId: retId, createdBy: req.auth!.user.id, lines: jeLines });
      db.prepare(`UPDATE sales_orders SET journal_entry_id = ? WHERE id = ?`).run(je.id, retId);
      db.prepare(`UPDATE customers SET balance = balance - ? WHERE id = ?`).run(totalAmount, customerId);

      logAudit({ companyId: req.auth!.companyId, branchId, userId: req.auth!.user.id, userName: req.auth!.user.full_name, module: 'sales', action: 'return', entityType: 'sales_return', entityId: retId, summary: `Posted sales return ${docNumber} (${totalAmount.toFixed(2)}).` });
      return { id: retId, doc_number: docNumber, total_amount: totalAmount, journal_entry_number: je.entry_number };
    })();
    res.status(201).json(created);
  } catch (err) { res.status(400).json({ error: err instanceof Error ? err.message : 'Sales return failed.' }); }
});

// PURCHASING & PURCHASE RETURNS
operationsRouter.get('/purchases', requirePermission('purchasing:view'), (req, res) => {
  const bf = branchFilterSql(req.auth!, 'po.branch_id');
  const rows = db.prepare(`SELECT po.*, s.name AS supplier_name, s.code AS supplier_code, b.name AS branch_name, w.name AS warehouse_name FROM purchase_orders po JOIN suppliers s ON s.id = po.supplier_id JOIN branches b ON b.id = po.branch_id JOIN warehouses w ON w.id = po.warehouse_id WHERE po.company_id = ? ${bf.clause} ORDER BY po.doc_date DESC, po.created_at DESC LIMIT 200`).all(req.auth!.companyId, ...bf.params) as Array<Record<string, unknown> & { id: string }>;
  const lineStmt = db.prepare(`SELECT pol.*, p.sku, p.name AS product_name FROM purchase_order_lines pol JOIN products p ON p.id = pol.product_id WHERE pol.purchase_order_id = ?`);
  res.json(rows.map((r) => ({ ...r, lines: lineStmt.all(r.id) })));
});

operationsRouter.post('/purchases', requirePermission('purchasing:create'), (req, res) => {
  const { branchId, warehouseId, supplierId, docType = 'order', docDate, notes = '', lines } = req.body || {};
  if (!branchId || !warehouseId || !supplierId || !docDate || !Array.isArray(lines) || lines.length === 0) {
    res.status(400).json({ error: 'Branch, warehouse, supplier, date, and line items are required.' });
    return;
  }
  if (!assertWarehouseInBranch(req.auth!, warehouseId, branchId) || !db.prepare(`SELECT id FROM suppliers WHERE id = ? AND company_id = ?`).get(supplierId, req.auth!.companyId)) {
    res.status(403).json({ error: 'Invalid branch, warehouse, or supplier.' });
    return;
  }
  try {
    const created = db.transaction(() => {
      let subtotal = 0;
      let taxAmount = 0;
      const computed = lines.map((l: { productId: string; quantity: number; unitCost?: number; taxRate?: number; lotNumber?: string; expiryDate?: string }) => {
        const prod = db.prepare(`SELECT id, name, cost_price, tax_rate FROM products WHERE id = ? AND company_id = ?`).get(l.productId, req.auth!.companyId) as { id: string; name: string; cost_price: number; tax_rate: number } | undefined;
        if (!prod) throw new Error('Product not found.');
        const qty = Number(l.quantity);
        if (!(qty > 0)) throw new Error('Quantity must be positive.');
        const cost = l.unitCost !== undefined ? Number(l.unitCost) : prod.cost_price;
        const rate = l.taxRate !== undefined ? Number(l.taxRate) : prod.tax_rate;
        const net = round2(qty * cost);
        const tax = round2(net * (rate / 100));
        subtotal = round2(subtotal + net);
        taxAmount = round2(taxAmount + tax);
        return { prod, qty, cost, rate, lineTotal: round2(net + tax), lotNumber: l.lotNumber || null, expiryDate: l.expiryDate || null };
      });
      const total = round2(subtotal + taxAmount);
      const poId = newId('po');
      const docNumber = nextDocNumber(req.auth!.companyId, docType === 'request' ? 'purchase_request' : 'purchase_order');
      db.prepare(`INSERT INTO purchase_orders (id, company_id, branch_id, warehouse_id, supplier_id, doc_number, doc_type, doc_date, status, subtotal, tax_amount, total_amount, notes, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending_approval', ?, ?, ?, ?, ?)`).run(poId, req.auth!.companyId, branchId, warehouseId, supplierId, docNumber, docType, docDate, subtotal, taxAmount, total, notes, req.auth!.user.id);
      const ins = db.prepare(`INSERT INTO purchase_order_lines (id, purchase_order_id, product_id, quantity, received_qty, unit_cost, tax_rate, line_total, lot_number, expiry_date) VALUES (?, ?, ?, ?, 0, ?, ?, ?, ?, ?)`);
      for (const cl of computed) ins.run(newId('pol'), poId, cl.prod.id, cl.qty, cl.cost, cl.rate, cl.lineTotal, cl.lotNumber, cl.expiryDate);

      createNotification({ companyId: req.auth!.companyId, branchId, category: 'approval', title: `Purchase ${docNumber} Pending Approval`, message: `Total: ${total.toFixed(2)}.`, severity: 'info', linkModule: 'purchasing' });
      logAudit({ companyId: req.auth!.companyId, branchId, userId: req.auth!.user.id, userName: req.auth!.user.full_name, module: 'purchasing', action: 'create', entityType: docType, entityId: poId, summary: `Created ${docNumber} (${total.toFixed(2)}).` });
      return { id: poId, doc_number: docNumber, status: 'pending_approval' };
    })();
    res.status(201).json(created);
  } catch (err) { res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to create purchase document.' }); }
});

operationsRouter.post('/purchases/:id/approve', requirePermission('purchasing:approve'), (req, res) => {
  const po = db.prepare(`SELECT id, doc_number, branch_id, status FROM purchase_orders WHERE id = ? AND company_id = ?`).get(req.params.id, req.auth!.companyId) as { id: string; doc_number: string; branch_id: string; status: string } | undefined;
  if (!po || po.status !== 'pending_approval') { res.status(400).json({ error: 'Purchase document is not pending approval.' }); return; }
  if (!assertBranchAccess(req.auth!, po.branch_id)) { res.status(403).json({ error: 'Access denied to branch.' }); return; }
  db.prepare(`UPDATE purchase_orders SET status = 'approved', doc_type = 'order', approved_by = ? WHERE id = ?`).run(req.auth!.user.id, po.id);
  logAudit({ companyId: req.auth!.companyId, branchId: po.branch_id, userId: req.auth!.user.id, userName: req.auth!.user.full_name, module: 'purchasing', action: 'approve', entityType: 'purchase_order', entityId: po.id, summary: `Approved ${po.doc_number}.` });
  res.json({ ok: true });
});

operationsRouter.post('/purchases/:id/cancel', requirePermission('purchasing:create'), (req, res) => {
  const po = db.prepare(`SELECT id, doc_number, branch_id, status FROM purchase_orders WHERE id = ? AND company_id = ?`).get(req.params.id, req.auth!.companyId) as { id: string; doc_number: string; branch_id: string; status: string } | undefined;
  if (!po || !['draft', 'pending_approval'].includes(po.status)) { res.status(400).json({ error: 'Only draft or pending purchase orders can be cancelled.' }); return; }
  if (!assertBranchAccess(req.auth!, po.branch_id)) { res.status(403).json({ error: 'Access denied to branch.' }); return; }
  db.prepare(`UPDATE purchase_orders SET status = 'cancelled' WHERE id = ?`).run(po.id);
  logAudit({ companyId: req.auth!.companyId, branchId: po.branch_id, userId: req.auth!.user.id, userName: req.auth!.user.full_name, module: 'purchasing', action: 'cancel', entityType: 'purchase_order', entityId: po.id, summary: `Cancelled ${po.doc_number}.` });
  res.json({ ok: true });
});

operationsRouter.post('/purchases/:id/receive', requirePermission('purchasing:receive'), (req, res) => {
  const po = db.prepare(`SELECT po.*, s.name AS supplier_name FROM purchase_orders po JOIN suppliers s ON s.id = po.supplier_id WHERE po.id = ? AND po.company_id = ?`).get(req.params.id, req.auth!.companyId) as { id: string; branch_id: string; warehouse_id: string; supplier_id: string; supplier_name: string; doc_number: string; status: string; subtotal: number; tax_amount: number; total_amount: number } | undefined;
  if (!po) { res.status(404).json({ error: 'Purchase order not found.' }); return; }
  if (!assertBranchAccess(req.auth!, po.branch_id)) { res.status(403).json({ error: 'Access denied to branch.' }); return; }

  const { strictPoApproval } = getCompanyPolicies(req.auth!.companyId);
  const allowedStatuses = strictPoApproval ? ['approved'] : ['approved', 'pending_approval'];
  if (!allowedStatuses.includes(po.status)) {
    res.status(400).json({ error: strictPoApproval ? 'Purchase order must be approved before receiving goods.' : 'Only approved purchase orders can be received.' });
    return;
  }

  const lines = db.prepare(`SELECT * FROM purchase_order_lines WHERE purchase_order_id = ?`).all(po.id) as Array<{ id: string; product_id: string; quantity: number; unit_cost: number; lot_number: string | null; expiry_date: string | null }>;

  try {
    db.transaction(() => {
      for (const l of lines) {
        adjustStockBalance({ companyId: req.auth!.companyId, branchId: po.branch_id, warehouseId: po.warehouse_id, productId: l.product_id, movementType: 'receipt', deltaQty: l.quantity, unitCost: l.unit_cost, lotNumber: l.lot_number, expiryDate: l.expiry_date, reference: po.doc_number, sourceModule: 'purchasing', sourceId: po.id, createdBy: req.auth!.user.id });
        db.prepare(`UPDATE purchase_order_lines SET received_qty = quantity WHERE id = ?`).run(l.id);
      }
      const jeLines: Array<{ accountCode: string; debit: number; credit: number; partyType?: 'supplier'; partyId?: string }> = [
        { accountCode: '1200', debit: po.subtotal, credit: 0 },
        { accountCode: '2010', debit: 0, credit: po.total_amount, partyType: 'supplier', partyId: po.supplier_id },
      ];
      if (po.tax_amount > 0) jeLines.push({ accountCode: '1300', debit: po.tax_amount, credit: 0 });
      const je = createJournalEntry({ companyId: req.auth!.companyId, branchId: po.branch_id, entryDate: new Date().toISOString().slice(0, 10), reference: po.doc_number, description: `Goods Receipt & Bill ${po.doc_number} — ${po.supplier_name}`, sourceModule: 'purchasing', sourceId: po.id, createdBy: req.auth!.user.id, lines: jeLines });
      db.prepare(`UPDATE purchase_orders SET status = 'received', journal_entry_id = ? WHERE id = ?`).run(je.id, po.id);
      db.prepare(`UPDATE suppliers SET balance = balance + ? WHERE id = ?`).run(po.total_amount, po.supplier_id);
      logAudit({ companyId: req.auth!.companyId, branchId: po.branch_id, userId: req.auth!.user.id, userName: req.auth!.user.full_name, module: 'purchasing', action: 'receive', entityType: 'purchase_order', entityId: po.id, summary: `Received ${po.doc_number} and posted JE ${je.entry_number}.` });
    })();
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Goods receipt failed.' });
  }
});

operationsRouter.post('/purchases/return', requirePermission('purchasing:create'), (req, res) => {
  const { branchId, warehouseId, supplierId, sourceDocId = null, docDate, notes = '', lines } = req.body || {};
  if (!branchId || !warehouseId || !supplierId || !docDate || !Array.isArray(lines) || lines.length === 0) {
    res.status(400).json({ error: 'Branch, warehouse, supplier, date, and returned lines are required.' });
    return;
  }
  if (!assertWarehouseInBranch(req.auth!, warehouseId, branchId)) {
    res.status(403).json({ error: 'Invalid branch or warehouse does not belong to selected branch.' });
    return;
  }
  const supplier = db.prepare(`SELECT id, name FROM suppliers WHERE id = ? AND company_id = ?`).get(supplierId, req.auth!.companyId) as { id: string; name: string } | undefined;
  if (!supplier) { res.status(404).json({ error: 'Supplier not found.' }); return; }

  try {
    const created = db.transaction(() => {
      const maxReturnable = new Map<string, number>();
      if (sourceDocId) {
        const src = db.prepare(`SELECT id, supplier_id, doc_type, status FROM purchase_orders WHERE id = ? AND company_id = ?`).get(sourceDocId, req.auth!.companyId) as { id: string; supplier_id: string; doc_type: string; status: string } | undefined;
        if (!src || src.supplier_id !== supplierId || src.doc_type === 'return' || !['received', 'partial', 'paid'].includes(src.status)) {
          throw new Error('Source purchase order is invalid for return.');
        }
        const srcLines = db.prepare(`SELECT product_id, SUM(received_qty) AS qty FROM purchase_order_lines WHERE purchase_order_id = ? GROUP BY product_id`).all(sourceDocId) as Array<{ product_id: string; qty: number }>;
        const priorRets = db.prepare(`SELECT pol.product_id, COALESCE(SUM(pol.quantity), 0) AS qty FROM purchase_order_lines pol JOIN purchase_orders po ON po.id = pol.purchase_order_id WHERE po.company_id = ? AND po.doc_type = 'return' AND po.source_doc_id = ? GROUP BY pol.product_id`).all(req.auth!.companyId, sourceDocId) as Array<{ product_id: string; qty: number }>;
        const priorMap = new Map(priorRets.map((r) => [r.product_id, r.qty]));
        for (const sl of srcLines) {
          maxReturnable.set(sl.product_id, round2(sl.qty - (priorMap.get(sl.product_id) || 0)));
        }
      }

      let subtotal = 0;
      let taxAmount = 0;
      const requestedByProd = new Map<string, number>();
      const computed = lines.map((l: { productId: string; quantity: number; unitCost?: number; taxRate?: number }) => {
        const prod = db.prepare(`SELECT id, name, cost_price, tax_rate FROM products WHERE id = ? AND company_id = ?`).get(l.productId, req.auth!.companyId) as { id: string; name: string; cost_price: number; tax_rate: number } | undefined;
        if (!prod) throw new Error('Product not found.');
        const qty = Number(l.quantity);
        if (!(qty > 0)) throw new Error('Return quantity must be positive.');
        requestedByProd.set(prod.id, round2((requestedByProd.get(prod.id) || 0) + qty));
        if (sourceDocId) {
          const allowed = maxReturnable.get(prod.id) ?? 0;
          if ((requestedByProd.get(prod.id) || 0) > allowed + 0.0001) {
            throw new Error(`Return quantity exceeds remaining returnable quantity (${allowed}) for ${prod.name}.`);
          }
        }
        const cost = l.unitCost !== undefined ? Number(l.unitCost) : getWarehouseUnitCost(req.auth!.companyId, warehouseId, prod.id, prod.cost_price);
        const rate = l.taxRate !== undefined ? Number(l.taxRate) : prod.tax_rate;
        const net = round2(qty * cost);
        const tax = round2(net * (rate / 100));
        subtotal = round2(subtotal + net);
        taxAmount = round2(taxAmount + tax);
        return { prod, qty, cost, rate, lineTotal: round2(net + tax) };
      });
      const total = round2(subtotal + taxAmount);

      const retId = newId('po');
      const docNumber = nextDocNumber(req.auth!.companyId, 'purchase_return');
      db.prepare(`INSERT INTO purchase_orders (id, company_id, branch_id, warehouse_id, supplier_id, doc_number, doc_type, source_doc_id, doc_date, status, subtotal, tax_amount, total_amount, notes, created_by) VALUES (?, ?, ?, ?, ?, ?, 'return', ?, ?, 'returned', ?, ?, ?, ?, ?)`).run(retId, req.auth!.companyId, branchId, warehouseId, supplierId, docNumber, sourceDocId || null, docDate, subtotal, taxAmount, total, notes, req.auth!.user.id);

      const ins = db.prepare(`INSERT INTO purchase_order_lines (id, purchase_order_id, product_id, quantity, received_qty, unit_cost, tax_rate, line_total) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
      for (const cl of computed) {
        ins.run(newId('pol'), retId, cl.prod.id, cl.qty, cl.qty, cl.cost, cl.rate, cl.lineTotal);
        adjustStockBalance({ companyId: req.auth!.companyId, branchId, warehouseId, productId: cl.prod.id, movementType: 'return', deltaQty: -cl.qty, unitCost: cl.cost, reference: docNumber, sourceModule: 'purchase_return', sourceId: retId, notes, createdBy: req.auth!.user.id });
      }

      const jeLines: Array<{ accountCode: string; debit: number; credit: number; partyType?: 'supplier'; partyId?: string }> = [
        { accountCode: '2010', debit: total, credit: 0, partyType: 'supplier', partyId: supplierId },
        { accountCode: '1200', debit: 0, credit: subtotal },
      ];
      if (taxAmount > 0) jeLines.push({ accountCode: '1300', debit: 0, credit: taxAmount });
      const je = createJournalEntry({ companyId: req.auth!.companyId, branchId, entryDate: docDate, reference: docNumber, description: `Purchase Return / Debit Note ${docNumber} — ${supplier.name}`, sourceModule: 'purchase_return', sourceId: retId, createdBy: req.auth!.user.id, lines: jeLines });
      db.prepare(`UPDATE purchase_orders SET journal_entry_id = ? WHERE id = ?`).run(je.id, retId);
      db.prepare(`UPDATE suppliers SET balance = balance - ? WHERE id = ?`).run(total, supplierId);

      logAudit({ companyId: req.auth!.companyId, branchId, userId: req.auth!.user.id, userName: req.auth!.user.full_name, module: 'purchasing', action: 'return', entityType: 'purchase_return', entityId: retId, summary: `Posted purchase return ${docNumber} (${total.toFixed(2)}).` });
      return { id: retId, doc_number: docNumber, total_amount: total, journal_entry_number: je.entry_number };
    })();
    res.status(201).json(created);
  } catch (err) { res.status(400).json({ error: err instanceof Error ? err.message : 'Purchase return failed.' }); }
});
