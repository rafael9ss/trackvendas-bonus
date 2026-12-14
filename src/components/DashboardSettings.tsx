import { useState } from "react";
import { createPortal } from "react-dom";
import { Pencil, Trash2, X } from "lucide-react";
import { useTrackVendas } from "../store/TrackVendasContext";

export function DashboardSettings() {
  const { activeProject, renameProject, deleteProject } = useTrackVendas();
  const [mode, setMode] = useState<"rename" | "delete" | null>(null);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const open = (next: "rename" | "delete") => { setDraft(next === "rename" ? activeProject.name : ""); setError(""); setNotice(""); setMode(next); };
  async function save() {
    if (busy) return;
    setBusy(true); setError("");
    try {
      if (mode === "delete") await deleteProject(draft);
      else await renameProject(draft);
      setMode(null); setNotice(mode === "delete" ? "Dashboard excluído." : "Nome atualizado.");
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Não foi possível concluir. Tente novamente."); }
    finally { setBusy(false); }
  }
  if (!activeProject.id) return null;
  return <>
    <button type="button" onClick={() => open("rename")}><Pencil size={14} /> Renomear dashboard</button>
    <button type="button" onClick={() => open("delete")}><Trash2 size={14} /> Excluir dashboard</button>
    {notice ? <small role="status">{notice}</small> : null}
    {mode ? createPortal(<div className="dialog-backdrop" role="presentation"><section className="integration-dialog" role="dialog" aria-modal="true" aria-labelledby="dashboard-settings-title">
      <button type="button" className="dialog-close" aria-label="Fechar" disabled={busy} onClick={() => setMode(null)}><X size={17}/></button>
      <h2 id="dashboard-settings-title">{mode === "delete" ? "Excluir dashboard" : "Renomear dashboard"}</h2>
      {mode === "delete" ? <><p>Você está excluindo <strong>{activeProject.name}</strong>. As vendas, históricos e integrações deste dashboard serão apagados do TrackVendas. Esta ação não pode ser desfeita.</p><p>Isso não exclui campanhas na Meta nem o perfil Meta salvo utilizado em outros dashboards.</p></> : <p>Escolha um nome para identificar esta operação.</p>}
      <label>{mode === "delete" ? `Digite o nome exato: ${activeProject.name}` : "Nome do dashboard"}<input autoFocus value={draft} maxLength={mode === "rename" ? 100 : undefined} disabled={busy} onChange={(event) => setDraft(event.target.value)} /></label>
      {error ? <p role="alert">{error}</p> : null}
      <div className="dialog-actions"><button type="button" className="ghost-button" disabled={busy} onClick={() => setMode(null)}>Cancelar</button><button type="button" className="button" disabled={busy || (mode === "delete" ? draft !== activeProject.name : !draft.trim())} onClick={() => void save()}>{busy ? "Salvando…" : mode === "delete" ? "Excluir definitivamente" : "Salvar nome"}</button></div>
    </section></div>, document.body) : null}
  </>;
}
