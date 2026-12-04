'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {PDFDocument}=require('pdf-lib');
const {parameters,selectSources,sendNote}=require('../note-response.cjs');

const days=[{day:'2026-12-01',id:'a'},{day:'2026-12-03',id:'b'}];
const rows=days.map(({day,id})=>({id,date:day,restaurant:'茶室',restaurantId:'r',lines:[]}));
const url=items=>'/api/note?'+new URLSearchParams({items:JSON.stringify(items),lang:'en'});
async function response(sources,path='/api/note') {
  const result={};
  await sendNote({
    writeHead(status,headers) { Object.assign(result,{status,headers}); },
    end(bytes) { result.bytes=bytes; }
  },sources,path);
  return result;
}

test('note selection validates dates, sorts nonconsecutive days and supports single links',()=>{
  assert.deepEqual(parameters(url([...days].reverse())),{items:days,lang:'en'});
  assert.deepEqual(parameters('/api/note?day=2026-12-01&id=a'),{items:[days[0]],lang:'zh'});
  for (const items of [[],null,[null],[days[0],days[0]],[{id:'a',day:'2026-02-30'}]]) {
    assert.throws(()=>parameters(url(items)),{statusCode:400});
  }
  assert.throws(()=>parameters('/api/note?items=['),{statusCode:400});
});

test('never combine different customers, even with the same display name, or substitute missing orders',()=>{
  const changed=[rows[0],{...rows[1],restaurantId:'other'}];
  assert.throws(()=>selectSources(days,()=>changed,true,'zh'),{statusCode:400});
  assert.throws(()=>selectSources(days,()=>[rows[0]],true,'zh'),{statusCode:404});
  changed[1].restaurant='Other';
  assert.throws(()=>selectSources(days,()=>changed,false,'zh'),{statusCode:400});
  const local=selectSources(days,()=>[...rows,{...rows[0],id:'extra'}],false,'en');
  assert.deepEqual(local.map(s=>s.orders.length),[2,1]);
});

test('single archives stay byte-identical, bundles preserve all pages and version checks detect changes',async()=>{
  const original=await PDFDocument.create();
  original.addPage([333,500]);
  original.addPage([444,500]);
  const bytes=Buffer.from(await original.save());
  const sources=selectSources(days,()=>rows,true,'en');
  sources[0].official={bytes,number:'DN-01'};
  const single=await response([sources[0]]);
  assert.equal(single.headers['X-Note-Kind'],'official');
  assert.deepEqual(single.bytes,bytes);
  const merged=await response(sources);
  assert.equal(merged.headers['X-Note-Kind'],'mixed');
  assert.match(decodeURIComponent(merged.headers['X-Note-Name']),/2026-12-01_2026-12-03-茶室/);
  const doc=await PDFDocument.load(merged.bytes);
  assert.deepEqual(doc.getPages().map(page=>Math.round(page.getWidth())),[333,444,595]);
  const check=()=>response(sources,'/api/note?check=1');
  const current=await check();
  assert.equal(current.status,204);
  assert.equal(current.bytes,undefined);
  assert.equal(current.headers['X-Note-Version'],merged.headers['X-Note-Version']);
  sources[0].official={digest:require('node:crypto').createHash('sha256').update(bytes).digest('hex')};
  assert.equal((await check()).headers['X-Note-Version'],merged.headers['X-Note-Version']);
  sources[1].shopName='Changed';
  assert.notEqual((await check()).headers['X-Note-Version'],merged.headers['X-Note-Version']);
});
