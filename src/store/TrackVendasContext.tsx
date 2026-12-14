import { metaStatus } from "../lib/metaStatus";
import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { demoAdAccounts, demoDaily, demoEvents, demoInsights, demoIntegrations, demoOrders, demoProducts, demoProjects } from "../data/demo";
import { hasSupabaseConfig, supabase } from "../lib/supabase";
import { sha256Hex } from "../lib/webhookSecret";
import { metaProfileRequest } from "../lib/meta-profiles";
import type { AdAccount, DailyPoint, EventLog, Integration, MetaBudgetChangeSnapshot, MetaInsight, MetaMetricSnapshot, Order, Product, Project } from "../types";

interface StoreValue {
  projects: Project[];
  activeProject: Project;
  products: Product[];
  adAccounts: AdAccount[];
  availableMetaAccounts: AdAccount[];
  metaSnapshots: MetaMetricSnapshot[];
  metaBudgetChanges: MetaBudgetChangeSnapshot[];
  orders: Order[];
  insights: MetaInsight[];
  integrations: Integration[];
  events: EventLog[];
  daily: DailyPoint[];
  isDemo: boolean;
  isLoading: boolean;
  workspaceError: string | null;
  setActiveProjectId: (id: string) => void;
  refresh: () => Promise<void>;
  renameProject: (name: string) => Promise<void>;
  deleteProject: (confirmation: string) => Promise<void>;
  toggleIntegration: (id: string) => void;
  moveIntegration: (integrationId: string, destinationProjectId: string) => Promise<void>;
  setWebhookToken: (integrationId: string, token: string) => Promise<void>;
  updateMetaTaxRate: (ratePercent: number) => Promise<void>;
  updateTicketMedio: (reais: number | null) => Promise<void>;
  updateDefaultAdAccount: (adAccountId?: string) => Promise<void>;
  updateDefaultProduct: (productId?: string) => Promise<void>;
  setAdAccountActive: (adAccountId: string, active: boolean) => Promise<void>;
  updateProjectDomains: (trackingDomain: string, checkoutDomains: string) => Promise<void>;
  addProject: (name: string, setup?: { adAccount?: string; adAccounts?: string[]; metaProfileId?: string; provider?: string; trackingDomain?: string; checkoutDomain?: string }) => Promise<void>;
}

const StoreContext = createContext<StoreValue | null>(null);

const emptyProject: Project = {
  id: "", name: "", slug: "", publicKey: "", webhookToken: "", trackingStartAt: "", currency: "BRL", timezone: "America/Sao_Paulo", metaTaxRateBps: 0, trackingDomains: [], checkoutDomains: [],
};

function parseDomains(value: string) {
  const domains = value.split(/[\n,;]+/).map((part) => part.trim()).filter(Boolean).map((part) => {
    try { return new URL(part.includes("://") ? part : `https://${part}`).hostname.toLowerCase(); }
    catch { throw new Error(`Domínio inválido: ${part}`); }
  });
  return [...new Set(domains)];
}

async function fetchAllOrders(projectId: string) {
  if (!supabase) return { data: [], error: null };
  const pageSize = 1_000;
  const rows = new Map<string, Record<string, unknown>>();
  for (let from = 0; ; from += pageSize) {
    const result = await supabase.from("orders").select("*").eq("project_id", projectId)
      .order("created_at", { ascending: false }).order("id", { ascending: true })
      .range(from, from + pageSize - 1);
    if (result.error) return { data: [...rows.values()], error: result.error };
    for (const row of result.data ?? []) rows.set(row.id, row);
    if ((result.data ?? []).length < pageSize) return { data: [...rows.values()], error: null };
  }
}

async function fetchAllMetaInsights(projectId: string) {
  if (!supabase) return { data: [], error: null };
  const pageSize = 1_000;
  const rows: Record<string, unknown>[] = [];

  for (let from = 0; ; from += pageSize) {
    const result = await supabase
      .from("meta_insights_daily")
      .select("*")
      .eq("project_id", projectId)
      .order("insight_date", { ascending: true })
      .order("id", { ascending: true })
      .range(from, from + pageSize - 1);
    if (result.error) return { data: rows, error: result.error };
    rows.push(...(result.data ?? []));
    if ((result.data ?? []).length < pageSize) return { data: rows, error: null };
  }
}

async function fetchMetaBudgetChanges(projectId: string): Promise<MetaBudgetChangeSnapshot[]> {
  if (!supabase || !projectId) return [];
  const { data, error } = await supabase.from("meta_budget_change_snapshots").select("*").eq("project_id", projectId).order("changed_at", { ascending: false }).limit(4000);
  // A tabela fica opcional enquanto a migração não foi aplicada no ambiente.
  if (error) return [];
  return (data ?? []).map((row) => ({ id: row.id, projectId: row.project_id, level: row.level, externalId: row.external_id, name: row.name ?? "", changedAt: row.changed_at, periodStart: row.period_start, periodEnd: row.period_end, budgetBeforeCents: row.budget_before_cents === null || row.budget_before_cents === undefined ? null : Number(row.budget_before_cents), budgetAfterCents: Number(row.budget_after_cents), spendCents: Number(row.spend_cents ?? 0), profitCents: Number(row.profit_cents ?? 0), sales: Number(row.sales ?? 0), roi: row.roi === null || row.roi === undefined ? null : Number(row.roi) })) as MetaBudgetChangeSnapshot[];
}

async function fetchWorkspace(requestedProjectId: string) {
  if (!supabase) return null;
  // Only the dashboard picker needs the full list. All operational data is scoped.
  const projects = await supabase.from("projects").select("*").order("created_at");
  if (projects.error) throw projects.error;
  const projectId = projects.data?.find((project) => project.id === requestedProjectId)?.id ?? projects.data?.[0]?.id;
  const [products, adAccounts, orders, insights, integrations, events] = projectId ? await Promise.all([
    supabase.from("products").select("*").eq("project_id", projectId),
    supabase.from("ad_accounts").select("*").eq("project_id", projectId),
    fetchAllOrders(projectId),
    fetchAllMetaInsights(projectId),
    supabase.from("integrations").select("id,project_id,kind,name,status,last_event_at,detail,config").eq("project_id", projectId),
    supabase.from("event_logs").select("*").eq("project_id", projectId).order("occurred_at", { ascending: false }).limit(200),
  ]) : Array.from({ length: 6 }, () => ({ data: [], error: null }));
  const error = [projects, products, adAccounts, orders, insights, integrations, events].find((result) => result.error)?.error;
  if (error) throw error;
  // Tabela opcional (criada manualmente via SQL Editor). Se ainda não existir, o
  // painel de histórico fica vazio em vez de derrubar o workspace inteiro.
  const snapshots = projectId ? await supabase.from("meta_metric_snapshots").select("*").eq("project_id", projectId).order("captured_at", { ascending: false }).limit(4000) : { data: [] };
  return {
    projects: (projects.data ?? []).map((row) => ({ id: row.id, name: row.name, slug: row.slug, publicKey: row.public_key, webhookToken: row.webhook_token, trackingStartAt: row.tracking_start_at, currency: row.currency, timezone: row.timezone, metaTaxRateBps: Number(row.meta_tax_rate_bps ?? 0), ticketMedioCents: row.ticket_medio_cents ?? undefined, defaultAdAccountId: row.default_ad_account_id ?? undefined, defaultProductId: row.default_product_id ?? undefined, metaProfileId: row.meta_profile_id ?? undefined, trackingDomains: row.tracking_domains ?? [], checkoutDomains: row.checkout_domains ?? [] })) as Project[],
    products: (products.data ?? []).map((row) => ({ id: row.id, projectId: row.project_id, provider: row.provider, externalId: row.external_id, name: row.name, unitCostCents: Number(row.unit_cost_cents) })) as Product[],
    adAccounts: (adAccounts.data ?? []).map((row) => ({ id: row.id, projectId: row.project_id, externalId: row.external_id, name: row.name, currency: row.currency ?? "", active: row.active !== false, lastSyncAt: row.last_sync_at ?? undefined })) as AdAccount[],
    orders: (orders.data ?? []).map((row) => ({ id: row.id, projectId: row.project_id, provider: row.provider, externalId: row.external_id, productId: row.primary_product_id ?? "", productName: row.product_name, status: row.status, paymentMethod: row.payment_method, grossCents: Number(row.gross_cents), reportedGrossCents: row.reported_gross_cents === null || row.reported_gross_cents === undefined ? null : Number(row.reported_gross_cents), currency: row.currency ?? "BRL", nativeGrossAmount: row.native_gross_amount === null || row.native_gross_amount === undefined ? undefined : Number(row.native_gross_amount), currencyConversionStatus: row.currency_conversion_status ?? "converted", feeCents: Number(row.fee_cents), netCents: Number(row.net_cents), buyerHash: row.buyer_hash ?? "", countryCode: row.buyer_country_code ?? undefined, createdAt: row.transaction_at, approvedAt: row.approved_at ?? undefined, utmSource: row.utm_source ?? undefined, utmMedium: row.utm_medium ?? undefined, utmCampaign: row.utm_campaign ?? undefined, utmContent: row.utm_content ?? undefined, utmTerm: row.utm_term ?? undefined, campaignId: row.campaign_id ?? undefined, adsetId: row.adset_id ?? undefined, adId: row.ad_id ?? undefined, placement: row.placement ?? undefined })) as Order[],
    insights: (insights.data ?? []).map((row) => { const raw = (row.raw_metrics ?? {}) as Record<string, unknown>; const account = (adAccounts.data ?? []).find((item) => item.id === row.ad_account_id); return { id: row.external_id, projectId: row.project_id, level: row.level, status: row.level === "account" ? "ACTIVE" : metaStatus(raw), name: row.name, campaignId: row.campaign_id ?? undefined, adsetId: row.adset_id ?? undefined, adId: row.ad_id ?? undefined, adAccountId: row.ad_account_id ?? undefined, adAccountName: account?.name ?? undefined, adAccountCurrency: account?.currency ?? undefined, spendCents: Number(row.spend_cents), reach: Number(row.reach ?? raw.reach ?? 0), frequency: Number(row.frequency ?? raw.frequency ?? 0), impressions: Number(row.impressions), clicks: Number(row.clicks), totalClicks: Number(row.total_clicks ?? raw.total_clicks ?? row.clicks ?? 0), linkClicks: Number(row.link_clicks ?? raw.link_clicks ?? row.clicks ?? 0), pageViews: Number(row.page_views), viewContent: Number(row.view_content ?? raw.view_content ?? 0), initiatedCheckouts: Number(row.initiated_checkouts), videoViews: Number(row.video_views), thruPlays: Number(row.thruplays ?? raw.thruplays ?? 0), video25Views: Number(row.video_p25_views ?? raw.video_p25_views ?? 0), video50Views: Number(row.video_p50_views ?? raw.video_p50_views ?? 0), video75Views: Number(row.video_p75_views ?? raw.video_p75_views ?? 0), video95Views: Number(row.video_p95_views ?? raw.video_p95_views ?? 0), video100Views: Number(row.video_p100_views ?? raw.video_p100_views ?? 0), hookRate: Number(row.hook_rate ?? 0), holdRate: Number(row.hold_rate ?? 0), lastSyncAt: row.synced_at, insightDate: row.insight_date, dailyBudgetCents: raw.daily_budget ? Number(raw.daily_budget) : undefined }; }) as MetaInsight[],
    integrations: (integrations.data ?? []).map((row) => ({ id: row.id, projectId: row.project_id, kind: row.kind, name: row.name, status: row.status, lastEventAt: row.last_event_at ?? undefined, detail: row.detail, config: row.config ?? undefined })) as Integration[],
    metaSnapshots: (snapshots.data ?? []).map((row) => ({ id: row.id, projectId: row.project_id, level: row.level, externalId: row.external_id, name: row.name ?? "", periodStart: row.period_start, periodEnd: row.period_end, capturedAt: row.captured_at, spendCents: Number(row.spend_cents ?? 0), revenueCents: Number(row.revenue_cents ?? 0), netRevenueCents: Number(row.net_revenue_cents ?? 0), sales: Number(row.sales ?? 0), roas: row.roas === null || row.roas === undefined ? null : Number(row.roas), roi: row.roi === null || row.roi === undefined ? null : Number(row.roi) })) as MetaMetricSnapshot[],
    events: (events.data ?? []).map((row) => ({ id: row.id, projectId: row.project_id, occurredAt: row.occurred_at, source: row.source, event: row.event, status: row.status, page: row.page ?? undefined, externalId: row.external_id ?? undefined, message: row.message ?? undefined })) as EventLog[],
  };
}

export function TrackVendasProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [activeProjectId, setActiveProjectId] = useState(demoProjects[0].id);
  const [localProjects, setLocalProjects] = useState(demoProjects);
  const [localIntegrations, setLocalIntegrations] = useState(demoIntegrations);
  const query = useQuery({ queryKey: ["workspace", activeProjectId], queryFn: () => fetchWorkspace(activeProjectId), enabled: hasSupabaseConfig, placeholderData: (previous) => previous });
  const remote = query.data;
  const isDemo = !hasSupabaseConfig;
  const projects = useMemo(() => isDemo ? localProjects : (remote?.projects ?? []), [isDemo, localProjects, remote]);
  const activeProject = projects.find((project) => project.id === activeProjectId) ?? projects[0] ?? emptyProject;
  const budgetChangesQuery = useQuery({ queryKey: ["meta-budget-changes", activeProject.id], queryFn: () => fetchMetaBudgetChanges(activeProject.id), enabled: hasSupabaseConfig && !!activeProject.id });
  const workspaceError = !isDemo && query.error ? (query.error instanceof Error ? query.error.message : "Não foi possível carregar o workspace.") : null;

  const renameProject = useCallback(async (name: string) => {
    const trimmed = name.trim();
    if (!trimmed || trimmed.length > 100) throw new Error("Informe um nome entre 1 e 100 caracteres.");
    const id = activeProject.id;
    if (!id) throw new Error("Selecione um dashboard.");
    if (supabase && !isDemo) {
      const { data, error } = await supabase.from("projects").update({ name: trimmed }).eq("id", id).select("id").maybeSingle();
      if (error) throw error;
      if (!data) throw new Error("Dashboard não encontrado ou sem permissão para editar.");
      queryClient.setQueriesData<Awaited<ReturnType<typeof fetchWorkspace>>>({ queryKey: ["workspace"] }, (cached) => cached ? { ...cached, projects: cached.projects.map((project) => project.id === id ? { ...project, name: trimmed } : project) } : cached);
    } else setLocalProjects((items) => items.map((project) => project.id === id ? { ...project, name: trimmed } : project));
  }, [activeProject.id, isDemo, queryClient]);

  const deleteProject = useCallback(async (confirmation: string) => {
    const id = activeProject.id;
    if (!id || confirmation !== activeProject.name) throw new Error("Digite o nome exato do dashboard para confirmar.");
    if (supabase && !isDemo) {
      const { data, error } = await supabase.from("projects").delete().eq("id", id).select("id").maybeSingle();
      if (error) throw error;
      if (!data) throw new Error("Dashboard não encontrado ou sem permissão para excluir.");
      queryClient.removeQueries({ queryKey: ["workspace", id], exact: true });
      queryClient.removeQueries({ queryKey: ["meta-budget-changes", id], exact: true });
      queryClient.setQueriesData<Awaited<ReturnType<typeof fetchWorkspace>>>({ queryKey: ["workspace"] }, (cached) => cached ? { ...cached, projects: cached.projects.filter((project) => project.id !== id) } : cached);
    } else setLocalProjects((items) => items.filter((project) => project.id !== id));
    setActiveProjectId(projects.find((project) => project.id !== id)?.id ?? "");
  }, [activeProject.id, activeProject.name, isDemo, projects, queryClient]);

  const refresh = useCallback(async () => {
    const [result, budgetChangesResult] = await Promise.all([query.refetch(), budgetChangesQuery.refetch()]);
    if (result.error) throw result.error;
    if (budgetChangesResult.error) throw budgetChangesResult.error;
  }, [budgetChangesQuery, query]);

  const toggleIntegration = useCallback(async (id: string) => {
    const remoteItem = remote?.integrations.find((item) => item.id === id);
    if (supabase && remoteItem) {
      const status = remoteItem.status === "connected" ? "disconnected" : "connected";
      const { error } = await supabase.from("integrations").update({ status }).eq("id", id);
      if (error) throw error;
      await query.refetch();
      return;
    }
    setLocalIntegrations((items) => items.map((item) => item.id === id
      ? { ...item, status: item.status === "connected" ? "disconnected" : "connected", lastEventAt: new Date().toISOString() }
      : item));
  }, [query, remote]);

  const setWebhookToken = useCallback(async (integrationId: string, token: string) => {
    const trimmed = token.trim();
    if (!trimmed) throw new Error("Informe um token antes de salvar.");
    if (!supabase) throw new Error("Conecte o Supabase para cadastrar o token do webhook.");
    const current = remote?.integrations.find((item) => item.id === integrationId);
    if (!current) throw new Error("Integração não encontrada neste dashboard.");
    // Só o hash vai pro banco — o token em texto puro fica só no navegador, o
    // suficiente pra você copiar e colar na plataforma (Wiapy/Hotmart).
    // Match the webhook validator, which normalizes the received header to lowercase.
    const authHash = await sha256Hex(trimmed.toLowerCase());
    const { error } = await supabase.from("integrations").update({ config: { ...(current.config ?? {}), auth_hash: authHash } }).eq("id", integrationId);
    if (error) throw error;
    await query.refetch();
  }, [query, remote?.integrations]);

  const moveIntegration = useCallback(async (integrationId: string, destinationProjectId: string) => {
    const source = remote?.integrations.find((item) => item.id === integrationId) ?? localIntegrations.find((item) => item.id === integrationId);
    if (!source || source.projectId === destinationProjectId) return;
    if (supabase && hasSupabaseConfig) {
      const { error } = await supabase.functions.invoke("integration-move", {
        body: { sourceProjectId: source.projectId, destinationProjectId, kind: source.kind },
      });
      if (error) throw error;
      await query.refetch();
      return;
    }
    setLocalIntegrations((items) => items.map((item) => item.id === integrationId
      ? { ...item, projectId: destinationProjectId }
      : item));
  }, [localIntegrations, query, remote]);

  const updateMetaTaxRate = useCallback(async (ratePercent: number) => {
    const safePercent = Math.min(100, Math.max(0, Number.isFinite(ratePercent) ? ratePercent : 0));
    const bps = Math.round(safePercent * 100);
    if (supabase && hasSupabaseConfig) {
      const { data: updated, error } = await supabase.from("projects").update({ meta_tax_rate_bps: bps }).eq("id", activeProject.id).select("id").maybeSingle();
      if (error) throw error;
      if (!updated) throw new Error("Dashboard ativo não foi encontrado para salvar os custos.");
      await query.refetch();
      return;
    }
    setLocalProjects((items) => items.map((project) => project.id === activeProject.id ? { ...project, metaTaxRateBps: bps } : project));
  }, [activeProject, query]);

  // Ticket médio alimenta a Saúde do Funil (CPV e Custo por IC são definidos como
  // % dele). Null = "ainda não defini", pra distinguir de um valor zerado de verdade.
  const updateTicketMedio = useCallback(async (reais: number | null) => {
    const cents = reais === null || !Number.isFinite(reais) || reais <= 0 ? null : Math.round(reais * 100);
    if (supabase && hasSupabaseConfig) {
      const { data: updated, error } = await supabase.from("projects").update({ ticket_medio_cents: cents }).eq("id", activeProject.id).select("id").maybeSingle();
      if (error) throw error;
      if (!updated) throw new Error("Dashboard ativo não foi encontrado para salvar o ticket médio.");
      await query.refetch();
      return;
    }
    setLocalProjects((items) => items.map((project) => project.id === activeProject.id ? { ...project, ticketMedioCents: cents ?? undefined } : project));
  }, [activeProject, query]);

  const updateDefaultAdAccount = useCallback(async (adAccountId?: string) => {
    const value = adAccountId || null;
    if (supabase && hasSupabaseConfig) {
      // A checagem de dono só faz sentido contra dados reais — em modo demo "remote"
      // nunca é preenchido (a query fica desabilitada), então ela reprovava até a
      // própria conta demo e o "Salvar preferência" nunca saía do lugar.
      if (value) {
        const account = (remote?.adAccounts ?? []).find((item) => item.id === value && item.projectId === activeProject.id);
        if (!account) throw new Error("A conta escolhida não pertence a este dashboard.");
      }
      const { data: updated, error } = await supabase.from("projects").update({ default_ad_account_id: value }).eq("id", activeProject.id).select("id").maybeSingle();
      if (error) throw error;
      if (!updated) throw new Error("Dashboard ativo não foi encontrado para salvar a conta padrão.");
      await query.refetch();
      return;
    }
    setLocalProjects((items) => items.map((project) => project.id === activeProject.id ? { ...project, defaultAdAccountId: value ?? undefined } : project));
  }, [activeProject.id, query, remote?.adAccounts]);

  const updateDefaultProduct = useCallback(async (productId?: string) => {
    const value = productId || null;
    if (supabase && hasSupabaseConfig) {
      if (value) {
        const product = (remote?.products ?? []).find((item) => item.id === value && item.projectId === activeProject.id);
        if (!product) throw new Error("O produto escolhido não pertence a este dashboard.");
      }
      const { data: updated, error } = await supabase.from("projects").update({ default_product_id: value }).eq("id", activeProject.id).select("id").maybeSingle();
      if (error) throw error;
      if (!updated) throw new Error("Dashboard ativo não foi encontrado para salvar o produto padrão.");
      await query.refetch();
      return;
    }
    setLocalProjects((items) => items.map((project) => project.id === activeProject.id ? { ...project, defaultProductId: value ?? undefined } : project));
  }, [activeProject.id, query, remote?.products]);

  const setAdAccountActive = useCallback(async (adAccountId: string, active: boolean) => {
    if (supabase && hasSupabaseConfig) {
      const account = (remote?.adAccounts ?? []).find((item) => item.id === adAccountId && item.projectId === activeProject.id);
      if (!account) throw new Error("Conta de anúncio não encontrada neste dashboard.");
      const { error } = await supabase.from("ad_accounts").update({ active }).eq("id", adAccountId).eq("project_id", activeProject.id);
      if (error) throw error;
      // Uma conta ignorada não pode continuar como conta padrão do dashboard.
      if (!active && activeProject.defaultAdAccountId === adAccountId) {
        await supabase.from("projects").update({ default_ad_account_id: null }).eq("id", activeProject.id);
      }
      await query.refetch();
      return;
    }
    throw new Error("Conecte o Supabase para editar as contas de anúncio.");
  }, [activeProject.defaultAdAccountId, activeProject.id, query, remote?.adAccounts]);

  const updateProjectDomains = useCallback(async (trackingDomain: string, checkoutDomains: string) => {
    const tracking = parseDomains(trackingDomain);
    const checkout = parseDomains(checkoutDomains);
    if (!activeProject.id) throw new Error("Crie um dashboard antes de configurar domínios.");
    if (supabase && hasSupabaseConfig) {
      const { data: updated, error } = await supabase.from("projects").update({ tracking_domains: tracking, checkout_domains: checkout }).eq("id", activeProject.id).select("id").maybeSingle();
      if (error) throw error;
      if (!updated) throw new Error("Dashboard ativo não foi encontrado para salvar os domínios.");
      await query.refetch();
      return;
    }
    setLocalProjects((items) => items.map((project) => project.id === activeProject.id ? { ...project, trackingDomains: tracking, checkoutDomains: checkout } : project));
  }, [activeProject, query]);

  const addProject = useCallback(async (name: string, setup: { adAccount?: string; adAccounts?: string[]; metaProfileId?: string; provider?: string; trackingDomain?: string; checkoutDomain?: string } = {}) => {
    const slug = name.toLocaleLowerCase("pt-BR").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
    const trackingDomains = parseDomains(setup.trackingDomain ?? "");
    const checkoutDomains = parseDomains(setup.checkoutDomain ?? "");
    if (supabase && hasSupabaseConfig) {
      const accountIds = [...new Set([...(setup.adAccounts ?? []), ...(setup.adAccount ? [setup.adAccount] : [])].map((item) => item.replace(/^act_/, "").trim()).filter(Boolean))];
      const data = await metaProfileRequest<{ projectId: string }>({ action: "create-project", name, metaProfileId: setup.metaProfileId ?? null, accountIds, provider: setup.provider, trackingDomains, checkoutDomains });
      if (!data.projectId) throw new Error("A criação não retornou o dashboard.");
      setActiveProjectId(data.projectId);
      await query.refetch();
      return;
    }
    const id = `project-${crypto.randomUUID()}`;
    setLocalProjects((items) => [...items, {
      ...demoProjects[0], id, name, slug, publicKey: `tv_pub_${crypto.randomUUID().replaceAll("-", "").slice(0, 18)}`, webhookToken: `tv_hook_${crypto.randomUUID().replaceAll("-", "").slice(0, 24)}`, trackingDomains, checkoutDomains,
    }]);
    setLocalIntegrations((items) => [...items, ...demoIntegrations.map((item) => ({ ...item, id: `${item.id}-${id}`, projectId: id, status: item.kind === setup.provider || (item.kind === "meta" && (setup.adAccount || setup.adAccounts?.length)) ? "attention" as const : "disconnected" as const, lastEventAt: undefined }))]);
    setActiveProjectId(id);
  }, [query]);

  const availableMetaAccounts = useMemo(() => {
    const source = isDemo ? demoAdAccounts : (remote?.adAccounts ?? []).filter((item) => item.active);
    return Array.from(new Map(source.map((account) => [account.externalId, account])).values());
  }, [isDemo, remote]);

  const value = useMemo<StoreValue>(() => ({
    projects,
    activeProject,
    products: (isDemo ? demoProducts : (remote?.products ?? [])).filter((item) => item.projectId === activeProject.id),
    adAccounts: (isDemo ? demoAdAccounts : (remote?.adAccounts ?? [])).filter((item) => item.projectId === activeProject.id),
    availableMetaAccounts,
    metaSnapshots: (isDemo ? [] : (remote?.metaSnapshots ?? [])).filter((item) => item.projectId === activeProject.id),
    metaBudgetChanges: isDemo ? [] : (budgetChangesQuery.data ?? []),
    orders: (isDemo ? demoOrders : (remote?.orders ?? [])).filter((item) => item.projectId === activeProject.id),
    insights: (isDemo ? demoInsights : (remote?.insights ?? [])).filter((item) => item.projectId === activeProject.id),
    integrations: (isDemo ? localIntegrations : (remote?.integrations ?? [])).filter((item) => item.projectId === activeProject.id),
    events: (isDemo ? demoEvents : (remote?.events ?? [])).filter((item) => item.projectId === activeProject.id),
    daily: isDemo ? demoDaily : [],
    isDemo,
    isLoading: query.isLoading,
    workspaceError,
    setActiveProjectId,
    refresh,
    renameProject,
    deleteProject,
    toggleIntegration,
    moveIntegration,
    setWebhookToken,
    updateMetaTaxRate,
    updateTicketMedio,
    updateDefaultAdAccount,
    updateDefaultProduct,
    setAdAccountActive,
    updateProjectDomains,
    addProject,
  }), [activeProject, availableMetaAccounts, budgetChangesQuery.data, isDemo, localIntegrations, projects, query.isLoading, refresh, renameProject, deleteProject, remote, toggleIntegration, moveIntegration, setWebhookToken, updateMetaTaxRate, updateTicketMedio, updateDefaultAdAccount, updateDefaultProduct, setAdAccountActive, updateProjectDomains, addProject, workspaceError]);

  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>;
}

// O hook compartilha intencionalmente o mesmo módulo do provider para manter sua API coesa.
// eslint-disable-next-line react-refresh/only-export-components
export function useTrackVendas() {
  const value = useContext(StoreContext);
  if (!value) throw new Error("useTrackVendas must be used inside TrackVendasProvider");
  return value;
}
