import { userClient } from "../_shared/supabase.ts";
import { json, options } from "../_shared/http.ts";
import { safeCell } from "../_shared/limits.ts";

type Level = "account" | "campaign" | "adset" | "ad";
type ExportRow = Record<string, unknown>;
const levels = new Set<Level>(["account", "campaign", "adset", "ad"]);
const defaultColumns = ["level", "name", "status", "daily_budget_cents", "sales", "gross_cents", "net_cents", "spend_cents", "meta_tax_cents", "total_cost_cents", "profit_cents", "roas", "roi", "margin", "cpa_cents", "impressions", "reach", "frequency", "total_clicks", "link_clicks", "ctr", "cpc_cents", "cpm_cents", "page_views", "view_content", "initiated_checkouts", "conversion_rate", "video_views", "thruplays", "video_p25_views", "video_p50_views", "video_p75_views", "video_p95_views", "video_p100_views", "utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term", "last_sync_at"];
const aliases: Record<string, string> = { entidade: "name", campanha: "name", orçamento: "daily_budget_cents", vendas: "sales", faturamento: "gross_cents", "faturamento bruto": "gross_cents", "faturamento líquido": "net_cents", gastos: "spend_cents", gasto: "spend_cents", imposto: "meta_tax_cents", "custo total": "total_cost_cents", lucro: "profit_cents", impressões: "impressions", alcance: "reach", frequência: "frequency", cliques: "link_clicks", "cliques totais": "total_clicks", ctr: "ctr", cpc: "cpc_cents", cpm: "cpm_cents", ic: "initiated_checkouts", viewcontent: "view_content", "taxa de conversão": "conversion_rate", hook: "hook_rate", "hold rate": "hold_rate", thruplay: "thruplays", origem: "utm_source", meio: "utm_medium", conteúdo: "utm_content", termo: "utm_term", atualização: "last_sync_at" };

Deno.serve(async (req) => {
  const preflight = options(req); if (preflight) return preflight;
  if (req.method !== "POST") return json({ error: "Método não permitido" }, 405);
  const client = userClient(req);
  const { data: { user } } = await client.auth.getUser();
  if (!user) return json({ error: "Não autorizado" }, 401);
  const body = await req.json().catch(() => ({})) as Record<string, unknown>;
  const projectId = typeof body.projectId === "string" ? body.projectId : "";
  if (!projectId) return json({ error: "projectId é obrigatório" }, 400);
  const level = typeof body.level === "string" && levels.has(body.level as Level) ? body.level as Level : "campaign";
  const start = validDate(body.start) ? String(body.start) : "1970-01-01";
  const end = validDate(body.end) ? String(body.end) : "2999-12-31";
  const columns = normalizeColumns(body.columns);
  const { data: project, error: projectError } = await client.from("projects").select("id,meta_tax_rate_bps").eq("id", projectId).eq("owner_id", user.id).maybeSingle();
  if (projectError) return json({ error: projectError.message }, 500);
  if (!project) return json({ error: "Dashboard não encontrado" }, 404);
  const [{ data: insights, error: insightError }, { data: orders, error: orderError }] = await Promise.all([
    fetchPages((from, to) => client.from("meta_insights_daily").select("*").eq("project_id", projectId).eq("level", level).gte("insight_date", start).lte("insight_date", end).range(from, to)),
    fetchPages((from, to) => client.from("orders").select("transaction_at,status,gross_cents,reported_gross_cents,net_cents,campaign_id,adset_id,ad_id,utm_source,utm_medium,utm_campaign,utm_content,utm_term").eq("project_id", projectId).gte("transaction_at", `${start}T00:00:00-03:00`).lte("transaction_at", `${end}T23:59:59.999-03:00`).range(from, to)),
  ]);
  if (insightError || orderError) return json({ error: insightError?.message ?? orderError?.message }, 500);
  const taxRate = Number(project.meta_tax_rate_bps ?? 0) / 10000;
  const rows = aggregateInsights((insights ?? []) as ExportRow[]).map((insight) => {
    const attributed = (orders ?? []).filter((order) => matchesLevel(order as ExportRow, insight, level));
    const approved = attributed.filter((order) => order.status === "approved");
    const spend = Number(insight.spend_cents ?? 0), gross = approved.some((order) => order.reported_gross_cents == null) ? null : sum(approved, "reported_gross_cents"), net = sum(approved, "net_cents");
    const tax = Math.round(spend * taxRate), total = spend + tax, profit = net - total;
    return { ...insight, sales: approved.length, gross_cents: gross, net_cents: net, meta_tax_cents: tax, total_cost_cents: total, profit_cents: profit, roas: spend && gross !== null ? gross / spend : null, roi: total ? profit / total : null, margin: net ? profit / net : null, cpa_cents: approved.length ? Math.round(spend / approved.length) : null, conversion_rate: Number(insight.initiated_checkouts ?? 0) ? approved.length / Number(insight.initiated_checkouts) : null, utm_source: firstValue(approved, "utm_source"), utm_medium: firstValue(approved, "utm_medium"), utm_campaign: firstValue(approved, "utm_campaign"), utm_content: firstValue(approved, "utm_content"), utm_term: firstValue(approved, "utm_term") } as ExportRow;
  });
  const csv = toCsv(rows, columns);
  return new Response(csv, { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="trackvendas-${level}-${start}-${end}.csv"` } });
});

function validDate(value: unknown) { return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value); }
async function fetchPages<T>(build: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>) {
  const rows: T[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await build(from, from + 999);
    if (error) return { data: null, error };
    rows.push(...(data ?? []));
    if (!data || data.length < 1000) return { data: rows, error: null };
  }
}
function normalizeColumns(value: unknown) { const values = Array.isArray(value) ? value.map(String) : typeof value === "string" ? value.split(",") : []; const result = values.map((item) => aliases[item.trim().toLocaleLowerCase("pt-BR")] ?? item.trim()).filter((item) => /^[a-z][a-z0-9_]*$/.test(item)); return [...new Set(result)].length ? [...new Set(result)] : defaultColumns; }
function aggregateInsights(rows: ExportRow[]) { const grouped = new Map<string, ExportRow>(); for (const row of rows) { const key = String(row.external_id ?? ""); const current = grouped.get(key) ?? { level: row.level, external_id: key, name: row.name, status: row.delivery_status ?? "ACTIVE", spend_cents: 0, impressions: 0, reach: 0, total_clicks: 0, link_clicks: 0, page_views: 0, view_content: 0, initiated_checkouts: 0, video_views: 0, thruplays: 0, video_p25_views: 0, video_p50_views: 0, video_p75_views: 0, video_p95_views: 0, video_p100_views: 0, last_sync_at: row.synced_at }; for (const keyName of ["spend_cents", "impressions", "total_clicks", "link_clicks", "page_views", "view_content", "initiated_checkouts", "video_views", "thruplays", "video_p25_views", "video_p50_views", "video_p75_views", "video_p95_views", "video_p100_views"]) current[keyName] = Number(current[keyName] ?? 0) + Number(row[keyName] ?? 0); current.reach = Math.max(Number(current.reach ?? 0), Number(row.reach ?? 0)); current.status = row.raw_metrics && (row.raw_metrics as ExportRow).effective_status === "PAUSED" ? "PAUSED" : current.status; grouped.set(key, current); } return [...grouped.values()].map((row) => { const spend = Number(row.spend_cents ?? 0), impressions = Number(row.impressions ?? 0), reach = Number(row.reach ?? 0), links = Number(row.link_clicks ?? 0), views = Number(row.page_views ?? 0), videos = Number(row.video_views ?? 0); return { ...row, frequency: reach ? impressions / reach : null, ctr: impressions ? links / impressions : null, cpc_cents: links ? spend / links : null, cpm_cents: impressions ? spend * 1000 / impressions : null, cpv_cents: views ? spend / views : null, hook_rate: impressions ? videos / impressions : null, hold_rate: videos ? Number(row.thruplays ?? 0) / videos : null }; }); }
function matchesLevel(order: ExportRow, insight: ExportRow, level: Level) { if (level === "account") return false; const field = level === "campaign" ? "campaign_id" : level === "adset" ? "adset_id" : "ad_id"; return order[field] && String(order[field]) === String(insight.external_id); }
function sum(rows: ExportRow[], key: string) { return rows.reduce((total, row) => total + Number(row[key] ?? 0), 0); }
function firstValue(rows: ExportRow[], key: string) { return rows.find((row) => row[key])?.[key] ?? null; }
function toCsv(rows: ExportRow[], columns: string[]) { const escape = (value: unknown) => `"${safeCell(value).replaceAll('"', '""')}"`; return `\uFEFF${columns.join(";")}\n${rows.map((row) => columns.map((column) => escape(row[column])).join(";")).join("\n")}`; }
