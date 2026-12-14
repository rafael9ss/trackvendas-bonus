/**
 * Coloca o painel e o rastreador na internet, na conta Vercel da pessoa:
 *
 *   npm run publicar
 *
 * Rode de novo sempre que atualizar a ferramenta.
 */
import { apiSupabase, aviso, buscar, conferirNode, executar, feito, gravarEnv, lerEnv } from "./instalador/comum.mjs";
import { publicarNaVercel } from "./instalador/vercel.mjs";

await executar(async () => {
  conferirNode();
  const env = lerEnv();
  const site = await publicarNaVercel({
    nome: "trackvendas",
    variaveis: { VITE_SUPABASE_URL: env.VITE_SUPABASE_URL, VITE_SUPABASE_PUBLISHABLE_KEY: env.VITE_SUPABASE_PUBLISHABLE_KEY },
  });
  gravarEnv({ VITE_PAINEL_URL: site });

  const script = await buscar(`${site}/tracker.js`).catch(() => null);
  if (script?.ok && (await script.text()).includes("TrackVendas")) feito("o rastreador está no ar");
  else aviso("o rastreador ainda não respondeu. Espere um minuto e rode `npm run diagnostico`.");

  // o login pelo Facebook e o conector MCP precisam saber o endereço do painel
  if (env.SUPABASE_ACCESS_TOKEN) {
    const pedir = apiSupabase(env.SUPABASE_ACCESS_TOKEN);
    await pedir("POST", `/projects/${env.SUPABASE_PROJECT_REF}/secrets`, [{ name: "APP_ORIGIN", value: site }]);
    await pedir("PATCH", `/projects/${env.SUPABASE_PROJECT_REF}/config/auth`, { site_url: site });
    feito("endereço avisado ao Supabase");
  } else aviso("SUPABASE_ACCESS_TOKEN vazio: preencha e rode de novo, para o Supabase saber o endereço do painel.");

  console.log(`\nPRONTO. Painel: ${site}\nAbra, entre e crie o primeiro dashboard.\n`);
});
