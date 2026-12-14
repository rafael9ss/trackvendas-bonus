(function () {
  "use strict";
  var script = document.currentScript;
  if (!script) return;
  var ownUrl = new URL(script.src, location.href);
  var key = ownUrl.searchParams.get("key") || script.dataset.key;
  var endpoint = script.dataset.endpoint || ownUrl.searchParams.get("endpoint");
  if (!key || !endpoint) { console.warn("[TrackVendas] key e data-endpoint são obrigatórios."); return; }

  var STORAGE_KEY = "trackvendas:" + key + ":v1";
  var THIRTY_DAYS = 30 * 24 * 60 * 60 * 1000;
  var params = new URLSearchParams(location.search);
  var trackedKeys = ["utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term", "campaign_id", "adset_id", "ad_id", "placement"];
  // Test mode: open the page with ?tv_debug=1 to see what the script captured, marked and sent.
  var debug = params.get("tv_debug") === "1";
  var dbg = { config: "carregando…", trackingDomains: null, checkoutDomains: null, links: [], events: [], closed: false };

  function id(prefix) { return prefix + "_" + Date.now().toString(36) + "_" + crypto.getRandomValues(new Uint32Array(2)).join(""); }
  function trackingCode() { return "tvh" + Array.from(crypto.getRandomValues(new Uint8Array(12))).map(function (n) { return n.toString(16).padStart(2, "0"); }).join(""); }
  function readCookie(name) { var match = document.cookie.match(new RegExp("(?:^|; )" + name.replace(/[.$?*|{}()[\]\\/+^]/g, "\\$&") + "=([^;]*)")); return match ? decodeURIComponent(match[1]) : undefined; }
  function load() { try { var data = JSON.parse(localStorage.getItem(STORAGE_KEY) || "null"); return data && data.expiresAt > Date.now() ? data : null; } catch (_) { return null; } }
  function save(data) { try { localStorage.setItem(STORAGE_KEY, JSON.stringify(data)); } catch (_) { /* storage bloqueado */ } }
  function touch() {
    var value = { occurred_at: new Date().toISOString(), landing_url: location.href, referrer: document.referrer || undefined };
    trackedKeys.forEach(function (name) { var item = params.get(name); if (item) value[name] = item.slice(0, 500); });
    var fbclid = params.get("fbclid");
    if (fbclid) value.fbc = "fb.1." + Date.now() + "." + fbclid;
    value.fbc = value.fbc || readCookie("_fbc");
    value.fbp = readCookie("_fbp");
    return value;
  }
  function hasPaidTouch(value) { return Boolean(params.get("fbclid") || value.campaign_id || value.adset_id || value.ad_id || value.utm_source || value.utm_campaign); }

  var current = touch();
  // One code per page visit freezes the attribution even if this browser later
  // clicks a different ad before completing the original checkout.
  var hotmartCode = trackingCode();
  var stored = load();
  if (!stored) stored = { sessionId: id("tv"), first: current, last: current, expiresAt: Date.now() + THIRTY_DAYS };
  else if (hasPaidTouch(current)) { stored.last = current; stored.expiresAt = Date.now() + THIRTY_DAYS; }
  save(stored);

  function post(eventName, properties, eventId) {
    var props = properties || {};
    if (debug) props.tv_debug = true;
    var body = JSON.stringify({ key: key, event_name: eventName, event_id: eventId, session_id: stored.sessionId, event_time: new Date().toISOString(),
      page: { url: location.href, title: document.title }, properties: props, attribution: { first: stored.first, last: stored.last },
      user: { fbc: stored.last.fbc || stored.first.fbc, fbp: readCookie("_fbp") || stored.last.fbp || stored.first.fbp } });
    fetch(endpoint, { method: "POST", headers: { "Content-Type": "application/json" }, body: body, keepalive: true, credentials: "omit" }).then(function (response) { logEvent(eventName, response && response.status); }).catch(function () { logEvent(eventName, "sem resposta"); });
  }
  function pixel(eventName, properties, eventId) {
    if (typeof window.fbq === "function") window.fbq("track", eventName, properties || {}, { eventID: eventId });
  }
  function emit(eventName, properties, eventId) { eventId = eventId || id("evt"); var metaName = { page_view: "PageView", view_content: "ViewContent", initiate_checkout: "InitiateCheckout" }[eventName]; pixel(metaName, properties, eventId); post(eventName, properties, eventId); }
  function allowed(hostname, domains) { return domains.some(function (domain) { return hostname === domain || hostname.endsWith("." + domain); }); }
  function decorate(link, domains) {
    try {
      var url = new URL(link.href, location.href); if (!allowed(url.hostname.toLowerCase(), domains)) return false;
      var data = stored.last || stored.first; trackedKeys.forEach(function (name) { if (data[name]) url.searchParams.set(name, data[name]); });
      if (data.fbc) url.searchParams.set("fbc", data.fbc); if (data.fbp) url.searchParams.set("fbp", data.fbp); url.searchParams.set("tv_session", stored.sessionId);
      // Hotmart returns xcod in purchase.origin; ordinary UTMs are not returned.
      // Preserve third-party source codes instead of silently replacing them.
      if (allowed(url.hostname.toLowerCase(), ["hotmart.com"])) {
        var existingCode = url.searchParams.get("xcod");
        if (!existingCode || /^tvh[0-9a-f]{24}$/.test(existingCode)) url.searchParams.set("xcod", hotmartCode);
      }
      link.href = url.toString(); return true;
    } catch (_) { return false; }
  }
  function loadPixel(pixelId) {
    if (!pixelId) return;
    // Não sobrescreve um fbq de outra ferramenta (por exemplo, UTMify), mas
    // também não deixa de inicializar o Pixel próprio do TrackVendas.
    if (typeof window.fbq !== "function") {
      var f = window.fbq = function () { f.callMethod ? f.callMethod.apply(f, arguments) : f.queue.push(arguments); };
      if (!window._fbq) window._fbq = f; f.push = f; f.loaded = true; f.version = "2.0"; f.queue = [];
      var tag = document.createElement("script"); tag.async = true; tag.src = "https://connect.facebook.net/en_US/fbevents.js"; document.head.appendChild(tag);
    }
    var initialized = window.__trackVendasPixels || (window.__trackVendasPixels = {});
    if (!initialized[pixelId]) {
      window.fbq("init", pixelId);
      initialized[pixelId] = true;
    }
  }

  function logEvent(name, status) { if (!debug) return; dbg.events.push(name + " " + status); renderDebug(); }
  function hostAllowed(list) {
    var host = location.hostname.toLowerCase();
    return list.some(function (item) { item = String(item).toLowerCase(); return host === item || host.endsWith("." + item); });
  }
  // Everything shown comes from textContent, never innerHTML: URLs and UTMs are untrusted text.
  function renderDebug() {
    if (!debug || dbg.closed) return;
    if (!document.body) { document.addEventListener("DOMContentLoaded", renderDebug, { once: true }); return; }
    var box = document.getElementById("tv-debug");
    if (!box) {
      box = document.createElement("div"); box.id = "tv-debug";
      box.style.cssText = "position:fixed;left:8px;right:8px;bottom:8px;max-height:46vh;overflow:auto;z-index:2147483647;background:#0b3b33;color:#fff;font:12px/1.45 system-ui,sans-serif;padding:10px 12px;border-radius:12px;box-shadow:0 8px 30px rgba(0,0,0,.45);word-break:break-word";
      document.body.appendChild(box);
    }
    box.textContent = "";
    function add(label, value, state) {
      var row = document.createElement("div"); row.style.cssText = "margin:3px 0";
      var mark = document.createElement("span"); mark.textContent = state === "ok" ? "✓ " : state === "bad" ? "✗ " : "• ";
      mark.style.color = state === "ok" ? "#6ee7a8" : state === "bad" ? "#ff8a80" : "#cbd5d1";
      var name = document.createElement("strong"); name.textContent = label + ": ";
      var text = document.createElement("span"); text.textContent = value;
      row.appendChild(mark); row.appendChild(name); row.appendChild(text); box.appendChild(row);
    }
    var head = document.createElement("div"); head.textContent = "TrackVendas · modo teste"; head.style.cssText = "font-weight:700;margin-bottom:4px"; box.appendChild(head);
    add("Chave do painel", key.slice(0, 12) + "…", "info");
    add("Configuração do painel", dbg.config, dbg.config === "ok" ? "ok" : dbg.config === "carregando…" ? "info" : "bad");
    if (dbg.trackingDomains) {
      var authorized = dbg.trackingDomains.length === 0 || hostAllowed(dbg.trackingDomains);
      add("Domínio desta página", authorized ? location.hostname + " está autorizado" : location.hostname + " NÃO está nos domínios de rastreamento do painel (" + (dbg.trackingDomains.join(", ") || "nenhum") + ")", authorized ? "ok" : "bad");
    }
    var utms = trackedKeys.filter(function (name) { return current[name]; }).map(function (name) { return name + "=" + current[name]; });
    add("UTMs desta visita", utms.length ? utms.join(" · ") : "nenhum na URL desta visita", utms.length ? "ok" : "bad");
    add("Cookies da Meta", "fbp " + (current.fbp ? "ok" : "ausente") + " · fbc " + (current.fbc ? "ok" : "ausente"), "info");
    if (dbg.checkoutDomains) {
      if (dbg.links.length) {
        var shown = dbg.links.slice(0, 3).map(function (href) { var u = new URL(href); return u.hostname + u.pathname + " com " + Array.from(u.searchParams.keys()).length + " parâmetros"; });
        add("Links de checkout marcados", dbg.links.length + " → " + shown.join("; "), "ok");
      } else {
        add("Links de checkout marcados", "nenhum link para " + (dbg.checkoutDomains.join(", ") || "(sem domínio de checkout cadastrado)") + " nesta página", "bad");
      }
    }
    var refused = dbg.events.some(function (item) { return /403|sem resposta/.test(item); });
    add("Eventos enviados", dbg.events.length ? dbg.events.join(" · ") : "aguardando…", refused ? "bad" : dbg.events.length ? "ok" : "info");
    if (refused) add("Dica", "403 significa que o domínio desta página não está cadastrado no painel.", "bad");
    var close = document.createElement("button"); close.textContent = "Fechar"; close.style.cssText = "margin-top:6px;padding:4px 10px;border:0;border-radius:8px;background:#fff;color:#0b3b33;font:600 12px system-ui";
    close.addEventListener("click", function () { dbg.closed = true; box.parentNode && box.parentNode.removeChild(box); });
    box.appendChild(close);
  }

  fetch(endpoint + "?key=" + encodeURIComponent(key), { credentials: "omit" }).then(function (response) { return response.json(); }).then(function (config) {
    if (config.trackingStartAt && Date.now() < new Date(config.trackingStartAt).getTime()) { dbg.config = "pausado: este painel só começa a rastrear em " + config.trackingStartAt; renderDebug(); return; }
    var domains = (config.checkoutDomains || []).map(function (item) { return String(item).toLowerCase(); });
    (config.pixelIds || (config.pixelId ? [config.pixelId] : [])).forEach(loadPixel);
    document.querySelectorAll("a[href]").forEach(function (link) { if (decorate(link, domains)) dbg.links.push(link.href); });
    dbg.config = "ok"; dbg.trackingDomains = config.trackingDomains || []; dbg.checkoutDomains = domains; renderDebug();
    document.addEventListener("click", function (event) {
      var link = event.target.closest && event.target.closest("a[href]");
      if (link && decorate(link, domains)) emit("initiate_checkout", { content_name: script.dataset.contentName || document.title });
    }, true);
    emit("page_view", {}, hotmartCode);
    emit("view_content", { content_name: script.dataset.contentName || document.title });
  }).catch(function () { dbg.config = "não foi possível carregar (chave inválida ou sem internet)"; renderDebug(); console.warn("[TrackVendas] Não foi possível carregar a configuração."); });
  renderDebug();
})();
