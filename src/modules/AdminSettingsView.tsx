import React, { useCallback, useEffect, useState } from 'react';
import { Pencil, Plus } from 'lucide-react';
import type { Language, ModuleKey, SessionPayload } from '../../shared/types.ts';
import { api, formatDate } from '../lib/api.ts';
import { createTranslator } from '../i18n/translations.ts';
import { Button, DataTable, ErrorBanner, Field, Input, Modal, PageHeader, SegmentedTabs, Select } from '../components/ui.tsx';

const ALL_MODULES: ModuleKey[] = [
  'dashboard', 'accounting', 'inventory', 'sales', 'purchasing',
  'pos', 'hr', 'manufacturing', 'installments', 'reports', 'admin', 'settings',
];

interface AdminBranch { id: string; code: string; name: string; city: string; status?: string; }
interface AdminWarehouse { id: string; code: string; name: string; branch_name: string; type: string; status?: string; }
interface AdminUser { id: string; full_name: string; email: string; role_id: string; role_name: string; allowed_branch_ids_json: string | null; status: string; }

interface AdminOverview {
  users: AdminUser[];
  roles: Array<{ id: string; code: string; name: string }>;
  branches: AdminBranch[];
  warehouses: AdminWarehouse[];
  costCenters: Array<{ id: string; code: string; name: string; type: string }>;
}

interface AuditRow { id: string; user_name: string; module: string; action: string; summary: string; created_at: string; }

function parsePolicies(jsonStr: string | undefined) {
  let allowNegativeStock = false;
  let strictPoApproval = true;
  try {
    const parsed = JSON.parse(jsonStr || '{}') as { allowNegativeStock?: boolean; strictPoApproval?: boolean };
    if (typeof parsed.allowNegativeStock === 'boolean') allowNegativeStock = parsed.allowNegativeStock;
    if (typeof parsed.strictPoApproval === 'boolean') strictPoApproval = parsed.strictPoApproval;
  } catch {
    // Use defaults
  }
  return { allowNegativeStock, strictPoApproval };
}

export function AdminSettingsView({
  mode,
  session,
  lang,
  onSessionUpdate,
  onNavigate,
  onToast,
}: {
  mode: 'admin' | 'settings' | 'reports';
  session: SessionPayload;
  lang: Language;
  onSessionUpdate: (payload: SessionPayload) => void;
  onNavigate: (mod: ModuleKey) => void;
  onToast: (msg: string) => void;
}) {
  const t = createTranslator(lang);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState(mode === 'reports' ? 'audit' : mode === 'settings' ? 'modules' : 'branches');
  const [overview, setOverview] = useState<AdminOverview | null>(null);
  const [audit, setAudit] = useState<AuditRow[]>([]);

  const [brModal, setBrModal] = useState(false);
  const [editingBr, setEditingBr] = useState<AdminBranch | null>(null);
  const [brForm, setBrForm] = useState({ code: '', name: '', city: '' });

  const [whModal, setWhModal] = useState(false);
  const [editingWh, setEditingWh] = useState<AdminWarehouse | null>(null);
  const [whForm, setWhForm] = useState({ branchId: session.branches[0]?.id || '', code: '', name: '', type: 'main' });

  const [usrModal, setUsrModal] = useState(false);
  const [usrForm, setUsrForm] = useState({ fullName: '', email: '', password: '', roleId: '' });

  const [roleModalUser, setRoleModalUser] = useState<AdminUser | null>(null);
  const [roleForm, setRoleForm] = useState<{ roleId: string; branchIds: string[] }>({ roleId: '', branchIds: [] });

  const initialPolicies = parsePolicies(session.company.settings_json);
  const [compForm, setCompForm] = useState({
    name: session.company.name,
    taxId: session.company.tax_id || '',
    taxRate: session.company.tax_rate || 15,
    currency: session.company.currency,
    allowNegativeStock: initialPolicies.allowNegativeStock,
    strictPoApproval: initialPolicies.strictPoApproval,
  });

  useEffect(() => {
    setTab(mode === 'reports' ? 'audit' : mode === 'settings' ? 'modules' : 'branches');
  }, [mode]);

  useEffect(() => {
    const p = parsePolicies(session.company.settings_json);
    setCompForm({
      name: session.company.name,
      taxId: session.company.tax_id || '',
      taxRate: session.company.tax_rate || 15,
      currency: session.company.currency,
      allowNegativeStock: p.allowNegativeStock,
      strictPoApproval: p.strictPoApproval,
    });
  }, [session.company]);

  const loadAll = useCallback(async () => {
    setError(null);
    try {
      const promises: Array<Promise<unknown>> = [];
      if (mode === 'reports') {
        const logs = await api<AuditRow[]>('/audit');
        setAudit(logs);
      } else {
        promises.push(api<AdminOverview>('/admin/overview'));
        promises.push(api<AuditRow[]>('/audit').catch(() => []));
        const [ov, logs] = (await Promise.all(promises)) as [AdminOverview, AuditRow[]];
        setOverview(ov);
        setAudit(logs);
        if (ov.roles[0]?.id && !usrForm.roleId) {
          setUsrForm((f) => ({ ...f, roleId: ov.roles[0].id }));
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load system data.');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const toggleModule = async (moduleKey: ModuleKey, enabled: boolean) => {
    setError(null);
    try {
      const updated = await api<SessionPayload>('/settings/modules', { method: 'PATCH', body: { moduleKey, enabled } });
      onSessionUpdate(updated);
      onToast(`${t(`mod_${moduleKey}`)} — ${t('save')}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Module update failed.');
    }
  };

  const saveCompany = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      const updated = await api<SessionPayload>('/settings/company', {
        method: 'PATCH',
        body: {
          name: compForm.name,
          taxId: compForm.taxId,
          taxRate: Number(compForm.taxRate),
          currency: compForm.currency,
          allowNegativeStock: compForm.allowNegativeStock,
          strictPoApproval: compForm.strictPoApproval,
        },
      });
      onSessionUpdate(updated);
      onToast(t('save'));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save company settings.');
    }
  };

  const submitBranch = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      if (editingBr) {
        await api(`/admin/branches/${editingBr.id}`, { method: 'PATCH', body: { name: brForm.name, city: brForm.city } });
      } else {
        await api('/admin/branches', { method: 'POST', body: brForm });
      }
      setBrModal(false);
      setEditingBr(null);
      setBrForm({ code: '', name: '', city: '' });
      onToast(t('save'));
      loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save branch.');
    }
  };

  const submitWarehouse = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      if (editingWh) {
        await api(`/admin/warehouses/${editingWh.id}`, { method: 'PATCH', body: { name: whForm.name, type: whForm.type } });
      } else {
        await api('/admin/warehouses', { method: 'POST', body: whForm });
      }
      setWhModal(false);
      setEditingWh(null);
      setWhForm({ branchId: session.branches[0]?.id || '', code: '', name: '', type: 'main' });
      onToast(t('save'));
      loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save warehouse.');
    }
  };

  const createUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await api('/admin/users', { method: 'POST', body: usrForm });
      setUsrModal(false);
      setUsrForm({ fullName: '', email: '', password: '', roleId: overview?.roles[0]?.id || '' });
      onToast(t('save'));
      loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create user.');
    }
  };

  const openEditRole = (u: AdminUser) => {
    let parsed: string[] = [];
    try {
      const arr = u.allowed_branch_ids_json ? JSON.parse(u.allowed_branch_ids_json) : null;
      if (Array.isArray(arr)) parsed = arr;
    } catch {
      parsed = [];
    }
    setRoleModalUser(u);
    setRoleForm({ roleId: u.role_id || overview?.roles[0]?.id || '', branchIds: parsed });
  };

  const submitRole = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!roleModalUser) return;
    setError(null);
    try {
      await api(`/admin/users/${roleModalUser.id}/role`, {
        method: 'PATCH',
        body: { roleId: roleForm.roleId, allowedBranchIds: roleForm.branchIds.length > 0 ? roleForm.branchIds : null },
      });
      setRoleModalUser(null);
      onToast(t('save'));
      loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update role.');
    }
  };

  return (
    <div>
      <PageHeader
        title={t(`mod_${mode}`)}
        actions={
          mode === 'reports' ? (
            <Button variant="secondary" onClick={() => onNavigate('accounting')}>{t('openStatements')}</Button>
          ) : tab === 'branches' ? (
            <Button variant="primary" onClick={() => { setEditingBr(null); setBrForm({ code: '', name: '', city: '' }); setBrModal(true); }}>
              <Plus className="w-4 h-4" /> {t('branch')}
            </Button>
          ) : tab === 'warehouses' ? (
            <Button variant="primary" onClick={() => { setEditingWh(null); setWhForm({ branchId: session.branches[0]?.id || '', code: '', name: '', type: 'main' }); setWhModal(true); }}>
              <Plus className="w-4 h-4" /> {t('warehouse')}
            </Button>
          ) : tab === 'users' ? (
            <Button variant="primary" onClick={() => setUsrModal(true)}><Plus className="w-4 h-4" /> {t('user')}</Button>
          ) : null
        }
      />
      <ErrorBanner message={error} />

      <SegmentedTabs
        active={tab}
        onChange={setTab}
        tabs={
          mode === 'reports'
            ? [{ key: 'audit', label: t('recentActivity'), count: audit.length }]
            : mode === 'settings'
              ? [
                  { key: 'modules', label: t('modules') },
                  { key: 'company', label: t('companyName') },
                ]
              : [
                  { key: 'branches', label: t('branches'), count: overview?.branches.length },
                  { key: 'warehouses', label: t('warehouses'), count: overview?.warehouses.length },
                  { key: 'users', label: t('usersAndRoles'), count: overview?.users.length },
                  { key: 'audit', label: t('recentActivity'), count: audit.length },
                ]
        }
      />

      {tab === 'branches' && overview && (
        <DataTable
          rowKey={(b) => b.id}
          rows={overview.branches}
          columns={[
            { key: 'code', label: t('code'), render: (b) => <span className="font-mono text-xs">{b.code}</span> },
            { key: 'name', label: t('branch'), render: (b) => <span className="font-medium">{b.name}</span> },
            { key: 'city', label: t('city'), render: (b) => <span className="text-xs text-slate-500">{b.city || '—'}</span> },
            {
              key: 'act',
              label: t('actions'),
              align: 'end',
              render: (b) => (
                <Button size="sm" variant="ghost" onClick={() => { setEditingBr(b); setBrForm({ code: b.code, name: b.name, city: b.city || '' }); setBrModal(true); }} title={t('editBranch')}>
                  <Pencil className="w-3.5 h-3.5" />
                </Button>
              ),
            },
          ]}
        />
      )}

      {tab === 'warehouses' && overview && (
        <DataTable
          rowKey={(w) => w.id}
          rows={overview.warehouses}
          columns={[
            { key: 'code', label: t('code'), render: (w) => <span className="font-mono text-xs">{w.code}</span> },
            { key: 'name', label: t('warehouse'), render: (w) => <span className="font-medium">{w.name}</span> },
            { key: 'br', label: t('branch'), render: (w) => <span className="text-xs">{w.branch_name}</span> },
            { key: 'type', label: t('type'), render: (w) => <span className="text-xs capitalize text-slate-500">{w.type.replace(/_/g, ' ')}</span> },
            {
              key: 'act',
              label: t('actions'),
              align: 'end',
              render: (w) => (
                <Button size="sm" variant="ghost" onClick={() => { setEditingWh(w); setWhForm({ branchId: '', code: w.code, name: w.name, type: w.type }); setWhModal(true); }} title={t('editWarehouse')}>
                  <Pencil className="w-3.5 h-3.5" />
                </Button>
              ),
            },
          ]}
        />
      )}

      {tab === 'users' && overview && (
        <DataTable
          rowKey={(u) => u.id}
          rows={overview.users}
          columns={[
            { key: 'name', label: t('fullName'), render: (u) => <span className="font-medium">{u.full_name}</span> },
            { key: 'email', label: t('email'), render: (u) => <span className="text-xs text-slate-600">{u.email}</span> },
            { key: 'role', label: t('role'), render: (u) => <span className="text-xs">{u.role_name}</span> },
            {
              key: 'act',
              label: t('actions'),
              align: 'end',
              render: (u) => (
                <Button size="sm" variant="ghost" onClick={() => openEditRole(u)} title={t('editRole')}>
                  <Pencil className="w-3.5 h-3.5" />
                </Button>
              ),
            },
          ]}
        />
      )}

      {tab === 'audit' && (
        <DataTable
          rowKey={(a) => a.id}
          emptyText={t('emptyState')}
          rows={audit}
          columns={[
            { key: 'dt', label: t('date'), render: (a) => <span className="text-xs">{formatDate(a.created_at, lang)}</span> },
            { key: 'user', label: t('user'), render: (a) => <span className="text-xs font-medium">{a.user_name}</span> },
            { key: 'mod', label: t('module'), render: (a) => <span className="text-xs text-slate-500">{a.module}</span> },
            { key: 'sum', label: t('description'), render: (a) => <span className="text-xs">{a.summary}</span> },
          ]}
        />
      )}

      {tab === 'modules' && (
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
          {ALL_MODULES.map((m) => {
            const locked = ['dashboard', 'admin', 'settings'].includes(m);
            const active = session.enabledModules.includes(m);
            return (
              <label key={m} className={`flex items-center justify-between p-3.5 bg-white border rounded ${active ? 'border-teal-700' : 'border-slate-200'}`}>
                <span className="text-[13px] font-medium text-slate-900">{t(`mod_${m}`)}</span>
                <input type="checkbox" checked={active} disabled={locked} onChange={(e) => toggleModule(m, e.target.checked)} className="accent-teal-700 w-4 h-4 cursor-pointer" />
              </label>
            );
          })}
        </div>
      )}

      {tab === 'company' && (
        <form onSubmit={saveCompany} className="max-w-xl bg-white border border-slate-200 rounded p-5 space-y-4">
          <Field label={t('companyName')} required>
            <Input value={compForm.name} onChange={(e) => setCompForm({ ...compForm, name: e.target.value })} required />
          </Field>
          <div className="grid grid-cols-3 gap-3">
            <Field label={t('taxId')}>
              <Input value={compForm.taxId} onChange={(e) => setCompForm({ ...compForm, taxId: e.target.value })} />
            </Field>
            <Field label={t('taxRate')}>
              <Input type="number" min="0" max="50" step="0.5" value={compForm.taxRate} onChange={(e) => setCompForm({ ...compForm, taxRate: Number(e.target.value) })} />
            </Field>
            <Field label={t('currency')}>
              <Select value={compForm.currency} onChange={(e) => setCompForm({ ...compForm, currency: e.target.value })}>
                <option value="EGP">EGP</option><option value="SAR">SAR</option><option value="AED">AED</option><option value="USD">USD</option><option value="EUR">EUR</option><option value="MAD">MAD</option>
              </Select>
            </Field>
          </div>

          <div className="pt-3 border-t border-slate-200 space-y-3">
            <div className="text-xs font-semibold text-slate-700">{t('policies')}</div>
            <label className="flex items-start justify-between gap-3 p-3 border border-slate-200 rounded cursor-pointer hover:bg-slate-50">
              <div>
                <div className="text-[13px] font-medium text-slate-900">{t('allowNegativeStock')}</div>
                <div className="text-[11.5px] text-slate-500 mt-0.5">{t('allowNegativeStockHint')}</div>
              </div>
              <input
                type="checkbox"
                checked={compForm.allowNegativeStock}
                onChange={(e) => setCompForm({ ...compForm, allowNegativeStock: e.target.checked })}
                className="accent-teal-700 w-4 h-4 mt-0.5 shrink-0"
              />
            </label>
            <label className="flex items-start justify-between gap-3 p-3 border border-slate-200 rounded cursor-pointer hover:bg-slate-50">
              <div>
                <div className="text-[13px] font-medium text-slate-900">{t('strictPoApproval')}</div>
                <div className="text-[11.5px] text-slate-500 mt-0.5">{t('strictPoApprovalHint')}</div>
              </div>
              <input
                type="checkbox"
                checked={compForm.strictPoApproval}
                onChange={(e) => setCompForm({ ...compForm, strictPoApproval: e.target.checked })}
                className="accent-teal-700 w-4 h-4 mt-0.5 shrink-0"
              />
            </label>
          </div>

          <Button type="submit" variant="primary">{t('save')}</Button>
        </form>
      )}

      {/* Branch Modal */}
      <Modal open={brModal} onClose={() => { setBrModal(false); setEditingBr(null); }} title={editingBr ? t('editBranch') : t('newBranch')}>
        <form onSubmit={submitBranch} className="space-y-3">
          <Field label={t('code')} required><Input value={brForm.code} disabled={Boolean(editingBr)} onChange={(e) => setBrForm({ ...brForm, code: e.target.value })} required /></Field>
          <Field label={t('name')} required><Input value={brForm.name} onChange={(e) => setBrForm({ ...brForm, name: e.target.value })} required /></Field>
          <Field label={t('city')}><Input value={brForm.city} onChange={(e) => setBrForm({ ...brForm, city: e.target.value })} /></Field>
          <div className="flex justify-end gap-2 pt-3 border-t border-slate-200"><Button variant="secondary" onClick={() => { setBrModal(false); setEditingBr(null); }}>{t('cancel')}</Button><Button type="submit" variant="primary">{editingBr ? t('save') : t('create')}</Button></div>
        </form>
      </Modal>

      {/* Warehouse Modal */}
      <Modal open={whModal} onClose={() => { setWhModal(false); setEditingWh(null); }} title={editingWh ? t('editWarehouse') : t('newWarehouse')}>
        <form onSubmit={submitWarehouse} className="space-y-3">
          {!editingWh && (
            <Field label={t('branch')} required>
              <Select value={whForm.branchId} onChange={(e) => setWhForm({ ...whForm, branchId: e.target.value })}>
                {session.branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </Select>
            </Field>
          )}
          <Field label={t('code')} required><Input value={whForm.code} disabled={Boolean(editingWh)} onChange={(e) => setWhForm({ ...whForm, code: e.target.value })} required /></Field>
          <Field label={t('name')} required><Input value={whForm.name} onChange={(e) => setWhForm({ ...whForm, name: e.target.value })} required /></Field>
          <Field label={t('type')}>
            <Select value={whForm.type} onChange={(e) => setWhForm({ ...whForm, type: e.target.value })}>
              <option value="main">{t('warehouseTypeMain')}</option>
              <option value="retail">{t('warehouseTypeRetail')}</option>
              <option value="cold_chain">{t('warehouseTypeColdChain')}</option>
              <option value="raw_materials">{t('warehouseTypeRaw')}</option>
              <option value="finished_goods">{t('warehouseTypeFinished')}</option>
              <option value="transit">{t('warehouseTypeTransit')}</option>
            </Select>
          </Field>
          <div className="flex justify-end gap-2 pt-3 border-t border-slate-200"><Button variant="secondary" onClick={() => { setWhModal(false); setEditingWh(null); }}>{t('cancel')}</Button><Button type="submit" variant="primary">{editingWh ? t('save') : t('create')}</Button></div>
        </form>
      </Modal>

      {/* New User Modal */}
      <Modal open={usrModal} onClose={() => setUsrModal(false)} title={t('newUser')}>
        <form onSubmit={createUser} className="space-y-3">
          <Field label={t('fullName')} required><Input value={usrForm.fullName} onChange={(e) => setUsrForm({ ...usrForm, fullName: e.target.value })} required /></Field>
          <Field label={t('email')} required><Input type="email" value={usrForm.email} onChange={(e) => setUsrForm({ ...usrForm, email: e.target.value })} required /></Field>
          <Field label={t('password')} required><Input type="password" minLength={8} value={usrForm.password} onChange={(e) => setUsrForm({ ...usrForm, password: e.target.value })} required /></Field>
          <Field label={t('role')} required>
            <Select value={usrForm.roleId} onChange={(e) => setUsrForm({ ...usrForm, roleId: e.target.value })}>
              {overview?.roles.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
            </Select>
          </Field>
          <div className="flex justify-end gap-2 pt-3 border-t border-slate-200"><Button variant="secondary" onClick={() => setUsrModal(false)}>{t('cancel')}</Button><Button type="submit" variant="primary">{t('create')}</Button></div>
        </form>
      </Modal>

      {/* Edit User Role & Branch Scope Modal */}
      <Modal open={roleModalUser !== null} onClose={() => setRoleModalUser(null)} title={`${t('editRole')} — ${roleModalUser?.full_name || ''}`}>
        <form onSubmit={submitRole} className="space-y-3.5">
          <Field label={t('role')} required>
            <Select value={roleForm.roleId} onChange={(e) => setRoleForm({ ...roleForm, roleId: e.target.value })}>
              {overview?.roles.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
            </Select>
          </Field>
          <div className="space-y-2">
            <div className="text-xs font-medium text-slate-700">{t('branches')}</div>
            <div className="text-[11px] text-slate-500">{t('allBranchesAccess')}</div>
            <div className="grid grid-cols-2 gap-2 pt-1">
              {overview?.branches.map((b) => {
                const checked = roleForm.branchIds.includes(b.id);
                return (
                  <label key={b.id} className={`flex items-center gap-2 p-2 border rounded text-xs cursor-pointer ${checked ? 'border-teal-700 bg-teal-50/40' : 'border-slate-200'}`}>
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={(e) => {
                        setRoleForm((prev) => ({
                          ...prev,
                          branchIds: e.target.checked ? [...prev.branchIds, b.id] : prev.branchIds.filter((x) => x !== b.id),
                        }));
                      }}
                      className="accent-teal-700"
                    />
                    <span className="truncate">{b.name}</span>
                  </label>
                );
              })}
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
            <Button variant="secondary" onClick={() => setRoleModalUser(null)}>{t('cancel')}</Button>
            <Button type="submit" variant="primary">{t('save')}</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
