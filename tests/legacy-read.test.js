'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {readCatalog,listOrders,history} = require('../legacy-read.cjs');
const {total} = require('../fulfillment.js');

test('a single authenticated poll distinguishes an empty day from a revoked session',async()=>{
  const day='2026-12-05';
  let calls=0;
  const empty=await listOrders(async(sql,args)=>{
    calls++;
    assert.deepEqual(args,[day,'session-digest']);
    assert.match(sql,/s\.expires_at>now\(\) AND u\.active/);
    return {rows:[{order_id:null}]};
  },day,'session-digest');
  assert.equal(calls,1);
  assert.deepEqual(empty,[]);
  await assert.rejects(listOrders(async()=>({rows:[]}),day,'revoked'),{statusCode:401});
});

test('legacy catalog revision includes removal of a special price and retains inactive products',async()=>{
  const snapshot = {
    zones:null,restaurants:null,products:[{id:'p',active:false}],
    restaurantPrices:[{product_id:'p',amount:'0.00'}]
  };
  const query = async()=>({rows:[snapshot]});
  const catalog = await readCatalog(query);
  assert.equal(catalog.products[0].active,false);
  assert.deepEqual(catalog.zones,[]);
  assert.equal((await readCatalog(query)).revision,catalog.revision);
  snapshot.restaurantPrices = null;
  assert.notEqual((await readCatalog(query)).revision,catalog.revision);
});

test('legacy task progress, confirmed amounts and item versions remain independent',async()=>{
  const day = '2026-12-04';
  const row = {
    order_id:'o',restaurant_id:'r',restaurant_name:'Demo',day,created_at:'2026-12-03T18:00:00Z',
    order_version:4,finalized_document_id:null,id:'i',product_id:'p',product_name:'Peas',
    zone_id:'z',zone:'Shelf',ordered_quantity:'500.000',ordered_unit:'g',billing_unit:'kg',
    price_snapshot:'3.50',actual_quantity:'480.000',actual_unit:'g',actual_confirmed:true,
    unavailable:false,amount:'1.68',version:2,task_version:3,state:'picked'
  };
  const orders = await listOrders(async(sql,params)=>{
    assert.deepEqual(params,[day]);
    assert.match(sql,/deleted_at IS NULL/);
    return {rows:[row,{...row,id:'missing',state:'unavailable'},
      {...row,id:'pending',actual_confirmed:false}]};
  },day);
  assert.equal(orders.length,1);
  const [picked,missing,pending] = orders[0].lines;
  assert.equal(picked.version,2);
  assert.equal(picked.taskVersion,3);
  assert.equal(picked.quantity,500);
  assert.deepEqual(picked.actual,{quantity:'480',unit:'g',price:'3.50',amount:'1.68'});
  assert.equal(missing.unavailable,true);
  assert.equal(total([picked,missing]),'1.68');
  assert.equal(pending.picked,true);
  assert.equal(total([pending]),null);
  assert.deepEqual(await history(async sql=>{
    assert.match(sql,/deleted_at IS NULL/);
    return {rows:[{day,count:1}]};
  }),[{day,count:1}]);
});
