import { adminClient } from "../_shared/supabase.ts";
import { sha256, stableStringify, timingSafeEqual } from "../_shared/crypto.ts";
import { json, options, safeHeaders } from "../_shared/http.ts";
import { normalizeWebhook, xpagIgnoreReason, type Provider, type SaleStatus } from "../_shared/normalizers.ts";
import { deliverCapi } from "../_shared/capi.ts";
import { findBrowserContext } from "../_shared/browser-context.ts";
import { matchAdByNames } from "../_shared/meta-name-attribution.ts";
import { XPAG_MXN_EXTRA_DEDUCTION_RATE, convertToBrlCents, fetchFiatRateToBrl } from "../_shared/foreign-exchange.ts";
import { resolveWebhookSecret } from "../_shared/webhook-secrets.ts";
import { normalizeEmail, normalizePhone } from "../_shared/pii.ts";
import { hotmartAttributionCode, resolveHotmartAttribution } from "../_shared/hotmart-attribution.ts";
import { getIntegrationSecret } from "../_shared/integration-secrets.ts";
import { verifyXpagCheckoutSignature } from "../_shared/xpag-checkout-signature.ts";

// Supabase Edge Runtime: keeps the isolate alive for background work after the response is sent.
declare const EdgeRuntime: { waitUntil(promise: Promise<unknown>): void } | undefined;

const providers = new Set<Provider>(["payt", "vega", "wiapy", "hotmart", "mundipay", "xpag"]);
const terminal = new Set<SaleStatus>(["refunded", "chargeback", "canceled", "expired"]);

function mergeStatus(previous: SaleStatus | undefined, next: SaleStatus): SaleStatus {
  if (!previous) return next;
  if (previous === "chargeback") return "chargeback";
  if (previous === "refunded" && next !== "chargeback") return "refunded";
  if (previous === "canceled" || previous === "expired") return terminal.has(next) && next !== "canceled" && next !== "expired" ? next : previous;
  if (previous === "approved" && ["pending", "refused", "abandoned"].includes(next)) return "approved";
  return next;
}

Deno.serve(async (req) => {
  const preflight = options(req);
  if (preflight) return preflight;
  if (req.method !== "POST") return json({ error: "Método não permitido" }, 405);

  const requestUrl = new URL(req.url);
  const parts = requestUrl.pathname.split("/").filter(Boolean);
  const marker = parts.lastIndexOf("webhooks");
  const provider = parts[marker + 1] as Provider | undefined;
  // Aceita o token tanto no path (formato original) quanto em ?token=
  // (formato alternativo, testando se plataformas como a Payt despacham mais
  // rápido pra URLs no mesmo formato de outras integrações, ex.: UTMIFY).
  const projectToken = parts[marker + 2] || requestUrl.searchParams.get("token");
  if (!provider || !providers.has(provider) || !projectToken) return json({ error: "Endpoint de webhook inválido" }, 404);

  if (Number(req.headers.get("content-length") ?? 0) > 1_000_000) return json({ error: "Webhook grande demais" }, 413);

  // A Payt envia um pedido simulado completo quando o usuário clica em
  // "Testar URL". A confirmação só precisa verificar a acessibilidade do
  // endpoint: processar esse payload cria venda fictícia e estoura o timeout
  // curto da tela da Payt. Usamos uma cópia para preservar o corpo original
  // para os webhooks reais logo abaixo.
  const testPayload = await req.clone().json().catch(() => null) as Record<string, unknown> | null;
  if (provider === "payt" && testPayload?.test === true) {
    return json({ ok: true, ping: true }, 200);
  }

  const admin = adminClient();
  const { data: project } = await admin.from("projects").select("id,currency,slug").eq("webhook_token", projectToken).maybeSingle();
  if (!project) return json({ error: "Projeto não encontrado" }, 404);

  const { data: integration } = await admin.from("integrations").select("id,status,secret_ref,config").eq("project_id", project.id).eq("kind", provider).maybeSingle();
  if (!integration || integration.status === "disconnected") return json({ error: "Integração inativa" }, 409);
  if (provider === "xpag") {
    const checkoutPayload = typeof testPayload?.event === "string" && testPayload.event.startsWith("checkout.");
    const secret = await getIntegrationSecret(admin, project.id, "xpag");
    if (checkoutPayload || secret) {
      if (!secret) return json({ error: "Configure o segredo do webhook XPag" }, 503);
      const bytes = new Uint8Array(await req.clone().arrayBuffer());
      if (!await verifyXpagCheckoutSignature(bytes, req.headers.get("x-webhook-signature"), secret)) return json({ error: "Assinatura inválida" }, 401);
    }
  }
  const authentication = await validateAuthentication(req, provider, integration.secret_ref, integration.config as Record<string, unknown>, project.slug);
  if (!authentication.ok) return json({ error: authentication.error }, authentication.status);
  if (authentication.secretRef && !integration.secret_ref) {
    await admin.from("integrations").update({ secret_ref: authentication.secretRef }).eq("id", integration.id);
  }

  let payload: unknown;
  try { payload = await req.json(); } catch { return json({ error: "JSON inválido" }, 400); }

  // Ping de conectividade puro (ex.: {"test":true} da Payt, sem nenhum dado de venda).
  // Responder aqui, antes de gravar em raw_webhook_events, evita 2 idas ao banco
  // desnecessárias — algumas plataformas usam um timeout curto no botão de teste
  // e cada round-trip a mais aumenta o risco de ele expirar antes da resposta.
  if ((payload as Record<string, unknown>)?.test === true) {
    try { normalizeWebhook(provider, payload); } catch { return json({ ok: true, ping: true }, 200); }
  }

  const payloadHash = await sha256(stableStringify(payload));
  const eventKey = req.headers.get("x-webhook-id") ?? `${provider}:${payloadHash.slice(0, 20)}`;
  const receivedAt = new Date().toISOString();
  let { data: raw, error: rawError } = await admin.from("raw_webhook_events").insert({
    project_id: project.id, provider, event_key: eventKey, headers: safeHeaders(req), payload, payload_hash: payloadHash, received_at: receivedAt,
  }).select("id").single();
  if (rawError?.code === "23505") {
    // A failed normalization must be retryable. The old behavior returned
    // duplicate immediately, permanently stranding a transiently failed
    // webhook because the unique payload hash remained in the table.
    const { data: existingRaw, error: existingRawError } = await admin.from("raw_webhook_events")
      .select("id,processing_status,payload").eq("project_id", project.id).eq("provider", provider).eq("payload_hash", payloadHash).maybeSingle();
    if (existingRawError || !existingRaw) return json({ error: "Falha ao recuperar webhook duplicado" }, 500);
    // Payt may resend the exact same payload after a parser update. Replaying
    // successful Payt payloads is safe (the order upsert is idempotent and a
    // Purchase CAPI event is emitted only on a status transition), and lets us
    // repair historical rows that were initially stored without amounts.
    if (existingRaw.processing_status !== "failed" && !(provider === "payt" && existingRaw.processing_status === "success")) return json({ ok: true, duplicate: true }, 200);
    const { error: retryMarkError } = await admin.from("raw_webhook_events").update({ processing_status: "processing", processing_error: null, processed_at: null, received_at: receivedAt }).eq("id", existingRaw.id);
    if (retryMarkError) return json({ error: "Falha ao reabrir webhook para processamento" }, 500);
    raw = { id: existingRaw.id };
    payload = existingRaw.payload;
    rawError = null;
  }
  if (rawError || !raw) return json({ error: "Falha ao registrar webhook" }, 500);

  const payloadRecord = payload as Record<string, unknown>;

  try {
    if (provider === "xpag") {
      const reason = xpagIgnoreReason(payload);
      if (reason) {
        await admin.from("raw_webhook_events").update({ processing_status: "success", processing_error: `Ignorado: ${reason}`, processed_at: new Date().toISOString() }).eq("id", raw.id);
        // Neither sandbox, withdrawals nor pre-settlement events prove that
        // the production sales integration is functioning.
        return json({ ok: true, ignored: reason, orderCreated: false }, 200);
      }
    }
    if (provider === "mundipay" && (payload as Record<string, unknown>)?.event_type === "initiate_checkout") {
      await admin.from("event_logs").insert({
        project_id: project.id, source: provider, event: "initiate_checkout", status: "success",
        external_id: String((payload as Record<string, unknown>).id ?? ""),
        message: "Início de checkout registrado sem criar pedido",
      });
      await admin.from("integrations").update({ status: "connected", last_event_at: receivedAt }).eq("id", integration.id);
      await admin.from("raw_webhook_events").update({ processing_status: "success", processed_at: new Date().toISOString() }).eq("id", raw.id);
      return json({ ok: true, orderCreated: false }, 200);
    }
    const normalized = normalizeWebhook(provider, payload);
    // XPag reports non-BRL sales only in the buyer's currency. Convert MXN with the reference rate of the
    // sale day. If no rate is available the order is stored unconverted (missing_conversion), as before:
    // a made-up value is worse than a flagged one.
    if (provider === "xpag" && normalized.currencyConversionStatus === "missing_conversion" && normalized.currency === "MXN") {
      try {
        const day = (normalized.approvedAt ?? normalized.transactionAt).slice(0, 10);
        const fx = await fetchFiatRateToBrl("MXN", day);
        const cents = convertToBrlCents({ gross: normalized.nativeGrossAmount, fee: normalized.nativeFeeAmount ?? 0, net: normalized.nativeNetAmount }, fx.rate, XPAG_MXN_EXTRA_DEDUCTION_RATE);
        normalized.grossCents = cents.grossCents;
        normalized.feeCents = cents.feeCents;
        normalized.netCents = cents.netCents;
        normalized.currencyConversionStatus = "converted";
        if (normalized.items[0]) normalized.items[0].unitPriceCents = cents.grossCents;
      } catch (error) {
        console.error("MXN conversion unavailable", error instanceof Error ? error.message : error);
      }
    }
    if (provider === "hotmart") {
      const code = hotmartAttributionCode(payload);
      if (code) {
        const { data: visit, error: visitError } = await admin.from("tracking_events")
          .select("project_id,event_id,event_name,event_time,expires_at,properties")
          .eq("project_id", project.id).eq("event_id", code).eq("event_name", "page_view").maybeSingle();
        if (visitError) throw visitError;
        normalized.attribution = resolveHotmartAttribution(normalized.attribution, visit, {
          projectId: project.id, code, transactionAt: normalized.transactionAt, now: receivedAt,
        }).attribution;
      }
    }
    // Some checkouts (Wiapy) drop campaign_id/adset_id/ad_id and send only utm_* with readable names:
    // look the ad up by name in this dashboard's synced Meta insights. Only an unambiguous match is used.
    if (!normalized.attribution.ad_id && normalized.attribution.utm_content) {
      const { data: namedAds, error: namedAdsError } = await admin.from("meta_insights_daily")
        .select("level,external_id,name,campaign_id,adset_id").eq("project_id", project.id).eq("level", "ad")
        .eq("name", normalized.attribution.utm_content);
      if (!namedAdsError && namedAds?.length) {
        const parentIds = [...new Set(namedAds.flatMap((row) => [row.campaign_id, row.adset_id]).filter(Boolean))];
        const { data: parents } = parentIds.length
          ? await admin.from("meta_insights_daily").select("level,external_id,name,campaign_id,adset_id")
            .eq("project_id", project.id).in("level", ["campaign", "adset"]).in("external_id", parentIds)
          : { data: [] };
        const found = matchAdByNames(normalized.attribution, [...namedAds, ...(parents ?? [])]);
        if (found) {
          normalized.attribution.ad_id = found.ad_id;
          normalized.attribution.campaign_id ??= found.campaign_id;
          normalized.attribution.adset_id ??= found.adset_id;
        }
      }
    }
    // Recover the hierarchy only from a known ad in this dashboard.
    if (normalized.attribution.ad_id && (!normalized.attribution.campaign_id || !normalized.attribution.adset_id)) {
      const { data: ads, error: adError } = await admin.from("meta_insights_daily")
        .select("campaign_id,adset_id").eq("project_id", project.id).eq("level", "ad")
        .eq("external_id", normalized.attribution.ad_id).order("insight_date", { ascending: false }).limit(1);
      if (adError) throw adError;
      const ad = ads?.[0];
      if (ad && (!normalized.attribution.campaign_id || normalized.attribution.campaign_id === ad.campaign_id)) {
        normalized.attribution.campaign_id ??= ad.campaign_id ?? undefined;
        normalized.attribution.adset_id ??= ad.adset_id ?? undefined;
      }
    }
    const { data: existing } = await admin.from("orders").select("*").eq("project_id", project.id).eq("provider", provider).eq("external_id", normalized.externalId).maybeSingle();
    const nextStatus = provider === "xpag" ? normalized.status : mergeStatus(existing?.status as SaleStatus | undefined, normalized.status);
    const normalizedEmail = normalizeEmail(normalized.buyerEmail);
    const normalizedPhone = normalizePhone(normalized.buyerPhone, normalized.countryCode ?? (normalized.currency === "BRL" ? "BR" : undefined));
    const emailHash = normalizedEmail ? await sha256(normalizedEmail) : undefined;
    const phoneHash = normalizedPhone ? await sha256(normalizedPhone) : undefined;
    const mergedEmailHash = emailHash ?? existing?.email_hash;
    const mergedPhoneHash = phoneHash ?? existing?.phone_hash;
    const buyerHash = mergedEmailHash ?? mergedPhoneHash ?? existing?.buyer_hash;
    const attrs = normalized.attribution;
    const firstItem = normalized.items[0];
    const hasDetails = normalized.items.length > 0 || normalized.grossCents > 0 || normalized.buyerEmail !== undefined || normalized.buyerPhone !== undefined || Object.values(attrs).some(Boolean);
    let productId = existing?.primary_product_id ?? null;
    if (firstItem || (!existing && provider !== "xpag")) {
      const { data: product, error: productError } = await admin.from("products").upsert({
        project_id: project.id, provider, external_id: firstItem?.externalProductId ?? normalized.externalId,
        name: firstItem?.name ?? normalized.productName,
      }, { onConflict: "project_id,provider,external_id" }).select("id").single();
      if (productError) throw productError;
      productId = product?.id ?? productId;
    }
    const transactionPayload = typeof payloadRecord.transaction === "object" && payloadRecord.transaction !== null ? payloadRecord.transaction as Record<string, unknown> : {};
    const hasTimestamp = ["created_at", "updated_at", "transaction_at", "order_date", "creation_date"].some((key) => payloadRecord[key] !== undefined || transactionPayload[key] !== undefined);
    const orderCurrency = hasDetails ? normalized.currency : String(existing?.currency ?? normalized.currency);
    const nativeGrossAmount = hasDetails ? normalized.nativeGrossAmount : Number(existing?.native_gross_amount ?? normalized.nativeGrossAmount);
    const reportedGrossCents = hasDetails ? normalized.reportedGrossCents : existing?.reported_gross_cents == null ? null : Number(existing.reported_gross_cents);
    const exactAmounts = provider === "mundipay" || provider === "xpag";
    const mergedGross = exactAmounts ? normalized.grossCents : hasDetails ? reportedGrossCents ?? 0 : Number(existing?.gross_cents ?? normalized.grossCents);
    const mergedFee = exactAmounts ? normalized.feeCents : hasDetails ? normalized.feeCents || (orderCurrency === "BRL" ? Number(existing?.fee_cents ?? 0) : 0) : Number(existing?.fee_cents ?? normalized.feeCents);
    const mergedNet = exactAmounts ? normalized.netCents : hasDetails
      ? normalized.netCents || (orderCurrency === "BRL" ? Math.max(0, mergedGross - mergedFee) : Number(existing?.net_cents ?? 0))
      : Number(existing?.net_cents ?? normalized.netCents);
    const mergedAttrs = {
      utm_source: attrs.utm_source ?? existing?.utm_source, utm_medium: attrs.utm_medium ?? existing?.utm_medium, utm_campaign: attrs.utm_campaign ?? existing?.utm_campaign,
      utm_content: attrs.utm_content ?? existing?.utm_content, utm_term: attrs.utm_term ?? existing?.utm_term, campaign_id: attrs.campaign_id ?? existing?.campaign_id,
      adset_id: attrs.adset_id ?? existing?.adset_id, ad_id: attrs.ad_id ?? existing?.ad_id, placement: attrs.placement ?? existing?.placement,
      fbc: attrs.fbc ?? existing?.fbc, fbp: attrs.fbp ?? existing?.fbp,
    };

    const { data: order, error: orderError } = await admin.from("orders").upsert({
      project_id: project.id, provider, external_id: normalized.externalId, product_name: firstItem?.name ?? (hasDetails ? normalized.productName : existing?.product_name ?? normalized.productName),
      primary_product_id: productId,
      status: nextStatus, payment_method: hasDetails ? normalized.paymentMethod : existing?.payment_method ?? normalized.paymentMethod, gross_cents: mergedGross, reported_gross_cents: reportedGrossCents, currency: orderCurrency, native_gross_amount: nativeGrossAmount, currency_conversion_status: hasDetails ? normalized.currencyConversionStatus : existing?.currency_conversion_status ?? "converted", fee_cents: mergedFee,
      net_cents: mergedNet, buyer_hash: buyerHash, email_hash: mergedEmailHash, phone_hash: mergedPhoneHash,
      buyer_country_code: normalized.countryCode ?? existing?.buyer_country_code ?? null,
      transaction_at: provider === "xpag" ? existing?.transaction_at ?? normalized.transactionAt : hasTimestamp ? normalized.transactionAt : existing?.transaction_at ?? normalized.transactionAt, approved_at: provider === "xpag" ? existing?.approved_at ?? normalized.approvedAt : normalized.approvedAt ?? existing?.approved_at, refunded_at: normalized.refundedAt ?? existing?.refunded_at,
      ...(provider === "xpag" ? { xpag_state: normalized.xpagState, xpag_raw_event_id: raw.id, native_fee_amount: normalized.nativeFeeAmount, native_net_amount: normalized.nativeNetAmount } : {}),
      ...mergedAttrs, last_event_id: eventKey,
    }, { onConflict: "project_id,provider,external_id" }).select("id,status,gross_cents,native_gross_amount,currency,email_hash,phone_hash,buyer_hash,buyer_country_code,fbc,fbp,product_name,transaction_at,approved_at,xpag_raw_event_id").single();
    if (orderError || !order) throw orderError ?? new Error("Pedido não persistido");
    if (provider === "xpag" && order.xpag_raw_event_id !== raw.id) {
      await admin.from("raw_webhook_events").update({ processing_status: "success", processing_error: "Ignorado: estado XPag anterior ao desfecho já persistido", processed_at: new Date().toISOString() }).eq("id", raw.id);
      return json({ ok: true, ignored: "stale_state", orderId: order.id, status: order.status }, 200);
    }

    if (normalized.items.length) {
      const { error: deleteItemsError } = await admin.from("order_items").delete().eq("order_id", order.id);
      if (deleteItemsError) throw deleteItemsError;
      const { error: itemsError } = await admin.from("order_items").insert(normalized.items.map((item) => ({
        order_id: order.id, external_product_id: item.externalProductId, name: item.name, quantity: item.quantity, unit_price_cents: item.unitPriceCents,
      })));
      if (itemsError) throw itemsError;
    }

    // The three bookkeeping writes are independent: run them together instead of one after another.
    await Promise.all([
      admin.from("event_logs").insert({
        project_id: project.id, source: provider, event: normalized.eventKey, status: "success", external_id: normalized.externalId,
        message: existing ? `Pedido atualizado para ${order.status}` : "Pedido criado",
      }),
      admin.from("integrations").update({ status: "connected", last_event_at: receivedAt }).eq("id", integration.id),
      admin.from("raw_webhook_events").update({ processing_status: "success", processed_at: new Date().toISOString() }).eq("id", raw.id),
    ]);

    const newlyApproved = order.status === "approved" && existing?.status !== "approved" && (provider !== "xpag" || normalized.xpagState === "confirmed");
    if (newlyApproved) {
      // Wiapy waits only 5 s for the answer and the Purchase call to Meta adds ~1 s, so the delivery
      // continues in the background after the response. Its result is still recorded in capi_deliveries.
      const eventTime = order.approved_at ?? order.transaction_at;
      const delivery = findBrowserContext(admin, project.id, { fbc: order.fbc, fbp: order.fbp, before: eventTime }).then((browser) => deliverCapi({
        admin, projectId: project.id, orderId: order.id, eventId: `purchase:${provider}:${normalized.externalId}`, eventName: "Purchase",
        eventTime, emailHash: order.email_hash, phoneHash: order.phone_hash, fbc: order.fbc || browser.fbc, fbp: order.fbp || browser.fbp, buyerHash: order.buyer_hash, countryCode: order.buyer_country_code,
        clientIp: browser.clientIp, userAgent: browser.userAgent, sourceUrl: browser.sourceUrl,
        valueAmount: Number(order.native_gross_amount ?? nativeGrossAmount), currency: String(order.currency ?? orderCurrency), contentName: order.product_name ?? normalized.productName, externalId: normalized.externalId,
      })).catch((error) => console.error("CAPI delivery failed", error));
      if (typeof EdgeRuntime !== "undefined") EdgeRuntime.waitUntil(delivery); else await delivery;
    }
    return json({ ok: true, duplicate: false, orderId: order.id, status: order.status }, 200);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await admin.from("raw_webhook_events").update({ processing_status: "failed", processing_error: message, processed_at: new Date().toISOString() }).eq("id", raw.id);
    await admin.from("event_logs").insert({ project_id: project.id, source: provider, event: eventKey, status: "failed", message });
    return json({ error: "Webhook registrado, mas a normalização falhou", detail: message }, 422);
  }
});

type AuthenticationResult = { ok: boolean; status: number; error?: string; secretRef?: string };

async function validateAuthentication(req: Request, provider: Provider, secretRef: string | null, config: Record<string, unknown>, slug?: string): Promise<AuthenticationResult> {
  // MundiPay's current dashboard does not expose a configurable signature
  // contract. Until it does, its per-dashboard webhook URL is the temporary
  // capability: it contains a 192-bit random project token and is never shown
  // outside the authenticated integrations UI. A future signature verifier
  // must run here before the payload is persisted.
  if (provider === "mundipay") return { ok: true, status: 200 };
  if (provider !== "hotmart" && provider !== "wiapy") return { ok: true, status: 200 };
  const received = provider === "hotmart" ? req.headers.get("x-hotmart-hottok") : req.headers.get("authorization");
  const resolved = resolveWebhookSecret(provider, slug, secretRef);
  const envSecret = resolved.value;
  const storedHash = typeof config.auth_hash === "string" ? config.auth_hash : undefined;
  if (!envSecret && !storedHash) return { ok: false, status: 503, error: `Credencial ${provider} não configurada` };
  if (!received) return { ok: false, status: 401, error: "Credencial ausente" };
  // Aceita o segredo global (variável de ambiente, legado/compartilhado) OU o token que
  // o próprio dashboard cadastrou na tela de Integrações (hash salvo em
  // integrations.config.auth_hash) — assim cada dashboard pode ter seu próprio token
  // sem precisar de nenhum segredo novo no servidor.
  const matchesEnv = envSecret ? timingSafeEqual(received, envSecret) : false;
  const matchesStored = storedHash ? timingSafeEqual(await sha256(received), storedHash) : false;
  if (matchesEnv) return { ok: true, status: 200, secretRef: resolved.name };
  if (matchesStored) return { ok: true, status: 200 };
  return { ok: false, status: 401, error: "Credencial inválida" };
}
