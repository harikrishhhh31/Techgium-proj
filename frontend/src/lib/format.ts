export type MoneyPayload = {
  amount_original?: number | null;
  currency_original?: string | null;
  amount_inr?: number | null;
  currency_display?: string | null;
  fx_rate?: number | null;
  fx_source?: string | null;
  fx_effective_date?: string | null;
  fx_is_synthetic?: boolean | null;
  fx_warning?: string | null;
};

export function formatINR(value: number | null | undefined, maximumFractionDigits = 2): string {
  if (value === null || value === undefined || Number.isNaN(Number(value))) return '—';
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits,
    minimumFractionDigits: maximumFractionDigits > 0 ? 0 : 0,
  }).format(Number(value));
}

export function formatINRCompact(value: number | null | undefined): string {
  if (value === null || value === undefined || Number.isNaN(Number(value))) return '—';
  const abs = Math.abs(Number(value));
  if (abs >= 10000000) return `₹${(Number(value) / 10000000).toFixed(2)} Cr`;
  if (abs >= 100000) return `₹${(Number(value) / 100000).toFixed(2)} L`;
  return formatINR(value, 0);
}

export function formatMoney(m?: MoneyPayload | null, opts?: { compact?: boolean }): string {
  if (!m) return '—';
  const inr = m.amount_inr;
  if (inr === null || inr === undefined) {
    if (m.amount_original === null || m.amount_original === undefined) return '—';
    return `${m.currency_original || 'USD'} ${Number(m.amount_original).toLocaleString('en-IN')}`;
  }
  return opts?.compact ? formatINRCompact(inr) : formatINR(inr);
}

export function moneyTitle(m?: MoneyPayload | null): string {
  if (!m) return '';
  const parts = [];
  if (m.amount_original != null) parts.push(`Source: ${m.currency_original || 'USD'} ${Number(m.amount_original).toLocaleString('en-IN')}`);
  if (m.fx_rate != null) parts.push(`FX: ${m.fx_rate} (${m.fx_source || 'unknown'}, ${m.fx_effective_date || 'n/a'})`);
  if (m.fx_is_synthetic) parts.push('Synthetic/demo rate');
  if (m.fx_warning) parts.push(`Warning: ${m.fx_warning}`);
  return parts.join(' | ');
}

export function formatNumber(value: number | null | undefined, digits = 2): string {
  if (value === null || value === undefined || Number.isNaN(Number(value))) return '—';
  return new Intl.NumberFormat('en-IN', { maximumFractionDigits: digits }).format(Number(value));
}

export function formatDate(value?: string | null): string {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}

export function formatDateTime(value?: string | null): string {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}