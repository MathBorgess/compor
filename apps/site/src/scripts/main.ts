import { setupCtas } from "./cta";
import { startExample } from "./example-post";
import { setupWaitlist } from "./waitlist";
import { recordEvent, sessionUtms } from "../../../web/lib/product-events";

export function start(): void {
  recordEvent("page_view");
  const link = document.querySelector<HTMLAnchorElement>("[data-open-studio]");
  if (link) {
    const target = new URL(link.href);
    for (const [key, value] of Object.entries(sessionUtms())) target.searchParams.set(key, value);
    link.href = target.href;
  }
  setupCtas();
  setupWaitlist();
  startExample();
}
