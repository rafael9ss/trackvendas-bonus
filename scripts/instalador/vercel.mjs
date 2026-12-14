/** Publica na conta Vercel da pessoa, direto deste computador (não precisa de GitHub). */
import { existsSync } from "node:fs";
import { join } from "node:path";
import { RAIZ, aviso, buscar, etapa, feito, npx, opcao, parar } from "./comum.mjs";

const CLI = "vercel@latest";
const PASTA = join(RAIZ, ".vercel", "project.json");

export async function publicarNaVercel({ nome: padrao, variaveis }) {
  // antes de tocar na conta da pessoa
  for (const [chave, valor] of Object.entries(variaveis)) {
    if (!valor) parar(`falta ${chave} no .env. Rode \`npm run instalar\` antes de publicar.`);
  }
  const time = opcao("time");
  const escopo = typeof time === "string" ? ["--scope", time] : [];
  const vercel = (args, opcoes) => npx([CLI, ...args, ...escopo], opcoes);
  const nome = typeof opcao("nome") === "string" ? opcao("nome") : padrao;
  if (!/^[a-z0-9][a-z0-9-]{0,60}$/.test(nome)) parar("o nome do site só pode ter letras minúsculas, números e hífen.");

  etapa("1. Conta da Vercel");
  if (!npx([CLI, "whoami"], { entrada: "", limite: 120_000 }).ok) {
    console.log("  …      vai aparecer um link: a pessoa abre, entra na conta dela e confirma");
    if (!npx([CLI, "login"], { mostrar: true }).ok) parar("o login na Vercel não terminou. Rode `npm run publicar` de novo e confirme no navegador.");
  }
  feito("conectado");

  etapa("2. Site");
  if (existsSync(PASTA)) feito("usando o site já criado por este computador");
  else {
    if (vercel(["project", "inspect", nome], { entrada: "" }).ok && !opcao("usar-existente")) {
      parar(`já existe um site chamado “${nome}” na sua Vercel. Para criar outro: npm run publicar -- --nome outro-nome\nSe ele é desta ferramenta: npm run publicar -- --usar-existente`);
    }
    vercel(["project", "add", nome], { entrada: "" });
    const link = vercel(["link", "--yes", "--project", nome], { entrada: "" });
    if (!link.ok || !existsSync(PASTA)) parar(`a Vercel não criou o site:\n${resumo(link)}\nSe a conta tem mais de um time, rode: npm run publicar -- --time nome-do-time`);
    feito(`site “${nome}” criado`);
  }

  etapa("3. Configurações do site");
  for (const [chave, valor] of Object.entries(variaveis)) {
    const r = vercel(["env", "add", chave, "--environment", "production", "--force", "--yes"], { entrada: valor });
    if (!r.ok) parar(`não consegui salvar ${chave} na Vercel:\n${resumo(r)}`);
  }
  feito(`${Object.keys(variaveis).length} configurações salvas`);

  etapa("4. Publicação (leva de 1 a 3 minutos)");
  const envio = vercel(["deploy", "--prod", "--yes"], { entrada: "" });
  const endereco = /https:\/\/[a-z0-9.-]+\.vercel\.app/i.exec(envio.saida)?.[0];
  if (!envio.ok || !endereco) parar(`a publicação falhou:\n${resumo(envio)}`);

  // o endereço do envio é protegido por login; o público é o apelido do site
  const detalhes = vercel(["inspect", endereco, "--json"], { entrada: "" });
  const site = enderecoPublico(`${detalhes.saida}\n${envio.saida}\n${envio.erro}`, endereco);
  feito(`no ar: ${site}`);

  const resposta = await buscar(site).catch(() => null);
  if (resposta?.ok) feito("o painel abre");
  else aviso(`o painel respondeu ${resposta?.status ?? "nada"}. Espere um minuto e abra ${site} no navegador.`);
  return site;
}

/** Domínio próprio vence; depois o endereço .vercel.app mais curto. */
export function enderecoPublico(textoCompleto, envio) {
  let apelidos = [];
  const inicio = textoCompleto.indexOf("{");
  const fim = textoCompleto.lastIndexOf("}");
  try {
    const dados = JSON.parse(textoCompleto.slice(inicio, fim + 1));
    apelidos = (dados.aliases ?? dados.alias ?? []).map((a) => (typeof a === "string" ? a : a.alias ?? a.domain ?? ""));
  } catch {
    /* versão da CLI sem JSON: usa a linha "Aliased" */
  }
  if (!apelidos.length) apelidos = [...textoCompleto.matchAll(/(?:Aliased|Production)[^\n]*?https:\/\/([a-z0-9.-]+)/gi)].map((m) => m[1]);
  const hosts = apelidos.map((a) => a.replace(/^https:\/\//, "").replace(/\/$/, "")).filter((h) => h && `https://${h}` !== envio);
  hosts.sort((a, b) => Number(a.endsWith(".vercel.app")) - Number(b.endsWith(".vercel.app")) || a.length - b.length);
  return hosts.length ? `https://${hosts[0]}` : envio;
}

const resumo = (r) => `${r.erro}\n${r.saida}`.trim().split("\n").slice(-8).join("\n");
