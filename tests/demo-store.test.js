'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const Ledger = require('../ledger.js');
const OrderCatalog = require('../order-catalog.js');
const Fulfillment = require('../fulfillment.js');
const source = fs.readFileSync(require.resolve('../demo-store.js'), 'utf8');
const today = Ledger.today();
const dayPath = '/api/orders?day=' + today;

function browser(data = new Map(), respond) {
  const window = {DemoPDF: {respond}};
  const localStorage = {
    getItem: k => data.get(k) ?? null,
    setItem: (k, v) => data.set(k, v),
    removeItem: k => data.delete(k)
  };
  vm.runInNewContext(source, {window, localStorage, Ledger, OrderCatalog, Fulfillment, URL, crypto});
  return window.DemoStore;
}

test('demo only reads its own key, rejects cloud operations, and gives the PDF renderer both sample days', async () => {
  const data = new Map([['unrelated', 'untouched']]);
  const demo = browser(data, (url, orders, catalog) => ({status: 200, body: {url, orders, catalog}}));
  assert.equal((await demo.handle('/api/role')).body.cloud, false);
  for (const path of ['/api/scan', '/api/finalize', '/api/login'])
    assert.equal((await demo.handle(path, 'POST', {})).status, 404);
  const history = (await demo.handle('/api/history')).body;
  assert.equal(history.length, 2);
  assert.equal(history[0].day, today);
  assert.equal(history[0].count, 2);
  assert.equal((await demo.handle('/api/note-index')).body.length, 4);
  const {url, orders, catalog} = (await demo.handle('/api/note?lang=en')).body;
  assert.equal(url.searchParams.get('lang'), 'en');
  assert.equal(orders.length, 4);
  assert.equal(OrderCatalog.lookup(catalog.products, 'timun').name, 'Cucumber');
  assert.equal(orders.flatMap(o => o.lines).filter(l => !l.actual).length, 1);
  demo.reset();
  assert.deepEqual([...data], [['unrelated', 'untouched']]);
});

test('pick first, acknowledge exactly 20% in grams, reject stale edits and changed confirmations', async () => {
  const data = new Map();
  const {handle} = browser(data);
  const order = (await handle(dayPath)).body.find(o => o.restaurant === 'Kopi Corner');
  const line = order.lines.find(l => l.name === 'Cucumber');
  const post = change => handle(dayPath, 'POST', JSON.stringify({orderId: order.id, lineId: line.id, ...change}));
  const supply = {action: 'deliver', version: 0, quantity: '1600', unit: 'g', price: '5'};
  assert.equal((await post(supply)).status, 409);
  assert.equal((await post({action: 'pick', picked: true, version: 0})).status, 200);
  assert.equal((await post(supply)).status, 409);
  supply.version++;
  const warning = await post(supply);
  assert.equal(warning.status, 422);
  assert.match(warning.body.messageEn, /20%/);
  const confirmed = {...supply, token: warning.body.token, acknowledge: true};
  assert.equal((await post({...confirmed, price: '6'})).status, 422);
  assert.equal((await post(confirmed)).body.line.actual.amount, '8.00');
  assert.equal((await post(confirmed)).status, 409);
  const saved = (await browser(data).handle(dayPath)).body.find(o => o.id === order.id);
  assert.equal(Fulfillment.total(saved.lines), '26.00');
  assert.equal((await post({...supply, version: 2, quantity: '1601'})).status, 200);
  assert.equal((await post({action: 'missing', version: 3})).body.line.unavailable, true);
  assert.equal((await post({action: 'reset', version: 4})).body.line.picked, false);
});

test('demo catalog changes affect new imports only and retries do not duplicate orders', async () => {
  const {handle} = browser();
  const catalog = (await handle('/api/catalog')).body;
  const edit = {revision: catalog.revision, collection: 'restaurantPrices',
    record: {restaurant_id: 'kopi', product_id: 'cucumber', billing_unit: 'kg', amount: '4'}};
  const updated = await handle('/api/catalog', 'POST', edit);
  assert.equal(updated.status, 200);
  assert.equal((await handle('/api/catalog', 'POST', edit)).status, 409);
  const draft = OrderCatalog.link({date: today, restaurant: 'Kopi',
    lines: [{name: 'timun', quantity: 3, unit: 'kg'}]}, updated.body);
  const order = Ledger.buildOrder(draft, 'demo-import');
  for (let i = 0; i < 2; i++)
    assert.equal((await handle(dayPath, 'POST', {action: 'import', order})).status, 200);
  const orders = (await handle(dayPath)).body;
  assert.equal(orders.length, 3);
  assert.equal(orders[0].lines[0].priceSnapshot, '4.00');
  assert.equal(orders[1].lines[0].priceSnapshot, '5.00');
  assert.equal((await handle('/api/note-index')).body.length, 4);
});
