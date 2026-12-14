import { describe, expect, it } from "vitest";
import { inferToastTone } from "../components/Toast";

describe("inferToastTone", () => {
  it("erro claro", () => {
    expect(inferToastTone("Não foi possível concluir a ação.")).toBe("error");
    expect(inferToastTone("A conta de anúncio deste item não foi identificada.")).toBe("error");
    expect(inferToastTone("Credencial ausente")).toBe("error");
    expect(inferToastTone("3 concluído(s); falharam: Campanha X")).toBe("error");
  });

  it("sucesso claro", () => {
    expect(inferToastTone("Pixel + CAPI salvo com segurança.")).toBe("success");
    expect(inferToastTone("Conexões verificadas com sucesso.")).toBe("success");
    expect(inferToastTone("Meta Ads reconectado sem pedir o token novamente.")).toBe("success");
    expect(inferToastTone("Wiapy desconectado. O endpoint antigo não deve mais receber eventos.")).toBe("success");
    expect(inferToastTone("Conta removida da sincronização. O próximo Sincronizar ignora ela e fica mais rápido.")).toBe("success");
  });

  it("aviso/orientação sem veredito vira info, nunca sucesso", () => {
    expect(inferToastTone("Selecione ao menos um item para copiar o ID.")).toBe("info");
    expect(inferToastTone("Conecte o Supabase antes de alterar campanhas.")).toBe("info");
    expect(inferToastTone("Informe um valor válido de, no mínimo, R$ 1,00.")).toBe("info");
    expect(inferToastTone("O reenvio fica disponível quando o Supabase estiver conectado.")).toBe("info");
  });
});
