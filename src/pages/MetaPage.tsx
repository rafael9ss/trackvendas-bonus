import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { useStoredColumns } from "../lib/useStoredColumns";
import { useNavigate } from "react-router-dom";
import { flexRender, getCoreRowModel, getSortedRowModel, useReactTable, type ColumnDef, type ColumnSizingState, type OnChangeFn, type SortingState } from "@tanstack/react-table";
import { AlertTriangle, ArrowDown, ArrowDownUp, ArrowRight, ArrowUp, BarChart3, Check, CheckSquare, ChevronDown, CircleDollarSign, Clock3, Copy, CopyPlus, Download, ExternalLink, Eye, HeartPulse, History, ListFilter, Minus, Pause, Pin, Play, RefreshCw, Search, SlidersHorizontal, Square, Trash2, TrendingDown, TrendingUp, X } from "lucide-react";
import { Filters } from "../components/Filters";
import { PageHeader } from "../components/PageHeader";
import { Toast } from "../components/Toast";
import { OperationFeedback, type OperationState } from "../components/OperationFeedback";
import { downloadCsv } from "../lib/csv";
import { getDateRange, isInDateRange, type DateRange } from "../lib/dateRange";
import { emptyDashboardFilters, filterInsights, filterOrders, isUnattributedSale, type DashboardFilters } from "../lib/filters";
import { evaluateFunnelHealth, isHealthyRow } from "../lib/funnelHealth";
import { enrichInsight, formatMoney, formatPercent, formatRatio } from "../lib/metrics";
import { buildSyncHistory, formatSince } from "../lib/syncHistory";
import { useTrackVendas } from "../store/TrackVendasContext";
import { supabase } from "../lib/supabase";
import type { MetaBudgetChangeSnapshot, MetaInsight } from "../types";
import { editableBudgetCurrency, parseBudgetAmount } from "../lib/metaBudget";

type MetaRow = ReturnType<typeof enrichInsight>;
const tabs = ["Contas", "Campanhas", "Conjuntos", "Anúncios"] as const;
const levelForTab = { Contas: "account", Campanhas: "campaign", Conjuntos: "adset", Anúncios: "ad" } as const;
type Tab = (typeof tabs)[number];
type MetaColumnKey =
  | "budget" | "budgetChange" | "lastSyncAt" | "sales" | "pendingSales" | "pendingCents" | "cpaCents" | "spendCents" | "revenueCents" | "customerPaidCents" | "netRevenueCents" | "profitCents" | "roas" | "roasMeta" | "roasWithTax" | "margin" | "roi" | "roiUtmify"
  | "initiatedCheckouts" | "cpiCents" | "cpcCents" | "cpvCents" | "cpmCents" | "ctr" | "impressions" | "linkClicks" | "totalClicks" | "pageViews" | "viewContent" | "conversionRate" | "costPerPurchaseCents" | "reach" | "frequency" | "videoViews" | "thruPlays" | "video25Views" | "video50Views" | "video75Views" | "video95Views" | "video100Views" | "hookRate" | "holdRate" | "mediaTaxCents" | "totalAdCostCents";

const columnGroups: Array<{ label: string; keys: MetaColumnKey[] }> = [
  { label: "Financeiro", keys: ["sales", "pendingSales", "pendingCents", "cpaCents", "spendCents", "mediaTaxCents", "totalAdCostCents", "revenueCents", "customerPaidCents", "netRevenueCents", "profitCents", "roas", "roasMeta", "roasWithTax", "margin", "roi", "roiUtmify"] },
  { label: "Tráfego", keys: ["impressions", "reach", "frequency", "linkClicks", "totalClicks", "ctr", "cpcCents", "cpvCents", "cpmCents", "pageViews", "viewContent", "conversionRate"] },
  { label: "Funil", keys: ["initiatedCheckouts", "cpiCents", "costPerPurchaseCents"] },
  { label: "Vídeo", keys: ["videoViews", "thruPlays", "video25Views", "video50Views", "video75Views", "video95Views", "video100Views", "hookRate", "holdRate"] },
  { label: "Operação", keys: ["budget", "budgetChange", "lastSyncAt"] },
];
// Ordem e conteúdo iguais à UTMify: a coluna "Faturamento" é o LÍQUIDO
// (bruto − imposto de mídia − taxa de checkout), não o bruto.
// Default enxuto: o essencial pra bater o olho. O resto continua a um clique em "Colunas".
const defaultColumns: MetaColumnKey[] = ["budget", "budgetChange", "sales", "pendingSales", "cpaCents", "spendCents", "netRevenueCents", "profitCents", "roas", "roi", "ctr", "cpcCents", "impressions", "linkClicks"];
const mobilePriorityColumns: MetaColumnKey[] = ["budgetChange", "sales", "pendingSales", "spendCents", "netRevenueCents", "profitCents", "roas"];
const allColumnKeys = columnGroups.flatMap((group) => group.keys);
const columnLabels: Record<MetaColumnKey, string> = {
  budget: "Orçamento", budgetChange: "\u00dalt. atualiza\u00e7\u00e3o", lastSyncAt: "\u00dalt. sync", sales: "Vendas", pendingSales: "Pendentes", pendingCents: "Valor pendente", cpaCents: "CPA", spendCents: "Gastos", mediaTaxCents: "Imposto", totalAdCostCents: "Custo total", revenueCents: "Faturamento bruto", customerPaidCents: "Transacionado (cliente pagou)", netRevenueCents: "Faturamento", profitCents: "Lucro", roas: "ROAS", roasMeta: "ROAS (alias)", roasWithTax: "ROAS c/ imposto", margin: "Margem", roi: "ROI", roiUtmify: "ROI c/ imposto", initiatedCheckouts: "IC", cpiCents: "CPI", cpcCents: "CPC", cpvCents: "CPV", cpmCents: "CPM", ctr: "CTR", impressions: "Impressões", linkClicks: "Cliques no link", totalClicks: "Cliques totais", pageViews: "Vis. de pág.", viewContent: "ViewContent", conversionRate: "Conversão", costPerPurchaseCents: "Custo por compra", reach: "Alcance", frequency: "Frequência", videoViews: "Vídeos 3s", thruPlays: "ThruPlay", video25Views: "Vídeo 25%", video50Views: "Vídeo 50%", video75Views: "Vídeo 75%", video95Views: "Vídeo 95%", video100Views: "Vídeo 100%", hookRate: "Hook", holdRate: "Hold rate",
};

const moneyKeys = new Set<MetaColumnKey>(["cpaCents", "spendCents", "mediaTaxCents", "totalAdCostCents", "revenueCents", "customerPaidCents", "netRevenueCents", "profitCents", "cpcCents", "cpvCents", "cpmCents", "cpiCents", "costPerPurchaseCents", "pendingCents"]);
const percentKeys = new Set<MetaColumnKey>(["margin", "ctr", "conversionRate", "hookRate", "holdRate"]);
const ratioKeys = new Set<MetaColumnKey>(["roas", "roasMeta", "roasWithTax", "roi", "roiUtmify"]);
// Razões de retorno empatam o gasto em 1. Valores entre 0 e 1 representam
// retorno insuficiente e não devem aparecer em verde.
const signedMetricKeys = new Set<MetaColumnKey>(["profitCents", "margin", "roi", "roiUtmify", "roas", "roasMeta", "roasWithTax"]);
const breakEvenAtOneKeys = new Set<MetaColumnKey>(["roi", "roiUtmify", "roas", "roasMeta", "roasWithTax"]);
function signClassFor(key: MetaColumnKey, value: number | string | null | undefined): string {
  if (typeof value !== "number") return "";
  const threshold = breakEvenAtOneKeys.has(key) ? 1 : 0;
  if (value === threshold) return "";
  return value > threshold ? "is-positive-value" : "is-negative-value";
}
function formatMetricValue(key: MetaColumnKey, value: number | string | null | undefined) {
  const resolved = value ?? null;
  if (key === "budget") return formatMoney(resolved as number | null);
  if (key === "budgetChange") return "—";
  if (key === "lastSyncAt") return "—";
  if (moneyKeys.has(key)) return formatMoney(resolved as number | null);
  if (percentKeys.has(key)) return formatPercent(resolved as number | null);
  if (ratioKeys.has(key)) return formatRatio(resolved as number | null);
  return typeof resolved === "number" ? resolved.toLocaleString("pt-BR") : resolved ?? "N/A";
}
const platformOptions = [{ value: "meta", label: "Meta Ads" }, { value: "payt", label: "Payt" }, { value: "vega", label: "Vega" }, { value: "wiapy", label: "Wiapy" }, { value: "hotmart", label: "Hotmart" }, { value: "mundipay", label: "MundiPay" }, { value: "xpag", label: "XPag" }];
const financialTimestamp = (order: { status: string; approvedAt?: string; createdAt: string }) => order.status === "approved" ? order.approvedAt ?? order.createdAt : order.createdAt;

function storageKey(projectId: string, tab: Tab) { return `trackvendas:meta-columns:${projectId}:${levelForTab[tab]}`; }
function sizingStorageKey(projectId: string, tab: Tab) { return `trackvendas:meta-col-sizes:${projectId}:${levelForTab[tab]}`; }
function valueForExport(key: MetaColumnKey, row: MetaRow, budgetChange?: MetaBudgetChangeSnapshot): string | number {
  if (key === "budgetChange") return budgetChange ? formatBudgetChangeText(budgetChange).replaceAll("\n", " · ") : "N/A";
  const value = row[key as keyof MetaRow] as unknown;
  if (value === null || value === undefined) return "N/A";
  if (key === "budget") return row.dailyBudgetCents ? row.dailyBudgetCents / 100 : "N/A";
  if (key === "lastSyncAt") return new Date(String(value)).toLocaleString("pt-BR");
  if (moneyKeys.has(key)) return Number(value) / 100;
  if (percentKeys.has(key)) return Number(value) * 100;
  return typeof value === "number" ? value : String(value);
}

function snapshotBeforeBudgetChange(row: MetaRow, periodStart: string, periodEnd: string) {
  return {
    periodStart,
    periodEnd,
    budgetBeforeCents: Number.isSafeInteger(row.dailyBudgetCents) ? row.dailyBudgetCents as number : null,
    spendCents: Math.round(row.spendCents ?? 0),
    profitCents: Math.round(row.profitCents ?? 0),
    sales: Math.round(row.sales ?? 0),
    roi: typeof row.roi === "number" && Number.isFinite(row.roi) ? row.roi : null,
  };
}

export function MetaPage() {
  const { insights, orders, products, adAccounts, metaSnapshots, metaBudgetChanges, refresh, activeProject } = useTrackVendas();
  const navigate = useNavigate();
  const [syncing, setSyncing] = useState(false);
  const [acting, setActing] = useState("");
  const [notice, setNotice] = useState("");
  const [operation, setOperation] = useState<OperationState | null>(null);
  const [healthMode, setHealthMode] = useState(false);
  const [activeTab, setActiveTab] = useState<Tab>("Campanhas");
  const [query, setQuery] = useState("");
  const deferredQuery = useDeferredValue(query);
  const [statusFilter, setStatusFilter] = useState<"all" | "ACTIVE" | "PAUSED">("all");
  const [dateRange, setDateRange] = useState<DateRange>(() => getDateRange("today"));
  const [filters, setFilters] = useState<DashboardFilters>({ ...emptyDashboardFilters, accountId: activeProject.defaultAdAccountId ?? "", productId: activeProject.defaultProductId ?? "" });
  const [columnsOpen, setColumnsOpen] = useState(false);
  const columnsTriggerRef = useRef<HTMLButtonElement>(null);

  const [mobileExpandedIds, setMobileExpandedIds] = useState<string[]>([]);
  const [sorting, setSorting] = useState<SortingState>([{ id: "spendCents", desc: true }]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [bulkMenuOpen, setBulkMenuOpen] = useState(false);
  const [showSelectedOnly, setShowSelectedOnly] = useState(false);
  const [comparisonOpen, setComparisonOpen] = useState(false);
  const [preview, setPreview] = useState({ open: false, id: "", name: "", url: "", loading: false, error: "" });
  const [pinnedIds, setPinnedIds] = useState<string[]>([]);
  // Recorte estilo UTMify: marcar campanhas (ou conjuntos) e trocar de aba passa
  // a mostrar só os filhos daquela seleção.
  const [drill, setDrill] = useState<{ level: "campaign" | "adset"; ids: string[]; label: string } | null>(null);
  // Largura de coluna ajustável tipo Excel — puxa a borda pra ver o nome da
  // campanha por inteiro. Lembrada por dashboard e por aba, igual às colunas.
  const [columnSizing, setColumnSizing] = useState<ColumnSizingState>({});
  const currentStorageKey = storageKey(activeProject.id, activeTab);
  const sizingKey = sizingStorageKey(activeProject.id, activeTab);

  useEffect(() => {
    setFilters((current) => ({ ...current, accountId: activeProject.defaultAdAccountId ?? "", productId: activeProject.defaultProductId ?? "" }));
  }, [activeProject.id, activeProject.defaultAdAccountId, activeProject.defaultProductId]);

  const defaultColumnsKey = `trackvendas:default-columns:${activeProject.id}`;
  const readColumns = (key: string): MetaColumnKey[] => {
    try {
      const stored = JSON.parse(localStorage.getItem(key) ?? localStorage.getItem(defaultColumnsKey) ?? "null") as unknown;
      return Array.isArray(stored) ? [...new Set(stored.filter((key): key is MetaColumnKey => allColumnKeys.includes(key as MetaColumnKey)))] : defaultColumns;
    } catch { return defaultColumns; }
  };
  const [selectedColumns, setSelectedColumns] = useStoredColumns(currentStorageKey, readColumns);
  const saveDefaultColumns = () => {
    try {
      localStorage.setItem(defaultColumnsKey, JSON.stringify(selectedColumns));
      setNotice("Colunas salvas como padr\u00e3o neste navegador.");
    } catch { setNotice("Falha ao salvar as colunas neste navegador."); }
  };
  useEffect(() => { setColumnsOpen(false); }, [currentStorageKey]);

  useEffect(() => {
    try {
      const stored = JSON.parse(localStorage.getItem(sizingKey) ?? "null") as unknown;
      setColumnSizing(stored && typeof stored === "object" ? stored as ColumnSizingState : {});
    } catch { setColumnSizing({}); }
  }, [sizingKey]);
  // Salva só quando o próprio usuário arrasta uma borda (dentro do setter), não
  // como reação a qualquer mudança de columnSizing — senão o efeito de carregar
  // a largura salva dispararia o de salvar de volta, e um dos dois pode gravar
  // o valor errado antes do outro (curto-circuito comum entre load/save effects).
  const handleColumnSizingChange: OnChangeFn<ColumnSizingState> = useCallback((updater) => {
    setColumnSizing((current) => {
      const next = typeof updater === "function" ? updater(current) : updater;
      localStorage.setItem(sizingKey, JSON.stringify(next));
      return next;
    });
  }, [sizingKey]);
  useEffect(() => { setSelectedIds([]); }, [activeProject.id]);
  useEffect(() => { setBulkMenuOpen(false); setShowSelectedOnly(false); }, [activeProject.id, activeTab]);
  useEffect(() => {
    try { setPinnedIds(JSON.parse(localStorage.getItem(`trackvendas:pinned:${activeProject.id}`) ?? "[]") as string[]); } catch { setPinnedIds([]); }
    setDrill(null);
  }, [activeProject.id]);

  const rangeInsights = useMemo(() => aggregateInsights(filterInsights(insights.filter((item) => !item.insightDate || isInDateRange(item.insightDate, dateRange)), filters, orders)), [dateRange, filters, insights, orders]);
  const latestMetaSync = useMemo(() => {
    const timestamps = rangeInsights.map((item) => Date.parse(item.lastSyncAt)).filter(Number.isFinite);
    return timestamps.length ? Math.max(...timestamps) : null;
  }, [rangeInsights]);
  const mobileColumns = useMemo(() => [...selectedColumns].sort((a, b) => {
    const aRank = mobilePriorityColumns.indexOf(a);
    const bRank = mobilePriorityColumns.indexOf(b);
    return (aRank < 0 ? 100 + selectedColumns.indexOf(a) : aRank) - (bRank < 0 ? 100 + selectedColumns.indexOf(b) : bRank);
  }).filter((key) => key !== "budget"), [selectedColumns]);
  const rangeOrders = useMemo(() => filterOrders(orders.filter((order) => isInDateRange(financialTimestamp(order), dateRange)), filters, insights), [dateRange, filters, insights, orders]);
  const syncHistory = useMemo(() => buildSyncHistory(metaSnapshots, dateRange.start, dateRange.end), [metaSnapshots, dateRange.start, dateRange.end]);
  const latestBudgetChanges = useMemo(() => {
    const latest = new Map<string, MetaBudgetChangeSnapshot>();
    for (const change of metaBudgetChanges) {
      const key = `${change.level}:${change.externalId}`;
      if (!latest.has(key)) latest.set(key, change);
    }
    return latest;
  }, [metaBudgetChanges]);
  // Vendas aprovadas no período sem rastreio de campanha — nunca viram linha aqui
  // (não têm campanha/anúncio). Fica o aviso pra ninguém achar que sumiu.
  const untrackedSales = useMemo(() => orders.filter((order) => isUnattributedSale(order, insights) && isInDateRange(financialTimestamp(order), dateRange)).length, [orders, insights, dateRange]);
  const accountOptions = useMemo(() => adAccounts.filter((account) => account.active).map((account) => ({ value: account.id, label: account.name || account.externalId })), [adAccounts]);
  const productOptions = useMemo(() => products.map((product) => ({ value: product.id, label: product.name })), [products]);
  const drillActive = !!drill && ((drill.level === "campaign" && (activeTab === "Conjuntos" || activeTab === "Anúncios")) || (drill.level === "adset" && activeTab === "Anúncios"));
  const data = useMemo(() => rangeInsights
    .filter((item) => item.level === levelForTab[activeTab])
    .filter((item) => statusFilter === "all" || item.status === statusFilter)
    .filter((item) => {
      if (!drillActive || !drill) return true;
      const parentId = drill.level === "campaign" ? item.campaignId : item.adsetId;
      return !!parentId && drill.ids.includes(parentId);
    })
    .map((item) => enrichInsight(item, rangeOrders, activeProject.metaTaxRateBps))
    .filter((item) => item.name.toLowerCase().includes(deferredQuery.toLowerCase()))
    .filter((item) => !showSelectedOnly || selectedIds.includes(`${item.level}:${item.id}`)), [activeProject.metaTaxRateBps, activeTab, deferredQuery, drill, drillActive, rangeInsights, rangeOrders, selectedIds, showSelectedOnly, statusFilter]);
  // Ticket médio POR PRODUTO, não por dashboard inteiro — descoberto sozinho a
  // partir de quem já comprou (todo o histórico, não só o período filtrado, pra
  // não oscilar). Cada produto vira a média das próprias vendas aprovadas.
  const productTicket = useMemo(() => {
    const totals = new Map<string, { cents: number; count: number }>();
    for (const order of orders) {
      if (order.status !== "approved" || !order.productId) continue;
      const entry = totals.get(order.productId) ?? { cents: 0, count: 0 };
      entry.cents += order.netCents; entry.count += 1;
      totals.set(order.productId, entry);
    }
    const result = new Map<string, number>();
    for (const [productId, { cents, count }] of totals) result.set(productId, Math.round(cents / count));
    return result;
  }, [orders]);
  // Qual produto cada campanha/conjunto/anúncio vende: o mais comum entre as
  // vendas aprovadas já atribuídas a ele (histórico completo). Sem nenhuma venda
  // ainda, fica sem produto conhecido e cai no ticket médio geral do dashboard.
  const attributionProductId = useMemo(() => {
    const counts = new Map<string, Map<string, number>>();
    for (const order of orders) {
      if (order.status !== "approved" || !order.productId) continue;
      const keys = [order.campaignId && `campaign:${order.campaignId}`, order.adsetId && `adset:${order.adsetId}`, order.adId && `ad:${order.adId}`].filter((key): key is string => Boolean(key));
      for (const key of keys) {
        const inner = counts.get(key) ?? new Map<string, number>();
        inner.set(order.productId, (inner.get(order.productId) ?? 0) + 1);
        counts.set(key, inner);
      }
    }
    const result = new Map<string, string>();
    for (const [key, inner] of counts) {
      let best: string | undefined; let bestCount = 0;
      for (const [productId, count] of inner) if (count > bestCount) { best = productId; bestCount = count; }
      if (best) result.set(key, best);
    }
    return result;
  }, [orders]);
  // Um "veredito" por linha (CTR/CPM/CPC/CPV/Custo por IC/%Checkout/%Compradores/
  // Conv. da Página) contra as faixas do playbook de tráfego pago. CPV e Custo por
  // IC usam o ticket médio do produto que a campanha vende — sem venda nenhuma
  // ainda pra saber qual produto é, cai no ticket médio geral do dashboard.
  const healthRows = useMemo(() => data.map((row) => {
    const productId = attributionProductId.get(`${row.level}:${row.id}`);
    const ticket = (productId ? productTicket.get(productId) : undefined) ?? activeProject.ticketMedioCents;
    const metrics = evaluateFunnelHealth(row, ticket);
    return { row, metrics, healthy: isHealthyRow(metrics) };
  }), [data, activeProject.ticketMedioCents, attributionProductId, productTicket]);
  const healthyCount = healthRows.filter((item) => item.healthy).length;

  const performSync = useCallback(async (afterAction = false) => {
    if (!supabase) throw new Error("Conecte o Supabase para sincronizar dados reais.");
    setOperation({ kind: "loading", title: afterAction ? "Confirmando a alteração" : "Consultando a Meta Ads", detail: afterAction ? "Buscando o novo estado da campanha na Meta." : "Buscando contas, campanhas e métricas do período selecionado." });
    const { data, error } = await supabase.functions.invoke("meta-sync", { body: { projectId: activeProject.id, start: dateRange.start, end: dateRange.end } });
    if (error || data?.ok !== true || !data?.results?.length) throw new Error(data?.error ?? data?.results?.find((item: { ok: boolean }) => !item.ok)?.error ?? error?.message ?? "Não foi possível sincronizar a Meta.");
    setOperation({ kind: "loading", title: "Atualizando o painel", detail: "Conferindo vendas e aplicando as métricas mais recentes." });
    await refresh();
  }, [activeProject.id, dateRange.end, dateRange.start, refresh]);
  const syncMeta = useCallback(async () => {
    if (syncing || acting) return;
    const startedAt = performance.now();
    setSyncing(true); setNotice("");
    try {
      await performSync();
      const seconds = ((performance.now() - startedAt) / 1000).toLocaleString("pt-BR", { maximumFractionDigits: 1 });
      setOperation({ kind: "success", title: "Meta Ads sincronizado", detail: `Dados do período atualizados em ${seconds} s.` });
    } catch (error) {
      setOperation({ kind: "error", title: "Sincronização não concluída", detail: error instanceof Error ? error.message : "Tente novamente." });
    } finally { setSyncing(false); }
  }, [acting, performSync, syncing]);
  const updateMeta = useCallback(async (row: MetaRow, action: "status" | "budget" | "bid-cap", value: string | number) => {
    if (acting || syncing) return;
    if (!supabase) { setOperation({ kind: "error", title: "Alteração indisponível", detail: "Conecte o Supabase antes de alterar campanhas reais." }); return; }
    const label = action === "status" ? (value === "PAUSED" ? "pausar" : "reativar") : action === "budget" ? `definir orçamento diário de ${rowBudget(Number(value), row.adAccountCurrency)} (${row.adAccountCurrency})` : `definir bid cap de ${rowBudget(Number(value), row.adAccountCurrency)}`;
    if (!window.confirm(`Confirma ${label} em “${row.name}”? Esta ação altera sua conta Meta.`)) return;
    setActing(`${action}-${row.id}`); setNotice("");
    setOperation({ kind: "loading", title: "Enviando alteração à Meta", detail: `${row.name}: aguardando confirmação da plataforma.` });
    let accepted = false;
    try {
      const beforeSnapshot = action === "budget" ? snapshotBeforeBudgetChange(row, dateRange.start, dateRange.end) : undefined;
      const { data: response, error } = await supabase.functions.invoke("meta-actions", { body: { projectId: activeProject.id, objectId: row.id, name: row.name, level: row.level, action, currency: row.adAccountCurrency, ...(action === "status" ? { status: value } : action === "budget" ? { dailyBudgetCents: value, beforeSnapshot } : { bidCapCents: value }) } });
      if (error || response?.ok !== true) throw new Error(response?.error ?? error?.message ?? "Não foi possível concluir a ação.");
      accepted = true;
      if (action === "status" && response.statusConfirmed !== true) throw new Error("O servidor recebeu a solicitação, mas ainda não confirmou o status diretamente na Meta.");
      if (action === "status" || action === "budget") await refresh(); else await performSync(true);
      const snapshotWarning = action === "budget" && response?.snapshotSaved === false ? ` ${response.snapshotWarning ?? "O retrato anterior não foi salvo."}` : "";
      setOperation({ kind: "success", title: action === "status" ? value === "PAUSED" ? "Veiculação pausada" : "Veiculação ativada" : action === "budget" ? "Orçamento atualizado" : "Bid cap atualizado", detail: `${row.name}: alteração confirmada e painel atualizado.${snapshotWarning}` });
    } catch (error) { setOperation({ kind: "error", title: accepted ? "Alteração enviada; painel pendente" : "Alteração não concluída", detail: accepted ? `A Meta aceitou a alteração, mas o painel não atualizou: ${error instanceof Error ? error.message : "tente sincronizar novamente"}.` : error instanceof Error ? error.message : "Tente novamente." }); }
    finally { setActing(""); }
  }, [acting, activeProject.id, dateRange.end, dateRange.start, performSync, refresh, syncing]);
  const requestBudget = useCallback(async (row: MetaRow) => {
    if (row.level === "ad") { setNotice("O orçamento é definido na campanha ou no conjunto, não no anúncio."); return; }
    if (!editableBudgetCurrency(row.adAccountCurrency)) { setNotice("Sincronize a conta para confirmar sua moeda (BRL ou USD)."); return; }
    const current = row.dailyBudgetCents ? (row.dailyBudgetCents / 100).toFixed(2).replace(".", ",") : "";
    const answer = window.prompt(`Novo orçamento diário para “${row.name}” (${row.adAccountCurrency} — moeda da conta, sem conversão):`, current);
    if (!answer) return;
    const cents = parseBudgetAmount(answer);
    if (!Number.isSafeInteger(cents)) { setNotice(`Informe pelo menos 1,00 ${row.adAccountCurrency}, sem separador de milhares.`); return; }
    await updateMeta(row, "budget", cents);
  }, [updateMeta]);
  const openCreativePreview = useCallback(async (row: MetaRow) => {
    if (!supabase) { setNotice("Conecte o Supabase para ver o criativo."); return; }
    setPreview({ open: true, id: row.id, name: row.name, url: "", loading: true, error: "" });
    try {
      const { data: response, error } = await supabase.functions.invoke("meta-ad-preview", { body: { projectId: activeProject.id, adId: row.id } });
      if (error || response?.ok === false) throw new Error(response?.error ?? error?.message ?? "Não foi possível carregar o criativo.");
      setPreview({ open: true, id: row.id, name: row.name, url: response.previewUrl, loading: false, error: "" });
    } catch (error) {
      setPreview({ open: true, id: row.id, name: row.name, url: "", loading: false, error: error instanceof Error ? error.message : "Não foi possível carregar o criativo." });
    }
  }, [activeProject.id]);

  const selectedRows = useMemo(() => data.filter((row) => selectedIds.includes(`${row.level}:${row.id}`)), [data, selectedIds]);
  const selectedCountByTab = useMemo(() => Object.fromEntries(tabs.map((tab) => [tab, selectedIds.filter((key) => key.startsWith(`${levelForTab[tab]}:`)).length])) as Record<Tab, number>, [selectedIds]);
  const allVisibleSelected = data.length > 0 && data.every((row) => selectedIds.includes(`${row.level}:${row.id}`));
  function clearCurrentSelection() {
    setSelectedIds((current) => current.filter((key) => !key.startsWith(`${levelForTab[activeTab]}:`)));
  }
  function toggleRow(row: MetaRow) {
    const key = `${row.level}:${row.id}`;
    setSelectedIds((current) => current.includes(key) ? current.filter((item) => item !== key) : [...current, key]);
  }
  const toggleAllVisible = useCallback(() => {
    const keys = data.map((row) => `${row.level}:${row.id}`);
    setSelectedIds((current) => allVisibleSelected ? current.filter((key) => !keys.includes(key)) : [...new Set([...current, ...keys])]);
  }, [allVisibleSelected, data]);
  // Ao trocar de aba, a seleção permanece em cada nível. A seleção atual ainda
  // define o recorte das abas filhas (campanha → anúncios daquela campanha).
  function changeTab(tab: Tab) {
    if (tab === activeTab) return;
    if (activeTab === "Campanhas" && (tab === "Conjuntos" || tab === "Anúncios")) {
      const picked = selectedRows.filter((row) => row.level === "campaign");
      setDrill(picked.length ? { level: "campaign", ids: picked.map((row) => row.id), label: picked.length === 1 ? picked[0].name : `${picked.length} campanhas` } : null);
    } else if (activeTab === "Conjuntos" && tab === "Anúncios") {
      const picked = selectedRows.filter((row) => row.level === "adset");
      if (picked.length) setDrill({ level: "adset", ids: picked.map((row) => row.id), label: picked.length === 1 ? picked[0].name : `${picked.length} conjuntos` });
    } else if (tab === "Contas" || tab === "Campanhas") {
      setDrill(null);
    } else if (tab === "Conjuntos") {
      setDrill((current) => (current && current.level === "adset" ? null : current));
    }
    setActiveTab(tab);
  }
  function openInManager() {
    if (!selectedRows.length) { setNotice("Selecione ao menos um item para abrir no Gerenciador da Meta."); return; }
    const level = selectedRows[0].level;
    const account = adAccounts.find((item) => item.id === selectedRows[0].adAccountId)?.externalId;
    if (!account) { setNotice("A conta de anúncio deste item não foi identificada."); return; }
    const route = level === "account" ? "campaigns" : level === "campaign" ? "campaigns" : level === "adset" ? "adsets" : "ads";
    const params = new URLSearchParams({ act: account.replace(/^act_/, "") });
    if (level !== "account") params.set(`selected_${level === "adset" ? "adset" : level}_ids`, selectedRows.map((row) => row.id).join(","));
    window.open(`https://www.facebook.com/adsmanager/manage/${route}?${params.toString()}`, "_blank", "noopener,noreferrer");
  }
  async function copySelectedId() {
    if (!selectedRows.length) { setNotice("Selecione um item para copiar o ID."); return; }
    try { await navigator.clipboard.writeText(selectedRows.map((row) => row.id).join("\n")); setNotice(`${selectedRows.length} ID(s) copiado(s).`); } catch { setNotice("Não foi possível copiar automaticamente."); }
  }
  function togglePinSelected() {
    if (!selectedRows.length) { setNotice("Selecione ao menos um item para fixar."); return; }
    const keys = selectedRows.map((row) => `${row.level}:${row.id}`);
    const next = [...new Set([...pinnedIds, ...keys])];
    setPinnedIds(next); localStorage.setItem(`trackvendas:pinned:${activeProject.id}`, JSON.stringify(next)); setNotice("Seleção fixada neste navegador.");
  }
  async function runBulkAction(action: "status" | "budget" | "bid-cap" | "duplicate" | "delete", value?: string | number) {
    if (acting || syncing) return;
    if (!supabase) { setNotice("Conecte o Supabase antes de alterar campanhas."); return; }
    if (!selectedRows.length) { setNotice("Selecione ao menos um item."); return; }
    if (["status", "budget", "bid-cap", "duplicate", "delete"].includes(action) && selectedRows.some((row) => row.level === "account")) { setNotice("Ações de gerenciamento ficam disponíveis para campanhas, conjuntos e anúncios; contas são somente leitura."); return; }
    if (["budget", "bid-cap"].includes(action) && selectedRows.some((row) => row.level === "ad")) { setNotice("O orçamento e o bid cap são definidos na campanha ou no conjunto, não no anúncio."); return; }
    if (action === "duplicate" && (selectedRows.length !== 1 || selectedRows[0].level !== "campaign")) { setNotice("Selecione uma única campanha para duplicar."); return; }
    if (action === "budget" || action === "bid-cap") {
      const currencies = new Set(selectedRows.map((row) => row.adAccountCurrency?.toUpperCase()));
      const currency = selectedRows[0].adAccountCurrency?.toUpperCase();
      if (currencies.size !== 1 || !editableBudgetCurrency(currency)) { setNotice("Selecione itens de uma única moeda confirmada (BRL ou USD)."); return; }
      const answer = window.prompt(`${action === "budget" ? "Novo orçamento diário" : "Novo bid cap"} (${currency}, por item, sem conversão):`);
      if (!answer) return;
      const cents = parseBudgetAmount(answer);
      if (!Number.isSafeInteger(cents)) { setNotice(`Informe pelo menos 1,00 ${currency}, sem separador de milhares.`); return; }
      if (!window.confirm(`Aplicar ${rowBudget(cents, currency)} (${currency}) em cada um dos ${selectedRows.length} itens?`)) return;
      value = cents;
    }
    if (["status", "duplicate", "delete"].includes(action) && !window.confirm(action === "delete" ? "Excluir os itens selecionados na Meta? Esta ação não pode ser desfeita." : action === "duplicate" ? "Duplicar a campanha selecionada na Meta?" : `Alterar o status de ${selectedRows.length} item(ns)?`)) return;
    setActing("bulk"); setNotice(""); setBulkMenuOpen(false);
    try {
      const failures: string[] = [];
      const failedIds: string[] = [];
      const snapshotWarnings: string[] = [];
      for (const [index, row] of selectedRows.entries()) {
        setOperation({ kind: "loading", title: "Aplicando ação na Meta", detail: `${index + 1} de ${selectedRows.length}: ${row.name}` });
        const beforeSnapshot = action === "budget" ? snapshotBeforeBudgetChange(row, dateRange.start, dateRange.end) : undefined;
        const body = { projectId: activeProject.id, objectId: row.id, name: row.name, level: row.level, action, currency: row.adAccountCurrency, ...(action === "status" ? { status: value ?? "ACTIVE" } : action === "budget" ? { dailyBudgetCents: value, beforeSnapshot } : action === "bid-cap" ? { bidCapCents: value } : {}) };
        try {
          const { data: response, error } = await supabase.functions.invoke("meta-actions", { body });
          if (error || response?.ok !== true || (action === "status" && response.statusConfirmed !== true)) { failures.push(row.name); failedIds.push(`${row.level}:${row.id}`); }
          else if (action === "budget" && response.snapshotSaved === false) snapshotWarnings.push(row.name);
        } catch { failures.push(row.name); failedIds.push(`${row.level}:${row.id}`); }
      }
      const completed = selectedRows.length - failures.length;
      if (action === "delete") setSelectedIds((current) => current.filter((key) => !selectedRows.some((row) => key === `${row.level}:${row.id}` && !failedIds.includes(key))));
      if (completed) {
        try { if (action === "status" || action === "budget") await refresh(); else await performSync(true); }
        catch { setOperation({ kind: "error", title: "Ação enviada; painel pendente", detail: `${completed} item(ns) alterado(s), mas não foi possível atualizar o painel. Use Sincronizar para conferir.` }); return; }
      }
      const snapshotWarning = snapshotWarnings.length ? ` O retrato anterior não foi salvo para: ${snapshotWarnings.join(", ")}.` : "";
      setOperation(failures.length ? { kind: "error", title: completed ? "Ação concluída parcialmente" : "Nenhum item alterado", detail: `${completed} de ${selectedRows.length} concluído(s). Falharam: ${failures.join(", ")}.${snapshotWarning}` } : { kind: "success", title: "Ação concluída na Meta", detail: `${completed} ${completed === 1 ? "item atualizado" : "itens atualizados"} e painel sincronizado.${snapshotWarning}` });
    } catch (error) { setOperation({ kind: "error", title: "Ação não concluída", detail: error instanceof Error ? error.message : "Tente novamente." }); }
    finally { setActing(""); setBulkMenuOpen(false); }
  }

  const columns = useMemo<ColumnDef<MetaRow>[]>(() => {
    const fixed: ColumnDef<MetaRow>[] = [
      { id: "select", size: 46, enableResizing: false, header: () => <button type="button" className="select-all-button" onClick={toggleAllVisible} aria-label={allVisibleSelected ? "Desmarcar todos" : "Selecionar todos"}>{allVisibleSelected ? <CheckSquare size={17} /> : <Square size={17} />}</button>, enableSorting: false, cell: ({ row }) => <input className="row-checkbox" type="checkbox" checked={selectedIds.includes(`${row.original.level}:${row.original.id}`)} onChange={() => toggleRow(row.original)} aria-label={`Selecionar ${row.original.name}`} /> },
      { accessorKey: "status", size: 124, enableResizing: false, header: "Status", cell: ({ row }) => { const pending = acting === `status-${row.original.id}`; return <button className={`status-toggle ${row.original.status === "ACTIVE" ? "is-on" : ""}`} type="button" onClick={() => void updateMeta(row.original, "status", row.original.status === "ACTIVE" ? "PAUSED" : "ACTIVE")} disabled={row.original.status === "UNKNOWN" || row.original.level === "account" || !!acting || syncing} aria-busy={pending} title={row.original.status === "UNKNOWN" ? "Sincronize para confirmar o status na Meta" : row.original.level === "account" ? "Status da conta somente leitura" : pending ? "Aguardando confirmação da Meta" : row.original.status === "ACTIVE" ? "Pausar" : "Reativar"} aria-label={row.original.status === "UNKNOWN" ? `Status de ${row.original.name} não confirmado` : pending ? `Alterando status de ${row.original.name}` : row.original.level === "account" ? `${row.original.name}: status ${row.original.status === "ACTIVE" ? "ativo" : "pausado"}, somente leitura` : `${row.original.status === "ACTIVE" ? "Pausar" : "Reativar"} ${row.original.name}`}>{pending ? <RefreshCw size={13} className="refresh-spinning" /> : row.original.status === "ACTIVE" ? <Play size={11} /> : <Pause size={11} />} {pending ? "Alterando…" : row.original.status === "UNKNOWN" ? "Não confirmado" : row.original.status === "ACTIVE" ? "Ativo" : "Pausado"}</button>; } },
      { accessorKey: "name", size: 280, minSize: 160, maxSize: 560, header: activeTab === "Contas" ? "Conta" : activeTab.slice(0, -1), cell: ({ row }) => <div className="entity-cell"><strong title={row.original.name}>{row.original.name}</strong><small>{row.original.id}</small>{row.original.level === "ad" ? <button type="button" className="table-action" onClick={() => void openCreativePreview(row.original)} disabled={preview.loading && preview.id === row.original.id}><Eye size={12} /> Ver criativo</button> : null}</div> },
    ];
    const metricColumns = selectedColumns.map((key): ColumnDef<MetaRow> => ({ ...(key === "budget" ? { id: key, accessorFn: (row) => row.dailyBudgetCents ?? null } : key === "budgetChange" ? { id: key, accessorFn: (row) => latestBudgetChanges.get(`${row.level}:${row.id}`), enableSorting: false } : { accessorKey: key }), size: key === "budgetChange" ? 290 : key === "lastSyncAt" ? 176 : moneyKeys.has(key) ? 174 : 140, minSize: key === "budgetChange" ? 250 : moneyKeys.has(key) ? 130 : 90, maxSize: 380, header: columnLabels[key], cell: ({ getValue, row }) => {
      const value = getValue() as number | string | null | MetaBudgetChangeSnapshot | undefined;
      if (key === "budgetChange") {
        const snapshot = value as MetaBudgetChangeSnapshot | undefined;
        if (!snapshot) return <span className="budget-change-empty">—</span>;
        return <div className="budget-change-cell" title={formatBudgetChangeTitle(snapshot, row.original.adAccountCurrency)}>
          <span>Gasto: {formatMoney(snapshot.spendCents)} | Lucro: {formatMoney(snapshot.profitCents)} | Vendas: {snapshot.sales.toLocaleString("pt-BR")}</span>
          <span>ROI: {formatRatio(snapshot.roi)}</span>
          <span className="budget-change-cell__time"><Clock3 size={12} /> {formatBudgetChangeTime(snapshot.changedAt)}</span>
        </div>;
      }
      const metricValue = value as number | string | null | undefined;
      if (key === "budget") { const currency = row.original.adAccountCurrency; const canEdit = editableBudgetCurrency(currency); return <div className="budget-cell"><span>{rowBudget(value as number | null, currency)}<small>Diário</small></span><button type="button" className="budget-edit-button" onClick={() => void requestBudget(row.original)} disabled={row.original.level === "ad" || !canEdit || !!acting || syncing} aria-busy={acting === `budget-${row.original.id}`} title={row.original.level === "ad" ? "O orçamento é definido na campanha ou no conjunto" : canEdit ? "Alterar orçamento diário" : `Alteração desativada para conta ${currency ?? "sem moeda identificada"}`}>{acting === `budget-${row.original.id}` ? <RefreshCw size={15} className="refresh-spinning" /> : <CircleDollarSign size={15} />}</button></div>; }
      if (key === "lastSyncAt") return value ? formatSyncCell(String(value)) : "N/A";
      if (moneyKeys.has(key)) { const formatted = formatMoney(metricValue as number | null); return signedMetricKeys.has(key) ? <span className={signClassFor(key, metricValue)}>{formatted}</span> : formatted; }
      if (percentKeys.has(key)) { const formatted = formatPercent(metricValue as number | null); return signedMetricKeys.has(key) ? <span className={signClassFor(key, metricValue)}>{formatted}</span> : formatted; }
      if (ratioKeys.has(key)) { const formatted = formatRatio(metricValue as number | null); return signedMetricKeys.has(key) ? <span className={signClassFor(key, metricValue)}>{formatted}</span> : formatted; }
      if (key === "pendingSales" && typeof value === "number" && value > 0) return <span className="value-pending">{value.toLocaleString("pt-BR")}</span>;
      return typeof value === "number" ? value.toLocaleString("pt-BR") : value ?? "N/A";
    } }));
    return [...fixed, ...metricColumns];
  }, [acting, activeTab, allVisibleSelected, latestBudgetChanges, openCreativePreview, preview.id, preview.loading, requestBudget, selectedColumns, selectedIds, syncing, toggleAllVisible, updateMeta]);

  // Linha de somatório do rodapé, igual à UTMify: soma o que é somável e RECALCULA
  // CPA/ROAS/ROI/Margem a partir dos totais (não é a média das razões de cada linha).
  const totals = useMemo(() => {
    const sumBy = (fn: (row: MetaRow) => number | null | undefined) => data.reduce((total, row) => total + (fn(row) ?? 0), 0);
    const sales = sumBy((row) => row.sales);
    const spendCents = sumBy((row) => row.spendCents);
    const totalAdCostCents = sumBy((row) => row.totalAdCostCents);
    const revenueCents = sumBy((row) => row.revenueCents);
    const netRevenueCents = sumBy((row) => row.netRevenueCents);
    const profitCents = sumBy((row) => row.profitCents);
    const impressions = sumBy((row) => row.impressions);
    const linkClicks = sumBy((row) => row.linkClicks);
    const pageViews = sumBy((row) => row.pageViews);
    const initiatedCheckouts = sumBy((row) => row.initiatedCheckouts);
    const videoViews = sumBy((row) => row.videoViews);
    const thruPlays = sumBy((row) => row.thruPlays);
    const reach = data.reduce((max, row) => Math.max(max, row.reach ?? 0), 0);
    const values: Partial<Record<MetaColumnKey, number | null>> = {
      sales, pendingSales: sumBy((row) => row.pendingSales), pendingCents: sumBy((row) => row.pendingCents),
      spendCents, mediaTaxCents: sumBy((row) => row.mediaTaxCents), totalAdCostCents,
      revenueCents, customerPaidCents: data.some((row) => row.customerPaidCents === null) ? null : sumBy((row) => row.customerPaidCents), netRevenueCents, profitCents,
      cpaCents: sales > 0 ? Math.round(spendCents / sales) : null,
      costPerPurchaseCents: sales > 0 ? Math.round(spendCents / sales) : null,
      roas: spendCents > 0 ? revenueCents / spendCents : null,
      roasMeta: spendCents > 0 ? revenueCents / spendCents : null,
      roasWithTax: totalAdCostCents > 0 ? revenueCents / totalAdCostCents : null,
      roi: spendCents > 0 ? netRevenueCents / spendCents : null,
      roiUtmify: totalAdCostCents > 0 ? netRevenueCents / totalAdCostCents : null,
      margin: netRevenueCents > 0 ? profitCents / netRevenueCents : null,
      impressions, reach, linkClicks, totalClicks: sumBy((row) => row.totalClicks), pageViews,
      viewContent: sumBy((row) => row.viewContent), initiatedCheckouts, videoViews, thruPlays,
      video25Views: sumBy((row) => row.video25Views), video50Views: sumBy((row) => row.video50Views),
      video75Views: sumBy((row) => row.video75Views), video95Views: sumBy((row) => row.video95Views), video100Views: sumBy((row) => row.video100Views),
      ctr: impressions > 0 ? linkClicks / impressions : null,
      cpcCents: linkClicks > 0 ? Math.round(spendCents / linkClicks) : null,
      cpvCents: pageViews > 0 ? Math.round(spendCents / pageViews) : null,
      cpmCents: impressions > 0 ? Math.round((spendCents / impressions) * 1000) : null,
      cpiCents: initiatedCheckouts > 0 ? Math.round(spendCents / initiatedCheckouts) : null,
      conversionRate: linkClicks > 0 ? sales / linkClicks : null,
      frequency: reach > 0 ? impressions / reach : null,
      hookRate: impressions > 0 ? videoViews / impressions : null,
      holdRate: videoViews > 0 ? thruPlays / videoViews : null,
      budget: data.some((row) => typeof row.dailyBudgetCents === "number" && row.dailyBudgetCents > 0) ? sumBy((row) => row.dailyBudgetCents) : null,
    };
    return values;
  }, [data]);

  const table = useReactTable({
    data, columns,
    state: { sorting, columnSizing },
    onSortingChange: setSorting,
    onColumnSizingChange: handleColumnSizingChange,
    columnResizeMode: "onChange",
    enableColumnResizing: true,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
  });

  function toggleColumn(key: MetaColumnKey) { setSelectedColumns((current) => current.includes(key) ? current.filter((item) => item !== key) : [...current, key]); }
  function closeColumns() { setColumnsOpen(false); columnsTriggerRef.current?.focus(); }
  function exportRows() {
    const keys = ["status", "name", ...selectedColumns];
    downloadCsv("trackvendas-meta.csv", data.map((row) => Object.fromEntries(keys.map((key) => [key === "status" ? "Status" : key === "name" ? "Nome" : columnLabels[key as MetaColumnKey], key === "status" || key === "name" ? row[key as keyof MetaRow] as string : valueForExport(key as MetaColumnKey, row, latestBudgetChanges.get(`${row.level}:${row.id}`))]))));
  }

  return <div className="page meta-page">
    <PageHeader eyebrow="Aquisição" title="Meta Ads" description="Analise contas, campanhas, conjuntos e anúncios sem abrir o Gerenciador de Anúncios." actions={<><button className="button button--secondary" type="button" onClick={exportRows}><Download size={16} /> Exportar</button><button className="button button--primary" type="button" onClick={() => void syncMeta()} disabled={syncing || !!acting} aria-busy={syncing}><RefreshCw size={16} className={syncing ? "refresh-spinning" : undefined} /> {syncing ? "Sincronizando…" : "Sincronizar"}</button></>} />
    <OperationFeedback value={operation} onDismiss={() => setOperation(null)} />
    <Toast text={notice} onDismiss={() => setNotice("")} />
    <div className="level-tabs">{tabs.map((tab) => { const selectedCount = selectedCountByTab[tab]; return <button type="button" key={tab} className={activeTab === tab ? "is-active" : ""} onClick={() => changeTab(tab)} aria-label={`${tab}, ${selectedCount} ${selectedCount === 1 ? "item selecionado" : "itens selecionados"}`} aria-current={activeTab === tab ? "page" : undefined}>{tab}<span className="level-tabs__total" aria-hidden="true">{new Set(insights.filter((item) => item.level === levelForTab[tab]).map((item) => item.id)).size}</span>{selectedCount > 0 ? <span className="level-tabs__selected" aria-hidden="true" title={`${selectedCount} selecionado(s)`}><Check size={10} />{selectedCount}</span> : null}</button>; })}</div>
    {drillActive && drill ? <div className="drill-scope"><ListFilter size={14} /><span>Mostrando só {activeTab.toLowerCase()} de <strong>{drill.label}</strong></span><button type="button" onClick={() => setDrill(null)} aria-label="Limpar recorte de campanha"><X size={13} /></button></div> : null}
    <Filters updatedAt={latestMetaSync === null ? "Sem dados Meta para os filtros" : `Última atualização Meta recebida em ${new Date(latestMetaSync).toLocaleString("pt-BR")}`} dateRange={dateRange} onDateRangeChange={setDateRange} filters={filters} onFiltersChange={setFilters} accountOptions={accountOptions} productOptions={productOptions} platformOptions={platformOptions} defaultPeriod="today" onClear={() => { setStatusFilter("all"); setFilters(emptyDashboardFilters); setShowSelectedOnly(false); }} />
    <section className={`meta-overview${activeTab === "Contas" ? " meta-overview--accounts" : ""}`} aria-label={`Totais das ${activeTab.toLowerCase()} exibidas`}>
      <div className="meta-overview__heading"><strong>Desempenho no período</strong><span>{data.length} {data.length === 1 ? "linha exibida" : "linhas exibidas"}{data.length && activeTab !== "Contas" ? ` · ${totals.sales ?? 0} vendas · CPA ${formatMoney(totals.cpaCents ?? null)}` : ""}</span></div>
      {activeTab === "Contas" ? <div className="meta-overview__metrics">
        <div><span>Gasto em anúncios</span><strong>{data.length ? formatMoney(totals.spendCents ?? null) : "—"}</strong></div>
        <div><span>Impressões</span><strong>{data.length ? (totals.impressions ?? 0).toLocaleString("pt-BR") : "—"}</strong></div>
        <div><span>Cliques no link</span><strong>{data.length ? (totals.linkClicks ?? 0).toLocaleString("pt-BR") : "—"}</strong></div>
        <div><span>CTR</span><strong>{data.length ? formatPercent(totals.ctr ?? null) : "—"}</strong></div>
      </div> : <div className="meta-overview__metrics">
        <div><span>Gasto em anúncios</span><strong>{data.length ? formatMoney(totals.spendCents ?? null) : "—"}</strong></div>
        <div><span>Faturamento</span><strong>{data.length ? formatMoney(totals.netRevenueCents ?? null) : "—"}</strong></div>
        <div><span>Lucro</span><strong className={data.length ? signClassFor("profitCents", totals.profitCents) : undefined}>{data.length ? formatMoney(totals.profitCents ?? null) : "—"}</strong></div>
        <div><span>ROAS</span><strong className={data.length ? signClassFor("roas", totals.roas) : undefined}>{data.length ? formatRatio(totals.roas ?? null) : "—"}</strong></div>
      </div>}
    </section>
    {selectedCountByTab[activeTab] || showSelectedOnly ? <div className="meta-selection-toolbar">
      <div className="meta-selection-info"><strong>{selectedCountByTab[activeTab] ? `${selectedCountByTab[activeTab]} ${selectedCountByTab[activeTab] === 1 ? "item selecionado" : "itens selecionados"}` : "Nenhum item selecionado"}</strong>{selectedRows.length < selectedCountByTab[activeTab] ? <span> · {selectedRows.length} {selectedRows.length === 1 ? "visível" : "visíveis"} neste filtro</span> : null}{pinnedIds.length ? <span> · {pinnedIds.length} {pinnedIds.length === 1 ? "fixado" : "fixados"}</span> : null}</div>
      {selectedCountByTab[activeTab] ? <button type="button" className="button button--quiet" onClick={clearCurrentSelection}><X size={15} /> Desmarcar</button> : null}
      {showSelectedOnly ? <button type="button" className="button button--quiet" onClick={() => setShowSelectedOnly(false)}><ListFilter size={15} /> Mostrar todos</button> : null}
      {selectedRows.length ? <>
        <button type="button" className="button button--quiet" onClick={openInManager}><ExternalLink size={15} /> Abrir no Gerenciador</button>
        <div className="bulk-actions-wrap"><button type="button" className="button button--quiet" onClick={() => setBulkMenuOpen((open) => !open)} aria-expanded={bulkMenuOpen} disabled={!!acting || syncing}><SlidersHorizontal size={16} /> Ações <ChevronDown size={13} /></button>
          {bulkMenuOpen ? <div className="bulk-actions-menu" role="menu" aria-label="Ações da seleção">
            <button type="button" className="bulk-actions-menu__close" onClick={() => setBulkMenuOpen(false)}><X size={15} /> Fechar menu</button>
            <button type="button" onClick={() => { setComparisonOpen(true); setBulkMenuOpen(false); }}><BarChart3 size={15} /> Gráfico comparativo</button>
            <button type="button" onClick={() => void runBulkAction("duplicate")}><CopyPlus size={15} /> Duplicar campanha</button>
            <button type="button" onClick={() => void runBulkAction("status", "ACTIVE")}><Play size={15} /> Ativar</button>
            <button type="button" onClick={() => void runBulkAction("status", "PAUSED")}><Pause size={15} /> Desativar</button>
            <button type="button" onClick={() => void runBulkAction("budget")}><CircleDollarSign size={15} /> Alterar orçamento</button>
            <button type="button" onClick={() => void runBulkAction("bid-cap")}><CircleDollarSign size={15} /> Alterar bid cap</button>
            <button type="button" onClick={togglePinSelected}><Pin size={15} /> Fixar</button>
            <button type="button" onClick={() => void copySelectedId()}><Copy size={15} /> Copiar ID</button>
            {!showSelectedOnly ? <button type="button" onClick={() => { setShowSelectedOnly(true); setBulkMenuOpen(false); }}><ListFilter size={15} /> Filtrar selecionadas</button> : null}
            <button type="button" className="is-danger" onClick={() => void runBulkAction("delete")}><Trash2 size={15} /> Excluir</button>
          </div> : null}
        </div>
      </> : null}
    </div> : null}
    {untrackedSales > 0 && activeTab === "Campanhas" ? <p className="untracked-inline"><AlertTriangle size={13} /> {untrackedSales} {untrackedSales === 1 ? "venda aprovada" : "vendas aprovadas"} no período sem rastreio de campanha — não {untrackedSales === 1 ? "aparece" : "aparecem"} na tabela. Total no Resumo.</p> : null}
    <section className="data-card">
      <div className="table-toolbar">
        <label className="search-field"><Search size={16} /><span className="sr-only">Filtrar {activeTab.toLowerCase()} por nome</span><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={`Filtrar ${activeTab.toLowerCase()} por nome`} /></label>
        <label className="meta-inline-filter"><span>Status</span><select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value as typeof statusFilter)}><option value="all">Todos</option><option value="ACTIVE">Ativos</option><option value="PAUSED">Pausados</option></select></label>
        <label className="meta-mobile-sort"><span>Ordenar</span><select value={`${sorting[0]?.id ?? "spendCents"}:${sorting[0]?.desc ? "desc" : "asc"}`} onChange={(event) => { const [id, direction] = event.target.value.split(":"); setSorting([{ id, desc: direction === "desc" }]); }}><option value="spendCents:desc">Maior gasto</option><option value="netRevenueCents:desc">Maior faturamento</option><option value="sales:desc">Mais vendas</option><option value="name:asc">Nome A–Z</option></select></label>
        <div className="column-menu-wrap"><button ref={columnsTriggerRef} type="button" className="button button--quiet" onClick={() => columnsOpen ? closeColumns() : setColumnsOpen(true)} aria-expanded={columnsOpen}><SlidersHorizontal size={16} /> Colunas <ChevronDown size={13} /></button>{columnsOpen ? <div className="column-menu" role="dialog" aria-label="Selecionar colunas" onKeyDown={(event) => { if (event.key === "Escape") { event.preventDefault(); closeColumns(); } }}><div className="column-menu__head"><strong>Colunas visíveis</strong><div><button type="button" onClick={saveDefaultColumns}>Salvar como padrão</button><button type="button" onClick={() => setSelectedColumns(readColumns(defaultColumnsKey))}>Restaurar padrão</button><button type="button" className="column-menu__close" onClick={closeColumns} aria-label="Fechar colunas" autoFocus><X size={16} /></button></div></div>{columnGroups.map((group) => <fieldset key={group.label}><legend>{group.label}</legend>{group.keys.map((key) => <label key={key}><input type="checkbox" checked={selectedColumns.includes(key)} onChange={() => toggleColumn(key)} /><span>{columnLabels[key]}</span>{selectedColumns.includes(key) ? <Check size={13} /> : null}</label>)}</fieldset>)}</div> : null}</div>
        <button type="button" className={`button button--quiet${healthMode ? " is-active" : ""}`} onClick={() => setHealthMode((mode) => !mode)} aria-pressed={healthMode}><HeartPulse size={16} /> Saúde do Funil</button>
        <span className="table-count">{healthMode ? `${healthyCount} de ${data.length} saudáveis` : `${data.length} ${data.length === 1 ? "item" : "itens"}`}</span>
      </div>
      {!healthMode ? <><div className="data-table-wrap meta-table-scroll"><table className="data-table data-table--wide" style={{ width: table.getTotalSize() }}>
        <caption className="sr-only">Desempenho das {activeTab.toLowerCase()} no período selecionado</caption>
        <thead>{table.getHeaderGroups().map((group) => <tr key={group.id}>{group.headers.map((header) => {
          const direction = header.column.getIsSorted();
          return <th key={header.id} style={{ width: header.getSize() }} aria-sort={header.column.getCanSort() ? direction === "asc" ? "ascending" : direction === "desc" ? "descending" : "none" : undefined}>
            {header.column.getCanSort() ? <button type="button" className="meta-sort-button" onClick={header.column.getToggleSortingHandler()}>{flexRender(header.column.columnDef.header, header.getContext())}{direction === "asc" ? <ArrowUp size={13} aria-hidden="true" /> : direction === "desc" ? <ArrowDown size={13} aria-hidden="true" /> : <ArrowDownUp size={13} aria-hidden="true" />}</button> : flexRender(header.column.columnDef.header, header.getContext())}
            {header.column.getCanResize() ? <div className={`col-resize-handle${header.column.getIsResizing() ? " is-resizing" : ""}`} onMouseDown={header.getResizeHandler()} onTouchStart={header.getResizeHandler()} onDoubleClick={() => header.column.resetSize()} title="Arraste para redimensionar · duplo clique para o padrão" /> : null}
          </th>;
        })}</tr>)}</thead>
        <tbody>{table.getRowModel().rows.map((row) => <tr key={row.id}>{row.getVisibleCells().map((cell) => <td key={cell.id} style={{ width: cell.column.getSize() }}>{flexRender(cell.column.columnDef.cell, cell.getContext())}</td>)}</tr>)}</tbody>
      {data.length ? <tfoot><tr className="data-table__totals">{table.getHeaderGroups()[0]?.headers.map((header) => {
        const columnId = header.column.id;
        const width = { width: header.getSize() };
        if (columnId === "select") return <td key={header.id} style={width} />;
        if (columnId === "status") return <td key={header.id} style={width}>N/A</td>;
        if (columnId === "name") return <td key={header.id} style={width}><strong>{data.length} {activeTab.toUpperCase()}</strong></td>;
        const key = columnId as MetaColumnKey;
        const value = totals[key];
        const formatted = formatMetricValue(key, value);
        const signClass = signedMetricKeys.has(key) ? signClassFor(key, value) : "";
        return <td key={header.id} style={width}><span className={signClass || undefined}>{formatted}</span></td>;
      })}</tr></tfoot> : null}</table></div>
    {/* Celular: a tabela larga não cabe, então cada linha vira um cartão com as colunas marcadas em "Colunas". */}
    <div className="meta-mobile-list">{table.getRowModel().rows.map(({ original: row }) => {
      const rowKey = `${row.level}:${row.id}`;
      const isSelected = selectedIds.includes(rowKey);
      const isExpanded = mobileExpandedIds.includes(rowKey);
      return <div className={`meta-mobile-card${isSelected ? " meta-mobile-card--selected" : ""}`} key={rowKey}>
        <div className="meta-mobile-card__head">
          <input className="row-checkbox" type="checkbox" checked={isSelected} onChange={() => toggleRow(row)} aria-label={`Selecionar ${row.name}`} />
          <div className="entity-cell"><strong>{row.name}</strong><small title={row.id}>{row.id}</small>{row.level === "ad" ? <button type="button" className="table-action" onClick={() => void openCreativePreview(row)} disabled={preview.loading && preview.id === row.id}><Eye size={12} /> Ver criativo</button> : null}</div>
          <button className={`status-toggle ${row.status === "ACTIVE" ? "is-on" : ""}`} type="button" onClick={() => void updateMeta(row, "status", row.status === "ACTIVE" ? "PAUSED" : "ACTIVE")} disabled={row.status === "UNKNOWN" || row.level === "account" || !!acting || syncing} aria-busy={acting === `status-${row.id}`} title={row.status === "UNKNOWN" ? "Sincronize para confirmar o status na Meta" : row.level === "account" ? "Status da conta somente leitura" : acting === `status-${row.id}` ? "Aguardando confirmação da Meta" : row.status === "ACTIVE" ? "Pausar" : "Reativar"} aria-label={row.status === "UNKNOWN" ? `Status de ${row.name} não confirmado` : acting === `status-${row.id}` ? `Alterando status de ${row.name}` : row.level === "account" ? `${row.name}: status ${row.status === "ACTIVE" ? "ativo" : "pausado"}, somente leitura` : `${row.status === "ACTIVE" ? "Pausar" : "Reativar"} ${row.name}`}>{acting === `status-${row.id}` ? <RefreshCw size={13} className="refresh-spinning" /> : row.status === "ACTIVE" ? <Play size={11} /> : <Pause size={11} />} {acting === `status-${row.id}` ? "Alterando…" : row.status === "UNKNOWN" ? "Não confirmado" : row.status === "ACTIVE" ? "Ativo" : "Pausado"}</button>
        </div>
        <div className="meta-mobile-card__grid">{(isExpanded ? mobileColumns : mobileColumns.slice(0, 6)).map((key) => { const formatted = formatMobileValue(key, row, latestBudgetChanges.get(`${row.level}:${row.id}`)); const cls = [formatted.pending ? "value-pending" : "", formatted.signClass ?? ""].filter(Boolean).join(" "); return <div className={`meta-mobile-metric${key === "budgetChange" ? " meta-mobile-metric--budget-change" : ""}`} key={key}><small>{columnLabels[key]}</small><span className={cls || undefined}>{formatted.text}</span></div>; })}</div>
        {mobileColumns.length > 6 ? <button type="button" className="meta-mobile-card__more" aria-expanded={isExpanded} onClick={() => setMobileExpandedIds((current) => isExpanded ? current.filter((id) => id !== rowKey) : [...current, rowKey])}>{isExpanded ? "Mostrar menos métricas" : `Ver mais ${mobileColumns.length - 6} métricas`} <ChevronDown size={14} /></button> : null}
        {/* Orçamento sempre editável no celular, fora do menu de colunas — é o mais provável de precisar mudar longe do PC. */}
        {row.level !== "ad" ? <div className="meta-mobile-card__budget">
          <span>Orçamento diário</span>
          <div className="meta-mobile-card__budget-value">
            <strong>{rowBudget(row.dailyBudgetCents ?? null, row.adAccountCurrency)}</strong>
            <button type="button" className="budget-edit-button" onClick={() => void requestBudget(row)} disabled={!editableBudgetCurrency(row.adAccountCurrency) || !!acting || syncing} aria-busy={acting === `budget-${row.id}`} aria-label={`Alterar orçamento diário de ${row.name}`} title={editableBudgetCurrency(row.adAccountCurrency) ? "Alterar orçamento diário" : `Alteração desativada para conta ${row.adAccountCurrency ?? "sem moeda identificada"}`}>{acting === `budget-${row.id}` ? <RefreshCw size={15} className="refresh-spinning" /> : <CircleDollarSign size={15} />}</button>
          </div>
        </div> : null}
      </div>;
    })}{!data.length ? <p className="chart-empty">Nenhum item encontrado para os filtros atuais.</p> : null}</div></> : <FunnelHealthGrid rows={healthRows} ticketMedioCents={activeProject.ticketMedioCents} onConfigureTicket={() => navigate("/resumo")} />}
    </section>
    {syncHistory.hasHistory ? <section className="sync-history">
      <header><History size={16} /><span><strong>Mudanças desde o último sync</strong><small>Comparando o sync de {formatSince(syncHistory.currentCapturedAt)} com o de {formatSince(syncHistory.previousCapturedAt)} · {syncHistory.roiDown} com ROI em queda · {syncHistory.roiUp} em alta</small></span></header>
      {syncHistory.deltas.length ? <ul>{syncHistory.deltas.slice(0, 12).map((delta) => <li key={delta.externalId}>
        <div className="sync-history__name"><strong>{delta.name}</strong><small>{delta.externalId}</small></div>
        <div className="sync-history__chips">
          {deltaChip("ROI", formatRatio(delta.previous.roi), formatRatio(delta.current.roi), delta.roiChange, "signal")}
          {deltaChip("Faturamento", formatMoney(delta.previous.revenueCents), formatMoney(delta.current.revenueCents), delta.revenueChange, "signal")}
          {deltaChip("Gasto", formatMoney(delta.previous.spendCents), formatMoney(delta.current.spendCents), delta.spendChange, "neutral")}
        </div>
      </li>)}</ul> : <p className="sync-history__empty">Nenhuma campanha mudou entre os dois últimos syncs deste período.</p>}
    </section> : null}
    {comparisonOpen ? <div className="dialog-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setComparisonOpen(false); }}><section className="comparison-dialog" role="dialog" aria-modal="true" aria-label="Gráfico comparativo"><button type="button" className="dialog-close" onClick={() => setComparisonOpen(false)} aria-label="Fechar"><X size={18} /></button><span className="eyebrow">Comparativo</span><h2>Desempenho selecionado</h2><p>Comparação rápida de gasto, faturamento e vendas no período atual.</p><div className="comparison-list">{selectedRows.map((row) => { const max = Math.max(...selectedRows.map((item) => item.spendCents), 1); return <div className="comparison-item" key={`${row.level}:${row.id}`}><div><strong>{row.name}</strong><small>{formatMoney(row.spendCents)} gastos · {row.sales} vendas</small></div><div className="comparison-track"><i style={{ width: `${Math.max(4, Math.round((row.spendCents / max) * 100))}%` }} /></div></div>; })}</div></section></div> : null}
    {preview.open ? <div className="dialog-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setPreview((current) => ({ ...current, open: false })); }}><section className="creative-dialog" role="dialog" aria-modal="true" aria-label={`Criativo de ${preview.name}`}><button type="button" className="dialog-close" onClick={() => setPreview((current) => ({ ...current, open: false }))} aria-label="Fechar"><X size={18} /></button><span className="eyebrow">Criativo</span><h2>{preview.name}</h2>{preview.loading ? <p className="chart-empty">Buscando o criativo na Meta…</p> : preview.error ? <p className="form-error">{preview.error}</p> : <div className="creative-dialog__frame"><iframe src={preview.url} title={`Criativo de ${preview.name}`} allow="autoplay" /></div>}</section></div> : null}
  </div>;
}

function rowBudget(value: number | null, currency?: string) {
  if (!value || !currency || !/^[A-Z]{3}$/i.test(currency)) return "N/A";
  return new Intl.NumberFormat("pt-BR", { style: "currency", currency: currency.toUpperCase() }).format(value / 100);
}
function formatSyncCell(value: string) { return new Date(value).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", year: "2-digit", hour: "2-digit", minute: "2-digit" }); }

function formatBudgetChangeText(snapshot: MetaBudgetChangeSnapshot) {
  return `Gasto: ${formatMoney(snapshot.spendCents)} | Lucro: ${formatMoney(snapshot.profitCents)} | Vendas: ${snapshot.sales.toLocaleString("pt-BR")}\nROI: ${formatRatio(snapshot.roi)}\n${formatBudgetChangeTime(snapshot.changedAt)}`;
}

function formatBudgetChangeTime(value: string) { return new Date(value).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }); }

function formatBudgetChangeTitle(snapshot: MetaBudgetChangeSnapshot, currency?: string) {
  const before = snapshot.budgetBeforeCents === null ? "N/A" : rowBudget(snapshot.budgetBeforeCents, currency);
  return `Orçamento: ${before} → ${rowBudget(snapshot.budgetAfterCents, currency)} · Período: ${snapshot.periodStart} a ${snapshot.periodEnd}`;
}

// Mesma formatação da célula da tabela (moneyKeys/percentKeys/ratioKeys), só que
// devolvendo texto pronto pro cartão do celular em vez de um nó da tabela.
function formatMobileValue(key: MetaColumnKey, row: MetaRow, budgetChange?: MetaBudgetChangeSnapshot): { text: string; pending?: boolean; signClass?: string } {
  const raw = key === "budget" ? row.dailyBudgetCents ?? null : ((row[key as keyof MetaRow] as number | string | null | undefined) ?? null);
  const signClass = signedMetricKeys.has(key) ? signClassFor(key, raw) : undefined;
  if (key === "budget") return { text: rowBudget(raw as number | null, row.adAccountCurrency) };
  if (key === "budgetChange") return { text: budgetChange ? formatBudgetChangeText(budgetChange) : "—" };
  if (key === "lastSyncAt") return { text: raw ? formatSyncCell(String(raw)) : "N/A" };
  if (moneyKeys.has(key)) return { text: formatMoney(raw as number | null), signClass };
  if (percentKeys.has(key)) return { text: formatPercent(raw as number | null), signClass };
  if (ratioKeys.has(key)) return { text: formatRatio(raw as number | null), signClass };
  if (key === "pendingSales" && typeof raw === "number" && raw > 0) return { text: raw.toLocaleString("pt-BR"), pending: true };
  return { text: typeof raw === "number" ? raw.toLocaleString("pt-BR") : String(raw ?? "N/A") };
}

// Substitui a tabela larga por um cartão de veredito por linha — CTR/CPM/CPC/CPV/
// Custo por IC/%Checkout/%Compradores/Conv. da Página contra as faixas do playbook
// de tráfego pago (verde saudável, amarelo atenção, vermelho gargalo, cinza sem dado).
function FunnelHealthGrid({ rows, ticketMedioCents, onConfigureTicket }: { rows: Array<{ row: MetaRow; metrics: ReturnType<typeof evaluateFunnelHealth>; healthy: boolean }>; ticketMedioCents?: number; onConfigureTicket: () => void }) {
  if (!rows.length) return <p className="chart-empty">Nenhum item encontrado para os filtros atuais.</p>;
  return <div className="funnel-health-wrap">
    {!ticketMedioCents ? <p className="untracked-inline"><AlertTriangle size={13} /> Ticket médio não definido — CPV e Custo por Início de Checkout ficam sem veredito até você configurar. <button type="button" className="link-button" onClick={onConfigureTicket}>Definir no Resumo</button></p> : null}
    <div className="funnel-health-grid">{rows.map(({ row, metrics, healthy }) => <article className={`funnel-health-card${healthy ? " is-healthy" : ""}`} key={`${row.level}:${row.id}`}>
      <header><strong>{row.name}</strong><span className={`funnel-health-badge is-${healthy ? "green" : "red"}`}>{healthy ? "Saudável" : "Gargalo"}</span></header>
      <div className="funnel-health-metrics">{metrics.map((metric) => <div className={`funnel-health-metric is-${metric.tier}`} key={metric.key} title={metric.hint}><small>{metric.label}</small><strong>{metric.formatted}</strong></div>)}</div>
    </article>)}</div>
  </div>;
}

// "signal" = subir é bom (verde) / cair é ruim (vermelho) — ROI, Faturamento.
// "neutral" = só informa a variação sem julgar — Gasto.
function deltaChip(label: string, prev: string, current: string, change: number | null, kind: "signal" | "neutral") {
  const moved = change !== null && Math.abs(change) > 0.0001;
  const direction = !moved ? "flat" : (change as number) > 0 ? "up" : "down";
  const tone = kind === "neutral" || direction === "flat" ? "flat" : direction === "up" ? "pos" : "neg";
  const Icon = direction === "up" ? TrendingUp : direction === "down" ? TrendingDown : Minus;
  return (
    <span className={`delta-chip delta-chip--${tone}`}>
      <em>{label}</em>
      <span className="delta-chip__values">{prev} <ArrowRight size={11} /> <b>{current}</b></span>
      <Icon size={12} />
    </span>
  );
}

function aggregateInsights(rows: MetaInsight[]) {
  const grouped = new Map<string, MetaInsight>();
  for (const row of rows) {
    const key = `${row.level}:${row.id}`;
    const current = grouped.get(key);
    if (!current) { grouped.set(key, { ...row }); continue; }
    current.spendCents += row.spendCents;
    current.impressions += row.impressions;
    current.clicks += row.clicks;
    current.totalClicks = (current.totalClicks ?? current.clicks) + (row.totalClicks ?? row.clicks);
    current.linkClicks = (current.linkClicks ?? current.clicks) + (row.linkClicks ?? row.clicks);
    current.pageViews += row.pageViews;
    current.viewContent = (current.viewContent ?? 0) + (row.viewContent ?? 0);
    current.initiatedCheckouts += row.initiatedCheckouts;
    current.videoViews += row.videoViews;
    current.thruPlays = (current.thruPlays ?? 0) + (row.thruPlays ?? 0);
    current.video25Views = (current.video25Views ?? 0) + (row.video25Views ?? 0);
    current.video50Views = (current.video50Views ?? 0) + (row.video50Views ?? 0);
    current.video75Views = (current.video75Views ?? 0) + (row.video75Views ?? 0);
    current.video95Views = (current.video95Views ?? 0) + (row.video95Views ?? 0);
    current.video100Views = (current.video100Views ?? 0) + (row.video100Views ?? 0);
    current.reach = Math.max(current.reach ?? 0, row.reach ?? 0);
    current.frequency = current.reach ? current.impressions / current.reach : 0;
    current.lastSyncAt = row.lastSyncAt > current.lastSyncAt ? row.lastSyncAt : current.lastSyncAt;
    current.insightDate = row.insightDate && current.insightDate && row.insightDate > current.insightDate ? row.insightDate : current.insightDate;
    current.hookRate = current.impressions ? current.videoViews / current.impressions : 0;
    current.holdRate = current.videoViews ? (current.thruPlays ?? 0) / current.videoViews : 0;
  }
  return [...grouped.values()];
}
