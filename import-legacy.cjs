'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const { createCatalogStore, validateCatalog } = require('./catalog.js');

const coreTables = ['shop', 'zones', 'restaurants', 'products', 'product_units', 'prices',
  'orders', 'order_items', 'picking_tasks', 'change_records'];
const optionalTables = ['restaurant_prices', 'documents', 'import_drafts', 'import_images', 'extraction_attempts'];

class ImportError extends Error {}

function check(ok, message) {
  if (!ok) throw new ImportError(message);
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

// Stage 3 hashes JSON recursively with localeCompare-sorted object keys; array order is significant.
function canonical(value) {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (!isRecord(value)) return JSON.stringify(value);
  return '{' + Object.keys(value).sort((left, right) => left.localeCompare(right))
    .map(key => JSON.stringify(key) + ':' + canonical(value[key])).join(',') + '}';
}

function sha256(input) {
  return createHash('sha256').update(input).digest('hex');
}

function stageThreeTables(document) {
  check(isRecord(document) && document.format === 'fresh-helper-stage3' && document.schemaVersion === 3,
    '请选择旧版导出的 Stage 3 完整业务备份。');
  const { checksum, ...payload } = document;
  check(typeof checksum === 'string' && checksum === sha256(canonical(payload)), '完整备份校验码不符。');
  check(Object.keys(payload).every(field => ['format', 'schemaVersion', 'exportedAt', 'timezone', 'actors', 'tables'].includes(field))
    && payload.timezone === 'Asia/Kuala_Lumpur' && Number.isFinite(Date.parse(payload.exportedAt)), '备份头无效。');
  check(Array.isArray(payload.actors) && payload.actors.length > 0 && payload.actors.length <= 100
    && payload.actors.every(actor => isRecord(actor) && typeof actor.id === 'string' && typeof actor.name === 'string'
      && Object.keys(actor).every(field => ['id', 'name', 'role'].includes(field))), '备份操作人格式无效。');
  const tables = payload.tables;
  check(isRecord(tables) && coreTables.every(key => Array.isArray(tables[key])), '完整备份缺少业务表。');
  const validTables = new Set([...coreTables, ...optionalTables]);
  let rows = 0;
  for (const [key, records] of Object.entries(tables)) {
    check(validTables.has(key) && Array.isArray(records) && records.every(isRecord), '备份业务表无效。');
    rows += records.length;
  }
  check(rows <= 200000 && tables.shop.length === 1 && tables.shop[0].id === 1, '店铺记录或备份大小无效。');
  return { zones: tables.zones, restaurants: tables.restaurants, products: tables.products,
    units: tables.product_units, prices: tables.prices, restaurantPrices: tables.restaurant_prices ?? [] };
}

function snapshotTables(document) {
  check(isRecord(document) && isRecord(document.catalog) && !('tables' in document),
    '目录快照必须使用旧版 catalog 结构。');
  const { zones, products, units, prices } = document.catalog;
  check([zones, products, units, prices].every(table => Array.isArray(table) && table.every(isRecord)),
    '目录快照缺少货区、商品、单位或价格。');
  return { zones, products, units, prices, restaurants: [], restaurantPrices: [] };
}

function catalogFromTables(tables) {
  const productIds = new Set(tables.products.map(product => product.id));
  const unitsByProduct = new Map();
  const billingKey = row => JSON.stringify([row.product_id, row.billing_unit]);
  const supportedPrices = new Set(tables.units.map(billingKey));
  const prices = new Map();
  for (const row of tables.prices) {
    const key = billingKey(row);
    check(!prices.has(key) && supportedPrices.has(key), '普通价格重复或没有对应计价单位。');
    check(row.amount === null || (typeof row.amount === 'string' && row.amount !== ''), '普通价格格式无效。');
    prices.set(key, row.amount);
  }
  for (const row of tables.units) {
    check(productIds.has(row.product_id), '有单位引用了不存在的商品。');
    if (!unitsByProduct.has(row.product_id)) unitsByProduct.set(row.product_id, []);
    unitsByProduct.get(row.product_id).push({ orderUnit: row.order_unit, billingUnit: row.billing_unit,
      price: prices.get(billingKey(row)) ?? null });
  }
  const products = tables.products.map(product => {
    const rules = unitsByProduct.get(product.id) ?? [];
    rules.sort((a, b) => a.orderUnit.localeCompare(b.orderUnit));
    return { ...product, units: rules };
  });
  return validateCatalog({ zones: tables.zones, restaurants: tables.restaurants, products,
    restaurantPrices: tables.restaurantPrices });
}

function archiveBackup(contents, sourceFile, directory) {
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  if (path.dirname(fs.realpathSync(sourceFile)) === fs.realpathSync(directory)) return;
  const file = path.join(directory, 'stage3-' + sha256(contents) + '.json');
  const temporary = path.join(directory, randomUUID() + '.tmp');
  try {
    fs.writeFileSync(temporary, contents, { flag: 'wx', flush: true, mode: 0o600 });
    try {
      // Publish complete bytes without replacing an earlier archive, including concurrent runs.
      fs.linkSync(temporary, file);
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      check(fs.readFileSync(file).equals(contents), '已存在的归档校验失败。');
    }
  } finally {
    fs.rmSync(temporary, { force: true });
  }
}

function importLegacy(sourceFile, { snapshot = false, directory = path.join(__dirname, '.private') } = {}) {
  const store = createCatalogStore(path.join(directory, 'catalog.json'));
  const expected = store.read().revision;
  const contents = fs.readFileSync(sourceFile);
  let document;
  try {
    document = JSON.parse(contents.toString('utf8').replace(/^\uFEFF/, ''));
  } catch {
    throw new ImportError('无法解析备份 JSON。');
  }
  const tables = snapshot ? snapshotTables(document) : stageThreeTables(document);
  const catalog = catalogFromTables(tables);
  if (!snapshot) archiveBackup(contents, sourceFile, path.join(directory, 'backups'));
  const state = store.importCatalog(catalog, expected);
  return { changed: state.revision !== expected, zones: tables.zones.length, restaurants: tables.restaurants.length,
    products: tables.products.length, units: tables.units.length, prices: tables.prices.length,
    restaurantPrices: tables.restaurantPrices.length };
}

if (require.main === module) {
  try {
    const [file, option, ...extra] = process.argv.slice(2);
    check(file && !file.startsWith('--') && (!option || option === '--snapshot') && !extra.length,
      '用法：node import-legacy.cjs <备份文件> [--snapshot]');
    const n = importLegacy(file, { snapshot: option === '--snapshot' });
    console.log(n.changed ? '目录已导入。' : '目录已一致。', '来源含', n.zones, '个货区、', n.restaurants, '家餐馆、',
      n.products, '个商品、', n.units, '个单位规则、', n.prices, '个普通价格记录、', n.restaurantPrices, '个餐馆专价。');
  } catch (error) {
    const message = error instanceof ImportError || error.statusCode ? error.message : '读写失败，请检查文件和本机目录。';
    console.error('未导入。' + message);
    process.exitCode = 1;
  }
}

module.exports = { importLegacy };
