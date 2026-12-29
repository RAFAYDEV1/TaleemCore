import { ur } from './ur.ts';

export type Language = 'en' | 'ur';
let language: Language = 'en';
export const getLanguage = () => language;
export const setLanguage = (next: Language) => { language = next; };
export const isRtl = () => language === 'ur';

// Server messages arrive with their numbers already filled in, so they are matched back to these.
const SERVER_PATTERNS = ['You are {away} m from school. Check in from within {radius} m.', 'Today is already marked as {status}. Ask your school admin.', 'Request failed ({code})'];
const matchers = SERVER_PATTERNS.map((key) => [key, new RegExp(`^${key.replace(/[.()]/g, '\\$&').replace(/\{(\w+)\}/g, '(?<$1>.+?)')}$`)] as const);

/** The English phrase is the key; anything without an Urdu entry (names, school data) stays as it is. */
export function tr(text: string, vars?: Record<string, unknown>): string {
  let template = text;
  let values = vars;
  if (language === 'ur') {
    if (ur[text]) template = ur[text];
    else {
      for (const [key, pattern] of matchers) {
        const found = pattern.exec(text)?.groups;
        if (!found) continue;
        template = ur[key];
        values = Object.fromEntries(Object.entries(found).map(([k, v]) => [k, ur[v] ?? v]));
        break;
      }
    }
  }
  return template.replace(/\{(\w+)\}/g, (hole, name) => (values?.[name] != null ? String(values[name]) : hole));
}
