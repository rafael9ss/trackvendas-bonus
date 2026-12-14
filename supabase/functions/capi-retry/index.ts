import { authorizeUserOrInternal } from "../_shared/auth.ts";
import { deliverCapi } from "../_shared/capi.ts";
import { findBrowserContext } from "../_shared/browser-context.ts";
import { json, options } from "../_shared/http.ts";
import { adminClient } from "../_shared/supabase.ts";

Deno.serve(async (req) => {
  const preflight = options(req); if (preflight) return preflight;
  if (req.method !== "POST") return json({ error: "Método não permitido" }, 405);
  const body = await req.json().catch(() => ({})) as Record<string, unknown>;
  const projectId = typeof body.projectId === "string" ? body.projectId : undefined;
  const eventId = typeof body.eventId === "string" ? body.eventId : undefined;
  const admin = adminClient();
  let auth;
  try { auth = await authorizeUserOrInternal(req, admin, projectId); } catch (response) { if (response instanceof Response) return response; throw response; }
  if (!projectId && !auth.internal) return json({ error: "projectId é obrigatório" }, 400);

  let query = admin.from("capi_deliveries").select("*").limit(50);
  if (projectId) query = query.eq("project_id", projectId);
  if (eventId) query = query.eq("event_id", eventId).in("status", ["failed", "processing"]);
  else {
    const now = new Date().toISOString();
    const stale = new Date(Date.now() - 10 * 60_000).toISOString();
    query = query.or(`and(status.eq.failed,next_attempt_at.is.null),and(status.eq.failed,next_attempt_at.lte.${now}),and(status.eq.processing,updated_at.lt.${stale})`);
  }
  const { data: deliveries, error } = await query;
  if (error) return json({ error: error.message }, 500);

  const results = [];
  for (const delivery of deliveries ?? []) {
    if (delivery.order_id) {
      const { data: order } = await admin.from("orders").select("*").eq("id", delivery.order_id).maybeSingle();
      if (!order) continue;
      const eventTime = order.approved_at ?? order.transaction_at;
      const browser = await findBrowserContext(admin, order.project_id, { fbc: order.fbc, fbp: order.fbp, before: eventTime });
      results.push(await deliverCapi({
        admin, projectId: order.project_id, orderId: order.id, eventId: delivery.event_id, eventName: "Purchase",
        eventTime, emailHash: order.email_hash, phoneHash: order.phone_hash,
        clientIp: browser.clientIp, userAgent: browser.userAgent, sourceUrl: browser.sourceUrl,
        fbc: order.fbc || browser.fbc, fbp: order.fbp || browser.fbp, buyerHash: order.buyer_hash, countryCode: order.buyer_country_code, valueAmount: order.native_gross_amount ?? Number(order.gross_cents ?? 0) / 100, currency: order.currency ?? "BRL", contentName: order.product_name, externalId: order.external_id,
        force: Boolean(eventId),
      }));
    } else if (delivery.tracking_event_id) {
      const { data: event } = await admin.from("tracking_events").select("*").eq("id", delivery.tracking_event_id).maybeSingle();
      if (!event) continue;
      const props = (event.properties ?? {}) as Record<string, unknown>;
      const names = { page_view: "PageView", view_content: "ViewContent", initiate_checkout: "InitiateCheckout", purchase: "Purchase" } as const;
      results.push(await deliverCapi({
        admin, projectId: event.project_id, trackingEventId: event.id, eventId: event.event_id, eventName: names[event.event_name as keyof typeof names],
        eventTime: event.event_time, sourceUrl: event.page_url, valueCents: typeof props.value_cents === "number" ? props.value_cents : undefined,
        contentName: typeof props.content_name === "string" ? props.content_name : undefined,
        force: Boolean(eventId),
      }));
    }
  }
  return json({ ok: true, processed: results.length, results });
});
