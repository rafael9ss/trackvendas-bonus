import { authorizeUserOrInternal } from "../_shared/auth.ts";
import { saveIntegrationSecret } from "../_shared/integration-secrets.ts";
import { json, options } from "../_shared/http.ts";
import { adminClient } from "../_shared/supabase.ts";

Deno.serve(async (req) => {
  const preflight = options(req); if (preflight) return preflight;
  if (req.method !== "POST") return json({ error: "Método não permitido" }, 405);
  const body = await req.json().catch(() => ({})) as Record<string, unknown>;
  const projectId = typeof body.projectId === "string" ? body.projectId : "";
  const secret = typeof body.secret === "string" ? body.secret.trim() : "";
  if (!projectId || !secret || secret.length > 1024) return json({ error: "Informe o segredo da XPag." }, 400);
  const admin = adminClient();
  try { await authorizeUserOrInternal(req, admin, projectId); } catch (response) { if (response instanceof Response) return response; throw response; }
  const { data: integration } = await admin.from("integrations").select("id,config").eq("project_id", projectId).eq("kind", "xpag").maybeSingle();
  if (!integration) return json({ error: "Integração XPag não encontrada." }, 404);
  await saveIntegrationSecret(admin, projectId, "xpag", secret);
  const config = typeof integration.config === "object" && integration.config ? integration.config : {};
  const { error } = await admin.from("integrations").update({ config: { ...config, xpag_signature_configured: true }, status: "attention", detail: "Segredo salvo; aguardando evento assinado" }).eq("id", integration.id);
  if (error) return json({ error: "Não foi possível atualizar a integração." }, 500);
  return json({ ok: true });
});
