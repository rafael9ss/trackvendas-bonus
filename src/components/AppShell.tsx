import { useEffect, useState } from "react";
import { Bell, ChevronDown, ChevronRight, DatabaseZap, HelpCircle, LogOut, Plus, Radar, Search, Type } from "lucide-react";
import { Navigate, Outlet, useLocation, useNavigate } from "react-router-dom";
import { Sidebar } from "./Sidebar";
import { DashboardSettings } from "./DashboardSettings";
import { Toast } from "./Toast";
import { useTrackVendas } from "../store/TrackVendasContext";
import { supabase } from "../lib/supabase";

const labels: Record<string, string> = { resumo: "Resumo", meta: "Meta Ads", utms: "Relatório de UTMs", integracoes: "Integrações", eventos: "Eventos" };

export function AppShell() {
  const location = useLocation();
  const navigate = useNavigate();
  const page = labels[location.pathname.split("/")[1]] ?? "Dashboard";
  const { activeProject, isDemo, isLoading, workspaceError, projects, setActiveProjectId, refresh } = useTrackVendas();
  const [notice, setNotice] = useState("");
  // Some do menu lateral: abaixo de 1200px o seletor de dashboard do menu
  // desaparece (só ícones), então esse fica sendo o único jeito de trocar.
  const [projectMenuOpenPath, setProjectMenuOpenPath] = useState<string | null>(null);
  const projectMenuOpen = projectMenuOpenPath === location.pathname;
  const [density, setDensity] = useState<"comfortable" | "compact">(() => {
    try { return localStorage.getItem("trackvendas:density") === "compact" ? "compact" : "comfortable"; } catch { return "comfortable"; }
  });
  useEffect(() => {
    const root = document.documentElement;
    if (density === "compact") root.dataset.density = "compact";
    else delete root.dataset.density;
    try { localStorage.setItem("trackvendas:density", density); } catch { /* modo privado */ }
  }, [density]);
  const [email, setEmail] = useState("demonstração");
  useEffect(() => {
    void supabase?.auth.getSession().then(({ data }) => { if (data.session?.user.email) setEmail(data.session.user.email); });
  }, []);
  function toggleDensity() {
    setDensity((current) => (current === "compact" ? "comfortable" : "compact"));
    setNotice(density === "compact" ? "Modo Conforto: letras e linhas maiores." : "Modo Compacto: mais linhas na tela.");
  }
  function focusSearch() {
    const input = document.querySelector<HTMLInputElement>(".search-field input");
    if (input) { input.focus(); input.scrollIntoView({ block: "center" }); }
    else setNotice("A busca fica disponível nas tabelas desta seção.");
  }
  async function logout() {
    if (supabase) await supabase.auth.signOut();
    navigate("/login", { replace: true });
  }
  if (isLoading) return <div className="route-loading" role="status">Carregando dados do workspace…</div>;
  if (workspaceError) return <div className="route-loading route-loading--error" role="alert"><p>Não foi possível carregar os dados deste workspace.</p><small>{workspaceError}</small><button className="button button--primary" type="button" onClick={() => void refresh()}>Tentar novamente</button></div>;
  if (!isDemo && projects.length === 0 && location.pathname !== "/onboarding") return <Navigate to="/onboarding" replace />;
  return (
    <div className="app-shell">
      <Sidebar />
      <main className="app-main">
        <header className="topbar">
          <div className="topbar__crumbs"><span>Dashboard</span><ChevronRight size={13} /><strong>{activeProject.name}</strong><ChevronRight size={13} /><span>{page}</span></div>
          <div className="topbar-project-switch">
            <button type="button" onClick={() => setProjectMenuOpenPath((path) => path === location.pathname ? null : location.pathname)} aria-label={`Trocar dashboard, atual: ${activeProject.name}`} aria-expanded={projectMenuOpen}>
              <span className="project-switcher__avatar">{activeProject.name.slice(0, 2).toUpperCase()}</span>
              <strong>{activeProject.name}</strong>
              <ChevronDown size={15} />
            </button>
            {projectMenuOpen ? <div className="project-menu topbar-project-switch__menu" role="menu">
              {projects.map((project) => (
                <button key={project.id} type="button" className={project.id === activeProject.id ? "is-active" : ""} onClick={() => { setActiveProjectId(project.id); setProjectMenuOpenPath(null); }}>
                  <Radar size={14} /> {project.name}
                </button>
              ))}
              <button type="button" onClick={() => { setProjectMenuOpenPath(null); navigate("/onboarding"); }}><Plus size={14} /> Novo dashboard</button>
              <DashboardSettings key={activeProject.id} />
            </div> : null}
          </div>
          <div className="topbar__actions">
            {isDemo ? <span className="demo-chip"><DatabaseZap size={14} /> Dados de demonstração</span> : null}
            <button type="button" aria-label={density === "compact" ? "Ativar modo Conforto" : "Ativar modo Compacto"} aria-pressed={density === "compact"} title={density === "compact" ? "Modo Compacto ativo — clique para Conforto" : "Modo Conforto ativo — clique para Compacto"} onClick={toggleDensity}><Type size={18} /></button>
            <button type="button" aria-label="Pesquisar" onClick={focusSearch}><Search size={18} /></button>
            <button type="button" aria-label="Ajuda" onClick={() => setNotice("Use o menu lateral para navegar. Os filtros e colunas podem ser ajustados em cada relatório.")}><HelpCircle size={18} /></button>
            <button type="button" aria-label="Notificações" className="notification" onClick={() => setNotice("Nenhuma notificação nova.")}><Bell size={18} /><i /></button>
            <button type="button" className="topbar__logout" aria-label="Sair da conta" title="Sair" onClick={() => void logout()}><LogOut size={18} /></button>
            <div className="user-chip" title={email}><span>{email.slice(0, 2).toUpperCase()}</span><div><strong>{email.split("@")[0]}</strong><small>Administrador</small></div></div>
          </div>
        </header>
        <Toast text={notice} tone="info" onDismiss={() => setNotice("")} className="toast--shell" />
        <div className="page-enter" key={location.pathname}><Outlet /></div>
      </main>
    </div>
  );
}
