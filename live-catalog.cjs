'use strict';

// Settings rules, audit actions and price version sequence follow the original
// ShopHelper service.ts at d62d3ed. The caller holds its shared transaction lock.
const {randomUUID} = require('node:crypto');
const {normalize} = require('./catalog.js');
const {readCatalog} = require('./legacy-read.cjs');

function check(ok, message, statusCode = 400) {
  if (!ok) throw Object.assign(new Error(message), {statusCode});
}

const conflict = '资料已在别处更新，请重新读取。';

async function savePrice(tx, catalog, input) {
  const remove = input.amount === null || input.amount === '';
  const price = normalize('restaurantPrices', {...input, amount:remove ? '0' : input.amount, version:1});
  const {restaurant_id, product_id, billing_unit} = price;
  const key = [restaurant_id, product_id, billing_unit];
  const old = catalog.restaurantPrices.find(row => row.restaurant_id === restaurant_id &&
    row.product_id === product_id && row.billing_unit === billing_unit);
  if (input.version !== undefined) check(input.version === (old?.version ?? 0), conflict, 409);
  check(catalog.restaurants.some(row => row.id === restaurant_id), '请选择有效餐馆。');
  const product = catalog.products.find(row => row.id === product_id);
  check(product?.units.some(unit => unit.billingUnit === billing_unit), '商品未设置此计价单位。');
  if (remove) {
    if (!old) return null;
    await tx.query('DELETE FROM restaurant_prices WHERE restaurant_id=$1 AND product_id=$2 AND billing_unit=$3', key);
  } else {
    await tx.query(`INSERT INTO restaurant_prices(restaurant_id,product_id,billing_unit,amount,version)
      VALUES ($1,$2,$3,$4,nextval('restaurant_price_version'))
      ON CONFLICT(restaurant_id,product_id,billing_unit)
      DO UPDATE SET amount=excluded.amount,version=excluded.version`, [...key,price.amount]);
  }
  return ['saveRestaurantPrice', restaurant_id, {productId:product_id, unit:billing_unit, price:remove ? null : price.amount}];
}

async function saveProduct(tx, catalog, item) {
  const zone = catalog.zones.find(row => row.id === item.zone_id);
  check(zone && (!item.active || zone.active), '启用的商品须放在启用的货区。');
  await tx.query(`INSERT INTO products(id,name,aliases,english_name,zone_id,sort_order,active,version)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
    ON CONFLICT(id) DO UPDATE SET name=excluded.name, aliases=excluded.aliases,
      english_name=excluded.english_name, zone_id=excluded.zone_id, sort_order=excluded.sort_order,
      active=excluded.active, version=excluded.version`,
    [item.id,item.name,item.aliases,item.english_name,item.zone_id,item.sort_order,item.active,item.version]);
  await tx.query('DELETE FROM product_units WHERE product_id=$1', [item.id]);
  await tx.query('DELETE FROM prices WHERE product_id=$1', [item.id]);
  const prices = new Map();
  for (const unit of item.units) {
    await tx.query('INSERT INTO product_units(product_id,order_unit,billing_unit) VALUES ($1,$2,$3)',
      [item.id,unit.orderUnit,unit.billingUnit]);
    prices.set(unit.billingUnit,unit.price);
  }
  for (const [unit,amount] of prices) {
    await tx.query('INSERT INTO prices(product_id,billing_unit,amount) VALUES ($1,$2,$3)', [item.id,unit,amount]);
  }
  return ['saveProduct',item.id,{name:item.name,englishName:item.english_name || '',units:item.units}];
}

async function saveEntity(tx, catalog, collection, input) {
  const old = catalog[collection].find(row => row.id === input.id);
  check(input.id === undefined || (old && input.version === old.version), conflict, 409);
  const item = normalize(collection, {...old,...input,id:old?.id || randomUUID(),version:(old?.version ?? 0)+1});
  check(!item.aliases || item.aliases.length <= 60, '别名最多 60 个。');
  check(item.sort_order === undefined || item.sort_order <= 9999, '排序须在 0 到 9999 之间。');
  if (collection === 'products') return saveProduct(tx,catalog,item);
  const details = {name:item.name,active:item.active};
  if (collection === 'zones') {
    check(item.active || !catalog.products.some(row => row.active && row.zone_id === item.id),
      '该货区仍有启用的商品。');
    await tx.query(`INSERT INTO zones(id,name,sort_order,active,version) VALUES ($1,$2,$3,$4,$5)
      ON CONFLICT(id) DO UPDATE SET name=excluded.name,sort_order=excluded.sort_order,
        active=excluded.active,version=excluded.version`, [item.id,item.name,item.sort_order,item.active,item.version]);
    return ['saveZone',item.id,details];
  }
  await tx.query(`INSERT INTO restaurants(id,name,aliases,active,version) VALUES ($1,$2,$3,$4,$5)
    ON CONFLICT(id) DO UPDATE SET name=excluded.name,aliases=excluded.aliases,
      active=excluded.active,version=excluded.version`, [item.id,item.name,item.aliases,item.active,item.version]);
  return ['saveRestaurant',item.id,details];
}

async function saveCatalog(tx, user, change) {
  check(user?.id && ['owner','admin'].includes(user.role), '此账号没有修改店铺资料的权限。', 403);
  const {collection,record,revision} = change || {};
  check(['zones','restaurants','products','restaurantPrices'].includes(collection) &&
    record && typeof record === 'object' && !Array.isArray(record), '资料格式无效。');
  const query = (sql,params) => tx.query(sql,params);
  const catalog = await readCatalog(query);
  check(revision === catalog.revision, conflict, 409);
  try {
    const event = collection === 'restaurantPrices'
      ? await savePrice(tx,catalog,record)
      : await saveEntity(tx,catalog,collection,record);
    if (!event) return catalog;
    const [action,id,details] = event;
    await tx.query('INSERT INTO change_records(id,actor_id,action,entity_id,details) VALUES ($1,$2,$3,$4,$5)',
      [randomUUID(),user.id,action,id,JSON.stringify(details)]);
    return await readCatalog(query);
  } catch (error) {
    if (error.code === '23505') throw Object.assign(new Error('名称已存在，请检查后再试。'),{statusCode:409});
    if (error.code === '23503') throw Object.assign(new Error(conflict),{statusCode:409});
    throw error;
  }
}

module.exports = {saveCatalog};
