import React from 'react';
import { AlertCircle, X } from 'lucide-react';

export function Button({
  variant = 'secondary',
  size = 'md',
  className = '',
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary' | 'danger' | 'ghost';
  size?: 'sm' | 'md';
}) {
  const base =
    'inline-flex items-center justify-center gap-1.5 font-medium rounded transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap';
  const sizes = size === 'sm' ? 'px-2.5 py-1 text-xs' : 'px-3.5 py-2 text-[13px]';
  const variants: Record<string, string> = {
    primary: 'bg-teal-700 text-white hover:bg-teal-800 border border-teal-700',
    secondary: 'bg-white text-slate-800 hover:bg-slate-50 border border-slate-300',
    danger: 'bg-white text-red-700 hover:bg-red-50 border border-red-200',
    ghost: 'bg-transparent text-slate-600 hover:text-slate-900 hover:bg-slate-100 border border-transparent',
  };
  return <button type={props.type || 'button'} className={`${base} ${sizes} ${variants[variant]} ${className}`} {...props} />;
}

export function PageHeader({
  title,
  subtitle,
  actions,
}: {
  title: string;
  subtitle?: string;
  actions?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 mb-5 pb-4 border-b border-slate-200">
      <div className="min-w-0">
        <h1 className="text-[20px] font-semibold tracking-tight text-slate-900 truncate">{title}</h1>
        {subtitle && <p className="text-[13px] text-slate-500 mt-0.5">{subtitle}</p>}
      </div>
      {actions && <div className="flex items-center flex-wrap gap-2 shrink-0">{actions}</div>}
    </div>
  );
}

export function StatusText({ status, label }: { status: string; label?: string }) {
  const colors: Record<string, string> = {
    posted: 'text-emerald-700',
    paid: 'text-emerald-700',
    received: 'text-emerald-700',
    approved: 'text-emerald-700',
    completed: 'text-emerald-700',
    settled: 'text-emerald-700',
    active: 'text-emerald-700',
    open: 'text-teal-700',
    partial: 'text-amber-700',
    pending: 'text-amber-700',
    pending_approval: 'text-amber-700',
    planned: 'text-slate-600',
    draft: 'text-slate-500',
    closed: 'text-slate-500',
    inactive: 'text-slate-400',
    returned: 'text-rose-700',
    reversed: 'text-rose-700',
    rejected: 'text-rose-700',
    delinquent: 'text-red-700',
  };
  const dotColors: Record<string, string> = {
    posted: 'bg-emerald-600',
    paid: 'bg-emerald-600',
    received: 'bg-emerald-600',
    approved: 'bg-emerald-600',
    completed: 'bg-emerald-600',
    settled: 'bg-emerald-600',
    active: 'bg-emerald-600',
    open: 'bg-teal-600',
    partial: 'bg-amber-500',
    pending: 'bg-amber-500',
    pending_approval: 'bg-amber-500',
    planned: 'bg-slate-400',
    draft: 'bg-slate-400',
    closed: 'bg-slate-400',
    inactive: 'bg-slate-300',
    returned: 'bg-rose-600',
    reversed: 'bg-rose-600',
    rejected: 'bg-rose-600',
    delinquent: 'bg-red-600',
  };
  const display = label || status.replace(/_/g, ' ');
  return (
    <span className={`inline-flex items-center gap-1.5 text-xs font-medium whitespace-nowrap ${colors[status] || 'text-slate-600'}`}>
      <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${dotColors[status] || 'bg-slate-400'}`} />
      {display}
    </span>
  );
}

export function StatStrip({
  items,
}: {
  items: Array<{ label: string; value: string; hint?: string; tone?: 'default' | 'positive' | 'negative' | 'accent' }>;
}) {
  const toneClass: Record<string, string> = {
    default: 'text-slate-900',
    positive: 'text-emerald-700',
    negative: 'text-rose-700',
    accent: 'text-teal-700',
  };
  return (
    <div className="bg-white border border-slate-200 rounded grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x rtl:lg:divide-x-reverse divide-slate-200 mb-5">
      {items.map((item, idx) => (
        <div key={idx} className="px-4 py-3.5 min-w-0">
          <div className="text-[11.5px] font-medium text-slate-500 truncate">{item.label}</div>
          <div className={`text-[20px] font-semibold tabular-nums tracking-tight mt-1 truncate ${toneClass[item.tone || 'default']}`}>
            {item.value}
          </div>
          {item.hint && <div className="text-[11px] text-slate-400 mt-0.5 truncate">{item.hint}</div>}
        </div>
      ))}
    </div>
  );
}

export function SegmentedTabs({
  tabs,
  active,
  onChange,
}: {
  tabs: Array<{ key: string; label: string; count?: number }>;
  active: string;
  onChange: (key: string) => void;
}) {
  return (
    <div className="flex items-center gap-1 overflow-x-auto border-b border-slate-200 mb-4 no-print">
      {tabs.map((tab) => {
        const isActive = tab.key === active;
        return (
          <button
            key={tab.key}
            type="button"
            onClick={() => onChange(tab.key)}
            className={`px-3 py-2 text-[13px] font-medium border-b-2 transition-colors whitespace-nowrap cursor-pointer ${
              isActive
                ? 'border-teal-700 text-teal-800'
                : 'border-transparent text-slate-500 hover:text-slate-900'
            }`}
          >
            {tab.label}
            {typeof tab.count === 'number' && (
              <span className="ms-1.5 text-[11px] font-mono text-slate-400">{tab.count}</span>
            )}
          </button>
        );
      })}
    </div>
  );
}

export function DataTable<T>({
  columns,
  rows,
  emptyText = 'No records yet.',
  rowKey,
}: {
  columns: Array<{
    key: string;
    label: string;
    align?: 'start' | 'end' | 'center';
    render: (row: T) => React.ReactNode;
    className?: string;
  }>;
  rows: T[];
  emptyText?: string;
  rowKey: (row: T, idx: number) => string;
}) {
  return (
    <div className="bg-white border border-slate-200 rounded overflow-hidden">
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-[13px]">
          <thead>
            <tr className="bg-slate-50/80 border-b border-slate-200">
              {columns.map((c) => (
                <th
                  key={c.key}
                  className={`px-3.5 py-2.5 text-[11.5px] font-semibold text-slate-500 whitespace-nowrap ${
                    c.align === 'end' ? 'text-end' : c.align === 'center' ? 'text-center' : 'text-start'
                  }`}
                >
                  {c.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {rows.length === 0 ? (
              <tr>
                <td colSpan={columns.length} className="px-4 py-10 text-center text-[13px] text-slate-400">
                  {emptyText}
                </td>
              </tr>
            ) : (
              rows.map((row, idx) => (
                <tr key={rowKey(row, idx)} className="hover:bg-slate-50/70 transition-colors">
                  {columns.map((c) => (
                    <td
                      key={c.key}
                      className={`px-3.5 py-2.5 text-slate-800 ${
                        c.align === 'end' ? 'text-end' : c.align === 'center' ? 'text-center' : 'text-start'
                      } ${c.className || ''}`}
                    >
                      {c.render(row)}
                    </td>
                  ))}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function Modal({
  open,
  onClose,
  title,
  size = 'md',
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  size?: 'md' | 'lg' | 'xl';
  children: React.ReactNode;
}) {
  if (!open) return null;
  const maxW = size === 'xl' ? 'max-w-4xl' : size === 'lg' ? 'max-w-2xl' : 'max-w-lg';
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 overflow-y-auto">
      <div className={`bg-white border border-slate-200 rounded shadow-xl w-full ${maxW} my-auto max-h-[92vh] flex flex-col`}>
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between shrink-0">
          <h2 className="text-[15px] font-semibold text-slate-900">{title}</h2>
          <button type="button" onClick={onClose} className="p-1 text-slate-400 hover:text-slate-700 rounded cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-5 overflow-y-auto">{children}</div>
      </div>
    </div>
  );
}

export function Field({
  label,
  required,
  children,
}: {
  label: string;
  required?: boolean;
  children: React.ReactNode;
}) {
  return (
    <label className="block space-y-1">
      <span className="text-[12px] font-medium text-slate-700">
        {label}
        {required && <span className="text-red-600 ms-0.5">*</span>}
      </span>
      {children}
    </label>
  );
}

export function Input({ className = '', ...props }: React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      className={`w-full px-3 py-1.5 text-[13px] bg-white border border-slate-300 rounded text-slate-900 placeholder:text-slate-400 focus:border-teal-700 focus:outline-none ${className}`}
      {...props}
    />
  );
}

export function Select({ className = '', children, ...props }: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select
      className={`w-full px-2.5 py-1.5 text-[13px] bg-white border border-slate-300 rounded text-slate-900 focus:border-teal-700 focus:outline-none ${className}`}
      {...props}
    >
      {children}
    </select>
  );
}

export function ErrorBanner({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <div className="mb-3 px-3.5 py-2.5 bg-red-50 border border-red-200 rounded text-[12.5px] text-red-800 flex items-center gap-2">
      <AlertCircle className="w-4 h-4 shrink-0" />
      <span>{message}</span>
    </div>
  );
}
