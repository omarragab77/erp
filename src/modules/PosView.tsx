import React, { useCallback, useEffect, useState } from 'react';
import { Minus, Plus, ShoppingCart, Trash2 } from 'lucide-react';
import type { Language, SessionPayload } from '../../shared/types.ts';
import { api, formatDate, formatMoney } from '../lib/api.ts';
import { createTranslator } from '../i18n/translations.ts';
import { Button, DataTable, ErrorBanner, Field, Input, PageHeader, Select } from '../components/ui.tsx';

interface Product { id: string; sku: string; name: string; sale_price: number; tax_rate: number; total_stock: number; }
interface Shift { id: string; terminal_name: string; opening_cash: number; expected_cash: number; total_sales: number; order_count: number; branch_name: string; warehouse_name: string; }
interface PosOrder { id: string; receipt_number: string; payment_method: string; total_amount: number; created_at: string; }

export function PosView({ session, lang, onToast }: { session: SessionPayload; lang: Language; onToast: (msg: string) => void }) {
  const t = createTranslator(lang);
  const currency = session.company.currency;
  const [error, setError] = useState<string | null>(null);
  const [activeShift, setActiveShift] = useState<Shift | null>(null);
  const [orders, setOrders] = useState<PosOrder[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [search, setSearch] = useState('');
  const [cart, setCart] = useState<Array<{ product: Product; qty: number }>>([]);
  const [method, setMethod] = useState<'cash' | 'card'>('cash');
  const [discount, setDiscount] = useState(0);
  const [tendered, setTendered] = useState(0);
  const [shiftForm, setShiftForm] = useState({ branchId: session.branches[0]?.id || '', warehouseId: session.warehouses[0]?.id || '', openingCash: 0 });
  const [closingCash, setClosingCash] = useState(0);

  const loadAll = useCallback(async () => {
    setError(null);
    try {
      const [st, prods] = await Promise.all([
        api<{ activeShift: Shift | null; recentOrders: PosOrder[] }>('/pos/state'),
        api<Product[]>('/products'),
      ]);
      setActiveShift(st.activeShift);
      setOrders(st.recentOrders);
      setProducts(prods);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load POS.');
    }
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const openShift = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await api('/pos/shifts/open', { method: 'POST', body: shiftForm });
      onToast('Shift opened');
      loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to open shift.');
    }
  };

  const closeShift = async () => {
    if (!activeShift) return;
    setError(null);
    try {
      await api(`/pos/shifts/${activeShift.id}/close`, { method: 'POST', body: { closingCash } });
      onToast('Shift closed');
      loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to close shift.');
    }
  };

  const addToCart = (product: Product) => {
    setCart((prev) => {
      const existing = prev.find((i) => i.product.id === product.id);
      if (existing) return prev.map((i) => (i.product.id === product.id ? { ...i, qty: i.qty + 1 } : i));
      return [...prev, { product, qty: 1 }];
    });
  };

  const subtotal = cart.reduce((s, i) => s + i.qty * i.product.sale_price, 0);
  const tax = cart.reduce((s, i) => s + i.qty * i.product.sale_price * (i.product.tax_rate / 100), 0);
  const total = Math.max(0, subtotal - discount + tax);

  const checkout = async () => {
    if (!activeShift || cart.length === 0) return;
    setError(null);
    try {
      const res = await api<{ receipt_number: string }>('/pos/checkout', {
        method: 'POST',
        body: {
          shiftId: activeShift.id,
          paymentMethod: method,
          discountAmount: discount,
          amountTendered: method === 'cash' ? (tendered || total) : total,
          items: cart.map((i) => ({ productId: i.product.id, quantity: i.qty })),
        },
      });
      setCart([]);
      setDiscount(0);
      setTendered(0);
      onToast(`Receipt ${res.receipt_number}`);
      loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Checkout failed.');
    }
  };

  const filtered = products.filter((p) => !search || p.name.toLowerCase().includes(search.toLowerCase()) || p.sku.toLowerCase().includes(search.toLowerCase()));

  return (
    <div>
      <PageHeader title={t('mod_pos')} subtitle={activeShift ? `${activeShift.terminal_name} · ${t('expectedCash')}: ${formatMoney(activeShift.expected_cash, currency, lang)}` : undefined} />
      <ErrorBanner message={error} />

      {!activeShift ? (
        <div className="max-w-md bg-white border border-slate-200 rounded p-5">
          <h2 className="text-[15px] font-semibold mb-3">{t('openShift')}</h2>
          <form onSubmit={openShift} className="space-y-3">
            <Field label={t('branch')}>
              <Select value={shiftForm.branchId} onChange={(e) => setShiftForm({ ...shiftForm, branchId: e.target.value })}>
                {session.branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </Select>
            </Field>
            <Field label={t('warehouse')}>
              <Select value={shiftForm.warehouseId} onChange={(e) => setShiftForm({ ...shiftForm, warehouseId: e.target.value })}>
                {session.warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
              </Select>
            </Field>
            <Field label={t('openingCash')}>
              <Input type="number" min="0" step="0.01" value={shiftForm.openingCash} onChange={(e) => setShiftForm({ ...shiftForm, openingCash: Number(e.target.value) })} />
            </Field>
            <Button type="submit" variant="primary" className="w-full">{t('openShift')}</Button>
          </form>
        </div>
      ) : (
        <div className="grid lg:grid-cols-12 gap-4">
          <div className="lg:col-span-7 space-y-3">
            <Input placeholder={t('search')} value={search} onChange={(e) => setSearch(e.target.value)} />
            <div className="grid sm:grid-cols-2 md:grid-cols-3 gap-2.5">
              {filtered.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => addToCart(p)}
                  className="text-start bg-white border border-slate-200 hover:border-teal-700 rounded p-3 transition-colors cursor-pointer"
                >
                  <div className="text-[11px] font-mono text-slate-400">{p.sku}</div>
                  <div className="text-[13px] font-medium text-slate-900 truncate mt-0.5">{p.name}</div>
                  <div className="flex items-center justify-between mt-2 text-xs">
                    <span className="font-semibold text-teal-800 tabular-nums">{formatMoney(p.sale_price, currency, lang)}</span>
                    <span className="text-slate-400 tabular-nums">{p.total_stock}</span>
                  </div>
                </button>
              ))}
              {filtered.length === 0 && <div className="col-span-full py-10 text-center text-sm text-slate-400">{t('emptyState')}</div>}
            </div>

            <div className="pt-4">
              <DataTable
                rowKey={(o) => o.id}
                emptyText={t('emptyState')}
                rows={orders}
                columns={[
                  { key: 'num', label: '#', render: (o) => <span className="font-mono text-xs">{o.receipt_number}</span> },
                  { key: 'dt', label: t('date'), render: (o) => <span className="text-xs">{formatDate(o.created_at, lang)}</span> },
                  { key: 'm', label: t('method'), render: (o) => <span className="text-xs capitalize">{o.payment_method}</span> },
                  { key: 'tot', label: t('total'), align: 'end', render: (o) => <span className="tabular-nums font-medium">{formatMoney(o.total_amount, currency, lang)}</span> },
                ]}
              />
            </div>
          </div>

          <div className="lg:col-span-5 space-y-4">
            <div className="bg-white border border-slate-200 rounded p-4 space-y-3">
              <div className="flex items-center justify-between border-b border-slate-200 pb-2">
                <span className="text-sm font-semibold flex items-center gap-1.5"><ShoppingCart className="w-4 h-4 text-teal-700" /> {t('cart')}</span>
                <button type="button" onClick={() => setCart([])} className="text-xs text-slate-500 hover:text-slate-900 cursor-pointer">{t('clearCart')}</button>
              </div>
              <div className="space-y-2 max-h-64 overflow-y-auto">
                {cart.map((item) => (
                  <div key={item.product.id} className="flex items-center justify-between gap-2 text-xs">
                    <div className="min-w-0 flex-1 truncate font-medium">{item.product.name}</div>
                    <div className="flex items-center gap-1">
                      <button type="button" onClick={() => setCart((p) => p.map((i) => i.product.id === item.product.id ? { ...i, qty: Math.max(1, i.qty - 1) } : i))} className="p-1 border border-slate-200 rounded cursor-pointer"><Minus className="w-3 h-3" /></button>
                      <span className="w-6 text-center tabular-nums">{item.qty}</span>
                      <button type="button" onClick={() => addToCart(item.product)} className="p-1 border border-slate-200 rounded cursor-pointer"><Plus className="w-3 h-3" /></button>
                      <button type="button" onClick={() => setCart((p) => p.filter((i) => i.product.id !== item.product.id))} className="p-1 text-red-600 cursor-pointer"><Trash2 className="w-3 h-3" /></button>
                    </div>
                  </div>
                ))}
                {cart.length === 0 && <div className="py-6 text-center text-xs text-slate-400">{t('emptyState')}</div>}
              </div>

              <div className="border-t border-slate-200 pt-3 space-y-2 text-[13px]">
                <div className="flex justify-between"><span>{t('subtotal')}</span><span className="tabular-nums">{formatMoney(subtotal, currency, lang)}</span></div>
                <div className="flex justify-between"><span>{t('tax')}</span><span className="tabular-nums">{formatMoney(tax, currency, lang)}</span></div>
                <div className="flex justify-between font-semibold text-[15px] pt-1 border-t border-slate-100"><span>{t('total')}</span><span className="tabular-nums text-teal-800">{formatMoney(total, currency, lang)}</span></div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <Select value={method} onChange={(e) => setMethod(e.target.value as 'cash' | 'card')}>
                  <option value="cash">{t('methodCash')}</option>
                  <option value="card">{t('methodCard')}</option>
                </Select>
                <Input type="number" min="0" step="0.01" placeholder={t('discount')} value={discount || ''} onChange={(e) => setDiscount(Number(e.target.value))} />
              </div>
              {method === 'cash' && (
                <Input type="number" min="0" step="0.01" placeholder={t('tendered')} value={tendered || ''} onChange={(e) => setTendered(Number(e.target.value))} />
              )}
              <Button variant="primary" className="w-full" disabled={cart.length === 0} onClick={checkout}>{t('checkout')}</Button>
            </div>

            <div className="bg-white border border-slate-200 rounded p-4 space-y-2.5">
              <div className="text-xs font-semibold text-slate-700">{t('closeShift')}</div>
              <div className="flex gap-2">
                <Input type="number" min="0" step="0.01" placeholder={t('closingCash')} value={closingCash || ''} onChange={(e) => setClosingCash(Number(e.target.value))} />
                <Button variant="secondary" onClick={closeShift}>{t('closeShift')}</Button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
