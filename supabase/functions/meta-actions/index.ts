import { authorizeUserOrInternal } from "../_shared/auth.ts";
import { getIntegrationSecret } from "../_shared/integration-secrets.ts";
import { json, options } from "../_shared/http.ts";
import { fetchMetaObject } from "../_shared/meta-insights.ts";
import { adminClient } from "../_shared/supabase.ts";

type Level = "campaign" | "adset" | "ad";
type Action = "budget" | "status" | "bid-cap" | "duplicate" | "delete";
type BeforeSnapshot = { periodStart: string; periodEnd: string; budgetBeforeCents: number | null; spendCents: number; profitCents: number; sales: number; roi: number | null };

function isIsoDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const timestamp = Date.parse(`${value}T00:00:00.000Z`);
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString().slice(0, 10) === value;
}

function parseBeforeSnapshot(value: unknown): BeforeSnapshot | null | false {
  if (value === undefined || value === null) return null;
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const snapshot = value as Record<string, unknown>;
  const isCents = (item: unknown) => Number.isSafeInteger(item);
  if (!isIsoDate(snapshot.periodStart) || !isIsoDate(snapshot.periodEnd) || snapshot.periodStart > snapshot.periodEnd
    || !isCents(snapshot.spendCents) || Number(snapshot.spendCents) < 0
    || !isCents(snapshot.profitCents)
    || !Number.isInteger(snapshot.sales) || Number(snapshot.sales) < 0
    || !(snapshot.budgetBeforeCents === null || (isCents(snapshot.budgetBeforeCents) && Number(snapshot.budgetBeforeCents) >= 0))
    || !(snapshot.roi === null || (typeof snapshot.roi === "number" && Number.isFinite(snapshot.roi)))) return false;
  return snapshot as unknown as BeforeSnapshot;
}

Deno.serve(async (req) => {
  const preflight = options(req); if (preflight) return preflight;
  if (req.method !== "POST") return json({ error: "Método não permitido" }, 405);
  const body = await req.json().catch(() => ({})) as Record<string, unknown>;
  const projectId = typeof body.projectId === "string" ? body.projectId : "";
  const objectId = typeof body.objectId === "string" ? body.objectId : "";
  const level = body.level as Level;
  const action = (["budget", "status", "bid-cap", "duplicate", "delete"] as string[]).includes(String(body.action)) ? body.action as Action : "";
  if (!projectId || !objectId || !["campaign", "adset", "ad"].includes(level) || !action) return json({ error: "Ação Meta inválida" }, 400);
  const admin = adminClient();
  const beforeSnapshot = action === "budget" ? parseBeforeSnapshot(body.beforeSnapshot) : null;
  if (beforeSnapshot === false) return json({ error: "Snapshot de desempenho anterior inválido." }, 400);
  try { await authorizeUserOrInternal(req, admin, projectId); } catch (response) { if (response instanceof Response) return response; throw response; }
  const { data: connection, error: connectionError } = await admin.from("integrations").select("status").eq("project_id", projectId).eq("kind", "meta").maybeSingle();
  if (connectionError || connection?.status !== "connected") return json({ error: "Conecte a Meta neste dashboard antes de gerenciar anúncios." }, 409);
  const { data: entity } = await admin.from("meta_insights_daily").select("external_id,name,ad_account_id").eq("project_id", projectId).eq("level", level).eq("external_id", objectId).limit(1).maybeSingle();
  if (!entity) return json({ error: "Este item não pertence ao dashboard ativo" }, 404);
  const token = await getIntegrationSecret(admin, projectId, "meta").catch(() => undefined);
  if (!token) return json({ error: "Conecte a Meta novamente com permissão para gerenciar anúncios." }, 422);
  const value = new URLSearchParams({ access_token: token });
  const version = Deno.env.get("META_GRAPH_VERSION") ?? "v25.0";
  let message = "";
  if (action === "duplicate") {
    if (level !== "campaign") return json({ error: "Somente campanhas podem ser duplicadas." }, 400);
    const response = await fetch(`https://graph.facebook.com/${version}/${encodeURIComponent(objectId)}/copies`, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ access_token: token, deep_copy: "true" }) });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) return json({ error: "A Meta recusou a duplicação" }, 422);
    await admin.from("event_logs").insert({ project_id: projectId, source: "meta", event: "ads.duplicate", status: "success", external_id: objectId, message: "Campanha duplicada" });
    return json({ ok: true, message: "Campanha duplicada na Meta.", result });
  }
  if (action === "delete") {
    const response = await fetch(`https://graph.facebook.com/${version}/${encodeURIComponent(objectId)}`, { method: "DELETE", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ access_token: token }) });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) return json({ error: "A Meta recusou a exclusão" }, 422);
    await admin.from("event_logs").insert({ project_id: projectId, source: "meta", event: "ads.delete", status: "success", external_id: objectId, message: "Item excluído" });
    return json({ ok: true, message: "Item excluído na Meta.", result });
  }
  if (action === "status") {
    const status = body.status === "ACTIVE" ? "ACTIVE" : body.status === "PAUSED" ? "PAUSED" : "";
    if (!status) return json({ error: "Status inválido" }, 400);
    value.set("status", status); message = status === "PAUSED" ? "Pausado pelo TrackVendas" : "Reativado pelo TrackVendas";
  } else if (action === "budget" || action === "bid-cap") {
    const { data: account } = entity.ad_account_id
      ? await admin.from("ad_accounts").select("id,external_id,currency").eq("id", entity.ad_account_id).maybeSingle()
      : { data: null };
    if (!account?.external_id) return json({ error: "Alteração de orçamento bloqueada: não foi possível identificar a conta e confirmar a moeda." }, 409);
    let accountCurrency = "";
    try {
      const accountMeta = await fetchMetaObject<Record<string, unknown>>(`act_${account.external_id}`, token, version, "currency");
      accountCurrency = String(accountMeta.currency ?? "").trim().toUpperCase();
    } catch {
      return json({ error: "Alteração bloqueada: não foi possível confirmar a moeda atual diretamente com a Meta." }, 502);
    }
    if (!["BRL", "USD"].includes(accountCurrency)) return json({ error: "Moeda da conta não suportada para edição. Use o Gerenciador da Meta." }, 409);
    if (body.currency !== accountCurrency && !(accountCurrency === "BRL" && body.currency === undefined)) return json({ error: "A moeda da conta mudou ou não foi confirmada. Sincronize antes de alterar o orçamento." }, 409);
    const { error: currencyUpdateError } = await admin.from("ad_accounts").update({ currency: accountCurrency }).eq("id", account.id);
    if (currencyUpdateError) return json({ error: "Alteração bloqueada: não foi possível atualizar a moeda confirmada da conta." }, 500);
    if (action === "budget") {
    const dailyBudgetCents = Number(body.dailyBudgetCents);
    if (!Number.isInteger(dailyBudgetCents) || dailyBudgetCents < 100) return json({ error: "Informe um orçamento diário válido, de ao menos R$ 1,00." }, 400);
    if (level === "ad") return json({ error: "O orçamento é definido na campanha ou no conjunto, não no anúncio." }, 400);
    value.set("daily_budget", String(dailyBudgetCents)); message = `Orçamento diário alterado para ${dailyBudgetCents} centavos`;
  } else {
    const bidCapCents = Number(body.bidCapCents);
    if (!Number.isInteger(bidCapCents) || bidCapCents < 100) return json({ error: "Informe um bid cap válido, de ao menos R$ 1,00." }, 400);
    if (level === "ad") return json({ error: "O bid cap é definido na campanha ou no conjunto." }, 400);
    value.set("bid_amount", String(bidCapCents)); message = `Bid cap alterado para ${bidCapCents} centavos`;
    }
  }
  const response = await fetch(`https://graph.facebook.com/${version}/${encodeURIComponent(objectId)}`, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: value });
  const result = await response.json().catch(() => ({}));
  if (response.ok && (action === "status" || action === "budget")) {
    // An accepted write is not proof of the object's current delivery status.
    let confirmed: Record<string, unknown>;
    try {
      confirmed = await fetchMetaObject<Record<string, unknown>>(objectId, token, version, action === "budget" ? "id,daily_budget" : "id,status,effective_status");
    } catch {
      return json({ error: "A Meta recebeu a alteração, mas não foi possível confirmar o valor atual. Confira no Gerenciador de Anúncios antes de tentar novamente." }, 502);
    }
    if (action === "status" && confirmed.status !== body.status) return json({ error: "A Meta ainda não confirmou o status solicitado. Sincronize novamente para conferir." }, 409);
    let budgetPatch: ReturnType<typeof confirmedBudgetPatch> | undefined;
    if (action === "budget") {
      try { budgetPatch = confirmedBudgetPatch(confirmed, body.dailyBudgetCents, new Date().toISOString()); }
      catch (error) { return json({ error: error instanceof Error ? error.message : "Orçamento não confirmado pela Meta." }, 409); }
    }
    // Update all dates: delivery is current state, not a historical metric.
    let offset = 0;
    while (true) {
      const { data: cached, error: readError } = await admin.from("meta_insights_daily").select("id,raw_metrics").eq("project_id", projectId).eq("level", level).eq("external_id", objectId).order("id").range(offset, offset + 499);
      if (readError) return json({ error: "Alteração confirmada na Meta, mas não foi possível atualizar o painel." }, 500);
      for (const row of cached ?? []) {
        const currentState = action === "budget" ? budgetPatch : { configured_status: confirmed.status, effective_status: confirmed.effective_status, status_checked_at: new Date().toISOString() };
        const { error: updateError } = await admin.from("meta_insights_daily").update({ raw_metrics: { ...((row.raw_metrics ?? {}) as Record<string, unknown>), ...currentState } }).eq("project_id", projectId).eq("id", row.id);
        if (updateError) return json({ error: "Alteração confirmada na Meta, mas a atualização do painel ficou incompleta." }, 500);
      }
      if ((cached?.length ?? 0) < 500) break;
      offset += 500;
    }
  }
  let snapshotSaved: boolean | undefined;
  if (response.ok && action === "budget" && beforeSnapshot) {
    try {
      const { error } = await admin.from("meta_budget_change_snapshots").insert({
        project_id: projectId,
        level,
        external_id: objectId,
        name: typeof body.name === "string" ? body.name.slice(0, 500) : "",
        period_start: beforeSnapshot.periodStart,
        period_end: beforeSnapshot.periodEnd,
        budget_before_cents: beforeSnapshot.budgetBeforeCents,
        budget_after_cents: Number(body.dailyBudgetCents),
        spend_cents: beforeSnapshot.spendCents,
        profit_cents: beforeSnapshot.profitCents,
        sales: beforeSnapshot.sales,
        roi: beforeSnapshot.roi,
      });
      snapshotSaved = !error;
    } catch {
      snapshotSaved = false;
    }
  }
  await admin.from("event_logs").insert({ project_id: projectId, source: "meta", event: `ads.${action}`, status: response.ok ? "success" : "failed", external_id: objectId, message: response.ok ? message : "Meta recusou a alteração", metadata: { level, action, requested: action === "status" ? body.status : body.dailyBudgetCents } });
  if (!response.ok) return json({ error: "A Meta recusou a alteração" }, 422);
  return json({ ok: true, message, result, ...(action === "status" ? { statusConfirmed: true } : {}), ...(snapshotSaved === undefined ? {} : { snapshotSaved, ...(!snapshotSaved ? { snapshotWarning: "A Meta aceitou o orçamento, mas o retrato anterior não pôde ser salvo." } : {}) }) });
});
import { confirmedBudgetPatch } from "../_shared/meta-budget.ts";
