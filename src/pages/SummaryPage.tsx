import { useEffect, useMemo, useState } from "react";
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, LabelList, Legend, Line, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Activity, AlertTriangle, BadgeDollarSign, Banknote, Check, CircleDollarSign, History, MousePointerClick, Percent, RefreshCw, Settings2, ShoppingBag, Target, TrendingDown, TrendingUp, Users, X } from "lucide-react";
import { Filters } from "../components/Filters";
import { MetricCard } from "../components/MetricCard";
import { PageHeader } from "../components/PageHeader";
import { Toast } from "../components/Toast";
import { OperationFeedback } from "../components/OperationFeedback";
import { SalesWorldMap } from "../components/SalesWorldMap";
import { calculateMetrics, formatMoney, formatPercent, formatRatio, summarizeOrderStatuses } from "../lib/metrics";
import { dateKeyFromTimestamp, getDateRange, isInDateRange, type DateRange } from "../lib/dateRange";
import { emptyDashboardFilters, filterInsights, filterOrders, isMetaAttributed, isUnattributedSale, type DashboardFilters } from "../lib/filters";
import { buildSyncHistory, formatSince } from "../lib/syncHistory";
import { useTrackVendas } from "../store/TrackVendasContext";
import { supabase } from "../lib/supabase";

const platformOptions = [{ value: "meta", label: "Meta Ads" }, { value: "payt", label: "Payt" }, { value: "vega", label: "Vega" }, { value: "wiapy", label: "Wiapy" }, { value: "hotmart", label: "Hotmart" }, { value: "mundipay", label: "MundiPay" }, { value: "xpag", label: "XPag" }];
const unpaidStatusLabels = { canceled: ["cancelada", "canceladas"], expired: ["expirada", "expiradas"], refused: ["recusada", "recusadas"], abandoned: ["abandonada", "abandonadas"] } as const;
const financialTimestamp = (order: { status: string; approvedAt?: string; createdAt: string }) => order.status === "approved" ? order.approvedAt ?? order.createdAt : order.createdAt;

// Rótulo em negrito só no primeiro e no último ponto da série (estilo "pipeline chart").
type EndLabelProps = { x?: string | number; y?: string | number; value?: unknown; index?: number };
const makeEndLabel = (total: number) => ({ x, y, value, index }: EndLabelProps) => {
  if (index !== 0 && index !== total - 1) return null;
  const first = index === 0;
  return (
    <text x={Number(x ?? 0) + (first ? 6 : -6)} y={Number(y ?? 0) - 12} fill="#f4f7fb" fontSize={13} fontWeight={700} textAnchor={first ? "start" : "end"}>
      {formatMoney(Number(value ?? 0), true)}
    </text>
  );
};

export function SummaryPage() {
  const { orders, insights, products, adAccounts, metaSnapshots, refresh, activeProject, updateMetaTaxRate, updateTicketMedio, updateDefaultAdAccount, updateDefaultProduct, isDemo } = useTrackVendas();
  // Resumo abre sempre em "Hoje". Com 1 dia o gráfico de evolução mostra uma dica
  // pedindo pra ampliar o intervalo, em vez de um gráfico de 2 pontos.
  const [dateRange, setDateRange] = useState<DateRange>(() => getDateRange("today"));
  const [filters, setFilters] = useState<DashboardFilters>({ ...emptyDashboardFilters, accountId: activeProject.defaultAdAccountId ?? "", productId: activeProject.defaultProductId ?? "" });
  const [defaultAccountOpen, setDefaultAccountOpen] = useState(false);
  const [defaultAccountDraft, setDefaultAccountDraft] = useState(activeProject.defaultAdAccountId ?? "");
  const [savingDefaultAccount, setSavingDefaultAccount] = useState(false);
  const [defaultProductOpen, setDefaultProductOpen] = useState(false);
  const [defaultProductDraft, setDefaultProductDraft] = useState(activeProject.defaultProductId ?? "");
  const [savingDefaultProduct, setSavingDefaultProduct] = useState(false);
  const [updating, setUpdating] = useState(false);
  const [updatePhase, setUpdatePhase] = useState<"meta" | "panel">("meta");
  const [updateNotice, setUpdateNotice] = useState<{ ok: boolean; text: string } | null>(null);
  async function updateData() {
    if (updating) return;
    const startedAt = performance.now();
    setUpdating(true);
    setUpdatePhase("meta");
    setUpdateNotice(null);
    try {
      if (!supabase) throw new Error("Conecte o Supabase para atualizar dados reais.");
      const { data, error } = await supabase.functions.invoke("meta-sync", {
        body: { projectId: activeProject.id, start: dateRange.start, end: dateRange.end },
      });
      if (error || data?.ok !== true || !data?.results?.length) {
        throw new Error(data?.error ?? data?.results?.find((item: { ok: boolean }) => !item.ok)?.error ?? error?.message ?? "Nenhuma integração Meta conectada foi sincronizada.");
      }
      setUpdatePhase("panel");
      await refresh();
      const seconds = ((performance.now() - startedAt) / 1000).toLocaleString("pt-BR", { maximumFractionDigits: 1 });
      setUpdateNotice({ ok: true, text: `Dados atualizados em ${seconds} s. Gasto consultado na Meta e vendas recebidas recarregadas.` });
    } catch (error) {
      setUpdateNotice({ ok: false, text: `Atualização não concluída: ${error instanceof Error ? error.message : "tente novamente"}. Os valores exibidos podem estar desatualizados.` });
    } finally { setUpdating(false); }
  }
  const periodOrders = useMemo(() => orders.filter((order) => isInDateRange(financialTimestamp(order), dateRange)), [orders, dateRange]);
  const ordersNeedingCurrencyReview = useMemo(() => periodOrders.filter((order) => order.status === "approved" && order.currencyConversionStatus === "missing_conversion"), [periodOrders]);
  const filteredOrders = useMemo(() => {
    const scoped = filterOrders(periodOrders, filters, insights);
    // Vendas sem rastreio não pertencem a nenhuma conta, mas são dinheiro que
    // entrou — o painel de cima tem que mostrar o total real. Entram sempre
    // (respeitando produto/plataforma, ignorando o filtro de conta), sem duplicar
    // as que já passaram no filtro normal.
    const seen = new Set(scoped.map((order) => order.id));
    const organic = filterOrders(periodOrders.filter((order) => isUnattributedSale(order, insights)), { ...filters, accountId: "" }, insights)
      .filter((order) => !seen.has(order.id));
    return organic.length ? [...scoped, ...organic] : scoped;
  }, [periodOrders, filters, insights]);
  // Exibe todos os desfechos do pedido no período, sem esconder cancelamentos
  // quando uma venda deixa de estar pendente. Valores não pagos não são receita.
  const statusTotals = useMemo(() => summarizeOrderStatuses(periodOrders), [periodOrders]);
  const unpaidDetails = (["canceled", "expired", "refused", "abandoned"] as const)
    .filter((status) => statusTotals.unpaidByStatus[status] > 0)
    .map((status) => {
      const count = statusTotals.unpaidByStatus[status];
      return `${count} ${unpaidStatusLabels[status][count === 1 ? 0 : 1]}`;
    })
    .join(" · ");
  // Vendas sem rastreio (orgânicas / link sem UTM): dinheiro real que não cai em
  // nenhuma conta, então some quando há filtro de conta. Fica sempre visível aqui,
  // igual à UTMify, sem entrar na atribuição por campanha.
  const untracked = useMemo(() => {
    const rows = periodOrders.filter((order) => isUnattributedSale(order, insights));
    return { count: rows.length, netCents: rows.reduce((total, order) => total + order.netCents, 0) };
  }, [periodOrders, insights]);
  const filteredInsights = useMemo(() => filterInsights(insights.filter((insight) => !insight.insightDate || isInDateRange(insight.insightDate, dateRange)), filters, orders), [dateRange, filters, insights, orders]);
  const campaignInsights = useMemo(() => filteredInsights.filter((insight) => insight.level === "campaign"), [filteredInsights]);
  // Investment comes exclusively from Meta. Keep the daily comparison on the same
  // attribution basis even when the user broadens the platform filter.
  const attributedOrders = useMemo(() => filteredOrders.filter((order) => isMetaAttributed(order, insights)), [filteredOrders, insights]);
  const metrics = useMemo(() => calculateMetrics(filteredOrders, filteredInsights, activeProject.metaTaxRateBps), [activeProject.metaTaxRateBps, filteredInsights, filteredOrders]);
  const syncHistory = useMemo(() => buildSyncHistory(metaSnapshots, dateRange.start, dateRange.end), [metaSnapshots, dateRange.start, dateRange.end]);
  const accountOptions = useMemo(() => adAccounts.filter((account) => account.active).map((account) => ({ value: account.id, label: account.name || account.externalId })), [adAccounts]);
  const productOptions = useMemo(() => products.map((product) => ({ value: product.id, label: product.name })), [products]);
  useEffect(() => {
    const accountId = activeProject.defaultAdAccountId ?? "";
    const productId = activeProject.defaultProductId ?? "";
    setFilters((current) => ({ ...current, accountId, productId }));
    setDefaultAccountDraft(accountId);
    setDefaultProductDraft(productId);
  }, [activeProject.id, activeProject.defaultAdAccountId, activeProject.defaultProductId]);
  function openDefaultAccount() {
    setDefaultAccountDraft(activeProject.defaultAdAccountId ?? "");
    setDefaultAccountOpen(true);
  }
  async function saveDefaultAccount() {
    setSavingDefaultAccount(true);
    try {
      await updateDefaultAdAccount(defaultAccountDraft || undefined);
      setFilters((current) => ({ ...current, accountId: defaultAccountDraft }));
      setDefaultAccountOpen(false);
    } finally { setSavingDefaultAccount(false); }
  }
  function openDefaultProduct() {
    setDefaultProductDraft(activeProject.defaultProductId ?? "");
    setDefaultProductOpen(true);
  }
  async function saveDefaultProduct() {
    setSavingDefaultProduct(true);
    try {
      await updateDefaultProduct(defaultProductDraft || undefined);
      setFilters((current) => ({ ...current, productId: defaultProductDraft }));
      setDefaultProductOpen(false);
    } finally { setSavingDefaultProduct(false); }
  }
  const dailyData = useMemo(() => {
    const points = new Map<string, { date: string; revenueCents: number; spendCents: number; billingCents: number; orders: number }>();
    // Semeia um ponto por dia do período (até 92 dias) para a linha ser contínua,
    // mesmo nos dias sem venda ou sem gasto — como num gráfico de pipeline.
    const start = new Date(`${dateRange.start}T12:00:00`);
    const end = new Date(`${dateRange.end}T12:00:00`);
    const spanDays = Math.round((end.getTime() - start.getTime()) / 86_400_000) + 1;
    if (spanDays >= 1 && spanDays <= 92) {
      for (let i = 0; i < spanDays; i += 1) {
        const date = new Date(start.getTime() + i * 86_400_000).toISOString().slice(0, 10);
        points.set(date, { date, revenueCents: 0, spendCents: 0, billingCents: 0, orders: 0 });
      }
    }
    const bump = (date: string) => points.get(date) ?? (() => { const p = { date, revenueCents: 0, spendCents: 0, billingCents: 0, orders: 0 }; points.set(date, p); return p; })();
    for (const order of attributedOrders) {
      if (order.status !== "approved") continue;
      const point = bump(dateKeyFromTimestamp(financialTimestamp(order)));
      point.revenueCents += order.netCents;
      point.orders += 1;
    }
    // Faturamento = TODAS as vendas aprovadas do período (inclusive as sem
    // rastreio), não só a atribuída ao Meta — é o segundo indicador.
    // Serve para comparar com a receita atribuída e o gasto.
    for (const order of filteredOrders) {
      if (order.status !== "approved") continue;
      bump(dateKeyFromTimestamp(financialTimestamp(order))).billingCents += order.netCents;
    }
    for (const insight of campaignInsights) {
      bump(insight.insightDate ?? insight.lastSyncAt.slice(0, 10)).spendCents += insight.spendCents;
    }
    const sorted = [...points.values()].sort((a, b) => a.date.localeCompare(b.date));
    return sorted;
  }, [attributedOrders, campaignInsights, dateRange.start, dateRange.end, filteredOrders]);
  const singleDayValues = dailyData.length === 1 ? [
    { label: "Receita atribuída", value: dailyData[0].revenueCents, tone: "revenue" },
    { label: "Gasto Meta", value: dailyData[0].spendCents, tone: "spend" },
    { label: "Faturamento", value: dailyData[0].billingCents, tone: "billing" },
  ] : [];
  const singleDayMax = Math.max(1, ...singleDayValues.map((item) => item.value));
  const deficitDays = dailyData.filter((point) => point.spendCents > point.revenueCents).length;
  const hasFinancialActivity = dailyData.some((point) => point.revenueCents > 0 || point.spendCents > 0 || point.billingCents > 0);
  const { paymentSlices, paymentTotal } = useMemo(() => {
    // Mesmos 4 grupos da UTMify, sempre visíveis: Pix, Cartão, Boleto, Outros.
    const buckets = [
      { key: "pix", name: "Pix", color: "#69adff" },
      { key: "card", name: "Cartão", color: "#56c7b8" },
      { key: "boleto", name: "Boleto", color: "#f5bd68" },
      { key: "other", name: "Outros", color: "#aab8cc" },
    ];
    const bucketOf = (method: string) => {
      const k = method.toLowerCase();
      if (k.includes("pix")) return "pix";
      if (k.includes("boleto") || k.includes("billet") || k.includes("bank_slip")) return "boleto";
      if (k.includes("card") || k.includes("cart") || k.includes("credit") || k.includes("debit") || k === "cc") return "card";
      return "other";
    };
    const counts: Record<string, number> = { pix: 0, card: 0, boleto: 0, other: 0 };
    for (const order of filteredOrders) if (order.status === "approved") counts[bucketOf(order.paymentMethod || "other")] += 1;
    const total = buckets.reduce((sum, b) => sum + counts[b.key], 0);
    return {
      paymentTotal: total,
      paymentSlices: buckets.map((b) => ({ ...b, count: counts[b.key], value: total ? Math.round((counts[b.key] / total) * 100) : 0 })),
    };
  }, [filteredOrders]);
  const hourData = useMemo(() => {
    const values = Array.from({ length: 24 }, (_, hour) => ({ hour: `${String(hour).padStart(2, "0")}h`, value: 0 }));
    for (const order of filteredOrders) if (order.status === "approved") { const hour = Number(new Intl.DateTimeFormat("en-US", { timeZone: activeProject.timezone, hour: "2-digit", hour12: false }).format(new Date(financialTimestamp(order)))) % 24; values[hour].value += 1; }
    return values;
  }, [activeProject.timezone, filteredOrders]);
  // Ticket médio de verdade, calculado das vendas aprovadas já registradas (todo o
  // histórico do dashboard, não só o período filtrado na tela) — pra ele não
  // precisar adivinhar/lembrar o valor toda vez que for configurar.
  const historicalTicket = useMemo(() => {
    const approved = orders.filter((order) => order.status === "approved");
    if (!approved.length) return null;
    const totalCents = approved.reduce((total, order) => total + order.netCents, 0);
    return { cents: Math.round(totalCents / approved.length), sales: approved.length };
  }, [orders]);
  const [costsOpen, setCostsOpen] = useState(false);
  const [taxDraft, setTaxDraft] = useState(String(activeProject.metaTaxRateBps / 100).replace(".", ","));
  const [ticketDraft, setTicketDraft] = useState(activeProject.ticketMedioCents ? (activeProject.ticketMedioCents / 100).toFixed(2).replace(".", ",") : "");
  const [savingTax, setSavingTax] = useState(false);
  const [costNotice, setCostNotice] = useState("");
  function openCosts() {
    setTaxDraft(String(activeProject.metaTaxRateBps / 100).replace(".", ","));
    setTicketDraft(activeProject.ticketMedioCents ? (activeProject.ticketMedioCents / 100).toFixed(2).replace(".", ",") : "");
    setCostsOpen(true);
  }
  async function saveTax() {
    const normalized = Number(taxDraft.replace(",", "."));
    if (!Number.isFinite(normalized) || normalized < 0 || normalized > 100) { setCostNotice("Informe uma taxa entre 0% e 100%."); return; }
    const ticketReais = ticketDraft.trim() ? Number(ticketDraft.replace(".", "").replace(",", ".")) : null;
    if (ticketDraft.trim() && (!Number.isFinite(ticketReais) || (ticketReais as number) <= 0)) { setCostNotice("Informe um ticket médio válido, maior que zero."); return; }
    setSavingTax(true); setCostNotice("");
    try {
      await updateMetaTaxRate(normalized);
      await updateTicketMedio(ticketReais);
      setCostsOpen(false);
      setCostNotice(`Imposto Meta atualizado para ${normalized.toLocaleString("pt-BR")}%${ticketReais ? ` · Ticket médio ${formatMoney(Math.round(ticketReais * 100))}` : ""}.`);
    }
    catch (error) { setCostNotice(error instanceof Error ? error.message : "Não foi possível salvar os custos."); }
    finally { setSavingTax(false); }
  }
  const funnel = useMemo(() => {
    const clicks = campaignInsights.reduce((total, item) => total + item.clicks, 0);
    const views = campaignInsights.reduce((total, item) => total + item.pageViews, 0);
    const checkout = campaignInsights.reduce((total, item) => total + item.initiatedCheckouts, 0);
    // "Vendas apr." conta TODAS as vendas aprovadas do período (rastreadas ou não) —
    // é a venda de verdade que entrou, igual ao resto do Resumo. Só os três primeiros
    // estágios (Cliques/Vis. página/ICs) são mesmo exclusivos de tráfego Meta.
    const approvedSales = filteredOrders.filter((order) => order.status === "approved").length;
    const base = clicks || Math.max(views, checkout, approvedSales, 1);
    return [
      { label: "Cliques", value: clicks, rate: clicks ? 1 : 0 },
      { label: "Vis. página", value: views, rate: views / base },
      { label: "ICs", value: checkout, rate: checkout / base },
      { label: "Vendas apr.", value: approvedSales, rate: approvedSales / base },
    ];
  }, [campaignInsights, filteredOrders]);
  const funnelWidths = useMemo(() => {
    let previous = 1;
    return funnel.map((stage, index) => {
      const ratio = index === 0 ? 1 : Math.min(previous, Math.max(stage.rate, 0));
      previous = ratio;
      return ratio;
    });
  }, [funnel]);

  return (
    <div className="page page--summary">
      <PageHeader eyebrow="Visão executiva" title="Resumo da operação" description="Receita, mídia e conversão reconciliadas em uma só leitura." actions={<><button className="button button--secondary" type="button" onClick={openDefaultAccount}><Target size={16} /> Conta padrão · {accountOptions.find((account) => account.value === activeProject.defaultAdAccountId)?.label ?? "Todas"}</button><button className="button button--secondary" type="button" onClick={openDefaultProduct}><ShoppingBag size={16} /> Produto padrão · {productOptions.find((product) => product.value === activeProject.defaultProductId)?.label ?? "Todos"}</button><button className="button button--secondary" type="button" onClick={openCosts}><Settings2 size={16} /> Custos · {(activeProject.metaTaxRateBps / 100).toLocaleString("pt-BR")} %</button><button className="button button--secondary" type="button" disabled={updating} aria-busy={updating} onClick={() => void updateData()}><RefreshCw size={16} className={updating ? "refresh-spinning" : undefined} /> {updating ? updatePhase === "meta" ? "Consultando Meta…" : "Atualizando painel…" : "Atualizar dados"}</button></>} />
      {updating ? <p role="status">Buscando o gasto atualizado na Meta. Isso pode levar alguns segundos; os valores atuais permanecem visíveis.</p> : null}
      <OperationFeedback value={updating ? { kind: "loading", title: updatePhase === "meta" ? "Consultando a Meta Ads" : "Atualizando o painel", detail: updatePhase === "meta" ? "Buscando os dados do período selecionado. Você pode continuar navegando pelo resumo." : "Conferindo vendas e aplicando os números mais recentes." } : updateNotice ? { kind: updateNotice.ok ? "success" : "error", title: updateNotice.ok ? "Dados atualizados" : "Atualização não concluída", detail: updateNotice.text } : null} onDismiss={() => setUpdateNotice(null)} />
      <Toast text={costNotice} onDismiss={() => setCostNotice("")} />
      {untracked.count > 0 ? <p className="untracked-banner" role="note"><AlertTriangle size={15} /><span><strong>{untracked.count} {untracked.count === 1 ? "venda sem rastreio" : "vendas sem rastreio"} neste período</strong> · {formatMoney(untracked.netCents)} líquido — provável orgânica ou link de checkout sem UTM. Entra no faturamento total da operação, mas não é atribuída a nenhuma campanha ou conta.</span></p> : null}
      {ordersNeedingCurrencyReview.length > 0 ? <p className="untracked-banner" role="alert"><AlertTriangle size={15} /><span><strong>{ordersNeedingCurrencyReview.length} {ordersNeedingCurrencyReview.length === 1 ? "pedido sem conversão" : "pedidos sem conversão"} cambial</strong> · o repasse não foi somado ao faturamento até a integração fornecer o valor convertido para BRL.</span></p> : null}
      <Filters updatedAt={campaignInsights.length ? `Gasto Meta consultado em ${new Date(Math.min(...campaignInsights.map((item) => Date.parse(item.lastSyncAt)))).toLocaleString("pt-BR")}` : "Sem sincronização Meta no período"} dateRange={dateRange} onDateRangeChange={setDateRange} filters={filters} onFiltersChange={setFilters} accountOptions={accountOptions} productOptions={productOptions} platformOptions={platformOptions} defaultPeriod="today" onClear={() => setFilters(emptyDashboardFilters)} />
      <section className="metrics-overview" aria-label="Indicadores do período">
        <div className="metrics-grid metrics-grid--primary">
          <MetricCard label="Faturamento Líquido" value={formatMoney(metrics.netCents)} icon={<BadgeDollarSign size={16} />} featured signed={metrics.netCents < 0 ? metrics.netCents : null} />
          <MetricCard label="Lucro" value={formatMoney(metrics.profitCents)} icon={<Banknote size={16} />} signed={metrics.profitCents} />
          <MetricCard label="Gasto em anúncios" value={formatMoney(metrics.spendCents)} icon={<Target size={16} />} />
          <MetricCard label="ROAS" value={formatRatio(metrics.roas)} icon={<TrendingUp size={16} />} />
        </div>
        <div className="metrics-overview__divider"><span>Outros indicadores</span></div>
        <div className="metrics-grid metrics-grid--secondary">
          <MetricCard label="Faturamento Bruto" value={formatMoney(metrics.grossCents)} icon={<CircleDollarSign size={15} />} />
          <MetricCard label="Custo total de mídia" value={formatMoney(metrics.totalAdCostCents)} icon={<Target size={15} />} />
          <MetricCard label={`Imposto Meta Ads (${(activeProject.metaTaxRateBps / 100).toLocaleString("pt-BR")}%)`} value={formatMoney(metrics.mediaTaxCents)} icon={<Percent size={15} />} />
          <MetricCard label="ROI" value={formatRatio(metrics.roi)} icon={<Activity size={15} />} signed={metrics.roi === null ? null : metrics.roi - 1} />
          <MetricCard label="Margem" value={formatPercent(metrics.margin)} icon={<Percent size={15} />} signed={metrics.margin} />
          <MetricCard label="CPA" value={formatMoney(metrics.cpaCents)} icon={<ShoppingBag size={15} />} />
          <MetricCard label="ARPU" value={formatMoney(metrics.arpuCents)} icon={<Users size={15} />} />
        </div>
      </section>

      <section className="dashboard-grid dashboard-grid--hero">
        <article className="chart-card chart-card--wide">
          <div className="card-heading"><div><span className="eyebrow">Performance diária</span><h2>Receita atribuída × investimento Meta</h2></div></div>
          <div className="chart-wrap chart-wrap--tall">
            {dailyData.length > 1 && hasFinancialActivity ? <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={dailyData} margin={{ top: 24, right: 20, bottom: 0, left: 0 }}>
                <defs>
                  <linearGradient id="fill-revenue" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="var(--chart-revenue)" stopOpacity={0.22} /><stop offset="100%" stopColor="var(--chart-revenue)" stopOpacity={0} /></linearGradient>
                </defs>
                <CartesianGrid stroke="var(--chart-grid)" vertical={false} strokeDasharray="2 6" />
                <XAxis dataKey="date" stroke="var(--text-3)" tickLine={false} axisLine={false} tickMargin={12} minTickGap={28} tickFormatter={(value) => new Date(`${value}T12:00:00`).toLocaleDateString("pt-BR", { day: "2-digit", month: "short" })} />
                <YAxis stroke="var(--text-3)" tickLine={false} axisLine={false} width={64} tickFormatter={(value) => formatMoney(Number(value ?? 0), true)} />
                <Tooltip content={({ active, label, payload }) => {
                  const point = active ? (payload?.[0]?.payload as (typeof dailyData)[number] | undefined) : undefined;
                  if (!point) return null;
                  return <div className="chart-tooltip">
                    <strong>{new Date(`${label}T12:00:00`).toLocaleDateString("pt-BR", { day: "2-digit", month: "long" })}</strong>
                    <span className="chart-tooltip__revenue">Receita atribuída <b>{formatMoney(point.revenueCents)}</b></span>
                    <span className="chart-tooltip__spend">Gasto Meta <b>{formatMoney(point.spendCents)}</b></span>
                    <span className="chart-tooltip__billing">Faturamento <b>{formatMoney(point.billingCents)}</b></span>
                    {point.revenueCents < point.spendCents ? <small>Receita atribuída abaixo do gasto Meta</small> : null}
                  </div>;
                }} />
                <Legend verticalAlign="top" align="right" iconType="circle" iconSize={9} wrapperStyle={{ paddingBottom: 12 }} />
                <Area type="monotone" dataKey="revenueCents" name="Receita atribuída" stroke="var(--chart-revenue)" strokeWidth={3} fill="url(#fill-revenue)" dot={false} activeDot={{ r: 5, strokeWidth: 0 }}><LabelList dataKey="revenueCents" content={makeEndLabel(dailyData.length)} /></Area>
                <Line type="monotone" dataKey="spendCents" name="Gasto Meta" stroke="var(--chart-spend)" strokeWidth={2.5} dot={false} activeDot={{ r: 5, strokeWidth: 0 }}><LabelList dataKey="spendCents" content={makeEndLabel(dailyData.length)} /></Line>
                <Line type="monotone" dataKey="billingCents" name="Faturamento" stroke="var(--chart-billing)" strokeWidth={2} strokeDasharray="5 5" dot={false} activeDot={{ r: 5, strokeWidth: 0 }} />
              </AreaChart>
            </ResponsiveContainer> : dailyData.length === 1 && hasFinancialActivity ? <div className="single-day-comparison" aria-label="Comparação financeira do dia">
              <p>Comparação do dia. Para acompanhar a evolução, escolha 7 ou 30 dias.</p>
              {singleDayValues.map((item) => <div className={`single-day-comparison__row single-day-comparison__row--${item.tone}`} key={item.label}>
                <div><span>{item.label}</span><strong>{formatMoney(item.value)}</strong></div>
                <div className="single-day-comparison__track"><i style={{ width: `${item.value > 0 ? Math.max(2, item.value / singleDayMax * 100) : 0}%` }} /></div>
              </div>)}
            </div> : <p className="chart-empty">Sem receita ou gasto no período e filtros selecionados.</p>}
          </div>
          {deficitDays > 0 ? <p className="chart-loss-note" role="note"><AlertTriangle size={15} /> {deficitDays} {deficitDays === 1 ? "dia com receita atribuída abaixo" : "dias com receita atribuída abaixo"} do gasto Meta no período.</p> : null}
        </article>
        <article className="chart-card"><div className="card-heading"><div><span className="eyebrow">Distribuição</span><h2>Vendas por pagamento</h2></div></div>{paymentTotal ? <div className="payment-donut"><div className="payment-donut__chart"><ResponsiveContainer width="100%" height={200}><PieChart><Pie data={paymentSlices} dataKey="count" nameKey="name" innerRadius={62} outerRadius={86} paddingAngle={paymentSlices.filter((s) => s.count > 0).length > 1 ? 3 : 0} stroke="none">{paymentSlices.map((entry) => <Cell key={entry.key} fill={entry.color}/>)}</Pie><Tooltip formatter={(value, name) => [`${Number(value)} ${Number(value) === 1 ? "venda" : "vendas"}`, name]} contentStyle={{ background: "#121c2f", border: "1px solid #2a3b59", borderRadius: 10 }}/></PieChart></ResponsiveContainer><div className="payment-donut__center"><small>Total</small><strong>{paymentTotal}</strong></div></div><div className="payment-donut__legend">{paymentSlices.map((entry) => <span key={entry.key}><i style={{ background: entry.color }}/>{entry.name}<b>{entry.value}%</b></span>)}</div></div> : <p className="chart-empty">Sem vendas aprovadas no período.</p>}</article>
      </section>

      <SalesWorldMap orders={filteredOrders} isDemo={isDemo} />

      <section className="dashboard-grid dashboard-grid--equal">
        <article className="chart-card chart-card--funnel"><div className="card-heading"><div><span className="eyebrow">Jornada</span><h2>Funil de conversão (Meta Ads)</h2></div><MousePointerClick size={18}/></div><div className="funnel-sankey" role={funnel.some((stage) => stage.value > 0) ? "img" : undefined} aria-label="Funil de conversão com cliques, visualizações, checkouts e vendas">{funnel.some((stage) => stage.value > 0) ? <svg viewBox="0 0 1000 340" preserveAspectRatio="xMidYMid meet"><defs><linearGradient id="funnel-blue" x1="0" x2="1"><stop stopColor="#2877df"/><stop offset="1" stopColor="#468fdc"/></linearGradient><linearGradient id="funnel-indigo" x1="0" x2="1"><stop stopColor="#468fdc"/><stop offset="1" stopColor="#62a5d2"/></linearGradient><linearGradient id="funnel-purple" x1="0" x2="1"><stop stopColor="#62a5d2"/><stop offset="1" stopColor="#4eb6bd"/></linearGradient><linearGradient id="funnel-pink" x1="0" x2="1"><stop stopColor="#4eb6bd"/><stop offset="1" stopColor="#35b5a2"/></linearGradient></defs>{funnel.map((item, index) => { const step = 1000 / funnel.length; const middle = 170; const previous = funnelWidths[index] * 250; const next = (funnelWidths[index + 1] ?? funnelWidths[index]) * 250; const x1 = index * step; const x2 = (index + 1) * step; const curve = step * .42; const fill = ["url(#funnel-blue)", "url(#funnel-indigo)", "url(#funnel-purple)", "url(#funnel-pink)", "#35b5a2"][index]; const path = `M ${x1} ${middle - previous / 2} C ${x1 + curve} ${middle - previous / 2}, ${x2 - curve} ${middle - next / 2}, ${x2} ${middle - next / 2} L ${x2} ${middle + next / 2} C ${x2 - curve} ${middle + next / 2}, ${x1 + curve} ${middle + previous / 2}, ${x1} ${middle + previous / 2} Z`; return <g key={item.label}><path d={path} fill={fill}/><text className="funnel-sankey__label" x={x1 + step / 2} y="28">{item.label}</text><text className="funnel-sankey__rate" x={x1 + step / 2} y="177">{formatPercent(item.rate)}</text><text className="funnel-sankey__value" x={x1 + step / 2} y="327">{item.value.toLocaleString("pt-BR")}</text>{index > 0 ? <line className="funnel-sankey__separator" x1={x1} x2={x1} y1="48" y2="318" /> : null}</g>; })}</svg> : <p className="chart-empty">Sem cliques ou vendas no período.</p>}</div>{funnel.some((stage) => stage.value > 0) ? <p className="chart-hint">Deslize para ver as próximas etapas do funil.</p> : null}</article>
        <article className="chart-card"><div className="card-heading"><div><span className="eyebrow">Picos de compra</span><h2>Vendas por horário</h2></div></div><div className="chart-wrap chart-wrap--small">{filteredOrders.some((order) => order.status === "approved") ? <ResponsiveContainer width="100%" height="100%"><BarChart data={hourData}><CartesianGrid stroke="var(--chart-grid)" vertical={false} strokeDasharray="3 6"/><XAxis dataKey="hour" interval={3} stroke="var(--text-3)" tickLine={false} axisLine={false}/><YAxis allowDecimals={false} width={28} stroke="var(--text-3)" tickLine={false} axisLine={false}/><Tooltip formatter={(value) => [`${Number(value)} ${Number(value) === 1 ? "venda" : "vendas"}`, "Aprovadas"]} contentStyle={{ background: "var(--panel)", border: "1px solid var(--line)", borderRadius: 8, color: "var(--text)" }}/><Bar dataKey="value" fill="var(--chart-revenue)" radius={[3,3,0,0]}/></BarChart></ResponsiveContainer> : <p className="chart-empty">Sem vendas aprovadas no período.</p>}</div></article>
      </section>

      {syncHistory.hasHistory && syncHistory.deltas.length ? <section className="sync-flash">
        <div className="sync-flash__head">{syncHistory.roiDown > 0 ? <TrendingDown size={16} /> : <History size={16} />}<span><strong>{syncHistory.roiDown > 0 ? `${syncHistory.roiDown} ${syncHistory.roiDown === 1 ? "campanha" : "campanhas"} com ROI em queda` : "Sem quedas de ROI no último sync"}</strong><small>vs. o sync de {formatSince(syncHistory.previousCapturedAt)} · {syncHistory.roiUp} em alta · detalhe em Meta Ads</small></span></div>
        <ul>{syncHistory.deltas.slice(0, 3).map((delta) => {
          const roiDown = (delta.roiChange ?? 0) < -0.005;
          const revUp = delta.revenueChange > 0;
          return <li key={delta.externalId}>
            <b>{delta.name}</b>
            <span className={roiDown ? "is-neg" : (delta.roiChange ?? 0) > 0.005 ? "is-pos" : "is-flat"}>ROI {formatRatio(delta.previous.roi)} → {formatRatio(delta.current.roi)}</span>
            <span className={revUp ? "is-pos" : delta.revenueChange < 0 ? "is-neg" : "is-flat"}>Fat. {formatMoney(delta.previous.revenueCents)} → {formatMoney(delta.current.revenueCents)}</span>
          </li>;
        })}</ul>
      </section> : null}
      <section className="status-strip"><div><span>Vendas pendentes</span><strong>{formatMoney(statusTotals.pendingCents)}</strong><small>{statusTotals.pendingOrders} {statusTotals.pendingOrders === 1 ? "pedido" : "pedidos"} aguardando pagamento · todas as contas</small></div><div><span>Não concluídas</span><strong>{formatMoney(statusTotals.unpaidCents)}</strong><small>{unpaidDetails || "Nenhum pedido cancelado, expirado ou recusado"} · valor não recebido</small></div><div><span>Sem rastreio</span><strong>{formatMoney(untracked.netCents)}</strong><small>{untracked.count} {untracked.count === 1 ? "venda orgânica/direta" : "vendas orgânicas/diretas"}</small></div><div><span>Reembolsadas</span><strong>{formatMoney(statusTotals.refundedCents)}</strong><small>Todas as contas · período</small></div><div><span>Chargeback</span><strong>{formatMoney(statusTotals.chargebackCents)}</strong><small>Todas as contas · período</small></div></section>
      {costsOpen ? <div className="dialog-backdrop" role="presentation"><section className="integration-dialog costs-dialog" role="dialog" aria-modal="true" aria-labelledby="costs-title"><button className="dialog-close" type="button" aria-label="Fechar" onClick={() => setCostsOpen(false)}><X size={17} /></button><span className="eyebrow">Configuração por dashboard</span><h2 id="costs-title">Custos do Meta Ads</h2><p>Informe a porcentagem cobrada sobre o investimento em anúncios. Ela será adicionada ao custo de mídia e usada no lucro, ROI, ROAS e CPA desta operação.</p><label>Taxa de imposto<input inputMode="decimal" value={taxDraft} onChange={(event) => setTaxDraft(event.target.value.replace(/[^\d,.]/g, ""))} placeholder="Ex.: 10" autoFocus /><small className="field-hint">Digite apenas o número. Exemplo: 10 = 10%.</small></label><label>Ticket médio (R$)<input inputMode="decimal" value={ticketDraft} onChange={(event) => setTicketDraft(event.target.value.replace(/[^\d,.]/g, ""))} placeholder="Ex.: 37,90" /><small className="field-hint">Usado na Saúde do Funil (Meta Ads) pra avaliar CPV e Custo por Início de Checkout como % do ticket. Deixe em branco se não quiser usar essa checagem ainda.</small></label>{historicalTicket ? <p className="webhook-token-status"><Check size={13} /> Ticket médio real das suas {historicalTicket.sales} {historicalTicket.sales === 1 ? "venda aprovada" : "vendas aprovadas"}: <strong>{formatMoney(historicalTicket.cents)}</strong> <button type="button" className="link-button" onClick={() => setTicketDraft((historicalTicket.cents / 100).toFixed(2).replace(".", ","))}>Usar esse valor</button></p> : <p className="webhook-token-status webhook-token-status--pending"><AlertTriangle size={13} /> Ainda não há vendas aprovadas pra calcular um ticket médio real — informe manualmente por enquanto.</p>}<div className="cost-preview"><span>Investimento atual</span><strong>{formatMoney(metrics.spendCents)}</strong><span>Imposto estimado</span><strong>{formatMoney(Math.round(metrics.spendCents * (Number(taxDraft.replace(",", ".")) || 0) / 100))}</strong></div><div className="dialog-actions"><button className="ghost-button" type="button" onClick={() => setCostsOpen(false)}>Cancelar</button><button className="button" type="button" onClick={() => void saveTax()} disabled={savingTax}>{savingTax ? "Salvando…" : "Salvar"}</button></div></section></div> : null}
      {defaultAccountOpen ? <div className="dialog-backdrop" role="presentation" onClick={() => setDefaultAccountOpen(false)}><section className="integration-dialog" role="dialog" aria-modal="true" aria-labelledby="default-account-title" onClick={(event) => event.stopPropagation()}><button className="dialog-close" type="button" aria-label="Fechar" onClick={() => setDefaultAccountOpen(false)}><X size={17} /></button><span className="eyebrow">Configuração por dashboard</span><h2 id="default-account-title">Conta de anúncios padrão</h2><p>Escolha a conta Meta que deve aparecer automaticamente sempre que este dashboard for aberto.</p><label>Conta padrão<select value={defaultAccountDraft} onChange={(event) => setDefaultAccountDraft(event.target.value)}><option value="">Todas as contas</option>{accountOptions.map((account) => <option key={account.value} value={account.value}>{account.label}</option>)}</select></label><small className="field-hint">Você ainda poderá trocar a conta ou selecionar todas pelos filtros.</small><div className="dialog-actions"><button className="ghost-button" type="button" onClick={() => setDefaultAccountOpen(false)}>Cancelar</button><button className="button" type="button" onClick={() => void saveDefaultAccount()} disabled={savingDefaultAccount}>{savingDefaultAccount ? "Salvando…" : "Salvar preferência"}</button></div></section></div> : null}
      {defaultProductOpen ? <div className="dialog-backdrop" role="presentation" onClick={() => setDefaultProductOpen(false)}><section className="integration-dialog" role="dialog" aria-modal="true" aria-labelledby="default-product-title" onClick={(event) => event.stopPropagation()}><button className="dialog-close" type="button" aria-label="Fechar" onClick={() => setDefaultProductOpen(false)}><X size={17} /></button><span className="eyebrow">Configuração por dashboard</span><h2 id="default-product-title">Produto padrão</h2><p>Escolha o produto que deve aparecer automaticamente sempre que este dashboard for aberto — útil quando o dashboard mistura mais de um produto e você acompanha um específico no dia a dia.</p><label>Produto padrão<select value={defaultProductDraft} onChange={(event) => setDefaultProductDraft(event.target.value)}><option value="">Todos os produtos</option>{productOptions.map((product) => <option key={product.value} value={product.value}>{product.label}</option>)}</select></label><small className="field-hint">Você ainda poderá trocar o produto ou selecionar todos pelos filtros.</small><div className="dialog-actions"><button className="ghost-button" type="button" onClick={() => setDefaultProductOpen(false)}>Cancelar</button><button className="button" type="button" onClick={() => void saveDefaultProduct()} disabled={savingDefaultProduct}>{savingDefaultProduct ? "Salvando…" : "Salvar preferência"}</button></div></section></div> : null}
    </div>
  );
}
