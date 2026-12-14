import { authorizeUserOrInternal } from "../_shared/auth.ts";
import { getIntegrationSecret } from "../_shared/integration-secrets.ts";
import { json, options } from "../_shared/http.ts";
import { cleanId, isRecord, normalizePixelConfig, persistPixelConfig } from "../_shared/pixel-store.ts";
import { adminClient } from "../_shared/supabase.ts";

Deno.serve(async (req) => {
  const preflight = options(req); if (preflight) return preflight;
  if (req.method !== "POST") return json({ error: "Método não permitido" }, 405);
  const body = await req.json().catch(() => ({})) as Record<string, unknown>;
  const projectId = typeof body.projectId === "string" ? body.projectId : "";
  const action = typeof body.action === "string" ? body.action : "save";
  if (!projectId) return json({ error: "projectId é obrigatório" }, 400);
  const admin = adminClient();
  try { await authorizeUserOrInternal(req, admin, projectId); } catch (response) { if (response instanceof Response) return response; throw response; }

  const { data: integration } = await admin.from("integrations").select("id,status,config").eq("project_id", projectId).eq("kind", "pixel").maybeSingle();
  if (!integration) return json({ error: "Integração Pixel não cadastrada neste dashboard." }, 404);
  const currentConfig = isRecord(integration.config) ? integration.config : {};
  const currentSecret = await getIntegrationSecret(admin, projectId, "pixel").catch(() => undefined);
  const { pixels, secrets } = normalizePixelConfig(currentConfig, currentSecret);

  if (action === "list") return json({ ok: true, pixels }, 200);
  if (action === "pause" || action === "disconnect") {
    const pixelId = cleanId(body.pixelId);
    const next = pixels.map((pixel) => !pixelId || pixel.id === pixelId ? { ...pixel, status: "paused" as const } : pixel);
    await persistPixelConfig(admin, projectId, integration.id, next, secrets);
    return json({ ok: true, pixels: next });
  }
  if (action === "reconnect") {
    const pixelId = cleanId(body.pixelId);
    const next = pixels.map((pixel) => !pixelId || pixel.id === pixelId ? { ...pixel, status: "active" as const, lastEventAt: new Date().toISOString() } : pixel);
    if (!next.some((pixel) => pixel.status === "active")) return json({ ok: false, requiresSetup: true });
    await persistPixelConfig(admin, projectId, integration.id, next, secrets);
    return json({ ok: true, pixels: next });
  }
  if (action === "delete") {
    const pixelId = cleanId(body.pixelId);
    if (!pixelId) return json({ error: "Informe o Pixel ID para excluir." }, 400);
    const next = pixels.filter((pixel) => pixel.id !== pixelId);
    if (next.length === pixels.length) return json({ error: "Pixel não encontrado." }, 404);
    const nextSecrets = { ...secrets }; delete nextSecrets[pixelId];
    await persistPixelConfig(admin, projectId, integration.id, next, nextSecrets);
    return json({ ok: true, pixels: next });
  }

  const pixelId = cleanId(body.pixelId);
  const capiToken = typeof body.capiToken === "string" ? body.capiToken.trim() : "";
  const name = typeof body.name === "string" && body.name.trim() ? body.name.trim().slice(0, 80) : `Pixel ${pixelId}`;
  if (!/^\d{5,30}$/.test(pixelId) || !capiToken) return json({ error: "Informe um Pixel ID numérico e o token de acesso da Conversions API." }, 400);
  const now = new Date().toISOString();
  const existing = pixels.find((pixel) => pixel.id === pixelId);
  const next = existing
    ? pixels.map((pixel) => pixel.id === pixelId ? { ...pixel, name, status: "active" as const, lastEventAt: now } : pixel)
    : [...pixels, { id: pixelId, name, status: "active" as const, createdAt: now, lastEventAt: now }];
  await persistPixelConfig(admin, projectId, integration.id, next, { ...secrets, [pixelId]: capiToken });
  return json({ ok: true, pixels: next });
});
