import {test} from 'node:test';
import assert from 'node:assert/strict';
import jpeg from 'jpeg-js';
import {config,createHandler} from '../netlify/demo-functions/demo-scan.mjs';

const url = 'https://demo.example/api/scan';
const settings = {DEMO_GEMINI_API_KEY:'demo-key',DEMO_GEMINI_FREE_TIER_CONFIRMED:'true'};
const restaurant = {id:'cafe',name:'Sample Cafe',aliases:[],active:true};
const product = {id:'pea',name:'Peas',aliases:['豌豆'],active:true,units:[{orderUnit:'kg'}]};
const body = {
  consent:true,privacyVersion:'gemini-unpaid-2026-11-v1',requestId:'example-request-id',
  restaurantId:'cafe',catalog:{restaurants:[restaurant],products:[product]},
  sourceType:'text',sourceText:'Sample Cafe\nPeas 2kg\nProtected ?\n豌豆 ?',protectedLines:[3]
};
const result = {
  detectedRestaurant:null,unreadableContent:false,
  lines:[{sourceLine:4,sourceText:'豌豆 ?',productText:'豌豆',quantity:null,unitText:null,uncertain:true}]
};
const success = () => Response.json({candidates:[{finishReason:'STOP',content:{parts:[{text:JSON.stringify(result)}]}}]});
function fixture(overrides = {}) {
  const data = new Map(), calls = [], variables = [];
  let time = Date.parse('2026-12-05T07:00:00Z');
  const store = {
    async list({prefix}) { return {blobs:[...data.keys()].filter(k => k.startsWith(prefix)).map(key => ({key}))}; },
    async set(key,value,options) {
      assert.deepEqual(options,{onlyIfNew:true});
      if (data.has(key)) return {modified:false};
      data.set(key,value);
      return {modified:true};
    }
  };
  const options = {
    env:name => { variables.push(name); return settings[name]; },
    store:() => store, now:() => time,
    fetchImpl:async (...args) => { calls.push(args); return success(); },
    ...overrides
  };
  // Recreate the handler each time to simulate separate function instances.
  const run = (req, ip = '192.0.2.10') => createHandler(options)(req,{ip});
  const post = (payload = body,ip,headers = {}) => run(new Request(url,{
    method:'POST',headers:{'content-type':'application/json',origin:new URL(url).origin,...headers},
    body:JSON.stringify(payload)
  }),ip);
  return {run,post,data,calls,variables,advance:ms => {time += ms;}};
}

test('configuration probe and disabled path use only explicit demo settings', async () => {
  assert.equal(config.path,'/api/scan');
  const f = fixture();
  assert.deepEqual(await (await f.run(new Request(url))).json(),{enabled:true});
  assert.deepEqual(f.variables.sort(),Object.keys(settings).sort());
  for (const missing of Object.keys(settings)) {
    const blocked = fixture({env:name => name === missing ? undefined : settings[name]});
    assert.deepEqual(await (await blocked.run(new Request(url))).json(),{enabled:false});
    assert.equal((await blocked.post()).status,503);
    assert.equal(blocked.calls.length,0);
    assert.equal(blocked.data.size,0);
  }
});

test('validates consent, catalog, origin, text and prepared JPEG before charging', async () => {
  const f = fixture();
  for (const changes of [{consent:false},{privacyVersion:''},{catalog:{}},{restaurantId:'other'},
    {sourceText:'x'.repeat(20001)},{protectedLines:[0]},
    {sourceType:'image',image:{mimeType:'image/jpeg',data:'dGVzdA=='}}]) {
    assert.equal((await f.post({...body,...changes})).status,400);
  }
  assert.equal((await f.post(body,undefined,{origin:'https://other.example'})).status,403);
  assert.equal((await f.post({...body,sourceText:'Peas 2kg'})).status,200);
  assert.equal(f.data.size,0);
  assert.equal(f.calls.length,0);
});

test('sends unresolved text only and merges reviewed rows without storing input, IP or results', async () => {
  const f = fixture();
  const response = await f.post();
  assert.equal(response.status,200);
  assert.equal(response.headers.get('cache-control'),'no-store');
  const {rows,cached} = await response.json();
  assert.equal(cached,false);
  assert.deepEqual(rows.map(r => r.sourceLine),[1,2,3,4]);
  assert.equal(rows[1].productId,'pea');
  assert.equal(rows[3].status,'review');
  const [endpoint,request] = f.calls[0];
  assert.match(endpoint,/gemini-3\.1-flash-lite:generateContent$/);
  assert.equal(request.headers['x-goog-api-key'],'demo-key');
  const source = JSON.parse(JSON.parse(request.body).contents[0].parts[0].text);
  assert.deepEqual(source.lines,[{sourceLine:4,sourceText:'豌豆 ?'}]);
  assert.deepEqual([...f.data.values()],['1','1','1']);
  assert.doesNotMatch([...f.data.keys()].join(' '),/192\.0|demo-key|Cafe|豌豆|example-request/);
});

test('accepts browser JPEG pixels and strips metadata before provider request', async () => {
  const f = fixture();
  const bytes = jpeg.encode({width:8,height:8,data:Buffer.alloc(256),comments:['private-comment']}).data;
  assert.ok(bytes.includes('private-comment'));
  const response = await f.post({...body,sourceType:'image',image:{mimeType:'image/jpeg',data:bytes.toString('base64')}});
  assert.equal(response.status,200);
  const sent = JSON.parse(f.calls[0][1].body).contents[0].parts[1].inlineData;
  assert.equal(Buffer.from(sent.data,'base64').includes('private-comment'),false);
});

test('atomic minute slots cap concurrent instances even with identical initial listings', async () => {
  const f = fixture();
  const responses = await Promise.all(Array.from({length:10},(_,i) => f.post(body,'192.0.2.' + i)));
  assert.equal(f.calls.length,3);
  assert.equal(responses.filter(r => r.status === 200).length,3);
  assert.ok(responses.filter(r => r.status !== 200).every(r => r.status === 429 && r.headers.get('retry-after') === '60'));
});

test('client and shared day caps reset at Pacific midnight', async () => {
  const f = fixture();
  for (let i=0;i<20;i++) {
    assert.equal((await f.post(body,'client-' + Math.floor(i/6))).status,200);
    f.advance(60000);
    if (i === 5) assert.equal((await f.post(body,'client-0')).status,429);
  }
  assert.equal((await f.post(body,'another-client')).status,429);
  assert.equal(f.calls.length,20);
  f.advance(40*60000);
  assert.equal((await f.post(body,'client-0')).status,200);
});

test('missing IP or failed/ambiguous storage closes access, provider errors stay private', async () => {
  for (const store of [
    () => {throw Error('sensitive');},
    () => ({list:async () => ({blobs:[]}),set:async () => ({})})
  ]) {
    const f = fixture({store});
    const response = await f.post();
    assert.equal(response.status,503);
    assert.doesNotMatch(await response.text(),/sensitive/);
    assert.equal(f.calls.length,0);
  }
  const f = fixture();
  assert.equal((await f.post(body,'')).status,503);
  assert.equal(f.calls.length,0);
  const quota = fixture({fetchImpl:async () => new Response('sensitive',{status:429,headers:{'Retry-After':'30'}})});
  const response = await quota.post();
  assert.equal(response.status,429);
  assert.deepEqual(await response.json(),{code:'quota',retryAfter:30});
});
