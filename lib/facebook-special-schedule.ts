export const FACEBOOK_SPECIAL_CHECK_HOURS = [6, 10, 12] as const;

export function companyHour(now: Date, timezone: string): number {
  const hour = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    hour: 'numeric',
    hourCycle: 'h23',
  }).format(now);
  const value = Number(hour);
  return value === 24 ? 0 : value;
}

export function isFacebookSpecialCheckTime(now: Date, timezone: string): boolean {
  return (FACEBOOK_SPECIAL_CHECK_HOURS as readonly number[]).includes(companyHour(now, timezone));
}

export function normalizeFootballKickoff(value: string | null | undefined): string | null {
  const match = (value || '').trim().match(/^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})$/);
  if (!match) return null;
  const hour = Number(match[2]);
  const minute = Number(match[3]);
  if (!Number.isFinite(hour) || !Number.isFinite(minute)) return null;
  const minutes = hour * 60 + minute;
  const slots = [
    { time: '11:00', minutes: 11 * 60 },
    { time: '14:00', minutes: 14 * 60 },
    { time: '18:00', minutes: 18 * 60 },
  ];
  const nearest = slots.reduce((best, slot) =>
    Math.abs(slot.minutes - minutes) < Math.abs(best.minutes - minutes) ? slot : best
  );
  return `${match[1]}T${nearest.time}`;
}
