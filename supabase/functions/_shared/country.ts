// ISO 3166-1 pairs. Never infer buyer location from currency or telephone.
const pairs = "AD:AND AE:ARE AF:AFG AG:ATG AI:AIA AL:ALB AM:ARM AO:AGO AQ:ATA AR:ARG AS:ASM AT:AUT AU:AUS AW:ABW AX:ALA AZ:AZE BA:BIH BB:BRB BD:BGD BE:BEL BF:BFA BG:BGR BH:BHR BI:BDI BJ:BEN BL:BLM BM:BMU BN:BRN BO:BOL BQ:BES BR:BRA BS:BHS BT:BTN BV:BVT BW:BWA BY:BLR BZ:BLZ CA:CAN CC:CCK CD:COD CF:CAF CG:COG CH:CHE CI:CIV CK:COK CL:CHL CM:CMR CN:CHN CO:COL CR:CRI CU:CUB CV:CPV CW:CUW CX:CXR CY:CYP CZ:CZE DE:DEU DJ:DJI DK:DNK DM:DMA DO:DOM DZ:DZA EC:ECU EE:EST EG:EGY EH:ESH ER:ERI ES:ESP ET:ETH FI:FIN FJ:FJI FK:FLK FM:FSM FO:FRO FR:FRA GA:GAB GB:GBR GD:GRD GE:GEO GF:GUF GG:GGY GH:GHA GI:GIB GL:GRL GM:GMB GN:GIN GP:GLP GQ:GNQ GR:GRC GS:SGS GT:GTM GU:GUM GW:GNB GY:GUY HK:HKG HM:HMD HN:HND HR:HRV HT:HTI HU:HUN ID:IDN IE:IRL IL:ISR IM:IMN IN:IND IO:IOT IQ:IRQ IR:IRN IS:ISL IT:ITA JE:JEY JM:JAM JO:JOR JP:JPN KE:KEN KG:KGZ KH:KHM KI:KIR KM:COM KN:KNA KP:PRK KR:KOR KW:KWT KY:CYM KZ:KAZ LA:LAO LB:LBN LC:LCA LI:LIE LK:LKA LR:LBR LS:LSO LT:LTU LU:LUX LV:LVA LY:LBY MA:MAR MC:MCO MD:MDA ME:MNE MF:MAF MG:MDG MH:MHL MK:MKD ML:MLI MM:MMR MN:MNG MO:MAC MP:MNP MQ:MTQ MR:MRT MS:MSR MT:MLT MU:MUS MV:MDV MW:MWI MX:MEX MY:MYS MZ:MOZ NA:NAM NC:NCL NE:NER NF:NFK NG:NGA NI:NIC NL:NLD NO:NOR NP:NPL NR:NRU NU:NIU NZ:NZL OM:OMN PA:PAN PE:PER PF:PYF PG:PNG PH:PHL PK:PAK PL:POL PM:SPM PN:PCN PR:PRI PS:PSE PT:PRT PW:PLW PY:PRY QA:QAT RE:REU RO:ROU RS:SRB RU:RUS RW:RWA SA:SAU SB:SLB SC:SYC SD:SDN SE:SWE SG:SGP SH:SHN SI:SVN SJ:SJM SK:SVK SL:SLE SM:SMR SN:SEN SO:SOM SR:SUR SS:SSD ST:STP SV:SLV SX:SXM SY:SYR SZ:SWZ TC:TCA TD:TCD TF:ATF TG:TGO TH:THA TJ:TJK TK:TKL TL:TLS TM:TKM TN:TUN TO:TON TR:TUR TT:TTO TV:TUV TW:TWN TZ:TZA UA:UKR UG:UGA UM:UMI US:USA UY:URY UZ:UZB VA:VAT VC:VCT VE:VEN VG:VGB VI:VIR VN:VNM VU:VUT WF:WLF WS:WSM YE:YEM YT:MYT ZA:ZAF ZM:ZMB ZW:ZWE".split(" ").map((pair) => pair.split(":"));
export const countryCodes: readonly string[] = pairs.map(([code]) => code);
export const countryAliasKey = (value: string) => value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]/g, "");
export const countryAliases: ReadonlyMap<string, string> = (() => {
  const aliases = new Map<string, string>();
  const names = ["pt", "en", "es"].map((locale) => new Intl.DisplayNames([locale], { type: "region" }));
  for (const [code, alpha3] of pairs) {
    for (const value of [code, alpha3, ...names.map((display) => display.of(code))]) {
      if (value) aliases.set(countryAliasKey(value), code);
    }
  }
  for (const [name, code] of Object.entries({ uk: "GB", eua: "US", "United States of America": "US", "Estados Unidos da America": "US", "Great Britain": "GB", "South Korea": "KR", "North Korea": "KP", "Republic of Korea": "KR", "Russian Federation": "RU", "Czech Republic": "CZ", "Ivory Coast": "CI", "Cape Verde": "CV", "East Timor": "TL", Holland: "NL", Holanda: "NL" })) aliases.set(countryAliasKey(name), code);
  return aliases;
})();

export function normalizeCountryCode(...values: unknown[]): string | undefined {
  for (const value of values) {
    if (value && typeof value === "object" && !Array.isArray(value)) {
      const country = value as Record<string, unknown>;
      const match = normalizeCountryCode(country.iso, country.iso2, country.iso3, country.code, country.country_code, country.name);
      if (match) return match;
    } else if (typeof value === "string") {
      const match = countryAliases.get(countryAliasKey(value));
      if (match) return match;
    }
  }
  return undefined;
}

// Only explicit buyer/address/checkout locations. Arbitrary recursion would
// accidentally accept the producer or affiliate's country.
const wrappers = [[], ["data"], ["order"], ["data", "order"], ["payment"], ["transaction"]];
const fields = ["country_code", "country_iso", "country_iso2", "country_iso3", "country", "country_name"];
const buyers = ["buyer", "customer", "payer", "client"];
const addresses = ["address", "billing_address", "shipping_address"];
export const explicitBuyerCountryPaths: readonly string[][] = [
  ...wrappers.flatMap((prefix) => [
    ...buyers.flatMap((buyer) => [
      ...fields.map((field) => [...prefix, buyer, field]),
      ...addresses.flatMap((address) => fields.map((field) => [...prefix, buyer, address, field])),
    ]),
    ...addresses.flatMap((address) => fields.map((field) => [...prefix, address, field])),
    ...fields.map((field) => [...prefix, "checkout", field]),
    [...prefix, "buyer_country_code"], [...prefix, "buyer_country"],
  ]),
  ["data", "purchase", "checkout_country", "iso"], ["data", "purchase", "checkout_country", "name"], ["data", "purchase", "checkout_country"],
];
export function extractBuyerCountry(payload: unknown): string | undefined {
  for (const path of explicitBuyerCountryPaths) {
    const value = path.reduce<unknown>((current, key) => current && typeof current === "object" ? (current as Record<string, unknown>)[key] : undefined, payload);
    const country = normalizeCountryCode(value);
    if (country) return country;
  }
  return undefined;
}
