import { useEffect, useState } from "react";
import { ArrowLeft, ArrowRight, Check, CircleDollarSign, Link2, LoaderCircle, Megaphone, Radar, Store } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { Brand } from "../components/Brand";
import { MetaTokenProfileForm } from "../components/MetaTokenProfileForm";
import { useTrackVendas } from "../store/TrackVendasContext";
import { supabase } from "../lib/supabase";
import { trackerScriptUrl, trackerUnreachable } from "../lib/tracker";
import { metaProfileRequest, metaProfileStatus, takeMetaCallback, type MetaProfile, type MetaProfileAccount } from "../lib/meta-profiles";
import "../styles/meta-profiles.css";

const steps = [
  { label: "Operação", icon: Store },
  { label: "Meta Ads", icon: Megaphone },
  { label: "Vendas", icon: CircleDollarSign },
  { label: "Rastreamento", icon: Link2 },
];

export function OnboardingPage() {
  const navigate = useNavigate();
  const { addProject, availableMetaAccounts, isDemo, projects } = useTrackVendas();
  const [step, setStep] = useState(0);
  const [name, setName] = useState("");
  const [selectedAdAccounts, setSelectedAdAccounts] = useState<string[]>([]);
  const [provider, setProvider] = useState("payt");
  const [trackingDomain, setTrackingDomain] = useState("");
  const [checkoutDomain, setCheckoutDomain] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [profiles, setProfiles] = useState<MetaProfile[]>([]);
  const [profileId, setProfileId] = useState("");
  const [accounts, setAccounts] = useState<MetaProfileAccount[]>([]);
  const [profilesLoading, setProfilesLoading] = useState(true);
  const [accountsLoading, setAccountsLoading] = useState(false);
  const [authorizing, setAuthorizing] = useState(false);
  const [draftKey, setDraftKey] = useState("");
  const [tokenForm, setTokenForm] = useState<"new" | MetaProfile | null>(null);
  const [savingTokenProfile, setSavingTokenProfile] = useState(false);

  useEffect(() => {
    let alive = true;
    async function initialize() {
      try {
        if (isDemo) {
          setProfiles([{ id: "demo-meta", name: "Perfil de demonstração", status: "connected", expires_at: null, dashboards: projects.map(({ id, name }) => ({ id, name })) }]);
          return;
        }
        const user = (await supabase!.auth.getUser()).data.user;
        if (!user) throw new Error("Faça login para criar um dashboard.");
        const key = `trackvendas:onboarding:${user.id}`;
        if (!alive) return;
        setDraftKey(key);
        const saved = sessionStorage.getItem(key);
        let draft: Record<string, unknown> | null = null;
        if (saved) {
          try {
            const parsed = JSON.parse(saved);
            if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("Invalid draft");
            draft = parsed as Record<string, unknown>;
            if (typeof draft.name === "string") setName(draft.name);
            if (typeof draft.provider === "string") setProvider(draft.provider);
            if (typeof draft.trackingDomain === "string") setTrackingDomain(draft.trackingDomain);
            if (typeof draft.checkoutDomain === "string") setCheckoutDomain(draft.checkoutDomain);
            if (typeof draft.step === "number" && Number.isInteger(draft.step)) setStep(Math.min(3, Math.max(0, draft.step)));
          } catch { sessionStorage.removeItem(key); }
        }
        const result = await metaProfileRequest<{ profiles: MetaProfile[] }>({ action: "list-profiles" });
        if (!alive) return;
        setProfiles(result.profiles);
        const restoredProfileId = typeof draft?.profileId === "string" && result.profiles.some((profile) => profile.id === draft?.profileId) ? draft.profileId : "";
        const restoredAccounts = restoredProfileId && Array.isArray(draft?.selectedAdAccounts) ? draft.selectedAdAccounts.filter((id: unknown): id is string => typeof id === "string") : [];
        setProfileId(restoredProfileId);
        setSelectedAdAccounts(restoredAccounts);
        const callback = takeMetaCallback();
        if (callback) {
          setStep(1);
          if (["connected", "existing"].includes(callback.status) && result.profiles.some((profile) => profile.id === callback.profileId)) {
            setProfileId(callback.profileId!);
            if (callback.profileId !== restoredProfileId) setSelectedAdAccounts([]);
            setNotice(callback.status === "existing" ? "Este perfil já estava salvo e foi selecionado. Para usar outro, troque a conta no Facebook e autorize novamente." : "Perfil autorizado e selecionado.");
          } else setError(callback.status === "cancelled" ? "Autorização cancelada. Seu preenchimento foi preservado." : callback.message ?? "Não foi possível concluir a autorização. Tente novamente.");
        }
      } catch (caught) { if (alive) setError(caught instanceof Error ? caught.message : "Não foi possível carregar os perfis."); }
      finally { if (alive) setProfilesLoading(false); }
    }
    void initialize();
    return () => { alive = false; };
  // Initialization runs once; account requests below follow the selected profile.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    let alive = true;
    setAccounts([]);
    if (!profileId) { setAccountsLoading(false); return; }
    if (isDemo) { setAccounts(availableMetaAccounts.map((item) => ({ externalId: item.externalId, name: item.name, currency: item.currency ?? "BRL", timezone: "America/Sao_Paulo", metaActive: true }))); return; }
    setAccountsLoading(true);
    void metaProfileRequest<{ accounts: MetaProfileAccount[]; profile?: Omit<MetaProfile, "dashboards"> }>({ action: "discover-profile-accounts", profileId }).then((result) => {
      if (!alive) return;
      setAccounts(result.accounts);
      if (result.profile) setProfiles((current) => current.map((profile) => profile.id === profileId ? { ...profile, ...result.profile, dashboards: profile.dashboards } : profile));
      setSelectedAdAccounts((current) => current.filter((id) => result.accounts.some((account) => account.externalId === id)));
    }).catch((caught) => { if (alive) setError(caught instanceof Error ? caught.message : "Não foi possível buscar contas."); }).finally(() => { if (alive) setAccountsLoading(false); });
    return () => { alive = false; };
  }, [profileId, isDemo, availableMetaAccounts]);

  async function authorizeProfile(renewId?: string) {
    if (!draftKey) { setError("A conexão Facebook fica disponível após o login."); return; }
    setAuthorizing(true); setError("");
    try {
      sessionStorage.setItem(draftKey, JSON.stringify({ step: 1, name, provider, trackingDomain, checkoutDomain, profileId, selectedAdAccounts }));
      const result = await metaProfileRequest<{ authorizeUrl: string }>({ action: "start", profileId: renewId, returnTo: "/onboarding" });
      window.location.assign(result.authorizeUrl);
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Não foi possível abrir o Facebook."); setAuthorizing(false); }
  }

  async function next() {
    setError("");
    if (step < 3) { setStep((value) => value + 1); return; }
    if (name.trim().length < 2) { setError("Dê um nome com pelo menos 2 caracteres para o dashboard."); setStep(0); return; }
    setSaving(true);
    try { await addProject(name.trim(), { metaProfileId: profileId || undefined, adAccounts: selectedAdAccounts, provider, trackingDomain, checkoutDomain }); if (draftKey) sessionStorage.removeItem(draftKey); navigate("/resumo"); }
    catch (caught) { setError(caught instanceof Error ? caught.message : "Não foi possível criar o dashboard."); }
    finally { setSaving(false); }
  }

  return (
    <main className="onboarding-page">
      <header className="onboarding-header"><Brand /><button type="button" className="ghost-button" onClick={() => navigate(-1)}><ArrowLeft size={17} /> Voltar</button></header>
      <div className="onboarding-layout">
        <aside className="setup-steps">
          <span className="eyebrow">Configuração guiada</span><h1>Nova operação</h1><p>Quatro passos para começar a atribuir vendas.</p>
          <ol>{steps.map(({ label, icon: Icon }, index) => <li key={label} className={index === step ? "is-active" : index < step ? "is-done" : ""}><i>{index < step ? <Check size={15} /> : <Icon size={16} />}</i><span><small>Passo {index + 1}</small><strong>{label}</strong></span></li>)}</ol>
        </aside>
        <section className="setup-card">
          {step === 0 ? <><span className="setup-card__number">01</span><Radar size={28} /><h2>Qual é o nome desta operação?</h2><p>Você poderá criar outros dashboards e trocar entre eles pelo menu.</p><label>Nome do dashboard<input autoFocus value={name} onChange={(event) => setName(event.target.value)} placeholder="Ex.: Curso de Inglês" /></label></> : null}
          {step === 1 ? <><span className="setup-card__number">02</span><Megaphone size={28} /><h2>Escolha o perfil Meta</h2><p>Um perfil por dashboard. Perfis salvos podem ser reutilizados em novas operações.</p>
            <div className="meta-profile-list" aria-busy={profilesLoading}>
              {profilesLoading ? <p role="status"><LoaderCircle className="refresh-spinning" size={16} /> Carregando perfis…</p> : profiles.map((profile) => <label key={profile.id} className={`meta-profile-option ${profileId === profile.id ? "is-selected" : ""}`}><input type="radio" name="meta-profile" value={profile.id} checked={profileId === profile.id} onChange={() => { setProfileId(profile.id); setSelectedAdAccounts([]); setError(""); setNotice(""); }} /><span><strong>{profile.name}</strong><small>{metaProfileStatus(profile)}</small><small>{profile.dashboards.length ? `Usado em: ${profile.dashboards.map((dashboard) => dashboard.name).join(", ")}` : "Disponível para um novo dashboard"}</small></span></label>)}
              {!profilesLoading && !profiles.length ? <p>Nenhum perfil salvo. Autorize seu perfil pelo Facebook.</p> : null}
            </div>
            <button className="button button--secondary" type="button" disabled={authorizing || isDemo || profilesLoading} aria-busy={authorizing} onClick={() => void authorizeProfile()}>{authorizing ? <LoaderCircle size={16} className="refresh-spinning" /> : <Megaphone size={16} />} {authorizing ? "Abrindo Facebook…" : "Conectar outro perfil pelo Facebook"}</button>
            <button className="ghost-button" type="button" disabled={authorizing || isDemo || profilesLoading || savingTokenProfile} onClick={() => setTokenForm("new")}>Cadastrar perfil por token</button>
            {profileId && !isDemo ? <button className="ghost-button" type="button" disabled={authorizing || savingTokenProfile} onClick={() => { const profile = profiles.find((item) => item.id === profileId); if (profile?.authorization_method === "token") setTokenForm(profile); else void authorizeProfile(profileId); }}>Renovar autorização deste perfil</button> : null}
            {tokenForm ? <MetaTokenProfileForm key={typeof tokenForm === "string" ? tokenForm : tokenForm.id} profile={typeof tokenForm === "string" ? undefined : tokenForm} onBusy={setSavingTokenProfile} onCancel={() => setTokenForm(null)} onSaved={(profile, existing) => { setProfiles((current) => [...current.filter((item) => item.id !== profile.id), profile]); if (profileId !== profile.id) setSelectedAdAccounts([]); setProfileId(profile.id); setTokenForm(null); setError(""); setNotice(existing ? "Perfil já cadastrado. Token atualizado e perfil selecionado." : "Token validado. Perfil salvo e selecionado."); }} /> : null}
            <label className="meta-profile-option"><input type="radio" name="meta-profile" checked={!profileId} onChange={() => { setProfileId(""); setSelectedAdAccounts([]); setError(""); }} /><span><strong>Configurar Meta depois</strong><small>Criar o dashboard sem contas de anúncio.</small></span></label>
            {profileId ? <><h3>Contas deste perfil</h3><div className="account-picker" aria-busy={accountsLoading}>{accountsLoading ? <p role="status"><LoaderCircle size={16} className="refresh-spinning" /> Buscando contas…</p> : accounts.map((account) => <label key={account.externalId} className={selectedAdAccounts.includes(account.externalId) ? "is-selected" : ""}><input type="checkbox" checked={selectedAdAccounts.includes(account.externalId)} onChange={() => setSelectedAdAccounts((current) => current.includes(account.externalId) ? current.filter((id) => id !== account.externalId) : [...current, account.externalId])} /><span><strong>{account.name || `Conta ${account.externalId}`}</strong><small>ID {account.externalId} · {account.currency}</small></span><Check size={15} /></label>)}{!accountsLoading && !accounts.length ? <p>Nenhuma conta disponível. Confira o acesso deste perfil ou renove a autorização.</p> : null}</div></> : null}
            <div className="secure-note">A autorização fica no cofre. O backend não devolve o token ao navegador.</div></> : null}
          {step === 2 ? <><span className="setup-card__number">03</span><CircleDollarSign size={28} /><h2>Escolha a primeira plataforma</h2><p>Geraremos um endpoint individual. Outras plataformas podem ser conectadas depois.</p><div className="provider-options">{[{ id: "payt", name: "Payt" }, { id: "vega", name: "Vega" }, { id: "wiapy", name: "Wiapy" }, { id: "hotmart", name: "Hotmart" }, { id: "mundipay", name: "MundiPay" }, { id: "xpag", name: "XPag" }].map((item) => <button key={item.id} type="button" className={provider === item.id ? "is-selected" : ""} onClick={() => setProvider(item.id)}>{item.name}<i>{provider === item.id ? <Check size={14} /> : null}</i></button>)}</div>{provider === "mundipay" ? <p className="field-hint">Depois de criar o dashboard, copie a URL individual em Integrações e cadastre-a como Postback URL na MundiPay.</p> : null}</> : null}
          {step === 3 ? <><span className="setup-card__number">04</span><Link2 size={28} /><h2>Ative o rastreamento</h2><p>Instale o script nas páginas de venda e cadastre os domínios autorizados.</p><label>Domínio da página de venda<input value={trackingDomain} onChange={(event) => setTrackingDomain(event.target.value)} placeholder="www.seusite.com" /></label><label>Domínios do checkout<input value={checkoutDomain} onChange={(event) => setCheckoutDomain(event.target.value)} placeholder="checkout.payt.com.br, payt.site" /></label><pre><code>{`<script async src="${trackerScriptUrl}?key=tv_pub_..." data-endpoint="${import.meta.env.VITE_SUPABASE_URL || "https://seu-projeto.supabase.co"}/functions/v1/track"></script>`}</code></pre>{trackerUnreachable && !isDemo ? <p className="field-hint">Este painel está só no seu computador. Pode criar o dashboard agora, mas copie o código do rastreador depois de publicar (npm run publicar).</p> : null}<div className="check-list"><span><Check size={14} /> Captura UTMs e fbclid</span><span><Check size={14} /> Propaga parâmetros ao checkout</span><span><Check size={14} /> Deduplica Pixel + CAPI</span></div></> : null}
          {notice ? <div role="status" className="secure-note">{notice}</div> : null}
          {error ? <div className="form-error" role="alert">{error}</div> : null}
          <footer><button type="button" className="ghost-button" onClick={() => setStep((value) => Math.max(0, value - 1))} disabled={step === 0 || saving || savingTokenProfile}>Anterior</button><button type="button" className="button button--primary" onClick={() => void next()} disabled={saving || authorizing || savingTokenProfile || (step === 1 && (profilesLoading || accountsLoading))} aria-busy={saving}>{saving ? <><LoaderCircle size={16} className="refresh-spinning" /> Criando…</> : step === 3 ? "Criar dashboard" : "Continuar"}<ArrowRight size={17} /></button></footer>
        </section>
      </div>
    </main>
  );
}
