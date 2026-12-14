import { extractBuyerCountry } from "./country.ts";

export type Provider = "payt" | "vega" | "wiapy" | "hotmart" | "mundipay" | "xpag";
export type SaleStatus = "pending" | "approved" | "refused" | "canceled" | "expired" | "refunded" | "chargeback" | "abandoned";

export interface NormalizedItem {
  externalProductId?: string;
  name: string;
  quantity: number;
  unitPriceCents: number;
}

export interface NormalizedOrder {
  provider: Provider;
  externalId: string;
  eventKey: string;
  status: SaleStatus;
  productName: string;
  paymentMethod: "pix" | "boleto" | "credit_card" | "other";
  grossCents: number;
  feeCents: number;
  netCents: number;
  currency: string;
  nativeGrossAmount: number;
  reportedGrossCents: number | null;
  currencyConversionStatus: "converted" | "missing_conversion";
  buyerEmail?: string;
  buyerPhone?: string;
  countryCode?: string;
  transactionAt: string;
  approvedAt?: string;
  refundedAt?: string;
  attribution: Record<string, string | undefined>;
  items: NormalizedItem[];
  xpagState?: "confirmed" | "med" | "med_closed_merchant" | "med_closed_payer" | "checkout_refunded";
  nativeFeeAmount?: number;
  nativeNetAmount?: number;
}

type NormalizedOrderDraft = Omit<NormalizedOrder, "currency" | "nativeGrossAmount" | "reportedGrossCents" | "currencyConversionStatus"> & Partial<Pick<NormalizedOrder, "currency" | "nativeGrossAmount" | "reportedGrossCents" | "currencyConversionStatus">>;

type Obj = Record<string, unknown>;
const object = (value: unknown): Obj => value && typeof value === "object" && !Array.isArray(value) ? value as Obj : {};
const array = (value: unknown): unknown[] => Array.isArray(value) ? value : [];
const str = (...values: unknown[]) => values.find((value) => typeof value === "string" || typeof value === "number")?.toString();
const num = (...values: unknown[]) => {
  const raw = values.find((value) => typeof value === "number" || (typeof value === "string" && value.trim() !== ""));
  if (raw === undefined) return 0;
  const parsed = Number(typeof raw === "string" ? raw.replace(/\s/g, "").replace(/\.(?=\d{3}(?:\D|$))/g, "").replace(",", ".") : raw);
  return Number.isFinite(parsed) ? parsed : 0;
};
const iso = (...values: unknown[]) => {
  const raw = str(...values);
  const epoch = raw?.trim().match(/^\d{10}(?:\d{3})?$/)?.[0];
  const date = epoch ? new Date(Number(epoch.length === 10 ? Number(epoch) * 1000 : epoch)) : raw ? new Date(raw) : new Date();
  return Number.isNaN(date.getTime()) ? new Date().toISOString() : date.toISOString();
};
const isoPayt = (...values: unknown[]) => {
  const raw = str(...values);
  // Payt sends "YYYY-MM-DD HH:mm:ss" without an offset. Its checkout dates
  // are America/Sao_Paulo, so parsing them as UTC shifts financial days.
  const normalized = raw && /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(?:\.\d+)?$/.test(raw)
    ? `${raw.replace(" ", "T")}-03:00`
    : raw;
  const date = normalized ? new Date(normalized) : new Date();
  return Number.isNaN(date.getTime()) ? new Date().toISOString() : date.toISOString();
};
const isoHotmart = (...values: unknown[]) => {
  const raw = values.find((value) => typeof value === "number" || (typeof value === "string" && value.trim() !== ""));
  const date = typeof raw === "number"
    ? new Date(raw)
    : typeof raw === "string" && /^\d{12,13}$/.test(raw.trim())
      ? new Date(Number(raw))
      : raw !== undefined
        ? new Date(String(raw))
        : new Date();
  return Number.isNaN(date.getTime()) ? new Date().toISOString() : date.toISOString();
};
const centsFromReais = (...values: unknown[]) => Math.round(num(...values) * 100);
const cents = (...values: unknown[]) => Math.round(num(...values));

const statusAliases: Record<string, SaleStatus> = {
  pending: "pending", pendente: "pending", waiting: "pending", waiting_payment: "pending", awaiting_payment: "pending",
  aguardando_pagamento: "pending", aguardando: "pending", billeted: "pending", billet_printed: "pending", pix_generated: "pending",
  printed_billet: "pending", purchase_billet_printed: "pending", pix_created: "pending", unpaid: "pending", boleto_generated: "pending",
  processing: "pending", processing_transaction: "pending", in_process: "pending", in_analysis: "pending", analysis: "pending",
  em_analise: "pending", under_analysis: "pending", under_analisys: "pending", open: "pending", created: "pending", started: "pending",
  pre_order: "pending", overdue: "pending", delayed: "pending", purchase_delayed: "pending",
  approved: "approved", aprovada: "approved", aprovado: "approved", paid: "approved", pago: "approved", complete: "approved",
  completed: "approved", concluida: "approved", purchase_approved: "approved", payment_approved: "approved",
  refused: "refused", recusada: "refused", recusado: "refused", declined: "refused", denied: "refused", no_funds: "refused", blocked: "refused", purchase_declined: "refused",
  canceled: "canceled", cancelled: "canceled", cancelada: "canceled", cancelado: "canceled", purchase_canceled: "canceled", purchase_cancelled: "canceled",
  expired: "expired", expirada: "expired", expirado: "expired", purchase_expired: "expired",
  refunded: "refunded", refund: "refunded", reembolsada: "refunded", reembolsado: "refunded", estornada: "refunded", purchase_refunded: "refunded", purchase_partially_refunded: "refunded",
  chargeback: "chargeback", chargedback: "chargeback", charge_back: "chargeback", dispute: "chargeback", protest: "chargeback", purchase_protest: "chargeback", purchase_chargeback: "chargeback",
  abandoned: "abandoned", abandoned_cart: "abandoned", cart_abandoned: "abandoned", lost_cart: "abandoned", lost: "abandoned", carrinho_abandonado: "abandoned",
};

// Aceita vários candidatos (status, event, type, payment.status…) e devolve o
// primeiro que reconhecer. Desconhecido → "pending", para não sumir com a venda.
export function normalizeStatus(...values: unknown[]): SaleStatus {
  for (const value of values) {
    const key = str(value)?.trim().toLowerCase().replace(/[ .\-/]+/g, "_");
    if (!key) continue;
    const hit = statusAliases[key] ?? statusAliases[key.replace(/^order_|^payment_|^sale_|^transaction_|^purchase_/, "")];
    if (hit) return hit;
  }
  return "pending";
}

// Aceita vários candidatos (diferentes checkouts usam nomes de campo diferentes) e
// devolve o primeiro que reconhecer. Cobre PT/EN, abreviações e códigos numéricos.
function paymentMethod(...values: unknown[]): NormalizedOrder["paymentMethod"] {
  for (const value of values) {
    const key = str(value)?.toLowerCase().trim().replace(/[\s-]+/g, "_") ?? "";
    if (!key) continue;
    if (key.includes("pix")) return "pix";
    if (key.includes("boleto") || key.includes("billet") || key.includes("bank_slip") || key.includes("bankslip")) return "boleto";
    if (
      key.includes("card") || key.includes("cart") || key.includes("credit") || key.includes("credito") ||
      key.includes("debit") || key.includes("debito") || key.includes("visa") || key.includes("master") ||
      key.includes("elo") || key.includes("amex") || key.includes("hipercard") || key === "cc"
    ) return "credit_card";
  }
  return "other";
}

export function normalizeAttribution(...sources: Obj[]) {
  const source = Object.assign({}, ...sources);
  const checkout = object(source.checkout);
  const tracking = object(source.tracking);
  const utm = object(source.utm);
  const merged = { ...source, ...checkout, ...tracking, ...utm };
  const campaign = str(merged.utm_campaign, merged.campaign);
  const medium = str(merged.utm_medium, merged.medium);
  const content = str(merged.utm_content, merged.content);
  return {
    utm_source: str(merged.utm_source, merged.src, merged.source),
    utm_medium: stripMetaSuffix(medium),
    utm_campaign: stripMetaSuffix(campaign),
    utm_content: stripMetaSuffix(content),
    utm_term: str(merged.utm_term, merged.term),
    campaign_id: str(merged.campaign_id, merged.campaignId) ?? embeddedMetaId(campaign),
    adset_id: str(merged.adset_id, merged.adsetId) ?? embeddedMetaId(medium),
    ad_id: str(merged.ad_id, merged.adId) ?? embeddedMetaId(content),
    placement: str(merged.placement),
    fbc: str(merged.fbc, merged.fbclid),
    fbp: str(merged.fbp),
  };
}

function embeddedMetaId(value: string | undefined) {
  if (value && /^\d{5,30}$/.test(value.trim())) return value.trim();
  const match = value?.match(/\|(\d{5,30})(?:::|$)/);
  return match?.[1];
}

function stripMetaSuffix(value: string | undefined) {
  return value?.replace(/\|(\d{5,30})(?:::.*)?$/, "");
}

function paytProductPriceCents(value: unknown) {
  if (typeof value === "number" && Number.isInteger(value) && value >= 100) return value;
  if (typeof value === "string" && /^\d+$/.test(value.trim()) && Number(value) >= 100) return Number(value);
  return centsFromReais(value);
}

function mapItems(values: unknown[], amountCents: number): NormalizedItem[] {
  return values.map((value) => {
    const item = object(value);
    const product = object(item.product);
    return {
      // A Payt identifica o produto por sku/code, não por id/product_id — sem
      // isso aqui, todo pedido caía sem external id de produto e a gente usava
      // o id do PEDIDO como substituto, criando um "produto" fantasma por venda.
      externalProductId: str(item.id, item.product_id, item.sku, item.code, product.id),
      name: str(item.name, item.title, product.name, product.title) ?? "Produto",
      quantity: Math.max(1, Math.round(num(item.quantity, item.qty, 1))),
      unitPriceCents: item.unit_price_cents !== undefined ? cents(item.unit_price_cents) : centsFromReais(item.unit_price, item.price, object(item.price).value),
    };
  }).map((item) => ({ ...item, unitPriceCents: item.unitPriceCents || amountCents }));
}

function normalizeVega(payload: Obj): NormalizedOrderDraft {
  const checkout = object(payload.checkout);
  const customer = object(payload.customer);
  const plans = array(payload.plans);
  const gross = centsFromReais(payload.total_price, payload.amount, payload.price);
  const items = mapItems(plans.flatMap((plan) => array(object(plan).products).length ? array(object(plan).products) : [plan]), gross);
  const status = normalizeStatus(payload.status, payload.event, payload.type, object(payload.transaction).status, object(payload.checkout).status);
  return {
    provider: "vega", externalId: str(payload.transaction_id, payload.checkout_id, payload.id) ?? "", eventKey: str(payload.event, payload.status) ?? status,
    status, productName: items[0]?.name ?? str(payload.product_name) ?? "Produto Vega", paymentMethod: paymentMethod(payload.method, payload.payment_method, payload.payment_type, payload.paymentMethod, object(payload.payment).method, object(payload.payment).type, object(checkout).payment_method),
    grossCents: gross, feeCents: centsFromReais(payload.fee, payload.platform_fee), netCents: centsFromReais(payload.net_price) || Math.max(0, gross - centsFromReais(payload.fee, payload.platform_fee)),
    buyerEmail: str(customer.email), buyerPhone: str(customer.phone), transactionAt: iso(payload.created_at, payload.updated_at),
    approvedAt: status === "approved" ? iso(payload.updated_at, payload.created_at) : undefined,
    refundedAt: ["refunded", "chargeback"].includes(status) ? iso(payload.updated_at) : undefined,
    attribution: normalizeAttribution(payload, checkout), items,
  };
}

function normalizeWiapy(payload: Obj): NormalizedOrderDraft {
  const payment = object(payload.payment);
  const customer = object(payment.customer ?? payload.customer);
  const checkout = object(payload.checkout);
  const gross = cents(payment.amount, payload.amount);
  const fee = cents(payment.fee, payload.fee);
  // O payload real da Wiapy manda os produtos em `payload.products` (plural,
  // lista, com `id`/`title`) — nunca em `payment.product`/`payload.product`
  // (singular). Sem isso, mapItems nunca achava nada e criava um "produto"
  // fantasma por pedido, usando o id do próprio pedido como id de produto.
  const singleProduct = object(payment.product ?? payload.product);
  const productList = array(payload.products).length ? array(payload.products) : (Object.keys(singleProduct).length ? [singleProduct] : []);
  const status = normalizeStatus(payment.status, payload.status, payload.event, payload.type, object(payload.order).status, object(payload.transaction).status);
  const items = mapItems(productList.length ? productList : [checkout], gross);
  return {
    provider: "wiapy", externalId: str(payment.id, payload.transaction_id, payload.id) ?? "", eventKey: str(payload.event, payment.status) ?? status,
    status, productName: items[0]?.name ?? str(checkout.title) ?? "Produto Wiapy", paymentMethod: paymentMethod(payment.payment_method, payment.method, payment.type, payload.payment_method, payload.payment_type, payload.method),
    grossCents: gross, feeCents: fee, netCents: cents(payment.net_amount) || Math.max(0, gross - fee), buyerEmail: str(customer.email), buyerPhone: str(customer.phone),
    // dt_create/dt_update são os nomes reais dos campos de data na Wiapy — os
    // nomes genéricos created_at/updated_at/paid_at nunca batiam com nada, e o
    // pedido acabava com o horário de quando a gente processou o webhook, não
    // o horário real da venda.
    transactionAt: iso(payment.dt_create, payload.created_at), approvedAt: status === "approved" ? iso(payment.dt_update, payment.paid_at) : undefined,
    refundedAt: ["refunded", "chargeback"].includes(status) ? iso(payment.dt_update) : undefined,
    attribution: normalizeAttribution(payload, payment), items,
  };
}

function normalizeHotmart(payload: Obj): NormalizedOrderDraft {
  const data = object(payload.data);
  const purchase = object(data.purchase);
  const buyer = object(data.buyer);
  const product = object(data.product);
  const price = object(purchase.price);
  const fullPrice = object(purchase.full_price);
  const commission = object(purchase.commission);
  const status = normalizeStatus(purchase.status, object(purchase.payment).status, payload.event, payload.type, payload.status);
  const currency = (str(price.currency_value, fullPrice.currency_value) ?? "BRL").toUpperCase();
  const nativeGrossAmount = num(price.value, fullPrice.value, purchase.total_value);
  const isBrl = currency === "BRL";
  const gross = isBrl ? Math.round(nativeGrossAmount * 100) : 0;
  const commissions = array(data.commissions).map(object);
  const producerCommissions = commissions.filter((item) => str(item.source)?.toLowerCase() === "producer");
  const convertedProducerNet = producerCommissions.reduce((total, item) => {
    const conversion = object(item.currency_conversion);
    const sourceCurrency = str(item.currency_value)?.toUpperCase();
    const targetCurrency = str(conversion.converted_to_currency, conversion.currency_value)?.toUpperCase();
    if (targetCurrency === "BRL" && conversion.converted_value !== undefined) return total + centsFromReais(conversion.converted_value);
    if (sourceCurrency === "BRL") return total + centsFromReais(item.value);
    return total;
  }, 0);
  const legacyFee = centsFromReais(commission.value, purchase.fee);
  const fee = isBrl ? (convertedProducerNet > 0 ? Math.max(0, gross - convertedProducerNet) : legacyFee) : 0;
  const net = isBrl
    ? (convertedProducerNet > 0 ? convertedProducerNet : Math.max(0, gross - fee))
    : convertedProducerNet;
  const items = mapItems([product], gross);
  return {
    provider: "hotmart", externalId: str(purchase.transaction, purchase.order_id, payload.id) ?? "", eventKey: str(payload.event, purchase.status) ?? status,
    status, productName: str(product.name, product.title) ?? "Produto Hotmart", paymentMethod: paymentMethod(object(purchase.payment).type, object(purchase.payment).method, purchase.payment_type, purchase.payment_method, object(payload.payment).type),
    grossCents: gross, feeCents: fee, netCents: net, currency, nativeGrossAmount, reportedGrossCents: isBrl ? gross : null,
    currencyConversionStatus: isBrl || net > 0 ? "converted" : "missing_conversion",
    buyerEmail: str(buyer.email), buyerPhone: str(buyer.checkout_phone, buyer.phone),
    transactionAt: isoHotmart(purchase.order_date, payload.creation_date), approvedAt: status === "approved" ? isoHotmart(purchase.approved_date, purchase.order_date) : undefined,
    refundedAt: ["refunded", "chargeback"].includes(status) ? iso(payload.creation_date) : undefined,
    attribution: normalizeAttribution(payload, data, object(data.tracking), object(purchase.origin)), items,
  };
}

function normalizePayt(payload: Obj): NormalizedOrderDraft {
  const data = object(payload.data);
  const order = object(payload.order ?? data.order ?? data);
  const customer = object(order.customer ?? payload.customer);
  const payment = object(order.payment ?? payload.payment);
  const product = object(payment.product ?? order.product ?? payload.product);
  const transaction = object(payload.transaction);
  const quantity = Math.max(1, Math.round(num(product.quantity, order.quantity, 1)));
  const explicitCents = order.amount_cents ?? payload.amount_cents ?? transaction.total_price ?? transaction.amount_cents;
  const explicitReais = order.amount ?? order.total ?? payload.amount;
  const gross = explicitCents !== undefined ? cents(explicitCents) : explicitReais !== undefined ? centsFromReais(explicitReais) : paytProductPriceCents(product.price_cents ?? product.price ?? product.amount) * quantity;
  // In the actual Payt payload, the producer commission is the receivable
  // amount after every platform/payment fee. It is more complete than the
  // isolated `platform` commission, which omits payment-processing fees.
  const declaredNet = order.net_amount_cents !== undefined ? cents(order.net_amount_cents) : undefined;
  const producerNet = paytCommissionAmount(payload.commission, "producer");
  const net = declaredNet ?? producerNet ?? Math.max(0, gross - (order.fee_cents !== undefined ? cents(order.fee_cents) : payload.fee_cents !== undefined ? cents(payload.fee_cents) : centsFromReais(order.fee, payload.fee) || paytCommissionAmount(payload.commission, "platform") || 0));
  const fee = Math.max(0, gross - net);
  const link = object(payload.link);
  const sources = object(link.sources);
  const queryParams = object(link.query_params);
  const status = normalizeStatus(order.status, payload.status, object(transaction).payment_status, payment.status, object(transaction).status, object(data).status, payload.event, payload.type, order.event);
  const rawItems = array(order.items ?? payload.items ?? data.products);
  const items = mapItems(rawItems.length ? rawItems : [product], gross);
  return {
    // A Payt manda o payload achatado (sem `order`). O id da transação vem em
    // `payload.transaction_id`; no evento de carrinho abandonado só existe `cart_id`.
    provider: "payt", externalId: str(order.transaction_id, order.sale_id, order.id, payload.transaction_id, object(transaction).id, payload.id, payload.cart_id) ?? "", eventKey: str(payload.event, payload.type, order.status) ?? status,
    status, productName: items[0]?.name ?? str(order.product_name, payload.product_name) ?? "Produto Payt", paymentMethod: paymentMethod(object(transaction).payment_method, object(transaction).method, queryParams.payment, order.payment_method, order.payment_type, order.method, payment.payment_method, payment.method, payment.type, payment.name, payload.payment_method, payload.payment_type, payload.method),
    grossCents: gross, feeCents: fee, netCents: net,
    buyerEmail: str(customer.email, order.email), buyerPhone: str(customer.phone, order.phone), transactionAt: isoPayt(order.created_at, transaction.created_at, payload.created_at),
    approvedAt: status === "approved" ? isoPayt(order.approved_at, transaction.paid_at, transaction.updated_at, order.updated_at) : undefined,
    refundedAt: ["refunded", "chargeback"].includes(status) ? iso(order.updated_at) : undefined,
    attribution: normalizeAttribution(payload, data, order, link, sources, queryParams), items,
  };
}

function mundipayCents(value: unknown, field: string): number {
  if ((typeof value !== "string" && typeof value !== "number") || !/^\d+$/.test(String(value)) || !Number.isSafeInteger(Number(value))) {
    throw new Error(`MundiPay: ${field} deve conter centavos inteiros`);
  }
  return Number(value);
}

function normalizeMundipay(payload: Obj): NormalizedOrderDraft {
  const event = str(payload.event_type);
  const statuses: Record<string, SaleStatus> = {
    "order.awaiting_payment": "pending",
    "order.paid": "approved",
    "order.refused": "refused",
    "order.refunded": "refunded",
    "order.chargeback": "chargeback",
    abandoned_cart: "abandoned",
  };
  if (!event || !(event in statuses)) throw new Error("MundiPay: evento de pedido desconhecido");
  if (str(payload.currency)?.toUpperCase() !== "BRL") throw new Error("MundiPay: apenas BRL é suportado");
  const externalId = str(payload.id);
  if (!externalId) throw new Error("MundiPay: id do pedido ausente");
  const gross = mundipayCents(payload.amount, "amount");
  const net = payload.net_amount == null ? gross : mundipayCents(payload.net_amount, "net_amount");
  if (net > gross) throw new Error("MundiPay: net_amount maior que amount");
  const offers = array(payload.offers);
  const items = offers.map((raw) => {
    const offer = object(raw);
    return {
      externalProductId: str(offer.id, offer.product_id),
      name: str(offer.name, offer.title) ?? "Produto MundiPay",
      quantity: Math.max(1, Math.round(num(offer.quantity, 1))),
      unitPriceCents: mundipayCents(offer.price, "offers[].price"),
    };
  });
  const status = statuses[event];
  const customer = object(payload.customer);
  return {
    provider: "mundipay", externalId, eventKey: event, status,
    productName: items[0]?.name ?? "Produto MundiPay",
    paymentMethod: paymentMethod(payload.payment_method),
    grossCents: gross, feeCents: gross - net, netCents: net,
    buyerEmail: str(customer.email), buyerPhone: str(customer.phone),
    transactionAt: iso(payload.created_at),
    approvedAt: status === "approved" ? iso(payload.paid_at, payload.created_at) : undefined,
    refundedAt: ["refunded", "chargeback"].includes(status) ? iso(payload.chargeback_at, payload.refunded_at, payload.updated_at) : undefined,
    attribution: normalizeAttribution(payload, object(payload.tracking)),
    items,
  };
}

function paytCommissionAmount(value: unknown, type: "platform" | "producer") {
  if (!Array.isArray(value)) return undefined;
  const amount = value.reduce((total, item) => {
    const commission = object(item);
    return total + (str(commission.type)?.toLowerCase() === type ? cents(commission.amount) : 0);
  }, 0);
  return amount > 0 ? amount : undefined;
}

// XPag's amounts are major/native currency units, including six-decimal crypto.
// There is no documented FX conversion, timezone, buyer or product enrichment.
// Only settled payments/disputes with e2e enter orders: pre-settlement IDs can
// change on settlement and static keys deliberately reuse external_id.
export function xpagIgnoreReason(value: unknown): string | undefined {
  const payload = object(value);
  if (payload.sandbox === true || payload.sandbox === "true") return "sandbox";
  if (payload.type === "cashout") return "cashout";
  if (payload.event === "checkout.abandoned") return "abandoned_checkout";
  if (payload.type === "cashin" && ["pending", "failed"].includes(String(payload.status))) return "unsettled";
  return undefined;
}

function normalizeXpag(payload: Obj): NormalizedOrderDraft {
  if (typeof payload.event === "string" && payload.event.startsWith("checkout.")) return normalizeXpagCheckout(payload);
  if (xpagIgnoreReason(payload)) throw new Error("XPag: evento não representa pagamento liquidado");
  if (payload.type !== "cashin") throw new Error("XPag: type inválido");
  const event = str(payload.status);
  const result = str(object(payload.med).result);
  const xpagState = event === "confirmed" ? "confirmed" : event === "med" ? "med"
    : event === "med_closed" && result === "merchant" ? "med_closed_merchant"
    : event === "med_closed" && result === "payer" ? "med_closed_payer" : undefined;
  if (!xpagState) throw new Error("XPag: status ou resultado MED desconhecido");
  const externalId = str(payload.e2e)?.trim();
  if (!externalId) throw new Error("XPag: e2e obrigatório para reconciliar o pagamento");
  const currency = str(payload.currency)?.toUpperCase();
  if (!currency || !["BRL", "MXN", "COP", "CLP", "USDT", "USDC"].includes(currency)) throw new Error("XPag: moeda inválida");
  const nativeAmount = (value: unknown, field: string) => {
    if (typeof value !== "number" && (typeof value !== "string" || !/^\d+(?:\.\d+)?$/.test(value))) throw new Error(`XPag: ${field} inválido`);
    const parsed = Number(value);
    if (!Number.isFinite(parsed) || parsed < 0) throw new Error(`XPag: ${field} inválido`);
    return parsed;
  };
  const nativeGrossAmount = nativeAmount(payload.amount, "amount");
  if (payload.fee === undefined || payload.fee === null) throw new Error("XPag não informou a taxa; dados financeiros pendentes");
  const feeAmount = nativeAmount(payload.fee, "fee");
  if (feeAmount > nativeGrossAmount) throw new Error("XPag: fee maior que amount");
  const gross = currency === "BRL" ? Math.round(nativeGrossAmount * 100) : 0;
  const fee = currency === "BRL" ? Math.round(feeAmount * 100) : 0;
  const status: SaleStatus = xpagState === "confirmed" || xpagState === "med_closed_merchant" ? "approved" : "chargeback";
  const product = object(payload.product);
  const items = Object.keys(product).length ? mapItems([product], gross) : [];
  const buyer = object(payload.customer ?? payload.buyer);
  // A timezone-less updated_at is retained in the raw event, not guessed into
  // a financial day. Explicit offsets are authoritative; otherwise use receipt.
  const timestamp = str(payload.updated_at);
  const at = timestamp && /(?:Z|[+-]\d{2}:?\d{2})$/i.test(timestamp) ? iso(timestamp) : new Date().toISOString();
  return {
    provider: "xpag", externalId, eventKey: `cashin.${xpagState}`, status, xpagState,
    productName: items[0]?.name ?? "Pagamento XPag (produto não informado)", items,
    paymentMethod: paymentMethod(payload.method), currency, nativeGrossAmount, nativeFeeAmount: feeAmount, nativeNetAmount: nativeGrossAmount - feeAmount,
    grossCents: gross, reportedGrossCents: currency === "BRL" ? gross : null,
    feeCents: fee, netCents: gross - fee, currencyConversionStatus: currency === "BRL" ? "converted" : "missing_conversion",
    buyerEmail: str(buyer.email), buyerPhone: str(buyer.phone), transactionAt: at,
    approvedAt: status === "approved" ? at : undefined, refundedAt: status === "chargeback" ? at : undefined,
    attribution: normalizeAttribution(object(payload.tracking), object(payload.utm), object(payload.metadata)),
  };
}

function normalizeXpagCheckout(payload: Obj): NormalizedOrderDraft {
  const event = str(payload.event);
  const order = object(payload.order);
  const product = object(payload.product);
  const buyer = object(payload.buyer);
  if (event !== "checkout.paid" && event !== "checkout.refunded") throw new Error("XPag: evento de checkout não suportado");
  const status: SaleStatus = event === "checkout.paid" ? "approved" : "refunded";
  const expected = status === "approved" ? "paid" : "refunded";
  if (str(order.status)?.toLowerCase() !== expected) throw new Error("XPag: status não corresponde ao evento");
  const externalId = str(order.reference, order.id)?.trim();
  const currency = str(order.currency)?.toUpperCase();
  if (!externalId || !currency || !["BRL", "MXN", "COP", "CLP", "USDT", "USDC"].includes(currency)) throw new Error("XPag: identificador ou moeda inválida");
  const amount = (value: unknown) => {
    if ((typeof value !== "number" && (typeof value !== "string" || !/^\d+(?:\.\d+)?$/.test(value))) || !Number.isFinite(Number(value)) || Number(value) < 0) throw new Error("XPag: valor financeiro inválido");
    return Number(value);
  };
  const grossAmount = amount(order.amount), feeAmount = amount(order.fee), netAmount = amount(order.net);
  if (feeAmount > grossAmount || Math.abs(grossAmount - feeAmount - netAmount) > 0.011) throw new Error("XPag: valores financeiros inconsistentes");
  const gross = currency === "BRL" ? Math.round(grossAmount * 100) : 0;
  const fee = currency === "BRL" ? Math.round(feeAmount * 100) : 0;
  const sent = str(payload.sent_at);
  if (!sent || !/(?:Z|[+-]\d{2}:?\d{2})$/i.test(sent) || Number.isNaN(Date.parse(sent))) throw new Error("XPag: data do evento inválida");
  const offset = sent.match(/(Z|[+-]\d{2}:?\d{2})$/i)?.[1] ?? "Z";
  const parseOrderDate = (value: unknown) => {
    const date = str(value);
    if (!date) return undefined;
    const normalized = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}$/.test(date) ? `${date.replace(" ", "T")}${offset}` : date;
    return Number.isNaN(Date.parse(normalized)) ? undefined : new Date(normalized).toISOString();
  };
  const at = parseOrderDate(order.created_at) ?? iso(sent);
  const approvedAt = parseOrderDate(order.paid_at);
  const productId = str(product.id);
  const productName = str(product.name) ?? "Pagamento XPag";
  return {
    provider: "xpag", externalId, eventKey: event, status, xpagState: status === "approved" ? "confirmed" : "checkout_refunded",
    productName, items: productId ? [{ externalProductId: productId, name: productName, quantity: 1, unitPriceCents: gross }] : [],
    paymentMethod: paymentMethod(order.method), currency, nativeGrossAmount: grossAmount, nativeFeeAmount: feeAmount, nativeNetAmount: netAmount,
    grossCents: gross, reportedGrossCents: currency === "BRL" ? gross : null, feeCents: fee,
    netCents: currency === "BRL" ? Math.round(netAmount * 100) : 0, currencyConversionStatus: currency === "BRL" ? "converted" : "missing_conversion",
    buyerEmail: str(buyer.email), buyerPhone: str(buyer.phone), transactionAt: at, approvedAt, refundedAt: status === "refunded" ? iso(sent) : undefined,
    attribution: normalizeAttribution(object(payload.tracking)),
  };
}

export function normalizeWebhook(provider: Provider, value: unknown): NormalizedOrder {
  const payload = object(value);
  const draft = provider === "vega" ? normalizeVega(payload) : provider === "wiapy" ? normalizeWiapy(payload) : provider === "hotmart" ? normalizeHotmart(payload) : provider === "mundipay" ? normalizeMundipay(payload) : provider === "xpag" ? normalizeXpag(payload) : normalizePayt(payload);
  const normalized: NormalizedOrder = {
    ...draft,
    currency: draft.currency ?? "BRL",
    nativeGrossAmount: draft.nativeGrossAmount ?? draft.grossCents / 100,
    reportedGrossCents: draft.reportedGrossCents === undefined ? draft.grossCents : draft.reportedGrossCents,
    currencyConversionStatus: draft.currencyConversionStatus ?? "converted",
  };
  if (!normalized.externalId) throw new Error(`Webhook ${provider} sem ID externo`);
  normalized.countryCode = extractBuyerCountry(payload);
  return normalized;
}
