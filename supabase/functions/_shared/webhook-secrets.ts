import type { Provider } from "./normalizers.ts";

/**
 * Resolves webhook credentials stored as Supabase Edge Function secrets.
 * Older projects do not have `integrations.secret_ref` populated for Wiapy
 * and Hotmart, so we support the documented names as a safe migration path.
 */
export function webhookSecretCandidates(provider: Provider, slug?: string, secretRef?: string | null) {
  if (provider !== "wiapy" && provider !== "hotmart") return [];
  const prefix = provider === "wiapy" ? "WIAPY_WEBHOOK_TOKEN" : "HOTMART_HOTTOK";
  const candidates: string[] = [];
  if (secretRef) candidates.push(secretRef);
  if (slug) {
    const normalizedSlug = slug.toUpperCase().replace(/[^A-Z0-9]+/g, "_").replace(/^_|_$/g, "");
    if (normalizedSlug) candidates.push(`${prefix}_${normalizedSlug}`);
  }
  candidates.push(`${prefix}_MAIN`, prefix);
  return [...new Set(candidates)];
}

export function resolveWebhookSecret(provider: Provider, slug?: string, secretRef?: string | null) {
  for (const name of webhookSecretCandidates(provider, slug, secretRef)) {
    const value = Deno.env.get(name)?.trim();
    if (value) return { name, value };
  }
  return { name: undefined, value: undefined };
}
