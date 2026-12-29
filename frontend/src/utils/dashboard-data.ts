import type { Dashboard } from "@/src/api";

const DASHBOARD_NUMBER_KEYS: (keyof Dashboard)[] = [
  "today_pattis",
  "today_bags",
  "today_farmer_payout",
  "today_gross",
  "today_lots",
  "today_pending",
  "total_farmers",
  "total_vendors",
];

/** True only when every dashboard figure is a finite number. Invalid payloads must not render as zero. */
export function isDashboardPayload(value: unknown): value is Dashboard {
  if (!value || typeof value !== "object") return false;
  const row = value as Record<string, unknown>;
  return DASHBOARD_NUMBER_KEYS.every((key) => typeof row[key] === "number" && Number.isFinite(row[key] as number));
}

export function dashboardCacheKey(shopId: string): string {
  return `lm.dashboard.cache.${shopId}`;
}
