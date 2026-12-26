import React, { useState } from 'react';
import { Check, ChevronLeft, ChevronRight } from 'lucide-react';
import {
  INDUSTRY_PRESETS,
  type IndustryKey,
  type Language,
  type ModuleKey,
  type SessionPayload,
} from '../../shared/types.ts';
import { api } from '../lib/api.ts';
import { createTranslator } from '../i18n/translations.ts';
import { Button, ErrorBanner, Field, Input, Select } from '../components/ui.tsx';

const ALL_MODULES: ModuleKey[] = [
  'dashboard', 'accounting', 'inventory', 'sales', 'purchasing',
  'pos', 'hr', 'manufacturing', 'installments', 'reports', 'admin', 'settings',
];

export function OnboardingWizard({
  session,
  lang,
  onCompleted,
}: {
  session: SessionPayload;
  lang: Language;
  onCompleted: (payload: SessionPayload) => void;
}) {
  const t = createTranslator(lang);
  const [step, setStep] = useState(1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [name, setName] = useState(session.company.name);
  const [legalName, setLegalName] = useState(session.company.legal_name || session.company.name);
  const [industry, setIndustry] = useState<IndustryKey>(session.company.industry || 'wholesale');
  const [companySize, setCompanySize] = useState('medium');
  const [country, setCountry] = useState('EG');
  const [currency, setCurrency] = useState(session.company.currency || 'EGP');
  const [taxId, setTaxId] = useState('');
  const [taxRate, setTaxRate] = useState(14);
  const [accountingMethod, setAccountingMethod] = useState<'accrual' | 'cash'>('accrual');
  const [branchText, setBranchText] = useState('Headquarters');
  const [warehouseCount, setWarehouseCount] = useState(1);
  const [openingCapital, setOpeningCapital] = useState(0);
  const [enabledModules, setEnabledModules] = useState<ModuleKey[]>(
    INDUSTRY_PRESETS[session.company.industry || 'wholesale'].recommendedModules
  );

  const handleIndustryPick = (ind: IndustryKey) => {
    setIndustry(ind);
    setEnabledModules(INDUSTRY_PRESETS[ind].recommendedModules);
  };

  const toggleModule = (m: ModuleKey) => {
    if (['dashboard', 'admin', 'settings'].includes(m)) return;
    setEnabledModules((prev) => (prev.includes(m) ? prev.filter((x) => x !== m) : [...prev, m]));
  };

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const branchNames = branchText.split('\n').map((s) => s.trim()).filter(Boolean);
      const updated = await api<SessionPayload>('/onboarding/complete', {
        method: 'POST',
        body: {
          name,
          legalName: legalName || name,
          industry,
          companySize,
          country,
          currency,
          taxId,
          taxRate: Number(taxRate) || 0,
          accountingMethod,
          branchNames: branchNames.length ? branchNames : ['Headquarters'],
          warehouseCount: Number(warehouseCount) || 1,
          enabledModules,
          openingCapital: Number(openingCapital) || 0,
        },
      });
      onCompleted(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save configuration.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F6F7F9] flex items-center justify-center p-4 sm:p-8">
      <div className="w-full max-w-2xl bg-white border border-slate-200 rounded overflow-hidden">
        <div className="px-6 py-4 bg-[#0F172A] text-white flex items-center justify-between">
          <div>
            <div className="text-[15px] font-semibold">{t('brandFull')} — {t('companySetup')}</div>
            <div className="text-xs text-slate-300 mt-0.5">{t('stepOf')} {step} {t('ofWord')} 4</div>
          </div>
          <div className="flex gap-1.5">
            {[1, 2, 3, 4].map((s) => (
              <div key={s} className={`h-1.5 w-8 rounded ${s <= step ? 'bg-teal-400' : 'bg-slate-700'}`} />
            ))}
          </div>
        </div>

        <div className="p-6 space-y-5">
          <ErrorBanner message={error} />

          {step === 1 && (
            <div className="space-y-4">
              <div className="grid sm:grid-cols-2 gap-3.5">
                <Field label={t('companyName')} required>
                  <Input value={name} onChange={(e) => setName(e.target.value)} />
                </Field>
                <Field label={t('legalName')}>
                  <Input value={legalName} onChange={(e) => setLegalName(e.target.value)} />
                </Field>
              </div>
              <div className="grid sm:grid-cols-3 gap-3.5">
                <Field label={t('companySize')}>
                  <Select value={companySize} onChange={(e) => setCompanySize(e.target.value)}>
                    <option value="small">{t('sizeSmall')}</option>
                    <option value="medium">{t('sizeMedium')}</option>
                    <option value="enterprise">{t('sizeEnterprise')}</option>
                  </Select>
                </Field>
                <Field label={t('country')}>
                  <Select value={country} onChange={(e) => setCountry(e.target.value)}>
                    <option value="EG">Egypt (EG)</option>
                    <option value="SA">Saudi Arabia (SA)</option>
                    <option value="AE">UAE (AE)</option>
                    <option value="JO">Jordan (JO)</option>
                    <option value="MA">Morocco (MA)</option>
                    <option value="US">United States (US)</option>
                    <option value="FR">France (FR)</option>
                  </Select>
                </Field>
                <Field label={t('currency')}>
                  <Select value={currency} onChange={(e) => setCurrency(e.target.value)}>
                    <option value="EGP">EGP</option>
                    <option value="SAR">SAR</option>
                    <option value="AED">AED</option>
                    <option value="USD">USD</option>
                    <option value="EUR">EUR</option>
                    <option value="MAD">MAD</option>
                  </Select>
                </Field>
              </div>
            </div>
          )}

          {step === 2 && (
            <div className="grid sm:grid-cols-2 gap-2.5">
              {(Object.keys(INDUSTRY_PRESETS) as IndustryKey[]).map((key) => {
                const selected = industry === key;
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => handleIndustryPick(key)}
                    className={`text-start p-3 rounded border cursor-pointer transition-colors ${
                      selected ? 'border-teal-700 bg-teal-50/50' : 'border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-[13px] font-medium text-slate-900">{t(`ind_${key}`)}</span>
                      {selected && <Check className="w-4 h-4 text-teal-700" />}
                    </div>
                  </button>
                );
              })}
            </div>
          )}

          {step === 3 && (
            <div className="space-y-4">
              <div className="grid sm:grid-cols-3 gap-3.5">
                <Field label={t('taxId')}>
                  <Input value={taxId} onChange={(e) => setTaxId(e.target.value)} />
                </Field>
                <Field label={t('taxRate')}>
                  <Input type="number" min="0" max="50" step="0.5" value={taxRate} onChange={(e) => setTaxRate(Number(e.target.value))} />
                </Field>
                <Field label={t('accountingMethod')}>
                  <Select value={accountingMethod} onChange={(e) => setAccountingMethod(e.target.value as 'accrual' | 'cash')}>
                    <option value="accrual">{t('methodAccrual')}</option>
                    <option value="cash">{t('methodCashBasis')}</option>
                  </Select>
                </Field>
              </div>
              <div className="grid sm:grid-cols-2 gap-3.5">
                <Field label={t('branchesPerLine')}>
                  <textarea
                    rows={3}
                    value={branchText}
                    onChange={(e) => setBranchText(e.target.value)}
                    className="w-full px-3 py-1.5 text-[13px] border border-slate-300 rounded focus:border-teal-700 focus:outline-none"
                  />
                </Field>
                <div className="space-y-3">
                  <Field label={t('warehouseCount')}>
                    <Input type="number" min="1" max="10" value={warehouseCount} onChange={(e) => setWarehouseCount(Number(e.target.value))} />
                  </Field>
                  <Field label={t('openingCapital')}>
                    <Input type="number" min="0" step="100" value={openingCapital} onChange={(e) => setOpeningCapital(Number(e.target.value))} />
                  </Field>
                </div>
              </div>
            </div>
          )}

          {step === 4 && (
            <div className="grid sm:grid-cols-3 gap-2">
              {ALL_MODULES.map((m) => {
                const locked = ['dashboard', 'admin', 'settings'].includes(m);
                const checked = enabledModules.includes(m);
                return (
                  <label
                    key={m}
                    className={`flex items-center gap-2 p-2.5 border rounded text-[12.5px] cursor-pointer ${
                      checked ? 'border-teal-700 bg-teal-50/40' : 'border-slate-200'
                    } ${locked ? 'opacity-70' : ''}`}
                  >
                    <input type="checkbox" checked={checked} disabled={locked} onChange={() => toggleModule(m)} className="accent-teal-700" />
                    <span className="truncate">{t(`mod_${m}`)}</span>
                  </label>
                );
              })}
            </div>
          )}

          <div className="flex items-center justify-between pt-4 border-t border-slate-200">
            <Button variant="secondary" disabled={step === 1 || busy} onClick={() => setStep((s) => s - 1)}>
              <ChevronLeft className="w-4 h-4 rtl:rotate-180" /> {t('back')}
            </Button>
            {step < 4 ? (
              <Button variant="primary" onClick={() => setStep((s) => s + 1)}>
                {t('next')} <ChevronRight className="w-4 h-4 rtl:rotate-180" />
              </Button>
            ) : (
              <Button variant="primary" disabled={busy} onClick={submit}>
                {busy ? t('loading') : t('launchWorkspace')}
              </Button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
