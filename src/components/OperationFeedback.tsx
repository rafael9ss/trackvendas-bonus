import { AlertCircle, Check, RefreshCw, X } from "lucide-react";

export type OperationState = {
  kind: "loading" | "success" | "error";
  title: string;
  detail: string;
};

export function OperationFeedback({ value, onDismiss }: { value: OperationState | null; onDismiss: () => void }) {
  if (!value) return null;
  const Icon = value.kind === "loading" ? RefreshCw : value.kind === "success" ? Check : AlertCircle;

  return <section className={`operation-feedback operation-feedback--${value.kind}`} role={value.kind === "error" ? "alert" : "status"} aria-busy={value.kind === "loading"}>
    <span className="operation-feedback__visual" aria-hidden="true"><Icon size={21} className={value.kind === "loading" ? "refresh-spinning" : undefined} /></span>
    <span className="operation-feedback__copy"><strong>{value.title}</strong><span>{value.detail}</span></span>
    {value.kind !== "loading" ? <button type="button" aria-label="Fechar aviso" onClick={onDismiss}><X size={17} /></button> : null}
    {value.kind === "loading" ? <span className="operation-feedback__progress" aria-hidden="true"><i /></span> : null}
  </section>;
}
