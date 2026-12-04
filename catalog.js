'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { isDeepStrictEqual } = require('node:util');

const collections = ['zones', 'restaurants', 'products', 'restaurantPrices'];
const units = new Set(['kg', 'g', '包', '箱', '粒', '条', '支']);
const fields = {
  zones: ['id', 'name', 'sort_order', 'active', 'version'],
  restaurants: ['id', 'name', 'aliases', 'active', 'version'],
  products: ['id', 'name', 'english_name', 'aliases', 'zone_id', 'sort_order', 'active', 'version', 'units'],
  restaurantPrices: ['restaurant_id', 'product_id', 'billing_unit', 'amount', 'version'],
};

function ensure(ok, message, statusCode = 400) {
  if (!ok) throw Object.assign(new Error(message), { statusCode });
}

function checkFields(record, allowed) {
  ensure(record && typeof record === 'object' && !Array.isArray(record), '资料格式无效。');
  ensure(Object.keys(record).every(key => allowed.includes(key)), '资料含未识别的字段，请检查来源版本。');
}

function id(value) {
  ensure(typeof value === 'string' && value.trim() && value.length <= 100, '资料编号无效。');
  return value;
}

function name(value) {
  ensure(typeof value === 'string' && value.trim() && value.trim().length <= 80, '请输入 1 至 80 字的名称。');
  return value.trim();
}

function integer(value, min) {
  ensure(Number.isSafeInteger(value) && value >= min, '版本或排序数值无效。');
  return value;
}

function money(value) {
  if (value === null || value === '') return null;
  ensure(typeof value === 'string' && /^\d{1,7}(\.\d{1,2})?$/.test(value), '价格请输入非负金额，最多两位小数。');
  const [whole, fraction = ''] = value.split('.');
  return whole.replace(/^0+(?=\d)/, '') + '.' + fraction.padEnd(2, '0');
}

function unit(value) {
  ensure(units.has(value), '单位无效。');
  return value;
}

function unitRules(input) {
  ensure(Array.isArray(input) && input.length && input.length <= units.size, '请设置商品的订购和计价单位。');
  const orderUnits = new Set();
  const prices = new Map();
  return input.map(rule => {
    checkFields(rule, ['orderUnit', 'billingUnit', 'price']);
    const orderUnit = unit(rule.orderUnit);
    const billingUnit = unit(rule.billingUnit);
    ensure(!orderUnits.has(orderUnit), '同一订购单位只能设置一次。');
    ensure(billingUnit === 'kg' || (orderUnit !== 'g' && billingUnit === orderUnit), '重量按公斤计价，按件订购可按原单位或公斤计价。');
    const price = money(rule.price);
    ensure(!prices.has(billingUnit) || prices.get(billingUnit) === price, '同一计价单位的默认价须相同。');
    orderUnits.add(orderUnit);
    prices.set(billingUnit, price);
    return { orderUnit, billingUnit, price };
  });
}

function normalize(collection, input) {
  checkFields(input, fields[collection]);
  const version = integer(input.version, 1);
  if (collection === 'restaurantPrices') {
    const amount = money(input.amount);
    ensure(amount !== null, '餐馆专价不能为空。');
    return { restaurant_id: id(input.restaurant_id), product_id: id(input.product_id),
      billing_unit: unit(input.billing_unit), amount, version };
  }
  ensure(typeof input.active === 'boolean', '请指定启用状态。');
  const record = { id: id(input.id), name: name(input.name), active: input.active, version };
  if (collection !== 'restaurants') record.sort_order = integer(input.sort_order, 0);
  if (collection !== 'zones') {
    ensure(Array.isArray(input.aliases), '别名格式无效。');
    record.aliases = input.aliases.map(name);
  }
  if (collection === 'products') {
    const english = input.english_name;
    ensure(english == null || (typeof english === 'string' && english.trim().length <= 80 &&
      !/[\x00-\x1f]/.test(english)), '英文名须为单行，最多 80 字。');
    record.english_name = english?.trim() || null;
    record.zone_id = id(input.zone_id);
    record.units = unitRules(input.units);
  }
  return record;
}

function key(collection, record) {
  if (collection !== 'restaurantPrices') return record.id;
  return JSON.stringify([record.restaurant_id, record.product_id, record.billing_unit]);
}

function validateCatalog(input) {
  checkFields(input, ['revision', ...collections]);
  const state = { revision: integer(input.revision ?? 0, 0) };
  for (const collection of collections) {
    ensure(Array.isArray(input[collection]), '目录缺少资料表。');
    const keys = new Set();
    const names = new Set();
    state[collection] = input[collection].map(raw => {
      const record = normalize(collection, raw);
      const identity = key(collection, record);
      ensure(!keys.has(identity), '目录含重复编号或专价。');
      keys.add(identity);
      if (record.name) {
        const lowerName = record.name.toLowerCase();
        ensure(!names.has(lowerName), '此名称已在同类资料中使用。');
        names.add(lowerName);
      }
      return record;
    });
  }
  const zones = new Map(state.zones.map(zone => [zone.id, zone]));
  const restaurants = new Set(state.restaurants.map(restaurant => restaurant.id));
  const products = new Set(state.products.map(product => product.id));
  for (const product of state.products) {
    const zone = zones.get(product.zone_id);
    ensure(zone, '商品所属货区不存在。');
    ensure(!product.active || zone.active, '启用的商品须使用启用中的货区。');
  }
  for (const price of state.restaurantPrices) {
    ensure(restaurants.has(price.restaurant_id) && products.has(price.product_id), '餐馆专价引用的餐馆或商品不存在。');
  }
  return state;
}

function readFile(file) {
  let raw;
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return { revision: 0, zones: [], restaurants: [], products: [], restaurantPrices: [] };
    throw error;
  }
  try {
    const parsed = JSON.parse(raw);
    integer(parsed.revision, 0);
    return validateCatalog(parsed);
  } catch {
    ensure(false, '本机目录文件无法验证，原资料已保留。', 500);
  }
}

function atomicWrite(file, state) {
  const temp = file + '.' + randomUUID() + '.tmp';
  try {
    fs.writeFileSync(temp, JSON.stringify(state), { encoding: 'utf8', mode: 0o600, flag: 'wx', flush: true });
    fs.renameSync(temp, file);
  } finally {
    fs.rmSync(temp, { force: true });
  }
}

function createCatalogStore(file) {
  function update(expected, change) {
    integer(expected, 0);
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    // SQLite releases the OS lock even if the server or the importing process exits mid-write.
    const { DatabaseSync } = require('node:sqlite');
    const guard = new DatabaseSync(file + '.lock.sqlite', { timeout: 250 });
    try {
      guard.exec('BEGIN IMMEDIATE');
      const state = readFile(file);
      ensure(expected === state.revision, '资料已在别处更新，请重新读取。', 409);
      if (!change(state)) return state;
      state.revision++;
      const next = validateCatalog(state);
      atomicWrite(file, next);
      return next;
    } catch (error) {
      if (error.errcode === 5 || error.errcode === 6) ensure(false, '资料正在保存，请稍后重试。', 409);
      throw error;
    } finally {
      guard.close();
    }
  }

  function save(input) {
    checkFields(input, ['revision', 'collection', 'record']);
    const { revision, collection, record } = input;
    ensure(collections.includes(collection), '资料类型无效。');
    checkFields(record, fields[collection]);
    return update(revision, state => {
      const records = state[collection];
      const index = records.findIndex(row => key(collection, row) === key(collection, record));
      const previous = records[index];
      if (record.version !== undefined) {
        ensure(record.version === (previous?.version ?? 0), '这条资料已变化，请重新读取。', 409);
      }
      if (collection === 'restaurantPrices') {
        id(record.restaurant_id);
        id(record.product_id);
        unit(record.billing_unit);
        if (money(record.amount) === null) {
          if (index < 0) return false;
          records.splice(index, 1);
          return true;
        }
        const product = state.products.find(row => row.id === record.product_id);
        ensure(product?.units.some(rule => rule.billingUnit === record.billing_unit), '商品未设置此计价单位。');
      } else {
        ensure(!record.id || previous, '此资料已不存在，请重新读取。', 409);
      }
      let base = previous;
      if (!base && collection !== 'restaurantPrices') {
        base = { id: randomUUID(), active: true };
        if (collection !== 'zones') base.aliases = [];
        if (collection !== 'restaurants') base.sort_order = records.reduce((max, row) => Math.max(max, row.sort_order), 0) + 1;
      }
      const next = normalize(collection, { ...base, ...record, version: (previous?.version ?? 0) + 1 });
      if (index < 0) records.push(next);
      else records[index] = next;
      return true;
    });
  }

  function importCatalog(input, expectedRevision) {
    const incoming = validateCatalog(input);
    return update(expectedRevision, state => {
      let changed = false;
      for (const collection of collections) {
        const existing = new Map(state[collection].map(row => [key(collection, row), row]));
        for (const row of incoming[collection]) {
          const previous = existing.get(key(collection, row));
          ensure(!previous || isDeepStrictEqual(previous, row), '旧资料与本机同一编号内容不同，导入已取消。', 409);
          if (!previous) {
            state[collection].push(row);
            changed = true;
          }
        }
      }
      return changed;
    });
  }

  return { read: () => readFile(file), save, importCatalog };
}

function resolvePrice(catalog, restaurantId, productId, billingUnit) {
  const special = catalog.restaurantPrices.find(row => row.restaurant_id === restaurantId &&
    row.product_id === productId && row.billing_unit === billingUnit);
  if (special) return special.amount;
  const product = catalog.products.find(row => row.id === productId);
  return product?.units.find(row => row.billingUnit === billingUnit)?.price ?? null;
}

module.exports = { createCatalogStore, validateCatalog, resolvePrice, normalize };
