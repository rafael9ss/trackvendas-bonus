// Some checkouts (Wiapy, for example) forward only the utm_* fields and drop campaign_id / adset_id / ad_id.
// The dashboard's Meta template still sends the readable names in utm_campaign, utm_medium and utm_content,
// so the ad can be found by name in the synced Meta insights. A match is accepted only when it is unambiguous.

export interface MetaNamedItem {
  level: string;
  external_id: string;
  name: string | null;
  campaign_id?: string | null;
  adset_id?: string | null;
}

export interface UtmNames {
  utm_campaign?: string | null;
  utm_medium?: string | null;
  utm_content?: string | null;
}

export interface MetaIds {
  campaign_id?: string;
  adset_id?: string;
  ad_id: string;
}

const norm = (value: string | null | undefined) => (value ?? "").trim().toLowerCase();

export function matchAdByNames(names: UtmNames, items: MetaNamedItem[]): MetaIds | undefined {
  const adName = norm(names.utm_content);
  if (!adName) return undefined;
  const nameOf = (level: string) => new Map(items.filter((item) => item.level === level).map((item) => [item.external_id, norm(item.name)]));
  const campaigns = nameOf("campaign");
  const adsets = nameOf("adset");
  const wantedCampaign = norm(names.utm_campaign);
  const wantedAdset = norm(names.utm_medium);

  const matches = new Map<string, MetaNamedItem>();
  for (const item of items) {
    if (item.level !== "ad" || norm(item.name) !== adName) continue;
    // A provided campaign/ad set name must agree with the ad's parents; an unknown parent name does not match.
    if (wantedCampaign && campaigns.get(item.campaign_id ?? "") !== wantedCampaign) continue;
    if (wantedAdset && adsets.get(item.adset_id ?? "") !== wantedAdset) continue;
    matches.set(item.external_id, item);
  }
  if (matches.size !== 1) return undefined;
  const [ad] = [...matches.values()];
  return { ad_id: ad.external_id, campaign_id: ad.campaign_id ?? undefined, adset_id: ad.adset_id ?? undefined };
}
