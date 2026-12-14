import { adminClient } from "../_shared/supabase.ts";
import { sha256 } from "../_shared/crypto.ts";
import { corsHeaders, options } from "../_shared/http.ts";
import { getIntegrationSecret } from "../_shared/integration-secrets.ts";
import { metaUtmTemplate, normalizeDomains, pixelSetupStatus, setupIssues, trackerSnippet } from "../_shared/mcp-setup.ts";
import { appOrigin } from "../_shared/meta-oauth.ts";
import { copyPixel, isRecord, normalizePixelConfig, persistPixelConfig } from "../_shared/pixel-store.ts";
import { listMetaProfileAccounts, ownedMetaProfile, readMetaProfileToken, validateMetaToken } from "../_shared/meta-profiles.ts";

// Servidor MCP (Model Context Protocol) do TrackVendas — deixa Claude Code,
// Codex ou qualquer outro cliente MCP consultar os dashboards do usuário
// direto, sem chave de LLM nenhuma da nossa parte: quem paga o "pensar" é a
// assinatura do próprio cliente, a gente só serve os dados via ferramentas.
// Transporte HTTP simples (stateless): cada requisição é uma mensagem
// JSON-RPC 2.0 isolada — sem sessão, sem streaming, um POST vira uma resposta.

type JsonRpcId = string | number | null;
type JsonRpcMessage = { jsonrpc?: string; id?: JsonRpcId; method?: string; params?: Record<string, unknown> };

const PROTOCOL_VERSION = "2025-06-18";
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_RANGE_DAYS = 366;
const CHECKOUT_PROVIDERS = ["payt", "vega", "wiapy", "hotmart", "mundipay"];

const tools = [
  {
    name: "list_dashboards",
    description: "Lista os dashboards (projetos) do TrackVendas que este token pode acessar — use o \"id\" retornado aqui como dashboard_id nas outras ferramentas.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "get_period_summary",
    description: "Resumo financeiro de um dashboard num período: gasto em anúncios Meta, faturamento (soma de TODAS as vendas aprovadas, inclusive as sem rastreio de campanha) e ROAS. Datas em AAAA-MM-DD, inclusive nas duas pontas.",
    inputSchema: {
      type: "object",
      properties: {
        dashboard_id: { type: "string", description: "id do dashboard (ver list_dashboards)" },
        start_date: { type: "string", description: "data inicial, AAAA-MM-DD" },
        end_date: { type: "string", description: "data final, AAAA-MM-DD" },
      },
      required: ["dashboard_id", "start_date", "end_date"],
      additionalProperties: false,
    },
  },
  {
    name: "list_campaigns",
    description: "Lista as campanhas Meta de um dashboard num período, com gasto, faturamento e vendas. Faturamento aqui é só o atribuído: vendas cujo campaign_id é exatamente o dessa campanha (não usa os outros critérios de atribuição do painel, como UTM ou nome — é uma regra mais simples e direta).",
    inputSchema: {
      type: "object",
      properties: {
        dashboard_id: { type: "string", description: "id do dashboard (ver list_dashboards)" },
        start_date: { type: "string", description: "data inicial, AAAA-MM-DD" },
        end_date: { type: "string", description: "data final, AAAA-MM-DD" },
      },
      required: ["dashboard_id", "start_date", "end_date"],
      additionalProperties: false,
    },
  },
  {
    name: "get_campaign_daily",
    description: "Série diária (gasto, faturamento atribuído, vendas) de UMA campanha específica num período — use pra olhar a evolução dia a dia. Ache o campaign_id com list_campaigns primeiro.",
    inputSchema: {
      type: "object",
      properties: {
        dashboard_id: { type: "string", description: "id do dashboard (ver list_dashboards)" },
        campaign_id: { type: "string", description: "id externo da campanha na Meta (external_id retornado por list_campaigns)" },
        start_date: { type: "string", description: "data inicial, AAAA-MM-DD" },
        end_date: { type: "string", description: "data final, AAAA-MM-DD" },
      },
      required: ["dashboard_id", "campaign_id", "start_date", "end_date"],
      additionalProperties: false,
    },
  },
  {
    name: "list_meta_profiles",
    description: "Lista os perfis Meta salvos (reutilizáveis) deste usuário, com status e validade. Use o \"id\" como profile_id em create_dashboard. Não expõe token.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "create_dashboard",
    description: "Cria um dashboard novo (um por produto/oferta) reaproveitando um perfil Meta salvo, já com os domínios de rastreamento e de checkout. Retorna o id, o script do tracker para colar na página, o modelo de UTM para os anúncios e a URL do webhook da plataforma escolhida (a URL contém um token secreto: use só para configurar o webhook, não a repita ao usuário nem grave em arquivos). Não configura senha/Authorization do webhook nem o pixel/CAPI: isso o usuário cola na tela de Integrações.",
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string", description: "nome do dashboard (2 a 80 caracteres), normalmente o nome do produto" },
        provider: { type: "string", enum: ["payt", "vega", "wiapy", "hotmart", "mundipay"], description: "plataforma de checkout" },
        profile_id: { type: "string", description: "id do perfil Meta (ver list_meta_profiles)" },
        account_ids: { type: "array", items: { type: "string" }, description: "ids das contas de anúncio do perfil (opcional; sem act_)" },
        all_accounts: { type: "boolean", description: "true para marcar todas as contas de anúncio do perfil (ignora account_ids)" },
        tracking_domains: { type: "array", items: { type: "string" }, description: "domínios da página de vendas onde o tracker roda (só o host, ex.: meusite.com; subdomínios já ficam liberados). Sem pelo menos um, o tracker recusa os eventos." },
        checkout_domains: { type: "array", items: { type: "string" }, description: "domínios do checkout para onde o tracker leva as UTMs (só o host, ex.: pay.plataforma.com)" },
      },
      required: ["name", "provider", "profile_id"],
      additionalProperties: false,
    },
  },
  {
    name: "get_dashboard_setup",
    description: "Pré-voo do rastreamento de um dashboard: domínios cadastrados, plataforma de checkout, se há pixel ativo e se a Conversions API está configurada (sem expor token), script do tracker, modelo de UTM e data do último evento de página e da última venda recebida. \"issues\" lista o que falta. Só leitura.",
    inputSchema: {
      type: "object",
      properties: { dashboard_id: { type: "string", description: "id do dashboard (ver list_dashboards)" } },
      required: ["dashboard_id"],
      additionalProperties: false,
    },
  },
  {
    name: "copy_pixel_from_dashboard",
    description: "Copia um pixel já configurado (com o token da Conversions API) de outro dashboard do mesmo usuário para este, deixando-o ativo. A cópia é feita no servidor: o token nunca é devolvido. Os outros pixels do dashboard de destino não mudam. Use get_dashboard_setup no dashboard de origem para ver os pixels com token salvo. É uma cópia: se o token for trocado na Meta, precisa ser atualizado em cada dashboard.",
    inputSchema: {
      type: "object",
      properties: {
        dashboard_id: { type: "string", description: "id do dashboard que vai receber o pixel" },
        source_dashboard_id: { type: "string", description: "id do dashboard que já tem o pixel e o token da CAPI" },
        pixel_id: { type: "string", description: "Pixel ID a copiar (opcional quando a origem tem um único pixel ativo com token)" },
      },
      required: ["dashboard_id", "source_dashboard_id"],
      additionalProperties: false,
    },
  },
];

Deno.serve(async (req) => {
  const preflight = options(req);
  if (preflight) return preflight;
  if (req.method !== "POST") return new Response("Método não permitido", { status: 405, headers: corsHeaders });

  const admin = adminClient();
  const bearer = req.headers.get("authorization")?.match(/^Bearer\s+(.+)$/i)?.[1];
  let ownerId: string | null = null;
  if (bearer) {
    const tokenHash = await sha256(bearer);
    const { data: tokenRow } = await admin.from("mcp_tokens").select("id,owner_id").eq("token_hash", tokenHash).maybeSingle();
    if (tokenRow) {
      ownerId = tokenRow.owner_id as string;
      await admin.from("mcp_tokens").update({ last_used_at: new Date().toISOString() }).eq("id", tokenRow.id);
    }
  }

  let message: JsonRpcMessage;
  try { message = await req.json(); } catch { return new Response(null, { status: 400, headers: corsHeaders }); }
  const isNotification = message.id === undefined || message.id === null;

  if (!ownerId) {
    if (isNotification) return new Response(null, { status: 202, headers: corsHeaders });
    return rpcResponse(message.id ?? null, undefined, { code: -32001, message: "Token inválido ou ausente. Gere um em Integrações > Claude Code / MCP no TrackVendas." });
  }

  const outcome = await dispatch(message, admin, ownerId);
  if (isNotification) return new Response(null, { status: 202, headers: corsHeaders });
  if (outcome.error) return rpcResponse(message.id ?? null, undefined, outcome.error);
  return rpcResponse(message.id ?? null, outcome.result);
});

function rpcResponse(id: JsonRpcId, result?: unknown, error?: { code: number; message: string }) {
  const body = error ? { jsonrpc: "2.0", id, error } : { jsonrpc: "2.0", id, result };
  return new Response(JSON.stringify(body), { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } });
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function dispatch(message: JsonRpcMessage, admin: any, ownerId: string): Promise<{ result?: unknown; error?: { code: number; message: string } }> {
  switch (message.method) {
    case "initialize":
      return { result: { protocolVersion: PROTOCOL_VERSION, capabilities: { tools: {} }, serverInfo: { name: "trackvendas", version: "1.0.0" } } };
    case "notifications/initialized":
    case "ping":
      return { result: {} };
    case "tools/list":
      return { result: { tools } };
    case "tools/call":
      return await callTool(message.params, admin, ownerId);
    default:
      return { error: { code: -32601, message: `Método não suportado: ${message.method}` } };
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function callTool(params: Record<string, unknown> | undefined, admin: any, ownerId: string) {
  const name = typeof params?.name === "string" ? params.name : "";
  const args = (params?.arguments ?? {}) as Record<string, unknown>;
  try {
    const data = await runTool(name, args, admin, ownerId);
    return { result: { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] } };
  } catch (error) {
    return { result: { isError: true, content: [{ type: "text", text: error instanceof Error ? error.message : "Erro desconhecido" }] } };
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function runTool(name: string, args: Record<string, unknown>, admin: any, ownerId: string) {
  if (name === "list_dashboards") return await listDashboards(admin, ownerId);
  if (name === "list_meta_profiles") return await listMetaProfiles(admin, ownerId);
  if (name === "create_dashboard") return await createDashboard(admin, ownerId, args);
  if (name === "get_dashboard_setup") return await getDashboardSetup(admin, ownerId, args);
  if (name === "copy_pixel_from_dashboard") return await copyPixelFromDashboard(admin, ownerId, args);
  if (name === "get_period_summary") return await getPeriodSummary(admin, ownerId, args);
  if (name === "list_campaigns") return await listCampaigns(admin, ownerId, args);
  if (name === "get_campaign_daily") return await getCampaignDaily(admin, ownerId, args);
  throw new Error(`Ferramenta desconhecida: ${name}`);
}

function assertDate(value: unknown, label: string): string {
  if (typeof value !== "string" || !DATE_RE.test(value)) throw new Error(`${label} deve estar no formato AAAA-MM-DD`);
  return value;
}
function assertRange(startDate: string, endDate: string) {
  if (startDate > endDate) throw new Error("start_date não pode ser depois de end_date");
  const days = (new Date(`${endDate}T00:00:00Z`).getTime() - new Date(`${startDate}T00:00:00Z`).getTime()) / 86_400_000 + 1;
  if (days > MAX_RANGE_DAYS) throw new Error(`Período máximo é de ${MAX_RANGE_DAYS} dias`);
}
// Mesma regra de fuso do painel (America/Sao_Paulo) — sem isso, uma venda de
// madrugada podia cair num dia diferente do que aparece no dashboard.
function dateKey(iso: string) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date(iso));
}
// Mesma regra do painel: venda aprovada usa a data de aprovação; qualquer
// outro status usa a data da transação.
function financialDateKey(order: { status: string; approved_at: string | null; transaction_at: string }) {
  return dateKey(order.status === "approved" ? order.approved_at ?? order.transaction_at : order.transaction_at);
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function assertOwnedDashboard(admin: any, ownerId: string, dashboardId: unknown) {
  if (typeof dashboardId !== "string" || !dashboardId) throw new Error("dashboard_id é obrigatório");
  const { data } = await admin.from("projects").select("id,name,currency").eq("id", dashboardId).eq("owner_id", ownerId).maybeSingle();
  if (!data) throw new Error("Dashboard não encontrado (ou não pertence a este token).");
  return data as { id: string; name: string; currency: string };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function listMetaProfiles(admin: any, ownerId: string) {
  const { data, error } = await admin.from("meta_profiles").select("id,name,status,expires_at,data_access_expires_at,authorization_method").eq("owner_id", ownerId).order("name");
  if (error) throw new Error("Não foi possível listar os perfis Meta.");
  return { profiles: data ?? [] };
}

// Mesmas regras do painel (meta-connect "create-project"): valida o token do
// perfil na Meta, confere que as contas pertencem a ele e cria tudo na função
// create_project_with_meta, que é atômica.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function createDashboard(admin: any, ownerId: string, args: Record<string, unknown>) {
  const name = typeof args.name === "string" ? args.name.trim() : "";
  if (name.length < 2 || name.length > 80) throw new Error("name deve ter de 2 a 80 caracteres.");
  if (typeof args.provider !== "string" || !CHECKOUT_PROVIDERS.includes(args.provider)) throw new Error(`provider deve ser um de: ${CHECKOUT_PROVIDERS.join(", ")}.`);
  if (typeof args.profile_id !== "string" || !args.profile_id) throw new Error("profile_id é obrigatório (ver list_meta_profiles).");
  if (args.account_ids !== undefined && (!Array.isArray(args.account_ids) || args.account_ids.some((id) => typeof id !== "string"))) throw new Error("account_ids deve ser uma lista de textos.");
  const ids = [...new Set(((args.account_ids ?? []) as string[]).map((id) => id.replace(/^act_/, "").trim()).filter(Boolean))];
  if (ids.length > 100) throw new Error("No máximo 100 contas.");
  const trackingDomains = normalizeDomains(args.tracking_domains, "tracking_domains");
  const checkoutDomains = normalizeDomains(args.checkout_domains, "checkout_domains");

  const profile = await ownedMetaProfile(admin, args.profile_id, ownerId).catch(() => { throw new Error("Perfil Meta não encontrado."); });
  let accounts: Awaited<ReturnType<typeof listMetaProfileAccounts>>;
  try {
    const token = await readMetaProfileToken(admin, profile.id);
    const identity = await validateMetaToken(token, profile.authorization_method ?? "oauth");
    if (profile.meta_user_id && (identity.meta_user_id !== profile.meta_user_id || identity.app_id !== profile.app_id)) throw new Error();
    accounts = await listMetaProfileAccounts(token);
  } catch {
    throw new Error("Não foi possível validar o perfil Meta. Renove a autorização dele no TrackVendas (Integrações) e tente de novo.");
  }
  if (args.all_accounts === true) ids.splice(0, ids.length, ...accounts.map((account) => account.externalId).slice(0, 100));
  if (!ids.every((id) => accounts.some((account) => account.externalId === id))) throw new Error("Alguma conta não pertence a este perfil.");

  const slug = name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") + "-" + crypto.randomUUID().slice(0, 8);
  const { data: projectId, error } = await admin.rpc("create_project_with_meta", {
    p_owner_id: ownerId, p_name: name, p_slug: slug, p_profile_id: profile.id,
    p_accounts: accounts.filter((account) => ids.includes(account.externalId)),
    p_provider: args.provider, p_tracking_domains: trackingDomains, p_checkout_domains: checkoutDomains,
  });
  if (error || typeof projectId !== "string") throw new Error("Não foi possível criar o dashboard. Nenhuma configuração parcial foi salva.");
  const { data: project } = await admin.from("projects").select("webhook_token,public_key").eq("id", projectId).maybeSingle();
  const base = Deno.env.get("SUPABASE_URL");
  return {
    dashboard_id: projectId, name, provider: args.provider, meta_profile: profile.name, accounts: ids.length,
    tracking_domains: trackingDomains, checkout_domains: checkoutDomains,
    webhook_url: project?.webhook_token && base ? `${base}/functions/v1/webhooks/${args.provider}/${project.webhook_token}` : null,
    tracker_snippet: trackerInstallSnippet(project?.public_key),
    utm_template: metaUtmTemplate,
    next_step: `Cole tracker_snippet antes de </body> na página de vendas e utm_template em "Parâmetros de URL" dos anúncios.${trackingDomains.length ? "" : " Cadastre um domínio de rastreamento no dashboard: sem ele o tracker recusa os eventos."} O usuário deve colar em Integrações do dashboard novo o pixel com o token da Conversions API e, quando a plataforma for Wiapy ou Hotmart, a senha (Authorization) do webhook.`,
  };
}

// Mesmo script da página /utms. A URL do tracker vem do secret TRACKER_URL
// (igual ao VITE_TRACKER_URL do painel) ou, na falta dele, da origem do app.
function trackerInstallSnippet(publicKey: unknown) {
  const base = Deno.env.get("SUPABASE_URL");
  if (typeof publicKey !== "string" || !publicKey || !base) return null;
  return trackerSnippet(publicKey, Deno.env.get("TRACKER_URL") || `${appOrigin()}/tracker.js`, base);
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function getDashboardSetup(admin: any, ownerId: string, args: Record<string, unknown>) {
  const dashboard = await assertOwnedDashboard(admin, ownerId, args.dashboard_id);
  const { data: project, error: projectError } = await admin.from("projects").select("public_key,tracking_domains,checkout_domains,tracking_start_at").eq("id", dashboard.id).eq("owner_id", ownerId).maybeSingle();
  if (projectError || !project) throw new Error("Não foi possível ler a configuração do dashboard.");
  const { data: integrations, error: integrationsError } = await admin.from("integrations").select("kind,status,config,last_event_at").eq("project_id", dashboard.id);
  if (integrationsError) throw new Error("Não foi possível ler as integrações do dashboard.");
  const rows = (integrations ?? []) as Array<{ kind: string; status: string; config: unknown; last_event_at: string | null }>;

  // O token da CAPI só é lido para virar verdadeiro/falso em pixelSetupStatus.
  const pixelRow = rows.find((row) => row.kind === "pixel");
  const pixelSecret = pixelRow ? await getIntegrationSecret(admin, dashboard.id, "pixel").catch(() => undefined) : undefined;
  const pixel = pixelSetupStatus(pixelRow?.config, pixelSecret);

  const { data: lastEvent, error: eventError } = await admin.from("tracking_events").select("event_time").eq("project_id", dashboard.id).neq("event_name", "purchase").order("event_time", { ascending: false }).limit(1).maybeSingle();
  if (eventError) throw new Error("Não foi possível buscar os eventos de página.");
  const { data: lastOrder, error: orderError } = await admin.from("orders").select("created_at").eq("project_id", dashboard.id).order("created_at", { ascending: false }).limit(1).maybeSingle();
  if (orderError) throw new Error("Não foi possível buscar as vendas.");

  const trackingDomains = (project.tracking_domains ?? []) as string[];
  // Todo dashboard nasce com uma linha por plataforma; só a escolhida (ou já
  // conectada) deixa de estar "disconnected".
  const providers = rows.filter((row) => CHECKOUT_PROVIDERS.includes(row.kind) && row.status !== "disconnected").map((row) => ({ provider: row.kind, status: row.status, last_event_at: row.last_event_at }));
  const lastPageEventAt = (lastEvent?.event_time ?? null) as string | null;
  const lastOrderAt = (lastOrder?.created_at ?? null) as string | null;
  return {
    dashboard: { id: dashboard.id, name: dashboard.name, currency: dashboard.currency },
    tracking_domains: trackingDomains,
    checkout_domains: (project.checkout_domains ?? []) as string[],
    tracking_start_at: project.tracking_start_at,
    providers,
    meta_ads_status: rows.find((row) => row.kind === "meta")?.status ?? null,
    pixel,
    tracker_snippet: trackerInstallSnippet(project.public_key),
    utm_template: metaUtmTemplate,
    last_page_event_at: lastPageEventAt,
    last_order_received_at: lastOrderAt,
    issues: setupIssues({ trackingDomains, providers: providers.map((row) => row.provider), hasActivePixel: pixel.has_active_pixel, capiConfigured: pixel.capi_configured, lastPageEventAt, lastOrderAt }),
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function listDashboards(admin: any, ownerId: string) {
  const { data, error } = await admin.from("projects").select("id,name,currency").eq("owner_id", ownerId).order("name");
  if (error) throw new Error("Não foi possível listar os dashboards.");
  return { dashboards: data ?? [] };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function getPeriodSummary(admin: any, ownerId: string, args: Record<string, unknown>) {
  const dashboard = await assertOwnedDashboard(admin, ownerId, args.dashboard_id);
  const startDate = assertDate(args.start_date, "start_date");
  const endDate = assertDate(args.end_date, "end_date");
  assertRange(startDate, endDate);

  const { data: insights, error: insightsError } = await admin.from("meta_insights_daily").select("spend_cents,insight_date")
    .eq("project_id", dashboard.id).eq("level", "campaign").gte("insight_date", startDate).lte("insight_date", endDate);
  if (insightsError) throw new Error("Não foi possível buscar o gasto Meta.");
  const spendCents = (insights ?? []).reduce((total: number, row: { spend_cents: number }) => total + Number(row.spend_cents ?? 0), 0);

  const { data: orders, error: ordersError } = await admin.from("orders").select("status,gross_cents,net_cents,transaction_at,approved_at").eq("project_id", dashboard.id);
  if (ordersError) throw new Error("Não foi possível buscar as vendas.");
  const inRange = (orders ?? []).filter((order: { status: string; approved_at: string | null; transaction_at: string }) => {
    const key = financialDateKey(order);
    return key >= startDate && key <= endDate;
  });
  const approved = inRange.filter((order: { status: string }) => order.status === "approved");
  const grossCents = approved.reduce((total: number, order: { gross_cents: number }) => total + Number(order.gross_cents ?? 0), 0);
  const netCents = approved.reduce((total: number, order: { net_cents: number }) => total + Number(order.net_cents ?? 0), 0);

  return {
    dashboard: { id: dashboard.id, name: dashboard.name, currency: dashboard.currency },
    period: { start_date: startDate, end_date: endDate },
    spend_cents: spendCents,
    revenue_gross_cents: grossCents,
    revenue_net_cents: netCents,
    orders_approved: approved.length,
    orders_pending: inRange.filter((order: { status: string }) => order.status === "pending").length,
    roas: spendCents > 0 ? Number((netCents / spendCents).toFixed(4)) : null,
    note: "Faturamento inclui todas as vendas aprovadas do período, mesmo as sem rastreio de campanha (não é só o que veio do Meta).",
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function listCampaigns(admin: any, ownerId: string, args: Record<string, unknown>) {
  const dashboard = await assertOwnedDashboard(admin, ownerId, args.dashboard_id);
  const startDate = assertDate(args.start_date, "start_date");
  const endDate = assertDate(args.end_date, "end_date");
  assertRange(startDate, endDate);

  const { data: insights, error: insightsError } = await admin.from("meta_insights_daily").select("external_id,name,spend_cents,insight_date")
    .eq("project_id", dashboard.id).eq("level", "campaign").gte("insight_date", startDate).lte("insight_date", endDate);
  if (insightsError) throw new Error("Não foi possível buscar as campanhas.");
  const { data: orders, error: ordersError } = await admin.from("orders").select("status,net_cents,campaign_id,transaction_at,approved_at").eq("project_id", dashboard.id).not("campaign_id", "is", null);
  if (ordersError) throw new Error("Não foi possível buscar as vendas.");
  const approvedInRange = (orders ?? []).filter((order: { status: string; approved_at: string | null; transaction_at: string }) => {
    if (order.status !== "approved") return false;
    const key = financialDateKey(order);
    return key >= startDate && key <= endDate;
  });

  const byCampaign = new Map<string, { name: string; spend_cents: number; revenue_net_cents: number; sales: number }>();
  for (const row of (insights ?? []) as Array<{ external_id: string; name: string; spend_cents: number }>) {
    const entry = byCampaign.get(row.external_id) ?? { name: row.name, spend_cents: 0, revenue_net_cents: 0, sales: 0 };
    entry.spend_cents += Number(row.spend_cents ?? 0);
    byCampaign.set(row.external_id, entry);
  }
  for (const order of approvedInRange as Array<{ campaign_id: string; net_cents: number }>) {
    const entry = byCampaign.get(order.campaign_id);
    if (!entry) continue; // venda de uma campanha sem gasto sincronizado nesse período
    entry.revenue_net_cents += Number(order.net_cents ?? 0);
    entry.sales += 1;
  }

  return {
    dashboard: { id: dashboard.id, name: dashboard.name, currency: dashboard.currency },
    period: { start_date: startDate, end_date: endDate },
    campaigns: [...byCampaign.entries()].map(([campaignId, entry]) => ({
      campaign_id: campaignId,
      name: entry.name,
      spend_cents: entry.spend_cents,
      revenue_net_cents: entry.revenue_net_cents,
      sales: entry.sales,
      roas: entry.spend_cents > 0 ? Number((entry.revenue_net_cents / entry.spend_cents).toFixed(4)) : null,
    })).sort((a, b) => b.spend_cents - a.spend_cents),
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function getCampaignDaily(admin: any, ownerId: string, args: Record<string, unknown>) {
  const dashboard = await assertOwnedDashboard(admin, ownerId, args.dashboard_id);
  const campaignId = typeof args.campaign_id === "string" && args.campaign_id ? args.campaign_id : (() => { throw new Error("campaign_id é obrigatório"); })();
  const startDate = assertDate(args.start_date, "start_date");
  const endDate = assertDate(args.end_date, "end_date");
  assertRange(startDate, endDate);

  const { data: insights, error: insightsError } = await admin.from("meta_insights_daily").select("spend_cents,insight_date")
    .eq("project_id", dashboard.id).eq("level", "campaign").eq("external_id", campaignId).gte("insight_date", startDate).lte("insight_date", endDate);
  if (insightsError) throw new Error("Não foi possível buscar o gasto da campanha.");
  const { data: orders, error: ordersError } = await admin.from("orders").select("status,net_cents,transaction_at,approved_at").eq("project_id", dashboard.id).eq("campaign_id", campaignId);
  if (ordersError) throw new Error("Não foi possível buscar as vendas da campanha.");

  const byDay = new Map<string, { spend_cents: number; revenue_net_cents: number; sales: number }>();
  for (const row of (insights ?? []) as Array<{ spend_cents: number; insight_date: string }>) {
    const entry = byDay.get(row.insight_date) ?? { spend_cents: 0, revenue_net_cents: 0, sales: 0 };
    entry.spend_cents += Number(row.spend_cents ?? 0);
    byDay.set(row.insight_date, entry);
  }
  for (const order of (orders ?? []) as Array<{ status: string; net_cents: number; approved_at: string | null; transaction_at: string }>) {
    if (order.status !== "approved") continue;
    const key = financialDateKey(order);
    if (key < startDate || key > endDate) continue;
    const entry = byDay.get(key) ?? { spend_cents: 0, revenue_net_cents: 0, sales: 0 };
    entry.revenue_net_cents += Number(order.net_cents ?? 0);
    entry.sales += 1;
    byDay.set(key, entry);
  }

  return {
    dashboard: { id: dashboard.id, name: dashboard.name, currency: dashboard.currency },
    campaign_id: campaignId,
    days: [...byDay.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([date, entry]) => ({ date, ...entry })),
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function readPixelIntegration(admin: any, projectId: string, label: string) {
  const { data: integration, error } = await admin.from("integrations").select("id,config").eq("project_id", projectId).eq("kind", "pixel").maybeSingle();
  if (error || !integration) throw new Error(`Integração Pixel não cadastrada no dashboard de ${label}.`);
  // Sem conseguir ler o segredo atual não dá para gravar por cima sem perder
  // os tokens dos outros pixels: o erro sobe em vez de virar "vazio".
  const secret = await getIntegrationSecret(admin, projectId, "pixel").catch(() => { throw new Error(`Não foi possível ler as credenciais do pixel do dashboard de ${label}.`); });
  return { id: integration.id as string, ...normalizePixelConfig(isRecord(integration.config) ? integration.config : {}, secret) };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function copyPixelFromDashboard(admin: any, ownerId: string, args: Record<string, unknown>) {
  const dashboard = await assertOwnedDashboard(admin, ownerId, args.dashboard_id);
  const source = await assertOwnedDashboard(admin, ownerId, args.source_dashboard_id).catch(() => { throw new Error("Dashboard de origem não encontrado (ou não pertence a este token)."); });
  if (source.id === dashboard.id) throw new Error("O dashboard de origem e o de destino são o mesmo.");
  if (args.pixel_id !== undefined && (typeof args.pixel_id !== "string" || !/^\d{5,30}$/.test(args.pixel_id.trim()))) throw new Error("pixel_id deve ser o Pixel ID numérico.");

  const from = await readPixelIntegration(admin, source.id, "origem");
  const to = await readPixelIntegration(admin, dashboard.id, "destino");
  const copied = copyPixel(from, to, typeof args.pixel_id === "string" ? args.pixel_id.trim() : "", new Date().toISOString());
  try { await persistPixelConfig(admin, dashboard.id, to.id, copied.pixels, copied.secrets); } catch { throw new Error("Não foi possível salvar o pixel no dashboard de destino."); }
  return {
    dashboard: { id: dashboard.id, name: dashboard.name },
    copied_from: { id: source.id, name: source.name },
    pixel: { id: copied.pixel.id, name: copied.pixel.name, status: "active", capi_token_saved: true },
    replaced_existing_token: copied.alreadyThere,
    active_pixels: copied.pixels.filter((pixel) => pixel.status === "active").length,
  };
}
