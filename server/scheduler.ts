import { sendUserMessage } from "./turns";
import { getDueSchedules, listSchedules, saveSchedule, touchSchedule, getSchedule, removeSchedule } from "./store";

const RUN_INTERVAL_MS = 30_000; // check for due schedules every 30 seconds

export { RUN_INTERVAL_MS };

let timer: NodeJS.Timeout | null = null;
let running = false;

/* ------------------------------------------------------------------ */
/* Minimal 5-field cron expression (minute hour day month weekday)    */
/* Supports: star, slash-N, N, N-M, N,M                               */
/* ------------------------------------------------------------------ */

const FIELD_RANGES: Record<string, { min: number; max: number }> = {
  minute: { min: 0, max: 59 },
  hour: { min: 0, max: 23 },
  "day of month": { min: 1, max: 31 },
  month: { min: 1, max: 12 },
  "day of week": { min: 0, max: 7 } // 0 and 7 are Sunday
};

function parseField(raw: string, min: number, max: number): Set<number> | null {
  const values = new Set<number>();
  for (const part of raw.split(",")) {
    const range = part.split("/");
    const base = range[0];
    const step = range.length > 1 ? Number(range[1]) : 1;
    if (!Number.isFinite(step) || step < 1) return null;

    let start: number;
    let end: number;
    if (base === "*") {
      start = min;
      end = max;
    } else if (base.includes("-")) {
      const [lo, hi] = base.split("-").map(Number);
      if (!Number.isFinite(lo) || !Number.isFinite(hi)) return null;
      start = lo;
      end = hi;
    } else {
      const n = Number(base);
      if (!Number.isFinite(n)) return null;
      start = n;
      end = n;
    }
    if (start < min || end > max || start > end) return null;
    for (let v = start; v <= end; v += step) values.add(v);
  }
  return values.size > 0 ? values : null;
}

function parseCron(cron: string): Array<Set<number>> | null {
  const fields = cron.trim().split(/\s+/);
  if (fields.length !== 5) return null;
  const dayMax = FIELD_RANGES["day of month"].max;
  const parsed = [
    parseField(fields[0], FIELD_RANGES.minute.min, FIELD_RANGES.minute.max),
    parseField(fields[1], FIELD_RANGES.hour.min, FIELD_RANGES.hour.max),
    parseField(fields[2], FIELD_RANGES["day of month"].min, dayMax),
    parseField(fields[3], FIELD_RANGES.month.min, FIELD_RANGES.month.max),
    parseField(fields[4], FIELD_RANGES["day of week"].min, FIELD_RANGES["day of week"].max)
  ];
  if (parsed.some((item) => item === null)) return null;
  return parsed as Array<Set<number>>;
}

function fieldMatches(values: Set<number>, value: number): boolean {
  if (values.has(value)) return true;
  // Day of week: 7 is treated as 0 (Sunday).
  if (value === 0 && values.has(7)) return true;
  return false;
}

export function nextCronTime(cron: string, from: Date): Date | null {
  const parsed = parseCron(cron);
  if (!parsed) return null;

  const [minutes, hours, daysOfMonth, months, daysOfWeek] = parsed;

  const candidate = new Date(from.getTime());
  candidate.setMilliseconds(0);
  candidate.setSeconds(0);
  candidate.setMinutes(candidate.getMinutes() + 1); // start from the next minute

  const limit = new Date(from.getTime());
  limit.setFullYear(limit.getFullYear() + 1); // search within one year

  while (candidate <= limit) {
    const month = candidate.getMonth() + 1; // getMonth is 0-based
    const dayOfMonth = candidate.getDate();
    const hour = candidate.getHours();
    const minute = candidate.getMinutes();
    const dayOfWeek = candidate.getDay(); // 0 = Sunday

    if (
      fieldMatches(months, month) &&
      fieldMatches(daysOfMonth, dayOfMonth) &&
      fieldMatches(daysOfWeek, dayOfWeek) &&
      fieldMatches(hours, hour) &&
      fieldMatches(minutes, minute)
    ) {
      return candidate;
    }
    candidate.setMinutes(candidate.getMinutes() + 1);
  }
  return null;
}

/* ------------------------------------------------------------------ */
/* Scheduler                                                          */
/* ------------------------------------------------------------------ */

export function startScheduler(): void {
  if (timer) return;
  running = true;

  const tick = async () => {
    if (!running) return;
    try {
      const due = getDueSchedules();
      for (const schedule of due) {
        try {
          sendUserMessage(schedule.conversationId, schedule.prompt);
        } catch (error) {
          console.error(`[krl-bots] schedule "${schedule.name}" failed:`, error);
        }
        const next = nextCronTime(schedule.cron, new Date(Date.now()));
        touchSchedule(
          schedule.id,
          next ? next.getTime() : Date.now() + RUN_INTERVAL_MS,
          Date.now()
        );
      }
    } catch (error) {
      console.error("[krl-bots] scheduler tick failed:", error);
    }
  };

  tick();
  timer = setInterval(tick, RUN_INTERVAL_MS);
  timer.unref?.();
}

export function stopScheduler(): void {
  running = false;
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
}

export function isSchedulerRunning(): boolean {
  return running;
}

export { listSchedules, getSchedule, saveSchedule, removeSchedule, touchSchedule };
