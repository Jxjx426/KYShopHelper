const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {openBook} = require('./shared.cjs');
const {deliver,total} = require('./fulfillment');
test('round per delivered line, count shortages as zero and block incomplete totals',()=>{
  const item = {billingUnit:'kg'};
  const line = deliver(item,{action:'deliver',quantity:'5',unit:'g',price:'1.00'});
  assert.equal(total([line,line,deliver(item,{action:'missing'})]),'0.02');
  assert.equal(total([line,item]),null);
  assert.throws(()=>deliver(item,{action:'deliver',quantity:'1',unit:'包',price:'2'}));
  assert.throws(()=>deliver(item,{action:'deliver',quantity:'1',unit:'kg',price:''}));
});
test('two clients share independent edits, reject stale changes and retain a replayed order',t=>{
  const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(),'book-'));
  const a=openBook(dir), b=openBook(dir);
  t.after(()=>{a.close();b.close();fs.rmSync(dir,{recursive:true,force:true});});
  const date='2026-12-04';
  const order={id:'one',date,restaurant:'Demo',createdAt:new Date().toISOString(),
    lines:['a','b'].map(id=>({id,name:id,unit:'kg',quantity:1,zone:'A',picked:false}))};
  a.write({action:'import',order});
  const edit={action:'missing',orderId:'one',lineId:'a',version:0};
  b.write(edit);
  assert.throws(()=>a.write(edit),/conflict/);
  a.write({...edit,lineId:'b'});
  b.write({action:'import',order});
  assert.equal(total(a.list(date)[0].lines),'0.00');
});
