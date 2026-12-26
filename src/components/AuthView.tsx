import React, { useState } from 'react';
import { ArrowRight, CheckCircle2, Database, FlaskConical, Layers, ShieldCheck } from 'lucide-react';
import type { Language, SessionPayload } from '../../shared/types.ts';
import { api } from '../lib/api.ts';
import { createTranslator } from '../i18n/translations.ts';
import { Button, ErrorBanner, Field, Input } from './ui.tsx';

export function AuthView({
  lang,
  onChangeLang,
  onAuthenticated,
}: {
  lang: Language;
  onChangeLang: (lang: Language) => void;
  onAuthenticated: (payload: SessionPayload) => void;
}) {
  const t = createTranslator(lang);
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState({
    fullName: '',
    companyName: '',
    email: '',
    password: '',
  });

  const handleEmptySandbox = async () => {
    setBusy('empty');
    setError(null);
    try {
      const payload = await api<SessionPayload>('/auth/sandbox-empty', { method: 'POST' });
      onAuthenticated(payload);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to start empty test account.');
    } finally {
      setBusy(null);
    }
  };

  const handlePopulatedDemo = async () => {
    setBusy('demo');
    setError(null);
    try {
      const payload = await api<SessionPayload>('/auth/demo', { method: 'POST' });
      onAuthenticated(payload);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to start demo workspace.');
    } finally {
      setBusy(null);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy('auth');
    setError(null);
    try {
      const path = mode === 'login' ? '/auth/login' : '/auth/register';
      const body =
        mode === 'login'
          ? { email: form.email, password: form.password }
          : {
              fullName: form.fullName,
              companyName: form.companyName,
              email: form.email,
              password: form.password,
              language: lang,
            };
      const payload = await api<SessionPayload>(path, { method: 'POST', body });
      onAuthenticated(payload);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="min-h-screen grid lg:grid-cols-12 bg-[#F6F7F9]">
      {/* Architectural Left Brand Panel */}
      <div className="lg:col-span-5 bg-[#0F172A] text-white p-8 lg:p-12 flex flex-col justify-between relative overflow-hidden">
        <div className="absolute inset-0 opacity-[0.06] pointer-events-none">
          <svg className="w-full h-full" xmlns="http://www.w3.org/2000/svg">
            <defs>
              <pattern id="grid" width="36" height="36" patternUnits="userSpaceOnUse">
                <path d="M 36 0 L 0 0 0 36" fill="none" stroke="white" strokeWidth="1" />
              </pattern>
            </defs>
            <rect width="100%" height="100%" fill="url(#grid)" />
          </svg>
        </div>

        <div className="relative z-10 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-7 h-7 bg-teal-600 rounded flex items-center justify-center font-semibold text-sm">M</div>
            <span className="text-[16px] font-semibold tracking-tight">{t('brandFull')}</span>
          </div>
          <select
            aria-label="Language"
            value={lang}
            onChange={(e) => onChangeLang(e.target.value as Language)}
            className="px-2.5 py-1 text-xs bg-slate-800 border border-slate-700 rounded text-slate-100 focus:outline-none"
          >
            <option value="ar">العربية</option>
            <option value="en">EN</option>
            <option value="fr">FR</option>
          </select>
        </div>

        <div className="relative z-10 my-10 lg:my-0 space-y-6">
          <h1 className="text-3xl lg:text-[34px] font-semibold leading-tight tracking-tight text-white">
            {t('authHeroTitle')}
          </h1>
          <p className="text-[14px] text-slate-300 leading-relaxed max-w-md">{t('authHeroSub')}</p>

          <div className="space-y-3 pt-2 border-t border-slate-800 text-[13px] text-slate-200">
            <div className="flex items-start gap-2.5">
              <Database className="w-4 h-4 text-teal-400 shrink-0 mt-0.5" />
              <span>{t('authHeroPoint1')}</span>
            </div>
            <div className="flex items-start gap-2.5">
              <ShieldCheck className="w-4 h-4 text-teal-400 shrink-0 mt-0.5" />
              <span>{t('authHeroPoint2')}</span>
            </div>
            <div className="flex items-start gap-2.5">
              <Layers className="w-4 h-4 text-teal-400 shrink-0 mt-0.5" />
              <span>{t('authHeroPoint3')}</span>
            </div>
          </div>
        </div>

        <div className="relative z-10 flex items-center gap-2 text-xs text-slate-400">
          <CheckCircle2 className="w-3.5 h-3.5 text-teal-400" />
          <span>{t('databaseReady')} · /database/meridian_erp.db</span>
        </div>
      </div>

      {/* Right Authentication & Sandbox Panel */}
      <div className="lg:col-span-7 flex items-center justify-center p-6 sm:p-10">
        <div className="w-full max-w-md space-y-6">
          <ErrorBanner message={error} />

          {/* Clean Empty Test Account - Primary CTA */}
          <div className="space-y-2.5">
            <button
              type="button"
              onClick={handleEmptySandbox}
              disabled={busy !== null}
              className="w-full text-start p-4 bg-white border-2 border-teal-700 rounded hover:bg-teal-50/40 transition-colors cursor-pointer disabled:opacity-60"
            >
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <div className="w-8 h-8 rounded bg-teal-700 text-white flex items-center justify-center shrink-0">
                    <FlaskConical className="w-4 h-4" />
                  </div>
                  <div>
                    <div className="text-[14px] font-semibold text-slate-900">
                      {busy === 'empty' ? t('loading') : t('emptySandboxBtn')}
                    </div>
                    <div className="text-[12px] text-slate-600 mt-0.5">{t('emptySandboxDesc')}</div>
                  </div>
                </div>
                <ArrowRight className="w-4 h-4 text-teal-700 shrink-0 rtl:rotate-180" />
              </div>
            </button>

            <button
              type="button"
              onClick={handlePopulatedDemo}
              disabled={busy !== null}
              className="w-full text-start px-4 py-3 bg-white border border-slate-300 rounded hover:bg-slate-50 transition-colors cursor-pointer disabled:opacity-60"
            >
              <div className="flex items-center justify-between gap-3">
                <div>
                  <div className="text-[13px] font-medium text-slate-900">
                    {busy === 'demo' ? t('loading') : t('populatedDemoBtn')}
                  </div>
                  <div className="text-[11.5px] text-slate-500">{t('populatedDemoDesc')}</div>
                </div>
                <ArrowRight className="w-4 h-4 text-slate-400 shrink-0 rtl:rotate-180" />
              </div>
            </button>
          </div>

          <div className="flex items-center gap-3 text-[11.5px] text-slate-400">
            <div className="h-px bg-slate-200 flex-1" />
            <span>{t('orDivider')}</span>
            <div className="h-px bg-slate-200 flex-1" />
          </div>

          {/* Standard Login / Register Form */}
          <div className="bg-white border border-slate-200 rounded p-5">
            <div className="flex gap-4 border-b border-slate-200 mb-4">
              <button
                type="button"
                onClick={() => {
                  setMode('login');
                  setError(null);
                }}
                className={`pb-2 text-[13px] font-medium border-b-2 cursor-pointer ${
                  mode === 'login' ? 'border-teal-700 text-teal-800' : 'border-transparent text-slate-500'
                }`}
              >
                {t('authModeLogin')}
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('register');
                  setError(null);
                }}
                className={`pb-2 text-[13px] font-medium border-b-2 cursor-pointer ${
                  mode === 'register' ? 'border-teal-700 text-teal-800' : 'border-transparent text-slate-500'
                }`}
              >
                {t('authModeRegister')}
              </button>
            </div>

            <form onSubmit={handleSubmit} className="space-y-3.5">
              {mode === 'register' && (
                <>
                  <Field label={t('fullName')} required>
                    <Input
                      value={form.fullName}
                      onChange={(e) => setForm({ ...form, fullName: e.target.value })}
                      required
                    />
                  </Field>
                  <Field label={t('companyName')} required>
                    <Input
                      value={form.companyName}
                      onChange={(e) => setForm({ ...form, companyName: e.target.value })}
                      required
                    />
                  </Field>
                </>
              )}
              <Field label={t('email')} required>
                <Input
                  type="email"
                  autoComplete="email"
                  value={form.email}
                  onChange={(e) => setForm({ ...form, email: e.target.value })}
                  required
                />
              </Field>
              <Field label={t('password')} required>
                <Input
                  type="password"
                  autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                  minLength={mode === 'register' ? 8 : 1}
                  value={form.password}
                  onChange={(e) => setForm({ ...form, password: e.target.value })}
                  required
                />
              </Field>
              <Button type="submit" variant="primary" className="w-full" disabled={busy !== null}>
                {busy === 'auth' ? t('loading') : mode === 'login' ? t('signIn') : t('createAccount')}
              </Button>
            </form>
          </div>
        </div>
      </div>
    </div>
  );
}
