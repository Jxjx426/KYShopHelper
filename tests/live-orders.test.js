'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {randomUUID} = require('node:crypto');
const {writeOrder,discrepancyKey} = require('../live-orders.cjs');

const owner = {id:'owner',role:'owner'};
const line = {productId:'p',name:'Carrot',unit:'kg',quantity:1,billingUnit:'kg',priceSnapshot:'3.25',sourceLine:1};
const order = {id:randomUUID(),restaurantId:'r',restaurant:'Cafe',date:'2026-12-04',sourceText:'Carrot 1kg',lines:[line]};

test('cloud imports require permission, a stable key, catalog items and valid source references before SQL', async () => {
  const tx = {query:()=>assert.fail('unexpected SQL')};
  const change = {action:'import',order};
  await assert.rejects(writeOrder(tx,{id:'s',role:'staff'},change),{statusCode:403});
  await assert.rejects(writeOrder(tx,{...owner,active:false},change),{statusCode:403});
  for (const invalid of [{id:''},{date:'2026-02-30'},{lines:[]},{lines:[{...line,sourceLine:2}]},
    {lines:[{...line,productId:null}]},{lines:[{...line,unit:'box',quantity:1.5}]}]) {
    await assert.rejects(writeOrder(tx,owner,{action:'import',order:{...order,...invalid}}),{statusCode:400});
  }
});

test('live weight confirmation binds the exact quantity, task version and legacy warning key',async () => {
  const statements = [];
  const item = {id:'line',order_id:'order',version:4,task_version:2,ordered_quantity:'2.000',ordered_unit:'kg',
    billing_unit:'kg',price_snapshot:'3.25',task_state:'pending'};
  const tx = {async query(sql,params) {
    if (sql.includes('FROM operation_requests')) return {rows:[]};
    if (sql.includes('FROM order_items i')) return {rows:[item]};
    if (sql.includes('FROM shop WHERE')) return {rows:[{small_weight_percent:'20.00',large_weight_percent:'10.00'}]};
    statements.push({sql,params});
    return {rows:[]};
  }};
  const staff = {id:'picker',role:'staff'};
  const edit = {action:'deliver',requestId:randomUUID(),orderId:'order',lineId:'line',version:4,taskVersion:2,
    quantity:'500',unit:'g',price:'3.25'};
  await assert.rejects(writeOrder(tx,staff,{...edit,taskVersion:1}),{code:'conflict'});
  await assert.rejects(writeOrder(tx,staff,edit),{code:'pick_required'});
  item.task_state='picked';
  await assert.rejects(writeOrder(tx,staff,{...edit,price:'5.00'}),{code:'forbidden'});
  const warning = await writeOrder(tx,staff,edit).catch(error=>error);
  assert.equal(warning.code,'discrepancy_required');
  const accepted = {...edit,acknowledge:true,token:warning.token};
  await assert.rejects(writeOrder(tx,staff,{...accepted,quantity:'600'}),{code:'discrepancy_required'});
  assert.equal(statements.length,0);
  await writeOrder(tx,staff,accepted);
  assert.deepEqual(statements[0].params.slice(0,4),['500','g','1.63','["2","0.5","10"]']);
  assert.ok(statements.some(s=>s.sql.includes('UPDATE picking_tasks') && s.params[0]==='picked'));
  const receipt = statements.find(s=>s.sql.includes('INSERT INTO operation_requests')).params;
  const replay = {async query(sql,params) {
    assert.equal(params[0],receipt[0]);
    return {rows:[{actor_id:receipt[1],payload_hash:receipt[2],response:JSON.parse(receipt[3])}]};
  }};
  assert.deepEqual(await writeOrder(replay,staff,edit),{saved:true,id:'order'});
  await assert.rejects(writeOrder(replay,staff,{...edit,quantity:'600'}),{code:'conflict'});
});

test('warnings include both 20% boundaries, use comparable units and retain stricter legacy limits',()=>{
  const ordered={ordered_unit:'kg',ordered_quantity:'1'};
  const shop={small_weight_percent:30,large_weight_percent:30};
  const key=g=>discrepancyKey(ordered,{quantity:g,unit:'g'},shop);
  assert.equal(key(801),null);
  assert.equal(key(1199),null);
  assert.equal(key(800),'["1","0.8","30"]');
  assert.equal(key(1200),'["1","1.2","30"]');
  assert.equal(discrepancyKey(ordered,{quantity:1150,unit:'g'},{large_weight_percent:10}),'["1","1.15","10"]');
  assert.equal(discrepancyKey({ordered_unit:'包',ordered_quantity:5},{quantity:6,unit:'包'},shop),'["5","6","20"]');
  assert.equal(discrepancyKey({ordered_unit:'包',ordered_quantity:5},{quantity:6,unit:'kg'},shop),null);
});
