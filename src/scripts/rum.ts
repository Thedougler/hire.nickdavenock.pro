// Real user monitoring (RUM), sent to this site's own server (no third party, no cookies): one page view, then each Core
// Web Vital as the browser settles it. The server turns these into Prometheus metrics.
import { onCLS, onFCP, onINP, onLCP, onTTFB, type Metric } from "web-vitals";

type Beacon =
  | { kind: "view"; path: string; referrer: string; width: number }
  | { kind: "vital"; name: Metric["name"]; value: number; rating: Metric["rating"]; nav: string; width: number };

export function referrerHost(referrer: string, ownHost: string): string {
  try {
    const host = new URL(referrer).hostname;
    return host === ownHost ? "" : host;
  } catch {
    return "";
  }
}

export function startRum(send: (b: Beacon) => void = beacon): void {
  const width = window.innerWidth;
  send({ kind: "view", path: location.pathname, referrer: referrerHost(document.referrer, location.hostname), width });
  const report = (m: Metric) =>
    send({ kind: "vital", name: m.name, value: m.value, rating: m.rating, nav: m.navigationType, width });
  onLCP(report);
  onINP(report);
  onCLS(report);
  onFCP(report);
  onTTFB(report);
}

function beacon(b: Beacon): void {
  const body = JSON.stringify(b);
  if (!navigator.sendBeacon?.("/api/rum", new Blob([body], { type: "application/json" }))) {
    void fetch("/api/rum", {
      method: "POST",
      body,
      keepalive: true,
      headers: { "content-type": "application/json" },
    }).catch(() => {});
  }
}
