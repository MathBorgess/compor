const keys = ["utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content"] as const;

export function readUtms(search: string) {
  const params = new URLSearchParams(search);
  return Object.fromEntries(keys.flatMap(key => {
    const value = params.get(key)?.trim();
    return value ? [[key, value.slice(0, 120)]] : [];
  }));
}

export function recordEvent(name: "page_view" | "cta_click" | "waitlist_submit" | "reference_added" | "prototype_generated") {
  try {
    const key = "compor:events";
    const attribution = "compor:utms";
    const current = readUtms(location.search);
    if (Object.keys(current).length) sessionStorage.setItem(attribution, new URLSearchParams(current).toString());
    const utms = readUtms(sessionStorage.getItem(attribution) ?? "");
    const stored: unknown = JSON.parse(sessionStorage.getItem(key) ?? "[]");
    sessionStorage.setItem(key, JSON.stringify([...(Array.isArray(stored) ? stored.slice(-39) : []), { name, utms }]));
  } catch {}
}

export function sessionUtms() {
  try { return readUtms(sessionStorage.getItem("compor:utms") ?? location.search); }
  catch { return readUtms(location.search); }
}
