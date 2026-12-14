// Token de autenticação de webhook (Wiapy/Hotmart), cadastrado direto na tela de
// Integrações — sem tocar em banco ou segredo de servidor. Só o HASH é salvo em
// integrations.config.auth_hash; o valor em texto puro nunca é persistido, só passa
// pelo navegador na hora de gerar/colar e precisa ser copiado para a plataforma.
function toHex(bytes: ArrayBuffer | Uint8Array) {
  return Array.from(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

export async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return toHex(digest);
}

export function generateWebhookToken(): string {
  return toHex(crypto.getRandomValues(new Uint8Array(24)));
}
