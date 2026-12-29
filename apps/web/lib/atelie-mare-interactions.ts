export const atelieMareInteractions=String.raw`
(() => {
  const status = document.querySelector('#mare-feedback');
  const review = document.querySelector('#mare-recover');
  let busy = false, uncertain = null;
  const show = text => { status.firstElementChild.textContent = text; };
  const controls = () => document.querySelectorAll(
    'main select[name="title"], main textarea[name="soul"], main input[type="file"]'
  );
  const field = control => control.form.querySelector('button[name=task]')?.value + '/' + control.name;
  function verification(form, task, data) {
    if (['preview', 'reopen', 'portable'].includes(task)) return null;
    const check = new URL(form.action);
    if (task.startsWith('soul-')) check.searchParams.set('soul', 'check');
    else if (task === 'approve_variant') {
      check.searchParams.set('variant', data.get('proof'));
      check.searchParams.set('version', data.get('version'));
    } else check.searchParams.set('receipt', data.get('commandId'));
    return check.href;
  }
  async function visit(url, init, label, lookup, submitted) {
    if (busy || uncertain && submitted) return;
    busy = true;
    delete status.dataset.error;
    status.dataset.pending = '';
    const before = new Map([...controls()].map(control => [control, control.value]));
    review.hidden = true;
    show(label + '… Aguarde a confirmação.');
    let response;
    try {
      response = await fetch(url, {...init, signal: AbortSignal.timeout(15000)});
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
      const saved = next.querySelector('#soul-text')?.value;
      const drafts = new Map([...controls()].filter(control => control.form !== submitted || notice || before.get(control) !== control.value).map(control => [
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
      const scroll = current.scrollTop;
      current.replaceWith(next);
      next.scrollTop = scroll;
      let nextFocus;
      for (const control of controls()) {
        const value = drafts.get(field(control));
        if (control.type === 'file' && value instanceof FileList) control.files = value;
        if (typeof value === 'string' && (control.tagName !== 'SELECT' ||
          [...control.options].some(option => option.value === value))) control.value = value;
        if (focus?.name === control.name && field(focus) === field(control)) nextFocus = control;
      }
      const preferences = next.querySelector('#soul-text');
      if (preferences && preferences.value !== saved) {
        const detail = document.createElement('details');
        const summary = document.createElement('summary');
        summary.textContent = 'Rascunho local diferente do SOUL salvo. Conferir versão salva';
        const snapshot = document.createElement('p');
        snapshot.textContent = saved || 'Sem texto salvo.';
        detail.append(summary, snapshot);
        preferences.form.before(detail);
      }
      uncertain = null;
      const target = new URL(url).hash;
      if (target) history.replaceState(history.state, '', target);
      const section = target ? document.getElementById(target.slice(1)) : null;
      const focusTarget = nextFocus || section?.querySelector('h2');
      if (focusTarget) {
        if (!nextFocus) focusTarget.tabIndex = -1;
        focusTarget.focus({preventScroll: true});
        focusTarget.scrollIntoView({block: 'nearest'});
      }
      show(notice?.textContent || ('Versão ' + next.dataset.mareVersion + ' confirmada.'));
      notice?.remove();
    } catch {
      status.dataset.error = '';
      if (init.body?.get?.('task') === 'reopen') {
        const alert = document.querySelector('#mare-reopen-error');
        for (const label of document.querySelectorAll('[data-mare-previous]')) {
          label.textContent = label.dataset.marePrevious;
        }
        const reason = response?.headers.get('X-Mare-Error') === 'image-unavailable'
          ? 'A imagem necessária para conferir o SVG está indisponível.' : 'Tente novamente.';
        alert.textContent = 'Não foi possível abrir “' + init.body.get('svg').name + '”. ' + reason;
        alert.hidden = false;
        show('Falha ao reabrir o SVG.');
        alert.scrollIntoView({block: 'nearest'});
        return;
      }
      uncertain ||= lookup;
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
    const target = new URL(form.action);
    void visit(target.href, {method: 'POST', body: form.enctype === 'multipart/form-data' ? data : new URLSearchParams(data)},
      button.textContent.trim(), verification(form, button.value, data), form);
  });
  document.addEventListener('click', event => {
    const link = event.target.closest('a[data-mare-export]');
    if (!link || event.button || event.altKey || event.ctrlKey || event.shiftKey || event.metaKey) return;
    event.preventDefault();
    void visit(link.href, {}, link.textContent.trim(), false);
  });
  review.addEventListener('click', () => {
    if (uncertain) void visit(uncertain, {}, 'Consultar versão', null);
  });
})();
`;
