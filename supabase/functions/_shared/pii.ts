/** Canonical forms used before hashing buyer identifiers for Meta matching. */
export function normalizeEmail(value: unknown) {
  if (typeof value !== "string") return undefined;
  const normalized = value.trim().toLowerCase();
  return normalized || undefined;
}

// Calling code and national-number lengths (without trunk 0) for the buyer countries we sell to.
const dialing: Record<string, [code: string, min: number, max: number]> = {
  BR: ["55", 10, 11], AR: ["54", 10, 11], MX: ["52", 10, 10], CO: ["57", 10, 10], CL: ["56", 9, 9], PE: ["51", 9, 9],
  PY: ["595", 9, 9], UY: ["598", 8, 8], BO: ["591", 8, 8], EC: ["593", 9, 9], VE: ["58", 10, 10], ES: ["34", 9, 9],
  PT: ["351", 9, 9], US: ["1", 10, 10], CR: ["506", 8, 8], PA: ["507", 8, 8], GT: ["502", 8, 8],
};

/** Meta matches phones only with the country calling code, so a national number gets it from the buyer's country. */
export function normalizePhone(value: unknown, countryCode?: string) {
  if (typeof value !== "string") return undefined;
  const digits = value.replace(/\D/g, "");
  if (!digits) return undefined;
  const country = countryCode ? dialing[countryCode.toUpperCase()] : undefined;
  if (value.trim().startsWith("+") || !country) return digits;
  const national = digits.replace(/^0+/, "");
  const [code, min, max] = country;
  return national.length >= min && national.length <= max ? code + national : digits;
}
