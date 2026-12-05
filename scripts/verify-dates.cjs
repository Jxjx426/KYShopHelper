'use strict';
// Isolated calendar checks. Pass --screenshots to refresh the README demo images.
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const http=require('node:http');
const {once}=require('node:events');
const root=path.resolve(__dirname,'..');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ky-dates-'));
Object.assign(process.env,{PORT:'0',KYSHOP_LIVE_PORT:'0',KYSHOP_TEAM:'',KYSHOP_DATA_DIR:dir});
const db=require('../shared.cjs').openBook(dir);
const day='2026-12-05';
const cafes=['Kopi Corner','Bamboo Kitchen','Lime Café'];
function add(date,restaurant,n=0) {
  const id=date+'-'+n;
  const lines=['Cucumber','Tomato','Carrot','Lime'].map((name,i)=>({
    id:id+'-'+i,name,quantity:[2,3,1,2][i],unit:'kg',zone:i===3?'Fruit':'Vegetables',picked:false
  }));
  db.write({action:'import',order:{id,date,restaurant,createdAt:date+'T00:00:00Z',lines}});
  if(date!==day)return;
  for(const [i,line] of lines.entries()){
    if(i>=[2,0,4][n])continue;
    const base={orderId:id,lineId:line.id};
    db.write({...base,action:'pick',picked:true,version:0});
    if(n===0 && i===1)continue;
    db.write({...base,action:'deliver',quantity:String(line.quantity),unit:'kg',price:'4.50',version:1});
  }
}
cafes.forEach((name,i)=>add(day,name,i));
for(const d of ['2026-11-28','2026-12-01','2026-12-03'])add(d,cafes[0]);
let server;
const create=http.createServer;
http.createServer=(...args)=>(server=create(...args));
require('../serve.cjs');
http.createServer=create;
async function run(){
  if(!server.listening)await once(server,'listening');
  const browser=await chromium.launch({channel:'chrome'});
  try{
    const p=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
    p.setDefaultTimeout(7000);
    const errors=[];
    p.on('pageerror',e=>errors.push(e.message));
    const base='http://127.0.0.1:'+server.address().port+'/?lang=en#';
    const shot=async name=>{
      assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'horizontal overflow '+name);
      if(!process.argv.includes('--screenshots'))return;
      const folder=path.join(root,'docs/images');
      fs.mkdirSync(folder,{recursive:true});
      await p.screenshot({path:path.join(folder,name+'.png')});
      await p.locator('#language').click();
      if(name==='notes')await p.locator('.note-output select').selectOption('zh');
      await p.screenshot({path:path.join(folder,name+'-zh.png')});
      if(name==='notes')await p.locator('.note-output select').selectOption('en');
      await p.locator('#language').click();
    };
    await p.goto(base+'orders/'+day);
    await p.locator('.entry').first().waitFor();
    await shot('orders');
    await p.locator('#day').click();
    await p.locator('.month-jump').selectOption('2028-02');
    await p.locator('[data-day="2028-02-29"]').click();
    await p.waitForURL('**#orders/2028-02-29');
    await p.locator('#day').filter({hasText:'2028'}).waitFor();
    await p.locator('.history-link').click();
    await p.locator('[data-day="'+day+'"]').click();
    await p.locator('.entry').first().waitFor();
    await p.goto(base+'order/'+day+'/'+day+'-0');
    await p.locator('.pick-row').first().waitFor();
    await shot('picking');
    await p.locator('[data-nav=notes]').click();
    await p.locator('.note-card').filter({hasText:cafes[0]}).click();
    assert.equal(await p.locator('.calendar-day:enabled').count(),3);
    await p.locator('[data-day="2026-12-03"]').click();
    await p.locator('[data-day="2026-12-01"]').click();
    await shot('notes');
    await p.getByLabel('Previous month').click();
    await p.locator('[data-day="2026-11-28"]').click();
    assert.equal(await p.locator('.chosen-day').count(),4);
    await p.locator('.remove-day').first().click();
    await p.locator('#language').click();
    await p.getByText('已选 3 天').waitFor();
    await p.locator('.note-output button').click();
    await p.locator('.note-preview .note-sheets img').nth(2).waitFor({timeout:18000});
    assert.deepEqual(errors,[]);
    console.log('PASS leap day, order history, multi-month selection, language and merged preview');
  }finally{await browser.close();db.close();server.close();server.closeAllConnections();}
}
run().then(()=>process.exit(0),e=>{console.error(e);process.exit(1);});
