import { Activity, BarChart3 } from "lucide-react";

export function Brand({ compact = false }: { compact?: boolean }) {
  return (
    <div className={`brand ${compact ? "brand--compact" : ""}`} aria-label="TrackVendas">
      <div className="brand__mark"><BarChart3 size={22} /><Activity className="brand__pulse" size={14} /></div>
      {compact ? null : <div><strong>Track</strong><span>Vendas</span></div>}
    </div>
  );
}
