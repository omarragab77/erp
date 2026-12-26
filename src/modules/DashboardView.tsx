import { useEffect, useState } from 'react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { ArrowRight, BookOpen, Package, ShoppingBag, ShoppingCart } from 'lucide-react';
import type { Language, ModuleKey } from '../../shared/types.ts';
import { api, formatDate, formatMoney } from '../lib/api.ts';
import { createTranslator } from '../i18n/translations.ts';
import { DataTable, ErrorBanner, PageHeader, StatStrip, StatusText } from '../components/ui.tsx';

interface DashboardData {
  kpis: {
    revenue: number;
    expenses: number;
    netProfit: number;
    cashPosition: number;
    inventoryValuation: number;
    receivables: number;
    payables: number;
    lowStockCount: number;
    expiringLotsCount: number;
    pendingApprovals: number;
    activeInstallmentsCount: number;
    installmentPortfolio: number;
  };
  monthlyTrend: Array<{ month: string; revenue: number; expenses: number; profit: number }>;
  branchComparison: Array<{ id: string; name: string; revenue: number; expenses: number; profit: number }>;
  recentJournal: Array<{
    id: string;
    entry_number: string;
    entry_date: string;
    description: string;
    source_module: string;
    total_debit: number;
    status: string;
    branch_name: string;
  }>;
  recentAudit: Array<{
    id: string;
    user_name: string;
    module: string;
    action: string;
    summary: string;
    created_at: string;
  }>;
}

export function DashboardView({
  lang,
  currency,
  branchKey,
  onNavigate,
}: {
  lang: Language;
  currency: string;
  branchKey: string;
  onNavigate: (mod: ModuleKey) => void;
}) {
  const t = createTranslator(lang);
  const [data, setData] = useState<DashboardData | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setError(null);
    api<DashboardData>('/dashboard')
      .then((res) => {
        if (active) setData(res);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Failed to load dashboard.');
      });
    return () => {
      active = false;
    };
  }, [branchKey]);

  const isEmpty =
    data &&
    data.recentJournal.length === 0 &&
    data.kpis.revenue === 0 &&
    data.kpis.expenses === 0 &&
    data.kpis.inventoryValuation === 0 &&
    data.kpis.cashPosition === 0;

  return (
    <div>
      <PageHeader title={t('mod_dashboard')} subtitle={currency} />
      <ErrorBanner message={error} />

      {!data ? (
        <div className="py-12 text-center text-sm text-slate-500">{t('loading')}</div>
      ) : (
        <>
          <StatStrip
            items={[
              { label: t('kpiRevenue'), value: formatMoney(data.kpis.revenue, currency, lang), tone: 'positive' },
              { label: t('kpiExpenses'), value: formatMoney(data.kpis.expenses, currency, lang) },
              {
                label: t('kpiNetProfit'),
                value: formatMoney(data.kpis.netProfit, currency, lang),
                tone: data.kpis.netProfit >= 0 ? 'accent' : 'negative',
              },
              { label: t('kpiCash'), value: formatMoney(data.kpis.cashPosition, currency, lang) },
            ]}
          />

          <StatStrip
            items={[
              { label: t('kpiInventory'), value: formatMoney(data.kpis.inventoryValuation, currency, lang) },
              { label: t('kpiReceivables'), value: formatMoney(data.kpis.receivables, currency, lang) },
              { label: t('kpiPayables'), value: formatMoney(data.kpis.payables, currency, lang) },
              {
                label: t('kpiPendingApprovals'),
                value: String(data.kpis.pendingApprovals),
                hint: `${t('kpiLowStock')}: ${data.kpis.lowStockCount}`,
              },
            ]}
          />

          {isEmpty && (
            <div className="mb-5 bg-white border border-teal-200 rounded p-5">
              <h2 className="text-[15px] font-semibold text-slate-900">{t('emptyDashboardTitle')}</h2>
              <p className="text-[13px] text-slate-600 mt-1 max-w-2xl">{t('emptyDashboardSub')}</p>
              <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-2.5 mt-4">
                {[
                  { key: 'inventory' as ModuleKey, icon: Package, label: t('mod_inventory') },
                  { key: 'purchasing' as ModuleKey, icon: ShoppingCart, label: t('mod_purchasing') },
                  { key: 'sales' as ModuleKey, icon: ShoppingBag, label: t('mod_sales') },
                  { key: 'accounting' as ModuleKey, icon: BookOpen, label: t('mod_accounting') },
                ].map((card) => {
                  const Icon = card.icon;
                  return (
                    <button
                      key={card.key}
                      type="button"
                      onClick={() => onNavigate(card.key)}
                      className="flex items-center justify-between px-3.5 py-2.5 border border-slate-200 rounded hover:border-teal-700 hover:bg-teal-50/40 transition-colors cursor-pointer text-[13px] font-medium text-slate-800"
                    >
                      <span className="flex items-center gap-2">
                        <Icon className="w-4 h-4 text-teal-700" />
                        {card.label}
                      </span>
                      <ArrowRight className="w-3.5 h-3.5 text-slate-400 rtl:rotate-180" />
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <div className="grid lg:grid-cols-2 gap-4 mb-5">
            <div className="bg-white border border-slate-200 rounded p-4">
              <div className="text-[13px] font-semibold text-slate-900 mb-3">{t('monthlyPerformance')}</div>
              {data.monthlyTrend.length === 0 ? (
                <div className="h-56 flex items-center justify-center text-xs text-slate-400">{t('emptyState')}</div>
              ) : (
                <div className="h-56">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={data.monthlyTrend}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                      <XAxis dataKey="month" tick={{ fontSize: 11, fill: '#64748B' }} />
                      <YAxis tick={{ fontSize: 11, fill: '#64748B' }} />
                      <Tooltip />
                      <Bar dataKey="revenue" name={t('kpiRevenue')} fill="#0F766E" radius={[2, 2, 0, 0]} />
                      <Bar dataKey="expenses" name={t('kpiExpenses')} fill="#64748B" radius={[2, 2, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>

            <div className="bg-white border border-slate-200 rounded p-4">
              <div className="text-[13px] font-semibold text-slate-900 mb-3">{t('branchComparison')}</div>
              <DataTable
                rowKey={(b) => b.id}
                emptyText={t('emptyState')}
                rows={data.branchComparison}
                columns={[
                  { key: 'name', label: t('branch'), render: (b) => <span className="font-medium">{b.name}</span> },
                  {
                    key: 'revenue',
                    label: t('kpiRevenue'),
                    align: 'end',
                    render: (b) => <span className="tabular-nums">{formatMoney(b.revenue, currency, lang)}</span>,
                  },
                  {
                    key: 'expenses',
                    label: t('kpiExpenses'),
                    align: 'end',
                    render: (b) => <span className="tabular-nums">{formatMoney(b.expenses, currency, lang)}</span>,
                  },
                  {
                    key: 'profit',
                    label: t('kpiNetProfit'),
                    align: 'end',
                    render: (b) => (
                      <span className={`tabular-nums font-medium ${b.profit >= 0 ? 'text-emerald-700' : 'text-rose-700'}`}>
                        {formatMoney(b.profit, currency, lang)}
                      </span>
                    ),
                  },
                ]}
              />
            </div>
          </div>

          <div className="grid lg:grid-cols-2 gap-4">
            <div>
              <div className="text-[13px] font-semibold text-slate-900 mb-2">{t('recentJournal')}</div>
              <DataTable
                rowKey={(j) => j.id}
                emptyText={t('emptyState')}
                rows={data.recentJournal}
                columns={[
                  { key: 'num', label: '#', render: (j) => <span className="font-mono text-xs">{j.entry_number}</span> },
                  { key: 'date', label: t('date'), render: (j) => <span className="text-xs text-slate-500">{formatDate(j.entry_date, lang)}</span> },
                  { key: 'desc', label: t('description'), render: (j) => <span className="truncate max-w-[180px] block">{j.description}</span> },
                  {
                    key: 'amt',
                    label: t('amount'),
                    align: 'end',
                    render: (j) => <span className="tabular-nums">{formatMoney(j.total_debit, currency, lang)}</span>,
                  },
                  { key: 'st', label: t('status'), render: (j) => <StatusText status={j.status} label={t(`st_${j.status}`)} /> },
                ]}
              />
            </div>

            <div>
              <div className="text-[13px] font-semibold text-slate-900 mb-2">{t('recentActivity')}</div>
              <DataTable
                rowKey={(a) => a.id}
                emptyText={t('emptyState')}
                rows={data.recentAudit}
                columns={[
                  { key: 'mod', label: t('module'), render: (a) => <span className="text-xs font-medium text-slate-600">{a.module}</span> },
                  { key: 'sum', label: t('description'), render: (a) => <span className="text-xs">{a.summary}</span> },
                  { key: 'dt', label: t('date'), align: 'end', render: (a) => <span className="text-[11px] text-slate-400">{formatDate(a.created_at, lang)}</span> },
                ]}
              />
            </div>
          </div>
        </>
      )}
    </div>
  );
}
