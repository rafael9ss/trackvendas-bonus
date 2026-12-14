import { useDeferredValue, useMemo, useState } from "react";
import { AlertCircle, CheckCircle2, ChevronRight, Clock3, Eye, RefreshCw, RotateCcw, Search } from "lucide-react";
import { PageHeader } from "../components/PageHeader";
import { OperationFeedback, type OperationState } from "../components/OperationFeedback";
import { useTrackVendas } from "../store/TrackVendasContext";
import { supabase } from "../lib/supabase";

const statusIcon = { success: <CheckCircle2 size={14}/>, failed: <AlertCircle size={14}/>, processing: <Clock3 size={14}/> };

export function EventsPage() {
  const { events, refresh, activeProject } = useTrackVendas();
  const [retryingId, setRetryingId] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const [feedback, setFeedback] = useState<OperationState | null>(null);
  const [selectedEvent, setSelectedEvent] = useState<(typeof events)[number] | null>(null);
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("all");
  const deferredQuery = useDeferredValue(query);
  const visible = useMemo(() => events.filter((event) => (status === "all" || event.status === status) && `${event.event} ${event.source} ${event.externalId}`.toLowerCase().includes(deferredQuery.toLowerCase())), [deferredQuery, events, status]);
  async function refreshEvents() {
    if (refreshing || retryingId) return;
    setRefreshing(true);
    setFeedback({ kind: "loading", title: "Atualizando eventos", detail: "Consultando os registros mais recentes deste dashboard." });
    try { await refresh(); setFeedback({ kind: "success", title: "Eventos atualizados", detail: "A lista já mostra os registros disponíveis mais recentes." }); }
    catch (error) { setFeedback({ kind: "error", title: "Atualização não concluída", detail: error instanceof Error ? error.message : "Tente novamente." }); }
    finally { setRefreshing(false); }
  }
  async function retryFailed(rowId: string, eventId?: string, source?: string) {
    if (retryingId || refreshing) return;
    setRetryingId(rowId);
    setFeedback({ kind: "loading", title: "Reenviando evento", detail: "Aguardando a confirmação do processamento pela Meta." });
    try {
      if (!supabase) throw new Error("Conecte o Supabase para reenviar eventos reais.");
      const retryId = eventId && source && source !== "tracker" ? `purchase:${source}:${eventId}` : eventId;
      const { data, error } = await supabase.functions.invoke("capi-retry", { body: { projectId: activeProject.id, ...(retryId ? { eventId: retryId } : {}) } });
      if (error || data?.ok === false) throw new Error(data?.error ?? error?.message ?? "Não foi possível reenviar o evento.");
      setFeedback({ kind: "loading", title: "Atualizando eventos", detail: "Conferindo o resultado do reenvio no painel." });
      await refresh();
      setFeedback(data?.processed ? { kind: "success", title: "Evento reenviado", detail: `${data.processed} ${data.processed === 1 ? "evento processado" : "eventos processados"}.` } : { kind: "error", title: "Nenhum evento reenviado", detail: "Este registro não estava elegível para reenvio." });
    } catch (caught) { setFeedback({ kind: "error", title: "Reenvio não concluído", detail: caught instanceof Error ? caught.message : "Tente novamente." }); }
    finally { setRetryingId(""); }
  }

  const processed = visible.filter((event) => event.status === "success" || event.status === "failed");
  const successRate = processed.length ? (processed.filter((event) => event.status === "success").length / processed.length) * 100 : 0;

  return (
    <div className="page events-page">
      <PageHeader eyebrow="Observabilidade" title="Eventos" description="Acompanhe cada entrada, transformação e entrega para a Meta." actions={<button className="button button--secondary" type="button" onClick={() => void refreshEvents()} disabled={refreshing || !!retryingId} aria-busy={refreshing}><RefreshCw size={16} className={refreshing ? "refresh-spinning" : undefined}/>{refreshing ? "Atualizando…" : "Atualizar"}</button>} />
      <OperationFeedback value={feedback} onDismiss={() => setFeedback(null)} />
      <section className="event-stats"><div><CheckCircle2/><span><small>Processados</small><strong>{visible.filter((event) => event.status === "success").length}</strong></span></div><div><AlertCircle/><span><small>Falhas</small><strong>{visible.filter((event) => event.status === "failed").length}</strong></span></div><div><Clock3/><span><small>Em fila</small><strong>{visible.filter((event) => event.status === "processing").length}</strong></span></div><div><Eye/><span><small>Taxa de sucesso</small><strong>{successRate.toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%</strong></span></div></section>
      <section className="data-card">
        <div className="table-toolbar"><div className="search-field"><Search size={16}/><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Buscar evento ou ID"/></div><div className="segmented">{["all","success","failed","processing"].map((item) => <button type="button" key={item} onClick={() => setStatus(item)} className={status === item ? "is-active" : ""}>{item === "all" ? "Todos" : item === "success" ? "Sucesso" : item === "failed" ? "Falhas" : "Em fila"}</button>)}</div></div>
        <div className="data-table-wrap"><table className="data-table"><thead><tr><th>Data/Hora</th><th>Status</th><th>Origem</th><th>Evento</th><th>ID externo</th><th>Página / Produto</th><th/></tr></thead><tbody>{visible.map((event) => <tr key={event.id}><td><span className="date-cell">{new Date(event.occurredAt).toLocaleDateString("pt-BR")}<small>{new Date(event.occurredAt).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}</small></span></td><td><span className={`event-status is-${event.status}`}>{statusIcon[event.status]}{event.status === "success" ? "OK" : event.status === "failed" ? "Falhou" : "Processando"}</span></td><td><span className="source-pill">{event.source}</span></td><td><div className="entity-cell"><strong>{event.event}</strong>{event.message ? <small className="value-negative">{event.message}</small> : null}</div></td><td><code className="inline-code">{event.externalId}</code></td><td>{event.page}</td><td><div className="row-actions">{event.status === "failed" ? <button type="button" aria-label={retryingId === event.id ? "Reenviando evento" : "Tentar novamente"} onClick={() => void retryFailed(event.id, event.externalId, event.source)} disabled={!!retryingId || refreshing} aria-busy={retryingId === event.id}>{retryingId === event.id ? <RefreshCw size={15} className="refresh-spinning"/> : <RotateCcw size={15}/>}</button> : null}<button type="button" aria-label="Ver detalhes" onClick={() => setSelectedEvent(event)}><ChevronRight size={16}/></button></div></td></tr>)}</tbody></table></div>
      </section>
      {selectedEvent ? <div className="dialog-backdrop" role="presentation" onClick={() => setSelectedEvent(null)}><section className="integration-dialog" role="dialog" aria-modal="true" aria-labelledby="event-details-title" onClick={(event) => event.stopPropagation()}><button className="dialog-close" type="button" aria-label="Fechar" onClick={() => setSelectedEvent(null)}>×</button><span className="eyebrow">Log de evento</span><h2 id="event-details-title">{selectedEvent.event}</h2><div className="event-detail-grid"><span>Status<strong>{selectedEvent.status === "success" ? "Sucesso" : selectedEvent.status === "failed" ? "Falhou" : "Em fila"}</strong></span><span>Origem<strong>{selectedEvent.source}</strong></span><span>Data<strong>{new Date(selectedEvent.occurredAt).toLocaleString("pt-BR")}</strong></span><span>ID externo<strong>{selectedEvent.externalId || "—"}</strong></span><span>Página / Produto<strong>{selectedEvent.page || "—"}</strong></span><span>Mensagem<strong>{selectedEvent.message || "Sem mensagem adicional"}</strong></span></div></section></div> : null}
    </div>
  );
}
