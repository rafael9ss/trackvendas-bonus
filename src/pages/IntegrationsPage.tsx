import { useEffect, useMemo, useState, type CSSProperties } from "react";
import { Activity, AlertTriangle, ArrowRightLeft, Braces, Check, ChevronRight, CircleDot, Clipboard, Database, Megaphone as Facebook, KeyRound, Link2, RefreshCw, ShieldCheck, Unplug, Webhook, X } from "lucide-react";
import { PageHeader } from "../components/PageHeader";
import { MetaTokenProfileForm } from "../components/MetaTokenProfileForm";
import { Toast } from "../components/Toast";
import { OperationFeedback, type OperationState } from "../components/OperationFeedback";
import { useTrackVendas } from "../store/TrackVendasContext";
import { supabase } from "../lib/supabase";
import { generateWebhookToken } from "../lib/webhookSecret";
import type { IntegrationKind } from "../types";
import { metaProfileRequest, metaProfileStatus, takeMetaCallback, type MetaProfile } from "../lib/meta-profiles";
import "../styles/meta-profiles.css";

const authenticatedProviders = new Set<IntegrationKind>(["wiapy", "hotmart"]);

const providerMeta: Record<IntegrationKind, { short: string; accent: string; category: string }> = {
  meta: { short: "M", accent: "#2588ff", category: "Mídia" }, pixel: { short: "P", accent: "#8b5cf6", category: "Rastreamento" },
  payt: { short: "P", accent: "#22c55e", category: "Vendas" }, vega: { short: "V", accent: "#f97316", category: "Vendas" },
  wiapy: { short: "W", accent: "#06b6d4", category: "Vendas" }, hotmart: { short: "H", accent: "#ef4444", category: "Vendas" },
  mundipay: { short: "M", accent: "#6559d5", category: "Vendas" },
  xpag: { short: "X", accent: "#14b8a6", category: "Vendas" },
};

const integrationLabels: Record<IntegrationKind, string> = { meta: "Meta Ads", pixel: "Pixel + CAPI", payt: "Payt", vega: "Vega", wiapy: "Wiapy", hotmart: "Hotmart", mundipay: "MundiPay", xpag: "XPag" };

type FunctionResult = { data: unknown; error: unknown };
type MetaAccountOption = {
  externalId: string;
  name: string;
  currency: string;
  timezone: string;
  metaActive: boolean;
};

async function validationResult(result: FunctionResult, kind: IntegrationKind) {
  let payload = isRecord(result.data) ? result.data : {};
  const context = isRecord(result.error) ? result.error.context : undefined;
  const response = context instanceof Response ? context : undefined;
  if (Object.keys(payload).length === 0 && response) payload = await response.clone().json().catch(() => ({})) as Record<string, unknown>;
  const rawMessage = typeof payload.message === "string" ? payload.message : typeof payload.error === "string" ? payload.error : "";
  const ok = kind === "mundipay" || kind === "xpag"
    ? !result.error && payload.ok === true && payload.status === "connected"
    : payload.ok === true || (!result.error && payload.ok !== false);
  return { ok, message: friendlyValidationMessage(kind, rawMessage, response?.status) };
}

function isRecord(value: unknown): value is Record<string, unknown> { return typeof value === "object" && value !== null; }

function friendlyValidationMessage(kind: IntegrationKind, rawMessage: string, status?: number) {
  const message = rawMessage.toLocaleLowerCase("pt-BR");
  if (kind === "mundipay" && (message.includes("assinatura") || message.includes("signature") || message.includes("segredo"))) return "A assinatura MundiPay ainda não foi homologada. O endpoint individual segue ativo como proteção temporária.";
  if (kind === "mundipay" && !rawMessage && status === 422) return "Aguardando o primeiro evento MundiPay processado.";
  if (message.includes("aguardando") || message.includes("primeiro webhook")) return "Aguardando o primeiro webhook — cadastre o endpoint e envie um evento de teste pela plataforma.";
  if (message.includes("credencial") || message.includes("auth_hash") || message.includes("secret")) return "Credencial de assinatura ausente — configure a credencial da plataforma no cofre antes de validar.";
  if (message.includes("pixel") || message.includes("capi")) return "Pixel ID ou token CAPI ausente — conclua a configuração do Pixel + CAPI.";
  if (message.includes("token") || message.includes("meta recusou")) return "Token da Meta inválido ou expirado — reconecte a conta Meta.";
  if (message.includes("não cadastrada")) return "Integração não cadastrada neste dashboard — salve a configuração antes de validar.";
  if (status === 422) return `Validação pendente — confirme o endpoint e as credenciais de ${integrationLabels[kind]}.`;
  if (rawMessage && !rawMessage.toLowerCase().includes("edge function returned")) return rawMessage;
  return `Não foi possível validar ${integrationLabels[kind]}. Confira o endpoint e tente novamente.`;
}

export function IntegrationsPage() {
  const { integrations, projects, activeProject, adAccounts, toggleIntegration, moveIntegration, setWebhookToken, setAdAccountActive, refresh, updateProjectDomains, isDemo } = useTrackVendas();
  const [tab, setTab] = useState<"all" | "ads" | "sales" | "tracking">("all");
  const [copied, setCopied] = useState("");
  const [testing, setTesting] = useState(false);
  const [checkingConnections, setCheckingConnections] = useState(false);
  const [checkFeedback, setCheckFeedback] = useState<OperationState | null>(null);
  const [connectingMeta, setConnectingMeta] = useState(false);
  const [metaProfiles, setMetaProfiles] = useState<MetaProfile[]>([]);
  const [profilesLoading, setProfilesLoading] = useState(false);
  const [savedProfileId, setSavedProfileId] = useState("");
  const [tokenProfileOpen, setTokenProfileOpen] = useState(false);
  const [savingTokenProfile, setSavingTokenProfile] = useState(false);
  const [pixelOpen, setPixelOpen] = useState(false);
  const [pixelId, setPixelId] = useState("");
  const [pixelName, setPixelName] = useState("");
  const [capiToken, setCapiToken] = useState("");
  const [savingPixel, setSavingPixel] = useState(false);
  const [providerSetup, setProviderSetup] = useState<IntegrationKind | null>(null);
  const [providerFeedback, setProviderFeedback] = useState("");
  const [tokenDraft, setTokenDraft] = useState("");
  const [tokenSaved, setTokenSaved] = useState(false);
  const [savingToken, setSavingToken] = useState(false);
  const [tokenCopied, setTokenCopied] = useState(false);
  const [domainsOpen, setDomainsOpen] = useState(false);
  const [trackingDomain, setTrackingDomain] = useState("");
  const [checkoutDomain, setCheckoutDomain] = useState("");
  const [savingDomains, setSavingDomains] = useState(false);
  const [moving, setMoving] = useState<{ id: string; name: string; kind: IntegrationKind } | null>(null);
  const [moveTarget, setMoveTarget] = useState("");
  const [accountBusy, setAccountBusy] = useState("");
  const [accountsOpen, setAccountsOpen] = useState(false);
  const [fetchingMetaAccounts, setFetchingMetaAccounts] = useState(false);
  const [savingMetaAccounts, setSavingMetaAccounts] = useState(false);
  const [metaAccountOptions, setMetaAccountOptions] = useState<MetaAccountOption[] | null>(null);
  const [selectedMetaAccountIds, setSelectedMetaAccountIds] = useState<string[]>([]);
  const [metaAccountError, setMetaAccountError] = useState("");
  const [mcpTokens, setMcpTokens] = useState<Array<{ id: string; label: string; created_at: string; last_used_at: string | null }>>([]);
  const [mcpNewToken, setMcpNewToken] = useState("");
  const [mcpCopied, setMcpCopied] = useState(false);
  const [mcpBusy, setMcpBusy] = useState("");
  const [notice, setNotice] = useState(() => new URLSearchParams(window.location.search).get("meta") === "connected" ? "Meta Ads conectado. Suas contas aparecerão automaticamente." : "");
  // Cada dashboard tem sua própria linha por tipo de integração (meta, wiapy...).
  // Sem esse filtro, "conectar" ou "salvar token" achava a primeira linha daquele
  // tipo em QUALQUER dashboard e mexia nela — dava a impressão de que conectar
  // num dashboard conectava (ou desconectava) o outro automaticamente.
  const projectIntegrations = useMemo(() => integrations.filter((item) => item.projectId === activeProject.id), [integrations, activeProject.id]);
  const visible = useMemo(() => projectIntegrations.filter((item) => tab === "all" || (tab === "ads" && item.kind === "meta") || (tab === "tracking" && item.kind === "pixel") || (tab === "sales" && ["payt", "vega", "wiapy", "hotmart", "mundipay", "xpag"].includes(item.kind))), [projectIntegrations, tab]);
  const metaConnected = projectIntegrations.some((item) => item.kind === "meta" && item.status === "connected");
  const boundMetaProfile = metaProfiles.find((profile) => profile.id === activeProject.metaProfileId);
  const sortedAccounts = useMemo(
    () => [...adAccounts].sort((a, b) => Number(b.active) - Number(a.active) || (a.name || a.externalId).localeCompare(b.name || b.externalId, "pt-BR")),
    [adAccounts],
  );
  const activeAccountCount = adAccounts.filter((account) => account.active).length;
  const linkedAccountIds = new Set(adAccounts.map((account) => account.externalId));
  const pixelIntegration = projectIntegrations.find((item) => item.kind === "pixel");
  const configuredPixels = Array.isArray(pixelIntegration?.config?.pixels) ? pixelIntegration.config.pixels.filter(isRecord) : [];
  const webhookBase = `${import.meta.env.VITE_SUPABASE_URL || "https://seu-projeto.supabase.co"}/functions/v1/webhooks`;
  const mcpUrl = `${import.meta.env.VITE_SUPABASE_URL || "https://seu-projeto.supabase.co"}/functions/v1/mcp`;

  useEffect(() => { if (supabase) void loadMcpTokens(); }, []);
  useEffect(() => {
    let alive = true;
    setSavedProfileId("");
    setTokenProfileOpen(false);
    setSavingTokenProfile(false);
    if (isDemo) return;
    setProfilesLoading(true);
    void metaProfileRequest<{ profiles: MetaProfile[] }>({ action: "list-profiles" }).then((result) => {
      if (!alive) return;
      setMetaProfiles(result.profiles);
      const callback = takeMetaCallback();
      if (!callback) return;
      if (["connected", "existing"].includes(callback.status) && result.profiles.some((profile) => profile.id === callback.profileId)) {
        setNotice(callback.status === "existing" ? "Perfil já cadastrado. A autorização foi atualizada." : "Perfil autorizado pelo Facebook.");
        void refresh().catch(() => setNotice("Autorização salva. Atualize a página para conferir o perfil vinculado."));
      } else setNotice(callback.status === "cancelled" ? "Autorização Facebook cancelada." : callback.message ?? "Não foi possível concluir a autorização Facebook.");
    }).catch((caught) => { if (alive) setNotice(caught instanceof Error ? caught.message : "Não foi possível carregar os perfis."); }).finally(() => { if (alive) setProfilesLoading(false); });
    return () => { alive = false; };
  // Refresh is invoked only after the callback; dashboard changes reload the list.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeProject.id, isDemo]);

  async function renewMetaAuthorization() {
    if (boundMetaProfile?.authorization_method === "token") { setTokenProfileOpen(true); return; }
    setConnectingMeta(true); setNotice("");
    try {
      const result = await metaProfileRequest<{ authorizeUrl: string }>({ action: "start", projectId: activeProject.id, profileId: activeProject.metaProfileId, returnTo: "/integracoes" });
      window.location.assign(result.authorizeUrl);
    } catch (caught) { setNotice(caught instanceof Error ? caught.message : "Não foi possível abrir o Facebook."); setConnectingMeta(false); }
  }
  async function bindSavedProfile() {
    if (!savedProfileId || activeProject.metaProfileId) return;
    setConnectingMeta(true); setNotice("");
    try {
      await metaProfileRequest({ action: "bind-profile", projectId: activeProject.id, profileId: savedProfileId, accountIds: [] });
      await refresh(); setNotice("Perfil vinculado. Use Atualizar contas para escolher as contas de anúncio.");
    } catch (caught) { setNotice(caught instanceof Error ? caught.message : "Não foi possível vincular o perfil."); }
    finally { setConnectingMeta(false); }
  }
  async function loadMcpTokens() {
    const { data } = await supabase!.functions.invoke("mcp-tokens", { body: { action: "list" } }).catch(() => ({ data: null }));
    if (data?.ok) setMcpTokens(data.tokens ?? []);
  }
  async function createMcpToken() {
    if (!supabase) { setNotice("Conecte o Supabase para gerar um token."); return; }
    setMcpBusy("create"); setNotice("");
    try {
      const { data, error } = await supabase.functions.invoke("mcp-tokens", { body: { action: "create" } });
      if (error || data?.ok === false) throw new Error(data?.error ?? error?.message ?? "Não foi possível gerar o token.");
      setMcpNewToken(data.token); setMcpCopied(false);
      await loadMcpTokens();
    } catch (error) { setNotice(error instanceof Error ? error.message : "Não foi possível gerar o token."); }
    finally { setMcpBusy(""); }
  }
  async function revokeMcpToken(id: string) {
    if (!supabase) return;
    if (!window.confirm("Revogar este token? Qualquer cliente MCP conectado com ele para de funcionar.")) return;
    setMcpBusy(id); setNotice("");
    try {
      const { data, error } = await supabase.functions.invoke("mcp-tokens", { body: { action: "revoke", id } });
      if (error || data?.ok === false) throw new Error(data?.error ?? error?.message ?? "Não foi possível revogar o token.");
      if (mcpNewToken) setMcpNewToken("");
      await loadMcpTokens();
    } catch (error) { setNotice(error instanceof Error ? error.message : "Não foi possível revogar o token."); }
    finally { setMcpBusy(""); }
  }
  async function copyMcpToken() {
    try { await navigator.clipboard.writeText(mcpNewToken); setMcpCopied(true); window.setTimeout(() => setMcpCopied(false), 1400); }
    catch { setNotice("Não foi possível copiar o token. Selecione o texto manualmente."); }
  }

  async function copy(kind: string) { const url = `${webhookBase}/${kind}/${activeProject.webhookToken}`; try { await navigator.clipboard.writeText(url); setCopied(kind); window.setTimeout(() => setCopied(""), 1400); } catch { setNotice("Não foi possível copiar o endpoint. Selecione o texto manualmente."); } }
  async function testConnections() {
    if (testing) return;
    setTesting(true); setCheckingConnections(true); setNotice("");
    setCheckFeedback({ kind: "loading", title: "Verificando conexões", detail: "Consultando cada integração ativa deste dashboard." });
    try {
      const client = supabase;
      if (client) {
        // "Testar conexões" é uma verificação em massa, não um botão de reconectar —
        // varrer também as integrações que o usuário desligou de propósito reconectava
        // elas sozinhas, porque a integration-test só confere se a credencial ainda é
        // válida e sempre volta com status "connected" quando é. Reconectar uma
        // integração desligada continua possível, só que pelo fluxo explícito (abrir
        // "Configurar"/"Conectar" naquela integração específica).
        const testable = projectIntegrations.filter((item) => item.status !== "disconnected");
        const results = await Promise.all(testable.map(async (item) => {
          const result = await client.functions.invoke("integration-test", { body: { projectId: activeProject.id, kind: item.kind } }).catch((error: unknown) => ({ data: null, error }));
          return { item, ...(await validationResult(result, item.kind)) };
        }));
        const pending = results.filter((result) => !result.ok);
        setCheckFeedback({ kind: "loading", title: "Atualizando os estados", detail: "Aplicando os resultados da verificação ao painel." });
        await refresh();
        if (pending.length) {
          setCheckFeedback({ kind: "error", title: "Conexões com pendências", detail: pending.map((result) => `${integrationLabels[result.item.kind]}: ${result.message}`).join(" · ") });
          return;
        }
      }
      if (!supabase) setCheckFeedback({ kind: "error", title: "Verificação indisponível", detail: "Conecte o Supabase para validar conexões reais." });
      else setCheckFeedback({ kind: "success", title: "Conexões verificadas", detail: "As integrações ativas responderam à validação." });
    } catch (error) { setCheckFeedback({ kind: "error", title: "Verificação não concluída", detail: error instanceof Error ? error.message : "Tente novamente." }); }
    finally { setTesting(false); setCheckingConnections(false); }
  }
  async function providerAction(item: typeof integrations[number]) {
    if (item.kind === "xpag") { setProviderSetup("xpag"); setTokenDraft(""); setTokenSaved(false); setProviderFeedback(""); return; }
    if (item.status !== "connected") { setProviderSetup(item.kind); setTokenDraft(""); setTokenSaved(false); setTokenCopied(false); setNotice(""); return; }
    setTesting(true); setNotice("");
    try {
      await toggleIntegration(item.id);
      await refresh();
      setNotice(`${item.name} desconectado. O endpoint antigo não deve mais receber eventos.`);
    } catch (error) { setNotice(error instanceof Error ? error.message : `Não foi possível desconectar ${item.name}.`); }
    finally { setTesting(false); }
  }
  async function testProvider(kind: IntegrationKind) {
    if (!supabase) { setNotice("Conecte o Supabase antes de verificar uma integração real."); return; }
    setTesting(true); setNotice("");
    try {
      const result = await supabase.functions.invoke("integration-test", { body: { projectId: activeProject.id, kind } }).catch((error: unknown) => ({ data: null, error }));
      const validation = await validationResult(result, kind);
      await refresh();
      if (!validation.ok) { if (kind === "xpag") setProviderFeedback("Ainda não há venda XPag processada neste dashboard. O teste de conexão deve ser disparado na XPag; a confirmação depende da resposta recebida lá."); else setNotice(`${integrationLabels[kind]} — ${validation.message}`); return; }
      setProviderSetup(null); setNotice(`${integrationLabels[kind]} verificado: ${validation.message}`);
    } catch (error) { setNotice(error instanceof Error ? error.message : "Não foi possível verificar a integração."); }
    finally { setTesting(false); }
  }
  // Gerar já salva na hora — antes exigia um segundo clique em "Salvar", e um
  // usuário que gerava e ia direto pra "Verificar conexão" saía sem salvar nada,
  // achando que tinha ficado configurado (o teste então falhava por credencial
  // ausente, mas passava batido se ele já tivesse fechado o diálogo).
  async function generateToken() { const value = generateWebhookToken(); setTokenDraft(value); setTokenCopied(false); await saveToken(value); }
  async function copyToken() {
    try { await navigator.clipboard.writeText(tokenDraft); setTokenCopied(true); window.setTimeout(() => setTokenCopied(false), 1400); }
    catch { setNotice("Não foi possível copiar o token. Selecione o texto manualmente."); }
  }
  async function saveToken(value = tokenDraft) {
    if (!providerSetup || !value.trim()) return;
    const item = projectIntegrations.find((entry) => entry.kind === providerSetup);
    if (!item) return;
    setSavingToken(true); setNotice("");
    try {
      await setWebhookToken(item.id, value);
      setTokenSaved(true);
      setNotice(providerSetup === "hotmart"
        ? "HOTTOK salvo neste dashboard. Verifique a conexão antes de cadastrar o endpoint na Hotmart."
        : "Token salvo neste dashboard. Cole esse mesmo valor no campo de autenticação da plataforma, se ainda não colou.");
    } catch (error) { setNotice(error instanceof Error ? error.message : "Não foi possível salvar o token."); }
    finally { setSavingToken(false); }
  }
  async function saveXpagSecret() {
    if (!supabase || !tokenDraft.trim()) return;
    setSavingToken(true); setNotice("");
    try {
      const { data, error } = await supabase.functions.invoke("xpag-config", { body: { projectId: activeProject.id, secret: tokenDraft } });
      if (error || !data?.ok) throw new Error("Não foi possível salvar o segredo XPag.");
      setTokenDraft(""); setTokenSaved(true); setProviderFeedback(""); await refresh();
      setNotice("Segredo salvo. Aguardando evento assinado da XPag.");
    } catch (error) { setNotice(error instanceof Error ? error.message : "Não foi possível salvar o segredo."); }
    finally { setSavingToken(false); }
  }
  function openDomains() {
    setTrackingDomain(activeProject.trackingDomains[0] ?? "");
    setCheckoutDomain(activeProject.checkoutDomains.join(", "));
    setDomainsOpen(true);
  }
  async function saveDomains() {
    setSavingDomains(true); setNotice("");
    try { await updateProjectDomains(trackingDomain, checkoutDomain); setDomainsOpen(false); setNotice("Domínios autorizados atualizados. Reinstale o tracker se o endpoint tiver mudado."); }
    catch (error) { setNotice(error instanceof Error ? error.message : "Não foi possível salvar os domínios."); }
    finally { setSavingDomains(false); }
  }
  async function connectMeta() {
    if (!supabase) { setNotice("Conecte o Supabase antes de autorizar a Meta."); return; }
    setConnectingMeta(true); setNotice("");
    try {
      if (activeProject.metaProfileId) {
        await metaProfileRequest({ action: "reconnect", projectId: activeProject.id });
        await refresh(); setNotice("Meta Ads reativado com o perfil salvo.");
      } else await renewMetaAuthorization();
    } catch (caught) { setNotice(caught instanceof Error ? caught.message : "Não foi possível reativar. Renove a autorização pelo Facebook."); }
    finally { setConnectingMeta(false); }
  }
  async function disconnectMeta() { if (!supabase) { setNotice("Conecte o Supabase antes de desconectar a Meta."); return; } setConnectingMeta(true); try { await metaProfileRequest({ action: "disconnect", projectId: activeProject.id }); await refresh(); setNotice("Meta Ads pausado. Você poderá reconectar sem refazer a configuração."); } catch (error) { setNotice(error instanceof Error ? error.message : "Não foi possível desconectar a Meta."); } finally { setConnectingMeta(false); } }
  async function savePixel() {
    if (!supabase) { setNotice("Conecte o Supabase antes de salvar o Pixel."); return; }
    setSavingPixel(true); setNotice("");
    const { data, error } = await supabase.functions.invoke("pixel-config", { body: { projectId: activeProject.id, pixelId, name: pixelName, capiToken } });
    setSavingPixel(false);
    if (error) { setNotice(error.message); return; }
    if (data?.error) { setNotice(data.error); return; }
    setCapiToken(""); setPixelId(""); setPixelName(""); await refresh(); setNotice("Pixel + CAPI salvo com segurança.");
  }
  async function pixelAction(action: "pause" | "reconnect" | "delete", id: string) {
    if (!supabase) return;
    setTesting(true); setNotice("");
    try {
      const { data, error } = await supabase.functions.invoke("pixel-config", { body: { action, projectId: activeProject.id, pixelId: id } });
      if (error) throw error;
      if (data?.error) throw new Error(data.error);
      await refresh();
      setNotice(action === "delete" ? "Pixel excluído." : action === "pause" ? "Pixel pausado." : "Pixel reativado.");
    } catch (error) { setNotice(error instanceof Error ? error.message : "Não foi possível atualizar o Pixel."); }
    finally { setTesting(false); }
  }
  async function toggleAccount(id: string, next: boolean) {
    setAccountBusy(id); setNotice("");
    try {
      await setAdAccountActive(id, next);
      await refresh();
      setNotice(next
        ? "Conta reativada — volta a entrar no próximo Sincronizar."
        : "Conta removida da sincronização. O próximo Sincronizar ignora ela e fica mais rápido.");
    } catch (error) { setNotice(error instanceof Error ? error.message : "Não foi possível atualizar a conta."); }
    finally { setAccountBusy(""); }
  }
  function openMetaAccounts() {
    setAccountsOpen(true);
    setMetaAccountOptions(null);
    setSelectedMetaAccountIds([]);
    setMetaAccountError("");
    void refreshMetaAccountOptions();
  }
  async function refreshMetaAccountOptions() {
    if (!supabase) { setMetaAccountError("Conecte o Supabase para buscar contas do Meta."); return; }
    setFetchingMetaAccounts(true);
    setMetaAccountError("");
    setMetaAccountOptions(null);
    try {
      const { data, error } = await supabase.functions.invoke("meta-connect", { body: { action: "discover-accounts", projectId: activeProject.id } });
      if (isRecord(data) && typeof data.error === "string") throw new Error(data.error);
      if (error) throw error;
      if (!isRecord(data) || !Array.isArray(data.accounts)) throw new Error("A Meta não retornou a lista de contas.");
      const options = data.accounts.filter(isRecord).flatMap((item) => {
        if (typeof item.externalId !== "string" || !item.externalId) return [];
        return [{
          externalId: item.externalId,
          name: typeof item.name === "string" ? item.name : `Conta ${item.externalId}`,
          currency: typeof item.currency === "string" ? item.currency : "",
          timezone: typeof item.timezone === "string" ? item.timezone : "America/Sao_Paulo",
          metaActive: item.metaActive === true,
        }];
      });
      setMetaAccountOptions(options);
      setSelectedMetaAccountIds((current) => current.filter((id) => options.some((account) => account.externalId === id)));
    } catch (error) {
      setMetaAccountError(error instanceof Error ? error.message : "Não foi possível buscar as contas da Meta.");
    } finally { setFetchingMetaAccounts(false); }
  }
  async function addSelectedMetaAccounts() {
    if (!supabase || !selectedMetaAccountIds.length) return;
    setSavingMetaAccounts(true);
    setMetaAccountError("");
    try {
      const { data, error } = await supabase.functions.invoke("meta-connect", { body: { action: "add-accounts", projectId: activeProject.id, accountIds: selectedMetaAccountIds } });
      if (isRecord(data) && typeof data.error === "string") throw new Error(data.error);
      if (error) throw error;
      if (!isRecord(data) || data.ok !== true) throw new Error("Não foi possível adicionar as contas selecionadas.");
      const added = Number(data.added ?? 0);
      await refresh();
      setAccountsOpen(false);
      setNotice(added ? `${added} ${added === 1 ? "conta adicionada" : "contas adicionadas"} ao dashboard. Elas entram no próximo Sincronizar.` : "As contas selecionadas já estavam neste dashboard.");
    } catch (error) {
      setMetaAccountError(error instanceof Error ? error.message : "Não foi possível adicionar as contas selecionadas.");
    } finally { setSavingMetaAccounts(false); }
  }
  async function confirmMove() {
    if (!moving || !moveTarget) return;
    setTesting(true); setNotice("");
    try {
      await moveIntegration(moving.id, moveTarget);
      const target = projects.find((project) => project.id === moveTarget);
      setNotice(`${moving.name} migrado para ${target?.name ?? "o dashboard selecionado"}. Atualize o webhook na plataforma de origem.`);
      setMoving(null); setMoveTarget("");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Não foi possível migrar a integração.");
    } finally { setTesting(false); }
  }

  return <div className="page">
    <PageHeader eyebrow="Conectividade" title="Integrações" description="Conecte mídia, checkouts e eventos sem expor suas credenciais no navegador." actions={<><button className="button button--secondary" type="button" onClick={openDomains}><Link2 size={16}/> Domínios</button><button className="button button--secondary" type="button" onClick={() => void testConnections()} disabled={testing} aria-busy={checkingConnections}><RefreshCw size={16} className={checkingConnections ? "refresh-spinning" : undefined}/>{checkingConnections ? "Verificando…" : "Testar conexões"}</button></>} />
    <OperationFeedback value={checkFeedback} onDismiss={() => setCheckFeedback(null)} />
    <section className="integration-health"><div><i className="health-orbit"><Activity size={22}/></i><span><strong>{projectIntegrations.filter((item) => item.status === "connected").length} de {projectIntegrations.length} conexões ativas</strong><small>O status pode exigir credencial válida e/ou eventos recentes; verifique cada integração.</small></span></div><div className="health-bars">{projectIntegrations.map((item) => <i key={item.id} className={`is-${item.status}`}/>)}</div></section>
    <Toast text={notice} onDismiss={() => setNotice("")} />
    {(tab === "all" || tab === "ads") ? <section className="meta-profile-panel" aria-busy={profilesLoading || connectingMeta || savingTokenProfile}>
      <h2>Perfil Meta deste dashboard</h2>
      {activeProject.metaProfileId ? <><strong>{boundMetaProfile?.name ?? (profilesLoading ? "Carregando perfil…" : "Perfil salvo")}</strong><p>{boundMetaProfile ? metaProfileStatus(boundMetaProfile) : "Autorização armazenada no cofre"}. Para usar outro perfil, crie um novo dashboard.</p><div className="meta-profile-panel__actions"><button type="button" className="button button--secondary" disabled={connectingMeta || isDemo || savingTokenProfile || profilesLoading} onClick={() => void renewMetaAuthorization()}><RefreshCw size={16} className={connectingMeta ? "refresh-spinning" : undefined} />{connectingMeta ? "Abrindo Facebook…" : boundMetaProfile?.authorization_method === "token" ? "Renovar token do perfil" : "Renovar autorização pelo Facebook"}</button></div></> : <><p>Escolha um perfil salvo ou autorize seu perfil pelo Facebook.</p><label>Perfil salvo<select value={savedProfileId} disabled={profilesLoading || connectingMeta || isDemo} onChange={(event) => setSavedProfileId(event.target.value)}><option value="">{profilesLoading ? "Carregando perfis…" : "Selecione um perfil"}</option>{metaProfiles.map((profile) => <option key={profile.id} value={profile.id}>{profile.name} · {metaProfileStatus(profile)}</option>)}</select></label><div className="meta-profile-panel__actions"><button type="button" className="button button--primary" disabled={!savedProfileId || connectingMeta || isDemo} onClick={() => void bindSavedProfile()}>{connectingMeta ? <RefreshCw size={16} className="refresh-spinning" /> : <Link2 size={16} />} Usar perfil salvo</button><button type="button" className="button button--secondary" disabled={connectingMeta || isDemo || savingTokenProfile || profilesLoading} onClick={() => void renewMetaAuthorization()}><Facebook size={16} /> Conectar perfil pelo Facebook</button></div></>}
      {activeProject.metaProfileId && !boundMetaProfile ? null : <button type="button" className="ghost-button" disabled={connectingMeta || savingTokenProfile || isDemo} onClick={() => setTokenProfileOpen(true)}>{activeProject.metaProfileId ? "Renovar com token de acesso" : "Cadastrar perfil por token"}</button>}
      {tokenProfileOpen ? <MetaTokenProfileForm key={activeProject.id} profile={boundMetaProfile} onBusy={setSavingTokenProfile} onCancel={() => setTokenProfileOpen(false)} onSaved={(profile, existing) => { setMetaProfiles((current) => [...current.filter((item) => item.id !== profile.id), profile]); setSavedProfileId(profile.id); setTokenProfileOpen(false); setNotice(activeProject.metaProfileId ? "Token atualizado. As contas selecionadas foram preservadas." : existing ? "Perfil já cadastrado. Selecione Usar perfil salvo para vinculá-lo." : "Perfil salvo. Selecione Usar perfil salvo para vinculá-lo."); }} /> : null}
    </section> : null}
    <div className="level-tabs level-tabs--compact">{[["all", "Todas"], ["ads", "Anúncios"], ["sales", "Webhooks"], ["tracking", "Pixel + CAPI"]].map(([key, label]) => <button key={key} type="button" className={tab === key ? "is-active" : ""} onClick={() => setTab(key as typeof tab)}>{label}</button>)}</div>
    <section className="integration-grid">{visible.map((item) => {
      const meta = providerMeta[item.kind]; const style = { "--integration-accent": meta.accent } as CSSProperties;
      const action = item.kind === "meta" ? (item.status === "connected" ? disconnectMeta : connectMeta) : item.kind === "pixel" ? () => { setPixelOpen(true); setPixelId(""); setCapiToken(""); } : () => providerAction(item);
      const label = item.kind === "meta" ? (item.status === "connected" ? "Desconectar" : connectingMeta ? "Abrindo Meta…" : "Conectar Meta") : item.kind === "pixel" ? (item.status === "connected" ? "Gerenciar pixels" : "Configurar Pixel") : item.kind === "xpag" ? "Configurar" : item.status === "connected" ? "Desconectar" : "Configurar";
      return <article className="integration-card" key={item.id} style={style}><div className="integration-card__top"><i>{item.kind === "meta" ? <Facebook size={23}/> : item.kind === "pixel" ? <Braces size={23}/> : meta.short}</i><span className={`connection-badge is-${item.status}`}><CircleDot size={11}/>{item.status === "connected" ? "Conectado" : item.kind === "mundipay" && item.status === "attention" && !item.lastEventAt ? "Aguardando webhook" : item.status === "attention" ? "Atenção" : "Desconectado"}</span></div><span className="eyebrow">{meta.category}</span><h2>{item.name}</h2><p>{item.kind === "meta" && item.status !== "connected" ? "Autorize uma vez; contas e campanhas são descobertas automaticamente." : item.kind === "mundipay" && !item.lastEventAt ? "Copie a URL, cadastre o Postback e envie um teste." : item.detail}</p><div className="integration-card__event"><small>Último evento</small><strong>{item.lastEventAt ? new Date(item.lastEventAt).toLocaleString("pt-BR", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) : "Nenhum evento"}</strong></div>{["payt", "vega", "wiapy", "hotmart", "mundipay"].includes(item.kind) ? <button className="webhook-copy" type="button" onClick={() => void copy(item.kind)}><Webhook size={14}/><span>{copied === item.kind ? "Endpoint copiado" : "Copiar endpoint"}</span>{copied === item.kind ? <Check size={14}/> : <Clipboard size={14}/>}</button> : null}<footer><div className="integration-actions"><button type="button" onClick={() => void action()} disabled={connectingMeta && item.kind === "meta"}>{item.status === "connected" ? <Unplug size={15}/> : <Link2 size={15}/>} {label}</button><button type="button" className="integration-move-button" onClick={() => { setMoving({ id: item.id, name: item.name, kind: item.kind }); setMoveTarget(""); }} disabled={projects.length < 2}><ArrowRightLeft size={14}/> Mover</button></div><button type="button" className="icon-button" aria-label={`Abrir ${item.name}`} onClick={() => { if (item.kind === "pixel") setPixelOpen(true); else if (item.kind === "mundipay") setProviderSetup("mundipay"); }}><ChevronRight size={17}/></button></footer></article>;
    })}</section>
    {metaConnected ? <section className="account-manager">
      <header className="account-manager__header"><Facebook size={18}/><span><strong>Contas de anúncio no sync</strong><small>{activeAccountCount} de {adAccounts.length} contas entram no “Sincronizar”. Desligue as que você não usa para a atualização ficar mais rápida.</small></span><button className="button button--secondary account-manager__add" type="button" onClick={openMetaAccounts} disabled={isDemo || fetchingMetaAccounts} aria-busy={fetchingMetaAccounts}><RefreshCw size={14} className={fetchingMetaAccounts ? "refresh-spinning" : undefined}/>{fetchingMetaAccounts ? "Buscando contas…" : "Atualizar contas"}</button></header>
      {sortedAccounts.length ? <ul>{sortedAccounts.map((account) => {
        const isDefault = activeProject.defaultAdAccountId === account.id;
        const lockLast = account.active && activeAccountCount === 1;
        return <li key={account.id} className={account.active ? "" : "is-off"}>
          <div><strong>{account.name || account.externalId}</strong><small>act_{account.externalId}{isDefault ? " · conta padrão" : ""} · {account.lastSyncAt ? `sync ${new Date(account.lastSyncAt).toLocaleString("pt-BR", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })}` : "nunca sincronizada"}</small></div>
          <button type="button" className={account.active ? "account-toggle is-on" : "account-toggle"} onClick={() => void toggleAccount(account.id, !account.active)} disabled={isDemo || accountBusy === account.id || lockLast} title={lockLast ? "Mantenha ao menos uma conta ativa" : undefined}>
            {accountBusy === account.id ? "Salvando…" : account.active ? <><Check size={13}/> No sync</> : "Ignorada"}
          </button>
        </li>;
      })}</ul> : <div className="account-picker-empty">Nenhuma conta de anúncio foi adicionada a este dashboard ainda. Use “Atualizar contas” para buscar as contas disponíveis no Meta.</div>}
      {isDemo ? <p className="account-manager__note">Conecte o Supabase para editar as contas.</p> : null}
    </section> : null}
    {accountsOpen ? <div className="dialog-backdrop" role="presentation"><section className="integration-dialog meta-account-dialog" role="dialog" aria-modal="true" aria-labelledby="meta-accounts-title" onClick={(event) => event.stopPropagation()}><button className="dialog-close" type="button" aria-label="Fechar" onClick={() => setAccountsOpen(false)}><X size={17}/></button><span className="eyebrow">{activeProject.name}</span><h2 id="meta-accounts-title">Contas disponíveis no Meta</h2><p>Marque as contas que quer adicionar a este dashboard. Só as selecionadas entram no próximo “Sincronizar”.</p><div className="meta-account-dialog__toolbar"><small>{metaAccountOptions ? `${metaAccountOptions.length} ${metaAccountOptions.length === 1 ? "conta encontrada" : "contas encontradas"}` : fetchingMetaAccounts ? "Consultando as contas acessíveis pelo perfil conectado…" : "Atualize para buscar as contas acessíveis pelo perfil conectado."}</small><button className="ghost-button" type="button" onClick={() => void refreshMetaAccountOptions()} disabled={fetchingMetaAccounts || savingMetaAccounts} aria-busy={fetchingMetaAccounts}><RefreshCw size={13} className={fetchingMetaAccounts ? "refresh-spinning" : undefined}/>{fetchingMetaAccounts ? "Buscando…" : "Atualizar lista"}</button></div>{fetchingMetaAccounts ? <div className="account-picker-empty" role="status"><RefreshCw size={14} className="refresh-spinning"/> Buscando contas no Meta…</div> : metaAccountError ? <div className="meta-account-error" role="alert">{metaAccountError}</div> : metaAccountOptions?.length ? <div className="account-picker meta-account-list">{metaAccountOptions.map((account) => { const existing = adAccounts.find((item) => item.externalId === account.externalId); const alreadyAdded = Boolean(existing); const selected = selectedMetaAccountIds.includes(account.externalId); return <label key={account.externalId} className={`${selected ? "is-selected" : ""}${alreadyAdded ? " is-linked" : ""}`}><input type="checkbox" checked={alreadyAdded || selected} disabled={alreadyAdded || savingMetaAccounts} onChange={() => setSelectedMetaAccountIds((current) => selected ? current.filter((id) => id !== account.externalId) : [...current, account.externalId])}/><span><strong>{account.name}</strong><small>act_{account.externalId} · {account.currency} · {alreadyAdded ? `Já adicionada ao Dash · ${existing?.active ? "No sync" : "Ignorada"}` : account.metaActive ? "Ativa no Meta" : "Desativada no Meta"}</small></span>{alreadyAdded || selected ? <Check size={15}/> : null}</label>; })}</div> : <div className="account-picker-empty">A Meta não retornou contas acessíveis para o perfil conectado.</div>}{metaAccountError ? null : metaAccountOptions?.length && !metaAccountOptions.some((account) => !linkedAccountIds.has(account.externalId)) ? <p className="meta-account-dialog__note">Todas as contas encontradas já estão adicionadas a este dashboard.</p> : null}{metaAccountError ? null : metaAccountOptions?.some((account) => !account.metaActive && !linkedAccountIds.has(account.externalId)) ? <p className="meta-account-dialog__note">Contas desativadas no Meta também podem ser adicionadas; elas entram como “Ignoradas” até você ativá-las na lista.</p> : null}<div className="dialog-actions"><button className="ghost-button" type="button" onClick={() => setAccountsOpen(false)} disabled={savingMetaAccounts}>Fechar</button><button className="button" type="button" onClick={() => void addSelectedMetaAccounts()} disabled={!selectedMetaAccountIds.length || fetchingMetaAccounts || savingMetaAccounts}>{savingMetaAccounts ? "Adicionando…" : `Adicionar ${selectedMetaAccountIds.length || "selecionadas"}`}</button></div></section></div> : null}
    <section className="security-panel"><div><ShieldCheck size={23}/><span><strong>Credenciais protegidas</strong><small>Tokens são lidos apenas pelas Edge Functions e não fazem parte do bundle público.</small></span></div><div className="security-items"><span><KeyRound size={14}/> Cofre criptografado</span><span><Database size={14}/> RLS por dashboard</span><span><AlertTriangle size={14}/> Alertas de falha</span></div></section>
    <section className="account-manager">
      <header><KeyRound size={18}/><span><strong>Claude Code / MCP</strong><small>Conecte o Claude Code, o Codex ou qualquer cliente MCP direto aos seus dashboards — sem chave de LLM: quem "pensa" é a assinatura de IA que você já paga, a gente só serve os dados.</small></span></header>
      {mcpNewToken ? <div className="webhook-token-setup">
        <p><strong>Copie agora — esse token não aparece de novo depois de fechar.</strong> Use como o valor do cabeçalho <code>Authorization: Bearer</code> ao adicionar o TrackVendas como servidor MCP.</p>
        <div className="webhook-token-row">
          <input value={mcpNewToken} readOnly spellCheck={false} />
          <button type="button" className="ghost-button" onClick={() => void copyMcpToken()}><Clipboard size={13}/> {mcpCopied ? "Copiado" : "Copiar"}</button>
        </div>
        <small className="field-hint">Endpoint: <code>{mcpUrl}</code>. Exemplo (Claude Code): <code>claude mcp add --transport http trackvendas {mcpUrl} --header &quot;Authorization: Bearer {mcpNewToken}&quot;</code> — os parâmetros exatos podem variar por versão, confira com <code>claude mcp add --help</code>.</small>
      </div> : null}
      {mcpTokens.length ? <ul>{mcpTokens.map((token) => <li key={token.id}>
        <div><strong>{token.label}</strong><small>criado {new Date(token.created_at).toLocaleDateString("pt-BR")}{token.last_used_at ? ` · usado ${new Date(token.last_used_at).toLocaleString("pt-BR", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })}` : " · nunca usado"}</small></div>
        <button type="button" className="account-toggle" onClick={() => void revokeMcpToken(token.id)} disabled={mcpBusy === token.id}>{mcpBusy === token.id ? "Revogando…" : "Revogar"}</button>
      </li>)}</ul> : <p className="account-manager__note">Nenhum token gerado ainda.</p>}
      <button type="button" className="button button--secondary" onClick={() => void createMcpToken()} disabled={mcpBusy === "create" || isDemo} style={{ marginTop: 12 }}><RefreshCw size={14} /> {mcpBusy === "create" ? "Gerando…" : "Gerar novo token"}</button>
      {isDemo ? <p className="account-manager__note">Conecte o Supabase para gerar tokens.</p> : null}
    </section>
    {providerSetup ?<div className="dialog-backdrop" role="presentation"><section className="integration-dialog" role="dialog" aria-modal="true" aria-labelledby="provider-title" onClick={(event) => event.stopPropagation()}><button className="dialog-close" type="button" aria-label="Fechar" onClick={() => setProviderSetup(null)}><X size={17}/></button><span className="eyebrow">Webhook de vendas</span><h2 id="provider-title">Configurar {integrationLabels[providerSetup]}</h2><p>Copie o endpoint abaixo e cadastre-o na plataforma de origem. O status não será marcado como conectado só por clicar: ele depende de um teste real ou do primeiro evento recebido.</p><code className="integration-endpoint">{webhookBase}/{providerSetup}/{activeProject.webhookToken}</code><button className="webhook-copy" type="button" onClick={() => void copy(providerSetup)}><Clipboard size={14}/><span>{copied === providerSetup ? "Endpoint copiado" : "Copiar endpoint"}</span>{copied === providerSetup ? <Check size={14}/> : null}</button>
      {providerSetup === "xpag" ? <div className="webhook-token-setup">
        <span className="eyebrow">Configuração na XPag</span>
        <p>Na XPag, crie o webhook para o link escolhido e copie o segredo de assinatura para este campo.</p>
        {projectIntegrations.find((item) => item.kind === "xpag")?.config?.xpag_signature_configured ? <p className="webhook-token-status"><Check size={13}/> Segredo salvo neste dashboard. O campo fica vazio por segurança; preencha apenas para trocar o segredo.</p> : <p className="webhook-token-status webhook-token-status--pending"><AlertTriangle size={13}/> Segredo ainda não cadastrado.</p>}
        <label>Segredo de assinatura<input type="password" value={tokenDraft} onChange={(event) => { setTokenDraft(event.target.value); setTokenSaved(false); }} autoComplete="off" placeholder="Segredo fornecido pela XPag" /></label>
        <button type="button" className="button button--secondary" onClick={() => void saveXpagSecret()} disabled={!tokenDraft.trim() || savingToken}>{savingToken ? "Salvando…" : tokenSaved ? "Segredo salvo ✓" : "Salvar segredo"}</button>
        <div className="move-warning"><AlertTriangle size={15}/><span>O endpoint é individual deste dashboard. Compartilhe-o somente na configuração do checkout XPag.</span></div>
        {providerFeedback ? <p role="status" className="webhook-token-status webhook-token-status--pending">{providerFeedback}</p> : <p className="webhook-token-status webhook-token-status--pending">Aguardando a primeira venda processada para confirmar a integração.</p>}
        <small className="field-hint">O vínculo com anúncios e o país da venda dependem dos dados enviados pelo checkout. Não é necessário gerar uma chave de API nesta tela.</small>
      </div> : providerSetup === "mundipay" ? <div className="webhook-token-setup">
        <span className="eyebrow">Configuração na MundiPay</span>
        <p>Abra <strong>Integrações → Webhooks → Webhook genérico</strong>. Selecione o produto e os eventos <strong>Aguardando pagamento</strong>, <strong>Pago</strong>, <strong>Reembolsado</strong>, <strong>Não autorizado</strong> e <strong>Chargeback</strong>. Use abandono e início de checkout somente se quiser acompanhar esses eventos no histórico.</p>
        <div className="move-warning"><AlertTriangle size={15}/><span>Esta URL é a credencial temporária do webhook. Não a publique nem compartilhe fora da configuração da MundiPay. Quando houver contrato de assinatura, adicionaremos uma segunda verificação no servidor.</span></div>
        <p>Salve e use <strong>Testar</strong> na MundiPay. Depois volte aqui e clique em <strong>Verificar conexão</strong>.</p>
      </div> : providerSetup === "hotmart" ? <div className="webhook-token-setup">
        <span className="eyebrow">HOTTOK da Hotmart</span>
        <p>Na Hotmart, abra <strong>Ferramentas → Webhook (API e notificações) → Autenticação</strong> e copie o HOTTOK da sua conta. Cole-o aqui. A Hotmart envia esse token no cabeçalho <code>X-HOTMART-HOTTOK</code>; ele é fornecido pela Hotmart, então não gere um token nesta tela.</p>
        {projectIntegrations.find((item) => item.kind === providerSetup)?.config?.auth_hash
          ? <p className="webhook-token-status"><Check size={13}/> HOTTOK salvo neste dashboard. Se a chave da Hotmart mudar, cole a nova aqui para substituir.</p>
          : <p className="webhook-token-status webhook-token-status--pending"><AlertTriangle size={13}/> HOTTOK ainda não salvo — os webhooks serão recusados até configurá-lo.</p>}
        <div className="webhook-token-row">
          <input value={tokenDraft} onChange={(event) => { setTokenDraft(event.target.value); setTokenSaved(false); }} placeholder="Cole o HOTTOK copiado da Hotmart" spellCheck={false} />
        </div>
        <button type="button" className="button button--secondary" onClick={() => void saveToken()} disabled={!tokenDraft.trim() || savingToken}>{savingToken ? "Salvando…" : tokenSaved ? "HOTTOK salvo ✓" : "Salvar HOTTOK neste dashboard"}</button>
        <small className="field-hint">O HOTTOK fica guardado somente como hash. Depois de salvar, clique em <strong>Verificar conexão</strong> antes de cadastrar o endpoint na Hotmart; isso ativa a integração para receber eventos.</small>
        <p>Na configuração do webhook, escolha a versão <strong>2.0.0</strong> e envie os eventos de compra aprovados/concluídos, cancelados, reembolsados, chargebacks, expirados e pendentes. Use o endpoint acima como URL de envio.</p>
      </div> : authenticatedProviders.has(providerSetup) ? <div className="webhook-token-setup">
        <span className="eyebrow">Token de autenticação</span>
        <p>{integrationLabels[providerSetup]} exige um token no cabeçalho de cada webhook. Clique em "Gerar" (já salva sozinho neste dashboard) e cole o valor no campo de token lá na plataforma. Se preferir colar um token que já existe, cole aqui e clique em "Salvar".</p>
        {projectIntegrations.find((item) => item.kind === providerSetup)?.config?.auth_hash
          ? <p className="webhook-token-status"><Check size={13}/> Já tem um token configurado neste dashboard. Gerar um novo substitui o antigo.</p>
          : <p className="webhook-token-status webhook-token-status--pending"><AlertTriangle size={13}/> Nenhum token configurado ainda — os webhooks vão ser recusados até você salvar um.</p>}
        <div className="webhook-token-row">
          <input value={tokenDraft} onChange={(event) => { setTokenDraft(event.target.value); setTokenSaved(false); }} placeholder="Cole um token existente ou gere um novo" spellCheck={false} />
          <button type="button" className="ghost-button" onClick={() => void generateToken()} disabled={savingToken}><RefreshCw size={13}/> Gerar</button>
        </div>
        {tokenDraft ? <button type="button" className="webhook-copy" onClick={() => void copyToken()}><Clipboard size={14}/><span>{tokenCopied ? "Token copiado" : "Copiar token"}</span>{tokenCopied ? <Check size={14}/> : null}</button> : null}
        <button type="button" className="button button--secondary" onClick={() => void saveToken()} disabled={!tokenDraft.trim() || savingToken}>{savingToken ? "Salvando…" : tokenSaved ? "Token salvo ✓" : "Salvar token neste dashboard"}</button>
        <small className="field-hint">Cole exatamente esse valor no campo de token/autenticação do webhook lá na {integrationLabels[providerSetup]}. Depois de salvo aqui, ele fica guardado só como hash — não tem como ver de novo nesta tela, então copie antes de sair.</small>
      </div> : <div className="move-warning"><AlertTriangle size={15}/><span>Essa plataforma não exige token de autenticação — o endpoint acima já é suficiente.</span></div>}
      <div className="dialog-actions"><button className="ghost-button" type="button" onClick={() => setProviderSetup(null)}>Fechar</button><button className="button" type="button" onClick={() => void testProvider(providerSetup)} disabled={testing}>{testing ? "Verificando…" : "Verificar conexão"}</button></div></section></div> : null}
    {domainsOpen ? <div className="dialog-backdrop" role="presentation"><section className="integration-dialog" role="dialog" aria-modal="true" aria-labelledby="domains-title" onClick={(event) => event.stopPropagation()}><button className="dialog-close" type="button" aria-label="Fechar" onClick={() => setDomainsOpen(false)}><X size={17}/></button><span className="eyebrow">Segurança do tracker</span><h2 id="domains-title">Domínios autorizados</h2><p>Informe apenas hostnames, sem caminhos ou parâmetros. Você pode separar vários domínios de checkout por vírgula.</p><label>Domínio da página de venda<input value={trackingDomain} onChange={(event) => setTrackingDomain(event.target.value)} placeholder="www.seusite.com" /></label><label>Domínios do checkout<input value={checkoutDomain} onChange={(event) => setCheckoutDomain(event.target.value)} placeholder="checkout.payt.com.br, payt.site" /></label><div className="dialog-actions"><button className="ghost-button" type="button" onClick={() => setDomainsOpen(false)}>Cancelar</button><button className="button" type="button" onClick={() => void saveDomains()} disabled={savingDomains}>{savingDomains ? "Salvando…" : "Salvar domínios"}</button></div></section></div> : null}
    {pixelOpen ? <div className="dialog-backdrop" role="presentation"><section className="integration-dialog pixel-manager" role="dialog" aria-modal="true" aria-labelledby="pixel-title" onClick={(event) => event.stopPropagation()}><button className="dialog-close" type="button" aria-label="Fechar" onClick={() => setPixelOpen(false)}><X size={17}/></button><span className="eyebrow">Rastreamento server-side</span><h2 id="pixel-title">Pixels + CAPI</h2><p>Adicione pixels de teste ou produção. Cada token fica protegido no cofre e os eventos são enviados apenas aos pixels ativos.</p>{configuredPixels.length ? <div className="pixel-list">{configuredPixels.map((pixel) => { const id = String(pixel.id); const active = pixel.status !== "paused"; return <div className="pixel-row" key={id}><span><strong>{String(pixel.name || `Pixel ${id}`)}</strong><small>ID {id} · {active ? "Ativo" : "Pausado"}</small></span><div><button type="button" className="ghost-button" onClick={() => void pixelAction(active ? "pause" : "reconnect", id)} disabled={testing}>{active ? "Pausar" : "Ativar"}</button><button type="button" className="icon-button" aria-label={`Excluir Pixel ${id}`} onClick={() => void pixelAction("delete", id)} disabled={testing}><X size={15}/></button></div></div>; })}</div> : <div className="account-picker-empty">Nenhum pixel cadastrado neste dashboard.</div>}<div className="pixel-form"><span className="eyebrow">Adicionar ou atualizar</span><label>Nome do pixel<input value={pixelName} onChange={(event) => setPixelName(event.target.value)} placeholder="Ex.: Pixel teste 01" /></label><label>Pixel ID<input inputMode="numeric" value={pixelId} onChange={(event) => setPixelId(event.target.value.replace(/\D/g, ""))} placeholder="Ex.: 123456789012345" /></label><label>Token da Conversions API<input type="password" value={capiToken} onChange={(event) => setCapiToken(event.target.value)} placeholder="Cole aqui o token gerado pela Meta" /></label><button className="button" type="button" onClick={() => void savePixel()} disabled={savingPixel || !pixelId || !capiToken}>{savingPixel ? "Salvando…" : "Salvar pixel"}</button></div></section></div> : null}
    {moving ? <div className="dialog-backdrop" role="presentation"><section className="integration-dialog integration-dialog--move" role="dialog" aria-modal="true" aria-labelledby="move-title"><button className="dialog-close" type="button" aria-label="Fechar" onClick={() => setMoving(null)}><X size={17}/></button><span className="eyebrow">Organização por operação</span><h2 id="move-title">Mover {moving.name}</h2><p>A conexão e o histórico de pedidos serão transferidos para outro dashboard. Para webhooks já ativos, copie o novo endpoint e atualize-o na plataforma.</p><label>Dashboard de destino<select value={moveTarget} onChange={(event) => setMoveTarget(event.target.value)}><option value="">Selecione um dashboard</option>{projects.filter((project) => project.id !== activeProject.id).map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}</select></label><div className="move-warning"><AlertTriangle size={15}/><span>{moving.kind === "mundipay" ? "O destino precisa estar sem eventos e sem configuração MundiPay." : "O destino precisa estar desconectado para evitar sobrescrever outra configuração."}</span></div><div className="dialog-actions"><button className="ghost-button" type="button" onClick={() => setMoving(null)}>Cancelar</button><button className="button" type="button" onClick={() => void confirmMove()} disabled={!moveTarget || testing}>{testing ? "Migrando…" : "Confirmar migração"}</button></div></section></div> : null}
  </div>;
}
