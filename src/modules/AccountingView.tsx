import React, { useCallback, useEffect, useState } from 'react';
import { Check, Download, Lock, Plus, Printer, RotateCcw } from 'lucide-react';
import type { Language, SessionPayload } from '../../shared/types.ts';
import { api, exportToCsv, formatDate, formatMoney, todayIso } from '../lib/api.ts';
import { createTranslator } from '../i18n/translations.ts';
import { Button, DataTable, ErrorBanner, Field, Input, Modal, PageHeader, SegmentedTabs, Select, StatStrip, StatusText } from '../components/ui.tsx';

interface AccountRow {
  id: string;
  code: string;
  name: string;
  name_ar?: string;
  name_fr?: string;
  type: string;
  subtype: string;
  total_debit: number;
  total_credit: number;
  balance: number;
}

interface JournalRow {
  id: string;
  entry_number: string;
  entry_date: string;
  reference: string;
  description: string;
  source_module: string;
  status: string;
  total_debit: number;
  total_credit: number;
  branch_name: string;
  lines: Array<{ id: string; account_code: string; account_name: string; debit: number; credit: number; cost_center_code?: string }>;
}

interface LedgerRow {
  id: string;
  entry_number: string;
  entry_date: string;
  account_code: string;
  account_name: string;
  description: string;
  debit: number;
  credit: number;
  running_balance: number;
  reconciled: number;
}

export function AccountingView({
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
  const [tab, setTab] = useState('journal');
  const [error, setError] = useState<string | null>(null);

  const [accounts, setAccounts] = useState<AccountRow[]>([]);
  const [entries, setEntries] = useState<JournalRow[]>([]);
  const [ledger, setLedger] = useState<LedgerRow[]>([]);
  const [ledgerAccount, setLedgerAccount] = useState('');
  const [tb, setTb] = useState<{ rows: AccountRow[]; totalDebit: number; totalCredit: number; balanced: boolean } | null>(null);
  const [income, setIncome] = useState<{ revenues: AccountRow[]; cogs: AccountRow[]; operatingExpenses: AccountRow[]; totalRevenue: number; totalCogs: number; grossProfit: number; totalOpex: number; netIncome: number } | null>(null);
  const [bs, setBs] = useState<{ assets: AccountRow[]; liabilities: AccountRow[]; equity: AccountRow[]; currentPeriodEarnings: number; totalAssets: number; totalLiabilities: number; totalEquity: number; totalLiabilitiesAndEquity: number } | null>(null);
  const [cf, setCf] = useState<{ operating: Array<{ label: string; amount: number }>; financing: Array<{ label: string; amount: number }>; totalOperating: number; totalFinancing: number; netCashChange: number } | null>(null);
  const [payments, setPayments] = useState<Array<{ id: string; payment_number: string; payment_date: string; payment_type: string; party_type: string; party_name: string; amount: number; method: string; reference: string }>>([]);
  const [fiscalYears, setFiscalYears] = useState<Array<{ id: string; name: string; start_date: string; end_date: string; status: string }>>([]);

  const [jeModal, setJeModal] = useState(false);
  const [jeForm, setJeForm] = useState({
    branchId: session.branches[0]?.id || '',
    entryDate: todayIso(),
    reference: '',
    description: '',
    lines: [
      { accountCode: '1010', debit: 0, credit: 0, costCenterId: '' },
      { accountCode: '3010', debit: 0, credit: 0, costCenterId: '' },
    ],
  });

  const [accModal, setAccModal] = useState(false);
  const [accForm, setAccForm] = useState({ code: '', name: '', name_ar: '', type: 'expense', subtype: 'operating' });

  const loadAll = useCallback(async () => {
    setError(null);
    try {
      const [accs, jes, tbRes, incRes, bsRes, cfRes, pays, fys] = await Promise.all([
        api<AccountRow[]>('/accounts'),
        api<JournalRow[]>('/journal-entries'),
        api<{ rows: AccountRow[]; totalDebit: number; totalCredit: number; balanced: boolean }>('/statements/trial-balance'),
        api<typeof income>('/statements/income'),
        api<typeof bs>('/statements/balance-sheet'),
        api<typeof cf>('/statements/cash-flow'),
        api<typeof payments>('/payments'),
        api<typeof fiscalYears>('/fiscal-years'),
      ]);
      setAccounts(accs);
      setEntries(jes);
      setTb(tbRes);
      setIncome(incRes);
      setBs(bsRes);
      setCf(cfRes);
      setPayments(pays);
      setFiscalYears(fys);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load accounting data.');
    }
  }, []);

  const loadLedger = useCallback(async () => {
    try {
      const rows = await api<LedgerRow[]>(`/ledger${ledgerAccount ? `?accountId=${encodeURIComponent(ledgerAccount)}` : ''}`);
      setLedger(rows);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load ledger.');
    }
  }, [ledgerAccount]);

  useEffect(() => {
    loadAll();
  }, [branchKey, loadAll]);

  useEffect(() => {
    if (tab !== 'ledger') return;
    loadLedger();
  }, [tab, ledgerAccount, branchKey, loadLedger]);

  const accName = (a: { name: string; name_ar?: string; name_fr?: string }) =>
    lang === 'ar' && a.name_ar ? a.name_ar : lang === 'fr' && a.name_fr ? a.name_fr : a.name;

  const accDisplay = (a: { code: string; name: string; name_ar?: string; name_fr?: string }) =>
    `${a.code} — ${accName(a)}`;

  const submitJe = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      const res = await api<{ entry_number: string }>('/journal-entries', {
        method: 'POST',
        body: {
          ...jeForm,
          lines: jeForm.lines.map((l) => ({
            accountCode: l.accountCode,
            debit: Number(l.debit) || 0,
            credit: Number(l.credit) || 0,
            costCenterId: l.costCenterId || undefined,
          })),
        },
      });
      setJeModal(false);
      onToast(`${res.entry_number} ${t('st_posted')}`);
      setJeForm({
        branchId: session.branches[0]?.id || '',
        entryDate: todayIso(),
        reference: '',
        description: '',
        lines: [
          { accountCode: '1010', debit: 0, credit: 0, costCenterId: '' },
          { accountCode: '3010', debit: 0, credit: 0, costCenterId: '' },
        ],
      });
      loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Journal entry failed.');
    }
  };

  const submitAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await api('/accounts', { method: 'POST', body: accForm });
      setAccModal(false);
      setAccForm({ code: '', name: '', name_ar: '', type: 'expense', subtype: 'operating' });
      onToast(t('save'));
      loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Account creation failed.');
    }
  };

  const handleReverse = async (id: string) => {
    setError(null);
    try {
      const r = await api<{ entry_number: string }>(`/journal-entries/${id}/reverse`, { method: 'POST' });
      onToast(`${t('st_reversed')} (${r.entry_number})`);
      loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Reversal failed.');
    }
  };

  const handlePostDraft = async (id: string) => {
    setError(null);
    try {
      await api(`/journal-entries/${id}/post`, { method: 'POST' });
      onToast(t('st_posted'));
      loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Post failed.');
    }
  };

  const handleReconcile = async (row: LedgerRow) => {
    setError(null);
    try {
      const next = row.reconciled ? 0 : 1;
      await api(`/ledger/${row.id}/reconcile`, { method: 'PATCH', body: { reconciled: Boolean(next) } });
      setLedger((prev) => prev.map((r) => (r.id === row.id ? { ...r, reconciled: next } : r)));
      onToast(next ? t('reconciled') : t('unreconciled'));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Reconciliation failed.');
    }
  };

  const handleCloseFiscalYear = async (id: string) => {
    setError(null);
    try {
      const res = await api<{ netIncome: number; closing_entry_number: string | null }>(`/fiscal-years/${id}/close`, { method: 'POST' });
      onToast(res.closing_entry_number ? `${t('st_closed')} (${res.closing_entry_number})` : t('st_closed'));
      loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to close fiscal year.');
    }
  };

  const handleReopenFiscalYear = async (id: string) => {
    setError(null);
    try {
      await api(`/fiscal-years/${id}`, { method: 'PATCH', body: { status: 'open' } });
      onToast(t('st_open'));
      loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to reopen fiscal year.');
    }
  };

  const jeTotalDr = jeForm.lines.reduce((s, l) => s + (Number(l.debit) || 0), 0);
  const jeTotalCr = jeForm.lines.reduce((s, l) => s + (Number(l.credit) || 0), 0);

  return (
    <div>
      <PageHeader
        title={t('mod_accounting')}
        subtitle={tb ? `${tb.balanced ? t('balanced') : t('unbalanced')} · ${formatMoney(tb.totalDebit, currency, lang)}` : undefined}
        actions={
          <>
            <Button variant="secondary" onClick={() => window.print()} className="no-print">
              <Printer className="w-4 h-4" /> {t('print')}
            </Button>
            {tab === 'coa' && (
              <Button variant="secondary" onClick={() => setAccModal(true)}>
                <Plus className="w-4 h-4" /> {t('newAccount')}
              </Button>
            )}
            <Button variant="primary" onClick={() => setJeModal(true)}>
              <Plus className="w-4 h-4" /> {t('newJournalEntry')}
            </Button>
          </>
        }
      />

      <ErrorBanner message={error} />

      <SegmentedTabs
        active={tab}
        onChange={setTab}
        tabs={[
          { key: 'journal', label: t('tabJournal'), count: entries.length },
          { key: 'coa', label: t('tabCoa'), count: accounts.length },
          { key: 'ledger', label: t('tabLedger') },
          { key: 'tb', label: t('tabTrialBalance') },
          { key: 'income', label: t('tabIncome') },
          { key: 'bs', label: t('tabBalanceSheet') },
          { key: 'cf', label: t('tabCashFlow') },
          { key: 'payments', label: t('tabPayments'), count: payments.length },
          { key: 'fy', label: t('tabFiscalYears') },
        ]}
      />

      {tab === 'journal' && (
        <DataTable
          rowKey={(r) => r.id}
          emptyText={t('emptyState')}
          rows={entries}
          columns={[
            { key: 'num', label: '#', render: (r) => <span className="font-mono text-xs">{r.entry_number}</span> },
            { key: 'date', label: t('date'), render: (r) => <span className="text-xs">{formatDate(r.entry_date, lang)}</span> },
            { key: 'ref', label: t('reference'), render: (r) => <span className="font-mono text-xs text-slate-500">{r.reference || '—'}</span> },
            { key: 'desc', label: t('description'), render: (r) => <span>{r.description}</span> },
            { key: 'src', label: t('source'), render: (r) => <span className="text-xs text-slate-500">{r.source_module}</span> },
            { key: 'dr', label: t('debit'), align: 'end', render: (r) => <span className="tabular-nums">{formatMoney(r.total_debit, currency, lang)}</span> },
            { key: 'cr', label: t('credit'), align: 'end', render: (r) => <span className="tabular-nums">{formatMoney(r.total_credit, currency, lang)}</span> },
            { key: 'st', label: t('status'), render: (r) => <StatusText status={r.status} label={t(`st_${r.status}`)} /> },
            {
              key: 'act',
              label: t('actions'),
              align: 'end',
              render: (r) => (
                <div className="inline-flex gap-1">
                  {r.status === 'draft' && (
                    <Button size="sm" variant="secondary" onClick={() => handlePostDraft(r.id)}>
                      {t('post')}
                    </Button>
                  )}
                  {r.status === 'posted' && (
                    <Button size="sm" variant="ghost" onClick={() => handleReverse(r.id)} title={t('reverse')}>
                      <RotateCcw className="w-3.5 h-3.5" />
                    </Button>
                  )}
                </div>
              ),
            },
          ]}
        />
      )}

      {tab === 'coa' && (
        <DataTable
          rowKey={(a) => a.id}
          emptyText={t('emptyState')}
          rows={accounts}
          columns={[
            { key: 'code', label: t('code'), render: (a) => <span className="font-mono text-xs font-medium">{a.code}</span> },
            { key: 'name', label: t('description'), render: (a) => <span>{accName(a)}</span> },
            { key: 'type', label: t('type'), render: (a) => <span className="text-xs text-slate-500">{t(`accType_${a.type}`)}</span> },
            { key: 'dr', label: t('debit'), align: 'end', render: (a) => <span className="tabular-nums">{formatMoney(a.total_debit, currency, lang)}</span> },
            { key: 'cr', label: t('credit'), align: 'end', render: (a) => <span className="tabular-nums">{formatMoney(a.total_credit, currency, lang)}</span> },
            { key: 'bal', label: t('balance'), align: 'end', render: (a) => <span className="tabular-nums font-medium">{formatMoney(a.balance, currency, lang)}</span> },
          ]}
        />
      )}

      {tab === 'ledger' && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2 no-print">
            <Select className="max-w-xs" value={ledgerAccount} onChange={(e) => setLedgerAccount(e.target.value)}>
              <option value="">{t('allAccounts')}</option>
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>{accDisplay(a)}</option>
              ))}
            </Select>
          </div>
          <DataTable
            rowKey={(r) => r.id}
            emptyText={t('emptyState')}
            rows={ledger}
            columns={[
              { key: 'date', label: t('date'), render: (r) => <span className="text-xs">{formatDate(r.entry_date, lang)}</span> },
              { key: 'num', label: '#', render: (r) => <span className="font-mono text-xs">{r.entry_number}</span> },
              { key: 'acc', label: t('account'), render: (r) => <span className="text-xs">{r.account_code} — {r.account_name}</span> },
              { key: 'desc', label: t('description'), render: (r) => <span className="text-xs">{r.description}</span> },
              { key: 'dr', label: t('debit'), align: 'end', render: (r) => <span className="tabular-nums">{formatMoney(r.debit, currency, lang)}</span> },
              { key: 'cr', label: t('credit'), align: 'end', render: (r) => <span className="tabular-nums">{formatMoney(r.credit, currency, lang)}</span> },
              { key: 'run', label: t('runningBalance'), align: 'end', render: (r) => <span className="tabular-nums font-medium">{formatMoney(r.running_balance, currency, lang)}</span> },
              {
                key: 'rec',
                label: t('reconcile'),
                align: 'end',
                render: (r) => (
                  <button
                    type="button"
                    onClick={() => handleReconcile(r)}
                    className={`inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium rounded border cursor-pointer transition-colors ${
                      r.reconciled
                        ? 'border-emerald-300 bg-emerald-50 text-emerald-700'
                        : 'border-slate-200 bg-white text-slate-500 hover:border-teal-700 hover:text-teal-700'
                    }`}
                  >
                    <Check className="w-3 h-3" />
                    {r.reconciled ? t('reconciled') : t('unreconciled')}
                  </button>
                ),
              },
            ]}
          />
        </div>
      )}

      {tab === 'tb' && tb && (
        <div className="space-y-3">
          <div className="flex justify-end no-print">
            <Button
              size="sm"
              variant="secondary"
              onClick={() =>
                exportToCsv(
                  'trial-balance.csv',
                  [t('code'), t('account'), t('type'), t('debit'), t('credit'), t('balance')],
                  tb.rows.map((r) => [r.code, r.name, r.type, r.total_debit, r.total_credit, r.balance])
                )
              }
            >
              <Download className="w-3.5 h-3.5" /> {t('exportCsv')}
            </Button>
          </div>
          <StatStrip
            items={[
              { label: t('totalDebit'), value: formatMoney(tb.totalDebit, currency, lang) },
              { label: t('totalCredit'), value: formatMoney(tb.totalCredit, currency, lang) },
              { label: t('status'), value: tb.balanced ? t('balanced') : t('unbalanced'), tone: tb.balanced ? 'positive' : 'negative' },
              { label: t('accounts'), value: String(tb.rows.length) },
            ]}
          />
          <DataTable
            rowKey={(a) => a.id}
            emptyText={t('emptyState')}
            rows={tb.rows.filter((r) => r.total_debit !== 0 || r.total_credit !== 0)}
            columns={[
              { key: 'code', label: t('code'), render: (a) => <span className="font-mono text-xs">{a.code}</span> },
              { key: 'name', label: t('description'), render: (a) => <span>{accName(a)}</span> },
              { key: 'dr', label: t('debit'), align: 'end', render: (a) => <span className="tabular-nums">{formatMoney(a.total_debit, currency, lang)}</span> },
              { key: 'cr', label: t('credit'), align: 'end', render: (a) => <span className="tabular-nums">{formatMoney(a.total_credit, currency, lang)}</span> },
              { key: 'bal', label: t('balance'), align: 'end', render: (a) => <span className="tabular-nums font-medium">{formatMoney(a.balance, currency, lang)}</span> },
            ]}
          />
        </div>
      )}

      {tab === 'income' && income && (
        <div className="space-y-4">
          <StatStrip
            items={[
              { label: t('kpiRevenue'), value: formatMoney(income.totalRevenue, currency, lang), tone: 'positive' },
              { label: t('cogs'), value: formatMoney(income.totalCogs, currency, lang) },
              { label: t('grossProfit'), value: formatMoney(income.grossProfit, currency, lang) },
              { label: t('netIncome'), value: formatMoney(income.netIncome, currency, lang), tone: income.netIncome >= 0 ? 'accent' : 'negative' },
            ]}
          />
          <DataTable
            rowKey={(r) => r.id}
            emptyText={t('emptyState')}
            rows={[...income.revenues, ...income.cogs, ...income.operatingExpenses]}
            columns={[
              { key: 'code', label: t('code'), render: (r) => <span className="font-mono text-xs">{r.code}</span> },
              { key: 'name', label: t('description'), render: (r) => <span>{accName(r)}</span> },
              { key: 'type', label: t('type'), render: (r) => <span className="text-xs text-slate-500">{t(`accType_${r.type}`)}</span> },
              { key: 'bal', label: t('amount'), align: 'end', render: (r) => <span className="tabular-nums font-medium">{formatMoney(r.balance, currency, lang)}</span> },
            ]}
          />
        </div>
      )}

      {tab === 'bs' && bs && (
        <div className="space-y-4">
          <StatStrip
            items={[
              { label: t('totalAssets'), value: formatMoney(bs.totalAssets, currency, lang) },
              { label: t('totalLiabilities'), value: formatMoney(bs.totalLiabilities, currency, lang) },
              { label: t('totalEquity'), value: formatMoney(bs.totalEquity, currency, lang) },
              {
                label: 'A = L + E',
                value: Math.abs(bs.totalAssets - bs.totalLiabilitiesAndEquity) < 0.05 ? t('balanced') : t('unbalanced'),
                tone: Math.abs(bs.totalAssets - bs.totalLiabilitiesAndEquity) < 0.05 ? 'positive' : 'negative',
              },
            ]}
          />
          <div className="grid lg:grid-cols-2 gap-4">
            <DataTable
              rowKey={(r) => r.id}
              emptyText={t('emptyState')}
              rows={bs.assets}
              columns={[
                { key: 'name', label: t('totalAssets'), render: (r) => <span>{r.code} — {accName(r)}</span> },
                { key: 'bal', label: t('balance'), align: 'end', render: (r) => <span className="tabular-nums font-medium">{formatMoney(r.balance, currency, lang)}</span> },
              ]}
            />
            <DataTable
              rowKey={(r) => r.id}
              emptyText={t('emptyState')}
              rows={[
                ...bs.liabilities,
                ...bs.equity,
                ...(bs.currentPeriodEarnings !== 0
                  ? [{ id: 'cpe', code: 'CYE', name: t('currentEarnings'), type: 'equity', subtype: 'equity', total_debit: 0, total_credit: 0, balance: bs.currentPeriodEarnings }]
                  : []),
              ]}
              columns={[
                { key: 'name', label: `${t('totalLiabilities')} & ${t('totalEquity')}`, render: (r) => <span>{r.code} — {accName(r)}</span> },
                { key: 'bal', label: t('balance'), align: 'end', render: (r) => <span className="tabular-nums font-medium">{formatMoney(r.balance, currency, lang)}</span> },
              ]}
            />
          </div>
        </div>
      )}

      {tab === 'cf' && cf && (
        <div className="space-y-4">
          <StatStrip
            items={[
              { label: t('operatingCashFlow'), value: formatMoney(cf.totalOperating, currency, lang), tone: cf.totalOperating >= 0 ? 'positive' : 'negative' },
              { label: t('financingCashFlow'), value: formatMoney(cf.totalFinancing, currency, lang) },
              { label: t('netCashChange'), value: formatMoney(cf.netCashChange, currency, lang), tone: cf.netCashChange >= 0 ? 'accent' : 'negative' },
              { label: t('sources'), value: String(cf.operating.length + cf.financing.length) },
            ]}
          />
          <DataTable
            rowKey={(r, i) => `${r.label}-${i}`}
            emptyText={t('emptyState')}
            rows={[
              ...cf.operating.map((o) => ({ ...o, section: t('operatingCashFlow') })),
              ...cf.financing.map((f) => ({ ...f, section: t('financingCashFlow') })),
            ]}
            columns={[
              { key: 'sec', label: t('section'), render: (r) => <span className="text-xs text-slate-500">{r.section}</span> },
              { key: 'label', label: t('source'), render: (r) => <span className="font-medium capitalize">{r.label.replace(/_/g, ' ')}</span> },
              {
                key: 'amt',
                label: t('amount'),
                align: 'end',
                render: (r) => (
                  <span className={`tabular-nums font-medium ${r.amount >= 0 ? 'text-emerald-700' : 'text-rose-700'}`}>
                    {formatMoney(r.amount, currency, lang)}
                  </span>
                ),
              },
            ]}
          />
        </div>
      )}

      {tab === 'payments' && (
        <DataTable
          rowKey={(p) => p.id}
          emptyText={t('emptyState')}
          rows={payments}
          columns={[
            { key: 'num', label: '#', render: (p) => <span className="font-mono text-xs">{p.payment_number}</span> },
            { key: 'date', label: t('date'), render: (p) => <span className="text-xs">{formatDate(p.payment_date, lang)}</span> },
            { key: 'type', label: t('type'), render: (p) => <span className="text-xs capitalize">{p.payment_type}</span> },
            { key: 'party', label: t('party'), render: (p) => <span>{p.party_name}</span> },
            { key: 'method', label: t('method'), render: (p) => <span className="text-xs capitalize">{p.method}</span> },
            { key: 'amt', label: t('amount'), align: 'end', render: (p) => <span className="tabular-nums font-medium">{formatMoney(p.amount, currency, lang)}</span> },
          ]}
        />
      )}

      {tab === 'fy' && (
        <DataTable
          rowKey={(f) => f.id}
          emptyText={t('emptyState')}
          rows={fiscalYears}
          columns={[
            { key: 'name', label: t('fiscalYear'), render: (f) => <span className="font-medium">{f.name}</span> },
            { key: 'start', label: t('start'), render: (f) => <span className="text-xs">{formatDate(f.start_date, lang)}</span> },
            { key: 'end', label: t('end'), render: (f) => <span className="text-xs">{formatDate(f.end_date, lang)}</span> },
            { key: 'st', label: t('status'), render: (f) => <StatusText status={f.status} label={t(`st_${f.status}`)} /> },
            {
              key: 'act',
              label: t('actions'),
              align: 'end',
              render: (f) =>
                f.status === 'open' ? (
                  <Button size="sm" variant="primary" onClick={() => handleCloseFiscalYear(f.id)}>
                    <Lock className="w-3.5 h-3.5" /> {t('closeFiscalYear')}
                  </Button>
                ) : (
                  <Button size="sm" variant="secondary" onClick={() => handleReopenFiscalYear(f.id)}>
                    {t('reopen')}
                  </Button>
                ),
            },
          ]}
        />
      )}

      {/* New Journal Entry Modal */}
      <Modal open={jeModal} onClose={() => setJeModal(false)} title={t('newJournalEntry')} size="lg">
        <form onSubmit={submitJe} className="space-y-4">
          <div className="grid sm:grid-cols-3 gap-3">
            <Field label={t('branch')} required>
              <Select value={jeForm.branchId} onChange={(e) => setJeForm({ ...jeForm, branchId: e.target.value })}>
                {session.branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </Select>
            </Field>
            <Field label={t('date')} required>
              <Input type="date" value={jeForm.entryDate} onChange={(e) => setJeForm({ ...jeForm, entryDate: e.target.value })} required />
            </Field>
            <Field label={t('reference')}>
              <Input value={jeForm.reference} onChange={(e) => setJeForm({ ...jeForm, reference: e.target.value })} />
            </Field>
          </div>
          <Field label={t('description')} required>
            <Input value={jeForm.description} onChange={(e) => setJeForm({ ...jeForm, description: e.target.value })} required />
          </Field>

          <div className="space-y-2 border-t border-slate-200 pt-3">
            {jeForm.lines.map((line, idx) => (
              <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                <div className="col-span-4">
                  <Select
                    value={line.accountCode}
                    onChange={(e) => {
                      const next = [...jeForm.lines];
                      next[idx] = { ...next[idx], accountCode: e.target.value };
                      setJeForm({ ...jeForm, lines: next });
                    }}
                  >
                    {accounts.map((a) => <option key={a.code} value={a.code}>{accDisplay(a)}</option>)}
                  </Select>
                </div>
                <div className="col-span-3">
                  <Select
                    value={line.costCenterId}
                    onChange={(e) => {
                      const next = [...jeForm.lines];
                      next[idx] = { ...next[idx], costCenterId: e.target.value };
                      setJeForm({ ...jeForm, lines: next });
                    }}
                  >
                    <option value="">{t('noCostCenter')}</option>
                    {session.costCenters.map((cc) => (
                      <option key={cc.id} value={cc.id}>{cc.code} — {cc.name}</option>
                    ))}
                  </Select>
                </div>
                <div className="col-span-2">
                  <Input
                    type="number"
                    min="0"
                    step="0.01"
                    placeholder={t('debit')}
                    value={line.debit || ''}
                    onChange={(e) => {
                      const next = [...jeForm.lines];
                      next[idx] = { ...next[idx], debit: Number(e.target.value) };
                      setJeForm({ ...jeForm, lines: next });
                    }}
                  />
                </div>
                <div className="col-span-2">
                  <Input
                    type="number"
                    min="0"
                    step="0.01"
                    placeholder={t('credit')}
                    value={line.credit || ''}
                    onChange={(e) => {
                      const next = [...jeForm.lines];
                      next[idx] = { ...next[idx], credit: Number(e.target.value) };
                      setJeForm({ ...jeForm, lines: next });
                    }}
                  />
                </div>
                <div className="col-span-1 text-end">
                  {jeForm.lines.length > 2 && (
                    <button
                      type="button"
                      className="text-xs text-red-600 cursor-pointer"
                      onClick={() => setJeForm({ ...jeForm, lines: jeForm.lines.filter((_, i) => i !== idx) })}
                    >
                      ×
                    </button>
                  )}
                </div>
              </div>
            ))}
            <div className="flex items-center justify-between pt-2 text-xs">
              <Button size="sm" variant="ghost" onClick={() => setJeForm({ ...jeForm, lines: [...jeForm.lines, { accountCode: '1010', debit: 0, credit: 0, costCenterId: '' }] })}>
                <Plus className="w-3.5 h-3.5" /> {t('addLine')}
              </Button>
              <div className="tabular-nums font-medium">
                {t('debit')}: {formatMoney(jeTotalDr, currency, lang)} · {t('credit')}: {formatMoney(jeTotalCr, currency, lang)}
              </div>
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
            <Button variant="secondary" onClick={() => setJeModal(false)}>{t('cancel')}</Button>
            <Button type="submit" variant="primary">{t('post')}</Button>
          </div>
        </form>
      </Modal>

      {/* New Account Modal */}
      <Modal open={accModal} onClose={() => setAccModal(false)} title={t('newAccount')}>
        <form onSubmit={submitAccount} className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('code')} required>
              <Input value={accForm.code} onChange={(e) => setAccForm({ ...accForm, code: e.target.value })} required />
            </Field>
            <Field label={t('type')} required>
              <Select value={accForm.type} onChange={(e) => setAccForm({ ...accForm, type: e.target.value })}>
                <option value="asset">{t('accType_asset')}</option>
                <option value="liability">{t('accType_liability')}</option>
                <option value="equity">{t('accType_equity')}</option>
                <option value="revenue">{t('accType_revenue')}</option>
                <option value="expense">{t('accType_expense')}</option>
              </Select>
            </Field>
          </div>
          <Field label={t('nameEn')} required>
            <Input value={accForm.name} onChange={(e) => setAccForm({ ...accForm, name: e.target.value })} required />
          </Field>
          <Field label={t('nameAr')}>
            <Input value={accForm.name_ar} onChange={(e) => setAccForm({ ...accForm, name_ar: e.target.value })} />
          </Field>
          <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
            <Button variant="secondary" onClick={() => setAccModal(false)}>{t('cancel')}</Button>
            <Button type="submit" variant="primary">{t('create')}</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
