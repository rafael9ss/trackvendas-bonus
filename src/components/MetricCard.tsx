import { ArrowDownRight, ArrowUpRight } from "lucide-react";
import type { ReactNode } from "react";

export function MetricCard({ label, value, change, icon, tone = "default", featured = false, signed }: { label: string; value: string; change?: number; icon?: ReactNode; tone?: "default" | "positive" | "negative"; featured?: boolean; signed?: number | null }) {
  // "signed" é o número cru por trás do valor formatado (lucro, margem, ROI...).
  // Colore o texto de verde/vermelho pelo sinal real, sem mexer no tom do card
  // (que já controla a borda/fundo de outros cards que nunca ficam negativos).
  const signClass = signed === undefined || signed === null || signed === 0 ? "" : signed > 0 ? "is-positive-value" : "is-negative-value";
  return (
    <article className={`metric-card metric-card--${tone} ${featured ? "metric-card--featured" : ""}`}>
      <div className="metric-card__label">{icon}<span>{label}</span></div>
      <strong className={signClass}>{value}</strong>
      {change === undefined ? <small>Período selecionado</small> : (
        <small className={change >= 0 ? "trend trend--up" : "trend trend--down"}>
          {change >= 0 ? <ArrowUpRight size={13} /> : <ArrowDownRight size={13} />}{Math.abs(change).toLocaleString("pt-BR", { maximumFractionDigits: 1 })}% <span>vs. período anterior</span>
        </small>
      )}
    </article>
  );
}
