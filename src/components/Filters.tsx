import { useEffect, useState } from "react";
import { CalendarDays, Check, ChevronDown, Filter, Package, WalletCards, X } from "lucide-react";
import { getDateRange, makeCustomDateRange, type DateRange, type PeriodKey } from "../lib/dateRange";
import { emptyDashboardFilters, type DashboardFilters } from "../lib/filters";

export interface FilterOption { value: string; label: string }

interface FiltersProps {
  updatedAt?: string;
  dateRange?: DateRange;
  onDateRangeChange?: (range: DateRange) => void;
  filters?: DashboardFilters;
  onFiltersChange?: (filters: DashboardFilters) => void;
  accountOptions?: FilterOption[];
  productOptions?: FilterOption[];
  platformOptions?: FilterOption[];
  onClear?: () => void;
  defaultPeriod?: Exclude<PeriodKey, "custom">;
}

const presets: Array<{ key: Exclude<PeriodKey, "custom">; label: string }> = [
  { key: "today", label: "Hoje" },
  { key: "yesterday", label: "Ontem" },
  { key: "3d", label: "Últimos 3 dias" },
  { key: "7d", label: "Últimos 7 dias" },
  { key: "30d", label: "Últimos 30 dias" },
];

export function Filters({ updatedAt = "", dateRange: controlledRange, onDateRangeChange, filters: controlledFilters, onFiltersChange, accountOptions = [], productOptions = [], platformOptions = [], onClear, defaultPeriod = "7d" }: FiltersProps) {
  const [localRange, setLocalRange] = useState(() => getDateRange("7d"));
  const [periodOpen, setPeriodOpen] = useState(false);
  const [openMenu, setOpenMenu] = useState<"account" | "product" | "platform" | null>(null);
  const [localFilters, setLocalFilters] = useState<DashboardFilters>(emptyDashboardFilters);
  const [customStart, setCustomStart] = useState(controlledRange?.start ?? localRange.start);
  const [customEnd, setCustomEnd] = useState(controlledRange?.end ?? localRange.end);
  const range = controlledRange ?? localRange;
  const filters = controlledFilters ?? localFilters;

  useEffect(() => {
    if (!periodOpen && !openMenu) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") { setPeriodOpen(false); setOpenMenu(null); }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [periodOpen, openMenu]);

  function changeRange(next: DateRange) {
    if (onDateRangeChange) onDateRangeChange(next); else setLocalRange(next);
    setPeriodOpen(false);
  }

  function clearFilters() {
    const next = getDateRange(defaultPeriod);
    changeRange(next);
    if (onFiltersChange) onFiltersChange(emptyDashboardFilters); else setLocalFilters(emptyDashboardFilters);
    onClear?.();
  }

  function changeFilter(key: keyof DashboardFilters, value: string) {
    const next = { ...filters, [key]: value };
    if (onFiltersChange) onFiltersChange(next); else setLocalFilters(next);
    setOpenMenu(null);
  }

  function selectedLabel(options: FilterOption[], value: string, fallback: string) {
    return options.find((option) => option.value === value)?.label ?? fallback;
  }

  function optionMenu(key: "account" | "product" | "platform", options: FilterOption[], fallback: string) {
    const value = filters[`${key}Id` as keyof DashboardFilters] ?? filters.platform;
    const allLabel = key === "account" ? "Todas as contas" : key === "product" ? "Todos os produtos" : "Todas";
    return <div className="filter-popover-wrap"><button type="button" className="filter-trigger" onClick={() => { setPeriodOpen(false); setOpenMenu((open) => open === key ? null : key); }} aria-expanded={openMenu === key}><FilterIcon keyName={key} /><span><small>{fallback}</small><strong>{selectedLabel(options, value, allLabel)}</strong></span><ChevronDown size={15} /></button>{openMenu === key ? <div className="period-menu filter-options-menu" role="dialog" aria-label={`Selecionar ${fallback.toLowerCase()}`}><div className="period-menu__head"><strong className="period-menu__title">{fallback}</strong><button type="button" aria-label="Fechar filtro" onClick={() => setOpenMenu(null)}><X size={18} /></button></div><button type="button" className={!value ? "is-selected" : ""} onClick={() => changeFilter(key === "platform" ? "platform" : `${key}Id` as keyof DashboardFilters, "")}><span>{allLabel}</span>{!value ? <Check size={14} /> : null}</button>{options.map((option) => <button type="button" key={option.value} className={value === option.value ? "is-selected" : ""} onClick={() => changeFilter(key === "platform" ? "platform" : `${key}Id` as keyof DashboardFilters, option.value)}><span>{option.label}</span>{value === option.value ? <Check size={14} /> : null}</button>)}{options.length === 0 ? <small className="filter-empty">Nenhuma opção disponível para este dashboard.</small> : null}</div> : null}</div>;
  }

  return (
    <section className="filter-panel">
      <div className="filter-panel__top"><span>{updatedAt}</span><button className="link-button" type="button" onClick={clearFilters}>Limpar filtros</button></div>
      <div className="filter-grid">
        <div className="filter-popover-wrap"><button type="button" className="filter-trigger" onClick={() => { setOpenMenu(null); setPeriodOpen((open) => !open); }} aria-expanded={periodOpen}><CalendarDays size={16} /><span><small>Período</small><strong>{range.label}</strong></span><ChevronDown size={15} /></button>{periodOpen ? <div className="period-menu" role="dialog" aria-label="Selecionar período"><div className="period-menu__head"><strong className="period-menu__title">Período de análise</strong><button type="button" aria-label="Fechar período" onClick={() => setPeriodOpen(false)}><X size={18} /></button></div>{presets.map((preset) => <button type="button" key={preset.key} className={range.key === preset.key ? "is-selected" : ""} onClick={() => changeRange(getDateRange(preset.key))}><span>{preset.label}</span>{range.key === preset.key ? <Check size={14} /> : null}</button>)}<div className="period-menu__custom"><span>Personalizado</span><div><label>Início<input type="date" value={customStart} onChange={(event) => setCustomStart(event.target.value)} /></label><label>Fim<input type="date" value={customEnd} onChange={(event) => setCustomEnd(event.target.value)} /></label></div><button type="button" className="button button--primary" onClick={() => changeRange(makeCustomDateRange(customStart, customEnd))}>Aplicar período</button></div></div> : null}</div>
        {optionMenu("account", accountOptions, "Conta de anúncio")}
        {optionMenu("product", productOptions, "Produto")}
        {optionMenu("platform", platformOptions, "Plataforma")}
      </div>
    </section>
  );
}

function FilterIcon({ keyName }: { keyName: "account" | "product" | "platform" }) {
  if (keyName === "account") return <WalletCards size={16} />;
  if (keyName === "product") return <Package size={16} />;
  return <Filter size={16} />;
}
