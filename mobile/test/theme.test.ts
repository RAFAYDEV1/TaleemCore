import assert from 'node:assert/strict';
import test from 'node:test';
import { formatDate, formatTime, toIsoDate, fromIsoDate, isEmail } from '../src/format';
import { colors, tones } from '../src/theme';

const luminance = (hex: string) => {
  const full = hex.length === 4 ? hex.replace(/[0-9a-f]/gi, '$&$&') : hex;
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(full.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

test('every text colour is readable on its background (WCAG AA)', () => {
  const pairs: [string, string][] = [
    [colors.text, colors.bg], [colors.muted, colors.bg], [colors.muted, colors.card], [colors.primary, colors.card],
    [colors.onPrimary, colors.primary], ['#ffffff', colors.primary], ['#ffffff', colors.danger], ['#ffffff', colors.ok],
    ...Object.values(tones).map((t): [string, string] => [t.fg, t.bg]),
  ];
  for (const [fg, bg] of pairs) assert.ok(contrast(fg, bg) >= 4.5, `${fg} on ${bg}: ${contrast(fg, bg).toFixed(2)}`);
});

test('dates read naturally and survive a round trip in local time', () => {
  assert.equal(formatDate('2027-01-05'), '5 Jan 2027');
  // Timestamps are UTC and shown on the Pakistan calendar: midnight there is 19:00 UTC the day before.
  assert.equal(formatDate('2027-01-05T18:59:59.000Z'), '5 Jan 2027');
  assert.equal(formatDate('2027-01-05T19:00:00.000Z'), '6 Jan 2027');
  assert.equal(formatDate(null), '—');
  assert.equal(formatDate('soon'), 'soon');
  assert.equal(toIsoDate(fromIsoDate('2027-03-09')), '2027-03-09');
  assert.equal(formatTime(new Date(2027, 0, 5, 0, 7).getTime()), '12:07 am');
  assert.equal(formatTime(new Date(2027, 0, 5, 14, 30).getTime()), '2:30 pm');
});

test('email check accepts addresses and rejects fragments', () => {
  assert.ok(isEmail(' a.b@school.edu.pk '));
  assert.ok(!isEmail('a.b@school'));
});
