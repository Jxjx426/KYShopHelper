'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {finalize}=require('../finalize.cjs');
const {storePdf}=require('../stored-pdf.cjs');
const notes=require('../note-response.cjs');
const {listOrders}=require('../legacy-read.cjs');

const actor={id:'picker',role:'staff',can_finalize:true};
const day='2026-12-04';
async function fixture(changes={}) {
  const item={id:'item',order_id:'order',restaurant_id:'shop',restaurant_name:'Cafe',day,
    created_at:'2026-12-01',product_id:'p',product_name:'黄瓜',english_name:'Cucumber',
    ordered_quantity:'1.000',ordered_unit:'kg',billing_unit:'kg',price_snapshot:'3.25',
    actual_quantity:'1200.000',actual_unit:'g',actual_confirmed:true,amount:'3.90',
    unavailable:false,state:'picked',discrepancy_ack:'["1","1.2","20"]',...changes};
  const writes=[];
  const tx={backend:'memory',async query(sql,args) {
    if (/FOR UPDATE/.test(sql)) return {rows:[{finalized_document_id:item.finalized_document_id}]};
    if (/FROM shop_private.orders|FROM order_items i JOIN products/.test(sql)) return {rows:[item]};
    if (/FROM products/.test(sql)) return {rows:[{id:'p',english_name:'Cucumber'}]};
    if (/FROM shop WHERE/.test(sql)) return {rows:[{name:'Demo',small_weight_percent:'20',large_weight_percent:'20'}]};
    if (/FROM documents d/.test(sql)) return {rows:[]};
    if (/nextval/.test(sql)) return {rows:[{seq:'18'}]};
    if (/INSERT|UPDATE/.test(sql)) {writes.push({sql,args});return {rows:[]};}
    throw Error(sql);
  }};
  const body={id:'order',day,lang:'en',finalChecked:true};
  const orders=await listOrders(tx.query,['order']);
  const sources=notes.selectSources([body],()=>orders,true,'en');
  body.version=notes.noteVersion(await notes.hydrateDrafts(tx,sources,'en'));
  return {tx,body,item,writes};
}

test('finalization checks permission, explicit confirmation, stale preview and duplicate submissions before writing',async()=>{
  const {tx,body,item,writes}=await fixture();
  await assert.rejects(finalize(tx,{...actor,can_finalize:false},body),{statusCode:403});
  await assert.rejects(finalize(tx,actor,{...body,finalChecked:false}),{statusCode:400});
  await assert.rejects(finalize(tx,actor,{...body,lang:'zh'}),{code:'conflict'});
  item.finalized_document_id='existing';
  await assert.rejects(finalize(tx,actor,body),{code:'already_final'});
  assert.deepEqual(writes,[]);
});

test('pending picking, unconfirmed supply, stale amounts and unacknowledged 20% differences block finalization',async()=>{
  for (const changes of [{state:'pending'},{actual_confirmed:false},{amount:'3.89'},{discrepancy_ack:null}]) {
    const {tx,body,writes}=await fixture(changes);
    await assert.rejects(finalize(tx,actor,body),{code:'not_ready'});
    assert.deepEqual(writes,[]);
  }
});

test('authorized finalization saves the numbered English original, legacy snapshot and audit together',async()=>{
  const {tx,body,writes}=await fixture();
  const result=await finalize(tx,actor,body);
  assert.equal(result.number,'DO-20261204-000018');
  assert.equal(result.revision,1);
  const [insert,lock,audit]=writes;
  const snapshot=JSON.parse(insert.args[5]);
  assert.equal(snapshot.draft,false);
  assert.equal(snapshot.items[0].nameEnglish,'Cucumber');
  assert.equal(snapshot.total,'3.90');
  assert.equal(createHash('sha256').update(insert.args[6]).digest('hex'),insert.args[7]);
  assert.deepEqual(lock.args,[result.id,body.id]);
  assert.match(audit.sql,/finalizeOrder/);
  assert.equal(audit.args[1],actor.id);
  const {getDocument}=await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task=getDocument({data:new Uint8Array(insert.args[6])});
  try {
    const page=await (await task.promise).getPage(1);
    const text=(await page.getTextContent()).items.map(i=>i.str).join(' ');
    assert.match(text,/DO-20261204-000018.*Revision 1.*Cucumber.*RM 3\.90/);
    assert.doesNotMatch(text,/DRAFT/);
  } finally {await task.destroy();}
});

test('private storage verifies uploaded bytes before recording a file asset',async t=>{
  for (const [key,value] of Object.entries({SUPABASE_URL:'https://fixture.supabase.co',
    SUPABASE_SERVICE_ROLE_KEY:'fixture',SUPABASE_STORAGE_BUCKET:'shop-private'})) {
    const old=process.env[key];
    process.env[key]=value;
    t.after(()=>{if(old===undefined) delete process.env[key]; else process.env[key]=old;});
  }
  const pdf=Buffer.from('%PDF-synthetic');
  const writes=[];
  const tx={async query(sql,args){
    if (/INSERT/.test(sql)) writes.push(args);
    return {rows:/ AS used/.test(sql) ? [{used:0,staged:0}] : []};
  }};
  let corrupt=true;
  t.mock.method(globalThis,'fetch',async (url,options)=>{
    if (options.method==='POST') {
      assert.equal(options.headers['x-upsert'],'false');
      assert.deepEqual(options.body,pdf);
      return new Response('{}');
    }
    return new Response(corrupt ? Buffer.alloc(pdf.length) : pdf);
  });
  await assert.rejects(storePdf(tx,pdf),{code:'storage_error'});
  assert.equal(writes.length,0);
  corrupt=false;
  const stored=await storePdf(tx,pdf);
  assert.equal(stored.bytes,null);
  assert.equal(stored.assetId,writes[0][0]);
});
