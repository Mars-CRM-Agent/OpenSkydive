// Site analytics: page views and the clicks that lead to an install (download, GitHub, console, pricing, free trial).
// Cookieless: PostHog keeps its id in sessionStorage for this tab only, records no text, no replays and no
// autocapture, and stays off when the browser sends Do Not Track or Global Privacy Control.
// Events land in the same PostHog project as the console with product=openskydive, so the growth data
// (mars_data ph.events) can line site visits and download clicks up with sign-ins.
(() => {
  if (navigator.doNotTrack === "1" || navigator.globalPrivacyControl === true) return;
  if (!/^(www\.)?openskydive\.bot$/.test(location.hostname)) return;

  // First touch of this tab (sessionStorage only): the channel that brought the visitor to the site. Console,
  // connect and checkout links carry it as utm_* so the console can record the account's sign-up channel once.
  const TOUCH_KEY = "osd_touch";
  const tag = (v) => (/^[a-z0-9][a-z0-9_.-]{0,39}$/.test(v || "") ? v : null);
  const channelOf = (host) =>
    /(^|\.)(t\.co|x\.com|twitter\.com)$/.test(host) ? "x"
      : /(^|\.)github\.com$/.test(host) ? "github"
      : /(^|\.)(google\.[a-z.]+|bing\.com|duckduckgo\.com|baidu\.com|yandex\.[a-z.]+|search\.yahoo\.com)$/.test(host) ? "search"
      : tag(host.replace(/^www\./, "").slice(0, 40)) || "ref";
  let touch = null;
  try { touch = JSON.parse(sessionStorage.getItem(TOUCH_KEY) || "null"); } catch (e) {}
  if (!touch) {
    const q = new URLSearchParams(location.search);
    let ref = "";
    try { ref = document.referrer ? new URL(document.referrer).hostname.toLowerCase() : ""; } catch (e) {}
    const internal = !ref || /(^|\.)openskydive\.bot$/.test(ref);
    touch = {
      source: tag((q.get("utm_source") || "").toLowerCase()) || (internal ? "site" : channelOf(ref)),
      campaign: tag((q.get("utm_campaign") || "").toLowerCase()),
    };
    try { sessionStorage.setItem(TOUCH_KEY, JSON.stringify(touch)); } catch (e) {}
  }
  const decorate = (a, url, placement) => {
    if (url.searchParams.has("utm_source")) return;
    url.searchParams.set("utm_source", touch.source);
    url.searchParams.set("utm_medium", "site");
    if (touch.campaign) url.searchParams.set("utm_campaign", touch.campaign);
    if (placement) url.searchParams.set("utm_content", placement.toLowerCase().replace(/[^a-z0-9_.-]/g, "-").slice(0, 40));
    a.href = url.toString();
  };
  const TOKEN = "phc_AQGJHRbMWPkJSfg9Qg2JkDBhMDcmxmTGek7a6NA3tqem";
  const queue = [];
  let ph = null;
  const capture = (event, props) => (ph ? ph.capture(event, props, { send_instantly: true, transport: "sendBeacon" }) : queue.push([event, props]));

  const s = document.createElement("script");
  s.async = true;
  s.src = "https://us-assets.i.posthog.com/static/array.full.js";
  s.onload = () => {
    if (!window.posthog) return;
    window.posthog.init(TOKEN, {
      api_host: "https://us.i.posthog.com",
      persistence: "sessionStorage",
      person_profiles: "identified_only",
      autocapture: false,
      capture_pageview: true,
      capture_pageleave: true,
      disable_session_recording: true,
      disable_surveys: true,
      mask_all_text: true,
      mask_all_element_attributes: true,
      loaded: (client) => {
        client.register({ product: "openskydive", site_lang: document.documentElement.lang || "en", touch_source: touch.source });
        ph = client;
        for (const [e, p] of queue.splice(0)) capture(e, p);
      },
    });
  };
  document.head.appendChild(s);

  const os = /Windows NT/.test(navigator.userAgent) ? "win" : /Macintosh/.test(navigator.userAgent) ? "mac" : "other";
  document.addEventListener("click", (ev) => {
    const a = ev.target.closest && ev.target.closest("a[href]");
    if (!a) return;
    const url = new URL(a.href, location.href);
    const placement = a.closest("section[id], header, footer, nav")?.id || a.closest("header, footer, nav")?.tagName.toLowerCase() || "";
    const base = { placement, visitor_os: os, label: (a.dataset.track || "").slice(0, 40) };
    if (url.hostname === location.hostname && /^\/(console|openskydive\/(connect|checkout))/.test(url.pathname)) decorate(a, url, placement);
    if (a.dataset.track === "trial") {
      capture("osd_trial_click", base);
    } else if (url.hostname === location.hostname && url.pathname.startsWith("/download/")) {
      const asset = url.pathname.slice("/download/".length);
      capture("osd_download_click", { ...base, asset, platform: asset.endsWith(".dmg") ? "mac" : asset.endsWith(".exe") ? "win" : "other" });
    } else if (url.hostname === "github.com") {
      capture("osd_github_click", { ...base, path: url.pathname.split("/").slice(3, 4).join("") || "repo" });
    } else if (url.hostname === location.hostname && url.pathname.startsWith("/console")) {
      capture("osd_console_click", { ...base, path: url.pathname });
    } else if (/checkout|pricing/.test(url.pathname)) {
      capture("osd_pricing_click", { ...base, path: url.pathname, plan: url.searchParams.get("plan") || null, currency: url.searchParams.get("currency") || null });
    }
  }, { capture: true });
})();
