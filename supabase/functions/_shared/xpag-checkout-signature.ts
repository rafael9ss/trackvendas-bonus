/** Verify the exact bytes received, before parsing or persisting the payload. */
export async function verifyXpagCheckoutSignature(body: Uint8Array, signature: string | null, secret: string): Promise<boolean> {
  if (!secret || !signature || !/^[a-f0-9]{64}$/i.test(signature)) return false;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
  const bytes = new Uint8Array(signature.match(/../g)!.map((part) => parseInt(part, 16)));
  return crypto.subtle.verify("HMAC", key, bytes, new Uint8Array(body));
}
