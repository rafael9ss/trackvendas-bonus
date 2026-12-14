export type PeriodKey = "today" | "yesterday" | "3d" | "7d" | "30d" | "custom";

export interface DateRange {
  key: PeriodKey;
  label: string;
  start: string;
  end: string;
}

const labels: Record<Exclude<PeriodKey, "custom">, string> = {
  today: "Hoje",
  yesterday: "Ontem",
  "3d": "Últimos 3 dias",
  "7d": "Últimos 7 dias",
  "30d": "Últimos 30 dias",
};

function dateKey(date: Date) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(date);
}

function shiftDays(date: Date, amount: number) {
  const next = new Date(date);
  next.setDate(next.getDate() + amount);
  return next;
}

export function getDateRange(key: Exclude<PeriodKey, "custom">, now = new Date()): DateRange {
  const end = key === "yesterday" ? shiftDays(now, -1) : now;
  const days = key === "today" || key === "yesterday" ? 1 : Number(key.replace("d", ""));
  const start = shiftDays(end, -(days - 1));
  return { key, label: labels[key], start: dateKey(start), end: dateKey(end) };
}

export function makeCustomDateRange(start: string, end: string): DateRange {
  const safeStart = start || getDateRange("7d").start;
  const safeEnd = end || getDateRange("today").end;
  return { key: "custom", label: safeStart === safeEnd ? safeStart : `${safeStart} → ${safeEnd}`, start: safeStart <= safeEnd ? safeStart : safeEnd, end: safeStart <= safeEnd ? safeEnd : safeStart };
}

export function dateKeyFromTimestamp(value: string) {
  return dateKey(new Date(value));
}

export function isInDateRange(value: string, range: DateRange) {
  const key = /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : dateKeyFromTimestamp(value);
  return key >= range.start && key <= range.end;
}
