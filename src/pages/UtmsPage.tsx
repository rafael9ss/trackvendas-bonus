import { useMemo, useState } from "react";
import { Braces, Check, Clipboard, Download, ExternalLink, Link2, Plus, Search } from "lucide-react";
import { Filters } from "../components/Filters";
import { PageHeader } from "../components/PageHeader";
import { downloadCsv } from "../lib/csv";
import { trackerScriptUrl, trackerUnreachable } from "../lib/tracker";
import { formatMoney, formatRatio } from "../lib/metrics";
import { getDateRange, isInDateRange, type DateRange } from "../lib/dateRange";
import { emptyDashboardFilters, filterInsights, filterOrders, type DashboardFilters } from "../lib/filters";
import { useTrackVendas } from "../store/TrackVendasContext";

const metaTemplate = "utm_source=meta&utm_campaign={{campaign.name}}&utm_medium={{adset.name}}&utm_content={{ad.name}}&utm_term={{placement}}&campaign_id={{campaign.id}}&adset_id={{adset.id}}&ad_id={{ad.id}}&placement={{placement}}&site_source_name={{site_source_name}}";
// UTMs de teste claramente marcados: a visita aparece no painel como TESTE-… e abre o painel de diagnóstico (tv_debug).
const testParams: Array<[string, string]> = [["utm_source", "teste"], ["utm_medium", "TESTE-CONJUNTO"], ["utm_campaign", "TESTE-CAMPANHA"], ["utm_content", "TESTE-ANUNCIO"], ["utm_term", "Teste_Feed"], ["campaign_id", "999001"], ["adset_id", "999002"], ["ad_id", "999003"], ["placement", "Teste_Feed"], ["tv_debug", "1"]];
const platformOptions = [{ value: "meta", label: "Meta Ads" }, { value: "payt", label: "Payt" }, { value: "vega", label: "Vega" }, { value: "wiapy", label: "Wiapy" }, { value: "hotmart", label: "Hotmart" }, { value: "mundipay", label: "MundiPay" }, { value: "xpag", label: "XPag" }];

export function UtmsPage() {
  const { orders, insights, products, adAccounts, activeProject } = useTrackVendas();
  const [dateRange, setDateRange] = useState<DateRange>(() => getDateRange("7d"));
  const [groupBy, setGroupBy] = useState<"utmCampaign" | "utmSource" | "utmContent">("utmCampaign");
  const [query, setQuery] = useState("");
  const [copied, setCopied] = useState(false);
  const [baseUrl, setBaseUrl] = useState("https://seusite.com/oferta");
  const [source, setSource] = useState("instagram");
  const [campaign, setCampaign] = useState("bio-perfil");
  const [generatedUrl, setGeneratedUrl] = useState("");
  const [filters, setFilters] = useState<DashboardFilters>(emptyDashboardFilters);
  const [testPage, setTestPage] = useState(() => (activeProject.trackingDomains?.[0] ? `https://${activeProject.trackingDomains[0]}` : ""));
  const trackerUrl = `${trackerScriptUrl}?key=${activeProject.publicKey}`;
  const trackerEndpoint = `${import.meta.env.VITE_SUPABASE_URL || "https://seu-projeto.supabase.co"}/functions/v1/track`;
  const installSnippet = `<script async src="${trackerUrl}" data-endpoint="${trackerEndpoint}"></script>`;
  const filteredOrders = useMemo(() => filterOrders(orders.filter((order) => isInDateRange(order.createdAt, dateRange)), filters, insights), [dateRange, filters, insights, orders]);
  const filteredInsights = useMemo(() => filterInsights(insights.filter((insight) => !insight.insightDate || isInDateRange(insight.insightDate, dateRange)), filters, orders), [dateRange, filters, insights, orders]);
  const accountOptions = useMemo(() => adAccounts.filter((account) => account.active).map((account) => ({ value: account.id, label: account.name || account.externalId })), [adAccounts]);
  const productOptions = useMemo(() => products.map((product) => ({ value: product.id, label: product.name })), [products]);
  const campaignInsights = useMemo(() => {
    const grouped = new Map<string, { id: string; campaignId?: string; name: string; spend: number; clicks: number }>();
    for (const insight of filteredInsights) {
      if (insight.level !== "campaign") continue;
      const campaignKey = insight.campaignId || insight.id;
      const current = grouped.get(campaignKey) ?? { id: campaignKey, campaignId: insight.campaignId, name: insight.name, spend: 0, clicks: 0 };
      current.spend += insight.spendCents;
      current.clicks += insight.clicks;
      grouped.set(campaignKey, current);
    }
    return [...grouped.values()];
  }, [filteredInsights]);
  const rows = useMemo(() => {
    type Row = { name: string; sales: number; gross: number | null; net: number; spend: number | null; clicks: number | null };
    const groups = new Map<string, Row>();
    const campaignsById = new Map<string, (typeof campaignInsights)[number]>();
    for (const campaign of campaignInsights) {
      campaignsById.set(campaign.id, campaign);
      if (campaign.campaignId) campaignsById.set(campaign.campaignId, campaign);
    }
    const campaignsByName = new Map(campaignInsights.map((item) => [item.name.toLocaleLowerCase(), item]));
    const orderCampaign = (order: (typeof filteredOrders)[number]) => order.campaignId ? campaignsById.get(order.campaignId) : order.utmCampaign ? campaignsByName.get(order.utmCampaign.toLocaleLowerCase()) : undefined;
    for (const order of filteredOrders) {
      // When grouping by campaign, prefer the Meta entity name so a UTM label
      // variation cannot create a second row with the same spend.
      const campaign = groupBy === "utmCampaign" ? orderCampaign(order) : undefined;
      const key = campaign?.name || order[groupBy] || "(não identificado)";
      const current = groups.get(key) ?? { name: key, sales: 0, gross: 0, net: 0, spend: null, clicks: null };
      if (order.status === "approved") {
        current.sales += 1;
        const customerPaid = order.reportedGrossCents === undefined ? (order.currency && order.currency !== "BRL" ? null : order.grossCents) : order.reportedGrossCents;
        if (current.gross !== null) current.gross = customerPaid === null ? null : current.gross + customerPaid;
        current.net += order.netCents;
      }
      groups.set(key, current);
    }
    if (groupBy === "utmCampaign") {
      for (const campaign of campaignInsights) {
        const row = groups.get(campaign.name) ?? { name: campaign.name, sales: 0, gross: 0, net: 0, spend: null, clicks: null };
        row.spend = (row.spend ?? 0) + campaign.spend;
        row.clicks = (row.clicks ?? 0) + campaign.clicks;
        groups.set(campaign.name, row);
      }
    } else {
      // Meta does not expose UTM source/content dimensions. Rateio só é feito
      // quando existe vínculo explícito do pedido com uma campanha; o restante
      // continua N/A para não inventar custo atribuído.
      const campaignOrderCounts = new Map<string, number>();
      const campaignGroupCounts = new Map<string, Map<string, number>>();
      for (const order of filteredOrders) {
        const campaign = orderCampaign(order);
        if (!campaign) continue;
        campaignOrderCounts.set(campaign.id, (campaignOrderCounts.get(campaign.id) ?? 0) + 1);
        const byGroup = campaignGroupCounts.get(campaign.id) ?? new Map<string, number>();
        const groupName = order[groupBy] || "(não identificado)";
        byGroup.set(groupName, (byGroup.get(groupName) ?? 0) + 1);
        campaignGroupCounts.set(campaign.id, byGroup);
      }
      for (const [groupName, row] of groups) {
        let spend = 0; let clicks = 0; let matched = false;
        for (const campaign of campaignInsights) {
          const totalOrders = campaignOrderCounts.get(campaign.id) ?? 0;
          const groupOrders = campaignGroupCounts.get(campaign.id)?.get(groupName) ?? 0;
          if (!totalOrders || !groupOrders) continue;
          const share = groupOrders / totalOrders;
          spend += campaign.spend * share;
          clicks += campaign.clicks * share;
          matched = true;
        }
        row.spend = matched ? Math.round(spend) : null;
        row.clicks = matched ? Math.round(clicks) : null;
      }
    }
    return [...groups.values()].filter((row) => row.name.toLowerCase().includes(query.toLowerCase())).sort((a, b) => (b.gross ?? -1) - (a.gross ?? -1) || (b.spend ?? -1) - (a.spend ?? -1));
  }, [campaignInsights, filteredOrders, groupBy, query]);
  const organicUrl = `${baseUrl}?utm_source=${encodeURIComponent(source)}&utm_medium=organic&utm_campaign=${encodeURIComponent(campaign)}`;
  const displayUrl = generatedUrl || organicUrl;
  const testUrl = useMemo(() => {
    const raw = testPage.trim();
    if (!raw) return null;
    try {
      const url = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
      testParams.forEach(([name, value]) => url.searchParams.set(name, value));
      return url;
    } catch { return null; }
  }, [testPage]);
  const trackingDomains = activeProject.trackingDomains ?? [];
  const testHostAllowed = !testUrl || trackingDomains.length === 0 || trackingDomains.some((domain) => { const host = testUrl.hostname.toLowerCase(); const item = domain.toLowerCase(); return host === item || host.endsWith(`.${item}`); });

  async function copy(text: string) { try { await navigator.clipboard.writeText(text); setCopied(true); window.setTimeout(() => setCopied(false), 1500); } catch { setCopied(false); window.alert("Não foi possível copiar automaticamente. Selecione o texto e copie manualmente."); } }
  function exportRows() { downloadCsv("trackvendas-utms.csv", rows.map((row) => ({ UTM: row.name, Vendas: row.sales, Faturamento: row.gross === null ? "N/A" : row.gross / 100, Gasto: row.spend === null ? "N/A" : row.spend / 100, ROAS: row.spend && row.gross !== null ? row.gross / row.spend : "N/A" }))); }

  return (
    <div className="page utm-page">
      <PageHeader eyebrow="Atribuição" title="Relatório de UTMs" description="Entenda quais mensagens, campanhas e canais realmente terminam em venda." actions={<button className="button button--secondary" type="button" onClick={exportRows}><Download size={16}/> Exportar CSV</button>} />
      {trackerUnreachable ? <p className="utm-attribution-note">Este painel está só no seu computador, e a sua página na internet não chega até ele. Publique (npm run publicar) antes de copiar o código do rastreador.</p> : null}
      <Filters dateRange={dateRange} onDateRangeChange={setDateRange} filters={filters} onFiltersChange={setFilters} accountOptions={accountOptions} productOptions={productOptions} platformOptions={platformOptions} onClear={() => setFilters(emptyDashboardFilters)} />
      <section className="utm-tools">
        <article className="code-card"><div className="code-card__head"><div><Braces size={19}/><span><strong>Parâmetros para Meta Ads</strong><small>Cole em “Parâmetros de URL” no anúncio</small></span></div><button type="button" onClick={() => void copy(metaTemplate)}>{copied ? <Check size={15}/> : <Clipboard size={15}/>} {copied ? "Copiado" : "Copiar"}</button></div><code>{metaTemplate}</code></article>
        <article className="code-card code-card--script"><div className="code-card__head"><div><Link2 size={19}/><span><strong>Script de rastreamento</strong><small>Instale antes do fechamento de &lt;/body&gt;</small></span></div><button type="button" onClick={() => void copy(installSnippet)}><Clipboard size={15}/> Copiar</button></div><code>{installSnippet}</code></article>
      </section>
      <section className="data-card">
        <div className="table-toolbar"><div className="search-field"><Search size={16}/><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Buscar UTM"/></div><label className="compact-select">Agrupar por<select value={groupBy} onChange={(event) => setGroupBy(event.target.value as typeof groupBy)}><option value="utmCampaign">utm_campaign</option><option value="utmSource">utm_source</option><option value="utmContent">utm_content</option></select></label></div>
        {groupBy !== "utmCampaign" ? <p className="utm-attribution-note">Gasto e cliques são rateados apenas entre pedidos com campanha Meta identificada; linhas sem vínculo mostram N/A.</p> : null}
        <div className="data-table-wrap"><table className="data-table"><thead><tr><th>UTM</th><th>Vendas</th><th>CPA</th><th>Gasto</th><th>Faturamento</th><th>Lucro</th><th>ROAS</th><th>Cliques</th></tr></thead><tbody>{rows.length ? rows.map((row) => <tr key={row.name}><td><strong>{row.name}</strong></td><td>{row.sales}</td><td>{formatMoney(row.spend !== null && row.sales ? Math.round(row.spend / row.sales) : null)}</td><td>{formatMoney(row.spend)}</td><td>{formatMoney(row.gross)}</td><td className={row.spend === null ? "" : "value-positive"}>{formatMoney(row.spend === null ? null : row.net - row.spend)}</td><td><strong>{formatRatio(row.spend !== null && row.spend > 0 && row.gross !== null ? row.gross / row.spend : null)}</strong></td><td>{row.clicks === null ? "N/A" : row.clicks.toLocaleString("pt-BR")}</td></tr>) : <tr><td colSpan={8} className="table-empty">Nenhum dado de UTM no período selecionado.</td></tr>}</tbody></table></div>
      </section>
      <section className="organic-builder"><div><span className="eyebrow">Links próprios</span><h2>Gerador de UTM orgânica</h2><p>Crie links padronizados para bio, stories, e-mail ou parceiros.</p></div><div className="organic-form"><label>URL<input value={baseUrl} onChange={(event) => setBaseUrl(event.target.value)}/></label><label>Origem<input value={source} onChange={(event) => setSource(event.target.value)}/></label><label>Campanha<input value={campaign} onChange={(event) => setCampaign(event.target.value)}/></label><button type="button" className="button button--primary" onClick={() => setGeneratedUrl(organicUrl)}><Plus size={16}/> Gerar</button></div><div className="generated-url"><code>{displayUrl}</code><button type="button" aria-label="Copiar link gerado" onClick={() => void copy(displayUrl)}><Clipboard size={15}/></button></div></section>
      <section className="organic-builder"><div><span className="eyebrow">Diagnóstico</span><h2>Testar rastreamento</h2><p>Abra a sua página de vendas com UTMs de teste. Um painel aparece na própria página e mostra se o script está instalado, se os UTMs foram capturados, se os links de checkout foram marcados e se os eventos chegaram.</p></div><div className="organic-form"><label>Página de vendas<input value={testPage} onChange={(event) => setTestPage(event.target.value)} placeholder="https://suapagina.com"/></label>{testUrl ? <a className="button button--primary" href={testUrl.toString()} target="_blank" rel="noopener noreferrer"><ExternalLink size={16}/> Abrir em modo teste</a> : <button type="button" className="button button--primary" disabled><ExternalLink size={16}/> Abrir em modo teste</button>}</div>{!testHostAllowed ? <p className="utm-attribution-note">Este endereço não está nos domínios de rastreamento deste painel ({trackingDomains.join(", ")}). Os eventos serão recusados (erro 403). Cadastre o domínio antes de testar.</p> : null}<div className="generated-url"><code>{testUrl ? testUrl.toString() : "Informe o endereço da página de vendas"}</code><button type="button" aria-label="Copiar link de teste" disabled={!testUrl} onClick={() => testUrl && void copy(testUrl.toString())}><Clipboard size={15}/></button></div><ol style={{ margin: "14px 0 0", paddingLeft: 20, display: "grid", gap: 6 }}><li><strong>Configuração do painel</strong> e <strong>Domínio desta página</strong> devem estar com ✓ (a chave é a deste painel: {activeProject.publicKey.slice(0, 12)}…).</li><li><strong>UTMs desta visita</strong> deve listar utm_source=teste e os IDs de teste.</li><li><strong>Links de checkout marcados</strong> deve mostrar o botão de compra já com os parâmetros. Se disser “nenhum”, o domínio do checkout não está cadastrado ou o botão não é um link comum.</li><li><strong>Eventos enviados</strong> deve mostrar page_view e view_content com 202. Se aparecer 403, o domínio da página não está cadastrado.</li></ol><p className="utm-attribution-note">Cada teste registra uma visita marcada como teste (UTMs TESTE-…), que entra na contagem de visitas deste painel.</p></section>
    </div>
  );
}
