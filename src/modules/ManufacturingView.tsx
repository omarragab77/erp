import React, { useCallback, useEffect, useState } from 'react';
import { Check, Plus } from 'lucide-react';
import type { Language, SessionPayload } from '../../shared/types.ts';
import { api, formatDate, formatMoney, todayIso } from '../lib/api.ts';
import { createTranslator } from '../i18n/translations.ts';
import { Button, DataTable, ErrorBanner, Field, Input, Modal, PageHeader, SegmentedTabs, Select, StatusText } from '../components/ui.tsx';

interface MfgOverview {
  workCenters: Array<{ id: string; code: string; name: string }>;
  boms: Array<{ id: string; code: string; name: string; product_sku: string; product_name: string; output_qty: number; labor_cost: number; overhead_cost: number }>;
  orders: Array<{ id: string; order_number: string; bom_code: string; product_name: string; warehouse_name: string; planned_qty: number; produced_qty: number; total_cost: number; planned_date: string; status: string }>;
}

export function ManufacturingView({ session, lang, onToast }: { session: SessionPayload; lang: Language; onToast: (msg: string) => void }) {
  const t = createTranslator(lang);
  const currency = session.company.currency;
  const [tab, setTab] = useState('orders');
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<MfgOverview>({ workCenters: [], boms: [], orders: [] });
  const [products, setProducts] = useState<Array<{ id: string; sku: string; name: string }>>([]);

  const [bomModal, setBomModal] = useState(false);
  const [bomForm, setBomForm] = useState({ code: '', name: '', productId: '', outputQty: 1, laborCost: 0, overheadCost: 0, componentId: '', componentQty: 1 });

  const [moModal, setMoModal] = useState(false);
  const [moForm, setMoForm] = useState({ branchId: session.branches[0]?.id || '', warehouseId: session.warehouses[0]?.id || '', bomId: '', plannedQty: 1, plannedDate: todayIso() });

  const loadAll = useCallback(async () => {
    setError(null);
    try {
      const [ov, prods] = await Promise.all([api<MfgOverview>('/manufacturing/overview'), api<typeof products>('/products')]);
      setData(ov);
      setProducts(prods);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load manufacturing.');
    }
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const submitBom = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await api('/manufacturing/boms', {
        method: 'POST',
        body: {
          code: bomForm.code,
          name: bomForm.name,
          productId: bomForm.productId,
          outputQty: bomForm.outputQty,
          laborCost: bomForm.laborCost,
          overheadCost: bomForm.overheadCost,
          lines: [{ componentProductId: bomForm.componentId, quantity: bomForm.componentQty }],
        },
      });
      setBomModal(false);
      onToast('BOM created');
      loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'BOM creation failed.');
    }
  };

  const submitOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      const res = await api<{ order_number: string }>('/manufacturing/orders', { method: 'POST', body: moForm });
      setMoModal(false);
      onToast(`${res.order_number} planned`);
      loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Order creation failed.');
    }
  };

  const completeOrder = async (id: string) => {
    setError(null);
    try {
      await api(`/manufacturing/orders/${id}/complete`, { method: 'POST', body: { wasteQty: 0 } });
      onToast('Production completed');
      loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Completion failed.');
    }
  };

  return (
    <div>
      <PageHeader
        title={t('mod_manufacturing')}
        actions={
          <>
            <Button variant="secondary" disabled={products.length < 2} onClick={() => { setBomForm({ ...bomForm, productId: products[0]?.id || '', componentId: products[1]?.id || products[0]?.id || '' }); setBomModal(true); }}>
              <Plus className="w-4 h-4" /> {t('newBom')}
            </Button>
            <Button variant="primary" disabled={data.boms.length === 0} onClick={() => { setMoForm({ ...moForm, bomId: data.boms[0]?.id || '' }); setMoModal(true); }}>
              <Plus className="w-4 h-4" /> {t('newProductionOrder')}
            </Button>
          </>
        }
      />
      <ErrorBanner message={error} />

      <SegmentedTabs
        active={tab}
        onChange={setTab}
        tabs={[
          { key: 'orders', label: t('tabProductionOrders'), count: data.orders.length },
          { key: 'boms', label: t('tabBoms'), count: data.boms.length },
        ]}
      />

      {tab === 'orders' && (
        <DataTable
          rowKey={(o) => o.id}
          emptyText={t('emptyState')}
          rows={data.orders}
          columns={[
            { key: 'num', label: '#', render: (o) => <span className="font-mono text-xs">{o.order_number}</span> },
            { key: 'prod', label: t('description'), render: (o) => <span className="font-medium">{o.product_name}</span> },
            { key: 'qty', label: t('quantity'), align: 'end', render: (o) => <span className="tabular-nums">{o.planned_qty}</span> },
            { key: 'cost', label: t('total'), align: 'end', render: (o) => <span className="tabular-nums">{formatMoney(o.total_cost, currency, lang)}</span> },
            { key: 'dt', label: t('date'), render: (o) => <span className="text-xs">{formatDate(o.planned_date, lang)}</span> },
            { key: 'st', label: t('status'), render: (o) => <StatusText status={o.status} label={t(`st_${o.status}`)} /> },
            {
              key: 'act',
              label: t('actions'),
              align: 'end',
              render: (o) => o.status !== 'completed' ? (
                <Button size="sm" variant="primary" onClick={() => completeOrder(o.id)}><Check className="w-3.5 h-3.5" /> {t('completeOrder')}</Button>
              ) : null,
            },
          ]}
        />
      )}

      {tab === 'boms' && (
        <DataTable
          rowKey={(b) => b.id}
          emptyText={t('emptyState')}
          rows={data.boms}
          columns={[
            { key: 'code', label: t('code'), render: (b) => <span className="font-mono text-xs">{b.code}</span> },
            { key: 'name', label: t('description'), render: (b) => <span className="font-medium">{b.name}</span> },
            { key: 'prod', label: t('finishedProduct'), render: (b) => <span>{b.product_name}</span> },
            { key: 'out', label: t('outputQty'), align: 'end', render: (b) => <span className="tabular-nums">{b.output_qty}</span> },
            { key: 'lab', label: t('laborAndOverhead'), align: 'end', render: (b) => <span className="tabular-nums">{formatMoney(b.labor_cost + b.overhead_cost, currency, lang)}</span> },
          ]}
        />
      )}

      <Modal open={bomModal} onClose={() => setBomModal(false)} title={t('newBom')}>
        <form onSubmit={submitBom} className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('code')} required><Input value={bomForm.code} onChange={(e) => setBomForm({ ...bomForm, code: e.target.value })} required /></Field>
            <Field label={t('name')} required><Input value={bomForm.name} onChange={(e) => setBomForm({ ...bomForm, name: e.target.value })} required /></Field>
          </div>
          <Field label={t('finishedProduct')} required>
            <Select value={bomForm.productId} onChange={(e) => setBomForm({ ...bomForm, productId: e.target.value })}>
              {products.map((p) => <option key={p.id} value={p.id}>{p.sku} — {p.name}</option>)}
            </Select>
          </Field>
          <Field label={t('rawMaterial')} required>
            <Select value={bomForm.componentId} onChange={(e) => setBomForm({ ...bomForm, componentId: e.target.value })}>
              {products.map((p) => <option key={p.id} value={p.id}>{p.sku} — {p.name}</option>)}
            </Select>
          </Field>
          <div className="grid grid-cols-3 gap-3">
            <Field label={t('componentQty')}><Input type="number" min="0.01" step="0.01" value={bomForm.componentQty} onChange={(e) => setBomForm({ ...bomForm, componentQty: Number(e.target.value) })} /></Field>
            <Field label={t('laborCost')}><Input type="number" min="0" step="0.01" value={bomForm.laborCost} onChange={(e) => setBomForm({ ...bomForm, laborCost: Number(e.target.value) })} /></Field>
            <Field label={t('overheadCost')}><Input type="number" min="0" step="0.01" value={bomForm.overheadCost} onChange={(e) => setBomForm({ ...bomForm, overheadCost: Number(e.target.value) })} /></Field>
          </div>
          <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
            <Button variant="secondary" onClick={() => setBomModal(false)}>{t('cancel')}</Button>
            <Button type="submit" variant="primary">{t('create')}</Button>
          </div>
        </form>
      </Modal>

      <Modal open={moModal} onClose={() => setMoModal(false)} title={t('newProductionOrder')}>
        <form onSubmit={submitOrder} className="space-y-3">
          <Field label="BOM" required>
            <Select value={moForm.bomId} onChange={(e) => setMoForm({ ...moForm, bomId: e.target.value })}>
              {data.boms.map((b) => <option key={b.id} value={b.id}>{b.code} — {b.name}</option>)}
            </Select>
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('quantity')} required><Input type="number" min="1" value={moForm.plannedQty} onChange={(e) => setMoForm({ ...moForm, plannedQty: Number(e.target.value) })} required /></Field>
            <Field label={t('date')} required><Input type="date" value={moForm.plannedDate} onChange={(e) => setMoForm({ ...moForm, plannedDate: e.target.value })} required /></Field>
          </div>
          <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
            <Button variant="secondary" onClick={() => setMoModal(false)}>{t('cancel')}</Button>
            <Button type="submit" variant="primary">{t('create')}</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
