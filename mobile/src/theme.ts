import type { Tone } from './format';

export const colors = {
  bg: '#f4f5fb', card: '#ffffff', text: '#111827', muted: '#525b6b', primary: '#3730a3', primarySoft: '#e8e9fd',
  onPrimary: '#d5ddff', danger: '#b91c1c', ok: '#047857', warn: '#92400e', border: '#e3e6f0', field: '#fbfbfe',
};

export const tones: Record<Tone | 'primary', { fg: string; bg: string }> = {
  ok: { fg: '#046c4e', bg: '#d9f7ea' },
  danger: { fg: '#a81919', bg: '#fde4e4' },
  warn: { fg: colors.warn, bg: '#fdf0cc' },
  neutral: { fg: colors.muted, bg: '#eef0f5' },
  primary: { fg: colors.primary, bg: colors.primarySoft },
};

export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24 };
export const radius = { sm: 12, md: 14, lg: 20, pill: 999 };
export const fonts = { regular: 'Inter_400Regular', medium: 'Inter_500Medium', semibold: 'Inter_600SemiBold', bold: 'Inter_700Bold' };
