import { DateTime } from "luxon";
import { ValidationError } from "@learning/shared";

export function assertValidTimezone(timezone: string) {
  if (!DateTime.now().setZone(timezone).isValid) throw new ValidationError("Invalid IANA timezone", { timezone });
}

export function renewalDateToUtc(localDate: string, timezone: string, localTime = "09:00"): Date {
  assertValidTimezone(timezone);
  const [hour, minute] = localTime.split(":").map(Number);
  const dt = DateTime.fromISO(localDate, { zone: timezone }).set({ hour: hour ?? 9, minute: minute ?? 0, second: 0, millisecond: 0 });
  if (!dt.isValid) throw new ValidationError("Invalid local renewal date", { localDate, timezone });
  return dt.toUTC().toJSDate();
}

export function reminderFireTimeUtc(localDate: string, timezone: string, daysBefore: number, localTime = "09:00"): Date {
  const renewal = DateTime.fromJSDate(renewalDateToUtc(localDate, timezone, localTime), { zone: "utc" }).setZone(timezone);
  return renewal.minus({ days: daysBefore }).toUTC().toJSDate();
}

export function nextRenewalLocalDate(currentLocalDate: string, cadence: "WEEKLY" | "MONTHLY" | "QUARTERLY" | "YEARLY", timezone: string): string {
  assertValidTimezone(timezone);
  const current = DateTime.fromISO(currentLocalDate, { zone: timezone });
  const next = cadence === "WEEKLY"
    ? current.plus({ weeks: 1 })
    : cadence === "MONTHLY"
      ? current.plus({ months: 1 })
      : cadence === "QUARTERLY"
        ? current.plus({ months: 3 })
        : current.plus({ years: 1 });
  return next.toISODate()!;
}
