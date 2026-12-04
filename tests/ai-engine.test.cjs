'use strict';

const {test} = require('node:test');
const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const {extract, requestExtraction, reviewExtraction, isValidExtraction} = require('../ai-engine.cjs');

const catalog = {
  restaurants: [{id: 'shop', name: 'Test cafe', aliases: ['Sample']}],
  products: [{id: 'pea', name: 'Peas', active: true, aliases: ['豌豆'], units: [{orderUnit: 'kg'}]}]
};
const sampleRow = {
  sourceLine: 3, sourceText: '豌豆 300g', productText: '豌豆', quantity: '300', unitText: 'g',
  uncertain: false, quantityText: '300g', quantityStatus: 'present'
};
const raw = lines => ({lines, detectedRestaurant: null, unreadableContent: false});
const response = result => Response.json({candidates: [{finishReason: 'STOP', content: {parts: [{text: JSON.stringify(result)}]}}]});

function useMockKey(t) {
  const env = {GEMINI_API_KEY:'synthetic-only', GEMINI_MODEL:'gemini-3.1-flash-lite', GEMINI_FREE_TIER_CONFIRMED:'true'};
  for (const [key, value] of Object.entries(env)) {
    const previous = process.env[key];
    process.env[key] = value;
    t.after(() => { if (previous === undefined) delete process.env[key]; else process.env[key] = previous; });
  }
}

test('selected text is sent with original physical row numbers and the full pinned instruction', async t => {
  useMockKey(t);
  let calls = 0;
  const textLines = [{lineNumber: 3, text: '  豌豆 300g '}, {lineNumber: 5, text: 'Unknown ?'}];
  const reviewed = await extract({sourceType: 'text', textLines, catalog, restaurantId: 'shop', fetchImpl: (url, options) => {
    calls++;
    assert.equal(url, 'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.1-flash-lite:generateContent');
    const body = JSON.parse(options.body);
    assert.equal(createHash('sha256').update(body.systemInstruction.parts[0].text).digest('hex'),
      'a136cca7c77674e15a62cb13cb1aa4d773abed4cdeee7ac798b2c85348b1de40');
    assert.deepEqual(JSON.parse(body.contents[0].parts[0].text), {source: 'pasted_text', lines: [
      {sourceLine: 3, sourceText: '  豌豆 300g '}, {sourceLine: 5, sourceText: 'Unknown ?'}]});
    assert.equal(body.generationConfig.temperature, 0);
    assert.equal(body.generationConfig.maxOutputTokens, 2048);
    return response({...raw([sampleRow]), detectedRestaurant:'Not present'});
  }});
  assert.equal(calls, 1);
  assert.equal(reviewed.detectedRestaurant, null);
  assert.deepEqual(reviewed.lines.map(row => [row.lineNumber,row.status,row.quantity,row.unit]),
    [[3,'ready','0.3','kg'],[5,'review','','']]);
});

test('cached image proposals are rechecked against the current catalog, retaining unreadable and blank rows', () => {
  const blank = {...sampleRow, sourceLine: 5, sourceText:'Beans', productText:'Beans', quantity:null,
    unitText:null, quantityText:null, quantityStatus:'blank'};
  const illegible = {...blank, sourceLine:8, sourceText:'Lettuce ?', productText:'Lettuce', uncertain:true,
    quantityText:'?', quantityStatus:'unreadable'};
  const input = {catalog,restaurantId:'shop',sourceType:'image'};
  const saved = raw([{...sampleRow, sourceText:'豌豆'}, blank, illegible]);
  const review = reviewExtraction(saved, input);
  assert.deepEqual(review.lines.map(line => [line.lineNumber,line.status,line.source]),
    [[3,'ready','豌豆 300g'],[5,'skip','Beans'],[8,'review','Lettuce ?']]);
  assert.equal(review.warning, true);
  assert.equal(reviewExtraction(saved, {...input,catalog:{...catalog,products:[]}}).lines[0].status,'review');
  assert.equal(isValidExtraction({...saved, price:4}),false);
  assert.equal(isValidExtraction(raw([{...sampleRow, quantity:300}])),false);
  assert.throws(() => reviewExtraction(raw([]),input), {code:'invalid_output'});
});

test('only canonical prepared bytes reach Gemini and the 10 MiB post-processing limit is inclusive', async t => {
  useMockKey(t);
  let calls = 0;
  const limit = 10 * 1024 * 1024;
  const input = {sourceType:'image', fetchImpl: (_url, options) => {
    calls++;
    const parts = JSON.parse(options.body).contents[0].parts;
    assert.equal(parts.length,2);
    assert.equal(parts[1].inlineData.mimeType,'image/jpeg');
    assert.equal(Buffer.from(parts[1].inlineData.data,'base64').length,limit);
    return response(raw([sampleRow]));
  }};
  await requestExtraction({...input,image:{mimeType:'image/jpeg',data:Buffer.alloc(limit, 1).toString('base64')}});
  for (const data of [Buffer.alloc(limit+1).toString('base64'), 'not@base64']) {
    await assert.rejects(requestExtraction({...input,image:{mimeType:'image/jpeg',data}}), {code:'input_limit'});
  }
  assert.equal(calls,1);
});

test('invalid selected lines fail before a model request', async () => {
  let calls = 0;
  for (const textLines of [
    [{lineNumber:2,text:'a'}, {lineNumber:2,text:'b'}],
    [{lineNumber:201,text:'a'}], [{lineNumber:2,text:'a\nb'}], []
  ]) {
    await assert.rejects(requestExtraction({sourceType:'text',textLines,fetchImpl:() => calls++}), {code:'input_limit'});
  }
  assert.equal(calls,0);
});
