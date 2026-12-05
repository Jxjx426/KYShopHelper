'use strict';

// The original ShopHelper schema and picking semantics are pinned at d62d3ed.
const {createHash} = require('node:crypto');

// A single statement sees one catalog snapshot, including inactive records used
// by historical orders. Cast monetary amounts before JSON conversion to retain cents.
async function readCatalog(query) {
  const {rows} = await query(`
    SELECT
      (SELECT json_agg(z ORDER BY z.sort_order,z.id)
         FROM (SELECT id,name,sort_order,active,version FROM shop_private.zones) z) AS zones,
      (SELECT json_agg(r ORDER BY r.name,r.id)
         FROM (SELECT id,name,aliases,active,version FROM shop_private.restaurants) r) AS restaurants,
      (SELECT json_agg(p ORDER BY p.sort_order,p.name,p.id)
         FROM (
           SELECT id,name,english_name,aliases,zone_id,sort_order,active,version,
             COALESCE((
               SELECT json_agg(json_build_object(
                 'orderUnit',u.order_unit,'billingUnit',u.billing_unit,'price',pr.amount::text
               ) ORDER BY u.order_unit)
               FROM shop_private.product_units u
               LEFT JOIN shop_private.prices pr
                 ON pr.product_id=u.product_id AND pr.billing_unit=u.billing_unit
               WHERE u.product_id=products.id
             ),'[]'::json) AS units
           FROM shop_private.products
         ) p) AS products,
      (SELECT json_agg(s ORDER BY s.restaurant_id,s.product_id,s.billing_unit)
         FROM (SELECT restaurant_id,product_id,billing_unit,amount::text AS amount,version
               FROM shop_private.restaurant_prices) s) AS "restaurantPrices"
  `);
  const snapshot = rows[0];
  const catalog = {
    zones:snapshot.zones || [], restaurants:snapshot.restaurants || [],
    products:snapshot.products || [], restaurantPrices:snapshot.restaurantPrices || []
  };
  // ShopHelper versions individual records. The paper book expects a single
  // safe integer that changes even if a special price is removed.
  const hash = createHash('sha256').update(JSON.stringify(catalog)).digest();
  return {...catalog,revision:hash.readUIntBE(0,6)};
}

const sessionSql=parameter=>`SELECT u.id,u.name,u.role,u.can_import,u.can_finalize
  FROM shop_private.sessions s JOIN shop_private.users u ON u.id=s.user_id
  WHERE s.token_hash=${parameter} AND s.expires_at>now() AND u.active AND u.role IN ('owner','admin','staff')`;

async function sessionUser(query,key) {
  const user=(await query(sessionSql('$1'),[key])).rows[0];
  if (!user) throw Object.assign(Error('请重新登录'),{statusCode:401});
  return user;
}

async function listOrders(query,dayOrIds,sessionKey) {
  // A multi-day delivery note needs just the selected orders in one snapshot.
  const filter = Array.isArray(dayOrIds) ? 'o.id=ANY($1::text[])' : 'o.delivery_date=$1::date';
  // One snapshot authenticates the poll and reads its rows. An authorized
  // empty day yields a single null order. A revoked session yields no rows.
  const authenticated=sessionKey!==undefined;
  const source=authenticated ? `(${sessionSql('$2')}) AS viewer LEFT JOIN shop_private.orders o
    ON ${filter} AND o.deleted_at IS NULL` : 'shop_private.orders o';
  const {rows} = await query(`
    SELECT o.id AS order_id,o.restaurant_id,o.restaurant_name,o.delivery_date::text AS day,
           o.created_at,o.version AS order_version,o.finalized_document_id,o.original_text,
           i.id,i.product_id,i.product_name,i.zone_id,z.name AS zone,
           i.ordered_quantity,i.ordered_unit,i.billing_unit,i.price_snapshot::text,
           i.actual_quantity,i.actual_unit,i.actual_confirmed,i.unavailable,i.amount::text,
           i.version,t.version AS task_version,t.state
    FROM ${source}
    LEFT JOIN shop_private.order_items i ON i.order_id=o.id
    LEFT JOIN shop_private.zones z ON z.id=i.zone_id
    LEFT JOIN shop_private.picking_tasks t ON t.order_item_id=i.id
    ${authenticated?'':'WHERE '+filter+' AND o.deleted_at IS NULL'}
    ORDER BY o.created_at DESC,o.id,i.position,i.id
  `,authenticated?[dayOrIds,sessionKey]:[dayOrIds]);
  if (authenticated && !rows.length) throw Object.assign(Error('请重新登录'),{statusCode:401});
  const orders = new Map();
  for (const row of rows) {
    if (row.order_id==null) continue;
    if (!orders.has(row.order_id)) {
      orders.set(row.order_id,{
        id:row.order_id,restaurantId:row.restaurant_id,restaurant:row.restaurant_name,
        date:row.day,createdAt:new Date(row.created_at).toISOString(),version:row.order_version,
        finalizedDocumentId:row.finalized_document_id,sourceText:row.original_text || '',lines:[]
      });
    }
    if (row.id == null) continue;
    const unavailable = row.unavailable || row.state === 'unavailable';
    const confirmed = !unavailable && row.actual_confirmed && row.actual_quantity != null &&
      row.actual_unit && row.price_snapshot != null && row.amount != null;
    orders.get(row.order_id).lines.push({
      id:row.id,productId:row.product_id,name:row.product_name,zoneId:row.zone_id,zone:row.zone || '',
      quantity:Number(row.ordered_quantity),unit:row.ordered_unit,billingUnit:row.billing_unit,
      priceSnapshot:row.price_snapshot,version:row.version,taskVersion:row.task_version,
      picked:unavailable || row.state === 'picked',unavailable,
      actual:confirmed ? {
        quantity:String(Number(row.actual_quantity)),unit:row.actual_unit,
        price:row.price_snapshot,amount:row.amount
      } : null
    });
  }
  return Array.from(orders.values());
}

async function history(query) {
  const {rows} = await query(`
    SELECT delivery_date::text AS day,count(*)::int AS count
    FROM shop_private.orders WHERE deleted_at IS NULL
    GROUP BY delivery_date ORDER BY delivery_date DESC
  `);
  return rows;
}

module.exports = {readCatalog,listOrders,history,sessionUser};
