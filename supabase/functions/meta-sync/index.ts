import { authorizeUserOrInternal } from "../_shared/auth.ts";
import { getIntegrationSecret } from "../_shared/integration-secrets.ts";
import { actionValue, initiatedCheckoutValue, fetchMetaObject, fetchMetaPages } from "../_shared/meta-insights.ts";
import { json, options } from "../_shared/http.ts";
import { adminClient } from "../_shared/supabase.ts";
import { metaInsightsFields } from "../_shared/track-contract.ts";
import { cachedBcbRates, fetchUsdBrlRates, rateToBrl, requireSupportedMetaCurrency, type BcbRates } from "../_shared/foreign-exchange.ts";

type Level = "account" | "campaign" | "adset" | "ad";
type Insight = Record<string, unknown>;

Deno.serve(async (req) => {
  const preflight = options(req); if (preflight) return preflight;
  if (req.method !== "POST") return json({ error: "Método não permitido" }, 405);
  const body = await req.json().catch(() => ({})) as Record<string, unknown>;
  const requestedProject = typeof body.projectId === "string" ? body.projectId : undefined;
  const admin = adminClient();
  let auth;
  try { auth = await authorizeUserOrInternal(req, admin, requestedProject); } catch (response) { if (response instanceof Response) return response; throw response; }

  let query = admin.from("integrations").select("id,project_id,secret_ref,config").eq("kind", "meta").eq("status", "connected");
  if (requestedProject) query = query.eq("project_id", requestedProject);
  const { data: integrations, error } = await query;
  if (error) return json({ error: error.message }, 500);
  if (!auth.internal && !requestedProject) return json({ error: "projectId é obrigatório" }, 400);

  const results = [];
  for (const integration of integrations ?? []) results.push(await syncIntegration(admin, integration, body));
  return json({ ok: results.every((item) => item.ok), results });
});

async function syncIntegration(admin: ReturnType<typeof adminClient>, integration: Record<string, unknown>, request: Record<string, unknown>) {
  const startedAt = performance.now();
  const projectId = String(integration.project_id);
  const config = (integration.config ?? {}) as Record<string, unknown>;
  const token = await getIntegrationSecret(admin, projectId, "meta").catch(() => undefined);
  // Traz TODAS as contas (não só as ativas) pra saber se uma conta já existe antes de
  // decidir o valor de "active" no upsert abaixo — sem isso, toda vez que o fallback pro
  // config.account_ids entrava em jogo (todas as contas conhecidas desativadas), a conta
  // que o usuário tinha desativado manualmente virava "active: true" de novo sozinha.
  const { data: allAccounts } = await admin.from("ad_accounts").select("external_id,name,currency,timezone,active").eq("project_id", projectId);
  const connectedAccounts = (allAccounts ?? []).filter((account) => account.active);
  const accountIds = connectedAccounts.length
    ? connectedAccounts.map((account) => account.external_id)
    : (Array.isArray(config.account_ids) ? config.account_ids.map(String) : []);
  const version = String(config.graph_version ?? Deno.env.get("META_GRAPH_VERSION") ?? "v25.0");
  const start = typeof request.start === "string" ? request.start : new Date().toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });
  const end = typeof request.end === "string" ? request.end : start;
  const { data: run } = await admin.from("sync_runs").insert({ project_id: projectId, integration_kind: "meta", status: "processing", metadata: { start, end, version } }).select("id").single();
  let read = 0; let written = 0;
  let usdRatesPromise: Promise<BcbRates> | undefined;
  const accountErrors: string[] = [];
  try {
    if (!token || !accountIds.length) throw new Error("Token ou contas Meta não configurados");
    for (const rawAccountId of accountIds) {
      try {
      const externalId = rawAccountId.replace(/^act_/, "");
      const known = (allAccounts ?? []).find((account) => account.external_id === externalId);
      const accountMeta = await fetchMetaObject<Record<string, unknown>>(`act_${externalId}`, token, version, "name,currency,timezone_name");
      const currency = requireSupportedMetaCurrency(accountMeta.currency);
      if (currency === "USD" && !usdRatesPromise) {
        usdRatesPromise = (async () => {
          const from = new Date(`${start}T00:00:00Z`); from.setUTCDate(from.getUTCDate() - 7);
          const { data: saved } = await admin.from("meta_insights_daily").select("raw_metrics").eq("project_id", projectId).eq("level", "account").gte("insight_date", from.toISOString().slice(0, 10)).lte("insight_date", end).limit(1000);
          return fetchUsdBrlRates(start, end, cachedBcbRates(saved ?? []));
        })();
      }
      const usdRates = currency === "USD" ? await usdRatesPromise! : new Map<string, number>();
      const accountPayload: Record<string, unknown> = { project_id: projectId, external_id: externalId, name: String(accountMeta.name ?? known?.name ?? `Conta ${externalId}`), currency, timezone: String(accountMeta.timezone_name ?? known?.timezone ?? "America/Sao_Paulo") };
      // Só define "active" numa conta nova de verdade (nunca sincronizada antes). Uma
      // conta que já existe mantém o que o usuário escolheu — nunca pisa em cima aqui.
      if (!known) accountPayload.active = true;
      const { data: account } = await admin.from("ad_accounts").upsert(accountPayload, { onConflict: "project_id,external_id" }).select("id").single();
      // Os quatro níveis são independentes. Processar dois de cada vez reduz
      // a espera sem disparar todas as consultas e buscas de objetos de uma vez.
      const levels: Level[] = ["account", "campaign", "adset", "ad"];
      for (let offset = 0; offset < levels.length; offset += 2) {
        const results = await Promise.allSettled(levels.slice(offset, offset + 2).map(async (level) => {
          // Insights não expõe status/orçamento em todas as versões da API;
          // esses campos continuam sendo consultados nos objetos individuais.
          const params = new URLSearchParams({ access_token: token, level, time_range: JSON.stringify({ since: start, until: end }), time_increment: "1", limit: "500", fields: metaInsightsFields });
          const rows = await fetchMetaPages<Insight>(`https://graph.facebook.com/${version}/act_${externalId}/insights?${params}`);
          const mapped = await enrichObjectFields(rows, projectId, account?.id, level, externalId, token, version, currency, usdRates);
          if (mapped.length) {
            const { error: upsertError } = await admin.from("meta_insights_daily").upsert(mapped, { onConflict: "project_id,insight_date,level,external_id" });
            if (upsertError) throw upsertError;
          }
          return { read: rows.length, written: mapped.length };
        }));
        for (const result of results) {
          if (result.status === "fulfilled") {
            read += result.value.read;
            written += result.value.written;
          }
        }
        const failed = results.find((result) => result.status === "rejected");
        if (failed?.status === "rejected") throw failed.reason;
      }
      await admin.from("ad_accounts").update({ last_sync_at: new Date().toISOString() }).eq("id", account?.id);
      } catch (error) { accountErrors.push(`Conta ${rawAccountId}: ${error instanceof Error ? error.message : String(error)}`); }
    }
    if (accountErrors.length) throw new Error(accountErrors.join("; "));
    // Retrato do estado das campanhas neste sync, para o painel "Mudanças desde o
    // último sync". Nunca derruba o sync: se a tabela ainda não existe, só loga.
    try { await captureSnapshots(admin, projectId, run?.id ?? null, start, end); }
    catch (snapshotError) { console.error("meta-sync: snapshot falhou", snapshotError); }
    await admin.from("sync_runs").update({ status: "success", finished_at: new Date().toISOString(), records_read: read, records_written: written }).eq("id", run?.id);
    return { projectId, ok: true, read, written, durationMs: Math.round(performance.now() - startedAt) };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await admin.from("sync_runs").update({ status: "failed", finished_at: new Date().toISOString(), records_read: read, records_written: written, error: message }).eq("id", run?.id);
    await admin.from("event_logs").insert({ project_id: projectId, source: "meta", event: "insights.sync", status: "failed", message });
    return { projectId, ok: false, error: message, read, written, durationMs: Math.round(performance.now() - startedAt) };
  }
}

async function captureSnapshots(admin: ReturnType<typeof adminClient>, projectId: string, syncRunId: string | null, start: string, end: string) {
  const [{ data: project }, { data: campaignRows }, { data: orderRows }] = await Promise.all([
    admin.from("projects").select("meta_tax_rate_bps").eq("id", projectId).maybeSingle(),
    admin.from("meta_insights_daily").select("external_id,name,spend_cents").eq("project_id", projectId).eq("level", "campaign").gte("insight_date", start).lte("insight_date", end),
    admin.from("orders").select("campaign_id,net_cents").eq("project_id", projectId).eq("status", "approved").not("campaign_id", "is", null).gte("transaction_at", `${start}T00:00:00-03:00`).lte("transaction_at", `${end}T23:59:59-03:00`),
  ]);
  if (!campaignRows?.length) return;

  const taxBps = Math.max(0, Number(project?.meta_tax_rate_bps ?? 0));
  const spendByCampaign = new Map<string, { name: string; spend: number }>();
  for (const row of campaignRows) {
    const id = String(row.external_id);
    const current = spendByCampaign.get(id) ?? { name: "", spend: 0 };
    current.spend += Number(row.spend_cents ?? 0);
    if (!current.name && row.name) current.name = String(row.name);
    spendByCampaign.set(id, current);
  }
  const revenueByCampaign = new Map<string, { revenue: number; sales: number }>();
  for (const row of orderRows ?? []) {
    const id = String(row.campaign_id);
    const current = revenueByCampaign.get(id) ?? { revenue: 0, sales: 0 };
    current.revenue += Number(row.net_cents ?? 0);
    current.sales += 1;
    revenueByCampaign.set(id, current);
  }

  const capturedAt = new Date().toISOString();
  const snapshots = Array.from(spendByCampaign.entries(), ([externalId, { name, spend }]) => {
    const revenue = revenueByCampaign.get(externalId) ?? { revenue: 0, sales: 0 };
    const mediaTax = Math.round(spend * taxBps / 10000);
    const netRevenue = revenue.revenue - mediaTax;
    return {
      project_id: projectId, sync_run_id: syncRunId, level: "campaign", external_id: externalId, name,
      period_start: start, period_end: end, captured_at: capturedAt,
      spend_cents: spend, revenue_cents: revenue.revenue, net_revenue_cents: netRevenue, sales: revenue.sales,
      roas: spend > 0 ? Number((revenue.revenue / spend).toFixed(4)) : null,
      roi: spend > 0 ? Number((netRevenue / spend).toFixed(4)) : null,
    };
  });
  if (snapshots.length) {
    const { error } = await admin.from("meta_metric_snapshots").insert(snapshots);
    if (error) throw error;
  }
  await admin.from("meta_metric_snapshots").delete().eq("project_id", projectId).lt("captured_at", new Date(Date.now() - 14 * 86_400_000).toISOString());
}

async function enrichObjectFields(rows: Insight[], projectId: string, accountId: string | undefined, level: Level, accountExternalId: string, token: string, version: string, currency: string, rates: BcbRates) {
  const mapped: Record<string, unknown>[] = [];
  const objectCache = new Map<string, Promise<Record<string, unknown> | undefined>>();
  // Mantém o sync rápido e evita rajadas que acionem rate limit da Graph API.
  for (let offset = 0; offset < rows.length; offset += 8) {
    const batch = await Promise.all(rows.slice(offset, offset + 8).map(async (row) => {
      const base = mapInsight(projectId, accountId, level, row, accountExternalId, currency, rates);
      if (level === "account") return base;
      const id = String(base.external_id ?? "");
      if (!id) return base;
      try {
        // "daily_budget" só existe em campanha e conjunto — pedir esse campo pro objeto de
        // um ANÚNCIO faz a Graph API rejeitar a chamada inteira (campo inválido), e o
        // status real (ativo/pausado) nunca chegava a ser buscado pra nenhum anúncio.
        const fields = level === "ad" ? "id,status,effective_status" : "id,status,effective_status,daily_budget";
        const pending = objectCache.get(id) ?? fetchMetaObject<Record<string, unknown>>(id, token, version, fields).catch(() => undefined);
        objectCache.set(id, pending);
        const object = await pending;
        if (!object) return base;
        return { ...base, raw_metrics: { ...(base.raw_metrics as Record<string, unknown>), effective_status: object.effective_status, configured_status: object.status, status_checked_at: new Date().toISOString(), daily_budget: object.daily_budget } };
      } catch {
        // Insights continua válido mesmo se um objeto individual estiver removido
        // ou sem permissão; nesse caso a interface exibe orçamento como N/A.
        return base;
      }
    }));
    mapped.push(...batch);
  }
  return mapped;
}

function mapInsight(projectId: string, accountId: string | undefined, level: Level, row: Insight, accountExternalId: string | undefined, currency: string, rates: BcbRates) {
  const actions = row.actions;
  const impressions = Number(row.impressions ?? 0);
  // `video_play_actions` counts starts. Meta's 3-second video views are the
  // `video_view` action inside the main `actions` array.
  const threeSecond = actionValue(actions, ["video_view", "video_3_sec_watched_actions"]);
  const thruPlay = actionValue(row.video_thruplay_watched_actions, ["video_view", "video_thruplay"]);
  const externalId = String(level === "account" ? row.account_id ?? accountExternalId : level === "campaign" ? row.campaign_id : level === "adset" ? row.adset_id : row.ad_id);
  const name = String(level === "account" ? row.account_name ?? `Conta ${externalId}` : level === "campaign" ? row.campaign_name : level === "adset" ? row.adset_name : row.ad_name);
  const linkClicks = Number(row.inline_link_clicks ?? row.clicks ?? 0);
  const nativeSpend = Number(row.spend ?? 0);
  const nativeSpendCents = Math.round(nativeSpend * 100);
  const fx = rateToBrl(currency, String(row.date_start), rates);
  return {
    project_id: projectId, ad_account_id: accountId, insight_date: row.date_start, level, external_id: externalId,
    campaign_id: row.campaign_id, adset_id: row.adset_id, ad_id: row.ad_id, name,
    spend_cents: Math.round(nativeSpendCents * fx.rate), reach: Math.round(Number(row.reach ?? 0)), frequency: Number(row.frequency ?? 0), impressions, clicks: Math.round(linkClicks), total_clicks: Math.round(Number(row.clicks ?? 0)), link_clicks: Math.round(linkClicks),
    page_views: Math.round(actionValue(actions, ["landing_page_view", "landing_page_view_complete"])), view_content: Math.round(actionValue(actions, ["view_content", "view_content_view"])), initiated_checkouts: Math.round(initiatedCheckoutValue(actions)),
    video_views: Math.round(threeSecond), thruplays: Math.round(thruPlay), video_p25_views: Math.round(actionValue(row.video_p25_watched_actions, ["video_view"])), video_p50_views: Math.round(actionValue(row.video_p50_watched_actions, ["video_view"])), video_p75_views: Math.round(actionValue(row.video_p75_watched_actions, ["video_view"])), video_p95_views: Math.round(actionValue(row.video_p95_watched_actions, ["video_view"])), video_p100_views: Math.round(actionValue(row.video_p100_watched_actions, ["video_view"])), hook_rate: impressions ? threeSecond / impressions : null, hold_rate: threeSecond ? thruPlay / threeSecond : null,
    raw_metrics: { actions, effective_status: row.effective_status, daily_budget: row.daily_budget, native_spend_cents: nativeSpendCents, native_currency: currency, fx_rate_to_brl: fx.rate, fx_rate_date: fx.date, fx_source: currency === "USD" ? rates.source ?? "BCB_SGS_1_USD_SELL" : "identity", reach: row.reach, frequency: row.frequency, total_clicks: row.clicks, link_clicks: linkClicks, view_content: actionValue(actions, ["view_content", "view_content_view"]), initiate_checkout: initiatedCheckoutValue(actions), thruplays: thruPlay, video_play_actions: row.video_play_actions, video_thruplay_watched_actions: row.video_thruplay_watched_actions }, synced_at: new Date().toISOString(),
  };
}
