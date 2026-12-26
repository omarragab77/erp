import React, { useCallback, useEffect, useState } from 'react';
import { ArrowRightCircle, Banknote, FileText, Pencil, Plus, Undo2, X } from 'lucide-react';
import type { Language, SessionPayload } from '../../shared/types.ts';
import { api, formatDate, formatMoney, todayIso } from '../lib/api.ts';
import { createTranslator } from '../i18n/translations.ts';
import { Button, DataTable, ErrorBanner, Field, Input, Modal, PageHeader, SegmentedTabs, Select, StatusText } from '../components/ui.tsx';

interface Customer { id: string; code: string; name: string; email: string; phone: string; credit_limit: number; balance: number; }
interface Product { id: string; sku: string; name: string; sale_price: number; tax_rate: number; }
interface SalesDoc {
  id: string;
  doc_number: string;
  doc_type: string;
  doc_date: string;
  source_doc_id?: string | null;
  branch_id: string;
  warehouse_id: string;
  customer_id: string;
  customer_name: string;
  branch_name: string;
  subtotal: number;
  tax_amount: number;
  total_amount: number;
  paid_amount: number;
  status: string;
  lines: Array<{ product_id: string; sku: string; product_name: string; quantity: number; unit_price: number; tax_rate: number }>;
}

interface StatementRes {
  customer: Customer;
  balance: number;
  lines: Array<{ date: string; reference: string; type: string; debit: number; credit: number; running_balance: number }>;
}

export function SalesView({
  session,
  lang,
  branchKey,
  onToast,
}: {
  session: SessionPayload;
  lang: Language;
  branchKey: string;
  onToast: (msg: string) => void;
}) {
  const t = createTranslator(lang);
  const currency = session.company.currency;
  const [tab, setTab] = useState('docs');
  const [error, setError] = useState<string | null>(null);

  const [docs, setDocs] = useState<SalesDoc[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [products, setProducts] = useState<Product[]>([]);

  const [saleModal, setSaleModal] = useState(false);
  const [saleForm, setSaleForm] = useState({
    branchId: session.branches[0]?.id || '',
    warehouseId: session.warehouses[0]?.id || '',
    customerId: '',
    docType: 'invoice',
    docDate: todayIso(),
    notes: '',
    lines: [{ productId: '', quantity: 1, unitPrice: 0, discountPct: 0, taxRate: session.company.tax_rate || 15 }],
  });

  const [custModal, setCustModal] = useState(false);
  const [editingCust, setEditingCust] = useState<Customer | null>(null);
  const [custForm, setCustForm] = useState({ name: '', email: '', phone: '', credit_limit: 0 });

  const [payModal, setPayModal] = useState<SalesDoc | null>(null);
  const [payForm, setPayForm] = useState({ amount: 0, method: 'bank', paymentDate: todayIso(), reference: '' });

  const [retModal, setRetModal] = useState<SalesDoc | null>(null);
  const [retMaxByProd, setRetMaxByProd] = useState<Record<string, number>>({});
  const [retForm, setRetForm] = useState({
    branchId: session.branches[0]?.id || '',
    warehouseId: session.warehouses[0]?.id || '',
    customerId: '',
    docDate: todayIso(),
    notes: '',
    lines: [] as Array<{ productId: string; quantity: number; unitPrice: number; taxRate: number }>,
  });

  const [stmt, setStmt] = useState<StatementRes | null>(null);

  const loadAll = useCallback(async () => {
    setError(null);
    try {
      const [d, c, p] = await Promise.all([
        api<SalesDoc[]>('/sales'),
        api<Customer[]>('/customers'),
        api<Product[]>('/products'),
      ]);
      setDocs(d);
      setCustomers(c);
      setProducts(p);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load sales.');
    }
  }, []);

  useEffect(() => {
    loadAll();
  }, [branchKey, loadAll]);

  const openNewSale = () => {
    const p0 = products[0];
    setSaleForm({
      branchId: session.branches[0]?.id || '',
      warehouseId: session.warehouses[0]?.id || '',
      customerId: customers[0]?.id || '',
      docType: 'invoice',
      docDate: todayIso(),
      notes: '',
      lines: [{ productId: p0?.id || '', quantity: 1, unitPrice: p0?.sale_price || 0, discountPct: 0, taxRate: p0?.tax_rate ?? session.company.tax_rate ?? 15 }],
    });
    setSaleModal(true);
  };

  const openNewCustomer = () => {
    setEditingCust(null);
    setCustForm({ name: '', email: '', phone: '', credit_limit: 0 });
    setCustModal(true);
  };

  const openEditCustomer = (c: Customer) => {
    setEditingCust(c);
    setCustForm({ name: c.name, email: c.email || '', phone: c.phone || '', credit_limit: c.credit_limit || 0 });
    setCustModal(true);
  };

  const openReturn = (doc?: SalesDoc) => {
    if (doc) {
      const returnedTotals: Record<string, number> = {};
      for (const r of docs) {
        if (r.doc_type === 'return' && r.source_doc_id === doc.id) {
          for (const rl of r.lines) {
            returnedTotals[rl.product_id] = (returnedTotals[rl.product_id] || 0) + rl.quantity;
          }
        }
      }
      const maxMap: Record<string, number> = {};
      for (const l of doc.lines) {
        maxMap[l.product_id] = Math.max(0, Number((l.quantity - (returnedTotals[l.product_id] || 0)).toFixed(4)));
      }
      setRetMaxByProd(maxMap);
      setRetModal(doc);
      setRetForm({
        branchId: doc.branch_id,
        warehouseId: doc.warehouse_id,
        customerId: doc.customer_id,
        docDate: todayIso(),
        notes: `${t('returnAction')} ${doc.doc_number}`,
        lines: doc.lines.map((l) => ({
          productId: l.product_id,
          quantity: maxMap[l.product_id] > 0 ? maxMap[l.product_id] : l.quantity,
          unitPrice: l.unit_price,
          taxRate: l.tax_rate,
        })),
      });
    } else {
      setRetMaxByProd({});
      const p0 = products[0];
      setRetModal({ id: '', doc_number: '', doc_type: 'return', doc_date: todayIso(), branch_id: session.branches[0]?.id || '', warehouse_id: session.warehouses[0]?.id || '', customer_id: customers[0]?.id || '', customer_name: '', branch_name: '', subtotal: 0, tax_amount: 0, total_amount: 0, paid_amount: 0, status: 'returned', lines: [] });
      setRetForm({
        branchId: session.branches[0]?.id || '',
        warehouseId: session.warehouses[0]?.id || '',
        customerId: customers[0]?.id || '',
        docDate: todayIso(),
        notes: '',
        lines: p0 ? [{ productId: p0.id, quantity: 1, unitPrice: p0.sale_price, taxRate: p0.tax_rate }] : [],
      });
    }
  };

  const submitSale = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      const res = await api<{ doc_number: string }>('/sales', {
        method: 'POST',
        body: { ...saleForm, postImmediately: saleForm.docType === 'invoice' },
      });
      setSaleModal(false);
      onToast(`${res.doc_number} ${t('save')}`);
      loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create sale.');
    }
  };

  const handleConvert = async (id: string) => {
    setError(null);
    try {
      const res = await api<{ doc_number: string }>(`/sales/${id}/convert`, { method: 'POST' });
      onToast(`${res.doc_number} ${t('st_posted')}`);
      loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Conversion failed.');
    }
  };

  const handleCancelDoc = async (id: string) => {
    setError(null);
    try {
      await api(`/sales/${id}/cancel`, { method: 'POST' });
      onToast(t('st_cancelled'));
      loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Cancellation failed.');
    }
  };

  const submitReturn = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      const res = await api<{ doc_number: string }>('/sales/return', {
        method: 'POST',
        body: { ...retForm, sourceDocId: retModal?.id || null },
      });
      setRetModal(null);
      onToast(`${res.doc_number} ${t('st_posted')}`);
      loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sales return failed.');
    }
  };

  const submitPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payModal) return;
    setError(null);
    try {
      const res = await api<{ payment_number: string }>('/payments', {
        method: 'POST',
        body: {
          branchId: payModal.branch_id,
          paymentType: 'inbound',
          partyType: 'customer',
          partyId: payModal.customer_id,
          paymentDate: payForm.paymentDate,
          amount: Number(payForm.amount),
          method: payForm.method,
          reference: payForm.reference || payModal.doc_number,
          sourceDocId: payModal.id,
        },
      });
      setPayModal(null);
      onToast(`${res.payment_number} ${t('save')}`);
      loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Payment failed.');
    }
  };

  const submitCustomer = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      if (editingCust) {
        await api(`/customers/${editingCust.id}`, { method: 'PATCH', body: custForm });
      } else {
        await api('/customers', { method: 'POST', body: custForm });
      }
      setCustModal(false);
      setEditingCust(null);
      setCustForm({ name: '', email: '', phone: '', credit_limit: 0 });
      onToast(t('save'));
      loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save customer.');
    }
  };

  const viewStatement = async (customerId: string) => {
    try {
      const data = await api<StatementRes>(`/customers/${customerId}/statement`);
      setStmt(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load statement.');
    }
  };

  const docTypeLabel = (dt: string) =>
    dt === 'invoice' ? t('docTypeInvoice') : dt === 'order' ? t('docTypeOrder') : dt === 'quotation' ? t('docTypeQuotation') : t('docTypeReturn');

  return (
    <div>
      <PageHeader
        title={t('mod_sales')}
        actions={
          <>
            <Button variant="secondary" onClick={openNewCustomer}>
              <Plus className="w-4 h-4" /> {t('newCustomer')}
            </Button>
            <Button variant="secondary" onClick={() => openReturn()} disabled={customers.length === 0 || products.length === 0}>
              <Undo2 className="w-4 h-4" /> {t('newSalesReturn')}
            </Button>
            <Button variant="primary" onClick={openNewSale} disabled={customers.length === 0 || products.length === 0}>
              <Plus className="w-4 h-4" /> {t('newSale')}
            </Button>
          </>
        }
      />
      <ErrorBanner message={error} />

      <SegmentedTabs
        active={tab}
        onChange={setTab}
        tabs={[
          { key: 'docs', label: t('tabDocuments'), count: docs.length },
          { key: 'customers', label: t('tabCustomers'), count: customers.length },
        ]}
      />

      {tab === 'docs' && (
        <DataTable
          rowKey={(d) => d.id}
          emptyText={t('emptyState')}
          rows={docs}
          columns={[
            { key: 'num', label: '#', render: (d) => <span className="font-mono text-xs">{d.doc_number}</span> },
            { key: 'type', label: t('type'), render: (d) => <span className="text-xs text-slate-600">{docTypeLabel(d.doc_type)}</span> },
            { key: 'date', label: t('date'), render: (d) => <span className="text-xs">{formatDate(d.doc_date, lang)}</span> },
            { key: 'cust', label: t('tabCustomers'), render: (d) => <span className="font-medium">{d.customer_name}</span> },
            { key: 'tot', label: t('total'), align: 'end', render: (d) => <span className={`tabular-nums font-medium ${d.doc_type === 'return' ? 'text-rose-700' : ''}`}>{d.doc_type === 'return' ? '-' : ''}{formatMoney(d.total_amount, currency, lang)}</span> },
            { key: 'paid', label: t('paidAmount'), align: 'end', render: (d) => <span className="tabular-nums text-xs text-slate-600">{formatMoney(d.paid_amount, currency, lang)}</span> },
            { key: 'st', label: t('status'), render: (d) => <StatusText status={d.status} label={t(`st_${d.status}`)} /> },
            {
              key: 'act',
              label: t('actions'),
              align: 'end',
              render: (d) => (
                <div className="inline-flex gap-1">
                  {d.status === 'draft' && (
                    <>
                      <Button size="sm" variant="primary" onClick={() => handleConvert(d.id)}>
                        <ArrowRightCircle className="w-3.5 h-3.5" /> {t('convertToInvoice')}
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => handleCancelDoc(d.id)} title={t('cancelDoc')}>
                        <X className="w-3.5 h-3.5 text-rose-600" />
                      </Button>
                    </>
                  )}
                  {d.doc_type === 'invoice' && ['posted', 'partial'].includes(d.status) && (
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => {
                        setPayModal(d);
                        setPayForm({ amount: Math.max(0, Number((d.total_amount - d.paid_amount).toFixed(2))), method: 'bank', paymentDate: todayIso(), reference: d.doc_number });
                      }}
                    >
                      <Banknote className="w-3.5 h-3.5" /> {t('pay')}
                    </Button>
                  )}
                  {d.doc_type === 'invoice' && ['posted', 'partial', 'paid'].includes(d.status) && (
                    <Button size="sm" variant="ghost" onClick={() => openReturn(d)} title={t('returnAction')}>
                      <Undo2 className="w-3.5 h-3.5" /> {t('returnAction')}
                    </Button>
                  )}
                </div>
              ),
            },
          ]}
        />
      )}

      {tab === 'customers' && (
        <DataTable
          rowKey={(c) => c.id}
          emptyText={t('emptyState')}
          rows={customers}
          columns={[
            { key: 'code', label: t('code'), render: (c) => <span className="font-mono text-xs">{c.code}</span> },
            { key: 'name', label: t('tabCustomers'), render: (c) => <span className="font-medium">{c.name}</span> },
            { key: 'phone', label: t('phone'), render: (c) => <span className="text-xs text-slate-500">{c.phone || '—'}</span> },
            { key: 'limit', label: t('creditLimit'), align: 'end', render: (c) => <span className="tabular-nums text-xs">{formatMoney(c.credit_limit, currency, lang)}</span> },
            { key: 'bal', label: t('balance'), align: 'end', render: (c) => <span className="tabular-nums font-medium">{formatMoney(c.balance, currency, lang)}</span> },
            {
              key: 'act',
              label: t('actions'),
              align: 'end',
              render: (c) => (
                <div className="inline-flex gap-1">
                  <Button size="sm" variant="ghost" onClick={() => openEditCustomer(c)} title={t('editCustomer')}>
                    <Pencil className="w-3.5 h-3.5" />
                  </Button>
                  <Button size="sm" variant="secondary" onClick={() => viewStatement(c.id)}>
                    <FileText className="w-3.5 h-3.5" /> {t('viewStatement')}
                  </Button>
                </div>
              ),
            },
          ]}
        />
      )}

      {/* New Sale Modal */}
      <Modal open={saleModal} onClose={() => setSaleModal(false)} title={t('newSale')} size="lg">
        <form onSubmit={submitSale} className="space-y-4">
          <div className="grid sm:grid-cols-2 gap-3">
            <Field label={t('tabCustomers')} required>
              <Select value={saleForm.customerId} onChange={(e) => setSaleForm({ ...saleForm, customerId: e.target.value })} required>
                {customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </Select>
            </Field>
            <Field label={t('type')}>
              <Select value={saleForm.docType} onChange={(e) => setSaleForm({ ...saleForm, docType: e.target.value })}>
                <option value="invoice">{t('docTypeInvoice')}</option>
                <option value="order">{t('docTypeOrder')}</option>
                <option value="quotation">{t('docTypeQuotation')}</option>
              </Select>
            </Field>
          </div>
          <div className="grid sm:grid-cols-3 gap-3">
            <Field label={t('branch')} required>
              <Select value={saleForm.branchId} onChange={(e) => setSaleForm({ ...saleForm, branchId: e.target.value })}>
                {session.branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </Select>
            </Field>
            <Field label={t('warehouse')} required>
              <Select value={saleForm.warehouseId} onChange={(e) => setSaleForm({ ...saleForm, warehouseId: e.target.value })}>
                {session.warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
              </Select>
            </Field>
            <Field label={t('date')} required>
              <Input type="date" value={saleForm.docDate} onChange={(e) => setSaleForm({ ...saleForm, docDate: e.target.value })} required />
            </Field>
          </div>

          <div className="space-y-2 border-t border-slate-200 pt-3">
            {saleForm.lines.map((l, idx) => (
              <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                <div className="col-span-5">
                  <Select
                    value={l.productId}
                    onChange={(e) => {
                      const prod = products.find((p) => p.id === e.target.value);
                      const next = [...saleForm.lines];
                      next[idx] = { ...next[idx], productId: e.target.value, unitPrice: prod?.sale_price ?? next[idx].unitPrice, taxRate: prod?.tax_rate ?? next[idx].taxRate };
                      setSaleForm({ ...saleForm, lines: next });
                    }}
                  >
                    {products.map((p) => <option key={p.id} value={p.id}>{p.sku} — {p.name}</option>)}
                  </Select>
                </div>
                <div className="col-span-2">
                  <Input type="number" min="0.01" step="0.01" value={l.quantity} onChange={(e) => { const next = [...saleForm.lines]; next[idx] = { ...next[idx], quantity: Number(e.target.value) }; setSaleForm({ ...saleForm, lines: next }); }} />
                </div>
                <div className="col-span-2">
                  <Input type="number" min="0" step="0.01" value={l.unitPrice} onChange={(e) => { const next = [...saleForm.lines]; next[idx] = { ...next[idx], unitPrice: Number(e.target.value) }; setSaleForm({ ...saleForm, lines: next }); }} />
                </div>
                <div className="col-span-2">
                  <Input type="number" min="0" max="50" step="0.5" value={l.taxRate} onChange={(e) => { const next = [...saleForm.lines]; next[idx] = { ...next[idx], taxRate: Number(e.target.value) }; setSaleForm({ ...saleForm, lines: next }); }} />
                </div>
                <div className="col-span-1 text-end">
                  {saleForm.lines.length > 1 && (
                    <button type="button" className="text-red-600 cursor-pointer" onClick={() => setSaleForm({ ...saleForm, lines: saleForm.lines.filter((_, i) => i !== idx) })}>×</button>
                  )}
                </div>
              </div>
            ))}
            <Button size="sm" variant="ghost" onClick={() => { const p0 = products[0]; setSaleForm({ ...saleForm, lines: [...saleForm.lines, { productId: p0?.id || '', quantity: 1, unitPrice: p0?.sale_price || 0, discountPct: 0, taxRate: p0?.tax_rate ?? 15 }] }); }}>
              <Plus className="w-3.5 h-3.5" /> {t('addLine')}
            </Button>
          </div>
          <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
            <Button variant="secondary" onClick={() => setSaleModal(false)}>{t('cancel')}</Button>
            <Button type="submit" variant="primary">{t('save')}</Button>
          </div>
        </form>
      </Modal>

      {/* Sales Return Modal */}
      <Modal open={retModal !== null} onClose={() => setRetModal(null)} title={t('newSalesReturn')} size="lg">
        <form onSubmit={submitReturn} className="space-y-4">
          <div className="grid sm:grid-cols-3 gap-3">
            <Field label={t('tabCustomers')} required>
              <Select value={retForm.customerId} onChange={(e) => setRetForm({ ...retForm, customerId: e.target.value })} required>
                {customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </Select>
            </Field>
            <Field label={t('warehouse')} required>
              <Select value={retForm.warehouseId} onChange={(e) => setRetForm({ ...retForm, warehouseId: e.target.value })} required>
                {session.warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
              </Select>
            </Field>
            <Field label={t('date')} required>
              <Input type="date" value={retForm.docDate} onChange={(e) => setRetForm({ ...retForm, docDate: e.target.value })} required />
            </Field>
          </div>
          <div className="space-y-2 border-t border-slate-200 pt-3">
            {retForm.lines.map((l, idx) => (
              <div key={idx} className="space-y-1">
                <div className="grid grid-cols-12 gap-2 items-center">
                  <div className="col-span-5">
                    <Select value={l.productId} onChange={(e) => { const prod = products.find((p) => p.id === e.target.value); const next = [...retForm.lines]; next[idx] = { ...next[idx], productId: e.target.value, unitPrice: prod?.sale_price ?? next[idx].unitPrice, taxRate: prod?.tax_rate ?? next[idx].taxRate }; setRetForm({ ...retForm, lines: next }); }}>
                      {products.map((p) => <option key={p.id} value={p.id}>{p.sku} — {p.name}</option>)}
                    </Select>
                  </div>
                  <div className="col-span-2">
                    <Input type="number" min="0.01" step="0.01" max={retMaxByProd[l.productId] !== undefined ? retMaxByProd[l.productId] : undefined} value={l.quantity} onChange={(e) => { const next = [...retForm.lines]; next[idx] = { ...next[idx], quantity: Number(e.target.value) }; setRetForm({ ...retForm, lines: next }); }} />
                  </div>
                  <div className="col-span-2">
                    <Input type="number" min="0" step="0.01" value={l.unitPrice} onChange={(e) => { const next = [...retForm.lines]; next[idx] = { ...next[idx], unitPrice: Number(e.target.value) }; setRetForm({ ...retForm, lines: next }); }} />
                  </div>
                  <div className="col-span-2">
                    <Input type="number" min="0" max="50" step="0.5" value={l.taxRate} onChange={(e) => { const next = [...retForm.lines]; next[idx] = { ...next[idx], taxRate: Number(e.target.value) }; setRetForm({ ...retForm, lines: next }); }} />
                  </div>
                  <div className="col-span-1 text-end">
                    {retForm.lines.length > 1 && <button type="button" className="text-red-600 cursor-pointer" onClick={() => setRetForm({ ...retForm, lines: retForm.lines.filter((_, i) => i !== idx) })}>×</button>}
                  </div>
                </div>
                {retModal?.id && retMaxByProd[l.productId] !== undefined && (
                  <div className="text-[11px] text-slate-500">
                    {t('maxReturnable')}: <span className="font-mono font-medium text-slate-700">{retMaxByProd[l.productId]}</span>
                  </div>
                )}
              </div>
            ))}
          </div>
          <Field label={t('notes')}>
            <Input value={retForm.notes} onChange={(e) => setRetForm({ ...retForm, notes: e.target.value })} />
          </Field>
          <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
            <Button variant="secondary" onClick={() => setRetModal(null)}>{t('cancel')}</Button>
            <Button type="submit" variant="primary">{t('post')}</Button>
          </div>
        </form>
      </Modal>

      {/* Customer Payment Modal */}
      <Modal open={payModal !== null} onClose={() => setPayModal(null)} title={t('customerPayment')}>
        <form onSubmit={submitPayment} className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('amount')} required>
              <Input type="number" min="0.01" step="0.01" value={payForm.amount} onChange={(e) => setPayForm({ ...payForm, amount: Number(e.target.value) })} required />
            </Field>
            <Field label={t('method')}>
              <Select value={payForm.method} onChange={(e) => setPayForm({ ...payForm, method: e.target.value })}>
                <option value="bank">{t('methodBank')}</option>
                <option value="cash">{t('methodCash')}</option>
                <option value="card">{t('methodCard')}</option>
              </Select>
            </Field>
          </div>
          <Field label={t('date')} required>
            <Input type="date" value={payForm.paymentDate} onChange={(e) => setPayForm({ ...payForm, paymentDate: e.target.value })} required />
          </Field>
          <Field label={t('reference')}>
            <Input value={payForm.reference} onChange={(e) => setPayForm({ ...payForm, reference: e.target.value })} />
          </Field>
          <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
            <Button variant="secondary" onClick={() => setPayModal(null)}>{t('cancel')}</Button>
            <Button type="submit" variant="primary">{t('pay')}</Button>
          </div>
        </form>
      </Modal>

      {/* Customer Statement Modal */}
      <Modal open={stmt !== null} onClose={() => setStmt(null)} title={`${t('customerStatement')} — ${stmt?.customer.name || ''}`} size="lg">
        {stmt && (
          <div className="space-y-3">
            <div className="text-sm font-medium flex justify-between bg-slate-50 p-3 rounded border border-slate-200">
              <span>{t('balance')}</span>
              <span className="tabular-nums font-semibold">{formatMoney(stmt.balance, currency, lang)}</span>
            </div>
            <DataTable
              rowKey={(_, i) => String(i)}
              emptyText={t('emptyState')}
              rows={stmt.lines}
              columns={[
                { key: 'date', label: t('date'), render: (r) => <span className="text-xs">{formatDate(r.date, lang)}</span> },
                { key: 'ref', label: t('reference'), render: (r) => <span className="font-mono text-xs">{r.reference}</span> },
                { key: 'type', label: t('type'), render: (r) => <span className="text-xs capitalize">{r.type}</span> },
                { key: 'dr', label: t('debit'), align: 'end', render: (r) => <span className="tabular-nums">{formatMoney(r.debit, currency, lang)}</span> },
                { key: 'cr', label: t('credit'), align: 'end', render: (r) => <span className="tabular-nums">{formatMoney(r.credit, currency, lang)}</span> },
                { key: 'bal', label: t('runningBalance'), align: 'end', render: (r) => <span className="tabular-nums font-medium">{formatMoney(r.running_balance, currency, lang)}</span> },
              ]}
            />
          </div>
        )}
      </Modal>

      {/* New / Edit Customer Modal */}
      <Modal open={custModal} onClose={() => { setCustModal(false); setEditingCust(null); }} title={editingCust ? t('editCustomer') : t('newCustomer')}>
        <form onSubmit={submitCustomer} className="space-y-3">
          <Field label={t('fullName')} required>
            <Input value={custForm.name} onChange={(e) => setCustForm({ ...custForm, name: e.target.value })} required />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('email')}>
              <Input type="email" value={custForm.email} onChange={(e) => setCustForm({ ...custForm, email: e.target.value })} />
            </Field>
            <Field label={t('phone')}>
              <Input value={custForm.phone} onChange={(e) => setCustForm({ ...custForm, phone: e.target.value })} />
            </Field>
          </div>
          <Field label={t('creditLimit')}>
            <Input type="number" min="0" step="100" value={custForm.credit_limit} onChange={(e) => setCustForm({ ...custForm, credit_limit: Number(e.target.value) })} />
          </Field>
          <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
            <Button variant="secondary" onClick={() => { setCustModal(false); setEditingCust(null); }}>{t('cancel')}</Button>
            <Button type="submit" variant="primary">{editingCust ? t('save') : t('create')}</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
