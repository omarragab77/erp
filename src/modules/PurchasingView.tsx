import React, { useCallback, useEffect, useState } from 'react';
import { Banknote, Check, FileText, PackageCheck, Pencil, Plus, Undo2, X } from 'lucide-react';
import type { Language, SessionPayload } from '../../shared/types.ts';
import { api, formatDate, formatMoney, todayIso } from '../lib/api.ts';
import { createTranslator } from '../i18n/translations.ts';
import { Button, DataTable, ErrorBanner, Field, Input, Modal, PageHeader, SegmentedTabs, Select, StatusText } from '../components/ui.tsx';

interface Supplier { id: string; code: string; name: string; email: string; phone: string; balance: number; }
interface Product { id: string; sku: string; name: string; cost_price: number; tax_rate: number; }
interface PurchaseDoc {
  id: string;
  doc_number: string;
  doc_type: string;
  doc_date: string;
  source_doc_id?: string | null;
  branch_id: string;
  warehouse_id: string;
  supplier_id: string;
  supplier_name: string;
  total_amount: number;
  paid_amount: number;
  status: string;
  lines: Array<{ product_id: string; sku: string; product_name: string; quantity: number; received_qty?: number; unit_cost: number; tax_rate: number }>;
}

interface StatementRes {
  supplier: Supplier;
  balance: number;
  lines: Array<{ date: string; reference: string; type: string; debit: number; credit: number; running_balance: number }>;
}

export function PurchasingView({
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

  let strictPoApproval = true;
  try {
    const parsed = JSON.parse(session.company.settings_json || '{}') as { strictPoApproval?: boolean };
    if (typeof parsed.strictPoApproval === 'boolean') strictPoApproval = parsed.strictPoApproval;
  } catch {
    strictPoApproval = true;
  }

  const [docs, setDocs] = useState<PurchaseDoc[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [products, setProducts] = useState<Product[]>([]);

  const [poModal, setPoModal] = useState(false);
  const [poForm, setPoForm] = useState({
    branchId: session.branches[0]?.id || '',
    warehouseId: session.warehouses[0]?.id || '',
    supplierId: '',
    docType: 'order',
    docDate: todayIso(),
    notes: '',
    lines: [{ productId: '', quantity: 1, unitCost: 0, taxRate: session.company.tax_rate || 15 }],
  });

  const [supModal, setSupModal] = useState(false);
  const [editingSup, setEditingSup] = useState<Supplier | null>(null);
  const [supForm, setSupForm] = useState({ name: '', email: '', phone: '' });

  const [payModal, setPayModal] = useState<PurchaseDoc | null>(null);
  const [payForm, setPayForm] = useState({ amount: 0, method: 'bank', paymentDate: todayIso(), reference: '' });

  const [retModal, setRetModal] = useState<PurchaseDoc | null>(null);
  const [retMaxByProd, setRetMaxByProd] = useState<Record<string, number>>({});
  const [retForm, setRetForm] = useState({
    branchId: session.branches[0]?.id || '',
    warehouseId: session.warehouses[0]?.id || '',
    supplierId: '',
    docDate: todayIso(),
    notes: '',
    lines: [] as Array<{ productId: string; quantity: number; unitCost: number; taxRate: number }>,
  });

  const [stmt, setStmt] = useState<StatementRes | null>(null);

  const loadAll = useCallback(async () => {
    setError(null);
    try {
      const [d, s, p] = await Promise.all([
        api<PurchaseDoc[]>('/purchases'),
        api<Supplier[]>('/suppliers'),
        api<Product[]>('/products'),
      ]);
      setDocs(d);
      setSuppliers(s);
      setProducts(p);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load purchases.');
    }
  }, []);

  useEffect(() => {
    loadAll();
  }, [branchKey, loadAll]);

  const openNewPo = () => {
    const p0 = products[0];
    setPoForm({
      branchId: session.branches[0]?.id || '',
      warehouseId: session.warehouses[0]?.id || '',
      supplierId: suppliers[0]?.id || '',
      docType: 'order',
      docDate: todayIso(),
      notes: '',
      lines: [{ productId: p0?.id || '', quantity: 1, unitCost: p0?.cost_price || 0, taxRate: p0?.tax_rate ?? session.company.tax_rate ?? 15 }],
    });
    setPoModal(true);
  };

  const openNewSupplier = () => {
    setEditingSup(null);
    setSupForm({ name: '', email: '', phone: '' });
    setSupModal(true);
  };

  const openEditSupplier = (s: Supplier) => {
    setEditingSup(s);
    setSupForm({ name: s.name, email: s.email || '', phone: s.phone || '' });
    setSupModal(true);
  };

  const openReturn = (doc?: PurchaseDoc) => {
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
        const received = l.received_qty !== undefined && l.received_qty > 0 ? l.received_qty : l.quantity;
        maxMap[l.product_id] = Math.max(0, Number((received - (returnedTotals[l.product_id] || 0)).toFixed(4)));
      }
      setRetMaxByProd(maxMap);
      setRetModal(doc);
      setRetForm({
        branchId: doc.branch_id,
        warehouseId: doc.warehouse_id,
        supplierId: doc.supplier_id,
        docDate: todayIso(),
        notes: `${t('returnAction')} ${doc.doc_number}`,
        lines: doc.lines.map((l) => ({
          productId: l.product_id,
          quantity: maxMap[l.product_id] > 0 ? maxMap[l.product_id] : l.quantity,
          unitCost: l.unit_cost,
          taxRate: l.tax_rate,
        })),
      });
    } else {
      setRetMaxByProd({});
      const p0 = products[0];
      setRetModal({ id: '', doc_number: '', doc_type: 'return', doc_date: todayIso(), branch_id: session.branches[0]?.id || '', warehouse_id: session.warehouses[0]?.id || '', supplier_id: suppliers[0]?.id || '', supplier_name: '', total_amount: 0, paid_amount: 0, status: 'returned', lines: [] });
      setRetForm({
        branchId: session.branches[0]?.id || '',
        warehouseId: session.warehouses[0]?.id || '',
        supplierId: suppliers[0]?.id || '',
        docDate: todayIso(),
        notes: '',
        lines: p0 ? [{ productId: p0.id, quantity: 1, unitCost: p0.cost_price, taxRate: p0.tax_rate }] : [],
      });
    }
  };

  const submitPo = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      const res = await api<{ doc_number: string }>('/purchases', { method: 'POST', body: poForm });
      setPoModal(false);
      onToast(`${res.doc_number} ${t('save')}`);
      loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Purchase creation failed.');
    }
  };

  const submitReturn = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      const res = await api<{ doc_number: string }>('/purchases/return', {
        method: 'POST',
        body: { ...retForm, sourceDocId: retModal?.id || null },
      });
      setRetModal(null);
      onToast(`${res.doc_number} ${t('st_posted')}`);
      loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Purchase return failed.');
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
          paymentType: 'outbound',
          partyType: 'supplier',
          partyId: payModal.supplier_id,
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

  const submitSupplier = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      if (editingSup) {
        await api(`/suppliers/${editingSup.id}`, { method: 'PATCH', body: supForm });
      } else {
        await api('/suppliers', { method: 'POST', body: supForm });
      }
      setSupModal(false);
      setEditingSup(null);
      setSupForm({ name: '', email: '', phone: '' });
      onToast(t('save'));
      loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save supplier.');
    }
  };

  const approvePo = async (id: string) => {
    setError(null);
    try {
      await api(`/purchases/${id}/approve`, { method: 'POST' });
      onToast(t('st_approved'));
      loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Approval failed.');
    }
  };

  const cancelPo = async (id: string) => {
    setError(null);
    try {
      await api(`/purchases/${id}/cancel`, { method: 'POST' });
      onToast(t('st_cancelled'));
      loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Cancellation failed.');
    }
  };

  const receivePo = async (id: string) => {
    setError(null);
    try {
      await api(`/purchases/${id}/receive`, { method: 'POST' });
      onToast(t('st_received'));
      loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Receipt failed.');
    }
  };

  const viewStatement = async (supplierId: string) => {
    try {
      const data = await api<StatementRes>(`/suppliers/${supplierId}/statement`);
      setStmt(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load statement.');
    }
  };

  const docTypeLabel = (dt: string) =>
    dt === 'request' ? t('docTypeRequest') : dt === 'return' ? t('docTypeReturn') : t('docTypeOrder');

  return (
    <div>
      <PageHeader
        title={t('mod_purchasing')}
        actions={
          <>
            <Button variant="secondary" onClick={openNewSupplier}>
              <Plus className="w-4 h-4" /> {t('newSupplier')}
            </Button>
            <Button variant="secondary" onClick={() => openReturn()} disabled={suppliers.length === 0 || products.length === 0}>
              <Undo2 className="w-4 h-4" /> {t('newPurchaseReturn')}
            </Button>
            <Button variant="primary" onClick={openNewPo} disabled={suppliers.length === 0 || products.length === 0}>
              <Plus className="w-4 h-4" /> {t('newPurchase')}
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
          { key: 'suppliers', label: t('tabSuppliers'), count: suppliers.length },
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
            { key: 'sup', label: t('tabSuppliers'), render: (d) => <span className="font-medium">{d.supplier_name}</span> },
            { key: 'tot', label: t('total'), align: 'end', render: (d) => <span className={`tabular-nums font-medium ${d.doc_type === 'return' ? 'text-rose-700' : ''}`}>{d.doc_type === 'return' ? '-' : ''}{formatMoney(d.total_amount, currency, lang)}</span> },
            { key: 'paid', label: t('paidAmount'), align: 'end', render: (d) => <span className="tabular-nums text-xs text-slate-600">{formatMoney(d.paid_amount, currency, lang)}</span> },
            { key: 'st', label: t('status'), render: (d) => <StatusText status={d.status} label={t(`st_${d.status}`)} /> },
            {
              key: 'act',
              label: t('actions'),
              align: 'end',
              render: (d) => (
                <div className="inline-flex gap-1">
                  {d.status === 'pending_approval' && (
                    <Button size="sm" variant="secondary" onClick={() => approvePo(d.id)}>
                      <Check className="w-3.5 h-3.5" /> {t('approve')}
                    </Button>
                  )}
                  {(d.status === 'approved' || (!strictPoApproval && d.status === 'pending_approval')) && d.doc_type !== 'return' && (
                    <Button size="sm" variant="primary" onClick={() => receivePo(d.id)}>
                      <PackageCheck className="w-3.5 h-3.5" /> {t('receive')}
                    </Button>
                  )}
                  {['draft', 'pending_approval'].includes(d.status) && d.doc_type !== 'return' && (
                    <Button size="sm" variant="ghost" onClick={() => cancelPo(d.id)} title={t('cancelDoc')}>
                      <X className="w-3.5 h-3.5 text-rose-600" />
                    </Button>
                  )}
                  {d.doc_type !== 'return' && ['received', 'partial'].includes(d.status) && (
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
                  {d.doc_type !== 'return' && ['received', 'partial', 'paid'].includes(d.status) && (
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

      {tab === 'suppliers' && (
        <DataTable
          rowKey={(s) => s.id}
          emptyText={t('emptyState')}
          rows={suppliers}
          columns={[
            { key: 'code', label: t('code'), render: (s) => <span className="font-mono text-xs">{s.code}</span> },
            { key: 'name', label: t('tabSuppliers'), render: (s) => <span className="font-medium">{s.name}</span> },
            { key: 'phone', label: t('phone'), render: (s) => <span className="text-xs text-slate-500">{s.phone || '—'}</span> },
            { key: 'bal', label: t('balance'), align: 'end', render: (s) => <span className="tabular-nums font-medium">{formatMoney(s.balance, currency, lang)}</span> },
            {
              key: 'act',
              label: t('actions'),
              align: 'end',
              render: (s) => (
                <div className="inline-flex gap-1">
                  <Button size="sm" variant="ghost" onClick={() => openEditSupplier(s)} title={t('editSupplier')}>
                    <Pencil className="w-3.5 h-3.5" />
                  </Button>
                  <Button size="sm" variant="secondary" onClick={() => viewStatement(s.id)}>
                    <FileText className="w-3.5 h-3.5" /> {t('viewStatement')}
                  </Button>
                </div>
              ),
            },
          ]}
        />
      )}

      {/* New PO Modal */}
      <Modal open={poModal} onClose={() => setPoModal(false)} title={t('newPurchase')} size="lg">
        <form onSubmit={submitPo} className="space-y-4">
          <div className="grid sm:grid-cols-2 gap-3">
            <Field label={t('tabSuppliers')} required>
              <Select value={poForm.supplierId} onChange={(e) => setPoForm({ ...poForm, supplierId: e.target.value })} required>
                {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </Select>
            </Field>
            <Field label={t('type')}>
              <Select value={poForm.docType} onChange={(e) => setPoForm({ ...poForm, docType: e.target.value })}>
                <option value="order">{t('docTypeOrder')}</option>
                <option value="request">{t('docTypeRequest')}</option>
              </Select>
            </Field>
          </div>
          <div className="grid sm:grid-cols-3 gap-3">
            <Field label={t('branch')} required>
              <Select value={poForm.branchId} onChange={(e) => setPoForm({ ...poForm, branchId: e.target.value })}>
                {session.branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </Select>
            </Field>
            <Field label={t('warehouse')} required>
              <Select value={poForm.warehouseId} onChange={(e) => setPoForm({ ...poForm, warehouseId: e.target.value })}>
                {session.warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
              </Select>
            </Field>
            <Field label={t('date')} required>
              <Input type="date" value={poForm.docDate} onChange={(e) => setPoForm({ ...poForm, docDate: e.target.value })} required />
            </Field>
          </div>
          <div className="space-y-2 border-t border-slate-200 pt-3">
            {poForm.lines.map((l, idx) => (
              <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                <div className="col-span-5">
                  <Select value={l.productId} onChange={(e) => { const prod = products.find((p) => p.id === e.target.value); const next = [...poForm.lines]; next[idx] = { ...next[idx], productId: e.target.value, unitCost: prod?.cost_price ?? next[idx].unitCost, taxRate: prod?.tax_rate ?? next[idx].taxRate }; setPoForm({ ...poForm, lines: next }); }}>
                    {products.map((p) => <option key={p.id} value={p.id}>{p.sku} — {p.name}</option>)}
                  </Select>
                </div>
                <div className="col-span-2">
                  <Input type="number" min="0.01" step="0.01" value={l.quantity} onChange={(e) => { const next = [...poForm.lines]; next[idx] = { ...next[idx], quantity: Number(e.target.value) }; setPoForm({ ...poForm, lines: next }); }} />
                </div>
                <div className="col-span-2">
                  <Input type="number" min="0" step="0.01" value={l.unitCost} onChange={(e) => { const next = [...poForm.lines]; next[idx] = { ...next[idx], unitCost: Number(e.target.value) }; setPoForm({ ...poForm, lines: next }); }} />
                </div>
                <div className="col-span-2">
                  <Input type="number" min="0" max="50" step="0.5" value={l.taxRate} onChange={(e) => { const next = [...poForm.lines]; next[idx] = { ...next[idx], taxRate: Number(e.target.value) }; setPoForm({ ...poForm, lines: next }); }} />
                </div>
                <div className="col-span-1 text-end">
                  {poForm.lines.length > 1 && <button type="button" className="text-red-600 cursor-pointer" onClick={() => setPoForm({ ...poForm, lines: poForm.lines.filter((_, i) => i !== idx) })}>×</button>}
                </div>
              </div>
            ))}
            <Button size="sm" variant="ghost" onClick={() => { const p0 = products[0]; setPoForm({ ...poForm, lines: [...poForm.lines, { productId: p0?.id || '', quantity: 1, unitCost: p0?.cost_price || 0, taxRate: p0?.tax_rate ?? 15 }] }); }}>
              <Plus className="w-3.5 h-3.5" /> {t('addLine')}
            </Button>
          </div>
          <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
            <Button variant="secondary" onClick={() => setPoModal(false)}>{t('cancel')}</Button>
            <Button type="submit" variant="primary">{t('create')}</Button>
          </div>
        </form>
      </Modal>

      {/* Purchase Return Modal */}
      <Modal open={retModal !== null} onClose={() => setRetModal(null)} title={t('newPurchaseReturn')} size="lg">
        <form onSubmit={submitReturn} className="space-y-4">
          <div className="grid sm:grid-cols-3 gap-3">
            <Field label={t('tabSuppliers')} required>
              <Select value={retForm.supplierId} onChange={(e) => setRetForm({ ...retForm, supplierId: e.target.value })} required>
                {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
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
                    <Select value={l.productId} onChange={(e) => { const prod = products.find((p) => p.id === e.target.value); const next = [...retForm.lines]; next[idx] = { ...next[idx], productId: e.target.value, unitCost: prod?.cost_price ?? next[idx].unitCost, taxRate: prod?.tax_rate ?? next[idx].taxRate }; setRetForm({ ...retForm, lines: next }); }}>
                      {products.map((p) => <option key={p.id} value={p.id}>{p.sku} — {p.name}</option>)}
                    </Select>
                  </div>
                  <div className="col-span-2">
                    <Input type="number" min="0.01" step="0.01" max={retMaxByProd[l.productId] !== undefined ? retMaxByProd[l.productId] : undefined} value={l.quantity} onChange={(e) => { const next = [...retForm.lines]; next[idx] = { ...next[idx], quantity: Number(e.target.value) }; setRetForm({ ...retForm, lines: next }); }} />
                  </div>
                  <div className="col-span-2">
                    <Input type="number" min="0" step="0.01" value={l.unitCost} onChange={(e) => { const next = [...retForm.lines]; next[idx] = { ...next[idx], unitCost: Number(e.target.value) }; setRetForm({ ...retForm, lines: next }); }} />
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

      {/* Supplier Payment Modal */}
      <Modal open={payModal !== null} onClose={() => setPayModal(null)} title={t('supplierPayment')}>
        <form onSubmit={submitPayment} className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('amount')} required>
              <Input type="number" min="0.01" step="0.01" value={payForm.amount} onChange={(e) => setPayForm({ ...payForm, amount: Number(e.target.value) })} required />
            </Field>
            <Field label={t('method')}>
              <Select value={payForm.method} onChange={(e) => setPayForm({ ...payForm, method: e.target.value })}>
                <option value="bank">{t('methodBank')}</option>
                <option value="cash">{t('methodCash')}</option>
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

      {/* Supplier Statement Modal */}
      <Modal open={stmt !== null} onClose={() => setStmt(null)} title={`${t('supplierStatement')} — ${stmt?.supplier.name || ''}`} size="lg">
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

      {/* New / Edit Supplier Modal */}
      <Modal open={supModal} onClose={() => { setSupModal(false); setEditingSup(null); }} title={editingSup ? t('editSupplier') : t('newSupplier')}>
        <form onSubmit={submitSupplier} className="space-y-3">
          <Field label={t('fullName')} required>
            <Input value={supForm.name} onChange={(e) => setSupForm({ ...supForm, name: e.target.value })} required />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('email')}>
              <Input type="email" value={supForm.email} onChange={(e) => setSupForm({ ...supForm, email: e.target.value })} />
            </Field>
            <Field label={t('phone')}>
              <Input value={supForm.phone} onChange={(e) => setSupForm({ ...supForm, phone: e.target.value })} />
            </Field>
          </div>
          <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
            <Button variant="secondary" onClick={() => { setSupModal(false); setEditingSup(null); }}>{t('cancel')}</Button>
            <Button type="submit" variant="primary">{editingSup ? t('save') : t('create')}</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
