'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { once } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const sharp = require('sharp');
const { createCatalogStore } = require('../catalog');

// Synthetic image and review fixtures from the pinned ShopHelper imports tests (d62d3ed).
async function blankForm(width, height) {
  const bytes = await sharp({ create: { width, height, channels: 3, background: 'white' } }).png().toBuffer();
  return { sourceType: 'image', image: { mimeType: 'image/png', data: bytes.toString('base64') } };
}
const photoResult = { detectedRestaurant: null, unreadableContent: true, lines: [
  { sourceLine: 1, sourceText: 'Timun 400gm', productText: 'Timun', quantity: '400', unitText: 'gm', quantityText: '400gm', quantityStatus: 'present', uncertain: false },
  { sourceLine: 2, sourceText: '未订购生菜', productText: '未订购生菜', quantity: null, unitText: null, quantityText: null, quantityStatus: 'blank', uncertain: false },
  { sourceLine: 3, sourceText: 'Carrot [模糊笔迹]', productText: 'Carrot', quantity: null, unitText: null, quantityText: null, quantityStatus: 'unreadable', uncertain: true },
] };
const textResult = { detectedRestaurant: null, unreadableContent: false, lines: [
  { sourceLine: 2, sourceText: '青龙菜1.', productText: '青龙菜', quantity: null, unitText: null, uncertain: true },
] };

// Loaded only in the child test server. It handles every outgoing fetch locally.
function installFakeGemini() {
  const fs = require('node:fs');
  const path = require('node:path');
  const file = name => path.join(process.env.KYSHOP_DATA_DIR, name);
  globalThis.fetch = async (url, request) => {
    const body = JSON.parse(request.body);
    fs.appendFileSync(file('calls.jsonl'), JSON.stringify({ url: String(url), body }) + '\n');
    const { result, quota, delay } = JSON.parse(fs.readFileSync(file('reply.json'), 'utf8'));
    if (delay) await new Promise(done => setTimeout(done, delay));
    if (quota) return new Response('synthetic provider detail', { status: 429, headers: { 'Retry-After': '120' } });
    return Response.json({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify(result) }] } }] });
  };
}

function makeFixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shop-scan-http-'));
  const file = name => path.join(dir, name);
  const store = createCatalogStore(file('catalog.json'));
  store.importCatalog({
    zones: [{ id: 'shelf', name: 'Test shelf', active: true, sort_order: 1, version: 1 }],
    restaurants: [{ id: 'cafe', name: 'Test cafe', active: true, aliases: [], version: 1 }],
    products: ['Timun', 'Carrot'].map(name => ({ id: name.toLowerCase(), name, english_name: null,
      zone_id: 'shelf', active: true, aliases: [], sort_order: 1, version: 1,
      units: [{ orderUnit: 'kg', billingUnit: 'kg', price: '6.00' }] })),
    restaurantPrices: [],
  }, 0);
  fs.writeFileSync(file('mock.cjs'), '(' + installFakeGemini.toString() + ')();');
  fs.writeFileSync(file('calls.jsonl'), '');
  let child;
  let base;
  async function stop() {
    if (child && child.exitCode == null && !child.signalCode) {
      const ended = once(child, 'exit');
      child.kill();
      await ended;
    }
  }
  t.after(async () => {
    await stop();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return {
    async start(options = {}) {
      await stop();
      child = spawn(process.execPath, ['--require', file('mock.cjs'), path.join(__dirname, '..', 'serve.cjs')], {
        env: { ...process.env, KYSHOP_TEAM:'', KYSHOP_DATA_DIR: dir, PORT: '0', GEMINI_API_KEY: 'synth-scan-key',
          GEMINI_MODEL: 'gemini-3.1-flash-lite', GEMINI_FREE_TIER_CONFIRMED: 'true', GEMINI_MAX_RPM: '10', ...options },
        stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
      });
      let output = '';
      child.stderr.on('data', chunk => { output += chunk; });
      for await (const chunk of child.stdout) {
        output += chunk;
        base = output.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
        if (base) return;
      }
      throw new Error('Fixture server failed to listen: ' + output);
    },
    async scan(input) {
      const response = await fetch(base + '/api/scan', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ restaurantId: 'cafe', consent: true, privacyVersion: 'gemini-unpaid-2026-11-v1',
          requestId: randomUUID(), ...input }) });
      return { status: response.status, body: await response.json() };
    },
    reply(response) { fs.writeFileSync(file('reply.json'), JSON.stringify(response)); },
    calls() { return fs.readFileSync(file('calls.jsonl'), 'utf8').trim().split('\n').filter(Boolean).map(line => JSON.parse(line)); },
  };
}

test('scan HTTP route sends only unresolved original text rows and refuses unconsented calls', async t => {
  const f = makeFixture(t);
  f.reply({ result: textResult });
  await f.start();
  const complete = { sourceType: 'text', sourceText: 'Timun 2kg' };
  assert.equal((await f.scan(complete)).status, 200);
  const mixed = { sourceType: 'text', sourceText: 'Timun 2kg\n青龙菜1.' };
  assert.ok((await f.scan({ ...mixed, consent: false })).status >= 400);
  for (const privacyVersion of ['wrong', undefined]) {
    assert.ok((await f.scan({ ...mixed, privacyVersion })).status >= 400);
  }
  assert.equal(f.calls().length, 0);
  const verified = await f.scan(mixed);
  assert.equal(verified.status, 200, JSON.stringify(verified.body));
  const calls = f.calls();
  assert.equal(calls.length, 1);
  const parts = calls[0].body.contents[0].parts;
  assert.deepEqual(JSON.parse(parts[0].text), { source: 'pasted_text', lines: [{ sourceLine: 2, sourceText: '青龙菜1.' }] });
  assert.equal(parts.length, 1);
  const [ready, unresolved] = verified.body.rows;
  assert.deepEqual([ready.sourceLine, ready.productId, Number(ready.quantity), ready.unit, ready.status], [1, 'timun', 2, 'kg', 'ready']);
  assert.deepEqual([unresolved.sourceLine, unresolved.sourceText, unresolved.status], [2, '青龙菜1.', 'review']);
  assert.ok(!unresolved.quantity);
});

test('scan HTTP route keeps literal marked, blank and illegible cells distinct and reuses a saved result after restart', async t => {
  const f = makeFixture(t);
  f.reply({ result: photoResult });
  await f.start();
  const photo = await blankForm(401, 223);
  const first = await f.scan(photo);
  assert.equal(first.status, 200, JSON.stringify(first.body));
  const [ordered, blank, unclear] = first.body.rows;
  assert.deepEqual([ordered.sourceLine, ordered.productId, Number(ordered.quantity), ordered.unit, ordered.status], [1, 'timun', 0.4, 'kg', 'ready']);
  assert.deepEqual([blank.sourceLine, blank.status, unclear.sourceLine, unclear.status], [2, 'skip', 3, 'review']);
  assert.ok(!unclear.quantity);
  assert.ok(first.body.warning);
  const outbound = f.calls();
  assert.equal(outbound.length, 1);
  const parts = outbound[0].body.contents[0].parts;
  assert.ok(parts[1].inlineData.data);
  assert.equal(parts.length, 2);
  assert.ok(!JSON.stringify(outbound[0].body).includes('Test cafe'));
  await f.start({ GEMINI_API_KEY: '' });
  assert.ok((await f.scan({ ...photo, privacyVersion: 'wrong' })).status >= 400);
  const replay = await f.scan(photo);
  assert.equal(replay.status, 200, JSON.stringify(replay.body));
  assert.deepEqual(replay.body.rows, first.body.rows);
  assert.equal(replay.body.cached, true);
  assert.equal(f.calls().length, 1);
});

test('scan HTTP table review uses the literal right column and preserves the bilingual printed name', async t => {
  const f = makeFixture(t);
  f.reply({ result: { detectedRestaurant: null, unreadableContent: false, lines: [
    { sourceLine: 1, sourceText: '本地黄瓜 Timun', productText: '本地黄瓜 Timun', quantity: '0.5', unitText: 'kg',
      quantityText: '500g', quantityStatus: 'present', uncertain: false },
    { sourceLine: 2, sourceText: '玻璃生菜 Ice Berg Lettuce', productText: '玻璃生菜 Ice Berg Lettuce', quantity: null,
      unitText: null, quantityText: null, quantityStatus: 'blank', uncertain: false },
  ] } });
  await f.start();
  const response = await f.scan(await blankForm(400, 220));
  assert.equal(response.status, 200, JSON.stringify(response.body));
  const [ordered, blank] = response.body.rows;
  assert.deepEqual([ordered.productId, ordered.sourceText, Number(ordered.quantity), ordered.unit],
    ['timun', '本地黄瓜 Timun 500g', 0.5, 'kg']);
  assert.equal(blank.status, 'skip');
  assert.equal(f.calls().length, 1);
});

test('a concurrent scan, request replay and explicit retry enforce provider call counts', async t => {
  const f = makeFixture(t);
  f.reply({ result: textResult, delay: 300 });
  await f.start();
  const input = { sourceType: 'text', sourceText: 'Timun 2kg\n青龙菜1.' };
  const requests = [randomUUID(), randomUUID()];
  const pair = await Promise.all(requests.map(requestId => f.scan({ ...input, requestId })));
  assert.deepEqual(pair.map(r => r.status).sort(), [200, 409]);
  const success = pair.findIndex(r => r.status === 200);
  const replay = await f.scan({ ...input, requestId: requests[success] });
  assert.deepEqual(replay.body.rows, pair[success].body.rows);
  assert.equal(f.calls().length, 1);
  f.reply({ result: { lines: [], price: 12 } });
  const retry = await f.scan({ ...input, force: true });
  assert.equal(retry.body.code, 'invalid_output');
  assert.ok(retry.status >= 400);
  assert.equal(f.calls().length, 2);
});

test('scan HTTP route retains cooldown after a restart and does not expose provider error detail', async t => {
  const f = makeFixture(t);
  f.reply({ quota: true });
  await f.start();
  const mixed = { sourceType: 'text', sourceText: 'Timun 2kg\n青龙菜1.' };
  const first = await f.scan(mixed);
  assert.equal(first.status, 429, JSON.stringify(first.body));
  assert.ok(!JSON.stringify(first.body).includes('synthetic provider detail'));
  assert.equal(f.calls().length, 1);
  await f.start();
  f.reply({ result: textResult });
  const second = await f.scan(mixed);
  assert.equal(second.status, 429, JSON.stringify(second.body));
  assert.equal(f.calls().length, 1);
});

test('daily and minute limits survive a restart while protected rows, local rules and cached scans consume no further calls', async t => {
  const f = makeFixture(t);
  f.reply({result:textResult});
  await f.start({GEMINI_MAX_RPM:'1',GEMINI_MAX_RPD:'1'});
  const mixed = {sourceType:'text',sourceText:'Timun 2kg\n青龙菜1.'};
  assert.equal((await f.scan({...mixed,protectedLines:[2]})).status,200);
  assert.equal(f.calls().length,0);
  assert.equal((await f.scan(mixed)).status,200);
  assert.equal((await f.scan(mixed)).body.cached,true);
  const different = {sourceType:'text',sourceText:'Carrot ?'};
  assert.equal((await f.scan(different)).body.code,'rate_limit');
  await f.start({GEMINI_MAX_RPM:'5',GEMINI_MAX_RPD:'1'});
  assert.equal((await f.scan(different)).body.code,'daily_limit');
  assert.equal((await f.scan(mixed)).body.cached,true);
  assert.equal(f.calls().length,1);
});

test('corrupt, mislabeled and extremely long images never reach the provider', async t => {
  const f = makeFixture(t);
  await f.start();
  const photo = await blankForm(1000,15000);
  const wrongType = await blankForm(32,32);
  wrongType.image.mimeType = 'image/jpeg';
  for (const input of [photo,wrongType,{sourceType:'image',image:{mimeType:'image/png',data:'aGVsbG8='}}]) {
    const response = await f.scan(input);
    assert.equal(response.status,400);
    assert.equal(response.body.code,'image_invalid');
  }
  assert.equal(f.calls().length,0);
});

test('a result that exceeds the review row limit with omitted originals is not cached', async t => {
  const f = makeFixture(t);
  const input = {sourceType:'text',sourceText:'Timun 2kg\n青龙菜1.'};
  f.reply({result:{...textResult,lines:Array(200).fill(textResult.lines[0])}});
  await f.start();
  assert.equal((await f.scan(input)).body.code,'invalid_output');
  f.reply({result:textResult});
  const recovered = await f.scan(input);
  assert.equal(recovered.status,200);
  assert.equal(recovered.body.cached,false);
  assert.equal(f.calls().length,2);
});
