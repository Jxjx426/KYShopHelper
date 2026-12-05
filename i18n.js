(() => {
  'use strict';

  const storageKey = 'shophelper.ui.language';
  const choices = new Set(['en', 'zh']);
  const bindings = new WeakMap();
  const englishUnits = {
    '包': 'pack', '个': 'item', '把': 'bunch', '箱': 'box', '袋': 'bag',
    '粒': 'pc', '条': 'piece', '支': 'stick', '公斤': 'kg', '千克': 'kg',
    '克': 'g', '毫克': 'mg', '升': 'L', '公升': 'L', '毫升': 'mL',
    '斤': 'jin', '两': 'liang'
  };
  const requested = new URL(location.href).searchParams.get('lang');
  let language = choices.has(requested) ? requested : (document.documentElement.lang === 'en' ? 'en' : 'zh');
  try {
    if (choices.has(requested)) localStorage.setItem(storageKey, requested);
    else {
      const saved = localStorage.getItem(storageKey);
      if (choices.has(saved)) language = saved;
    }
  } catch { /* The switch still works for this page if storage is disabled. */ }
  document.documentElement.lang = language === 'en' ? 'en-MY' : 'zh-Hans';

  function t(zh, en) {
    return language === 'en' ? en : zh;
  }

  function unit(raw, lang = language) {
    return lang === 'en' && Object.hasOwn(englishUnits, raw) ? englishUnits[raw] : raw;
  }

  function product(record) {
    return language === 'en' && record.english_name ? record.english_name : record.name;
  }

  function error(message) {
    return language === 'en' ? englishLedgerError(message, raw => unit(raw, 'en')) : message;
  }

  function apply(node, property, resolve) {
    const value = resolve();
    if (property.startsWith('aria-') || !(property in node)) node.setAttribute(property, value);
    else if (node[property] !== value) node[property] = value;
  }

  // Only registered interface strings change. Editable data and event listeners stay in place.
  function bind(node, property, zh, en) {
    const resolve = () => {
      const selected = en === undefined ? zh : t(zh, en);
      return typeof selected === 'function' ? selected() : selected;
    };
    if (!bindings.has(node)) {
      bindings.set(node, new Map());
      node.dataset.localized = '';
    }
    bindings.get(node).set(property, resolve);
    apply(node, property, resolve);
    return node;
  }

  function refresh(root = document) {
    const update = node => bindings.get(node)?.forEach((resolve, prop) => apply(node, prop, resolve));
    update(root);
    root.querySelectorAll('[data-localized]').forEach(update);
  }

  function setLanguage(next) {
    if (!choices.has(next) || next === language) return;
    language = next;
    document.documentElement.lang = t('zh-Hans', 'en-MY');
    try { localStorage.setItem(storageKey, next); } catch { /* Session-only preference. */ }
    const url = new URL(location.href);
    if (url.searchParams.has('lang')) {
      url.searchParams.set('lang', next);
      history.replaceState(history.state, '', url.href);
    }
    refresh();
    document.dispatchEvent(new Event('app-languagechange'));
  }

  globalThis.I18n = {get lang() { return language; }, storageKey, t, unit, product, error, bind, refresh, setLanguage};
})();
