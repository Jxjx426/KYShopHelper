const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {openBook} = require('../shared.cjs');
const {deliver,total,finalTotals} = require('../fulfillment');
test('live delivery previews match original tenth-ringgit rounding after the line subtotal',()=>{
  assert.deepEqual(finalTotals('1.04'),{total:'1.00',rounding:'-0.04'});
  assert.deepEqual(finalTotals('1.05'),{total:'1.10',rounding:'0.05'});
  assert.deepEqual(finalTotals('1.99'),{total:'2.00',rounding:'0.01'});
});
test('round per delivered line, count shortages as zero and block incomplete totals',()=>{
  const item = {billingUnit:'kg'};
  const line = deliver(item,{action:'deliver',quantity:'5',unit:'g',price:'1.00'});
  assert.equal(total([line,line,deliver(item,{action:'missing'})]),'0.02');
  assert.equal(total([line,item]),null);
  assert.throws(()=>deliver(item,{action:'deliver',quantity:'1',unit:'包',price:'2'}));
  assert.throws(()=>deliver(item,{action:'deliver',quantity:'1',unit:'kg',price:''}));
});
test('team access requires the configured account and distinguishes owner from staff',t=>{
  const dir=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'team-'));
  const old=process.env.KYSHOP_TEAM;
  t.after(()=>{
    if (old===undefined) delete process.env.KYSHOP_TEAM;
    else process.env.KYSHOP_TEAM=old;
    fs.rmSync(dir,{recursive:true,force:true});
  });
  const {teamConfig}=require('../team.cjs');
  process.env.KYSHOP_TEAM='';
  assert.equal(teamConfig(dir),null);
  process.env.KYSHOP_TEAM='https://localhost:4173';
  fs.writeFileSync(path.join(dir,'cert.pem'),'fixture');
  fs.writeFileSync(path.join(dir,'key.pem'),'fixture');
  fs.writeFileSync(path.join(dir,'team.json'),JSON.stringify({
    shop:{role:'owner',password:'synthetic-owner'},picker:{role:'staff',password:'synthetic-staff'}
  }));
  const {role}=teamConfig(dir);
  const basic=value=>'Basic '+Buffer.from(value).toString('base64');
  assert.equal(role(),null);
  assert.equal(role(basic('shop:synthetic-staff')),null);
  assert.equal(role(basic('shop:synthetic-owner')),'owner');
  assert.equal(role(basic('picker:synthetic-staff')),'staff');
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
  assert.deepEqual(a.history().map(row=>({...row})),[{day:date,count:1}]);
  a.write({action:'import',order:{...order,id:'two'}});
  a.write({action:'import',order:{...order,id:'three',date:'2026-12-05'}});
  assert.deepEqual(a.noteIndex().map(row=>({...row})),[
    {date:'2026-12-05',restaurant:'Demo',id:'three'},
    {date,restaurant:'Demo',id:'one'}
  ]);
});

test('backup restores prices and quantities to a separate directory without copying account files',async t=>{
  const {copyBook}=require('../backup.cjs');
  const dir=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'restore-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const archive=path.join(dir,'archive'), restored=path.join(dir,'restored');
  fs.writeFileSync(path.join(dir,'catalog.json'),JSON.stringify({revision:0,zones:[],restaurants:[],products:[],restaurantPrices:[]}));
  fs.writeFileSync(path.join(dir,'team.json'),'private');
  const book=openBook(dir);
  const date='2026-12-04';
  book.write({action:'import',order:{id:'a',restaurant:'Demo',date,createdAt:new Date().toISOString(),
    lines:[{id:'l',name:'Test',quantity:1,unit:'kg',zone:'A',picked:false}]}});
  const edit={orderId:'a',lineId:'l',version:0,action:'deliver',quantity:'500',unit:'g',price:'3.25'};
  assert.throws(()=>book.write(edit),/pick_required/);
  book.write({...edit,action:'pick',picked:true});
  assert.equal(book.list(date)[0].lines[0].actual,null);
  edit.version++;
  let token;
  assert.throws(()=>book.write(edit),error=>{
    token=error.token;
    return error.code==='discrepancy_required' && /50%/.test(error.messageEn) && Boolean(token);
  });
  assert.equal(book.list(date)[0].lines[0].actual,null);
  assert.throws(()=>book.write({...edit,quantity:'800',acknowledge:true,token}),{code:'discrepancy_required'});
  book.write({...edit,acknowledge:true,token});
  book.close();
  await copyBook(dir,archive);
  await copyBook(archive,restored);
  await assert.rejects(copyBook(archive,restored),/new directory/);
  assert.equal(fs.existsSync(path.join(restored,'team.json')),false);
  const reopened=openBook(restored);
  assert.equal(total(reopened.list(date)[0].lines),'1.63');
  reopened.close();
});
