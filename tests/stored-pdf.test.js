'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const {officialNote} = require('../stored-pdf.cjs');

const original = Buffer.from('%PDF-1.7\nsynthetic archived bytes\n%%EOF');
const hash = createHash('sha256').update(original).digest('hex');
const archived = {finalized_document_id:'doc',number:'D-1',pdf:original,pdf_sha256:hash};

function fixture(row) {
  return {async query(sql,params) {
    assert.deepEqual(params,['order']);
    assert.match(sql,/d\.id=o\.finalized_document_id/);
    assert.match(sql,/d\.order_id=o\.id/);
    assert.match(sql,/d\.superseded_at IS NULL/);
    assert.match(sql,/o\.deleted_at IS NULL/);
    return {rows:row ? [row] : []};
  }};
}

test('returns the exact archived bytes and only treats an unfinalized order as a draft',async()=>{
  assert.deepEqual(await officialNote(fixture(archived),'order'),{number:'D-1',bytes:original});
  assert.equal(await officialNote(fixture({finalized_document_id:null}),'order'),null);
  await assert.rejects(officialNote(fixture(null),'order'),{statusCode:404});
  await assert.rejects(officialNote(fixture({finalized_document_id:'missing'}),'order'),{statusCode:503});
  await assert.rejects(officialNote(fixture({...archived,pdf_sha256:'0'.repeat(64)}),'order'),{statusCode:503});
});

test('reassembles private storage parts in order and rejects incomplete, corrupt or unavailable originals',async t=>{
  const env = {SUPABASE_URL:'https://fixture.supabase.co',SUPABASE_STORAGE_BUCKET:'shop-private',
    SUPABASE_SERVICE_ROLE_KEY:'fixture-only'};
  for (const [name,value] of Object.entries(env)) {
    const previous = process.env[name];
    process.env[name] = value;
    t.after(()=>{ if (previous===undefined) delete process.env[name]; else process.env[name]=previous; });
  }
  const chunks = [original.subarray(0,10),original.subarray(10)];
  const parts = chunks.map((bytes,index)=>({path:'objects/'+hash+'/'+index,size:bytes.length}));
  const row = {...archived,pdf:null,pdf_asset_id:hash,size:String(original.length),mime:'application/pdf',parts};
  const transport = t.mock.method(globalThis,'fetch',async (url,options)=>{
    const index = Number(url.split('/').at(-1));
    assert.equal(url,env.SUPABASE_URL+'/storage/v1/object/shop-private/'+parts[index].path);
    assert.equal(options.redirect,'error');
    assert.equal(options.headers.apikey,env.SUPABASE_SERVICE_ROLE_KEY);
    return new Response(chunks[index]);
  });
  assert.deepEqual(await officialNote(fixture(row),'order'),{number:'D-1',bytes:original});
  await assert.rejects(officialNote(fixture({...row,parts:parts.slice(0,1)}),'order'),{statusCode:503});
  chunks[1]=Buffer.alloc(chunks[1].length);
  await assert.rejects(officialNote(fixture(row),'order'),{statusCode:503});
  transport.mock.mockImplementation(async()=>new Response('private storage error',{status:404}));
  await assert.rejects(officialNote(fixture(row),'order'),error=>error.statusCode===503 && !error.message.includes('private storage error'));
});
