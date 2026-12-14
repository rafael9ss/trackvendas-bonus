import { useEffect, useRef, useState, type FormEvent } from "react";
import { KeyRound, LoaderCircle } from "lucide-react";
import { metaProfileRequest, type MetaProfile } from "../lib/meta-profiles";

export function MetaTokenProfileForm({ profile, onSaved, onCancel, onBusy }: {
  profile?: MetaProfile;
  onSaved: (profile: MetaProfile, existing: boolean) => void;
  onCancel: () => void;
  onBusy?: (busy: boolean) => void;
}) {
  const [name, setName] = useState(profile?.name ?? "");
  // The credential exists only in this form's memory. Never include it in wizard drafts.
  const [token, setToken] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  async function save(event: FormEvent) {
    event.preventDefault();
    if (saving) return;
    setSaving(true); onBusy?.(true); setError("");
    const credential = token.trim();
    setToken("");
    try {
      const result = await metaProfileRequest<{ profile: MetaProfile; existing: boolean }>({ action: "save-token-profile", name: name.trim(), token: credential, ...(profile ? { profileId: profile.id } : {}) });
      if (mounted.current) onSaved(result.profile, result.existing);
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Não foi possível validar o token. Confira as permissões e tente novamente."); }
    finally { if (mounted.current) { setSaving(false); onBusy?.(false); } }
  }
  return <form className="meta-token-form" autoComplete="off" onSubmit={(event) => void save(event)} aria-busy={saving}>
    <h3>{profile ? "Renovar token do perfil" : "Cadastrar perfil por token"}</h3>
    <p>Use um token de usuário Meta com as permissões ads_read e ads_management que a Meta permita verificar. A identidade e as contas serão verificadas antes de salvar.</p>
    <label>Nome do perfil<input name="meta-profile-label" autoComplete="off" required minLength={2} maxLength={80} value={name} disabled={saving} onChange={(event) => setName(event.target.value)} placeholder="Ex.: Perfil da operação" /></label>
    <label>Token de acesso Meta<input name="meta-api-credential" required type="password" autoComplete="new-password" spellCheck={false} value={token} disabled={saving} onChange={(event) => setToken(event.target.value)} placeholder="Cole o token de acesso" /></label>
    <small>O token é enviado ao backend e guardado no cofre. Não fica salvo neste navegador. Renovar atualiza a autorização dos dashboards que usam este perfil.</small>
    {error ? <div role="alert" className="form-error">{error}</div> : null}
    <div className="meta-profile-panel__actions"><button type="submit" className="button button--primary" disabled={saving || name.trim().length < 2 || !token.trim()}>{saving ? <LoaderCircle size={16} className="refresh-spinning" /> : <KeyRound size={16} />}{saving ? "Validando e salvando…" : "Validar e salvar perfil"}</button><button type="button" className="ghost-button" disabled={saving} onClick={onCancel}>Cancelar</button></div>
  </form>;
}
