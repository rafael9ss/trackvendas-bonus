import type { SupabaseClient } from "npm:@supabase/supabase-js@2.112.4";

export interface BrowserContext { clientIp?: string; userAgent?: string; sourceUrl?: string; fbc?: string; fbp?: string }

/**
 * Purchase webhooks come from the checkout, not the buyer's browser. The visit that carried the same
 * Meta click (fbc) or browser id (fbp) holds the IP, user agent and page Meta needs to match the buyer.
 * Best effort: any failure returns an empty context so the Purchase is still delivered.
 */
export async function findBrowserContext(admin: SupabaseClient, projectId: string, order: { fbc?: string | null; fbp?: string | null; before?: string | null }): Promise<BrowserContext> {
  for (const key of ["fbc", "fbp"] as const) {
    const value = order[key]?.trim();
    if (!value) continue;
    try {
      let query = admin.from("attribution_touches").select("client_ip,client_user_agent,landing_url,fbc,fbp")
        .eq("project_id", projectId).eq("touch_type", "last").eq(key, value);
      if (order.before) query = query.lte("occurred_at", order.before);
      const { data, error } = await query.order("occurred_at", { ascending: false }).limit(1).maybeSingle();
      if (error || !data) continue;
      return {
        clientIp: data.client_ip ?? undefined, userAgent: data.client_user_agent ?? undefined, sourceUrl: data.landing_url ?? undefined,
        fbc: data.fbc ?? undefined, fbp: data.fbp ?? undefined,
      };
    } catch { /* fall through to the next key */ }
  }
  return {};
}
