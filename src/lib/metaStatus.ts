export function metaStatus(raw: Record<string, unknown>): "ACTIVE" | "PAUSED" | "UNKNOWN" {
  if (raw.configured_status === "PAUSED") return "PAUSED";
  const effective = String(raw.effective_status ?? "");
  if (["PAUSED", "CAMPAIGN_PAUSED", "ADSET_PAUSED"].includes(effective)) return "PAUSED";
  if (effective === "ACTIVE") return "ACTIVE";
  return "UNKNOWN";
}
