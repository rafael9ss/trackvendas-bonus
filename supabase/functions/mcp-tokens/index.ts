import { authorizeUserOrInternal } from "../_shared/auth.ts";
import { sha256 } from "../_shared/crypto.ts";
import { json, options } from "../_shared/http.ts";
import { adminClient } from "../_shared/supabase.ts";

// Gerencia os tokens pessoais de acesso ao servidor MCP (função "mcp") — o
// token nunca é guardado em texto puro, só o hash; o valor real só existe no
// momento da criação, pra o usuário copiar.
Deno.serve(async (req) => {
  const preflight = options(req); if (preflight) return preflight;
  if (req.method !== "POST") return json({ error: "Método não permitido" }, 405);
  const body = await req.json().catch(() => ({})) as Record<string, unknown>;
  const action = body.action === "create" || body.action === "list" || body.action === "revoke" ? body.action : "";
  if (!action) return json({ error: "Ação inválida" }, 400);
  const admin = adminClient();
  let userId: string;
  try {
    const auth = await authorizeUserOrInternal(req, admin);
    if (auth.internal || !auth.userId) return json({ error: "Não autorizado" }, 401);
    userId = auth.userId;
  } catch (response) { if (response instanceof Response) return response; throw response; }

  if (action === "list") {
    const { data, error } = await admin.from("mcp_tokens").select("id,label,created_at,last_used_at").eq("owner_id", userId).order("created_at", { ascending: false });
    if (error) return json({ error: "Não foi possível listar os tokens." }, 500);
    return json({ ok: true, tokens: data ?? [] });
  }

  if (action === "revoke") {
    const id = typeof body.id === "string" ? body.id : "";
    if (!id) return json({ error: "id é obrigatório" }, 400);
    const { error } = await admin.from("mcp_tokens").delete().eq("id", id).eq("owner_id", userId);
    if (error) return json({ error: "Não foi possível revogar o token." }, 500);
    return json({ ok: true });
  }

  // action === "create"
  const label = typeof body.label === "string" && body.label.trim() ? body.label.trim().slice(0, 80) : "Claude Code";
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  const token = `tvmcp_${[...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("")}`;
  const tokenHash = await sha256(token);
  const { data, error } = await admin.from("mcp_tokens").insert({ owner_id: userId, label, token_hash: tokenHash }).select("id,label,created_at").single();
  if (error) return json({ error: "Não foi possível criar o token." }, 500);
  return json({ ok: true, id: data.id, label: data.label, created_at: data.created_at, token });
});
