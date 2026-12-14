import { describe, expect, it } from "vitest";
import { matchAdByNames, type MetaNamedItem } from "../../supabase/functions/_shared/meta-name-attribution";

const campaign = (id: string, name: string): MetaNamedItem => ({ level: "campaign", external_id: id, name, campaign_id: id });
const adset = (id: string, campaignId: string, name: string): MetaNamedItem => ({ level: "adset", external_id: id, name, campaign_id: campaignId, adset_id: id });
const ad = (id: string, campaignId: string, adsetId: string, name: string): MetaNamedItem => ({ level: "ad", external_id: id, name, campaign_id: campaignId, adset_id: adsetId });

const campanhas = [
  campaign("C1", "CBO TESTE - PUBLICO FRIO"),
  adset("S1", "C1", "CBO TESTE - PUBLICO FRIO"),
  ad("A1", "C1", "S1", "ADS 8"),
];

describe("atribuição do Meta por nome", () => {
  it("encontra o anúncio quando campanha, conjunto e anúncio batem", () => {
    expect(matchAdByNames({ utm_campaign: "CBO TESTE - PUBLICO FRIO", utm_medium: "CBO TESTE - PUBLICO FRIO", utm_content: "ADS 8" }, campanhas))
      .toEqual({ ad_id: "A1", campaign_id: "C1", adset_id: "S1" });
  });

  it("ignora maiúsculas e espaços nas pontas", () => {
    expect(matchAdByNames({ utm_campaign: " cbo teste - publico frio ", utm_content: "ads 8" }, campanhas)?.ad_id).toBe("A1");
  });

  it("não atribui quando o mesmo nome de anúncio existe em duas campanhas e só o anúncio foi informado", () => {
    const items = [...campanhas, campaign("C0", "Outra"), adset("S0", "C0", "Outra"), ad("A0", "C0", "S0", "ADS 8")];
    expect(matchAdByNames({ utm_content: "ADS 8" }, items)).toBeUndefined();
  });

  it("desempata pelo nome da campanha", () => {
    const items = [...campanhas, campaign("C0", "Outra"), adset("S0", "C0", "Outra"), ad("A0", "C0", "S0", "ADS 8")];
    expect(matchAdByNames({ utm_campaign: "Outra", utm_content: "ADS 8" }, items)?.ad_id).toBe("A0");
  });

  it("não atribui se o nome da campanha informado não bate com o pai do anúncio", () => {
    expect(matchAdByNames({ utm_campaign: "Campanha errada", utm_content: "ADS 8" }, campanhas)).toBeUndefined();
  });

  it("não atribui sem nome de anúncio ou sem nenhum anúncio com esse nome", () => {
    expect(matchAdByNames({ utm_campaign: "CBO TESTE - PUBLICO FRIO" }, campanhas)).toBeUndefined();
    expect(matchAdByNames({ utm_content: "ADS 99" }, campanhas)).toBeUndefined();
  });

  it("conta como um só anúncio quando há várias linhas diárias do mesmo anúncio", () => {
    expect(matchAdByNames({ utm_content: "ADS 8" }, [...campanhas, ad("A1", "C1", "S1", "ADS 8")])?.ad_id).toBe("A1");
  });
});
