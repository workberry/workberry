/** A small, consistent look without a styling library: the web app's slate/indigo palette. */
export const colors = {
  bg: '#f8fafc',
  card: '#ffffff',
  border: '#e2e8f0',
  text: '#0f172a',
  muted: '#64748b',
  faint: '#94a3b8',
  primary: '#4f46e5',
  primaryText: '#ffffff',
  primaryDark: '#3730a3',
  primaryBg: '#e0e7ff',
  good: '#059669',
  goodBg: '#d1fae5',
  warning: '#d97706',
  warningBg: '#fef3c7',
  /** Small words on `warningBg`. */
  warningText: '#92400e',
  critical: '#e11d48',
  criticalBg: '#ffe4e6',
  off: '#64748b',
  offBg: '#f1f5f9',
  weekend: '#0ea5e9',
  weekendBg: '#e0f2fe',
  weekendText: '#075985',
  chipBg: '#e2e8f0',
  danger: '#e11d48',
} as const;

export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24 } as const;
export const radius = { sm: 6, md: 10, lg: 14 } as const;

export function statusColors(status: 'good' | 'warning' | 'critical' | 'off'): { fg: string; bg: string } {
  switch (status) {
    case 'good':
      return { fg: colors.good, bg: colors.goodBg };
    case 'warning':
      return { fg: colors.warning, bg: colors.warningBg };
    case 'critical':
      return { fg: colors.critical, bg: colors.criticalBg };
    default:
      return { fg: colors.off, bg: colors.offBg };
  }
}

export function fmtMinutes(minutes: number): string {
  const rounded = Math.round(minutes);
  const h = Math.floor(rounded / 60);
  const m = rounded % 60;
  if (h === 0) return `${m}m`;
  return m === 0 ? `${h}h` : `${h}h ${m}m`;
}

export function fmtSeconds(seconds: number): string {
  return fmtMinutes(seconds / 60);
}
