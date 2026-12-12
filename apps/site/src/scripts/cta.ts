import { recordEvent } from "../../../web/lib/product-events";

export function setupCtas(): void {
  const links = document.querySelectorAll<HTMLAnchorElement>("[data-waitlist-cta]");

  for (const link of links) {
    link.addEventListener("click", (event) => {
      const target = document.querySelector<HTMLDetailsElement>("#lista");
      if (!target) return;

      event.preventDefault();
      recordEvent("cta_click");
      target.open = true;
      target.scrollIntoView({ block: "start" });
      target.querySelector("input")?.focus({ preventScroll: true });
    });
  }
}
