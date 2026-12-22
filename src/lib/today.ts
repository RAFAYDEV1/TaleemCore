// Schools run on Pakistan time; the server (Vercel) runs on UTC, so never use the machine's clock zone.
const TZ = 'Asia/Karachi';

/** YYYY-MM-DD in Pakistan, optionally some days from today. */
export const todayPK = (offsetDays = 0) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date(Date.now() + offsetDays * 86_400_000));

/** First day of the current month in Pakistan. */
export const monthStartPK = () => `${todayPK().slice(0, 7)}-01`;

/** HH:mm (24h) in Pakistan. */
export const timePK = () =>
  new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date());
