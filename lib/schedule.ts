import { Temporal } from "@js-temporal/polyfill";

export type Settings = {
  name: string; mailing_address: string; timezone: string; window_start: number; window_end: number; sending_days: number[];
};

function local(value: Date, zone: string) {
  return Temporal.Instant.fromEpochMilliseconds(value.getTime()).toZonedDateTimeISO(zone);
}

export function calendarDays(value: Date, days: number, zone: string) {
  return new Date(local(value, zone).add({ days }).epochMilliseconds);
}

export function localDay(value: Date, zone: string) {
  return local(value, zone).toPlainDate().toString();
}

export function nextWindow(value: Date, settings: Settings, skipDay = false) {
  const { timezone, window_start: start, window_end: end, sending_days: allowed } = settings;
  const current = local(value, timezone);
  for (let offset = skipDay ? 1 : 0; offset < 9; offset += 1) {
    const date = current.toPlainDate().add({ days: offset });
    if (!allowed.includes(date.dayOfWeek)) continue;
    const startTime = date.toZonedDateTime({
      timeZone: timezone, plainTime: { hour: Math.floor(start / 60), minute: start % 60 },
    });
    const endDate = end === 1440 ? date.add({ days: 1 }) : date;
    const endTime = endDate.toZonedDateTime({
      timeZone: timezone, plainTime: { hour: Math.floor(end / 60) % 24, minute: end % 60 },
    });
    if (current.epochMilliseconds >= endTime.epochMilliseconds) continue;
    return new Date(Math.max(current.epochMilliseconds, startTime.epochMilliseconds));
  }
  throw new Error("No sending window was found.");
}
