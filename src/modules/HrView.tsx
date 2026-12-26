import React, { useCallback, useEffect, useState } from 'react';
import { Check, Plus, Wallet, X } from 'lucide-react';
import type { Language, SessionPayload } from '../../shared/types.ts';
import { api, formatDate, formatMoney, todayIso } from '../lib/api.ts';
import { createTranslator } from '../i18n/translations.ts';
import { Button, DataTable, ErrorBanner, Field, Input, Modal, PageHeader, SegmentedTabs, Select, StatusText } from '../components/ui.tsx';

interface HrOverview {
  departments: Array<{ id: string; name: string }>;
  employees: Array<{ id: string; employee_code: string; full_name: string; job_title: string; branch_name: string; department_name: string; base_salary: number; allowances: number; deductions: number; leave_balance: number; status: string }>;
  leaves: Array<{ id: string; employee_name: string; leave_type: string; start_date: string; end_date: string; days: number; status: string }>;
  payrollRuns: Array<{ id: string; run_number: string; period_label: string; pay_date: string; branch_name: string; employee_count: number; total_net: number; status: string }>;
}

export function HrView({ session, lang, branchKey, onToast }: { session: SessionPayload; lang: Language; branchKey: string; onToast: (msg: string) => void }) {
  const t = createTranslator(lang);
  const currency = session.company.currency;
  const [tab, setTab] = useState('employees');
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<HrOverview>({ departments: [], employees: [], leaves: [], payrollRuns: [] });

  const [empModal, setEmpModal] = useState(false);
  const [empForm, setEmpForm] = useState({ branchId: session.branches[0]?.id || '', fullName: '', jobTitle: '', email: '', hireDate: todayIso(), baseSalary: 0, allowances: 0, deductions: 0 });

  const [lvModal, setLvModal] = useState(false);
  const [lvForm, setLvForm] = useState({ employeeId: '', leaveType: 'annual', startDate: todayIso(), endDate: todayIso(), days: 1, reason: '' });

  const [prModal, setPrModal] = useState(false);
  const [prForm, setPrForm] = useState({ branchId: session.branches[0]?.id || '', periodLabel: todayIso().slice(0, 7), payDate: todayIso(), payImmediately: true });

  const loadAll = useCallback(async () => {
    setError(null);
    try {
      const res = await api<HrOverview>('/hr/overview');
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load HR.');
    }
  }, []);

  useEffect(() => {
    loadAll();
  }, [branchKey, loadAll]);

  const submitEmployee = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await api('/hr/employees', { method: 'POST', body: empForm });
      setEmpModal(false);
      onToast('Employee added');
      loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to add employee.');
    }
  };

  const submitLeave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await api('/hr/leaves', { method: 'POST', body: lvForm });
      setLvModal(false);
      onToast('Leave request submitted');
      loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create leave request.');
    }
  };

  const decideLeave = async (id: string, decision: 'approve' | 'reject') => {
    try {
      await api(`/hr/leaves/${id}/${decision}`, { method: 'POST' });
      onToast(`Leave ${decision}d`);
      loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Leave update failed.');
    }
  };

  const submitPayroll = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      const res = await api<{ run_number: string }>('/hr/payroll/run', { method: 'POST', body: prForm });
      setPrModal(false);
      onToast(`Payroll ${res.run_number} posted`);
      loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Payroll run failed.');
    }
  };

  return (
    <div>
      <PageHeader
        title={t('mod_hr')}
        actions={
          <>
            <Button variant="secondary" onClick={() => { setLvForm({ ...lvForm, employeeId: data.employees[0]?.id || '' }); setLvModal(true); }} disabled={data.employees.length === 0}>
              <Plus className="w-4 h-4" /> {t('newLeave')}
            </Button>
            <Button variant="secondary" onClick={() => setPrModal(true)} disabled={data.employees.length === 0}>
              <Wallet className="w-4 h-4" /> {t('runPayroll')}
            </Button>
            <Button variant="primary" onClick={() => setEmpModal(true)}>
              <Plus className="w-4 h-4" /> {t('newEmployee')}
            </Button>
          </>
        }
      />
      <ErrorBanner message={error} />

      <SegmentedTabs
        active={tab}
        onChange={setTab}
        tabs={[
          { key: 'employees', label: t('tabEmployees'), count: data.employees.length },
          { key: 'leaves', label: t('tabLeaves'), count: data.leaves.length },
          { key: 'payroll', label: t('tabPayroll'), count: data.payrollRuns.length },
        ]}
      />

      {tab === 'employees' && (
        <DataTable
          rowKey={(e) => e.id}
          emptyText={t('emptyState')}
          rows={data.employees}
          columns={[
            { key: 'code', label: t('code'), render: (e) => <span className="font-mono text-xs">{e.employee_code}</span> },
            { key: 'name', label: t('fullName'), render: (e) => <span className="font-medium">{e.full_name}</span> },
            { key: 'title', label: t('role'), render: (e) => <span className="text-xs text-slate-600">{e.job_title}</span> },
            { key: 'br', label: t('branch'), render: (e) => <span className="text-xs text-slate-500">{e.branch_name}</span> },
            { key: 'net', label: t('netSalary'), align: 'end', render: (e) => <span className="tabular-nums font-medium">{formatMoney(e.base_salary + e.allowances - e.deductions, currency, lang)}</span> },
            { key: 'st', label: t('status'), render: (e) => <StatusText status={e.status} label={t(`st_${e.status}`)} /> },
          ]}
        />
      )}

      {tab === 'leaves' && (
        <DataTable
          rowKey={(l) => l.id}
          emptyText={t('emptyState')}
          rows={data.leaves}
          columns={[
            { key: 'emp', label: t('tabEmployees'), render: (l) => <span className="font-medium">{l.employee_name}</span> },
            { key: 'type', label: t('type'), render: (l) => <span className="text-xs capitalize">{l.leave_type}</span> },
            { key: 'start', label: t('start'), render: (l) => <span className="text-xs">{formatDate(l.start_date, lang)}</span> },
            { key: 'end', label: t('end'), render: (l) => <span className="text-xs">{formatDate(l.end_date, lang)}</span> },
            { key: 'days', label: t('days'), align: 'end', render: (l) => <span className="tabular-nums">{l.days}</span> },
            { key: 'st', label: t('status'), render: (l) => <StatusText status={l.status} label={t(`st_${l.status}`)} /> },
            {
              key: 'act',
              label: t('actions'),
              align: 'end',
              render: (l) =>
                l.status === 'pending' ? (
                  <div className="inline-flex gap-1">
                    <Button size="sm" variant="secondary" onClick={() => decideLeave(l.id, 'approve')}><Check className="w-3.5 h-3.5" /></Button>
                    <Button size="sm" variant="danger" onClick={() => decideLeave(l.id, 'reject')}><X className="w-3.5 h-3.5" /></Button>
                  </div>
                ) : null,
            },
          ]}
        />
      )}

      {tab === 'payroll' && (
        <DataTable
          rowKey={(p) => p.id}
          emptyText={t('emptyState')}
          rows={data.payrollRuns}
          columns={[
            { key: 'num', label: '#', render: (p) => <span className="font-mono text-xs">{p.run_number}</span> },
            { key: 'period', label: t('period'), render: (p) => <span className="font-medium">{p.period_label}</span> },
            { key: 'br', label: t('branch'), render: (p) => <span className="text-xs">{p.branch_name}</span> },
            { key: 'cnt', label: t('staff'), align: 'end', render: (p) => <span className="tabular-nums">{p.employee_count}</span> },
            { key: 'net', label: t('total'), align: 'end', render: (p) => <span className="tabular-nums font-medium">{formatMoney(p.total_net, currency, lang)}</span> },
            { key: 'st', label: t('status'), render: (p) => <StatusText status={p.status} label={t(`st_${p.status}`)} /> },
          ]}
        />
      )}

      <Modal open={empModal} onClose={() => setEmpModal(false)} title={t('newEmployee')}>
        <form onSubmit={submitEmployee} className="space-y-3">
          <Field label={t('fullName')} required><Input value={empForm.fullName} onChange={(e) => setEmpForm({ ...empForm, fullName: e.target.value })} required /></Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('jobTitle')} required><Input value={empForm.jobTitle} onChange={(e) => setEmpForm({ ...empForm, jobTitle: e.target.value })} required /></Field>
            <Field label={t('branch')} required>
              <Select value={empForm.branchId} onChange={(e) => setEmpForm({ ...empForm, branchId: e.target.value })}>
                {session.branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </Select>
            </Field>
          </div>
          <div className="grid grid-cols-3 gap-3">
            <Field label={t('baseSalary')}><Input type="number" min="0" value={empForm.baseSalary} onChange={(e) => setEmpForm({ ...empForm, baseSalary: Number(e.target.value) })} /></Field>
            <Field label={t('allowances')}><Input type="number" min="0" value={empForm.allowances} onChange={(e) => setEmpForm({ ...empForm, allowances: Number(e.target.value) })} /></Field>
            <Field label={t('deductions')}><Input type="number" min="0" value={empForm.deductions} onChange={(e) => setEmpForm({ ...empForm, deductions: Number(e.target.value) })} /></Field>
          </div>
          <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
            <Button variant="secondary" onClick={() => setEmpModal(false)}>{t('cancel')}</Button>
            <Button type="submit" variant="primary">{t('create')}</Button>
          </div>
        </form>
      </Modal>

      <Modal open={lvModal} onClose={() => setLvModal(false)} title={t('newLeave')}>
        <form onSubmit={submitLeave} className="space-y-3">
          <Field label={t('tabEmployees')} required>
            <Select value={lvForm.employeeId} onChange={(e) => setLvForm({ ...lvForm, employeeId: e.target.value })}>
              {data.employees.map((e) => <option key={e.id} value={e.id}>{e.full_name}</option>)}
            </Select>
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('start')}><Input type="date" value={lvForm.startDate} onChange={(e) => setLvForm({ ...lvForm, startDate: e.target.value })} required /></Field>
            <Field label={t('end')}><Input type="date" value={lvForm.endDate} onChange={(e) => setLvForm({ ...lvForm, endDate: e.target.value })} required /></Field>
          </div>
          <Field label={t('days')}><Input type="number" min="1" value={lvForm.days} onChange={(e) => setLvForm({ ...lvForm, days: Number(e.target.value) })} /></Field>
          <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
            <Button variant="secondary" onClick={() => setLvModal(false)}>{t('cancel')}</Button>
            <Button type="submit" variant="primary">{t('save')}</Button>
          </div>
        </form>
      </Modal>

      <Modal open={prModal} onClose={() => setPrModal(false)} title={t('runPayroll')}>
        <form onSubmit={submitPayroll} className="space-y-3">
          <Field label={t('branch')} required>
            <Select value={prForm.branchId} onChange={(e) => setPrForm({ ...prForm, branchId: e.target.value })}>
              {session.branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </Select>
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('period')} required><Input value={prForm.periodLabel} onChange={(e) => setPrForm({ ...prForm, periodLabel: e.target.value })} required /></Field>
            <Field label={t('payDate')} required><Input type="date" value={prForm.payDate} onChange={(e) => setPrForm({ ...prForm, payDate: e.target.value })} required /></Field>
          </div>
          <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
            <Button variant="secondary" onClick={() => setPrModal(false)}>{t('cancel')}</Button>
            <Button type="submit" variant="primary">{t('post')}</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
