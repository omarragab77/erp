import React, { useCallback, useEffect, useState } from 'react';
import { Banknote, Plus } from 'lucide-react';
import type { Language, SessionPayload } from '../../shared/types.ts';
import { api, formatDate, formatMoney, todayIso } from '../lib/api.ts';
import { createTranslator } from '../i18n/translations.ts';
import { Button, DataTable, ErrorBanner, Field, Input, Modal, PageHeader, Select, StatusText } from '../components/ui.tsx';

interface ScheduleRow { id: string; installment_no: number; due_date: string; principal_part: number; interest_part: number; total_due: number; status: string; }
interface Contract {
  id: string;
  contract_number: string;
  customer_name: string;
  principal_amount: number;
  total_payable: number;
  monthly_installment: number;
  paid_total: number;
  remaining_balance: number;
  status: string;
  schedule: ScheduleRow[];
}

export function InstallmentsView({ session, lang, branchKey, onToast }: { session: SessionPayload; lang: Language; branchKey: string; onToast: (msg: string) => void }) {
  const t = createTranslator(lang);
  const currency = session.company.currency;
  const [error, setError] = useState<string | null>(null);
  const [contracts, setContracts] = useState<Contract[]>([]);
  const [customers, setCustomers] = useState<Array<{ id: string; name: string }>>([]);
  const [selected, setSelected] = useState<Contract | null>(null);
  const [modal, setModal] = useState(false);
  const [form, setForm] = useState({ branchId: session.branches[0]?.id || '', customerId: '', startDate: todayIso(), principalAmount: 1000, downPayment: 200, adminFee: 25, interestRateAnnual: 12, months: 12 });

  const loadAll = useCallback(async () => {
    setError(null);
    try {
      const [cs, custs] = await Promise.all([api<Contract[]>('/installments/contracts'), api<typeof customers>('/customers')]);
      setContracts(cs);
      setCustomers(custs);
      if (selected) {
        setSelected(cs.find((c) => c.id === selected.id) || null);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load installments.');
    }
  }, [selected]);

  useEffect(() => {
    loadAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [branchKey]);

  const submitContract = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      const res = await api<{ contract_number: string }>('/installments/contracts', { method: 'POST', body: form });
      setModal(false);
      onToast(`${res.contract_number} created`);
      loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Contract creation failed.');
    }
  };

  const paySchedule = async (schId: string) => {
    setError(null);
    try {
      await api(`/installments/schedules/${schId}/pay`, { method: 'POST', body: { method: 'cash' } });
      onToast('Installment collected');
      loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Collection failed.');
    }
  };

  return (
    <div>
      <PageHeader
        title={t('mod_installments')}
        actions={
          <Button variant="primary" disabled={customers.length === 0} onClick={() => { setForm({ ...form, customerId: customers[0]?.id || '' }); setModal(true); }}>
            <Plus className="w-4 h-4" /> {t('newContract')}
          </Button>
        }
      />
      <ErrorBanner message={error} />

      <DataTable
        rowKey={(c) => c.id}
        emptyText={t('emptyState')}
        rows={contracts}
        columns={[
          { key: 'num', label: '#', render: (c) => <span className="font-mono text-xs">{c.contract_number}</span> },
          { key: 'cust', label: t('tabCustomers'), render: (c) => <span className="font-medium">{c.customer_name}</span> },
          { key: 'prin', label: t('principal'), align: 'end', render: (c) => <span className="tabular-nums">{formatMoney(c.principal_amount, currency, lang)}</span> },
          { key: 'mo', label: t('monthlyInstallment'), align: 'end', render: (c) => <span className="tabular-nums">{formatMoney(c.monthly_installment, currency, lang)}</span> },
          { key: 'rem', label: t('remainingBalance'), align: 'end', render: (c) => <span className="tabular-nums font-medium">{formatMoney(c.remaining_balance, currency, lang)}</span> },
          { key: 'st', label: t('status'), render: (c) => <StatusText status={c.status} label={t(`st_${c.status}`)} /> },
          { key: 'act', label: t('actions'), align: 'end', render: (c) => <Button size="sm" variant="secondary" onClick={() => setSelected(c)}>{t('schedule')}</Button> },
        ]}
      />

      <Modal open={modal} onClose={() => setModal(false)} title={t('newContract')}>
        <form onSubmit={submitContract} className="space-y-3">
          <Field label={t('tabCustomers')} required>
            <Select value={form.customerId} onChange={(e) => setForm({ ...form, customerId: e.target.value })}>
              {customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </Select>
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('principal')} required><Input type="number" min="1" step="0.01" value={form.principalAmount} onChange={(e) => setForm({ ...form, principalAmount: Number(e.target.value) })} required /></Field>
            <Field label={t('downPayment')}><Input type="number" min="0" step="0.01" value={form.downPayment} onChange={(e) => setForm({ ...form, downPayment: Number(e.target.value) })} /></Field>
          </div>
          <div className="grid grid-cols-3 gap-3">
            <Field label={t('adminFee')}><Input type="number" min="0" step="0.01" value={form.adminFee} onChange={(e) => setForm({ ...form, adminFee: Number(e.target.value) })} /></Field>
            <Field label={t('annualRate')}><Input type="number" min="0" step="0.5" value={form.interestRateAnnual} onChange={(e) => setForm({ ...form, interestRateAnnual: Number(e.target.value) })} /></Field>
            <Field label={t('months')}><Input type="number" min="1" max="120" value={form.months} onChange={(e) => setForm({ ...form, months: Number(e.target.value) })} /></Field>
          </div>
          <Field label={t('date')} required><Input type="date" value={form.startDate} onChange={(e) => setForm({ ...form, startDate: e.target.value })} required /></Field>
          <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
            <Button variant="secondary" onClick={() => setModal(false)}>{t('cancel')}</Button>
            <Button type="submit" variant="primary">{t('create')}</Button>
          </div>
        </form>
      </Modal>

      <Modal open={selected !== null} onClose={() => setSelected(null)} title={selected?.contract_number || ''} size="lg">
        {selected && (
          <DataTable
            rowKey={(s) => s.id}
            rows={selected.schedule}
            columns={[
              { key: 'no', label: '#', render: (s) => <span className="font-mono text-xs">{s.installment_no}</span> },
              { key: 'due', label: t('date'), render: (s) => <span className="text-xs">{formatDate(s.due_date, lang)}</span> },
              { key: 'p', label: t('principal'), align: 'end', render: (s) => <span className="tabular-nums text-xs">{formatMoney(s.principal_part, currency, lang)}</span> },
              { key: 'i', label: t('interest'), align: 'end', render: (s) => <span className="tabular-nums text-xs">{formatMoney(s.interest_part, currency, lang)}</span> },
              { key: 'tot', label: t('total'), align: 'end', render: (s) => <span className="tabular-nums font-medium">{formatMoney(s.total_due, currency, lang)}</span> },
              { key: 'st', label: t('status'), render: (s) => <StatusText status={s.status} label={t(`st_${s.status}`)} /> },
              { key: 'act', label: '', align: 'end', render: (s) => s.status !== 'paid' ? <Button size="sm" variant="primary" onClick={() => paySchedule(s.id)}><Banknote className="w-3.5 h-3.5" /> {t('pay')}</Button> : null },
            ]}
          />
        )}
      </Modal>
    </div>
  );
}
