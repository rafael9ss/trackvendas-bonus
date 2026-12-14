export const metaGraphVersion = () => Deno.env.get("META_GRAPH_VERSION") ?? "v25.0";

export function metaRedirectUri() {
  return Deno.env.get("META_OAUTH_REDIRECT_URI") ?? `${Deno.env.get("SUPABASE_URL")}/functions/v1/meta-oauth-callback`;
}

export function appOrigin() {
  // `npm run publicar` troca pelo endereço publicado
  return (Deno.env.get("APP_ORIGIN") || "http://localhost:5174").replace(/\/+$/, "");
}

export function base64Url(bytes: Uint8Array) {
  let output = "";
  for (const byte of bytes) output += String.fromCharCode(byte);
  return btoa(output).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

export async function sha256(value: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function metaJson<T>(url: string) {
  const response = await fetch(url);
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    const payload = body as Record<string, unknown>;
    const nested = payload.error as Record<string, unknown> | undefined;
    throw new Error(String(nested?.message ?? payload.message ?? "Meta recusou a solicitação"));
  }
  return body as T;
}
