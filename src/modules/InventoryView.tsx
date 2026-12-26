import React, { useCallback, useEffect, useState } from 'react';
import { ArrowLeftRight, Pencil, Plus, SlidersHorizontal } from 'lucide-react';
import type { Language, SessionPayload } from '../../shared/types.ts';
import { api, formatDate, formatMoney, formatNumber } from '../lib/api.ts';
import { createTranslator } from '../i18n/translations.ts';
import { Button, DataTable, ErrorBanner, Field, Input, Modal, PageHeader, SegmentedTabs, Select } from '../components/ui.tsx';

interface ProductRow {
  id: string;
  sku: string;
  barcode: string;
  name: string;
  category: string;
  uom: string;
  tracking_mode: string;
  cost_price: number;
  sale_price: number;
  tax_rate: number;
  reorder_point: number;
  total_stock: number;
  stock_value: number;
}

export function InventoryView({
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
  const [tab, setTab] = useState('products');
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');

  const [products, setProducts] = useState<ProductRow[]>([]);
  const [balances, setBalances] = useState<Array<{ product_id: string; warehouse_id: string; sku: string; product_name: string; warehouse_name: string; branch_name: string; quantity: number; avg_cost: number }>>([]);
  const [lots, setLots] = useState<Array<{ id: string; sku: string; product_name: string; warehouse_name: string; lot_number: string; expiry_date: string | null; quantity: number }>>([]);
  const [movements, setMovements] = useState<Array<{ id: string; created_at: string; sku: string; product_name: string; warehouse_name: string; movement_type: string; quantity: number; unit_cost: number; reference: string }>>([]);

  const [prodModal, setProdModal] = useState(false);
  const [editingProd, setEditingProd] = useState<ProductRow | null>(null);
  const [prodForm, setProdForm] = useState({
    sku: '', barcode: '', name: '', category: 'General', uom: 'Unit',
    tracking_mode: 'none', cost_price: 0, sale_price: 0, tax_rate: session.company.tax_rate || 15, reorder_point: 10,
  });

  const [adjModal, setAdjModal] = useState(false);
  const [adjForm, setAdjForm] = useState({
    warehouseId: session.warehouses[0]?.id || '', productId: '', deltaQty: 1, unitCost: 0, reason: '', movementType: 'adjustment',
  });

  const [trModal, setTrModal] = useState(false);
  const [trForm, setTrForm] = useState({
    fromWarehouseId: session.warehouses[0]?.id || '', toWarehouseId: session.warehouses[1]?.id || '', productId: '', quantity: 1, notes: '',
  });

  const loadAll = useCallback(async () => {
    setError(null);
    try {
      const [p, b, l, m] = await Promise.all([
        api<ProductRow[]>('/products'),
        api<typeof balances>('/inventory/balances'),
        api<typeof lots>('/inventory/lots'),
        api<typeof movements>('/inventory/movements'),
      ]);
      setProducts(p);
      setBalances(b);
      setLots(l);
      setMovements(m);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load inventory.');
    }
  }, []);

  useEffect(() => {
    loadAll();
  }, [branchKey, loadAll]);

  const openNewProduct = () => {
    setEditingProd(null);
    setProdForm({ sku: '', barcode: '', name: '', category: 'General', uom: 'Unit', tracking_mode: 'none', cost_price: 0, sale_price: 0, tax_rate: session.company.tax_rate || 15, reorder_point: 10 });
    setProdModal(true);
  };

  const openEditProduct = (p: ProductRow) => {
    setEditingProd(p);
    setProdForm({
      sku: p.sku,
      barcode: p.barcode || '',
      name: p.name,
      category: p.category || 'General',
      uom: p.uom || 'Unit',
      tracking_mode: p.tracking_mode || 'none',
      cost_price: p.cost_price,
      sale_price: p.sale_price,
      tax_rate: p.tax_rate,
      reorder_point: p.reorder_point,
    });
    setProdModal(true);
  };

  const submitProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      if (editingProd) {
        await api(`/products/${editingProd.id}`, {
          method: 'PATCH',
          body: {
            name: prodForm.name,
            barcode: prodForm.barcode,
            category: prodForm.category,
            tracking_mode: prodForm.tracking_mode,
            cost_price: prodForm.cost_price,
            sale_price: prodForm.sale_price,
            tax_rate: prodForm.tax_rate,
            reorder_point: prodForm.reorder_point,
          },
        });
      } else {
        await api('/products', { method: 'POST', body: prodForm });
      }
      setProdModal(false);
      setEditingProd(null);
      onToast(t('save'));
      loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save product.');
    }
  };

  const submitAdjust = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await api('/inventory/adjust', { method: 'POST', body: adjForm });
      setAdjModal(false);
      onToast(t('adjustStock'));
      loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Adjustment failed.');
    }
  };

  const submitTransfer = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      const res = await api<{ reference: string }>('/inventory/transfer', { method: 'POST', body: trForm });
      setTrModal(false);
      onToast(`${t('transferStock')} (${res.reference})`);
      loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Transfer failed.');
    }
  };

  const filteredProducts = products.filter(
    (p) => !search || p.name.toLowerCase().includes(search.toLowerCase()) || p.sku.toLowerCase().includes(search.toLowerCase())
  );

  return (
    <div>
      <PageHeader
        title={t('mod_inventory')}
        actions={
          <>
            <Button variant="secondary" onClick={() => { setAdjForm({ ...adjForm, productId: products[0]?.id || '', warehouseId: session.warehouses[0]?.id || '' }); setAdjModal(true); }} disabled={products.length === 0}>
              <SlidersHorizontal className="w-4 h-4" /> {t('adjustStock')}
            </Button>
            {session.warehouses.length > 1 && (
              <Button variant="secondary" onClick={() => { setTrForm({ ...trForm, productId: products[0]?.id || '' }); setTrModal(true); }} disabled={products.length === 0}>
                <ArrowLeftRight className="w-4 h-4" /> {t('transferStock')}
              </Button>
            )}
            <Button variant="primary" onClick={openNewProduct}>
              <Plus className="w-4 h-4" /> {t('newProduct')}
            </Button>
          </>
        }
      />
      <ErrorBanner message={error} />

      <SegmentedTabs
        active={tab}
        onChange={setTab}
        tabs={[
          { key: 'products', label: t('tabProducts'), count: products.length },
          { key: 'balances', label: t('tabBalances'), count: balances.length },
          { key: 'lots', label: t('tabLots'), count: lots.length },
          { key: 'movements', label: t('tabMovements'), count: movements.length },
        ]}
      />

      {tab === 'products' && (
        <div className="space-y-3">
          <Input placeholder={t('search')} value={search} onChange={(e) => setSearch(e.target.value)} className="max-w-xs" />
          <DataTable
            rowKey={(p) => p.id}
            emptyText={t('emptyState')}
            rows={filteredProducts}
            columns={[
              { key: 'sku', label: t('sku'), render: (p) => <span className="font-mono text-xs">{p.sku}</span> },
              { key: 'name', label: t('description'), render: (p) => <span className="font-medium">{p.name}</span> },
              { key: 'cat', label: t('category'), render: (p) => <span className="text-xs text-slate-500">{p.category}</span> },
              { key: 'cost', label: t('costPrice'), align: 'end', render: (p) => <span className="tabular-nums">{formatMoney(p.cost_price, currency, lang)}</span> },
              { key: 'sale', label: t('salePrice'), align: 'end', render: (p) => <span className="tabular-nums">{formatMoney(p.sale_price, currency, lang)}</span> },
              { key: 'qty', label: t('quantity'), align: 'end', render: (p) => <span className="tabular-nums font-medium">{formatNumber(p.total_stock, 2)}</span> },
              { key: 'val', label: t('kpiInventory'), align: 'end', render: (p) => <span className="tabular-nums">{formatMoney(p.stock_value, currency, lang)}</span> },
              {
                key: 'act',
                label: t('actions'),
                align: 'end',
                render: (p) => (
                  <Button size="sm" variant="ghost" onClick={() => openEditProduct(p)} title={t('editProduct')}>
                    <Pencil className="w-3.5 h-3.5" />
                  </Button>
                ),
              },
            ]}
          />
        </div>
      )}

      {tab === 'balances' && (
        <DataTable
          rowKey={(b) => `${b.product_id}-${b.warehouse_id}`}
          emptyText={t('emptyState')}
          rows={balances}
          columns={[
            { key: 'sku', label: t('sku'), render: (b) => <span className="font-mono text-xs">{b.sku}</span> },
            { key: 'prod', label: t('description'), render: (b) => <span className="font-medium">{b.product_name}</span> },
            { key: 'wh', label: t('warehouse'), render: (b) => <span>{b.warehouse_name}</span> },
            { key: 'br', label: t('branch'), render: (b) => <span className="text-xs text-slate-500">{b.branch_name}</span> },
            { key: 'qty', label: t('quantity'), align: 'end', render: (b) => <span className="tabular-nums font-medium">{formatNumber(b.quantity, 2)}</span> },
            { key: 'avg', label: t('unitCost'), align: 'end', render: (b) => <span className="tabular-nums">{formatMoney(b.avg_cost, currency, lang)}</span> },
          ]}
        />
      )}

      {tab === 'lots' && (
        <DataTable
          rowKey={(l) => l.id}
          emptyText={t('emptyState')}
          rows={lots}
          columns={[
            { key: 'lot', label: t('lotSerial'), render: (l) => <span className="font-mono text-xs">{l.lot_number}</span> },
            { key: 'prod', label: t('description'), render: (l) => <span>{l.product_name}</span> },
            { key: 'wh', label: t('warehouse'), render: (l) => <span>{l.warehouse_name}</span> },
            { key: 'exp', label: t('expiry'), render: (l) => <span className="text-xs">{formatDate(l.expiry_date, lang)}</span> },
            { key: 'qty', label: t('quantity'), align: 'end', render: (l) => <span className="tabular-nums">{formatNumber(l.quantity, 2)}</span> },
          ]}
        />
      )}

      {tab === 'movements' && (
        <DataTable
          rowKey={(m) => m.id}
          emptyText={t('emptyState')}
          rows={movements}
          columns={[
            { key: 'dt', label: t('date'), render: (m) => <span className="text-xs">{formatDate(m.created_at, lang)}</span> },
            { key: 'type', label: t('type'), render: (m) => <span className="text-xs capitalize">{m.movement_type.replace(/_/g, ' ')}</span> },
            { key: 'prod', label: t('description'), render: (m) => <span>{m.sku} — {m.product_name}</span> },
            { key: 'wh', label: t('warehouse'), render: (m) => <span className="text-xs text-slate-500">{m.warehouse_name}</span> },
            { key: 'ref', label: t('reference'), render: (m) => <span className="font-mono text-xs">{m.reference}</span> },
            {
              key: 'qty',
              label: t('quantity'),
              align: 'end',
              render: (m) => (
                <span className={`tabular-nums font-medium ${m.quantity >= 0 ? 'text-emerald-700' : 'text-rose-700'}`}>
                  {m.quantity >= 0 ? '+' : ''}{formatNumber(m.quantity, 2)}
                </span>
              ),
            },
          ]}
        />
      )}

      {/* New / Edit Product Modal */}
      <Modal open={prodModal} onClose={() => { setProdModal(false); setEditingProd(null); }} title={editingProd ? t('editProduct') : t('newProduct')}>
        <form onSubmit={submitProduct} className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('sku')} required>
              <Input value={prodForm.sku} disabled={Boolean(editingProd)} onChange={(e) => setProdForm({ ...prodForm, sku: e.target.value })} required />
            </Field>
            <Field label={t('barcode')}>
              <Input value={prodForm.barcode} onChange={(e) => setProdForm({ ...prodForm, barcode: e.target.value })} />
            </Field>
          </div>
          <Field label={t('description')} required>
            <Input value={prodForm.name} onChange={(e) => setProdForm({ ...prodForm, name: e.target.value })} required />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('category')}>
              <Input value={prodForm.category} onChange={(e) => setProdForm({ ...prodForm, category: e.target.value })} />
            </Field>
            <Field label={t('tracking')}>
              <Select value={prodForm.tracking_mode} onChange={(e) => setProdForm({ ...prodForm, tracking_mode: e.target.value })}>
                <option value="none">{t('trackStandard')}</option>
                <option value="batch_expiry">{t('trackBatchExpiry')}</option>
                <option value="serial_imei">{t('trackSerialImei')}</option>
                <option value="variant">{t('trackVariant')}</option>
              </Select>
            </Field>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <Field label={t('costPrice')}>
              <Input type="number" min="0" step="0.01" value={prodForm.cost_price} onChange={(e) => setProdForm({ ...prodForm, cost_price: Number(e.target.value) })} />
            </Field>
            <Field label={t('salePrice')}>
              <Input type="number" min="0" step="0.01" value={prodForm.sale_price} onChange={(e) => setProdForm({ ...prodForm, sale_price: Number(e.target.value) })} />
            </Field>
            <Field label={t('taxRate')}>
              <Input type="number" min="0" max="50" step="0.5" value={prodForm.tax_rate} onChange={(e) => setProdForm({ ...prodForm, tax_rate: Number(e.target.value) })} />
            </Field>
            <Field label={t('reorderPoint')}>
              <Input type="number" min="0" step="1" value={prodForm.reorder_point} onChange={(e) => setProdForm({ ...prodForm, reorder_point: Number(e.target.value) })} />
            </Field>
          </div>
          <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
            <Button variant="secondary" onClick={() => { setProdModal(false); setEditingProd(null); }}>{t('cancel')}</Button>
            <Button type="submit" variant="primary">{editingProd ? t('save') : t('create')}</Button>
          </div>
        </form>
      </Modal>

      {/* Adjust Stock Modal */}
      <Modal open={adjModal} onClose={() => setAdjModal(false)} title={t('adjustStock')}>
        <form onSubmit={submitAdjust} className="space-y-3">
          <Field label={t('warehouse')} required>
            <Select value={adjForm.warehouseId} onChange={(e) => setAdjForm({ ...adjForm, warehouseId: e.target.value })}>
              {session.warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
            </Select>
          </Field>
          <Field label={t('tabProducts')} required>
            <Select value={adjForm.productId} onChange={(e) => setAdjForm({ ...adjForm, productId: e.target.value })}>
              {products.map((p) => <option key={p.id} value={p.id}>{p.sku} — {p.name}</option>)}
            </Select>
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('deltaQty')} required>
              <Input type="number" step="0.01" value={adjForm.deltaQty} onChange={(e) => setAdjForm({ ...adjForm, deltaQty: Number(e.target.value) })} required />
            </Field>
            <Field label={t('unitCost')}>
              <Input type="number" min="0" step="0.01" value={adjForm.unitCost} onChange={(e) => setAdjForm({ ...adjForm, unitCost: Number(e.target.value) })} />
            </Field>
          </div>
          <Field label={t('notes')}>
            <Input value={adjForm.reason} onChange={(e) => setAdjForm({ ...adjForm, reason: e.target.value })} />
          </Field>
          <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
            <Button variant="secondary" onClick={() => setAdjModal(false)}>{t('cancel')}</Button>
            <Button type="submit" variant="primary">{t('save')}</Button>
          </div>
        </form>
      </Modal>

      {/* Transfer Stock Modal */}
      <Modal open={trModal} onClose={() => setTrModal(false)} title={t('transferStock')}>
        <form onSubmit={submitTransfer} className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('fromLabel')} required>
              <Select value={trForm.fromWarehouseId} onChange={(e) => setTrForm({ ...trForm, fromWarehouseId: e.target.value })}>
                {session.warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
              </Select>
            </Field>
            <Field label={t('toLabel')} required>
              <Select value={trForm.toWarehouseId} onChange={(e) => setTrForm({ ...trForm, toWarehouseId: e.target.value })}>
                {session.warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
              </Select>
            </Field>
          </div>
          <Field label={t('tabProducts')} required>
            <Select value={trForm.productId} onChange={(e) => setTrForm({ ...trForm, productId: e.target.value })}>
              {products.map((p) => <option key={p.id} value={p.id}>{p.sku} — {p.name}</option>)}
            </Select>
          </Field>
          <Field label={t('quantity')} required>
            <Input type="number" min="0.01" step="0.01" value={trForm.quantity} onChange={(e) => setTrForm({ ...trForm, quantity: Number(e.target.value) })} required />
          </Field>
          <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
            <Button variant="secondary" onClick={() => setTrModal(false)}>{t('cancel')}</Button>
            <Button type="submit" variant="primary">{t('transferStock')}</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
