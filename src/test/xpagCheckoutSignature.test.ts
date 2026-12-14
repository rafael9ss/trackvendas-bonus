import { describe, expect, it } from "vitest";
import { createHmac, webcrypto } from "node:crypto";
import { verifyXpagCheckoutSignature } from "../../supabase/functions/_shared/xpag-checkout-signature";

describe("assinatura do checkout XPag", () => {
  it("verifica os bytes originais e rejeita corpo, segredo ou assinatura alterados", async () => {
    Object.defineProperty(globalThis, "crypto", { configurable: true, value: webcrypto });
    const secret = "secret-for-testing";
    const body = '{ "event": "checkout.paid", "order": { "id": 1 } }';
    const signature = createHmac("sha256", secret).update(body).digest("hex");
    const bytes = new TextEncoder().encode(body);
    expect(await verifyXpagCheckoutSignature(bytes, signature, secret)).toBe(true);
    expect(await verifyXpagCheckoutSignature(new TextEncoder().encode(JSON.stringify(JSON.parse(body))), signature, secret)).toBe(false);
    expect(await verifyXpagCheckoutSignature(bytes, signature, "other")).toBe(false);
    expect(await verifyXpagCheckoutSignature(bytes, "bad", secret)).toBe(false);
    expect(await verifyXpagCheckoutSignature(bytes, null, secret)).toBe(false);
  });
});
