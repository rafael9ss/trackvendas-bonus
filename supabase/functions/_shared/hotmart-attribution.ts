import { normalizeAttribution } from "./normalizers.ts";

type Obj = Record<string, unknown>;
const object = (value: unknown): Obj => value && typeof value === "object" && !Array.isArray(value) ? value as Obj : {};
const codePattern = /^tvh[0-9a-f]{24}$/;
const retentionMs = 30 * 86_400_000;

// The official Hotmart bridge is xcod in the checkout URL -> purchase.origin.xcod.
// Accept documented SCK and xcode aliases only when they carry our own namespace.
export function hotmartAttributionCode(payload: unknown): string | undefined {
  const data = object(object(payload).data);
  const origin = object(object(data.purchase).origin);
  return [origin.xcod, origin.xcode, origin.sck].find((value): value is string => typeof value === "string" && codePattern.test(value));
}

export function resolveHotmartAttribution(
  original: Record<string, string | undefined>,
  event: Obj | null,
  context: { projectId: string; code: string; transactionAt: string; now: string },
): { attribution: Record<string, string | undefined>; matched: boolean } {
  const unchanged = { attribution: original, matched: false };
  if (!event || !codePattern.test(context.code) || event.project_id !== context.projectId
    || event.event_id !== context.code || event.event_name !== "page_view") return unchanged;
  const purchaseTime = Date.parse(context.transactionAt);
  const eventTime = Date.parse(String(event.event_time));
  const expiresAt = Date.parse(String(event.expires_at));
  const now = Date.parse(context.now);
  const properties = object(event.properties);
  const touchTime = Date.parse(String(properties.checkout_touch_at));
  if (![purchaseTime, eventTime, expiresAt, now, touchTime].every(Number.isFinite)
    || eventTime > purchaseTime || purchaseTime - eventTime > retentionMs || expiresAt <= now
    || touchTime > eventTime || purchaseTime - touchTime > retentionMs) return unchanged;
  const saved = normalizeAttribution(object(properties.checkout_attribution));
  if (!saved.campaign_id && !saved.adset_id && !saved.ad_id && !saved.utm_campaign && !saved.utm_source) return unchanged;
  // An explicit ID from the payment provider must never be combined with a
  // conflicting page visit. Names and click identifiers stay from the provider.
  if ((["campaign_id", "adset_id", "ad_id"] as const).some((key) => original[key] && saved[key] && original[key] !== saved[key])) return unchanged;
  const attribution = { ...original };
  for (const [key, value] of Object.entries(saved)) if (!attribution[key] && value) attribution[key] = value;
  return { attribution, matched: true };
}
