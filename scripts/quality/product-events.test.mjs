import assert from 'node:assert/strict';
import test from 'node:test';
import { readUtms, recordEvent, sessionUtms } from '../../apps/web/lib/product-events.ts';

test('UTMs only include known campaign fields and no empty values', () => {
  assert.deepEqual(readUtms(''), {});
  assert.deepEqual(readUtms('?utm_campaign=refer%C3%AAncias&utm_content=%20&email=x%40example.org'), {
    utm_campaign: 'referências',
  });
});

test('events keep session attribution without recording form data', () => {
  const values = new Map();
  globalThis.location = { search: '?utm_source=paper&utm_medium=referral&email=x%40example.org' };
  globalThis.sessionStorage = { getItem: key => values.get(key), setItem: (key, value) => values.set(key, value) };
  try {
    recordEvent('page_view');
    globalThis.location.search = '';
    for (const event of ['cta_click', 'waitlist_submit', 'reference_added', 'prototype_generated']) recordEvent(event);
    const utms = { utm_source: 'paper', utm_medium: 'referral' };
    assert.deepEqual(sessionUtms(), utms);
    assert.deepEqual(JSON.parse(values.get('compor:events')), [
      'page_view', 'cta_click', 'waitlist_submit', 'reference_added', 'prototype_generated',
    ].map(name => ({ name, utms })));
    values.set('compor:events', '{');
    assert.doesNotThrow(() => recordEvent('page_view'));
    globalThis.sessionStorage.getItem = () => { throw Error('Storage denied'); };
    globalThis.location.search = '?utm_source=fallback';
    assert.doesNotThrow(() => recordEvent('page_view'));
    assert.deepEqual(sessionUtms(), { utm_source: 'fallback' });
  } finally {
    delete globalThis.location;
    delete globalThis.sessionStorage;
  }
});
