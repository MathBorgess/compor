import { WAITLIST_SUBMIT_TARGET } from "../data/site";
import { recordEvent } from "../../../web/lib/product-events";

export function setupWaitlist(): void {
  const form = document.querySelector<HTMLFormElement>("#waitlist-form");
  const status = document.getElementById("waitlist-status");
  if (!form || !status) return;

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    if (!form.reportValidity()) return;
    const email = String(new FormData(form).get("email") ?? "").trim();
    if (!email) return;
    const target = WAITLIST_SUBMIT_TARGET.startsWith("mailto:")
      ? WAITLIST_SUBMIT_TARGET
      : `mailto:${WAITLIST_SUBMIT_TARGET}`;
    const subject = encodeURIComponent("Lista de teste do Compor");
    const body = encodeURIComponent(`Quero entrar na lista para testar o Compor.\nE-mail: ${email}`);
    recordEvent("waitlist_submit");
    status.textContent = "Nada foi gravado no site. Envie a mensagem pelo seu programa de e-mail para concluir.";
    window.location.href = `${target}?subject=${subject}&body=${body}`;
  });
}
