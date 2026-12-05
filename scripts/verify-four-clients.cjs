'use strict';

// Run with Node 24, Chrome, Playwright (on NODE_PATH or installed locally),
// and KYSHOP_LEGACY_ROOT pointing at a ShopHelper 1.0 checkout with npm ci.
// node scripts/verify-four-clients.cjs
// For the Netlify path first run node scripts/build-site.cjs, then
// node scripts/verify-four-clients.cjs --netlify
// Only the database adapter is replaced. All requests use the normal browser UI,
// HTTP endpoints, authentication, order validation, and PDF implementation.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const net=require('node:net');
const http=require('node:http');
const {once}=require('node:events');
const {createRequire}=require('node:module');
const {randomUUID,scryptSync}=require('node:crypto');
const {chromium}=require('playwright');
const netlify=process.argv.includes('--netlify');
const legacy=path.resolve(process.env.KYSHOP_LEGACY_ROOT || path.join(__dirname,'../../ShopHelper'));
const {PGlite}=createRequire(path.join(legacy,'package.json'))('@electric-sql/pglite');
const day='2026-12-04';
const names=['Carrot','Cucumber','Onion','Radish'];
const accounts=names.map((_,i)=>({name:'tester'+i,password:randomUUID()}));
const lines=names.map((name,i)=>({name,productId:'p'+i,quantity:'1',unit:'kg',billingUnit:'kg',priceSnapshot:'2.00'}));

async function seed(db) {
  const file=fs.readFileSync(path.join(legacy,'src/lib/db.ts'),'utf8');
  const schema=file.match(/export const schema\s*=\s*`([\s\S]*?)`;/)?.[1];
  assert.ok(schema,'Expected the ShopHelper 1.0 schema in src/lib/db.ts');
  await db.exec('CREATE SCHEMA shop_private; SET search_path=shop_private,pg_catalog;'+schema);
  // Otherwise the original 10% large-weight threshold would hide an off-by-one
  // error in the new inclusive 20% rule.
  await db.exec('UPDATE shop SET large_weight_percent=20');
  await db.exec("INSERT INTO zones(id,name,sort_order) VALUES('z','Produce',1); INSERT INTO restaurants(id,name) VALUES('r','Test cafe')");
  for (const [i,{name,password}] of accounts.entries()) {
    const salt=randomUUID();
    await db.query('INSERT INTO users(id,username,name,role,password_hash) VALUES($1,$1,$1,$2,$3)',
      [name,i?'staff':'owner',salt+':'+scryptSync(password,salt,64).toString('hex')]);
    await db.query("INSERT INTO products(id,name,zone_id,sort_order) VALUES($1,$2,'z',$3)",['p'+i,names[i],i]);
    await db.query("INSERT INTO product_units VALUES($1,'kg','kg')",['p'+i]);
    await db.query("INSERT INTO prices(product_id,billing_unit,amount) VALUES($1,'kg',2)",['p'+i]);
  }
}

async function startNetlify(servers) {
  // Separate module instances have independent lazy dispatchers. All logins
  // land on A and all role checks land on B. Other requests alternate.
  const handlers=await Promise.all(['a','b'].map(async id=>
    (await import('../netlify/functions/shop.mjs?instance='+id)).default));
  assert.notEqual(handlers[0],handlers[1]);
  const assets=new Map([...require('../public-files.cjs')].map(([file,mime])=>
    [file.replace('node_modules/pdfjs-dist/legacy/build/','pdfjs/'),mime]));
  const out=path.join(__dirname,'../dist');
  assert.ok(fs.existsSync(path.join(out,'index.html')),'Run node scripts/build-site.cjs first');
  let next=0;
  const server=http.createServer(async(req,res)=>{
    try {
      const url=new URL(req.url,'http://127.0.0.1:'+server.address().port);
      if (!url.pathname.startsWith('/api/')) {
        const file=url.pathname.slice(1) || 'index.html';
        if (!assets.has(file)) return res.writeHead(404).end();
        const bytes=await fs.promises.readFile(path.join(out,file));
        return res.writeHead(200,{'Content-Type':assets.get(file)+'; charset=utf-8'}).end(bytes);
      }
      const instance=url.pathname==='/api/login'?0:url.pathname==='/api/role'?1:next++%2;
      const chunks=[];
      for await(const chunk of req) chunks.push(chunk);
      const request=new Request(url,{method:req.method,headers:req.headers,
        body:req.method==='POST'?Buffer.concat(chunks):undefined});
      const response=await handlers[instance](request);
      const bytes=Buffer.from(await response.arrayBuffer());
      res.writeHead(response.status,{...Object.fromEntries(response.headers),'X-QA-Instance':String(instance)});
      res.end(bytes);
    } catch(error) {
      console.error(error);
      res.writeHead(500).end();
    }
  });
  servers.push(server);
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  return 'http://127.0.0.1:'+server.address().port;
}

async function start(db,servers) {
  // Never read the shop's .env.local or open either normal book.
  process.loadEnvFile=()=>{};
  for (const key of Object.keys(process.env)) {
    if (/^(KYSHOP_|SUPABASE_|DATABASE_URL|GEMINI_|SHOP_)/.test(key)) delete process.env[key];
  }
  process.env.SUPABASE_URL='https://synthetic.invalid';
  const reads=require('../legacy-read.cjs');
  const adapter={readDay:(day,key)=>reads.listOrders(db.query.bind(db),day,key),
    readUser:key=>reads.sessionUser(db.query.bind(db),key),
    transaction:work=>db.transaction(tx=>work({
    backend:'memory',query:(sql,args)=>tx.query(sql,args)
  }))};
  require('../legacy-cloud.cjs').openLegacy=()=>adapter;
  if (netlify) return startNetlify(servers);
  const ports=await Promise.all([0,1].map(async()=>{
    const socket=net.createServer().listen(0,'127.0.0.1');
    await once(socket,'listening');
    return socket;
  }));
  Object.assign(process.env,{
    PORT:String(ports[0].address().port),KYSHOP_LIVE_PORT:String(ports[1].address().port),
    KYSHOP_DATA_DIR:fs.mkdtempSync(path.join(os.tmpdir(),'shop-qa-'))
  });
  await Promise.all(ports.map(socket=>new Promise(resolve=>socket.close(resolve))));
  const create=http.createServer;
  http.createServer=function(...args) {
    const server=create.apply(this,args);
    servers.push(server);
    return server;
  };
  try {
    require('../serve.cjs');
    assert.equal(servers.length,2);
    await Promise.all(servers.map(server=>once(server,'listening')));
  } finally { http.createServer=create; }
  assert.equal(servers[1].address().port,Number(process.env.KYSHOP_LIVE_PORT));
  return 'http://127.0.0.1:'+process.env.KYSHOP_LIVE_PORT;
}

async function post(page,path,body) {
  return page.evaluate(async({path,body})=>{
    const result=await fetch(path,{method:'POST',headers:{'Content-Type':'application/json','X-Shop-Book':'cloud'},body:JSON.stringify(body)});
    return {status:result.status,body:await result.json()};
  },{path,body});
}
const getOrder=page=>page.evaluate(async day=>(await (await fetch('/api/orders?day='+day)).json())[0],day);
const row=(page,i)=>page.locator('.delivery-row').filter({hasText:names[i]});
const button=(scope,name)=>scope.getByRole('button',{name,exact:true});
const mutation=(order,line,action)=>({action,orderId:order.id,lineId:line.id,version:line.version,
  taskVersion:line.taskVersion,requestId:randomUUID()});

async function verify(browser,base,db) {
  const errors=[];
  const pages=await Promise.all(accounts.map(async({name,password})=>{
    const page=await browser.newPage({viewport:{width:390,height:844}});
    page.setDefaultTimeout(15000);
    page.on('pageerror',error=>errors.push(error.message));
    await page.goto(base+'/?lang=en#picking/'+day);
    await page.locator('[name=username]').fill(name);
    await page.locator('input[type=password]').fill(password);
    const login=page.waitForResponse(r=>r.url()===base+'/api/login');
    await button(page,'Sign in').click();
    const signedIn=await login;
    assert.equal(signedIn.status(),200);
    await page.getByText('Sign out',{exact:true}).waitFor();
    if (netlify) {
      assert.equal(signedIn.headers()['x-qa-instance'],'0');
      const role=await page.evaluate(async()=>{
        const response=await fetch('/api/role');
        return {instance:response.headers.get('X-QA-Instance'),name:(await response.json()).name};
      });
      assert.deepEqual(role,{instance:'1',name});
    }
    return page;
  }));
  if (netlify) console.log('PASS All four accounts signed in on one Netlify handler and loaded their roles on another.');
  const [owner,staff]=pages;
  assert.deepEqual(await owner.evaluate(async day=>(await fetch('/api/orders?day='+day)).json(),day),[]);
  const saved=await post(owner,'/api/orders',{action:'import',order:{
    id:randomUUID(),restaurant:'Test cafe',restaurantId:'r',date:day,lines
  }});
  assert.equal(saved.status,200,JSON.stringify(saved));
  await Promise.all(pages.map(page=>row(page,3).waitFor()));
  const before=await getOrder(owner);
  const sizes=await owner.evaluate(async day=>{
    const path='/api/orders?day='+day;
    const full=await (await fetch(path)).text();
    const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(full));
    const hex=Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,'0')).join('');
    const unchanged=await (await fetch(path,{headers:{'X-Shop-Snapshot':hex}})).text();
    return [new TextEncoder().encode(full).length,unchanged];
  },day);
  assert.equal(sizes[1],'null');
  console.log('PASS unchanged poll body',sizes[0],'to 4 bytes');
  const stale=mutation(before,before.lines[0],'pick');
  const premature=await post(staff,'/api/orders',{...mutation(before,before.lines[0],'deliver'),quantity:'1',unit:'kg',price:'2.00'});
  assert.ok([400,409,422].includes(premature.status),'Unpicked item must reject actual quantities');
  for(const page of pages) assert.equal(await button(row(page,0),'Enter actual').count(),0);
  // Simulate a failed write and a slow poll. The same focused checkbox must
  // survive both the rollback and the next successful save, including peer sync.
  const check=row(owner,0).getByRole('checkbox');
  await owner.setViewportSize({width:390,height:410});
  await check.evaluate(node=>{
    node.scrollIntoView({block:'center'});
    window.originalCheck=node;
    window.pickScroll=window.scrollY;
  });
  const failed=Promise.withResolvers();
  const staleRead=Promise.withResolvers();
  const releaseRead=Promise.withResolvers();
  const pattern='**/api/orders?day=*';
  let rejectNext=true,holdNext=false;
  await owner.route(pattern,async route=>{
    if (route.request().method()==='POST' && rejectNext) {
      rejectNext=false;
      await failed.promise;
      return route.fulfill({status:409,json:{code:'conflict',message:'Order changed'}});
    }
    if (route.request().method()==='GET' && holdNext) {
      holdNext=false;
      const response=await route.fetch();
      staleRead.resolve();
      await releaseRead.promise;
      return route.fulfill({response});
    }
    return route.continue();
  });
  await check.click();
  assert.equal(await check.isChecked(),true);
  assert.equal(await button(row(owner,0),'Enter actual').count(),1);
  await button(row(owner,0),'Enter actual').click();
  await owner.locator('dialog[open] input').first().fill('1.1');
  await button(owner,'Back').click();
  failed.resolve();
  await row(owner,0).getByText('Order changed').waitFor();
  assert.equal(await check.isChecked(),false);
  holdNext=true;
  await Promise.race([staleRead.promise,new Promise((_,reject)=>{
    const timer=setTimeout(()=>reject(Error('No polling request')),15000);
    timer.unref();
  })]);
  await Promise.all(pages.map((page,i)=>row(page,i).getByRole('checkbox').click()));
  await owner.waitForFunction(()=>window.originalCheck.closest('.delivery-row').getAttribute('aria-busy')==='false');
  releaseRead.resolve();
  await Promise.all(pages.flatMap(page=>names.map((_,i)=>button(row(page,i),'Enter actual').waitFor())));
  assert.deepEqual(await check.evaluate(node=>[node===window.originalCheck,node===document.activeElement,
    window.scrollY===window.pickScroll,node.checked]),[true,true,true,true]);
  await owner.unroute(pattern);
  await owner.setViewportSize({width:390,height:844});
  console.log('PASS Immediate feedback, rollback and delayed peer sync preserve the checkbox, focus and scroll.');
  const picked=await getOrder(staff);
  assert.ok(picked.lines.every(line=>line.picked && !line.actual));
  assert.equal((await post(staff,'/api/orders',{...stale,picked:false})).status,409);
  console.log('PASS Four users see all four picks without refreshing. Early and stale updates rejected.');

  const note='/api/note?day='+day+'&id='+encodeURIComponent(before.id)+'&lang=en';
  const version=page=>page.evaluate(async url=>(await fetch(url+'&check=1')).headers.get('X-Note-Version'),note);
  const oldVersion=await version(owner);
  assert.ok(oldVersion);
  await Promise.all(pages.map((page,i)=>button(row(page,i),'Enter actual').click()));
  const quantity=owner.locator('dialog[open] input').first();
  await quantity.fill('0.8');
  let warnings=0;
  owner.on('dialog',async dialog=>{
    if (/20\s*%/.test(dialog.message())) {
      warnings++;
      if (warnings===1) return dialog.dismiss();
    }
    await dialog.accept();
  });
  await button(owner,'Save').click();
  await owner.locator('dialog[open]:not([inert])').waitFor();
  assert.equal(warnings,1);
  assert.equal((await getOrder(staff)).lines[0].actual,null);
  await Promise.all(pages.map(page=>button(page,'Save').click()));
  await Promise.all(pages.map(page=>page.waitForFunction(()=>[...document.querySelectorAll('.delivery-row')].filter(r=>r.innerText.includes('RM')).length===4)));
  assert.equal(warnings,2);
  const complete=await getOrder(owner);
  assert.equal(complete.lines[0].actual.amount,'1.60');
  assert.ok(complete.lines.every(line=>line.actual));
  console.log('PASS Exactly 20% needs confirmation. Cancel saves nothing. All four browsers see the confirmed amounts.');

  const finalize={id:before.id,day,lang:'en',version:await version(owner),finalChecked:true};
  assert.notEqual(finalize.version,oldVersion);
  assert.equal((await post(staff,'/api/finalize',finalize)).status,403);
  assert.equal((await post(owner,'/api/finalize',{...finalize,version:oldVersion})).status,409);
  await owner.goto(base+'/?lang=en#order/'+day+'/'+before.id);
  await button(owner,'Delivery note PDF').click();
  await button(owner,'Finalize').click();
  await owner.getByText('Delivery note · Original',{exact:true}).waitFor();
  const documents=(await db.query('SELECT number,pdf_sha256 FROM documents')).rows;
  assert.equal(documents.length,1);
  assert.ok(documents[0].number);
  await Promise.all(pages.map(async page=>{
    const result=await page.evaluate(async url=>{
      const response=await fetch(url);
      const hash=await crypto.subtle.digest('SHA-256',await response.arrayBuffer());
      return {kind:response.headers.get('X-Note-Kind'),digest:Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,'0')).join('')};
    },note);
    assert.deepEqual(result,{kind:'official',digest:documents[0].pdf_sha256});
  }));
  const locked=await post(staff,'/api/orders',{...mutation(complete,complete.lines[0],'pick'),picked:false});
  assert.equal(locked.status,409);
  assert.deepEqual(errors,[]);
  console.log('PASS Staff and stale previews cannot finalize. Owner issued one locked PDF, identical for all four accounts.');
}

async function main() {
  const db=new PGlite(), servers=[];
  let browser;
  try {
    await seed(db);
    const base=await start(db,servers);
    browser=await chromium.launch({channel:'chrome'});
    await verify(browser,base,db);
  } catch (error) {
    for (const context of browser?.contexts() || []) {
      for (const page of context.pages()) console.error((await page.locator('body').innerText().catch(()=>'')).slice(-400));
    }
    throw error;
  } finally {
    await browser?.close();
    for(const server of servers) { server.close(); server.closeAllConnections(); }
    await db.close();
  }
}
main().catch(error=>{ console.error(error); process.exitCode=1; });
