import { useEffect } from "react";
import { AlertCircle, CheckCircle2, Info, X } from "lucide-react";

export type ToastTone = "info" | "success" | "error";

// A maioria das ~50 mensagens espalhadas pelo app não diz explicitamente se deu
// certo ou errado — então classifica em 3 baldes: erro claro, sucesso claro, e
// "info" pra tudo que é só um aviso/orientação (ex.: "Selecione um item"), onde
// verde enganaria (nada foi concluído) e vermelho seria alarmista demais.
const errorPattern = /não foi (possível|identificad|encontrad)|não é possível|não pôde|não conseguiu|inválid|erro ao|falh|credencial (ausente|inválida)|recusad[oa]/i;
const successPattern = /salv[oa]|concluíd|atualizad|reenviado|copiad[oa]|fixada|reconectado|desconectado|migrad[oa]|verificad[oa]|reativad[oa]|pausad[oa]|excluíd[oa]|removida/i;

export function inferToastTone(text: string): ToastTone {
  if (errorPattern.test(text)) return "error";
  if (successPattern.test(text)) return "success";
  return "info";
}

/**
 * Substitui o antigo <p className="integration-notice"> estático por um aviso
 * que realmente comunica "isso aconteceu": entra com uma animação (key={text}
 * força o React a remontar a cada mensagem nova, mesmo repetida), some solo
 * depois de um tempo, e pode ser fechado a qualquer momento.
 */
export function Toast({ text, tone, autoDismissMs = 5000, onDismiss, className = "" }: { text: string; tone?: ToastTone; autoDismissMs?: number | null; onDismiss: () => void; className?: string }) {
  useEffect(() => {
    if (!text || !autoDismissMs) return undefined;
    const id = window.setTimeout(onDismiss, autoDismissMs);
    return () => window.clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text, autoDismissMs]);
  if (!text) return null;
  const resolvedTone = tone ?? inferToastTone(text);
  const Icon = resolvedTone === "error" ? AlertCircle : resolvedTone === "success" ? CheckCircle2 : Info;
  return (
    <p key={text} className={`toast toast--${resolvedTone} ${className}`.trim()} role={resolvedTone === "error" ? "alert" : "status"}>
      <Icon size={15} />
      <span>{text}</span>
      <button type="button" onClick={onDismiss} aria-label="Fechar aviso"><X size={13} /></button>
    </p>
  );
}
