import { useId, useMemo, useState } from "react";
import { Globe2 } from "lucide-react";
import type { Order } from "../types";
import { salesMarkerRadius, summarizeSalesCountries } from "../lib/salesCountries";
import world from "../data/worldMap.json";
import "./SalesWorldMap.css";

const locations = world.locations as Record<string, number[]>;
const number = (value: number) => value.toLocaleString("pt-BR");
const salesLabel = (count: number) => `${number(count)} ${count === 1 ? "venda" : "vendas"}`;

export function SalesWorldMap({ orders, isDemo = false }: { orders: readonly Order[]; isDemo?: boolean }) {
  const { countries, total, unknown } = useMemo(() => summarizeSalesCountries(orders), [orders]);
  const [activeCode, setActiveCode] = useState<string | null>(null);
  const id = useId().replace(/:/g, "");
  const active = countries.find(country => country.code === activeCode);
  const activePosition = active ? locations[active.code] : undefined;
  const maxCount = Math.max(1, ...countries.map(country => country.count));
  // Draw smaller markers last so neighbouring countries can still be selected.
  const markers = countries.filter(country => locations[country.code]);

  return <section className="chart-card sales-world" aria-labelledby={`${id}-heading`}>
    <div className="card-heading sales-world__heading">
      <div><span className="eyebrow">Alcance da operação</span><h2 id={`${id}-heading`}>Vendas pelo mundo</h2><p>Vendas aprovadas no período e filtros selecionados.</p></div>
      <div className="sales-world__summary"><Globe2 size={20} aria-hidden="true"/><span><strong>{number(countries.length)}</strong> {countries.length === 1 ? "país" : "países"}<small>{salesLabel(total)}{isDemo ? " · Demonstração" : ""}</small></span></div>
    </div>
    <div className="sales-world__body">
      <div className="sales-world__map" onClick={() => setActiveCode(null)}>
        <svg viewBox={`0 0 ${world.width} ${world.height}`} role="group" aria-label="Mapa das vendas aprovadas por país">
          <defs><filter id={`${id}-glow`} x="-150%" y="-150%" width="400%" height="400%"><feGaussianBlur stdDeviation="5"/></filter></defs>
          <g className="sales-world__graticule" aria-hidden="true">{[-60, -30, 0, 30, 60].map(latitude => <line key={`lat-${latitude}`} x1="30" x2="930" y1={18 + (85 - latitude) * 2.5} y2={18 + (85 - latitude) * 2.5}/>)}{[-120, -60, 0, 60, 120].map(longitude => <line key={`lon-${longitude}`} x1={30 + (longitude + 180) * 2.5} x2={30 + (longitude + 180) * 2.5} y1="18" y2={world.height - 12}/>)}</g>
          <g className="sales-world__land" aria-hidden="true">{world.features.map((feature, index) => <path key={`${feature.code}-${index}`} d={feature.path} className={active?.code === feature.code ? "is-active" : undefined}/>)}</g>
          {markers.map(country => {
            const [x, y] = locations[country.code];
            const radius = salesMarkerRadius(country.count, maxCount);
            return <g key={country.code} className={`sales-world__marker${active?.code === country.code ? " is-active" : ""}`} transform={`translate(${x} ${y})`} role="button" tabIndex={0}
              aria-label={`${country.name}: ${salesLabel(country.count)}`} aria-describedby={active?.code === country.code ? `${id}-tooltip` : undefined}
              onPointerEnter={event => { if (event.pointerType === "mouse") setActiveCode(country.code); }} onPointerLeave={event => { if (event.pointerType === "mouse") setActiveCode(null); }}
              onFocus={() => setActiveCode(country.code)} onBlur={() => setActiveCode(null)}
              onClick={event => { event.stopPropagation(); setActiveCode(country.code); }}
              onKeyDown={event => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); setActiveCode(country.code); } if (event.key === "Escape") { event.stopPropagation(); setActiveCode(null); } }}>
              <circle r={radius + 5} className="sales-world__glow" filter={`url(#${id}-glow)`} aria-hidden="true"/>
              <circle r={radius + 4} className="sales-world__halo" aria-hidden="true"/>
              <circle r={radius} className="sales-world__dot" aria-hidden="true"/>
              <circle r={Math.max(18, radius + 6)} className="sales-world__hit" aria-hidden="true"/>
            </g>;
          })}
        </svg>
        {active && activePosition ? <div id={`${id}-tooltip`} role="tooltip" className="sales-world__tooltip" style={{ left: `${Math.max(14, Math.min(86, activePosition[0] / world.width * 100))}%`, top: `${Math.max(23, Math.min(88, activePosition[1] / world.height * 100))}%` }}><strong>{active.name}</strong><span>{salesLabel(active.count)}</span><small>{active.share.toLocaleString("pt-BR", { maximumFractionDigits: 1 })}% das vendas aprovadas</small></div> : null}
        {!markers.length ? <div className="sales-world__empty"><Globe2 size={30} aria-hidden="true"/><strong>{total ? "País ainda não informado" : "Sem vendas aprovadas neste período"}</strong><span>{total ? "O mapa será preenchido quando o checkout enviar o país da compra." : "As vendas aparecerão aqui conforme forem aprovadas."}</span></div> : null}
      </div>
      <aside className="sales-world__ranking" aria-label="Quantidade de vendas por país">
        <div className="sales-world__ranking-head"><span>País</span><span>Vendas</span></div>
        <ul>{countries.map(country => <li key={country.code}><button type="button" className={active?.code === country.code ? "is-active" : undefined} onPointerEnter={event => { if (event.pointerType === "mouse") setActiveCode(country.code); }} onPointerLeave={event => { if (event.pointerType === "mouse") setActiveCode(null); }} onFocus={() => setActiveCode(country.code)} onBlur={() => setActiveCode(null)} onClick={() => setActiveCode(country.code)} onKeyDown={event => { if (event.key === "Escape") setActiveCode(null); }} aria-label={`${country.name}: ${salesLabel(country.count)}`}><span className="sales-world__country"><span className="sales-world__code">{country.code}</span>{country.name}</span><strong>{number(country.count)}</strong></button></li>)}</ul>
        {unknown > 0 ? <div className="sales-world__unknown"><span>País não informado</span><strong>{number(unknown)}</strong></div> : null}
        {!total ? <p className="sales-world__ranking-empty">Nenhuma venda no período.</p> : null}
      </aside>
    </div>
    <div className="sales-world__footer"><span className="sales-world__legend"><i/><i/><i/> Mais vendas, maior o ponto</span><span>Passe o mouse, toque ou selecione um país na lista.</span></div>
  </section>;
}
