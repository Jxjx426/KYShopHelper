'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { createCatalogStore, resolvePrice } = require('../catalog');

function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shop-catalog-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'catalog.json');
  return { file, store: createCatalogStore(file) };
}

function sample() {
  return {
    zones: [{ id: 'z-1', name: '测试架', active: true, sort_order: 8, version: 5 }],
    restaurants: [{ id: 'r-1', name: '测试餐馆', aliases: ['Test cafe'], active: false, version: 7 }],
    products: [{ id: 'p-1', name: '样本', english_name: 'Sample', aliases: ['sample A'], active: true,
      zone_id: 'z-1', sort_order: 13, version: 3, units: [
        { orderUnit: 'g', billingUnit: 'kg', price: '9999999.99' },
        { orderUnit: 'kg', billingUnit: 'kg', price: '9999999.99' },
        { orderUnit: '包', billingUnit: '包', price: null },
      ] }],
    restaurantPrices: [{ restaurant_id: 'r-1', product_id: 'p-1', billing_unit: 'kg', amount: '0.00', version: 22 }],
  };
}

test('read is side-effect free; import preserves legacy references, prices, aliases and inactive records', t => {
  const { store, file } = setup(t);
  assert.deepEqual(store.read(), { revision: 0, zones: [], products: [], restaurants: [], restaurantPrices: [] });
  assert.deepEqual(fs.readdirSync(path.dirname(file)), []);
  const legacy = sample();
  const imported = store.importCatalog(legacy, 0);
  assert.deepEqual(imported, { ...legacy, revision: 1 });
  assert.deepEqual(createCatalogStore(file).read(), imported);
  assert.deepEqual(store.importCatalog(legacy, 1), imported);
  assert.equal(resolvePrice(imported, 'r-1', 'p-1', 'kg'), '0.00');
  assert.equal(resolvePrice(imported, 'another', 'p-1', 'kg'), '9999999.99');
  assert.equal(resolvePrice(imported, 'another', 'p-1', '包'), null);
});

test('single-record saves retain IDs and untouched fields; removing a special price restores the default', t => {
  const { store } = setup(t);
  store.importCatalog(sample(), 0);
  const created = store.save({ collection: 'restaurants', revision: 1, record: { name: '新样本' } });
  const restaurant = created.restaurants[1];
  assert.match(restaurant.id, /^[0-9a-f-]+$/);
  assert.deepEqual(restaurant.aliases, []);
  assert.equal(restaurant.active, true);
  const edited = store.save({ collection: 'products', revision: 2, record: { id: 'p-1', name: '改名' } });
  assert.deepEqual(edited.products[0], { ...sample().products[0], version: 4, name: '改名' });
  const special = sample().restaurantPrices[0];
  const repriced = store.save({ collection: 'restaurantPrices', revision: 3, record: { ...special, amount: '5.2' } });
  assert.equal(resolvePrice(repriced, 'r-1', 'p-1', 'kg'), '5.20');
  const reverted = store.save({ collection: 'restaurantPrices', revision: 4, record: { ...repriced.restaurantPrices[0], amount: '' } });
  assert.deepEqual(reverted.restaurantPrices, []);
  assert.equal(resolvePrice(reverted, 'r-1', 'p-1', 'kg'), '9999999.99');
});

test('invalid price precision, names, billing units and inactive zones leave all records untouched', t => {
  const { store, file } = setup(t);
  store.importCatalog(sample(), 0);
  const original = fs.readFileSync(file);
  const product = sample().products[0];
  const cases = [
    ['products', { id: 'p-1', units: [{ orderUnit: '包', billingUnit: 'kg', price: '1.001' }] }],
    ['products', { id: 'p-1', units: [{ orderUnit: '包', billingUnit: '箱', price: null }] }],
    ['products', { id: 'p-1', units: [product.units[0], { ...product.units[1], price: '0.00' }] }],
    ['products', { id: 'p-1', units: [product.units[0], product.units[0]] }],
    ['restaurants', { name: '测试餐馆' }],
    ['zones', { id: 'z-1', active: false }],
    ['products', { id: 'p-1', zone_id: 'missing' }],
    ['restaurantPrices', { restaurant_id: 'r-1', product_id: 'p-1', billing_unit: '支', amount: '0.00' }],
    ['products', { id: 'p-1', hidden: 'unexpected field' }],
  ];
  for (const [collection, record] of cases) {
    assert.throws(() => store.save({ revision: 1, collection, record }), { statusCode: 400 });
    assert.deepEqual(fs.readFileSync(file), original);
  }
});

test('a duplicate ID conflict aborts a whole merge and unsupported input is never silently dropped', t => {
  const { store, file } = setup(t);
  store.importCatalog(sample(), 0);
  const original = fs.readFileSync(file);
  const conflict = sample();
  conflict.zones.push({ ...conflict.zones[0], id: 'z-2', name: '另一个测试架' });
  conflict.products[0].name = '另一名称';
  assert.throws(() => store.importCatalog(conflict, 1), { statusCode: 409 });
  assert.deepEqual(fs.readFileSync(file), original);
  const unsupported = sample();
  unsupported.shop = {};
  assert.throws(() => store.importCatalog(unsupported, 1), { statusCode: 400 });
  const brokenReference = sample();
  brokenReference.restaurantPrices[0].restaurant_id = 'missing';
  assert.throws(() => store.importCatalog(brokenReference, 1), { statusCode: 400 });
  assert.deepEqual(fs.readFileSync(file), original);
});

test('stale settings saves cannot clobber a newer version; unreadable catalog is never reset', t => {
  const { file, store } = setup(t);
  const other = createCatalogStore(file);
  store.importCatalog(sample(), 0);
  other.save({ revision: 1, collection: 'zones', record: { id: 'z-1', name: '已修改' } });
  assert.throws(() => store.save({ revision: 1, collection: 'restaurants', record: { name: '测试' } }), { statusCode: 409 });
  assert.throws(() => store.save({ revision: 2, collection: 'zones', record: { ...sample().zones[0], name: '旧视图' } }), { statusCode: 409 });
  assert.equal(store.read().zones[0].name, '已修改');
  fs.writeFileSync(file, 'incomplete JSON');
  assert.throws(() => store.read(), { statusCode: 500 });
  assert.throws(() => store.importCatalog(sample(), 0), { statusCode: 500 });
  assert.equal(fs.readFileSync(file, 'utf8'), 'incomplete JSON');
});

test('another process holding the write lock cannot lose updates; a terminated writer releases it', async t => {
  const { store, file } = setup(t);
  store.importCatalog(sample(), 0);
  const script = [
    "const { DatabaseSync } = require('node:sqlite');",
    "const db = new DatabaseSync(process.argv[1]);",
    "db.exec('BEGIN IMMEDIATE');",
    "process.send('locked');",
    "setInterval(() => {}, 30000);",
  ].join('\n');
  const holder = spawn(process.execPath, ['-e', script, file + '.lock.sqlite'], { stdio: ['ignore', 'ignore', 'ignore', 'ipc'] });
  const exit = once(holder, 'exit');
  try {
    await Promise.race([once(holder, 'message'), exit.then(() => {throw Error('lock holder exited early');})]);
    assert.equal(store.read().revision, 1);
    assert.throws(() => store.save({ revision: 1, collection: 'zones', record: { name: '测试区' } }), { statusCode: 409 });
  } finally {
    holder.kill();
    await exit;
  }
  assert.equal(store.save({ revision: 1, collection: 'zones', record: { name: '测试区' } }).revision, 2);
});
