import type { SupabaseClient } from "npm:@supabase/supabase-js@2.112.4";
import { saveIntegrationSecret } from "./integration-secrets.ts";

// Formato único da integração Pixel + CAPI de um dashboard, usado pela
// função pixel-config (painel) e pelo conector MCP: a lista de pixels fica em
// integrations.config e os tokens da CAPI num segredo JSON {pixel_id: token}.

export type Pixel = { id: string; name: string; status: "active" | "paused"; createdAt: string; lastEventAt?: string };

export function cleanId(value: unknown) { return typeof value === "string" ? value.trim() : ""; }
export function isRecord(value: unknown): value is Record<string, unknown> { return typeof value === "object" && value !== null && !Array.isArray(value); }

export function normalizePixelConfig(config: Record<string, unknown>, rawSecret?: string) {
  const configured = Array.isArray(config.pixels) ? config.pixels.filter(isRecord).map((pixel) => ({
    id: cleanId(pixel.id), name: typeof pixel.name === "string" ? pixel.name : `Pixel ${cleanId(pixel.id)}`,
    status: pixel.status === "paused" ? "paused" as const : "active" as const,
    createdAt: typeof pixel.createdAt === "string" ? pixel.createdAt : new Date().toISOString(),
    ...(typeof pixel.lastEventAt === "string" ? { lastEventAt: pixel.lastEventAt } : {}),
  })).filter((pixel) => /^\d{5,30}$/.test(pixel.id)) : [];
  let secrets: Record<string, string> = {};
  try { const parsed = rawSecret ? JSON.parse(rawSecret) : {}; if (isRecord(parsed)) secrets = Object.fromEntries(Object.entries(parsed).filter(([, value]) => typeof value === "string")) as Record<string, string>; } catch { /* legado com um único token */ }
  const legacyId = cleanId(config.pixel_id);
  if (legacyId && rawSecret && !secrets[legacyId]) secrets[legacyId] = rawSecret;
  const pixels: Pixel[] = configured.length ? configured : legacyId ? [{ id: legacyId, name: `Pixel ${legacyId}`, status: "active" as const, createdAt: new Date().toISOString() }] : [];
  return { pixels, secrets };
}

// Leva um pixel (com o token da CAPI) de um dashboard para outro sem mexer nos
// demais pixels do destino. Se o destino já tem esse pixel, só troca o token e
// reativa. Devolve o estado completo a gravar; o token nunca sai daqui.
export function copyPixel(source: { pixels: Pixel[]; secrets: Record<string, string> }, target: { pixels: Pixel[]; secrets: Record<string, string> }, requestedId: string, now: string) {
  const available = source.pixels.filter((pixel) => pixel.status === "active" && source.secrets[pixel.id]);
  if (!requestedId && available.length !== 1) throw new Error(available.length ? `O dashboard de origem tem mais de um pixel ativo com token: informe pixel_id (${available.map((pixel) => pixel.id).join(", ")}).` : "O dashboard de origem não tem pixel ativo com token da Conversions API salvo.");
  const pixel = requestedId ? source.pixels.find((item) => item.id === requestedId) : available[0];
  if (!pixel) throw new Error("Pixel não encontrado no dashboard de origem.");
  const token = source.secrets[pixel.id];
  if (!token) throw new Error("Esse pixel não tem token da Conversions API salvo no dashboard de origem.");
  const existing = target.pixels.some((item) => item.id === pixel.id);
  const pixels = existing
    ? target.pixels.map((item) => item.id === pixel.id ? { ...item, status: "active" as const } : item)
    : [...target.pixels, { id: pixel.id, name: pixel.name, status: "active" as const, createdAt: now }];
  return { pixel: { id: pixel.id, name: pixel.name }, alreadyThere: existing, pixels, secrets: { ...target.secrets, [pixel.id]: token } };
}

export async function persistPixelConfig(admin: SupabaseClient, projectId: string, integrationId: string, pixels: Pixel[], secrets: Record<string, string>) {
  const active = pixels.filter((pixel) => pixel.status === "active");
  await saveIntegrationSecret(admin, projectId, "pixel", JSON.stringify(secrets));
  const config = { pixels, pixel_ids: active.map((pixel) => pixel.id), pixel_id: active[0]?.id ?? null };
  const { error } = await admin.from("integrations").update({ status: active.length ? "connected" : "disconnected", secret_ref: null, config, detail: active.length ? `${active.length} pixel${active.length > 1 ? "s" : ""} ativo${active.length > 1 ? "s" : ""}` : "Pixel + CAPI pausado", last_event_at: new Date().toISOString() }).eq("id", integrationId);
  if (error) throw error;
}
