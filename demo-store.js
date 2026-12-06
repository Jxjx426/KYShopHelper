// Loaded only on the standalone demo origin. Nothing here calls a server.
(() => {
  'use strict';
  const key = 'ky-demo-store-v1';
  const ok = body => ({status: 200, body});
  function requireThat(condition, status = 400, message = 'Invalid demo data') {
    if (!condition) throw Object.assign(Error(message), {status});
  }
  const current = condition => requireThat(condition, 409, 'Refresh and check your changes.');
  const weight = unit => unit === 'kg' || unit === 'g';

  function seed() {
    const today = Ledger.today();
    const yesterday = new Date(Date.parse(today) - 86400000).toISOString().slice(0, 10);
    const entity = (id, name, extra) => ({id, name, version: 1, active: true, ...extra});
    const product = (id, name, aliases, price, zone_id = 'produce') =>
      entity(id, name, {aliases, english_name: name, zone_id, sort_order: 1,
        units: ['kg', 'g'].map(orderUnit => ({orderUnit, billingUnit: 'kg', price}))});
    const catalog = {
      revision: 1,
      zones: [entity('produce', 'Fresh produce', {sort_order: 1}), entity('fruit', 'Fruit', {sort_order: 2})],
      restaurants: [entity('kopi', 'Kopi Corner', {aliases: ['Kopi', '咖啡角']}),
        entity('garden', 'Garden Noodles', {aliases: ['Garden', '花园面馆']})],
      products: [
        product('cucumber', 'Cucumber', ['timun', '黄瓜', 'cucumbers'], '5.00'),
        product('tomato', 'Tomatoes', ['tomato', '番茄', '西红柿'], '6.00'),
        product('carrot', 'Carrot', ['carrots', '胡萝卜', '红萝卜'], '4.00'),
        product('apple', 'Apple', ['apples', '苹果'], '9.00', 'fruit')
      ],
      restaurantPrices: [{restaurant_id: 'garden', product_id: 'tomato', billing_unit: 'kg', amount: '5.50', version: 1}]
    };
    const orders = [];
    for (const date of [today, yesterday]) {
      for (const restaurant of catalog.restaurants) {
        const lines = [{name: restaurant.id === 'kopi' ? 'Cucumber' : 'Carrot', quantity: 2, unit: 'kg'},
          {name: 'Tomatoes', quantity: 3, unit: 'kg'}];
        const draft = OrderCatalog.link({date, restaurant: restaurant.name, lines}, catalog);
        const order = Ledger.buildOrder(draft, restaurant.id + '-' + date);
        order.createdAt = date + 'T00:00:00.000Z';
        order.sourceText = [restaurant.name, restaurant.id === 'kopi' ? 'timun 2kg' : 'carrot 2kg', 'tomatoes 3kg'].join('\n');
        order.lines = order.lines.map(line => {
          const pending = {...line, version: 0, actual: null, unavailable: false};
          if (date === today && line.productId === 'cucumber') return pending;
          return Fulfillment.deliver(pending, {action: 'deliver', quantity: line.quantity,
            unit: line.unit, price: line.priceSnapshot});
        });
        orders.push(order);
      }
    }
    return {catalog, orders};
  }

  function load() {
    const raw = localStorage.getItem(key);
    if (raw !== null) return JSON.parse(raw);
    const state = seed();
    localStorage.setItem(key, JSON.stringify(state));
    return state;
  }

  function amount(value) {
    if (value == null || value === '') return null;
    requireThat(/^\d{1,7}(\.\d{1,2})?$/.test(value));
    return Number(value).toFixed(2);
  }
  function editCatalog(catalog, {collection, record, revision}) {
    current(revision === catalog.revision);
    requireThat(['restaurants', 'products', 'zones', 'restaurantPrices'].includes(collection));
    const rows = catalog[collection];
    const special = collection === 'restaurantPrices';
    const index = rows.findIndex(row => special
      ? ['restaurant_id', 'product_id', 'billing_unit'].every(k => row[k] === record[k])
      : row.id === record.id);
    const old = rows[index];
    current((!record.id || old) && (record.version === undefined || record.version === (old?.version ?? 0)));
    const next = {...old, ...record, version: (old?.version ?? 0) + 1};
    if (special) {
      next.amount = amount(next.amount);
      if (next.amount === null) {
        if (old) { rows.splice(index, 1); catalog.revision++; }
        return catalog;
      }
      requireThat(catalog.restaurants.some(r => r.id === next.restaurant_id) &&
        catalog.products.some(p => p.id === next.product_id && p.units.some(u => u.billingUnit === next.billing_unit)));
    } else {
      if (!old) next.id = crypto.randomUUID();
      next.active ??= true;
      next.name = next.name.trim();
      requireThat(next.name && !rows.some(r => r !== old && r.name.toLowerCase() === next.name.toLowerCase()));
      if (collection !== 'zones') next.aliases ??= [];
      if (collection !== 'restaurants') next.sort_order ??= rows.length + 1;
      if (collection === 'zones' && !next.active)
        requireThat(!catalog.products.some(p => p.active && p.zone_id === next.id));
      if (collection === 'products') {
        requireThat(catalog.zones.some(z => z.id === next.zone_id && (!next.active || z.active)));
        requireThat(next.units.length && new Set(next.units.map(u => u.orderUnit)).size === next.units.length);
        next.units = next.units.map(u => ({...u, price: amount(u.price)}));
        requireThat(next.units.every(u => next.units.every(v => v.billingUnit !== u.billingUnit || v.price === u.price)));
      }
    }
    if (old) rows[index] = next;
    else rows.push(next);
    catalog.revision++;
    return catalog;
  }

  function warning(line, actual, change) {
    if (line.unit !== actual.unit && !(weight(line.unit) && weight(actual.unit))) return;
    // Compare integer thousandths in a common unit so exactly 20% always prompts.
    const scaled = ({quantity, unit}) => BigInt(Math.round(Number(quantity) * 1000)) * (unit === 'kg' ? 1000n : 1n);
    const ordered = scaled(line), supplied = scaled(actual);
    const delta = supplied < ordered ? ordered - supplied : supplied - ordered;
    if (!ordered || delta * 5n < ordered) return;
    // This is a browser confirmation fingerprint, never a credential.
    const token = JSON.stringify([change.orderId, line.id, line.version, actual]);
    if (change.acknowledge === true && change.token === token) return;
    const percent = Number((delta * 10000n + ordered - 1n) / ordered) / 100 + '%';
    const a = line.quantity + ' ' + line.unit, b = actual.quantity + ' ' + actual.unit;
    return {status: 422, body: {code: 'discrepancy_required', token,
      message: '订购 ' + a + '，实供 ' + b + '，相差 ' + percent + '。确认保存？',
      messageEn: 'Ordered ' + a + ', supplied ' + b + ' (' + percent + ' difference). Save?'}};
  }

  function editOrders(orders, change) {
    if (change.action === 'import') {
      const input = change.order;
      requireThat(input.id && input.lines?.length);
      const old = orders.find(o => o.id === input.id);
      if (old) {
        current(old.restaurant === input.restaurant && old.date === input.date && old.lines.length === input.lines.length &&
          old.lines.every((line, i) => ['id', 'name', 'quantity', 'unit'].every(k => line[k] === input.lines[i][k])));
      } else {
        // Validate the same fields as a manual order while preserving Ledger line IDs for retries.
        const order = Ledger.buildOrder(input, input.id);
        requireThat(new Set(input.lines.map(l => l.id)).size === input.lines.length);
        order.createdAt = input.createdAt || order.createdAt;
        if (typeof input.sourceText === 'string') order.sourceText = input.sourceText;
        if (typeof input.sourceImageId === 'string') order.sourceImageId = input.sourceImageId;
        order.lines = order.lines.map((line, i) => ({...line, id: input.lines[i].id,
          picked: input.lines[i].picked === true, version: 0, actual: null, unavailable: false}));
        orders.unshift(order);
      }
      return ok({saved: true, id: input.id});
    }
    const order = orders.find(o => o.id === change.orderId);
    current(order);
    const index = order.lines.findIndex(l => l.id === change.lineId);
    const line = order.lines[index];
    current(line && line.version === change.version);
    let next;
    if (change.action === 'pick') {
      current(typeof change.picked === 'boolean' && !line.unavailable && (change.picked || !line.actual));
      next = {...line, picked: change.picked};
    } else {
      if (change.action === 'deliver') current(line.picked && !line.unavailable);
      next = Fulfillment.deliver(line, change);
      if (next.actual) {
        const prompt = warning(line, next.actual, change);
        if (prompt) return prompt;
      }
    }
    next.version++;
    order.lines[index] = next;
    return ok({saved: true, line: next});
  }

  function read(url) {
    const {orders, catalog} = load();
    switch (url.pathname) {
      case '/api/catalog': return ok(catalog);
      case '/api/orders': return ok(orders.filter(o => o.date === url.searchParams.get('day')));
      case '/api/history': {
        const counts = new Map();
        for (const {date} of orders) counts.set(date, (counts.get(date) || 0) + 1);
        return ok([...counts].sort(([a], [b]) => b.localeCompare(a)).map(([day, count]) => ({day, count})));
      }
      case '/api/note-index': {
        const rows = new Map();
        for (const {date, restaurant, id} of orders)
          rows.set(JSON.stringify([date, restaurant]), {date, restaurant, id});
        return ok([...rows.values()].sort((a, b) => b.date.localeCompare(a.date)));
      }
      case '/api/note': return window.DemoPDF.respond(url, orders, catalog);
      default: return unavailable();
    }
  }
  const unavailable = () => ({status: 404, body: {error: 'Unavailable in the offline demo.'}});
  async function handle(path, method = 'GET', body) {
    try {
      const url = new URL(path, 'https://demo.invalid');
      if (method === 'GET' && url.pathname === '/api/role')
        return ok({cloud: false, role: 'owner', demo: true, canFinalize: true});
      if (method === 'GET') return await read(url);
      if (method !== 'POST' || !['/api/orders', '/api/catalog'].includes(url.pathname)) return unavailable();
      const change = typeof body === 'string' ? JSON.parse(body) : body;
      const write = () => {
        const state = load();
        const result = url.pathname === '/api/orders' ? editOrders(state.orders, change) : ok(editCatalog(state.catalog, change));
        if (result.status === 200) localStorage.setItem(key, JSON.stringify(state));
        return result;
      };
      const locks = window.navigator?.locks;
      return locks ? await locks.request(key, write) : write();
    } catch (error) {
      return {status: error.status || 400, body: {error: error.message}};
    }
  }
  window.DemoStore = {handle, reset: () => localStorage.removeItem(key)};
})();
