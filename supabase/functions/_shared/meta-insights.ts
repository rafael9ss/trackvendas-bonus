export interface MetaPage<T> { data: T[]; paging?: { next?: string } }

export function initiatedCheckoutValue(actions: unknown) {
  return actionValue(actions, ["initiate_checkout", "checkout_initiated", "offsite_conversion.fb_pixel_initiate_checkout", "omni_initiated_checkout"]);
}

export async function fetchMetaPages<T>(url: string, maxRetries = 5) {
  const rows: T[] = [];
  let next: string | undefined = url;
  while (next) {
    const page: MetaPage<T> = await fetchWithBackoff<MetaPage<T>>(next, maxRetries);
    rows.push(...(page.data ?? []));
    next = page.paging?.next;
  }
  return rows;
}

/** Busca campos do objeto Meta (status/orçamento), que não pertencem ao Insights. */
export async function fetchMetaObject<T>(id: string, token: string, version: string, fields: string) {
  const params = new URLSearchParams({ access_token: token, fields });
  return fetchWithBackoff<T>(`https://graph.facebook.com/${version}/${encodeURIComponent(id)}?${params}`, 5);
}

async function fetchWithBackoff<T>(url: string, maxRetries: number): Promise<T> {
  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    const response = await fetch(url, { headers: { Accept: "application/json" } });
    const body = await response.json().catch(() => ({}));
    if (response.ok) return body as T;
    const retryable = response.status === 429 || response.status >= 500;
    if (!retryable || attempt === maxRetries) throw new Error(`Meta API ${response.status}: ${JSON.stringify(body).slice(0, 500)}`);
    const retryAfter = Number(response.headers.get("retry-after"));
    const delay = Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : Math.min(30_000, 750 * 2 ** attempt + Math.random() * 350);
    await new Promise((resolve) => setTimeout(resolve, delay));
  }
  throw new Error("Meta API indisponível");
}

export function actionValue(actions: unknown, names: string[]) {
  if (!Array.isArray(actions)) return 0;
  const rows = actions.map((action) => {
    const item = action as Record<string, unknown>;
    return { type: String(item.action_type ?? "").toLowerCase(), value: Number(item.value ?? 0) };
  });

  // Meta reports the same action in several overlapping variants (for example
  // `landing_page_view` and `omni_landing_page_view`). They are alternatives,
  // not independent events. Pick the first available canonical action instead
  // of summing every suffix match.
  for (const name of names.map((item) => item.toLowerCase())) {
    const exact = rows.filter((row) => row.type === name);
    if (exact.length) return exact.reduce((total, row) => total + row.value, 0);
  }
  for (const name of names.map((item) => item.toLowerCase())) {
    const scoped = rows.filter((row) => row.type.endsWith(`.${name}`));
    if (scoped.length) return scoped.reduce((total, row) => total + row.value, 0);
  }
  return 0;
}
