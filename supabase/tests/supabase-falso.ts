/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Imita a API de gestão e a de login do Supabase em cima de um Postgres em
 * memória, para testar o instalador de ponta a ponta sem conta em lugar nenhum.
 */
import { createServer, type Server } from "node:http";
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AddressInfo } from "node:net";

type Banco = { exec(sql: string): Promise<Array<{ rows: unknown[] }>>; query(sql: string, values?: unknown[]): Promise<{ rows: any[] }> };

export const REF = "abcdefghijklmnopqrst";
export const TOKEN = "sbp_teste";

export async function supabaseFalso(pg: Banco, opcoes: { plano?: string; projetos?: Array<{ ref: string; name: string; status?: string }> } = {}) {
  const projetos = [...(opcoes.projetos ?? [])];
  const chamadas: string[] = [];
  const estado = { config: {} as Record<string, unknown>, segredos: {} as Record<string, string>, senhas: {} as Record<string, string>, quedas: 0 };

  const rotas = async (metodo: string, url: URL, corpo: any): Promise<[number, unknown]> => {
    const p = url.pathname;
    if (p === "/v1/organizations") return [200, [{ slug: "org", name: "Minha org" }]];
    if (p === "/v1/organizations/org") return [200, { plan: opcoes.plano ?? "free" }];
    if (p === "/v1/projects" && metodo === "GET") return [200, projetos];
    if (p === "/v1/projects") {
      projetos.push({ ref: REF, name: corpo.name, status: "COMING_UP" });
      return [201, { ref: REF, name: corpo.name }];
    }
    if (p === `/v1/projects/${REF}`) return [200, { status: "ACTIVE_HEALTHY", ...projetos.find((x) => x.ref === REF) }];
    if (p.endsWith("/health")) return [200, ["db", "auth", "rest"].map((name) => ({ name, status: "ACTIVE_HEALTHY" }))];
    if (p.endsWith("/api-keys")) return [200, [{ type: "publishable", name: "default", api_key: "sb_publishable_x" }, { type: "secret", name: "default", api_key: "sb_secret_x" }]];
    if (p.endsWith("/config/auth")) return [200, Object.assign(estado.config, corpo)];
    if (p.endsWith("/secrets")) {
      for (const { name, value } of corpo) estado.segredos[name] = value;
      return [201, null];
    }
    if (p.endsWith("/database/query")) {
      try {
        const resultados = await pg.exec(corpo.query);
        return [201, resultados.filter((r) => r.rows.length).at(-1)?.rows ?? []];
      } catch (erro) {
        await pg.exec("rollback").catch(() => undefined);
        return [400, { message: `Failed to run sql query: ${(erro as Error).message}` }];
      }
    }
    if (p.startsWith("/auth/v1/admin/users")) {
      if (metodo === "GET") return [200, { users: (await pg.query("select id, email from auth.users order by created_at")).rows }];
      if (metodo === "PUT") {
        estado.senhas[p.split("/").pop()!] = corpo.password;
        return [200, {}];
      }
      const id = globalThis.crypto.randomUUID();
      await pg.query("insert into auth.users (id, email) values ($1, $2)", [id, corpo.email]);
      estado.senhas[id] = corpo.password;
      return [200, { id }];
    }
    return [404, { message: `rota não imitada: ${metodo} ${p}` }];
  };

  const servidor: Server = createServer(async (req, res) => {
    const partes: Buffer[] = [];
    for await (const parte of req) partes.push(parte as Buffer);
    const url = new URL(req.url!, "http://localhost");
    chamadas.push(`${req.method} ${url.pathname}`);
    if (estado.quedas > 0) {
      estado.quedas--;
      return void req.socket.destroy();
    }
    if (url.pathname.startsWith("/v1/") && req.headers.authorization !== `Bearer ${TOKEN}`) {
      res.writeHead(401).end('{"message":"Unauthorized"}');
      return;
    }
    const texto = Buffer.concat(partes).toString("utf8");
    const [codigo, resposta] = await rotas(req.method!, url, texto ? JSON.parse(texto) : undefined);
    res.writeHead(codigo, { "content-type": "application/json" }).end(JSON.stringify(resposta));
  });
  await new Promise<void>((pronto) => servidor.listen(0, "127.0.0.1", pronto));
  const base = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}`;
  const env = join(mkdtempSync(join(tmpdir(), "instalador-")), ".env");

  return {
    estado,
    chamadas,
    escreverEnv: (texto: string) => writeFileSync(env, texto),
    lerEnv: () => readFileSync(env, "utf8"),
    /** Roda o comando como a pessoa rodaria e devolve o que apareceu na tela. */
    rodar: (script: string, ...args: string[]) =>
      new Promise<{ codigo: number | null; tela: string }>((pronto) => {
        const filho = spawn(process.execPath, [script, ...args], {
          env: { ...process.env, TESTE_SUPABASE_API: base, TESTE_PROJETO_URL: base, TESTE_ARQUIVO_ENV: env, TESTE_SEM_FUNCOES: "1" },
        });
        let tela = "";
        filho.stdout.on("data", (d) => (tela += d));
        filho.stderr.on("data", (d) => (tela += d));
        filho.on("close", (codigo) => pronto({ codigo, tela }));
      }),
    fechar: () => new Promise((pronto) => servidor.close(pronto)),
  };
}
