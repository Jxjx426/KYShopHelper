(() => {
  'use strict';

  const unitNames = {
    kg: ['kg', 'kgs', 'kilogram', 'kilograms', '公斤', '千克'],
    g: ['g', 'gm', 'gms', 'gram', 'grams', '克'],
    包: ['包', 'pack', 'packs', 'pkt', 'pkts', 'packet', 'packets'],
    箱: ['箱', 'box', 'boxes'],
    粒: ['粒', 'piece', 'pieces', 'pc', 'pcs', 'biji'],
    条: ['条'],
    支: ['支']
  };
  const canonicalUnits = new Map(Object.entries(unitNames).flatMap(([unit, names]) => names.map(name => [name, unit])));
  const clean = value => String(value ?? '').normalize('NFKC').trim().toLowerCase().replace(/\s+/gu, ' ');

  function addLabel(index, label, product) {
    const key = clean(label);
    if (!key) return;
    if (!index.has(key)) index.set(key, new Set());
    index.get(key).add(product);
  }

  function productLookup(products) {
    const names = new Map();
    const labels = new Map();
    for (const product of products) {
      if (!product.active) continue;
      addLabel(names, product.name, product);
      // The display-only English name is not an extraction alias unless saved as one.
      for (const label of [product.name, ...product.aliases]) addLabel(labels, label, product);
    }
    function candidates(input) {
      const key = clean(input);
      if (names.has(key)) return names.get(key);
      if (labels.has(key)) return labels.get(key);
      // Printed labels may put both languages together. Conflicting halves require a person.
      if (!/[a-z]/i.test(key) || !/\p{Script=Han}/u.test(key)) return new Set();
      const fragments = [key.replace(/[a-z][a-z '\-]*/gi, ' '), key.replace(/[^a-z '\-]/gi, ' ')];
      const found = new Set();
      for (const part of fragments) {
        for (const match of labels.get(clean(part)) || []) found.add(match);
      }
      return found;
    }
    return { candidates, exact: input => labels.has(clean(input)) };
  }

  function normalizeUnit(raw, product) {
    if (['排', '盒'].includes(raw) && product?.units.some(rule => rule.orderUnit === '箱')) {
      const isEgg = [product.name, ...product.aliases].some(label => /^(?:鸡蛋|(?:chicken\s+)?eggs?)(?:\s*[a-z])?$/iu.test(clean(label)));
      if (isEgg) return '箱';
    }
    return canonicalUnits.get(clean(raw)) || '';
  }

  // Quantities are bounded to 8 whole digits and 3 decimal places. Keep a scaled integer
  // through weight conversion so a value such as 0.5 g cannot silently become 0.001 kg.
  function milliQuantity(raw) {
    if (!/^\d{1,8}(?:\.\d{1,3})?$/.test(raw)) return null;
    const [whole, fraction = ''] = raw.split('.');
    const value = Number(whole) * 1000 + Number(fraction.padEnd(3, '0'));
    return value > 0 ? value : null;
  }

  function showQuantity(milli) {
    const whole = Math.floor(milli / 1000);
    const digits = String(milli % 1000).padStart(3, '0').replace(/0+$/, '');
    return digits ? whole + '.' + digits : String(whole);
  }

  function interpret(row, label, rawQuantity, rawUnit, lookup) {
    const matches = lookup.candidates(label);
    const product = matches.size === 1 ? matches.values().next().value : null;
    row.name = product?.name ?? (label.length <= 100 ? label : '');
    row.unit = normalizeUnit(rawUnit, product);
    let milli = milliQuantity(rawQuantity);
    if (milli === null) return row;
    const available = product ? product.units.map(rule => rule.orderUnit) : [];
    let unit = row.unit;
    if (!rawUnit && available.length === 1) unit = available[0];
    if ((unit === 'g' || unit === 'kg') && !available.includes(unit)) {
      const other = unit === 'g' ? 'kg' : 'g';
      if (available.includes(other)) {
        const converted = unit === 'g' ? milli / 1000 : milli * 1000;
        if (Number.isInteger(converted) && converted <= 99999999999) {
          milli = converted;
          unit = other;
        }
      }
    }
    row.unit = unit;
    if (unit && unit !== 'kg' && unit !== 'g' && milli % 1000 !== 0) return row;
    row.quantity = showQuantity(milli);
    if (product && available.includes(unit)) row.status = 'ready';
    return row;
  }

  function parseLine(source, lineNumber, lookup) {
    const row = {lineNumber, source, name: '', quantity: '', unit: '', status: 'review'};
    const content = source.normalize('NFKC').trim()
      .replace(/^(?:\(\d{1,3}\)|\d{1,3}[)、]|\d{1,3}\.(?!\d))\s*/u, '')
      .replace(/^[•*+-]\s+/u, '');
    if (lookup.exact(content)) return interpret(row, content, '', '', lookup);
    const blank = content.match(/^(.+?)\s*[-–—:]\s*$/u);
    if (blank && !/[?？]|看不清|无法辨认|模糊|unreadable/iu.test(content) &&
        (!/\d/.test(blank[1]) || lookup.exact(blank[1]))) {
      row.name = blank[1].trim();
      row.status = 'skip';
      return row;
    }
    const suffix = /(\d+(?:\.\d+)?)\s*([\p{L}]+)?$/u.exec(content);
    if (suffix && suffix.index > 0) {
      const prefix = content.slice(0, suffix.index);
      const label = prefix.trimEnd().replace(/[-:–—×x]$/iu, '').trim();
      if (label) {
        return interpret(row, label, suffix[1], suffix[2] || '', lookup);
      }
    }
    return interpret(row, content, '', '', lookup);
  }

  function parse(text, catalog, restaurant) {
    const sources = text.length <= 20000 ? text.split(/\r\n|\r|\n/) : null;
    if (!sources || sources.length > 200) {
      const error = new RangeError('一次最多 200 行、20000 字，请拆分订单。');
      error.code = 'text_limit';
      throw error;
    }
    const selected = typeof restaurant === 'string' ? (catalog.restaurants || []).find(record =>
      record.id === restaurant || [record.name, ...record.aliases].some(label => clean(label) === clean(restaurant))) : restaurant;
    const restaurantLabels = new Set([selected?.name, ...(selected?.aliases || [])].filter(Boolean).map(clean));
    const lookup = productLookup(catalog.products);
    const rows = [];
    for (const [index, source] of sources.entries()) {
      if (!source.trim()) continue;
      const row = parseLine(source, index + 1, lookup);
      if (!row.quantity && restaurantLabels.has(clean(source)) && lookup.candidates(row.name).size !== 1) {
        row.status = 'skip';
      }
      rows.push(row);
    }
    return rows;
  }

  const api = {parse};
  globalThis.TextOrder = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
