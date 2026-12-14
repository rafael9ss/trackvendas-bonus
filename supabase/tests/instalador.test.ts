// @vitest-environment node
import { readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { enderecoPublico } from "../../scripts/instalador/vercel.mjs";
import { boundedProperties, overLimit, readJsonObject, safeCell } from "../functions/_shared/limits";
import { bancoFalso } from "./banco-falso";
import { REF, TOKEN, supabaseFalso } from "./supabase-falso";

const PREENCHIDO = `# comentário\nSUPABASE_ACCESS_TOKEN=${TOKEN}\nPAINEL_EMAIL=ana@exemplo.com\nPAINEL_SENHA=segredo123\nSUPABASE_PROJECT_REF=\n`;
const ARQUIVOS = readdirSync("supabase/migrations").filter((a) => a.endsWith(".sql")).length;
const INSTALAR = "scripts/instalar.mjs";

describe("npm run instalar", () => {
  it("primeira vez: cria o .env, para e diz o que preencher", async () => {
    const s = await supabaseFalso(await bancoFalso());
    expect((await s.rodar(INSTALAR)).tela).toMatch(/criei o arquivo \.env/);
    expect((await s.rodar(INSTALAR)).tela).toMatch(/SUPABASE_ACCESS_TOKEN[\s\S]*PAINEL_EMAIL[\s\S]*PAINEL_SENHA/);
    expect(s.chamadas).toHaveLength(0);
    await s.fechar();
  });

  // projetos novos do Supabase podem vir sem as permissões automáticas
  it.each([true, false])("instala do zero e de novo (permissões automáticas: %s)", async (automaticas) => {
    const banco = await bancoFalso(automaticas);
    const s = await supabaseFalso(banco);
    s.escreverEnv(PREENCHIDO);
    s.estado.quedas = 2; // a internet oscila
    const r = await s.rodar(INSTALAR);
    expect(r.codigo, r.tela).toBe(0);
    expect(r.tela).not.toMatch(/sbp_|sb_secret|segredo123/);
    expect(r.tela).not.toContain(s.estado.segredos.TRACKVENDAS_INTERNAL_SECRET);
    expect(s.estado.config.disable_signup).toBe(true);
    expect(s.lerEnv()).toMatch(new RegExp(`SUPABASE_PROJECT_REF=${REF}`));
    expect(s.lerEnv()).toMatch(/^PAINEL_SENHA=$/m);
    expect((await banco.query("select count(*)::int n from supabase_migrations.schema_migrations")).rows[0].n).toBe(ARQUIVOS);
    expect((await banco.query("select count(*)::int n from cron.job where jobname like 'trackvendas-%' and active")).rows[0].n).toBeGreaterThanOrEqual(3);

    // o dono usa o painel; os outros, não
    const dona = (await banco.query("select id from auth.users")).rows[0].id;
    const intrusa = "22222222-2222-4222-8222-222222222222";
    await banco.query("insert into auth.users (id, email) values ($1, 'b@exemplo.com')", [intrusa]);
    const criar = (id: string) => banco.query("insert into projects (owner_id, name, slug) values ($1, 'Loja', $2) returning id", [id, `loja-${id}`]);
    const loja = await banco.como("authenticated", dona, async () => (await criar(dona)).rows[0].id);
    await expect(banco.como("authenticated", intrusa, () => criar(intrusa))).rejects.toThrow(/não tem acesso/);
    await banco.como("service_role", "", () => banco.query("insert into orders (project_id, provider, external_id, status, gross_cents, net_cents, transaction_at) values ($1, 'payt', 'v1', 'approved', 2990, 2800, now())", [loja]));
    const vendas = async () => (await banco.query("select * from orders")).rows.length;
    expect(await banco.como("authenticated", dona, vendas)).toBe(1);
    expect(await banco.como("authenticated", intrusa, vendas)).toBe(0);
    await banco.como("authenticated", intrusa, () => banco.query("update projects set name = 'Invadido'"));
    expect((await banco.query("select name from projects")).rows[0].name).toBe("Loja");
    await expect(banco.como("anon", "", vendas)).rejects.toThrow(/permission denied/);
    for (const tabela of ["mcp_tokens", "meta_profile_secrets", "integration_secrets", "meta_oauth_states"]) {
      await expect(banco.como("authenticated", dona, () => banco.query(`select * from ${tabela}`)), tabela).rejects.toThrow(/permission denied/);
    }
    const abertas = await banco.query("select c.relname from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and not c.relrowsecurity");
    expect(abertas.rows).toEqual([]);
    const perigosas = await banco.query("select p.proname from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prosecdef and has_function_privilege('anon', p.oid, 'execute')");
    expect(perigosas.rows).toEqual([]);

    // atualizar preserva os dados e troca o segredo nos dois lugares
    const antes = s.estado.segredos.TRACKVENDAS_INTERNAL_SECRET;
    await banco.query("delete from auth.users where id = $1", [intrusa]);
    const outra = await s.rodar(INSTALAR);
    expect(outra.codigo, outra.tela).toBe(0);
    expect(outra.tela).toMatch(/ 0 atualizações aplicadas/);
    expect(await vendas()).toBe(1);
    expect(s.estado.segredos.TRACKVENDAS_INTERNAL_SECRET).not.toBe(antes);
    expect((await banco.query("select secret from vault.secrets where name = 'trackvendas_internal_secret'")).rows).toEqual([{ secret: s.estado.segredos.TRACKVENDAS_INTERNAL_SECRET }]);
    expect(s.chamadas.filter((c) => c === "POST /v1/projects")).toHaveLength(1);
    await s.fechar();
  }, 120_000);

  it("não mexe em projeto de outra ferramenta, nem cria projeto pago sem avisar", async () => {
    const banco = await bancoFalso();
    await banco.exec("create table public.clientes (id int)");
    const s = await supabaseFalso(banco, { projetos: [{ ref: REF, name: "trackvendas" }], plano: "pro" });
    s.escreverEnv(PREENCHIDO);
    expect((await s.rodar(INSTALAR)).tela).toMatch(/já existe um projeto/);
    expect((await s.rodar(INSTALAR, "--projeto", REF)).tela).toMatch(/tabelas de outra ferramenta/);
    await s.fechar();
    const pago = await supabaseFalso(banco, { plano: "pro" });
    pago.escreverEnv(PREENCHIDO);
    expect((await pago.rodar(INSTALAR)).tela).toMatch(/pode ser cobrado/);
    expect(pago.chamadas).not.toContain("POST /v1/projects");
    await pago.fechar();
  }, 60_000);
});

describe("limites do endpoint público", () => {
  it("freia repetição, corpo grande e propriedades enormes", async () => {
    expect([1, 2, 3].map(() => overLimit("a", 2, 0))).toEqual([false, false, true]);
    expect(overLimit("a", 2, 61_000)).toBe(false);
    const pedido = (body: string) => new Request("https://x.test", { method: "POST", body });
    expect(await readJsonObject(pedido('{"a":1}'), 100)).toEqual({ a: 1 });
    expect(await readJsonObject(pedido("[1]"), 100)).toBeNull();
    expect(await readJsonObject(pedido(`{"a":"${"x".repeat(200)}"}`), 100)).toBeNull();
    expect(boundedProperties({ a: "x".repeat(9_000) })).toEqual({});
  });
  it("não deixa a planilha executar fórmulas", () => {
    expect(safeCell("=1+1")).toBe("'=1+1");
    expect(safeCell(-5)).toBe("-5");
  });
});

it("descobre o endereço público na Vercel", () => {
  expect(enderecoPublico("Aliased: https://painel-exemplo.vercel.app [2s]", "https://x-1.vercel.app")).toBe("https://painel-exemplo.vercel.app");
});
