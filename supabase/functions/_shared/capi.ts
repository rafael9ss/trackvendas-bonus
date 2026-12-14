import type { SupabaseClient } from "npm:@supabase/supabase-js@2.112.4";
import { getIntegrationSecret } from "./integration-secrets.ts";
import { sha256 } from "./crypto.ts";

interface CapiInput {
  admin: SupabaseClient;
  projectId: string;
  eventId: string;
  eventName: "PageView" | "ViewContent" | "InitiateCheckout" | "Purchase";
  eventTime: string;
  sourceUrl?: string;
  orderId?: string;
  trackingEventId?: string;
  emailHash?: string;
  phoneHash?: string;
  fbc?: string;
  fbp?: string;
  clientIp?: string;
  userAgent?: string;
  valueCents?: number;
  valueAmount?: number;
  currency?: string;
  contentName?: string;
  externalId?: string;
  /** Already-hashed stable buyer id (orders.buyer_hash), sent as user_data.external_id. */
  buyerHash?: string;
  /** ISO 3166-1 alpha-2 buyer country; hashed before sending. */
  countryCode?: string;
  force?: boolean;
}

export async function deliverCapi(input: CapiInput) {
  const claim = await claimDelivery(input);
  if (!claim.claimed) return { skipped: true, reason: claim.reason ?? "delivery_in_progress" };

  const { data: integration } = await input.admin.from("integrations")
    .select("id,status,secret_ref,config")
    .eq("project_id", input.projectId)
    .eq("kind", "pixel")
    .maybeSingle();
  const config = (integration?.config ?? {}) as Record<string, unknown>;
  const rawSecret = await getIntegrationSecret(input.admin, input.projectId, "pixel").catch(() => undefined);
  const secrets = parseSecrets(rawSecret, String(config.pixel_id ?? ""));
  const legacyToken = rawSecret && !rawSecret.trim().startsWith("{") ? rawSecret : undefined;
  const configuredPixels = Array.isArray(config.pixels) ? config.pixels.filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object")) : [];
  const targets = (configuredPixels.length ? configuredPixels.filter((pixel) => pixel.status !== "paused") : [{ id: String(config.dataset_id ?? config.pixel_id ?? ""), status: "active" }])
    .map((pixel) => ({ datasetId: String(pixel.id ?? ""), token: secrets[String(pixel.id ?? "")] ?? legacyToken }))
    .filter((target) => target.datasetId && target.token);
  const attempts = claim.attempts;

  if (integration?.status !== "connected" || !targets.length) {
    const message = "Pixel/CAPI não configurado ou credencial indisponível";
    await markFailed(input, 0, { error: message }, attempts);
    return { skipped: true, reason: message };
  }

  const userData = Object.fromEntries(Object.entries({
    em: input.emailHash ? [input.emailHash] : undefined,
    ph: input.phoneHash ? [input.phoneHash] : undefined,
    fbc: normalizeFbc(input.fbc, input.eventTime),
    fbp: input.fbp,
    client_ip_address: input.clientIp,
    client_user_agent: input.userAgent,
    external_id: input.buyerHash ? [input.buyerHash] : undefined,
    country: input.countryCode ? [await sha256(input.countryCode)] : undefined,
  }).filter(([, value]) => value !== undefined && value !== ""));
  const customData = Object.fromEntries(Object.entries({
    currency: input.currency ?? "BRL",
    value: input.valueAmount ?? (input.valueCents === undefined ? undefined : input.valueCents / 100),
    content_name: input.contentName,
    order_id: input.externalId,
  }).filter(([, value]) => value !== undefined));
  const graphVersion = String(config.graph_version ?? Deno.env.get("META_GRAPH_VERSION") ?? "v25.0");
  const body: Record<string, unknown> = {
    data: [{
      event_name: input.eventName,
      event_time: Math.floor(new Date(input.eventTime).getTime() / 1000),
      event_id: input.eventId,
      action_source: "website",
      event_source_url: input.sourceUrl,
      user_data: userData,
      custom_data: customData,
    }],
  };
  if (config.test_event_code) body.test_event_code = config.test_event_code;

  try {
    const responses = await Promise.all(targets.map(async (target) => {
      const response = await fetch(`https://graph.facebook.com/${graphVersion}/${encodeURIComponent(target.datasetId)}/events?access_token=${encodeURIComponent(target.token as string)}`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
      });
      const responseBody = await response.json().catch(() => ({ message: "Resposta não JSON" }));
      return { response, responseBody, datasetId: target.datasetId };
    }));
    const failed = responses.find((item) => !item.response.ok);
    if (failed) {
      await markFailed(input, failed.response.status, { pixel_id: failed.datasetId, response: failed.responseBody }, attempts);
      return { ok: false, status: failed.response.status, body: failed.responseBody };
    }
    const responseBody = responses.map((item) => ({ pixel_id: item.datasetId, ...(isRecord(item.responseBody) ? item.responseBody : {}) }));
    await input.admin.from("capi_deliveries").update({ status: "success", response_code: 200, response_body: responseBody, delivered_at: new Date().toISOString(), next_attempt_at: null })
      .eq("project_id", input.projectId).eq("event_id", input.eventId).eq("event_name", input.eventName);
    return { ok: true, status: 200, body: responseBody };
  } catch (error) {
    await markFailed(input, 0, { error: error instanceof Error ? error.message : String(error) }, attempts);
    return { ok: false, status: 0 };
  }
}

type DeliveryClaim = { claimed: boolean; attempts: number; reason?: string };

async function claimDelivery(input: CapiInput): Promise<DeliveryClaim> {
  const { data, error } = await input.admin.rpc("claim_capi_delivery", {
    p_project_id: input.projectId,
    p_order_id: input.orderId ?? null,
    p_tracking_event_id: input.trackingEventId ?? null,
    p_event_id: input.eventId,
    p_event_name: input.eventName,
    p_force: input.force === true,
  });
  if (!error) {
    const row = Array.isArray(data) ? data[0] : data;
    return { claimed: row?.claimed === true, attempts: Number(row?.attempts ?? 0), reason: row?.reason ?? undefined };
  }

  // Compatibility fallback for projects that have not applied the hardening migration yet.
  const { data: previous } = await input.admin.from("capi_deliveries").select("status,attempts,next_attempt_at").eq("project_id", input.projectId).eq("event_id", input.eventId).eq("event_name", input.eventName).maybeSingle();
  if (previous?.status === "success") return { claimed: false, attempts: Number(previous.attempts ?? 0), reason: "already_delivered" };
  if (previous?.status === "processing" && !input.force) return { claimed: false, attempts: Number(previous.attempts ?? 0), reason: "delivery_in_progress" };
  if (!input.force && previous?.next_attempt_at && (previous.next_attempt_at === "infinity" || new Date(previous.next_attempt_at).getTime() > Date.now())) return { claimed: false, attempts: Number(previous.attempts ?? 0), reason: "retry_scheduled" };
  const attempts = Number(previous?.attempts ?? 0) + 1;
  const { error: upsertError } = await input.admin.from("capi_deliveries").upsert({ project_id: input.projectId, order_id: input.orderId, tracking_event_id: input.trackingEventId, event_id: input.eventId, event_name: input.eventName, status: "processing", attempts, next_attempt_at: null }, { onConflict: "project_id,event_id,event_name" });
  if (upsertError) throw upsertError;
  return { claimed: true, attempts };
}

async function markFailed(input: CapiInput, responseCode: number, responseBody: unknown, attempts: number) {
  const delayMinutes = Math.min(60, 2 ** Math.min(attempts, 6));
  // Meta rejects events older than 7 days for good (subcode 2804003); retrying them every hour only adds noise.
  const permanent = JSON.stringify(responseBody ?? "").includes("2804003");
  await input.admin.from("capi_deliveries").update({
    status: "failed", response_code: responseCode, response_body: responseBody,
    next_attempt_at: permanent ? "infinity" : new Date(Date.now() + delayMinutes * 60_000).toISOString(),
  }).eq("project_id", input.projectId).eq("event_id", input.eventId).eq("event_name", input.eventName);
}

/** Meta expects fb.1.<creation ms>.<fbclid>; checkouts sometimes hand back the bare fbclid or an empty string. */
function normalizeFbc(value: string | undefined, eventTime: string) {
  const fbc = value?.trim();
  const createdAt = new Date(eventTime).getTime();
  if (!fbc) return undefined;
  if (/^fb\.\d\.\d+\..+/.test(fbc)) return fbc;
  return Number.isFinite(createdAt) ? `fb.1.${createdAt}.${fbc}` : undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> { return typeof value === "object" && value !== null && !Array.isArray(value); }
function parseSecrets(rawSecret: string | undefined, legacyId: string) {
  if (!rawSecret) return {} as Record<string, string>;
  try {
    const parsed = JSON.parse(rawSecret);
    if (isRecord(parsed)) return Object.fromEntries(Object.entries(parsed).filter(([, value]) => typeof value === "string")) as Record<string, string>;
  } catch { /* credencial legada em texto puro */ }
  return legacyId ? { [legacyId]: rawSecret } : {};
}
