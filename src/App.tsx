import React, { useEffect, useState } from 'react';
import {
  BarChart3,
  Bell,
  BookOpen,
  Building2,
  CreditCard,
  Factory,
  LayoutDashboard,
  LogOut,
  Menu,
  Package,
  Plus,
  RotateCcw,
  Settings,
  ShoppingBag,
  ShoppingCart,
  Store,
  Users,
  X,
} from 'lucide-react';
import type { Language, ModuleKey, SessionPayload } from '../shared/types.ts';
import { api, formatDate, setApiBranch, setApiToken } from './lib/api.ts';
import { createTranslator } from './i18n/translations.ts';
import { AuthView } from './components/AuthView.tsx';
import { Button, Field, Input, Modal, Select } from './components/ui.tsx';
import { OnboardingWizard } from './modules/OnboardingWizard.tsx';
import { DashboardView } from './modules/DashboardView.tsx';
import { AccountingView } from './modules/AccountingView.tsx';
import { InventoryView } from './modules/InventoryView.tsx';
import { SalesView } from './modules/SalesView.tsx';
import { PurchasingView } from './modules/PurchasingView.tsx';
import { HrView } from './modules/HrView.tsx';
import { PosView } from './modules/PosView.tsx';
import { ManufacturingView } from './modules/ManufacturingView.tsx';
import { InstallmentsView } from './modules/InstallmentsView.tsx';
import { AdminSettingsView } from './modules/AdminSettingsView.tsx';

interface NotificationRow {
  id: string;
  title: string;
  message: string;
  severity: string;
  is_read: number;
  link_module: ModuleKey | null;
  created_at: string;
}

const NAV_GROUPS: Array<{ labelKey: string; items: Array<{ key: ModuleKey; icon: React.ComponentType<{ className?: string }> }> }> = [
  { labelKey: 'navOverview', items: [{ key: 'dashboard', icon: LayoutDashboard }] },
  {
    labelKey: 'navFinance',
    items: [
      { key: 'accounting', icon: BookOpen },
      { key: 'reports', icon: BarChart3 },
    ],
  },
  {
    labelKey: 'navOperations',
    items: [
      { key: 'inventory', icon: Package },
      { key: 'sales', icon: ShoppingBag },
      { key: 'purchasing', icon: ShoppingCart },
      { key: 'pos', icon: Store },
    ],
  },
  {
    labelKey: 'navEnterprise',
    items: [
      { key: 'hr', icon: Users },
      { key: 'manufacturing', icon: Factory },
      { key: 'installments', icon: CreditCard },
    ],
  },
  {
    labelKey: 'navSystem',
    items: [
      { key: 'admin', icon: Building2 },
      { key: 'settings', icon: Settings },
    ],
  },
];

function hasClientPermission(perms: string[], needed: string): boolean {
  if (perms.includes('*')) return true;
  if (perms.includes(needed)) return true;
  const mod = needed.split(':')[0];
  return perms.includes(`${mod}:*`);
}

function canViewModule(session: SessionPayload, mod: ModuleKey): boolean {
  if (mod === 'dashboard') return true;
  if (session.user.is_super_admin) return true;
  const perms = session.user.permissions || [];
  if (mod === 'admin') {
    return hasClientPermission(perms, 'admin:view') || hasClientPermission(perms, 'admin:manage') || hasClientPermission(perms, 'settings:view');
  }
  if (mod === 'settings') {
    return hasClientPermission(perms, 'admin:manage') || hasClientPermission(perms, 'settings:view');
  }
  if (mod === 'reports') {
    return hasClientPermission(perms, 'reports:view');
  }
  return hasClientPermission(perms, `${mod}:view`);
}

export default function App() {
  const [lang, setLang] = useState<Language>('ar');
  const [session, setSession] = useState<SessionPayload | null>(null);
  const [activeModule, setActiveModule] = useState<ModuleKey>('dashboard');
  const [selectedBranch, setSelectedBranch] = useState<string>('all');
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [notifications, setNotifications] = useState<NotificationRow[]>([]);
  const [newCompModal, setNewCompModal] = useState(false);
  const [newComp, setNewComp] = useState({ name: '', industry: 'wholesale', currency: 'USD' });
  const [toast, setToast] = useState<string | null>(null);

  const t = createTranslator(lang);

  useEffect(() => {
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
  }, [lang]);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 3200);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const applySession = (payload: SessionPayload) => {
    setApiToken(payload.token);
    setSession(payload);
    setLang(payload.user.language || 'en');
    setSelectedBranch('all');
    setApiBranch('all');
    if (!payload.enabledModules.includes(activeModule) || !canViewModule(payload, activeModule)) {
      setActiveModule('dashboard');
    }
  };

  const handleLangChange = async (next: Language) => {
    setLang(next);
    if (session) {
      try {
        await api('/auth/language', { method: 'PATCH', body: { language: next } });
      } catch {
        // Ignore transient preference save error
      }
    }
  };

  const handleBranchChange = (branchId: string) => {
    setSelectedBranch(branchId);
    setApiBranch(branchId);
  };

  const handleSwitchCompany = async (companyId: string) => {
    if (companyId === '__new__') {
      setNewCompModal(true);
      return;
    }
    const updated = await api<SessionPayload>('/auth/switch-company', { method: 'POST', body: { companyId } });
    applySession(updated);
    setToast(`Switched to ${updated.company.name}`);
  };

  const handleCreateCompany = async (e: React.FormEvent) => {
    e.preventDefault();
    const updated = await api<SessionPayload>('/companies', { method: 'POST', body: newComp });
    setNewCompModal(false);
    setNewComp({ name: '', industry: 'wholesale', currency: 'USD' });
    applySession(updated);
  };

  const handleResetDemo = async () => {
    try {
      const updated = await api<SessionPayload>('/auth/demo/reset', { method: 'POST' });
      applySession(updated);
      setToast(
        updated.company.workspace_type === 'demo_empty'
          ? (lang === 'ar' ? 'تم تصفير حساب الاختبار بالكامل.' : 'Empty test account reset.')
          : (lang === 'ar' ? 'تمت إعادة ضبط بيئة العرض التجريبية.' : 'Demo sandbox reset to initial balanced state.')
      );
    } catch (err) {
      setToast(err instanceof Error ? err.message : 'Reset failed.');
    }
  };

  const handleLogout = async () => {
    try {
      await api('/auth/logout', { method: 'POST' });
    } catch {
      // Ignore logout failure
    }
    setApiToken(null);
    setApiBranch('all');
    setSession(null);
    setActiveModule('dashboard');
  };

  const openNotifications = async () => {
    const next = !notifOpen;
    setNotifOpen(next);
    if (next && session) {
      const list = await api<NotificationRow[]>('/notifications');
      setNotifications(list);
    }
  };

  const markAllRead = async () => {
    await api('/notifications/read-all', { method: 'POST' });
    setNotifications((prev) => prev.map((n) => ({ ...n, is_read: 1 })));
    if (session) setSession({ ...session, unreadNotifications: 0 });
  };

  if (!session) {
    return <AuthView lang={lang} onChangeLang={handleLangChange} onAuthenticated={applySession} />;
  }

  if (session.company.onboarding_completed === 0) {
    return <OnboardingWizard session={session} lang={lang} onCompleted={applySession} />;
  }

  const branchKey = `${session.company.id}:${selectedBranch}`;

  return (
    <div className="min-h-screen flex bg-[#F6F7F9] text-slate-900">
      {/* Mobile Sidebar Backdrop */}
      {sidebarOpen && (
        <div className="fixed inset-0 z-40 bg-slate-900/50 lg:hidden" onClick={() => setSidebarOpen(false)} />
      )}

      {/* Deep Navy-Charcoal Sidebar */}
      <aside
        className={`no-print fixed lg:sticky top-0 start-0 z-50 h-screen w-60 bg-[#0F172A] text-slate-200 flex flex-col border-e border-slate-800 transition-transform duration-150 ${
          sidebarOpen ? 'translate-x-0' : '-translate-x-full rtl:translate-x-full lg:translate-x-0 rtl:lg:translate-x-0'
        }`}
      >
        <div className="h-14 px-4 flex items-center justify-between border-b border-slate-800 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-6 h-6 bg-teal-600 rounded flex items-center justify-center text-white font-semibold text-xs shrink-0">
              M
            </div>
            <span className="text-[15px] font-semibold tracking-tight text-white truncate">{t('brandFull')}</span>
          </div>
          <button type="button" onClick={() => setSidebarOpen(false)} className="lg:hidden p-1 text-slate-400 hover:text-white">
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Company Switcher */}
        <div className="p-3 border-b border-slate-800 shrink-0">
          <select
            aria-label={t('switchCompany')}
            value={session.company.id}
            onChange={(e) => handleSwitchCompany(e.target.value)}
            className="w-full px-2.5 py-1.5 text-[12.5px] font-medium bg-slate-800/80 text-slate-100 border border-slate-700 rounded focus:border-teal-500 focus:outline-none truncate"
          >
            {session.companies.map((c) => (
              <option key={c.id} value={c.id} className="bg-slate-900 text-slate-100">
                {c.name} ({c.currency})
              </option>
            ))}
            {session.user.is_super_admin && (
              <option value="__new__" className="bg-slate-900 text-teal-300">
                + {t('newCompany')}
              </option>
            )}
          </select>
        </div>

        {/* Navigation */}
        <nav className="flex-1 overflow-y-auto px-2.5 py-3 space-y-4">
          {NAV_GROUPS.map((group) => {
            const visibleItems = group.items.filter(
              (it) => session.enabledModules.includes(it.key) && canViewModule(session, it.key)
            );
            if (visibleItems.length === 0) return null;
            return (
              <div key={group.labelKey}>
                <div className="px-2.5 mb-1.5 text-[11px] font-medium text-slate-400">{t(group.labelKey)}</div>
                <div className="space-y-0.5">
                  {visibleItems.map((item) => {
                    const Icon = item.icon;
                    const active = activeModule === item.key;
                    return (
                      <button
                        key={item.key}
                        type="button"
                        onClick={() => {
                          setActiveModule(item.key);
                          setSidebarOpen(false);
                        }}
                        className={`w-full flex items-center gap-2.5 px-2.5 py-2 text-[13px] font-medium rounded transition-colors ${
                          active
                            ? 'bg-teal-700/25 text-white'
                            : 'text-slate-300 hover:bg-slate-800/70 hover:text-white'
                        }`}
                      >
                        <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-teal-400' : 'text-slate-400'}`} />
                        <span className="truncate">{t(`mod_${item.key}`)}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </nav>

        {/* User Footer */}
        <div className="p-3 border-t border-slate-800 shrink-0 flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="text-[12.5px] font-medium text-white truncate">{session.user.full_name}</div>
            <div className="text-[11px] text-slate-400 truncate">{session.user.role_name}</div>
          </div>
          <button
            type="button"
            onClick={handleLogout}
            title={t('signOut')}
            className="p-1.5 text-slate-400 hover:text-white hover:bg-slate-800 rounded shrink-0"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Bar */}
        <header className="no-print sticky top-0 z-30 h-14 bg-white border-b border-slate-200 px-4 sm:px-6 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button type="button" onClick={() => setSidebarOpen(true)} className="lg:hidden p-1.5 text-slate-600 hover:bg-slate-100 rounded">
              <Menu className="w-5 h-5" />
            </button>
            <div className="text-[13px] text-slate-500 truncate flex items-center gap-2">
              <span className="font-medium text-slate-900 truncate">{session.company.name}</span>
              <span aria-hidden="true">/</span>
              <span className="truncate">{t(`mod_${activeModule}`)}</span>
              {session.company.is_demo === 1 && (
                <>
                  <span aria-hidden="true" className="hidden sm:inline">·</span>
                  <span className="hidden sm:inline text-[12px] text-amber-700 font-medium">
                    {session.company.workspace_type === 'demo_empty' ? t('emptySandboxBanner') : t('demoBanner')}
                  </span>
                </>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            {session.company.is_demo === 1 && (
              <button
                type="button"
                onClick={handleResetDemo}
                className="hidden md:inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded"
                title={t('resetDemo')}
              >
                <RotateCcw className="w-3.5 h-3.5" /> {t('resetDemo')}
              </button>
            )}

            {/* Branch Scope Selector */}
            <select
              aria-label={t('branch')}
              value={selectedBranch}
              onChange={(e) => handleBranchChange(e.target.value)}
              className="px-2.5 py-1.5 text-xs font-medium bg-slate-50 border border-slate-200 rounded text-slate-800 focus:border-teal-700 focus:outline-none max-w-[165px]"
            >
              <option value="all">{t('allBranches')}</option>
              {session.branches.map((b) => (
                <option key={b.id} value={b.id}>{b.name}</option>
              ))}
            </select>

            {/* Language Switcher */}
            <select
              aria-label="Language"
              value={lang}
              onChange={(e) => handleLangChange(e.target.value as Language)}
              className="px-2 py-1.5 text-xs font-medium bg-white border border-slate-200 rounded text-slate-700 focus:border-teal-700 focus:outline-none"
            >
              <option value="en">EN</option>
              <option value="ar">العربية</option>
              <option value="fr">FR</option>
            </select>

            {/* Notifications */}
            <div className="relative">
              <button
                type="button"
                onClick={openNotifications}
                aria-label={t('notifications')}
                className="p-1.5 text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded relative"
              >
                <Bell className="w-4 h-4" />
                {session.unreadNotifications > 0 && (
                  <span className="absolute -top-0.5 -end-0.5 min-w-[15px] h-[15px] px-1 text-[10px] font-mono font-semibold bg-teal-700 text-white rounded-full flex items-center justify-center">
                    {session.unreadNotifications}
                  </span>
                )}
              </button>
              {notifOpen && (
                <div className="absolute end-0 top-10 w-80 bg-white border border-slate-200 rounded shadow-lg z-50">
                  <div className="px-3.5 py-2.5 border-b border-slate-200 flex items-center justify-between">
                    <span className="text-xs font-semibold text-slate-900">{t('notifications')}</span>
                    <button type="button" onClick={markAllRead} className="text-[11.5px] text-teal-700 hover:underline">
                      {t('markAllRead')}
                    </button>
                  </div>
                  <div className="max-h-80 overflow-y-auto divide-y divide-slate-100">
                    {notifications.map((n) => (
                      <button
                        key={n.id}
                        type="button"
                        onClick={() => {
                          if (n.link_module) setActiveModule(n.link_module);
                          setNotifOpen(false);
                        }}
                        className={`w-full text-start px-3.5 py-2.5 hover:bg-slate-50 ${n.is_read ? 'opacity-70' : 'bg-teal-50/30'}`}
                      >
                        <div className={`text-[12.5px] font-medium ${n.severity === 'critical' ? 'text-red-700' : n.severity === 'warning' ? 'text-amber-800' : 'text-slate-900'}`}>
                          {n.title}
                        </div>
                        <div className="text-[11.5px] text-slate-600 mt-0.5">{n.message}</div>
                        <div className="text-[10.5px] text-slate-400 mt-1">{formatDate(n.created_at, lang)}</div>
                      </button>
                    ))}
                    {notifications.length === 0 && (
                      <div className="px-4 py-8 text-center text-xs text-slate-500">{t('noNotifications')}</div>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>
        </header>

        {/* Active Module Viewport */}
        <main className="flex-1 p-4 sm:p-6 max-w-[1440px] w-full mx-auto">
          {activeModule === 'dashboard' && (
            <DashboardView lang={lang} currency={session.company.currency} branchKey={branchKey} onNavigate={setActiveModule} />
          )}
          {activeModule === 'accounting' && (
            <AccountingView session={session} lang={lang} branchKey={branchKey} onToast={setToast} />
          )}
          {activeModule === 'inventory' && (
            <InventoryView session={session} lang={lang} branchKey={branchKey} onToast={setToast} />
          )}
          {activeModule === 'sales' && (
            <SalesView session={session} lang={lang} branchKey={branchKey} onToast={setToast} />
          )}
          {activeModule === 'purchasing' && (
            <PurchasingView session={session} lang={lang} branchKey={branchKey} onToast={setToast} />
          )}
          {activeModule === 'hr' && (
            <HrView session={session} lang={lang} branchKey={branchKey} onToast={setToast} />
          )}
          {activeModule === 'pos' && (
            <PosView session={session} lang={lang} onToast={setToast} />
          )}
          {activeModule === 'manufacturing' && (
            <ManufacturingView session={session} lang={lang} onToast={setToast} />
          )}
          {activeModule === 'installments' && (
            <InstallmentsView session={session} lang={lang} branchKey={branchKey} onToast={setToast} />
          )}
          {(activeModule === 'admin' || activeModule === 'settings' || activeModule === 'reports') && (
            <AdminSettingsView
              mode={activeModule}
              session={session}
              lang={lang}
              onSessionUpdate={setSession}
              onNavigate={setActiveModule}
              onToast={setToast}
            />
          )}
        </main>
      </div>

      {/* Create New Company Modal */}
      <Modal open={newCompModal} onClose={() => setNewCompModal(false)} title={t('newCompany')}>
        <form onSubmit={handleCreateCompany} className="space-y-3.5">
          <Field label={t('companyName')} required>
            <Input value={newComp.name} onChange={(e) => setNewComp({ ...newComp, name: e.target.value })} required />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('industry')}>
              <Select value={newComp.industry} onChange={(e) => setNewComp({ ...newComp, industry: e.target.value })}>
                <option value="wholesale">{t('ind_wholesale')}</option>
                <option value="pharmaceutical">{t('ind_pharmaceutical')}</option>
                <option value="mobile_electronics">{t('ind_mobile_electronics')}</option>
                <option value="installment_finance">{t('ind_installment_finance')}</option>
                <option value="supermarket">{t('ind_supermarket')}</option>
                <option value="retail">{t('ind_retail')}</option>
                <option value="manufacturing">{t('ind_manufacturing')}</option>
                <option value="electrical_appliances">{t('ind_electrical_appliances')}</option>
                <option value="multi_branch_enterprise">{t('ind_multi_branch_enterprise')}</option>
              </Select>
            </Field>
            <Field label={t('currency')}>
              <Select value={newComp.currency} onChange={(e) => setNewComp({ ...newComp, currency: e.target.value })}>
                <option value="USD">USD</option>
                <option value="EUR">EUR</option>
                <option value="AED">AED</option>
                <option value="SAR">SAR</option>
                <option value="EGP">EGP</option>
                <option value="MAD">MAD</option>
              </Select>
            </Field>
          </div>
          <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
            <Button type="button" variant="secondary" onClick={() => setNewCompModal(false)}>{t('cancel')}</Button>
            <Button type="submit" variant="primary"><Plus className="w-4 h-4" /> {t('create')}</Button>
          </div>
        </form>
      </Modal>

      {/* Subtle Toast */}
      {toast && (
        <div className="no-print fixed bottom-5 end-5 z-50 bg-slate-900 text-white text-[13px] px-4 py-2.5 rounded shadow-md">
          {toast}
        </div>
      )}
    </div>
  );
}
