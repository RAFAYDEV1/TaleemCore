import type { Tone } from './format';

// One design, two colourways: tangerine for students and parents, teal for staff.
const family = { primary: '#b4390a', primarySoft: '#ffe6d6', ink: '#9a3412', accent: '#f59e5b', accent2: '#f6c453' };
const staff = { primary: '#0f766e', primarySoft: '#d5efec', ink: '#0b5d56', accent: '#4fb8ad', accent2: '#7aa7d9' };

export const colors = {
  bg: '#eef1f3', card: '#ffffff', text: '#111418', muted: '#515a64', danger: '#b91c1c', ok: '#047857', warn: '#92400e',
  border: '#dde2e6', field: '#f7f9fa', ...family,
};

export const tones: Record<Tone | 'primary', { fg: string; bg: string }> = {
  ok: { fg: '#046c4e', bg: '#d9f7ea' },
  danger: { fg: '#a81919', bg: '#fde4e4' },
  warn: { fg: colors.warn, bg: '#fdf0cc' },
  neutral: { fg: colors.muted, bg: '#e8ebee' },
  primary: { fg: colors.ink, bg: colors.primarySoft },
};

/**
 * Switches the colourway. Call before the screens that use it render: `colors` is read at render time,
 * so only the neutral colours may go into a StyleSheet.
 */
export function applyPalette(role: 'student' | 'parent' | 'teacher' | 'admin' | 'staff' | null) {
  Object.assign(colors, role === 'student' || role === 'parent' ? family : staff);
  Object.assign(tones.primary, { fg: colors.ink, bg: colors.primarySoft });
}

export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24 };
export const radius = { sm: 14, md: 16, lg: 24, pill: 999 };
export const fonts = { regular: 'Inter_400Regular', medium: 'Inter_500Medium', semibold: 'Inter_600SemiBold', bold: 'Inter_700Bold' };
