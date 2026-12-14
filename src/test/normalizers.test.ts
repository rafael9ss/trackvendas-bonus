import { describe, expect, it } from "vitest";
import { normalizeAttribution, normalizeStatus, normalizeWebhook } from "../../supabase/functions/_shared/normalizers";

describe("normalização de webhooks", () => {
  it("recognizes bare Meta IDs in checkout UTMs without treating paid as an adset ID", () => {
    expect(normalizeAttribution({ utm_campaign: "120000000000100001", utm_content: "120000000000100002", utm_medium: "paid" })).toMatchObject({ campaign_id: "120000000000100001", ad_id: "120000000000100002", adset_id: undefined });
    expect(normalizeAttribution({ campaign_id: "explicit", utm_campaign: "120000000000100001" }).campaign_id).toBe("explicit");
  });
  it.each([
    ["waiting_payment", "pending"], ["paid", "approved"], ["declined", "refused"], ["cancelled", "canceled"],
    ["expired", "expired"], ["purchase_refunded", "refunded"], ["charge_back", "chargeback"], ["abandoned_cart", "abandoned"],
  ])("mapeia %s para %s", (input, expected) => expect(normalizeStatus(input)).toBe(expected));

  it("normaliza Payt V1 com valores em centavos", () => {
    const result = normalizeWebhook("payt", {
      event: "sale.approved",
      data: {
        order: {
          id: "payt-1",
          status: "paid",
          amount_cents: 2990,
          fee_cents: 190,
          net_amount_cents: 2800,
          payment_method: "pix",
          customer: { email: "Pessoa@Email.com" },
          items: [{ id: "p1", name: "Curso", quantity: 1, unit_price_cents: 2990 }],
        },
      },
      utm_campaign: "C01",
    });
    expect(result).toMatchObject({ externalId: "payt-1", status: "approved", grossCents: 2990, feeCents: 190, netCents: 2800, paymentMethod: "pix", buyerEmail: "Pessoa@Email.com" });
  });

  it("lê o formato real da Payt com preço no produto e UTMs em link.sources", () => {
    const result = normalizeWebhook("payt", {
      id: "payt-real-1", type: "order", status: "paid", cart_id: "CARRINHO1", product: { sku: "sku-1", name: "Curso Principal", price: 4990, quantity: 1 },
      link: { sources: { utm_campaign: "CBO - TESTE|120000000000100003", utm_medium: "CONJUNTO|120000000000100004", utm_content: "ANUNCIO|120000000000100005::fb" }, query_params: { fbclid: "fb-1" } },
      customer: { email: "cliente@example.com" },
    });
    expect(result).toMatchObject({ status: "approved", grossCents: 4990, netCents: 4990, productName: "Curso Principal", attribution: { utm_campaign: "CBO - TESTE", campaign_id: "120000000000100003", adset_id: "120000000000100004", ad_id: "120000000000100005", fbc: "fb-1" } });
  });

  it("usa o repasse do produtor da Payt como faturamento recebido", () => {
    const result = normalizeWebhook("payt", {
      transaction_id: "payt-commission-1", status: "paid", product: { name: "Curso", price: 4990 },
      transaction: { total_price: 8073, payment_method: "pix", created_at: "2026-09-08 08:42:05", paid_at: "2026-09-08 08:42:40" },
      commission: [{ type: "platform", amount: 447 }, { type: "producer", amount: 7571 }],
    });
    expect(result).toMatchObject({ grossCents: 8073, feeCents: 502, netCents: 7571, transactionAt: "2026-09-08T11:42:05.000Z", approvedAt: "2026-09-08T11:42:40.000Z" });
  });

  it("normaliza Vega 1.0 e o objeto checkout", () => {
    const result = normalizeWebhook("vega", { transaction_id: "vega-1", status: "approved", method: "credit_card", total_price: "47.90", fee: "4.10", created_at: "2026-08-27T10:00:00-03:00", checkout: { utm_source: "meta", campaign_id: "cmp-1", fbc: "fb.1.1.x" }, customer: { phone: "11999999999" }, plans: [{ products: [{ id: "p2", name: "Guia", price: "47.90" }] }] });
    expect(result).toMatchObject({ externalId: "vega-1", grossCents: 4790, feeCents: 410, netCents: 4380, paymentMethod: "credit_card", attribution: { utm_source: "meta", campaign_id: "cmp-1" } });
  });

  it("mantém valores Wiapy em centavos", () => {
    const result = normalizeWebhook("wiapy", { event: "payment.updated", payment: { id: "wia-1", status: "paid", amount: 6790, fee: 420, payment_method: "pix", product: { id: "p3", name: "Pack" }, tracking: { ad_id: "ad-9" } } });
    expect(result).toMatchObject({ externalId: "wia-1", grossCents: 6790, feeCents: 420, netCents: 6370, attribution: { ad_id: "ad-9" } });
  });

  it("lê o formato real da Wiapy: produto em payload.products (plural) e datas em dt_create/dt_update", () => {
    const result = normalizeWebhook("wiapy", {
      payment: { id: "wia-real-1", status: "paid", amount: 3780, fee: 230, payment_method: "pix", dt_create: "2026-09-12T19:27:00.526Z", dt_update: "2026-09-12T19:27:01.423Z" },
      checkout: { id: "chk-1", title: "Curso de Exemplo" },
      customer: { email: "cliente@example.com" },
      products: [{ id: "prod-real-1", type: "Curso Online", title: "Curso Completo de Exemplo" }],
    });
    expect(result).toMatchObject({
      externalId: "wia-real-1", status: "approved", grossCents: 3780, feeCents: 230,
      productName: "Curso Completo de Exemplo",
      transactionAt: "2026-09-12T19:27:00.526Z", approvedAt: "2026-09-12T19:27:01.423Z",
    });
    expect(result.items[0]).toMatchObject({ externalProductId: "prod-real-1" });
  });

  it("cai pro título do checkout quando payload.products vem vazio na Wiapy", () => {
    const result = normalizeWebhook("wiapy", {
      payment: { id: "wia-real-2", status: "unpaid", amount: 1990 },
      checkout: { id: "chk-2", title: "Guia Avançado" },
    });
    expect(result).toMatchObject({ status: "pending", productName: "Guia Avançado" });
  });

  it("identifica o produto Payt por sku quando não há id/product_id", () => {
    const result = normalizeWebhook("payt", {
      transaction_id: "payt-sku-1", status: "paid",
      product: { sku: "produto-123", code: "COD123", name: "Curso Principal", price: 4990, quantity: 1 },
    });
    expect(result.items[0]).toMatchObject({ externalProductId: "produto-123", name: "Curso Principal" });
  });

  it("normaliza Hotmart Webhook 2.0 em BRL", () => {
    const result = normalizeWebhook("hotmart", { event: "PURCHASE_REFUNDED", creation_date: 1787832000000, data: { product: { id: 42, name: "Curso" }, buyer: { email: "buyer@example.com", checkout_phone: "+5511999999999" }, purchase: { transaction: "HP-1", status: "REFUNDED", price: { value: 97, currency_value: "BRL" }, commission: { value: 9.7 }, payment: { type: "CREDIT_CARD" }, order_date: 1787831000000 }, tracking: { source_sck: "meta", utm_campaign: "C02" } } });
    expect(result).toMatchObject({ externalId: "HP-1", status: "refunded", grossCents: 9700, feeCents: 970, netCents: 8730, productName: "Curso" });
  });

  it("converte o repasse Hotmart estrangeiro para BRL e mantém o preço e os horários nativos", () => {
    const result = normalizeWebhook("hotmart", {
      event: "PURCHASE_APPROVED", creation_date: "1791156527483",
      data: {
        product: { id: 42, name: "Curso em dólar" },
        purchase: {
          transaction: "HP-USD-1", status: "APPROVED", price: { value: 69467, currency_value: "COP" },
          full_price: { value: 69467, currency_value: "COP" }, order_date: "1791156296000", approved_date: "1791156517000",
          payment: { type: "CREDIT_CARD" },
        },
        commissions: [
          { source: "marketplace", value: 2.97, currency_value: "USD" },
          { source: "producer", value: 16.9, currency_value: "USD", currency_conversion: { converted_value: 88.06, converted_to_currency: "BRL", conversion_rate: 5.210799 } },
        ],
      },
    });
    expect(result).toMatchObject({
      externalId: "HP-USD-1", status: "approved", grossCents: 0, feeCents: 0, netCents: 8806,
      currency: "COP", nativeGrossAmount: 69467, reportedGrossCents: null, currencyConversionStatus: "converted",
      transactionAt: "2026-10-04T23:24:56.000Z", approvedAt: "2026-10-04T23:28:37.000Z",
    });
  });

  it("preserva venda Hotmart estrangeira aprovada quando falta conversão do repasse", () => {
    const result = normalizeWebhook("hotmart", {
      event: "PURCHASE_APPROVED",
      data: {
        product: { id: 42, name: "Curso em dólar" },
        purchase: {
          transaction: "HP-USD-NO-FX", status: "APPROVED",
          price: { value: 16, currency_value: "USD" },
          order_date: "1791156296000", approved_date: "1791156517000",
        },
        commissions: [{ source: "producer", value: 12, currency_value: "USD" }],
      },
    });
    expect(result).toMatchObject({
      externalId: "HP-USD-NO-FX", status: "approved", grossCents: 0, netCents: 0,
      currency: "USD", nativeGrossAmount: 16, reportedGrossCents: null,
      currencyConversionStatus: "missing_conversion",
    });
  });

  it("normaliza pedido MundiPay em centavos e preserva atribuição", () => {
    const result = normalizeWebhook("mundipay", {
      id: "md-1", event_type: "order.awaiting_payment", status: "awaiting_payment",
      amount: "9900", net_amount: "9405", currency: "BRL", payment_method: "pix",
      created_at: "2026-09-26T14:00:00Z",
      customer: { email: "buyer@example.test" },
      offers: [{ id: "offer-1", name: "Curso", price: 9900, quantity: 1 }],
      tracking: { utm_campaign: "Campanha A", ad_id: "12345" },
    });
    expect(result).toMatchObject({
      externalId: "md-1", eventKey: "order.awaiting_payment", status: "pending",
      grossCents: 9900, netCents: 9405, feeCents: 495, paymentMethod: "pix",
      attribution: { utm_campaign: "Campanha A", ad_id: "12345" },
      items: [{ externalProductId: "offer-1", unitPriceCents: 9900 }],
    });
  });

  it("mapeia pagamento e estorno MundiPay sem inferir chargeback pela data", () => {
    const payload = { id: "md-2", amount: "9900", net_amount: "9405", currency: "BRL", created_at: "2026-09-26T14:00:00Z" };
    expect(normalizeWebhook("mundipay", { ...payload, event_type: "order.paid", paid_at: "2026-09-26T14:01:00Z" }).status).toBe("approved");
    expect(normalizeWebhook("mundipay", { ...payload, event_type: "order.refunded" }).status).toBe("refunded");
    expect(normalizeWebhook("mundipay", { ...payload, event_type: "order.refunded", chargeback_at: "2026-09-26T14:02:00Z" }).status).toBe("refunded");
    expect(normalizeWebhook("mundipay", { ...payload, event_type: "order.chargeback", chargeback_at: "2026-09-26T14:02:00Z" }).status).toBe("chargeback");
  });

  it("rejeita moeda não suportada e valores ambíguos da MundiPay", () => {
    const payload = { id: "md-3", event_type: "order.paid", amount: "9900", net_amount: "9405", currency: "BRL" };
    expect(() => normalizeWebhook("mundipay", { ...payload, currency: "USD" })).toThrow(/BRL/);
    expect(() => normalizeWebhook("mundipay", { ...payload, amount: "99.00" })).toThrow(/centavos/);
    expect(() => normalizeWebhook("mundipay", { ...payload, event_type: "order.unknown" })).toThrow(/desconhecido/);
  });

  it("rejeita payload sem ID externo", () => expect(() => normalizeWebhook("payt", { status: "paid" })).toThrow(/sem ID externo/));
});
