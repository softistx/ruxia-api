// Scheduled messages: when one may be sent and how many a member keeps.

export const SCHEDULE_MIN_MS = 60 * 1000;
export const SCHEDULE_MAX_MS = 30 * 24 * 60 * 60 * 1000;
export const SCHEDULED_MAX = 50;
export const scheduleTargets = ["DIRECT", "GROUP"] as const;
export type ScheduleTarget = (typeof scheduleTargets)[number];
export const scheduleStatuses = [
  "PENDING",
  "SENT",
  "FAILED",
  "CANCELLED",
] as const;
export type ScheduleStatus = (typeof scheduleStatuses)[number];

// Whether `sendAt` is at least a minute away and at most thirty days.
export function sendTimeOk(sendAt: Date, now: Date) {
  const delta = sendAt.getTime() - now.getTime();
  return delta >= SCHEDULE_MIN_MS && delta <= SCHEDULE_MAX_MS;
}
