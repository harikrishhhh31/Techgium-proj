import React from 'react';
import { formatMoney, moneyTitle, MoneyPayload } from '../lib/format';

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: string; actions?: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between mb-6">
      <div>
        <h2 className="text-2xl font-semibold text-slate-900 tracking-tight">{title}</h2>
        {subtitle && <p className="text-sm text-slate-500 mt-1 max-w-3xl">{subtitle}</p>}
      </div>
      {actions && <div className="flex items-center gap-2 flex-wrap">{actions}</div>}
    </div>
  );
}

export function Panel({ title, subtitle, children, className = '', actions }: { title: string; subtitle?: string; children: React.ReactNode; className?: string; actions?: React.ReactNode }) {
  return (
    <div className={`panel ${className}`}>
      <div className="panel-header flex items-start justify-between gap-3">
        <div>
          <h3 className="font-semibold text-slate-900">{title}</h3>
          {subtitle && <p className="text-sm text-slate-500 mt-0.5">{subtitle}</p>}
        </div>
        {actions}
      </div>
      <div className="panel-body">{children}</div>
    </div>
  );
}

export function KpiCard({ label, value, sub, tone = 'default', icon }: { label: string; value: React.ReactNode; sub?: string; tone?: 'default' | 'blue' | 'amber' | 'red' | 'green'; icon?: React.ReactNode }) {
  const tones: Record<string, string> = {
    default: 'border-slate-200 bg-white',
    blue: 'border-brand-200 bg-brand-50/40',
    amber: 'border-amber-200 bg-amber-50/60',
    red: 'border-red-200 bg-red-50/60',
    green: 'border-emerald-200 bg-emerald-50/50',
  };
  return (
    <div className={`kpi-card border ${tones[tone]}`}>
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="text-xs font-medium uppercase tracking-wider text-slate-500">{label}</div>
          <div className="text-2xl font-semibold mt-2 text-slate-900">{value}</div>
          {sub && <div className="text-xs text-slate-500 mt-1.5">{sub}</div>}
        </div>
        {icon && <div className="text-slate-400">{icon}</div>}
      </div>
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
  return <span className={`badge ${map[status] || 'bg-slate-100 text-slate-700'}`}>{status}</span>;
}

export function MoneyCell({ money }: { money?: MoneyPayload | null }) {
  return <span title={moneyTitle(money)} className="tabular-nums">{formatMoney(money)}</span>;
}

export function EmptyState({ title, detail }: { title: string; detail?: string }) {
  return (
    <div className="py-10 text-center border border-dashed border-slate-300 rounded-lg bg-slate-50/50">
      <div className="text-sm font-medium text-slate-700">{title}</div>
      {detail && <div className="text-sm text-slate-500 mt-1">{detail}</div>}
    </div>
  );
}

export function ErrorBanner({ message }: { message: string }) {
  return <div className="bg-red-50 text-red-700 px-4 py-3 rounded-lg border border-red-200 text-sm">{message}</div>;
}

export function LoadingBlock({ label = 'Loading...' }: { label?: string }) {
  return <div className="py-10 text-center text-sm text-slate-500">{label}</div>;
}