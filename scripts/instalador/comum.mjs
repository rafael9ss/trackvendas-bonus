/**
 * Peças comuns do instalador: .env, API do Supabase e mensagens.
 * Sem dependências, para funcionar antes de qualquer `npm install` dar errado.
 *
 * Regra: nenhuma chave é impressa, nem em mensagem de erro.
 */
import { spawn, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const RAIZ = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const ARQUIVO_ENV = process.env.TESTE_ARQUIVO_ENV ?? join(RAIZ, ".env");
const API = process.env.TESTE_SUPABASE_API ?? "https://api.supabase.com";
const espera = (ms) => new Promise((r) => setTimeout(r, process.env.TESTE_SUPABASE_API ? 5 : ms));

export class Parada extends Error {}
/** Interrompe com uma mensagem que diz o que fazer, sem pilha de erro. */
export function parar(mensagem) {
  throw new Parada(mensagem);
}

export async function executar(principal) {
  try {
    await principal();
  } catch (erro) {
    if (erro instanceof Parada) console.error(`\nPAROU: ${erro.message}\n`);
    else console.error("\nERRO INESPERADO:", erro instanceof Error ? erro.message : erro, "\n");
    process.exitCode = 1;
  }
}

export const feito = (texto) => console.log(`  ok     ${texto}`);
export const aviso = (texto) => console.log(`  aviso  ${texto}`);
export const etapa = (texto) => console.log(`\n${texto}`);

export function conferirNode() {
  const [maior, menor] = process.versions.node.split(".").map(Number);
  if (maior < 22 || (maior === 22 && menor < 18)) {
    parar(`o Node.js instalado é o ${process.versions.node}, e é preciso o 22.18 ou mais novo. Instale a versão LTS em https://nodejs.org e abra o terminal de novo.`);
  }
}

// ------------------------------------------------------------- argumentos

/** `npm run instalar -- --projeto abc --aceito-custo` */
export function opcao(nome) {
  const i = process.argv.indexOf(`--${nome}`);
  if (i < 0) return undefined;
  const valor = process.argv[i + 1];
  return valor && !valor.startsWith("--") ? valor : true;
}

// ------------------------------------------------------------------- .env

export function lerEnv() {
  if (!existsSync(ARQUIVO_ENV)) return {};
  const env = {};
  for (const linha of readFileSync(ARQUIVO_ENV, "utf8").replace(/^﻿/, "").split(/\r?\n/)) {
    const achado = /^\s*([A-Za-z0-9_]+)\s*=\s*(.*?)\s*$/.exec(linha);
    if (achado) env[achado[1]] = achado[2].replace(/^(["'])(.*)\1$/, "$2");
  }
  return env;
}

/** Troca só as linhas pedidas; comentários e o resto ficam como estão. */
export function gravarEnv(valores) {
  let texto = existsSync(ARQUIVO_ENV) ? readFileSync(ARQUIVO_ENV, "utf8").replace(/^﻿/, "") : "";
  for (const [nome, valor] of Object.entries(valores)) {
    const linha = `${nome}=${valor}`;
    const atual = new RegExp(`^[ \\t]*${nome}[ \\t]*=.*$`, "m");
    texto = atual.test(texto) ? texto.replace(atual, () => linha) : `${texto.replace(/\s*$/, "\n")}${linha}\n`;
  }
  writeFileSync(ARQUIVO_ENV, texto);
}

/** Cria o .env na primeira vez e o abre no editor de texto da pessoa. */
export function prepararEnv() {
  if (existsSync(ARQUIVO_ENV)) return false;
  copyFileSync(join(RAIZ, ".env.example"), ARQUIVO_ENV);
  abrirEnv();
  return true;
}

export function abrirEnv() {
  if (process.env.TESTE_SUPABASE_API) return;
  const [comando, args] =
    process.platform === "win32" ? ["notepad.exe", [ARQUIVO_ENV]] : process.platform === "darwin" ? ["open", ["-t", ARQUIVO_ENV]] : ["xdg-open", [ARQUIVO_ENV]];
  const filho = spawn(comando, args, { detached: true, stdio: "ignore" });
  filho.on("error", () => undefined);
  filho.unref();
}

// ------------------------------------------------------------------- rede

/** A internet cai: repete algumas vezes antes de desistir. */
export async function buscar(url, opcoes = {}, tentativas = 5) {
  for (let i = 1; ; i++) {
    try {
      const resposta = await fetch(url, { ...opcoes, signal: AbortSignal.timeout(90_000) });
      const passageiro = resposta.status === 429 || resposta.status >= 502;
      if (!passageiro || i >= tentativas) return resposta;
    } catch (erro) {
      if (i >= tentativas) {
        throw Object.assign(new Parada(`sem resposta de ${new URL(url).hostname}. Confira a internet e rode o mesmo comando de novo: ele continua de onde parou.`), { rede: true, cause: erro });
      }
    }
    await espera(2_000 * i);
  }
}

export function apiSupabase(token) {
  return async function pedir(metodo, caminho, corpo, { tentativas, aceitar = [] } = {}) {
    const resposta = await buscar(
      `${API}/v1${caminho}`,
      {
        method: metodo,
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: corpo === undefined ? undefined : JSON.stringify(corpo),
      },
      tentativas,
    );
    const texto = await resposta.text();
    let dados = null;
    try {
      dados = texto ? JSON.parse(texto) : null;
    } catch {
      dados = { message: texto.slice(0, 300) };
    }
    if (resposta.ok || aceitar.includes(resposta.status)) return dados;
    const detalhe = typeof dados?.message === "string" ? dados.message : `código ${resposta.status}`;
    if (resposta.status === 401) parar("o Supabase recusou o SUPABASE_ACCESS_TOKEN. Crie outro em https://supabase.com/dashboard/account/tokens e troque no .env.");
    if (resposta.status === 403) parar(`o SUPABASE_ACCESS_TOKEN não tem permissão para isto (${detalhe}). Crie um token com acesso completo à sua conta.`);
    throw Object.assign(new Parada(`o Supabase respondeu: ${detalhe}`), { status: resposta.status });
  };
}

// --------------------------------------------------------------- credenciais

/** Confere o que só a pessoa pode preencher e diz exatamente o que falta. */
export function credenciais(env) {
  const token = env.SUPABASE_ACCESS_TOKEN ?? "";
  const faltam = [];
  if (!token) faltam.push("SUPABASE_ACCESS_TOKEN (crie em https://supabase.com/dashboard/account/tokens, botão “Generate new token”)");
  else if (!token.startsWith("sbp_")) faltam.push("SUPABASE_ACCESS_TOKEN está com outra coisa: o token certo começa com sbp_");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(env.PAINEL_EMAIL ?? "")) faltam.push("PAINEL_EMAIL (o e-mail que você vai usar para entrar no painel)");
  // depois da primeira instalação a senha sai do arquivo, e não é mais pedida
  if (!env.SUPABASE_PROJECT_REF && !env.PAINEL_SENHA) faltam.push("PAINEL_SENHA (a senha que você vai usar no painel)");
  if (env.PAINEL_SENHA && env.PAINEL_SENHA.length < 8) faltam.push("PAINEL_SENHA precisa de pelo menos 8 caracteres");
  if (faltam.length) {
    abrirEnv();
    parar(`falta preencher o arquivo .env (ele foi aberto no editor de texto):\n  - ${faltam.join("\n  - ")}\nSalve o arquivo e rode \`npm run instalar\` de novo. Não cole esses valores no chat.`);
  }
  return token;
}

// ------------------------------------------------------------------ projeto

/**
 * Acha ou cria o projeto. Nunca reaproveita sozinho um projeto que já existe:
 * pode ser de outra ferramenta da pessoa.
 */
export async function obterProjeto(pedir, env, nome) {
  const escolhido = opcao("projeto") ?? env.SUPABASE_PROJECT_REF;
  if (typeof escolhido === "string" && escolhido) {
    if (!/^[a-z]{20}$/.test(escolhido)) parar("o código do projeto tem 20 letras minúsculas. Ele aparece no endereço do projeto: supabase.com/dashboard/project/CODIGO");
    const projeto = await pedir("GET", `/projects/${escolhido}`);
    if (["INACTIVE", "PAUSING"].includes(projeto.status)) {
      parar(`o projeto “${projeto.name}” está pausado. Abra https://supabase.com/dashboard/project/${escolhido} e clique em “Resume project” (ou “Restore project”). Depois rode de novo.`);
    }
    return { ref: escolhido, novo: false, conhecido: escolhido === env.SUPABASE_PROJECT_REF };
  }

  const projetos = await pedir("GET", "/projects");
  const igual = projetos.find((p) => p.name === nome);
  if (igual) {
    parar(`já existe um projeto chamado “${nome}” na sua conta (código ${igual.ref}).\nSe ele é desta ferramenta, rode: npm run instalar -- --projeto ${igual.ref}\nSe não é, renomeie o antigo no Supabase e rode de novo.`);
  }

  const organizacoes = await pedir("GET", "/organizations");
  const pedida = opcao("organizacao");
  const org = pedida ? organizacoes.find((o) => o.slug === pedida || o.name === pedida) : organizacoes[0];
  if (!org) parar("sua conta do Supabase ainda não tem uma organização. Entre em https://supabase.com/dashboard, crie uma (plano Free) e rode de novo.");
  if (!pedida && organizacoes.length > 1) {
    parar(`sua conta tem mais de uma organização. Escolha em qual criar:\n${organizacoes.map((o) => `  npm run instalar -- --organizacao ${o.slug}   (${o.name})`).join("\n")}`);
  }
  const { plan } = await pedir("GET", `/organizations/${org.slug}`);
  if (plan && plan !== "free" && !opcao("aceito-custo")) {
    parar(`a organização “${org.name}” é do plano ${plan}, e um projeto novo nela pode ser cobrado todo mês. Confirme com a pessoa e, se ela aceitar, rode de novo com: npm run instalar -- --organizacao ${org.slug} --aceito-custo`);
  }

  const { randomBytes } = await import("node:crypto");
  let criado;
  try {
    criado = await pedir(
      "POST",
      "/projects",
      { name: nome, organization_slug: org.slug, db_pass: randomBytes(24).toString("base64url"), region_selection: { type: "specific", code: "sa-east-1" } },
      { tentativas: 1 },
    );
  } catch (erro) {
    // a resposta pode se perder depois de o projeto ter sido criado
    criado = erro.rede ? (await pedir("GET", "/projects")).find((p) => p.name === nome) : undefined;
    if (!criado) {
      if (/limit|maximum|exceed/i.test(erro.message)) {
        parar(`o plano grátis do Supabase permite 2 projetos ativos, e a sua conta já chegou no limite. Pause ou apague um em https://supabase.com/dashboard e rode de novo. (${erro.message})`);
      }
      throw erro;
    }
  }
  return { ref: criado.ref, novo: true, conhecido: true };
}

/** Um projeto novo leva de 1 a 3 minutos para ligar banco e login. */
export async function esperarProjeto(pedir, ref) {
  for (let i = 0; i < 60; i++) {
    const saude = await pedir("GET", `/projects/${ref}/health?services=db&services=auth&services=rest`, undefined, { aceitar: [400, 404, 500] });
    if (Array.isArray(saude) && saude.length >= 3 && saude.every((s) => s.status === "ACTIVE_HEALTHY")) return;
    if (i === 0) console.log("  …      esperando o banco ligar (leva de 1 a 3 minutos)");
    await espera(5_000);
  }
  parar("o projeto do Supabase ainda não ligou. Espere alguns minutos e rode o mesmo comando de novo.");
}

/** Devolve a chave pública e a secreta, criando as que faltarem. */
export async function obterChaves(pedir, ref) {
  const lista = await pedir("GET", `/projects/${ref}/api-keys?reveal=true`);
  const chave = async (tipo) => {
    const achada = lista.find((k) => k.type === tipo && k.api_key && !/[*•·]/.test(k.api_key));
    if (achada) return achada.api_key;
    const existe = lista.some((k) => k.type === tipo && k.name === "default");
    const nova = await pedir("POST", `/projects/${ref}/api-keys?reveal=true`, { type: tipo, name: existe ? "instalador" : "default" });
    return nova.api_key ?? parar("não consegui ler as chaves do projeto. Rode o comando de novo.");
  };
  return { publica: await chave("publishable"), secreta: await chave("secret") };
}

export const urlDoProjeto = (ref) => process.env.TESTE_PROJETO_URL ?? `https://${ref}.supabase.co`;

export const sqlEm = (pedir, ref) => (query) => pedir("POST", `/projects/${ref}/database/query`, { query });
export const texto = (valor) => `'${String(valor).replaceAll("'", "''")}'`;

/** Num projeto que a pessoa indicou, confirma que ele está vazio ou já é desta ferramenta. */
export async function conferirProjetoEscolhido(sql, tabelaNossa) {
  const linhas = await sql("select table_name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE'");
  const tabelas = linhas.map((l) => l.table_name);
  if (tabelas.length && !tabelas.includes(tabelaNossa) && !opcao("misturar")) {
    parar(`este projeto já tem tabelas de outra ferramenta (${tabelas.slice(0, 5).join(", ")}…). Use um projeto só para esta. Se a pessoa quiser misturar mesmo assim, acrescente --misturar.`);
  }
}

// ------------------------------------------------------------------- login

/** Fecha o cadastro público: sem isso qualquer um poderia criar conta no painel. */
export async function fecharCadastro(pedir, ref, extra = {}) {
  await pedir("PATCH", `/projects/${ref}/config/auth`, { disable_signup: true, external_anonymous_users_enabled: false, ...extra });
}

/** Cria o login da pessoa. Com a senha preenchida e o usuário já criado, troca a senha. */
export async function garantirUsuario(url, secreta, email, senha) {
  const chamar = async (metodo, caminho, corpo) => {
    const resposta = await buscar(`${url}/auth/v1/admin/users${caminho}`, {
      method: metodo,
      headers: { apikey: secreta, "Content-Type": "application/json" },
      body: corpo && JSON.stringify(corpo),
    });
    const dados = await resposta.json().catch(() => ({}));
    if (!resposta.ok) parar(`não consegui ${metodo === "GET" ? "listar os usuários" : "salvar o login"}: ${dados.msg ?? dados.message ?? `código ${resposta.status}`}`);
    return dados;
  };
  const { users = [] } = await chamar("GET", "?page=1&per_page=200");
  const existente = users.find((u) => u.email?.toLowerCase() === email.toLowerCase());
  if (existente) {
    if (!senha) return "já existia";
    await chamar("PUT", `/${existente.id}`, { password: senha });
    return "senha trocada";
  }
  if (users.length) {
    parar(`este projeto já tem outro usuário, e o dono do painel é o mais antigo. Corrija PAINEL_EMAIL no .env para o e-mail que já existe (veja em Authentication → Users no Supabase).`);
  }
  if (!senha) parar("preencha PAINEL_SENHA no .env para criar o seu login.");
  await chamar("POST", "", { email, password: senha, email_confirm: true });
  return "criado";
}

// ---------------------------------------------------------------- programas

/** Chama um programa pelo npx sem passar por um terminal (evita problemas de aspas no Windows). */
export function npx(args, { entrada, mostrar = false, env = {}, limite } = {}) {
  const npm = process.env.npm_execpath;
  const cli = npm && npm.endsWith("npm-cli.js") ? join(dirname(npm), "npx-cli.js") : null;
  const [comando, inicio, shell] = cli && existsSync(cli) ? [process.execPath, [cli], false] : ["npx", [], process.platform === "win32"];
  const r = spawnSync(comando, [...inicio, "--yes", ...args], {
    cwd: RAIZ,
    shell,
    input: entrada,
    encoding: "utf8",
    timeout: limite,
    env: { ...process.env, ...env },
    stdio: [entrada === undefined ? "inherit" : "pipe", mostrar ? "inherit" : "pipe", mostrar ? "inherit" : "pipe"],
  });
  return { ok: r.status === 0, saida: r.stdout ?? "", erro: r.stderr ?? r.error?.message ?? "" };
}
