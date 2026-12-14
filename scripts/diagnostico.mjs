/**
 * Diz o que está funcionando e o que fazer com o que não está:
 *
 *   npm run diagnostico
 *
 * Só lê. Não mostra nenhuma chave.
 */
import { existsSync } from "node:fs";
import { join } from "node:path";
import { RAIZ, apiSupabase, aviso, buscar, conferirNode, etapa, executar, feito, lerEnv, parar, sqlEm } from "./instalador/comum.mjs";

const problema = (texto) => {
  process.exitCode = 1;
  console.log(`  FALHA  ${texto}`);
};

await executar(async () => {
  etapa("Computador");
  conferirNode();
  feito(`Node.js ${process.versions.node}`);
  if (!existsSync(join(RAIZ, ".env"))) parar("o arquivo .env ainda não existe. Rode `npm run instalar`.");
  const env = lerEnv();
  const faltam = ["SUPABASE_PROJECT_REF", "VITE_SUPABASE_URL", "VITE_SUPABASE_PUBLISHABLE_KEY"].filter((n) => !env[n]);
  if (faltam.length) parar(`a instalação não terminou (falta ${faltam.join(", ")}). Rode \`npm run instalar\`.`);
  feito(".env preenchido");

  etapa("Supabase");
  const url = env.VITE_SUPABASE_URL;
  const chave = { apikey: env.VITE_SUPABASE_PUBLISHABLE_KEY };
  const acesso = await buscar(`${url}/auth/v1/settings`, { headers: chave }, 3).then((r) => r.json()).catch(() => null);
  if (!acesso) problema(`o projeto não respondeu. Se estiver pausado, abra https://supabase.com/dashboard/project/${env.SUPABASE_PROJECT_REF} e clique em “Resume project”`);
  else if (acesso.disable_signup) feito("login no ar e cadastro público fechado");
  else problema("o cadastro público está ABERTO. Rode `npm run instalar` para fechar");

  const funcao = await buscar(`${url}/functions/v1/track?key=conferencia`, {}, 3).catch(() => null);
  const corpo = await funcao?.json().catch(() => ({}));
  if (corpo?.error === "Projeto não encontrado") feito("rastreador e webhooks respondendo");
  else problema(`as funções responderam ${funcao?.status ?? "nada"}. Rode \`npm run instalar\` de novo`);

  if (!env.SUPABASE_ACCESS_TOKEN) aviso("SUPABASE_ACCESS_TOKEN vazio: o painel continua funcionando, mas não dá para conferir o banco nem atualizar");
  else {
    const sql = sqlEm(apiSupabase(env.SUPABASE_ACCESS_TOKEN), env.SUPABASE_PROJECT_REF);
    const [r] = await sql(`select
      (select count(*) from public.projects)::int as dashboards,
      (select count(*) from public.orders where created_at > now() - interval '7 days')::int as vendas,
      (select count(*) from public.tracking_events where created_at > now() - interval '7 days')::int as visitas,
      (select count(*) from public.raw_webhook_events where processing_status = 'failed')::int as falhas,
      (select count(*) from public.integrations where kind = 'meta' and status = 'connected')::int as metas,
      (select max(started_at)::text from public.sync_runs where status = 'success') as sincronizacao,
      (select count(*) from cron.job where jobname like 'trackvendas-%' and active)::int as tarefas,
      (select count(*) from vault.secrets where name in ('trackvendas_project_url', 'trackvendas_internal_secret'))::int as cofre`);
    feito(`banco: ${r.dashboards} dashboard(s); nos últimos 7 dias, ${r.visitas} evento(s) de página e ${r.vendas} venda(s)`);
    if (r.tarefas >= 3 && r.cofre === 2) feito("sincronização automática ligada (a cada 15 minutos)");
    else problema("a sincronização automática está desligada. Rode `npm run instalar` de novo");
    if (r.falhas) aviso(`${r.falhas} webhook(s) chegaram e não puderam ser lidos. Veja em Eventos, no painel`);
    if (!r.metas) aviso("Meta Ads ainda não conectada em nenhum dashboard (Integrações, no painel)");
    else if (!r.sincronizacao) aviso("a Meta está conectada, mas ainda não houve sincronização com sucesso");
  }

  etapa("Na internet");
  const site = env.VITE_PAINEL_URL;
  if (!site) return aviso("ainda não publicado: o rastreador só funciona neste computador. Para publicar: npm run publicar\n");
  for (const [nome, caminho] of [["painel", "/"], ["rastreador", "/tracker.js"]]) {
    const r = await buscar(`${site}${caminho}`, {}, 2).catch(() => null);
    if (r?.ok) feito(nome);
    else problema(`${nome}: respondeu ${r?.status ?? "nada"}. Rode \`npm run publicar\` de novo`);
  }
  console.log("");
});
