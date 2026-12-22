import type { IconName } from './ui';

const ICONS: Record<string, IconName> = { fee_alert: 'wallet-outline', attendance_alert: 'calendar-outline', exam_alert: 'school-outline', approval_alert: 'document-text-outline' };

export const noticeIcon = (category: string): IconName => ICONS[category] ?? 'megaphone-outline';
