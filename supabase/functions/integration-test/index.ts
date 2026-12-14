import { authorizeUserOrInternal } from "../_shared/auth.ts";
import { getIntegrationSecret } from "../_shared/integration-secrets.ts";
import { json, options } from "../_shared/http.ts";
import { adminClient } from "../_shared/supabase.ts";
import { resolveWebhookSecret } from "../_shared/webhook-secrets.ts";
import type { Provider } from "../_shared/normalizers.ts";

Deno.serve(async (req) => {
  const preflight = options(req); if (preflight) return preflight;
  if (req.method !== "POST") return json({ error: "Método não permitido" }, 405);
  const body = await req.json().catch(() => ({})) as Record<string, unknown>;
  const projectId = typeof body.projectId === "string" ? body.projectId : "";
  const kind = typeof body.kind === "string" ? body.kind : "";
  if (!projectId || !kind) return json({ error: "projectId e kind são obrigatórios" }, 400);
  const admin = adminClient();
  try { await authorizeUserOrInternal(req, admin, projectId); } catch (response) { if (response instanceof Response) return response; throw response; }
  const { data: integration } = await admin.from("integrations").select("id,kind,status,secret_ref,config,last_event_at").eq("project_id", projectId).eq("kind", kind).maybeSingle();
  if (!integration) return json({ ok: false, status: "disconnected", message: "Integração não cadastrada" }, 404);

  const { data: project } = await admin.from("projects").select("slug").eq("id", projectId).maybeSingle();

  const secret = kind === "meta" || kind === "pixel"
    ? await getIntegrationSecret(admin, projectId, kind).catch(() => undefined)
    : resolveWebhookSecret(kind as Provider, project?.slug, integration.secret_ref).value;
  const config = (integration.config ?? {}) as Record<string, unknown>;
  let ok = true; let message = "Configuração válida"; let detail: unknown;
  if (kind === "meta") {
    if (!secret) { ok = false; message = "Secret do Meta não encontrado"; }
    else {
      const version = String(config.graph_version ?? "v25.0");
      const response = await fetch(`https://graph.facebook.com/${version}/me?fields=id,name&access_token=${encodeURIComponent(secret)}`);
      detail = await response.json().catch(() => ({})); ok = response.ok; message = ok ? "Token Meta válido" : "Meta recusou o token";
    }
  } else if (kind === "pixel" && (!secret || !(config.pixel_id ?? config.dataset_id))) { ok = false; message = "Pixel ID ou token CAPI ausente"; }
  else if (["wiapy", "hotmart"].includes(kind) && !secret && !config.auth_hash) { ok = false; message = "Credencial de assinatura ausente"; }
  else if (kind === "mundipay" || kind === "xpag") {
    ok = integration.status === "connected" && Boolean(integration.last_event_at);
    message = ok ? `Último webhook ${kind === "xpag" ? "XPag" : "MundiPay"} processado` : `Aguardando o primeiro webhook ${kind === "xpag" ? "XPag" : "MundiPay"}`;
  }
  else if (["payt", "vega"].includes(kind) && !integration.last_event_at) { ok = false; message = "Aguardando o primeiro webhook"; }
  const resolvedSecretRef = ["wiapy", "hotmart"].includes(kind)
    ? resolveWebhookSecret(kind as Provider, project?.slug, integration.secret_ref).name
    : undefined;
  const nextStatus = integration.status === "disconnected" && ["mundipay", "xpag"].includes(kind) ? "disconnected" : ok ? "connected" : "attention";
  await admin.from("integrations").update({ status: nextStatus, detail: message, ...(resolvedSecretRef && !integration.secret_ref ? { secret_ref: resolvedSecretRef } : {}) }).eq("id", integration.id);
  return json({ ok, status: nextStatus, message, detail }, ok ? 200 : 422);
});
