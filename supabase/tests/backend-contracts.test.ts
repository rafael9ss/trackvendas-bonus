import { describe, expect, it } from "vitest";
import { isPublicTrackingEvent, metaInsightsFields, publicTrackingEvents } from "../functions/_shared/track-contract";
import { normalizeEmail, normalizePhone } from "../functions/_shared/pii";

describe("contratos críticos do backend", () => {
  it("não permite Purchase originado pelo tracker público", () => {
    expect(publicTrackingEvents).toEqual(["page_view", "view_content", "initiate_checkout"]);
    expect(isPublicTrackingEvent("purchase")).toBe(false);
    expect(isPublicTrackingEvent("page_view")).toBe(true);
  });

  it("mantém somente métricas compatíveis na chamada Insights", () => {
    expect(metaInsightsFields).toContain("spend");
    expect(metaInsightsFields).toContain("actions");
    expect(metaInsightsFields).not.toContain("effective_status");
    expect(metaInsightsFields).not.toContain("daily_budget");
  });

  it("normaliza PII antes do hash sem perder os dígitos do telefone", () => {
    expect(normalizeEmail("  Cliente@Exemplo.COM ")).toBe("cliente@exemplo.com");
    expect(normalizePhone("+55 (11) 99876-5432")).toBe("5511998765432");
    expect(normalizeEmail("   ")).toBeUndefined();
    expect(normalizePhone("---")).toBeUndefined();
    expect(normalizePhone("(11) 99876-5432", "BR")).toBe("5511998765432");
    expect(normalizePhone("5511998765432", "BR")).toBe("5511998765432");
    expect(normalizePhone("3001234567", "CO")).toBe("573001234567");
    expect(normalizePhone("+54 9 11 2345-6789", "AR")).toBe("5491123456789");
    expect(normalizePhone("11998765432")).toBe("11998765432");
  });
});
