import type { SupabaseClient } from "npm:@supabase/supabase-js@2.112.4";
import { timingSafeEqual } from "./crypto.ts";
import { userClient } from "./supabase.ts";

export async function authorizeUserOrInternal(req: Request, admin: SupabaseClient, projectId?: string) {
  const expected = Deno.env.get("TRACKVENDAS_INTERNAL_SECRET");
  const supplied = req.headers.get("x-trackvendas-internal");
  if (expected && supplied && timingSafeEqual(supplied, expected)) return { internal: true as const };

  const client = userClient(req);
  const { data: { user }, error } = await client.auth.getUser();
  if (error || !user) throw new Response(JSON.stringify({ error: "Não autorizado" }), { status: 401, headers: { "Content-Type": "application/json" } });
  if (projectId) {
    const { data: project } = await admin.from("projects").select("id").eq("id", projectId).eq("owner_id", user.id).maybeSingle();
    if (!project) throw new Response(JSON.stringify({ error: "Projeto não encontrado" }), { status: 404, headers: { "Content-Type": "application/json" } });
  }
  else {
    // Sem projeto não há dono a conferir: só quem instalou o painel pode seguir,
    // mesmo que o cadastro público do Supabase fique aberto por engano.
    const { data: owner } = await admin.rpc("is_panel_owner", { p_user_id: user.id });
    if (owner !== true) throw new Response(JSON.stringify({ error: "Este usuário não tem acesso a este painel" }), { status: 403, headers: { "Content-Type": "application/json" } });
  }
  return { internal: false as const, userId: user.id };
}
