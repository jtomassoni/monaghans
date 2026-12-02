import {
  getCompanyTimezoneDateString,
  parseCompanyTimezoneDate,
  parseDateTimeLocalAsCompanyTimezone,
} from '@/lib/timezone';

const DEFAULT_TIMEZONE = 'America/Denver';

export function addDateStringDays(dateStr: string, days: number): string {
  const [year, month, day] = dateStr.split('-').map(Number);
  const next = new Date(Date.UTC(year, month - 1, day + days));
  return ymd(next.getUTCFullYear(), next.getUTCMonth() + 1, next.getUTCDate());
}

export function eachDateString(startStr: string, endStr: string): string[] {
  const dates: string[] = [];
  let cursor = startStr;
  while (cursor <= endStr) {
    dates.push(cursor);
    cursor = addDateStringDays(cursor, 1);
    if (dates.length > 400) break;
  }
  return dates;
}

export function companyWeekDateStrings(anchor: Date, timezone = DEFAULT_TIMEZONE): string[] {
  const anchorStr = getCompanyTimezoneDateString(anchor, timezone);
  const start = addDateStringDays(anchorStr, -weekdayIndex(anchorStr));
  return Array.from({ length: 7 }, (_, index) => addDateStringDays(start, index));
}

export function companyMonthGridDateStrings(anchor: Date, timezone = DEFAULT_TIMEZONE): string[] {
  const anchorStr = getCompanyTimezoneDateString(anchor, timezone);
  const [year, month] = anchorStr.split('-');
  const first = `${year}-${month}-01`;
  const gridStart = addDateStringDays(first, -weekdayIndex(first));
  return Array.from({ length: 42 }, (_, index) => addDateStringDays(gridStart, index));
}

export function companyDayInstant(dateStr: string, timezone = DEFAULT_TIMEZONE): Date {
  return parseCompanyTimezoneDate(dateStr, timezone);
}

export function companyDayEnd(dateStr: string, timezone = DEFAULT_TIMEZONE): Date {
  return parseDateTimeLocalAsCompanyTimezone(`${dateStr}T23:59`, timezone);
}

export function formatDateString(dateStr: string, options: Intl.DateTimeFormatOptions): string {
  const [year, month, day] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day, 12)).toLocaleDateString('en-US', {
    ...options,
    timeZone: 'UTC',
  });
}

export function companyDayLabel(dateStr: string): { weekdayShort: string; weekdayLong: string; day: string } {
  const [year, month, day] = dateStr.split('-').map(Number);
  const noon = new Date(Date.UTC(year, month - 1, day, 12));
  return {
    weekdayShort: noon.toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' }),
    weekdayLong: noon.toLocaleDateString('en-US', { weekday: 'long', timeZone: 'UTC' }),
    day: String(day),
  };
}

export function companyClock(
  date: Date,
  timezone = DEFAULT_TIMEZONE
): { hour: number; minute: number; label: string } {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  let hour = Number(parts.find((part) => part.type === 'hour')?.value ?? 0);
  if (hour === 24) hour = 0;
  const minute = Number(parts.find((part) => part.type === 'minute')?.value ?? 0);
  const label = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    hour: 'numeric',
    minute: '2-digit',
  }).format(date);
  return { hour, minute, label };
}

function weekdayIndex(dateStr: string): number {
  const [year, month, day] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day, 12)).getUTCDay();
}

function ymd(year: number, month: number, day: number): string {
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}
