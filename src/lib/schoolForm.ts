/** First letter of each word upper case; the rest stays as typed, so "ARK" and "DHA" survive. */
export const capitalizeWords = (v: string) => v.replace(/(^|[\s(-])\p{Ll}/gu, (m) => m.toUpperCase());

/** Pakistani number: 03001234567 or 04235000000 (10-11 digits), or the same with +92 for the leading 0. */
export const PHONE_PATTERN = '0[0-9]{9,10}|\\+92[0-9]{9,10}';
export const isPhone = (v: string) => new RegExp(`^(${PHONE_PATTERN})$`).test(v);

/** Drops spaces, dashes and letters as they are typed or pasted, and stops at the longest valid length. */
export const cleanPhone = (v: string) => {
  const s = v.replace(/(?!^\+)\D/g, '');
  return s.slice(0, s.startsWith('+') ? 13 : 11);
};

/** NADRA B-Form: 13 digits shown as 35202-1234567-1. */
export const formatBForm = (v: string) => {
  const d = v.replace(/\D/g, '').slice(0, 13);
  return [d.slice(0, 5), d.slice(5, 12), d.slice(12)].filter(Boolean).join('-');
};
export const BFORM_PATTERN = '[0-9]{5}-[0-9]{7}-[0-9]';

export const PHONE_INPUT = { type: 'tel', inputMode: 'tel', pattern: PHONE_PATTERN, title: 'For example 03001234567 or +923001234567', placeholder: '03001234567' } as const;
export const BFORM_INPUT = { inputMode: 'numeric', pattern: BFORM_PATTERN, title: '13 digits, for example 35202-1234567-1', placeholder: '35202-1234567-1' } as const;
