export const atelieMareInteractions=String.raw`
(() => {
  const status = document.querySelector('#mare-feedback');
  const review = document.querySelector('#mare-recover');
  let busy = false, uncertain = false;
  const show = text => { status.firstElementChild.textContent = text; };
  const controls = () => document.querySelectorAll(
    'main select[name="title"], main textarea[name="soul"], main input[type="file"]'
  );
  const field = control => control.labels?.[0]?.firstChild?.textContent.trim();
  async function visit(url, init, label, mutates, submitted) {
    if (busy || uncertain && submitted) return;
    busy = true;
    status.dataset.pending = '';
    review.hidden = true;
    show(label + '… Aguarde a confirmação.');
    try {
      const response = await fetch(url, {...init, signal: AbortSignal.timeout(15000)});
      if (!response.ok) throw Error();
      const disposition = response.headers.get('Content-Disposition');
      if (disposition) {
        const filename = /filename="([\w.-]+)"/.exec(disposition)?.[1];
        if (!filename) throw Error();
        const object = URL.createObjectURL(await response.blob());
        const link = document.createElement('a');
        link.href = object;
        link.download = filename;
        link.click();
        setTimeout(() => URL.revokeObjectURL(object), 1000);
        show('Arquivo recebido. Confira os downloads.');
        return;
      }
      const template = document.createElement('template');
      template.innerHTML = await response.text();
      const next = template.content.querySelector('main[data-mare-version]');
      const current = document.querySelector('main[data-mare-version]');
      if (!next || !current) throw Error();
      const focus = document.activeElement;
      const notice = next.querySelector('[data-mare-notice]');
      const drafts = new Map([...controls()].filter(control => control.form !== submitted || notice).map(control => [
        field(control), control.type === 'file' ? control.files : control.value,
      ]));
      const previews = new Map([...current.querySelectorAll('img[data-mare-proof]')].map(image => [
        image.getAttribute('src') + '|' + image.alt, image,
      ]));
      for (const image of next.querySelectorAll('img[data-mare-proof]')) {
        const key = image.getAttribute('src') + '|' + image.alt;
        const loaded = previews.get(key);
        if (loaded?.complete && loaded.naturalWidth && loaded.loading === image.loading) {
          image.replaceWith(loaded);
          previews.delete(key);
        }
      }
      current.replaceWith(next);
      let nextFocus;
      for (const control of controls()) {
        const value = drafts.get(field(control));
        if (control.type === 'file' && value instanceof FileList) control.files = value;
        if (typeof value === 'string' && (control.tagName !== 'SELECT' ||
          [...control.options].some(option => option.value === value))) control.value = value;
        if (focus?.name === control.name && field(focus) === field(control)) nextFocus = control;
      }
      uncertain = false;
      const target = new URL(url).hash;
      if (target) history.replaceState(history.state, '', target);
      const section = target ? document.getElementById(target.slice(1)) : null;
      const focusTarget = nextFocus || section?.querySelector('h2');
      if (focusTarget) {
        if (!nextFocus) focusTarget.tabIndex = -1;
        focusTarget.focus({preventScroll: true});
      }
      show(notice?.textContent || ('Versão ' + next.dataset.mareVersion + ' confirmada.'));
      notice?.remove();
    } catch {
      uncertain ||= mutates;
      show(uncertain ? 'Resultado pendente. Sua seleção e texto foram mantidos. Consulte a versão antes de reenviar.' :
        'Não foi possível concluir. Sua seleção foi mantida. Tente novamente quando quiser.');
    } finally {
      review.hidden = !uncertain;
      delete status.dataset.pending;
      busy = false;
    }
  }
  document.addEventListener('submit', event => {
    const form = event.target, button = event.submitter;
    if (!form.closest('main[data-mare-version]') || !button?.name) return;
    event.preventDefault();
    if (uncertain) {
      show('Resultado pendente. Consulte a versão antes de reenviar.');
      return;
    }
    const data = new FormData(form, button);
    const reads = ['preview', 'reopen', 'portable'];
    const target = new URL(form.action);
    void visit(target.href, {method: 'POST', body: form.enctype === 'multipart/form-data' ? data : new URLSearchParams(data)},
      button.textContent.trim(), !reads.includes(button.value), form);
  });
  document.addEventListener('click', event => {
    const link = event.target.closest('a[data-mare-export]');
    if (!link || event.button || event.altKey || event.ctrlKey || event.shiftKey || event.metaKey) return;
    event.preventDefault();
    void visit(link.href, {}, link.textContent.trim(), false);
  });
  review.addEventListener('click', () => {
    const url = new URL(location.href);
    url.searchParams.delete('asset');
    void visit(url.href, {}, 'Consultar versão', false);
  });
})();
`;
