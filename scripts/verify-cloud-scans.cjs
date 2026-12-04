'use strict';
// Uses an isolated in-memory Postgres instance. Set KYSHOP_LEGACY_ROOT
// to a ShopHelper checkout with @electric-sql/pglite installed.
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {createRequire}=require('node:module');
const path=require('node:path');
const {createScanService}=require('../scan-service.cjs');
const legacy=path.resolve(process.env.KYSHOP_LEGACY_ROOT || path.join(__dirname,'../../ShopHelper'));
const {PGlite}=createRequire(path.join(legacy,'package.json'))('@electric-sql/pglite');

async function verify() {
  const pg=new PGlite();
  try {
    await pg.exec(`CREATE SCHEMA shop_private;
      CREATE TABLE shop_private.extraction_cooldown(id integer PRIMARY KEY,until_at timestamptz NOT NULL);
      CREATE TABLE shop_private.extraction_attempts(started_at timestamptz NOT NULL,quota_day text NOT NULL);
      INSERT INTO shop_private.extraction_attempts VALUES('2026-01-02T01:00:00Z','2026-01-01');`);
    let time=Date.parse('2026-01-02T01:00:00Z'),calls=0;
    let signal,release;
    const entered=new Promise(resolve=>{signal=resolve;});
    const wait=new Promise(resolve=>{release=resolve;});
    const config={enabled:true,model:'fixture',maxRpm:2,maxRpd:3};
    const engine={
      extractionConfig:()=>config,isValidExtraction:x=>Boolean(x?.value),
      reviewExtraction:raw=>({lines:[{lineNumber:1,source:raw.value,status:'review'}]}),
      async requestExtraction() {
        calls++;
        signal();
        await wait;
        if (calls===2) throw Object.assign(Error('Quota'),{code:'quota',cooldownSeconds:90});
        return {value:'synthetic '+calls};
      }
    };
    const cloudDb={transaction(work,write) {
      assert.equal(write,true);
      return pg.transaction(tx=>work({query:(sql,args)=>tx.query(sql,args)}));
    }};
    const worker=()=>createScanService(null,{cloudDb,engine,now:()=>time});
    const catalog={restaurants:[{id:'r',active:true,name:'Cafe',aliases:[]}],products:[]};
    const scan=(changes={},user='a')=>worker().scan({sourceType:'text',restaurantId:'r',sourceText:'Carrot ?',
      requestId:randomUUID(),consent:true,privacyVersion:'gemini-unpaid-2026-11-v1',...changes},catalog,user);
    const first=scan();
    await Promise.race([entered,first]);
    await assert.rejects(scan(),{code:'in_progress'});
    await assert.rejects(scan({},'b'),{code:'rate_limit'});
    release();
    assert.equal((await first).cached,false);
    const requestId=randomUUID();
    assert.equal((await scan({requestId})).cached,true);
    await assert.rejects(scan({requestId},'b'),{code:'conflict'});
    time+=61000;
    const failed={force:true,requestId:randomUUID()};
    await assert.rejects(scan(failed),{code:'quota',retryAfter:90});
    time+=30000;
    await assert.rejects(scan(failed),{code:'quota',retryAfter:60});
    await assert.rejects(scan({},'b'),{code:'cooldown',retryAfter:60});
    time+=61000;
    await assert.rejects(scan({},'b'),{code:'daily_limit'});
    assert.equal(calls,2);
    time+=86400000;
    assert.equal((await scan({force:true})).rows[0].sourceText,'synthetic 3');
    assert.equal((await scan({requestId})).rows[0].sourceText,'synthetic 1');
    assert.equal((await scan()).rows[0].sourceText,'synthetic 3');
    assert.equal(calls,3);
    console.log('PASS shared reservations, actor isolation, replay, cache, legacy quota and cooldown');
  } finally { await pg.close(); }
}
verify().catch(error=>{console.error(error);process.exitCode=1;});
