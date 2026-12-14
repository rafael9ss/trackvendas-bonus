import { authorizeUserOrInternal } from "../_shared/auth.ts";
import { json, options } from "../_shared/http.ts";
import { adminClient } from "../_shared/supabase.ts";

const allowedKinds = new Set(["meta", "pixel", "payt", "vega", "wiapy", "hotmart", "mundipay", "xpag"]);

Deno.serve(async (req) => {
  const preflight = options(req);
  if (preflight) return preflight;
  if (req.method !== "POST") return json({ error: "Método não permitido" }, 405);

  const body = await req.json().catch(() => ({})) as Record<string, unknown>;
  const sourceProjectId = typeof body.sourceProjectId === "string" ? body.sourceProjectId : "";
  const destinationProjectId = typeof body.destinationProjectId === "string" ? body.destinationProjectId : "";
  const kind = typeof body.kind === "string" ? body.kind : "";
  if (!sourceProjectId || !destinationProjectId || !allowedKinds.has(kind)) return json({ error: "Origem, destino e tipo de integração são obrigatórios." }, 400);
  if (sourceProjectId === destinationProjectId) return json({ error: "Escolha um dashboard diferente do atual." }, 400);

  const admin = adminClient();
  let auth;
  try { auth = await authorizeUserOrInternal(req, admin, sourceProjectId); } catch (response) { if (response instanceof Response) return response; throw response; }

  const { data: projects, error: projectsError } = await admin.from("projects").select("id,name,owner_id").in("id", [sourceProjectId, destinationProjectId]);
  if (projectsError) return json({ error: projectsError.message }, 500);
  const sourceProject = projects?.find((project) => project.id === sourceProjectId);
  const destinationProject = projects?.find((project) => project.id === destinationProjectId);
  if (!sourceProject || !destinationProject || (!auth.internal && sourceProject.owner_id !== destinationProject.owner_id)) return json({ error: "Dashboard de destino não encontrado." }, 404);

  const [{ data: source }, { data: destination }] = await Promise.all([
    admin.from("integrations").select("id,project_id,kind,name,status,detail,secret_ref,config,last_event_at").eq("project_id", sourceProjectId).eq("kind", kind).maybeSingle(),
    admin.from("integrations").select("id,project_id,kind,name,status,detail,secret_ref,config,last_event_at").eq("project_id", destinationProjectId).eq("kind", kind).maybeSingle(),
  ]);
  if (!source || !destination) return json({ error: "Integração não encontrada em um dos dashboards." }, 404);
  if (kind === "xpag" && (source.config?.xpag_signature_configured || destination.config?.xpag_signature_configured)) return json({ error: "A integração XPag com assinatura deve ser configurada diretamente no dashboard de destino." }, 409);
  const emptyMundipayDestination = ["mundipay", "xpag"].includes(kind) && destination.status === "attention" &&
    !destination.last_event_at && Object.keys(destination.config ?? {}).length === 0;
  if (destination.status !== "disconnected" && !emptyMundipayDestination) return json({ error: `A integração ${destination.name} já está configurada no destino. Desconecte-a antes de migrar.` }, 409);

  if (kind === "meta") {
    const { error } = await admin.rpc("move_meta_integration", {
      p_owner_id: sourceProject.owner_id, p_source_id: sourceProjectId, p_destination_id: destinationProjectId,
    });
    if (error) return json({ error: "Não foi possível transferir a Meta. Confira se o destino está desconectado e utiliza o mesmo perfil, sem contas ou métricas em conflito." }, 409);
    return json({ ok: true, sourceProjectId, destinationProjectId, kind, webhookTokenChanged: false });
  }

  if (["payt", "vega", "wiapy", "hotmart", "mundipay", "xpag"].includes(kind)) {
    const conflict = await checkProviderHistoryConflicts(admin, sourceProjectId, destinationProjectId, kind);
    if (conflict) return json({ error: conflict }, 409);
    const tables = ["products", "orders", "raw_webhook_events", "event_logs"] as const;
    for (const table of tables) {
      const filter = table === "event_logs" ? { source: kind } : { provider: kind };
      const { error } = await updateByProjectAndFilter(admin, table, sourceProjectId, destinationProjectId, filter);
      if (error) return json({ error: error.message }, 500);
    }
    // Preserve Purchase retries linked to the provider orders after their project move.
    const { data: movedOrders } = await admin.from("orders").select("id").eq("project_id", destinationProjectId).eq("provider", kind);
    for (const order of movedOrders ?? []) {
      const { error } = await admin.from("capi_deliveries").update({ project_id: destinationProjectId }).eq("project_id", sourceProjectId).eq("order_id", order.id);
      if (error) return json({ error: error.message }, 500);
    }
  }

  if (kind === "pixel") {
    const { data: sourceSecret } = await admin.from("integration_secrets").select("project_id,kind,vault_secret_id,expires_at").eq("project_id", sourceProjectId).eq("kind", kind).maybeSingle();
    const { data: destinationSecret } = await admin.from("integration_secrets").select("project_id").eq("project_id", destinationProjectId).eq("kind", kind).maybeSingle();
    if (destinationSecret) return json({ error: "O destino já possui uma credencial protegida para esta integração." }, 409);
    if (sourceSecret) {
      const { error } = await admin.from("integration_secrets").update({ project_id: destinationProjectId, updated_at: new Date().toISOString() }).eq("project_id", sourceProjectId).eq("kind", kind);
      if (error) return json({ error: error.message }, 500);
    }
  }

  const { error: destinationError } = await admin.from("integrations").update({ status: source.status, detail: source.detail, secret_ref: source.secret_ref, config: source.config, last_event_at: source.last_event_at }).eq("id", destination.id);
  if (destinationError) return json({ error: destinationError.message }, 500);
  const { error: sourceError } = await admin.from("integrations").update({ status: "disconnected", detail: `Migrado para ${destinationProject.name}`, secret_ref: null, config: {} }).eq("id", source.id);
  if (sourceError) return json({ error: sourceError.message }, 500);

  return json({ ok: true, sourceProjectId, destinationProjectId, kind, webhookTokenChanged: true }, 200);
});

async function checkProviderHistoryConflicts(admin: ReturnType<typeof adminClient>, sourceProjectId: string, destinationProjectId: string, kind: string) {
  const [{ data: sourceProducts }, { data: destinationProducts }, { data: sourceOrders }, { data: destinationOrders }, { data: sourceRaw }, { data: destinationRaw }] = await Promise.all([
    admin.from("products").select("external_id").eq("project_id", sourceProjectId).eq("provider", kind), admin.from("products").select("external_id").eq("project_id", destinationProjectId).eq("provider", kind),
    admin.from("orders").select("external_id").eq("project_id", sourceProjectId).eq("provider", kind), admin.from("orders").select("external_id").eq("project_id", destinationProjectId).eq("provider", kind),
    admin.from("raw_webhook_events").select("payload_hash").eq("project_id", sourceProjectId).eq("provider", kind), admin.from("raw_webhook_events").select("payload_hash").eq("project_id", destinationProjectId).eq("provider", kind),
  ]);
  const overlap = (left: Array<Record<string, string>> | null, right: Array<Record<string, string>> | null, key: string) => { const set = new Set((right ?? []).map((row) => row[key])); return (left ?? []).some((row) => set.has(row[key])); };
  if (overlap(sourceProducts, destinationProducts, "external_id")) return "O destino já possui um produto da mesma integração.";
  if (overlap(sourceOrders, destinationOrders, "external_id")) return "O destino já possui um pedido da mesma integração.";
  if (overlap(sourceRaw, destinationRaw, "payload_hash")) return "O destino já possui um webhook da mesma integração.";
  return undefined;
}

async function updateByProjectAndFilter(admin: ReturnType<typeof adminClient>, table: string, source: string, destination: string, filter: Record<string, string>) {
  let query = admin.from(table).update({ project_id: destination }).eq("project_id", source);
  for (const [key, value] of Object.entries(filter)) query = query.eq(key, value);
  return await query;
}
