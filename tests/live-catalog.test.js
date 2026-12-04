'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {saveCatalog} = require('../live-catalog.cjs');
const {readCatalog} = require('../legacy-read.cjs');

const owner = {id:'owner',role:'owner'};
const zone = {id:'z',name:'Shelf',active:true,sort_order:1,version:1};
const product = {id:'p',name:'Peas',english_name:'Peas',aliases:[],zone_id:'z',active:true,sort_order:1,version:3,
  units:[{orderUnit:'kg',billingUnit:'kg',price:'4.00'}]};

function fixture() {
  const writes = [];
  const catalog = {zones:[zone],restaurants:[{id:'r',name:'Test',aliases:[],active:true,version:1}],
    products:[product],restaurantPrices:[]};
  return {writes,async query(sql,args) {
    if (/^\s*SELECT/.test(sql)) return {rows:[catalog]};
    writes.push({sql,args});
    return {rows:[]};
  }};
}

test('live settings reject staff, stale edits, active-zone removal and inconsistent unit prices before mutation',async()=>{
  const tx = fixture();
  const {revision} = await readCatalog(tx.query);
  const change = {collection:'products',record:product,revision};
  await assert.rejects(saveCatalog(tx,{id:'staff',role:'staff'},change),{statusCode:403});
  await assert.rejects(saveCatalog(tx,owner,{...change,revision:revision+1}),{statusCode:409});
  await assert.rejects(saveCatalog(tx,owner,{...change,record:{...product,version:2}}),{statusCode:409});
  await assert.rejects(saveCatalog(tx,owner,{collection:'zones',revision,record:{...zone,active:false}}),{statusCode:400});
  const units = [...product.units,{orderUnit:'g',billingUnit:'kg',price:'6.00'}];
  await assert.rejects(saveCatalog(tx,owner,{...change,record:{...product,units}}),{statusCode:400});
  assert.deepEqual(tx.writes,[]);
});

test('live product saves share one billing price, retain the original item ID and audit the actor',async()=>{
  const tx = fixture();
  const {revision} = await readCatalog(tx.query);
  const units = [...product.units,{orderUnit:'g',billingUnit:'kg',price:'4'}];
  await saveCatalog(tx,{id:'admin',role:'admin'},{collection:'products',revision,record:{...product,units}});
  assert.equal(tx.writes.filter(write=>write.sql.startsWith('INSERT INTO product_units')).length,2);
  assert.deepEqual(tx.writes.filter(write=>write.sql.startsWith('INSERT INTO prices')).map(row=>row.args),[['p','kg','4.00']]);
  assert.deepEqual(tx.writes.at(-1).args.slice(1,4),['admin','saveProduct','p']);
  assert.ok(tx.writes.every(entry=>!entry.sql.includes('order_items')));
});
