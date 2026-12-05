'use strict';

// Adapted from the pre-event ShopHelper d62d3ed service.ts, imports.server.ts and
// billing.ts. The caller holds the same shop advisory lock for this transaction.
const {randomUUID, createHash} = require('node:crypto');
const Decimal = require('decimal.js');
const {deliver} = require('./fulfillment.js');
const {discrepancyKey,confirmSupply} = require('./supply-warning.cjs');

const hash = text => createHash('sha256').update(text).digest('hex');
const weight = unit => unit === 'kg' || unit === 'g';
const validKey = key => typeof key === 'string' && /^[a-zA-Z0-9-]{16,100}$/.test(key);
function check(ok, message, statusCode = 400, code = 'invalid_order', token) {
  if (!ok) throw Object.assign(Error(message), {statusCode, code, token});
}
function quantity(value, unit) {
  check(/^\d{1,8}(\.\d{1,3})?$/.test(String(value)), '数量最多三位小数。');
  const number = new Decimal(value);
  check(number.gt(0) && (weight(unit) || number.isInteger()), '请核对数量，按件商品须填正整数。');
  return number.toString();
}
async function record(tx, actor, action, entity, details) {
  await tx.query('INSERT INTO change_records(id,actor_id,action,entity_id,details) VALUES($1,$2,$3,$4,$5)',
    [randomUUID(), actor, action, entity, JSON.stringify(details)]);
}

function normalizeOrder(order) {
  check(order && validKey(order.id) && typeof order.restaurantId === 'string' &&
    Array.isArray(order.lines) && order.lines.length && order.lines.length <= 200, '请选择餐馆和目录商品，每单最多 200 行。');
  check(/^\d{4}-\d{2}-\d{2}$/.test(order.date) && Number.isFinite(Date.parse(order.date)) &&
    new Date(order.date).toISOString().slice(0,10) === order.date, '送货日期无效。');
  const source = order.sourceText ?? '';
  check(typeof source === 'string' && source.length <= 20000, '原文最多 20000 字，请拆单。');
  const sourceText = source.replace(/\r\n?/g,'\n');
  const originals = sourceText.split('\n');
  const lines = order.lines.map(line => {
    check(line && typeof line.productId === 'string' && typeof line.unit === 'string', '请选择目录商品和单位。');
    if (sourceText) check(Number.isInteger(line.sourceLine) && line.sourceLine >= 1 &&
      line.sourceLine <= 200 && originals[line.sourceLine-1]?.trim(), '请核对商品的原文行。');
    return {productId:line.productId, name:line.name, unit:line.unit, quantity:quantity(line.quantity,line.unit),
      billingUnit:line.billingUnit, priceSnapshot:line.priceSnapshot, sourceLine:line.sourceLine, sourcePart:line.sourcePart};
  });
  return {restaurantId:order.restaurantId, restaurant:order.restaurant, date:order.date, sourceText, lines};
}

async function importOrder(tx, actor, order, change) {
  const {restaurantId,date,sourceText,lines} = order;
  const restaurant = (await tx.query('SELECT name FROM restaurants WHERE id=$1 AND active',[restaurantId])).rows[0];
  check(restaurant && restaurant.name === order.restaurant, '餐馆已改变，请重新选择。',409);
  const existing = (await tx.query(
    'SELECT id,version,picking_started_at,finalized_document_id FROM orders WHERE restaurant_id=$1 AND delivery_date=$2::date AND deleted_at IS NULL',
    [restaurantId,date])).rows[0];
  check(!existing?.picking_started_at && !existing?.finalized_document_id, '已开始配货或已定稿，无法追加。',409);
  const orderId = existing?.id || randomUUID();
  const previous = existing ? (await tx.query(
    'SELECT * FROM order_items WHERE order_id=$1 ORDER BY position,id',[orderId])).rows : [];
  const rules = (await tx.query(`
    SELECT p.id,p.name,p.zone_id,u.order_unit,u.billing_unit,coalesce(r.amount,b.amount)::text AS price
    FROM products p JOIN product_units u ON u.product_id=p.id
    LEFT JOIN prices b ON b.product_id=p.id AND b.billing_unit=u.billing_unit
    LEFT JOIN restaurant_prices r ON r.product_id=p.id AND r.billing_unit=u.billing_unit AND r.restaurant_id=$1
    WHERE p.active AND p.id=ANY($2::text[])`,[restaurantId,lines.map(line=>line.productId)])).rows;
  const key = (id,unit) => JSON.stringify([id,unit]);
  const available = new Map(rules.map(rule=>[key(rule.id,rule.order_unit),rule]));
  const prior = new Map(previous.map(line=>[key(line.product_id,line.ordered_unit),line]));
  const groups = new Map();
  const draftId = sourceText ? randomUUID() : null;
  const originals = sourceText.split('\n');
  const reviewed = [];
  for (const [index,line] of lines.entries()) {
    const identity = key(line.productId,line.unit);
    const rule = available.get(identity);
    check(rule && rule.name === line.name && rule.billing_unit === line.billingUnit && rule.price === line.priceSnapshot,
      '商品、单位或价格已变化，请刷新后重新核对。',409);
    const old = prior.get(identity);
    check(!old || old.billing_unit === rule.billing_unit,'原单的计价单位已变化，无法追加。',409);
    if (!groups.has(identity)) groups.set(identity,{rule,old,quantity:old?.ordered_quantity || '0',refs:[]});
    const group = groups.get(identity);
    group.quantity = quantity(new Decimal(group.quantity).plus(line.quantity).toString(),line.unit);
    if (draftId) {
      const id = 'line-' + (index+1);
      reviewed.push({id,sourceLine:line.sourceLine,sourceText:originals[line.sourceLine-1],productText:rule.name,
        productId:rule.id,quantity:line.quantity,unit:line.unit,matchedBy:'manual',candidates:[],extractionIssues:[],
        disposition:'item',ignoreReason:'',reviewed:true,saveAlias:false});
      group.refs.push({draftId,lineId:id});
    }
  }
  const sourceHash = hash(sourceText.trim());
  if (existing) {
    const duplicate = draftId && (await tx.query(
      "SELECT 1 FROM import_drafts WHERE restaurant_id=$1 AND delivery_date=$2::date AND source_hash=$3 AND status='confirmed' LIMIT 1",
      [restaurantId,date,sourceHash])).rows.length > 0;
    const token = hash(JSON.stringify([existing,previous,order,Boolean(duplicate)]));
    const resets = [...groups.values()].some(group=>group.old?.actual_confirmed);
    const message = (duplicate ? '相同原文已入单，再追加会重复计量。' : '这家餐馆当天已有订单。') +
      (resets ? '合并后需重新确认实供。' : '') + '同商品同单位沿用原单价，确认追加？';
    check(change.append === true && change.token === token,message,409,'append_required',token);
  } else {
    check(!change.append,'原订单已改变，请重新核对。',409);
    await tx.query('INSERT INTO orders(id,restaurant_id,restaurant_name,delivery_date) VALUES($1,$2,$3,$4)',
      [orderId,restaurantId,restaurant.name,date]);
  }
  let position = previous.length ? previous.at(-1).position+1 : 0;
  for (const group of groups.values()) {
    const refs = JSON.stringify(group.refs);
    if (group.old) {
      await tx.query(`UPDATE order_items SET ordered_quantity=$1,actual_quantity=NULL,actual_unit=NULL,
        actual_confirmed=false,discrepancy_ack=NULL,amount=NULL,source_refs=source_refs || $2::jsonb,
        version=version+1,updated_at=now() WHERE id=$3`,[group.quantity,refs,group.old.id]);
    } else {
      const id = randomUUID();
      const rule = group.rule;
      await tx.query(`INSERT INTO order_items(id,order_id,product_id,product_name,zone_id,position,
        ordered_quantity,ordered_unit,billing_unit,price_snapshot,source_refs)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
        [id,orderId,rule.id,rule.name,rule.zone_id,position++,group.quantity,rule.order_unit,rule.billing_unit,rule.price,refs]);
      await tx.query('INSERT INTO picking_tasks(id,order_item_id) VALUES($1,$2)',[randomUUID(),id]);
    }
  }
  if (existing) await tx.query('UPDATE orders SET version=version+1 WHERE id=$1',[orderId]);
  if (draftId) {
    // Photo originals stay on the capture device. Store their reviewed transcript as text.
    await tx.query(`INSERT INTO import_drafts(id,created_by,restaurant_id,delivery_date,source_kind,original_text,source_hash,
      lines,status,restaurant_acknowledged,source_checked,confirmed_order_id) VALUES($1,$2,$3,$4,'text',$5,$6,$7,'confirmed',true,true,$8)`,
      [draftId,actor,restaurantId,date,sourceText,sourceHash,JSON.stringify(reviewed),orderId]);
    await tx.query("UPDATE orders SET original_text=concat_ws(E'\\n\\n',nullif(original_text,''),$1::text) WHERE id=$2",[sourceText,orderId]);
    await record(tx,actor,'confirmImport',draftId,{orderId,mode:existing?'append':'new',mergedRows:lines.length-groups.size});
  }
  await record(tx,actor,'saveOrder',orderId,{restaurantId,date,itemCount:groups.size,append:Boolean(existing)});
  return {saved:true,id:orderId};
}

function replay(prior,user,fingerprint) {
  check(prior.actor_id===user.id && prior.payload_hash===fingerprint,
    '此操作已提交，请回单簿核对。',409,'conflict');
  return prior.response;
}

function checkCurrent(item) {
  check(item,'订单已修改、删除或定稿，请刷新核对。',409,'conflict');
}

// The caller holds the shop advisory lock. A matching receipt takes precedence
// even if the item has since changed. Only an accepted task update can start
// the order, write the audit event or issue a new receipt.
async function toggle(tx,user,change,key,fingerprint) {
  const {orderId,lineId,version,taskVersion,picked}=change;
  check(typeof picked==='boolean','请先取消缺货并核对配货状态。');
  checkCurrent(Number.isInteger(version) && Number.isInteger(taskVersion));
  const {rows}=await tx.query(`
    WITH prior AS (
      SELECT actor_id,payload_hash,response FROM operation_requests WHERE key=$1
    ), current_item AS (
      SELECT i.id,i.unavailable,i.actual_confirmed FROM order_items i
      JOIN orders o ON o.id=i.order_id JOIN picking_tasks t ON t.order_item_id=i.id
      WHERE i.id=$4 AND o.id=$5 AND o.deleted_at IS NULL AND o.finalized_document_id IS NULL
        AND i.version=$6 AND t.version=$7 AND NOT EXISTS (SELECT 1 FROM prior)
    ), changed AS (
      UPDATE picking_tasks t SET state=CASE WHEN $8 THEN 'picked' ELSE 'pending' END,
        completed_by=CASE WHEN $8 THEN $2::text ELSE NULL END,version=t.version+1,updated_at=now()
      FROM current_item i WHERE t.order_item_id=i.id AND t.version=$7
        AND NOT i.unavailable AND ($8 OR NOT i.actual_confirmed)
      RETURNING t.version
    ), started AS (
      UPDATE orders SET picking_started_at=now(),version=version+1
      WHERE id=$5 AND picking_started_at IS NULL AND $8 AND EXISTS (SELECT 1 FROM changed)
    ), logged AS (
      INSERT INTO change_records(id,actor_id,action,entity_id,details)
      SELECT $9,$2,'setPicking',$4,jsonb_build_object('picked',$8::boolean) FROM changed
    ), issued AS (
      INSERT INTO operation_requests(key,actor_id,payload_hash,response)
      SELECT $1,$2,$3,jsonb_build_object('saved',true,'id',$5::text,'line',
        jsonb_build_object('id',$4::text,'picked',$8::boolean,'unavailable',false,
          'version',$6::int,'taskVersion',version)) FROM changed
      RETURNING response
    )
    SELECT (SELECT row_to_json(prior) FROM prior) AS prior,
      (SELECT row_to_json(current_item) FROM current_item) AS item,
      (SELECT response FROM issued) AS saved`,
    [key,user.id,fingerprint,lineId,orderId,version,taskVersion,picked,randomUUID()]);
  const {prior,item,saved}=rows[0];
  if (prior) return replay(prior,user,fingerprint);
  checkCurrent(item);
  check(!item.unavailable,'请先取消缺货并核对配货状态。');
  check(picked || !item.actual_confirmed,'请先确认清除实供。',409,'reset_required');
  checkCurrent(saved);
  return saved;
}

// Actual quantities require decimal arithmetic and confirmation in JS. Read
// the receipt, current item, price and thresholds once, then persist together.
async function supply(tx,user,change,key,fingerprint) {
  const {rows}=await tx.query(`
    SELECT (SELECT row_to_json(r) FROM operation_requests r WHERE r.key=$1) AS prior,
      i.id,i.order_id,i.version,i.unavailable,i.ordered_quantity,i.ordered_unit,
      i.billing_unit,i.price_snapshot,t.version AS task_version,t.state AS task_state,
      s.small_weight_percent,s.large_weight_percent,coalesce(rp.amount,p.amount)::text AS current_price
    FROM (SELECT 1) seed
    LEFT JOIN orders o ON o.id=$3 AND o.deleted_at IS NULL AND o.finalized_document_id IS NULL
    LEFT JOIN order_items i ON i.id=$2 AND i.order_id=o.id
    LEFT JOIN picking_tasks t ON t.order_item_id=i.id
    LEFT JOIN shop s ON s.id=1
    LEFT JOIN restaurant_prices rp ON rp.restaurant_id=o.restaurant_id AND rp.product_id=i.product_id AND rp.billing_unit=i.billing_unit
    LEFT JOIN prices p ON p.product_id=i.product_id AND p.billing_unit=i.billing_unit`,
    [key,change.lineId,change.orderId]);
  const item=rows[0];
  if (item?.prior) return replay(item.prior,user,fingerprint);
  checkCurrent(item?.id && item.task_state && item.version===change.version && item.task_version===change.taskVersion);
  const audit=[];
  const log=(action,details)=>audit.push({id:randomUUID(),action,details});
  let actual=null,warning=null;
  const unavailable=change.action==='missing';
  if (change.action==='deliver') {
    check(!item.unavailable,'请先取消缺货。');
    check(item.task_state==='picked','请先勾选已拿货。',409,'pick_required');
    try {
      actual=deliver({billingUnit:item.billing_unit},change).actual;
      actual.quantity=quantity(change.quantity,change.unit);
    } catch { throw Object.assign(Error('请核对实供数量、单位和价格。'),{statusCode:400,code:'invalid_amount'}); }
    if (actual.price!==item.price_snapshot) {
      check(['owner','admin'].includes(user.role),'请由店主或管理员更新订单价格。',403,'forbidden');
      check(item.current_price===actual.price,'请使用订单原价或当前目录价格。',409,'price_changed');
      log('refreshPrice',{from:item.price_snapshot,to:actual.price});
    }
    warning=confirmSupply(item,actual,item,change);
    log('saveActual',{actual:actual.quantity,unit:actual.unit,amount:actual.amount});
    log('setPicking',{picked:true});
  } else {
    check(unavailable || change.action==='reset','无效的配货操作。');
    log('setUnavailable',{unavailable});
  }
  const state=actual?'picked':unavailable?'unavailable':'pending';
  const line={id:item.id,picked:state!=='pending',unavailable,version:item.version+1,taskVersion:item.task_version+1,actual};
  if (actual) line.priceSnapshot=actual.price;
  const response={saved:true,id:item.order_id,line};
  await tx.query(`
    WITH item AS (
      UPDATE order_items SET actual_quantity=$1,actual_unit=$2,amount=$3,discrepancy_ack=$4,
        price_snapshot=$5,unavailable=$6,actual_confirmed=$7,version=version+1,updated_at=now()
      WHERE id=$8
    ), task AS (
      UPDATE picking_tasks SET state=$9,completed_by=CASE WHEN $9='pending' THEN NULL ELSE $10::text END,
        version=version+1,updated_at=now() WHERE order_item_id=$8
    ), started AS (
      UPDATE orders SET picking_started_at=now(),version=version+1
      WHERE id=$11 AND picking_started_at IS NULL AND $9<>'pending'
    ), logged AS (
      INSERT INTO change_records(id,actor_id,action,entity_id,details)
      SELECT id,$10,action,$8,details FROM jsonb_to_recordset($12::jsonb) AS e(id text,action text,details jsonb)
    )
    INSERT INTO operation_requests(key,actor_id,payload_hash,response) VALUES($13,$10,$14,$15)`,
    [actual?.quantity ?? null,actual?.unit ?? null,actual?.amount ?? (unavailable?'0.00':null),warning,
      actual?.price ?? item.price_snapshot,unavailable,Boolean(actual),item.id,state,user.id,item.order_id,
      JSON.stringify(audit),key,fingerprint,JSON.stringify(response)]);
  return response;
}

async function writeOrder(tx,user,change) {
  const importing = change?.action === 'import';
  const elevated = ['owner','admin'].includes(user?.role);
  check(user?.id && user.active !== false && (elevated || (user.role === 'staff' && (!importing || user.can_import === true))),
    '此账号没有操作权限。',403,'forbidden');
  const id = importing ? change.order?.id : change?.requestId;
  check(validKey(id),'操作编号无效。');
  const requestKey = 'paper-' + hash((importing?'order:':'pick:') + id);
  const payload = importing ? normalizeOrder(change.order) : {
    action:change.action, orderId:change.orderId, lineId:change.lineId, version:change.version,
    taskVersion:change.taskVersion, picked:change.picked, quantity:change.quantity, unit:change.unit, price:change.price
  };
  const fingerprint = hash(JSON.stringify(payload));
  if (!importing) return change.action==='pick' ? toggle(tx,user,change,requestKey,fingerprint) :
    supply(tx,user,change,requestKey,fingerprint);
  const prior = (await tx.query('SELECT actor_id,payload_hash,response FROM operation_requests WHERE key=$1',[requestKey])).rows[0];
  if (prior) return replay(prior,user,fingerprint);
  const response = await importOrder(tx,user.id,payload,change);
  await tx.query('INSERT INTO operation_requests(key,actor_id,payload_hash,response) VALUES($1,$2,$3,$4)',
    [requestKey,user.id,fingerprint,JSON.stringify(response)]);
  return response;
}

module.exports = {writeOrder,discrepancyKey};
