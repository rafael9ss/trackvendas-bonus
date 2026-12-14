/**
 * Freio de abuso do endpoint público. Vive na memória da instância: contém um
 * script em loop, não um ataque coordenado. O limite apertado é por sessão; o
 * por IP é folgado porque operadoras de celular põem muita gente no mesmo IP.
 */
const WINDOW_MS = 60_000;
const hits = new Map<string, { count: number; resetAt: number }>();

export function overLimit(key: string, max: number, now = Date.now()) {
  const entry = hits.get(key);
  if (!entry || entry.resetAt < now) {
    if (hits.size > 10_000) for (const [k, v] of hits) if (v.resetAt < now) hits.delete(k);
    hits.set(key, { count: 1, resetAt: now + WINDOW_MS });
    return false;
  }
  entry.count += 1;
  return entry.count > max;
}

/** Lê o corpo como objeto JSON, recusando o que passar do tamanho. */
export async function readJsonObject(req: Request, maxChars: number): Promise<Record<string, unknown> | null> {
  if (Number(req.headers.get("content-length") ?? 0) > maxChars * 4) return null;
  try {
    const text = await req.text();
    if (text.length > maxChars) return null;
    const value: unknown = JSON.parse(text);
    return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
  } catch { return null; }
}

/** Propriedades livres do evento: guarda só se forem pequenas. */
export function boundedProperties(value: Record<string, unknown>, maxChars = 4_000): Record<string, unknown> {
  return JSON.stringify(value).length <= maxChars ? value : {};
}

/** Planilhas executam células que começam com estes sinais; o apóstrofo as torna texto. */
export function safeCell(value: unknown) {
  const text = String(value ?? "");
  return typeof value === "string" && /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
}
