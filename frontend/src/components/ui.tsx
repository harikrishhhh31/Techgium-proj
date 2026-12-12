import React from 'react';
import { formatMoney, moneyTitle, MoneyPayload } from '../lib/format';

export function PageHeader({ title, subtitle, actions, meta }: { title: string; subtitle?: string; actions?: React.ReactNode; meta?: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between mb-5">
      <div className="min-w-0">
        <h2 className="text-[22px] leading-tight font-semibold text-slate-900 tracking-tight">{title}</h2>
        {subtitle && <p className="text-[12.5px] leading-relaxed text-slate-500 mt-1 max-w-3xl">{subtitle}</p>}
        {meta && <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px] text-slate-500">{meta}</div>}
      </div>
      {actions && <div className="flex items-center gap-2 flex-wrap shrink-0">{actions}</div>}
    </div>
  );
}

export function Panel({ title, subtitle, children, className = '', actions }: { title: string; subtitle?: string; children: React.ReactNode; className?: string; actions?: React.ReactNode }) {
  return (
    <div className={`panel ${className}`}>
      <div className="panel-header flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-[13.5px] font-semibold text-slate-900 leading-tight">{title}</h3>
          {subtitle && <p className="text-[11.5px] text-slate-500 mt-0.5 leading-snug">{subtitle}</p>}
        </div>
        {actions}
      </div>
      <div className="panel-body">{children}</div>
    </div>
  );
}

type KpiTone = 'default' | 'blue' | 'amber' | 'red' | 'green' | 'dark';

export function KpiCard({ label, value, sub, tone = 'default', icon }: { label: string; value: React.ReactNode; sub?: string; tone?: KpiTone; icon?: React.ReactNode }) {
  const isDark = tone === 'dark';
  const cardTone: Record<KpiTone, string> = {
    default: 'bg-white border-slate-200',
    blue: 'bg-white border-slate-200',
    amber: 'bg-white border-slate-200',
    red: 'bg-white border-slate-200',
    green: 'bg-white border-slate-200',
    dark: 'bg-steel-950 border-steel-900 text-white shadow-panel',
  };
  const chipTone: Record<KpiTone, string> = {
    default: 'bg-slate-100 text-slate-500',
    blue: 'bg-brand-50 text-brand-600',
    amber: 'bg-amber-50 text-amber-600',
    red: 'bg-red-50 text-red-600',
    green: 'bg-emerald-50 text-emerald-600',
    dark: 'bg-white/10 text-brand-200',
  };
  return (
    <div className={`rounded-lg border p-3.5 min-w-0 ${cardTone[tone]}`}>
      <div className="flex items-start justify-between gap-2">
        <div className={`text-[10px] font-semibold uppercase tracking-[0.14em] leading-tight ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>{label}</div>
        {icon && <div className={`h-6 w-6 rounded-md flex items-center justify-center shrink-0 ${chipTone[tone]}`}>{icon}</div>}
      </div>
      <div className={`text-[24px] leading-none font-semibold tracking-tight mt-2 truncate ${isDark ? 'text-white' : 'text-slate-900'}`} title={typeof value === 'string' ? value : undefined}>{value}</div>
      {sub && <div className={`text-[10.5px] leading-snug mt-1.5 ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>{sub}</div>}
    </div>
  );
}

export function StatusBadge({ status }: { status: string }) {
  const map: Record<string, string> = {
    draft: 'bg-slate-100 text-slate-700',
    analyzed: 'bg-brand-100 text-brand-700',
    decided: 'bg-emerald-100 text-emerald-700',
    implemented: 'bg-indigo-100 text-indigo-700',
    open: 'bg-amber-100 text-amber-800',
    received: 'bg-emerald-100 text-emerald-700',
    cancelled: 'bg-red-100 text-red-700',
    deferred: 'bg-orange-100 text-orange-700',
    accepted: 'bg-emerald-100 text-emerald-700',
    rejected: 'bg-red-100 text-red-700',
    edited: 'bg-amber-100 text-amber-800',
    high: 'bg-red-100 text-red-700',
    medium: 'bg-amber-100 text-amber-800',
    low: 'bg-slate-100 text-slate-700',
  };
  return (
    <span className={`badge gap-1.5 ${map[status] || 'bg-slate-100 text-slate-700'}`}>
      <span className="h-1.5 w-1.5 rounded-full bg-current opacity-70" />
      {status}
    </span>
  );
}

export function MoneyCell({ money }: { money?: MoneyPayload | null }) {
  return <span title={moneyTitle(money)} className="tabular-nums">{formatMoney(money)}</span>;
}

export function EmptyState({ title, detail }: { title: string; detail?: string }) {
  return (
    <div className="py-8 text-center border border-dashed border-slate-300 rounded-lg bg-slate-50/50">
      <div className="text-[12.5px] font-medium text-slate-700">{title}</div>
      {detail && <div className="text-[11.5px] text-slate-500 mt-1">{detail}</div>}
    </div>
  );
}

export function ErrorBanner({ message }: { message: string }) {
  return <div className="bg-red-50 text-red-700 px-3.5 py-2.5 rounded-lg border border-red-200 text-[12.5px]">{message}</div>;
}

export function SuccessBanner({ message }: { message: string }) {
  return <div className="bg-emerald-50 text-emerald-800 px-3.5 py-2.5 rounded-lg border border-emerald-200 text-[12.5px]">{message}</div>;
}

export function LoadingBlock({ label = 'Loading...' }: { label?: string }) {
  return <div className="py-10 text-center text-[12.5px] text-slate-500">{label}</div>;
}