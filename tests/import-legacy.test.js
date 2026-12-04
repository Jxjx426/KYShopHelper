'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { createHash } = require('node:crypto');
const { importLegacy } = require('../import-legacy.cjs');
const { createCatalogStore, resolvePrice } = require('../catalog.js');

function signed(payload) {
  const canonical = JSON.stringify(payload, (_, value) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
    return Object.fromEntries(Object.keys(value).sort((a, b) => a.localeCompare(b)).map(key => [key, value[key]]));
  });
  return { ...payload, checksum: createHash('sha256').update(canonical).digest('hex') };
}

function fixture() {
  return {
    format: 'fresh-helper-stage3', schemaVersion: 3, timezone: 'Asia/Kuala_Lumpur', exportedAt: '2026-12-01T00:00:00Z',
    actors: [{ id: 'owner', name: '测试', role: 'owner' }],
    tables: {
      shop: [{ id: 1, name: '测试店' }],
      zones: [{ id: 'z', name: '测试区', active: true, sort_order: 1, version: 2 }],
      restaurants: [{ id: 'r', name: '测试餐馆', active: true, aliases: [], version: 3 }],
      products: [{ id: 'p', zone_id: 'z', name: '测试菜', english_name: 'Test', aliases: ['样菜'], active: true,
        sort_order: 1, version: 4 }],
      product_units: [{ product_id: 'p', order_unit: 'kg', billing_unit: 'kg' },
        { product_id: 'p', order_unit: 'g', billing_unit: 'kg' }, { product_id: 'p', order_unit: '包', billing_unit: '包' }],
      prices: [{ product_id: 'p', billing_unit: 'kg', amount: '5.00' }],
      restaurant_prices: [{ restaurant_id: 'r', product_id: 'p', billing_unit: 'kg', amount: '4.20', version: 2 }],
      orders: [], order_items: [], picking_tasks: [], change_records: [],
    }
  };
}

function workspace(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ky-import-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const source = path.join(root, 'source.json');
  const directory = path.join(root, 'private');
  return { source, directory, store: createCatalogStore(path.join(directory, 'catalog.json')),
    run: (value, options = {}) => {
      fs.writeFileSync(source, JSON.stringify(value, null, 2));
      return importLegacy(source, { directory, ...options });
    } };
}

test('complete backup keeps IDs, units, ordinary and special prices; repeat is idempotent and archives exact bytes', t => {
  const w = workspace(t);
  const backup = signed(fixture());
  assert.equal(w.run(backup).changed, true);
  const data = w.store.read();
  const product = data.products[0];
  assert.equal(product.id, 'p');
  assert.deepEqual(product.aliases, ['样菜']);
  assert.equal(product.english_name, 'Test');
  assert.deepEqual(product.units.map(r => r.price).sort(), ['5.00', '5.00', null].sort());
  assert.equal(resolvePrice(data, 'r', 'p', 'kg'), '4.20');
  assert.equal(resolvePrice(data, null, 'p', 'kg'), '5.00');
  assert.equal(resolvePrice(data, null, 'p', '包'), null);
  assert.equal(w.run(backup).changed, false);
  assert.equal(w.store.read().revision, data.revision);
  const dir = path.join(w.directory, 'backups');
  const archives = fs.readdirSync(dir);
  assert.equal(archives.length, 1);
  assert.ok(fs.readFileSync(path.join(dir, archives[0])).equals(fs.readFileSync(w.source)));
  assert.equal(importLegacy(path.join(dir, archives[0]), { directory: w.directory }).changed, false);
  assert.equal(fs.readdirSync(dir).length, 1);
});

test('corrupt checksum, dangling prices, duplicate prices or wrong format cannot replace valid records', t => {
  const w = workspace(t);
  const payload = fixture();
  w.run(signed(payload));
  const original = w.store.read();
  const broken = signed(payload);
  broken.exportedAt = '2026-12-03T00:00:00Z';
  assert.throws(() => w.run(broken), /校验码/);
  assert.throws(() => w.run({ ...broken, schemaVersion: 2 }), /Stage 3/);
  const orphan = fixture();
  orphan.tables.prices[0].product_id = 'missing';
  assert.throws(() => w.run(signed(orphan)), /计价单位/);
  const duplicate = fixture();
  duplicate.tables.prices.push(duplicate.tables.prices[0]);
  assert.throws(() => w.run(signed(duplicate)), /重复/);
  const changed = fixture();
  changed.tables.zones[0].name = '另一区';
  assert.throws(() => w.run(signed(changed)), /不同/);
  assert.deepEqual(w.store.read(), original);
});

test('catalog snapshot is explicit and never populates restaurants or special prices from incidental fields', t => {
  const w = workspace(t);
  const { tables } = fixture();
  const snapshot = { catalog: { zones: tables.zones, products: tables.products, units: tables.product_units,
    prices: tables.prices, restaurants: tables.restaurants, restaurantPrices: tables.restaurant_prices } };
  assert.throws(() => w.run(snapshot), /Stage 3/);
  assert.throws(() => w.run(signed(fixture()), { snapshot: true }), /快照/);
  const summary = w.run(snapshot, { snapshot: true });
  assert.equal(summary.products, 1);
  assert.equal(summary.restaurants, 0);
  assert.deepEqual(w.store.read().restaurantPrices, []);
  assert.equal(fs.existsSync(path.join(w.directory, 'backups')), false);
});
