/**
 * Instala ou atualiza tudo no Supabase da pessoa:
 *
 *   npm run instalar
 *
 * Cria o projeto, o login do painel, as tabelas e as funções, liga a
 * sincronização automática, fecha o cadastro público e preenche o .env. Pode
 * rodar quantas vezes quiser: continua de onde parou.
 */
import { randomBytes } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import {
  RAIZ, apiSupabase, aviso, buscar, conferirNode, conferirProjetoEscolhido, credenciais, esperarProjeto, etapa, executar, fecharCadastro,
  feito, garantirUsuario, gravarEnv, lerEnv, npx, obterChaves, obterProjeto, parar, prepararEnv, sqlEm, texto, urlDoProjeto,
} from "./instalador/comum.mjs";

await executar(async () => {
  conferirNode();
  if (prepararEnv()) {
    parar("criei o arquivo .env e abri no editor de texto. A pessoa preenche as 3 primeiras linhas, salva, e aí é só rodar `npm run instalar` de novo.");
  }
  const env = lerEnv();
  const token = credenciais(env);
  const pedir = apiSupabase(token);

  etapa("1. Projeto no Supabase");
  const { ref, novo, conhecido } = await obterProjeto(pedir, env, "trackvendas");
  const sql = sqlEm(pedir, ref);
  const url = urlDoProjeto(ref);
  if (!conhecido) {
    await esperarProjeto(pedir, ref);
    await conferirProjetoEscolhido(sql, "projects");
  }
  gravarEnv({ SUPABASE_PROJECT_REF: ref });
  await esperarProjeto(pedir, ref);
  feito(novo ? "criado" : "encontrado");

  etapa("2. Acesso");
  const { publica, secreta } = await obterChaves(pedir, ref);
  await fecharCadastro(pedir, ref);
  feito("cadastro público fechado");
  feito(`login ${env.PAINEL_EMAIL}: ${await garantirUsuario(url, secreta, env.PAINEL_EMAIL, env.PAINEL_SENHA)}`);

  etapa("3. Tabelas");
  feito(`${await aplicarMigracoes(sql)} atualizações aplicadas`);

  etapa("4. Funções (leva de 1 a 3 minutos)");
  // O banco chama as funções a cada 15 minutos; este segredo prova que é ele.
  const segredo = randomBytes(32).toString("hex");
  const segredos = {
    TRACKVENDAS_INTERNAL_SECRET: segredo,
    APP_ORIGIN: env.VITE_PAINEL_URL || "http://localhost:5174",
    ...(env.META_APP_ID && env.META_APP_SECRET ? { META_APP_ID: env.META_APP_ID, META_APP_SECRET: env.META_APP_SECRET } : {}),
  };
  await pedir("POST", `/projects/${ref}/secrets`, Object.entries(segredos).map(([name, value]) => ({ name, value })));
  await guardarNoCofre(sql, { trackvendas_project_url: url, trackvendas_internal_secret: segredo });
  if (!process.env.TESTE_SEM_FUNCOES) {
    publicarFuncoes(ref, token);
    await conferirFuncoes(url, segredo);
  }
  feito("publicadas e respondendo");

  gravarEnv({ VITE_SUPABASE_URL: url, VITE_SUPABASE_PUBLISHABLE_KEY: publica, PAINEL_SENHA: "" });
  console.log(`
PRONTO. O painel já funciona neste computador:

  npm run dev        abre em http://localhost:5174  (entre com ${env.PAINEL_EMAIL})
  npm run publicar   coloca na internet, para o rastreador funcionar na página de vendas
`);
});

/** Mesmo registro usado pela CLI do Supabase, então `supabase db push` também continua funcionando. */
async function aplicarMigracoes(sql) {
  await sql(`create schema if not exists supabase_migrations;
    create table if not exists supabase_migrations.schema_migrations (version text not null primary key);
    alter table supabase_migrations.schema_migrations add column if not exists statements text[];
    alter table supabase_migrations.schema_migrations add column if not exists name text;`);
  const aplicadas = async () => new Set((await sql("select version from supabase_migrations.schema_migrations")).map((l) => l.version));
  let prontas = await aplicadas();
  const pasta = join(RAIZ, "supabase", "migrations");
  let total = 0;
  for (const arquivo of readdirSync(pasta).filter((a) => a.endsWith(".sql")).sort()) {
    const [, versao, nome] = /^(\d+)_(.+)\.sql$/.exec(arquivo) ?? parar(`nome de migração inesperado: ${arquivo}`);
    if (prontas.has(versao)) continue;
    const conteudo = readFileSync(join(pasta, arquivo), "utf8");
    try {
      // cada arquivo entra inteiro ou não entra
      await sql(`begin;\n${conteudo}\n;insert into supabase_migrations.schema_migrations (version, name) values (${texto(versao)}, ${texto(nome)});\ncommit;`);
    } catch (erro) {
      // a resposta pode se perder com a atualização já gravada
      prontas = await aplicadas();
      if (!prontas.has(versao)) parar(`a atualização ${arquivo} falhou: ${erro.message}`);
    }
    total++;
  }
  await sql("notify pgrst, 'reload schema'");
  return total;
}

async function guardarNoCofre(sql, valores) {
  for (const [nome, valor] of Object.entries(valores)) {
    await sql(`do $cofre$
      declare atual uuid;
      begin
        select id into atual from vault.secrets where name = ${texto(nome)};
        if atual is null then perform vault.create_secret(${texto(valor)}, ${texto(nome)});
        else perform vault.update_secret(atual, ${texto(valor)});
        end if;
      end $cofre$`);
  }
}

function publicarFuncoes(ref, token) {
  let r;
  for (let i = 0; i < 3; i++) {
    // --use-api: empacota nos servidores do Supabase, sem precisar de Docker
    r = npx(["supabase", "functions", "deploy", "--use-api", "--project-ref", ref], { entrada: "", env: { SUPABASE_ACCESS_TOKEN: token } });
    if (r.ok) return;
  }
  parar(`as funções não foram publicadas:\n${`${r.saida}\n${r.erro}`.trim().split("\n").slice(-8).join("\n")}\nRode \`npm run instalar\` de novo.`);
}

/** Espera as funções enxergarem as chaves novas. */
async function conferirFuncoes(url, segredo) {
  for (let i = 0; i < 12; i++) {
    const publica = await buscar(`${url}/functions/v1/track?key=conferencia`);
    const interna = await buscar(`${url}/functions/v1/capi-retry`, { method: "POST", headers: { "x-trackvendas-internal": segredo, "Content-Type": "application/json" }, body: "{}" });
    if (publica.status === 404 && (await publica.json().catch(() => ({}))).error === "Projeto não encontrado" && interna.ok) return;
    await new Promise((r) => setTimeout(r, 5_000));
  }
  aviso("as funções foram publicadas, mas ainda não responderam. Espere uns minutos e rode `npm run diagnostico`.");
}
