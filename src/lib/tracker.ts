/** Endereço do tracker.js que vai no código da página de venda. */
const isLocal = ["localhost", "127.0.0.1"].includes(window.location.hostname);
const published = import.meta.env.VITE_PAINEL_URL as string | undefined;

export const trackerScriptUrl = (import.meta.env.VITE_TRACKER_URL as string | undefined)
  || `${(isLocal && published) || window.location.origin}/tracker.js`;

/** No computador da pessoa e ainda sem publicar: a página de venda não alcança o script. */
export const trackerUnreachable = isLocal && !published && !import.meta.env.VITE_TRACKER_URL;
