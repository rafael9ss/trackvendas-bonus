import { useState } from "react";
import { BarChart3, Blocks, Braces, ChevronDown, CircleGauge, ClipboardList, LogOut, Plus, Radar, Settings2, Webhook } from "lucide-react";
import { NavLink, useNavigate } from "react-router-dom";
import { Brand } from "./Brand";
import { DashboardSettings } from "./DashboardSettings";
import { useTrackVendas } from "../store/TrackVendasContext";
import { supabase } from "../lib/supabase";

const links = [
  { to: "/resumo", label: "Resumo", icon: CircleGauge },
  { to: "/meta", label: "Meta Ads", icon: BarChart3 },
  { to: "/utms", label: "UTMs", icon: Braces },
  { to: "/integracoes", label: "Integrações", icon: Webhook },
  { to: "/eventos", label: "Eventos", icon: ClipboardList },
] as const;

export function Sidebar() {
  const navigate = useNavigate();
  const { projects, activeProject, setActiveProjectId } = useTrackVendas();
  const [projectMenuOpen, setProjectMenuOpen] = useState(false);

  async function logout() {
    if (supabase) await supabase.auth.signOut();
    navigate("/login", { replace: true });
  }
  return (
    <aside className="sidebar">
      <div className="sidebar__brand"><Brand compact /></div>
      <div className="sidebar__group sidebar__group--projects">
        <span className="sidebar__eyebrow">Dashboards</span>
        <button className="project-switcher" type="button" onClick={() => setProjectMenuOpen((open) => !open)} aria-expanded={projectMenuOpen}>
          <span className="project-switcher__avatar">{activeProject.name.slice(0, 2).toUpperCase()}</span>
          <span className="project-switcher__copy"><strong>{activeProject.name}</strong><small>Operação ativa</small></span>
          <ChevronDown size={15} />
        </button>
        {projectMenuOpen ? <div className="project-menu">
          {projects.map((project) => (
            <button key={project.id} type="button" className={project.id === activeProject.id ? "is-active" : ""} onClick={() => setActiveProjectId(project.id)}>
              <Radar size={14} /> {project.name}
            </button>
          ))}
          <button type="button" onClick={() => navigate("/onboarding")}><Plus size={14} /> Novo dashboard</button>
          <DashboardSettings key={activeProject.id} />
        </div> : null}
      </div>
      <nav className="sidebar__nav">
        {links.map(({ to, label, icon: Icon }) => (
          <NavLink key={to} to={to} aria-label={label} className={({ isActive }) => isActive ? "is-active" : ""}>
            <Icon size={19} /><span>{label}</span>
          </NavLink>
        ))}
      </nav>
      <div className="sidebar__bottom">
        <button type="button"><Blocks size={18} /><span>Produtos</span></button>
        <button type="button"><Settings2 size={18} /><span>Configurações</span></button>
        <button type="button" onClick={() => void logout()}><LogOut size={18} /><span>Sair</span></button>
      </div>
    </aside>
  );
}
