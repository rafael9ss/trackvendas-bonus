import { adminClient } from "../_shared/supabase.ts";
import { deliverCapi } from "../_shared/capi.ts";
import { getClientIp, json, options } from "../_shared/http.ts";
import { boundedProperties, overLimit, readJsonObject } from "../_shared/limits.ts";
import { isPublicTrackingEvent } from "../_shared/track-contract.ts";
import { normalizeAttribution } from "../_shared/normalizers.ts";

const capiNames = { page_view: "PageView", view_content: "ViewContent", initiate_checkout: "InitiateCheckout" } as const;

Deno.serve(async (req) => {
  const preflight = options(req);
  if (preflight) return preflight;
  const admin = adminClient();

  if (req.method === "GET") {
    const key = new URL(req.url).searchParams.get("key");
    if (!key) return json({ error: "Chave pública ausente" }, 400);
    const { data: project } = await admin.from("projects").select("id,public_key,tracking_domains,checkout_domains,tracking_start_at").eq("public_key", key).maybeSingle();
    if (!project) return json({ error: "Projeto não encontrado" }, 404);
    const { data: pixel } = await admin.from("integrations").select("status,config").eq("project_id", project.id).eq("kind", "pixel").maybeSingle();
    const config = (pixel?.config ?? {}) as Record<string, unknown>;
    const pixelIds = Array.isArray(config.pixel_ids) ? config.pixel_ids.filter((item): item is string => typeof item === "string") : (config.pixel_id ? [String(config.pixel_id)] : []);
    return json({
      key: project.public_key,
      trackingDomains: project.tracking_domains,
      checkoutDomains: project.checkout_domains,
      trackingStartAt: project.tracking_start_at,
      pixelId: pixel?.status === "connected" ? pixelIds[0] : undefined,
      pixelIds: pixel?.status === "connected" ? pixelIds : [],
      retentionDays: 30,
    }, 200, { "Cache-Control": "public, max-age=300" });
  }

  if (req.method !== "POST") return json({ error: "Método não permitido" }, 405);
  const body = await readJsonObject(req, 32_000);
  if (!body) return json({ error: "JSON inválido" }, 400);
  const key = typeof body.key === "string" ? body.key : "";
  const eventName = typeof body.event_name === "string" ? body.event_name : "";
  const eventId = typeof body.event_id === "string" ? body.event_id.slice(0, 160) : "";
  const sessionId = typeof body.session_id === "string" ? body.session_id.slice(0, 160) : "";
  if (!key || !eventId || !sessionId || !isPublicTrackingEvent(eventName)) return json({ error: "Evento incompleto" }, 400);
  if (overLimit(`s:${sessionId}`, 120) || overLimit(`ip:${getClientIp(req) ?? "?"}`, 3000)) return json({ error: "Muitos eventos em pouco tempo" }, 429);

  const { data: project } = await admin.from("projects").select("id,currency,tracking_domains,tracking_start_at").eq("public_key", key).maybeSingle();
  if (!project) return json({ error: "Projeto não encontrado" }, 404);
  if (new Date() < new Date(project.tracking_start_at)) return json({ ok: true, ignored: "before_tracking_start" }, 202);
  if (!Array.isArray(project.tracking_domains) || project.tracking_domains.length === 0) return json({ error: "Configure ao menos um domínio de rastreamento antes de enviar eventos" }, 403);
  if (!originAllowed(req, project.tracking_domains)) return json({ error: "Origem não autorizada" }, 403);

  const eventTime = validIso(body.event_time) ?? new Date().toISOString();
  const page = asRecord(body.page);
  const attribution = asRecord(body.attribution);
  const first = asRecord(attribution.first);
  const last = asRecord(attribution.last);
  const properties: Record<string, unknown> = { ...boundedProperties(asRecord(body.properties)), ...(eventName === "page_view" && /^tvh[0-9a-f]{24}$/.test(eventId)
    ? { checkout_attribution: normalizeAttribution(last), checkout_touch_at: validIso(last.occurred_at) ?? eventTime } : {}) };
  const { data: event, error } = await admin.from("tracking_events").upsert({
    project_id: project.id, event_id: eventId, session_id: sessionId, event_name: eventName, event_time: eventTime,
    page_url: string(page.url), page_title: string(page.title), properties,
  }, { onConflict: "project_id,event_id", ignoreDuplicates: true }).select("id").maybeSingle();
  if (error) return json({ error: "Falha ao registrar evento" }, 500);

  try { await Promise.all([
    saveTouch(admin, project.id, sessionId, "first", first, true, req),
    saveTouch(admin, project.id, sessionId, "last", last, false, req),
  ]); } catch { return json({ error: "Falha ao registrar a origem da visita" }, 500); }
  if (!event) return json({ ok: true, duplicate: true }, 200);

  const user = asRecord(body.user);
  const capi = await deliverCapi({
    admin, projectId: project.id, trackingEventId: event.id, eventId, eventName: capiNames[eventName as keyof typeof capiNames], eventTime,
    sourceUrl: string(page.url), fbc: string(user.fbc ?? last.fbc), fbp: string(user.fbp ?? last.fbp), clientIp: getClientIp(req),
    userAgent: req.headers.get("user-agent") ?? undefined, valueCents: number(properties.value_cents), currency: project.currency,
    contentName: string(properties.content_name), externalId: string(properties.order_id),
  });
  await admin.from("event_logs").insert({
    project_id: project.id, source: "tracker", event: capiNames[eventName as keyof typeof capiNames], status: capi && "ok" in capi && capi.ok ? "success" : "processing",
    page: string(page.title), external_id: eventId,
  });
  return json({ ok: true, duplicate: false }, 202);
});

function asRecord(value: unknown): Record<string, unknown> { return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {}; }
function string(value: unknown) { return typeof value === "string" && value ? value.slice(0, 2048) : undefined; }
function number(value: unknown) { return typeof value === "number" && Number.isFinite(value) ? Math.round(value) : undefined; }
function validIso(value: unknown) { if (typeof value !== "string") return undefined; const parsed = new Date(value); return Number.isNaN(parsed.getTime()) ? undefined : parsed.toISOString(); }

function originAllowed(req: Request, domains: string[]) {
  if (!domains?.length) return true;
  const origin = req.headers.get("origin");
  if (!origin) return false;
  try {
    const hostname = new URL(origin).hostname.toLowerCase();
    return domains.some((domain) => hostname === domain.toLowerCase() || hostname.endsWith(`.${domain.toLowerCase()}`));
  } catch { return false; }
}

async function saveTouch(admin: ReturnType<typeof adminClient>, projectId: string, sessionId: string, type: "first" | "last", value: Record<string, unknown>, first: boolean, req: Request) {
  if (!Object.keys(value).length) return;
  const attributed = normalizeAttribution(value);
  const row = {
    project_id: projectId, session_id: sessionId, touch_type: type, occurred_at: validIso(value.occurred_at) ?? new Date().toISOString(),
    landing_url: string(value.landing_url), referrer: string(value.referrer), ...attributed,
    client_ip: getClientIp(req), client_user_agent: req.headers.get("user-agent")?.slice(0, 1024) ?? undefined,
    expires_at: new Date(Date.now() + 30 * 86_400_000).toISOString(),
  };
  const { error } = await admin.from("attribution_touches").upsert(row, { onConflict: "project_id,session_id,touch_type", ignoreDuplicates: first });
  if (error) throw error;
}
