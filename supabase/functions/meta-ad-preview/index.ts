import { authorizeUserOrInternal } from "../_shared/auth.ts";
import { getIntegrationSecret } from "../_shared/integration-secrets.ts";
import { json, options } from "../_shared/http.ts";
import { adminClient } from "../_shared/supabase.ts";

Deno.serve(async (req) => {
  const preflight = options(req); if (preflight) return preflight;
  if (req.method !== "POST") return json({ error: "Método não permitido" }, 405);
  const body = await req.json().catch(() => ({})) as Record<string, unknown>;
  const projectId = typeof body.projectId === "string" ? body.projectId : "";
  const adId = typeof body.adId === "string" ? body.adId : "";
  if (!projectId || !adId) return json({ error: "projectId e adId são obrigatórios" }, 400);
  const admin = adminClient();
  try { await authorizeUserOrInternal(req, admin, projectId); } catch (response) { if (response instanceof Response) return response; throw response; }
  const { data: connection, error: connectionError } = await admin.from("integrations").select("status").eq("project_id", projectId).eq("kind", "meta").maybeSingle();
  if (connectionError || connection?.status !== "connected") return json({ error: "Conecte a Meta neste dashboard antes de visualizar anúncios." }, 409);
  const { data: entity } = await admin.from("meta_insights_daily").select("external_id").eq("project_id", projectId).eq("level", "ad").eq("external_id", adId).limit(1).maybeSingle();
  if (!entity) return json({ error: "Este anúncio não pertence ao dashboard ativo" }, 404);
  const token = await getIntegrationSecret(admin, projectId, "meta").catch(() => undefined);
  if (!token) return json({ error: "Conecte a Meta novamente com permissão para ver anúncios." }, 422);
  const version = Deno.env.get("META_GRAPH_VERSION") ?? "v25.0";
  // Formato fixo (feed do celular): só precisamos identificar QUAL criativo é o
  // anúncio, não simular fielmente cada posicionamento onde ele pode rodar.
  const params = new URLSearchParams({ access_token: token, ad_format: "MOBILE_FEED_STANDARD" });
  const response = await fetch(`https://graph.facebook.com/${version}/${encodeURIComponent(adId)}/previews?${params}`);
  const result = await response.json().catch(() => ({})) as { data?: Array<{ body?: string }>; error?: { message?: string } };
  if (!response.ok) return json({ error: "A Meta recusou o preview deste anúncio" }, 422);
  const html = result.data?.[0]?.body ?? "";
  // A Meta devolve um <iframe> pronto; extraímos só o src (a página que ela
  // mesma hospeda e renderiza) pra montar nosso próprio iframe, em vez de
  // injetar o HTML dela direto na página.
  const match = html.match(/src="([^"]+)"/);
  const previewUrl = match ? match[1].replace(/&amp;/g, "&") : "";
  if (!previewUrl) return json({ error: "A Meta não retornou um preview para este anúncio." }, 422);
  return json({ ok: true, previewUrl });
});
