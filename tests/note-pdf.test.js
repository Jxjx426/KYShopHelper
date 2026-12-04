const test = require('node:test');
const assert = require('node:assert/strict');
const {renderNote} = require('../note-pdf.cjs');

const item = {
  name:'黄瓜',english_name:'Cucumber',quantity:'1',unit:'kg',priceSnapshot:'3.25',
  actual:{quantity:'500',unit:'g',price:'3.25',amount:'1.63'}
};
const order = {restaurant:'示例茶餐室',date:'2026-12-04',lines:[item]};

async function pages(lines,options={}) {
  const bytes = await renderNote({orders:[{...order,lines}],...options});
  assert.ok(Buffer.isBuffer(bytes));
  const {getDocument} = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task = getDocument({data:new Uint8Array(bytes)});
  try {
    const doc = await task.promise;
    const result = [];
    for (let i=1;i<=doc.numPages;i++) {
      const content = await (await doc.getPage(i)).getTextContent();
      result.push(content.items.map(part => part.str).join(' '));
    }
    return result;
  } finally {
    await task.destroy();
  }
}

test('Chinese cloud previews repeat headings, keep the final item with the rounded total and exclude shortages',async () => {
  const lines = [...Array(41).fill({...item,unavailable:true,actual:null}),item];
  const result = await pages(lines,{cloud:true});
  assert.ok(result.length>1);
  for (const page of result) {
    for (const label of ['送货单','草稿','示例茶餐室','商品','黄瓜']) assert.ok(page.includes(label),label);
  }
  assert.match(result[0],/缺货/);
  assert.match(result.at(-1),/500 g.*1\.63.*-0\.03.*RM 1\.60/);
});

test('local English notes keep exact cents and clearly mark pending deliveries',async () => {
  const [complete] = await pages([item],{lang:'en'});
  assert.match(complete,/Delivery note.*Cucumber.*RM 1\.63/);
  assert.doesNotMatch(complete,/DRAFT/);
  const [pending] = await pages([item,{...item,actual:null}],{lang:'en'});
  assert.match(pending,/DRAFT.*Pending.*Total pending/);
  assert.doesNotMatch(pending,/RM 1\.63/);
});

test('never combine unrelated deliveries',async () => {
  for (const change of [{restaurant:'Other'},{date:'2026-12-05'}]) {
    await assert.rejects(renderNote({orders:[order,{...order,...change}]}),/one restaurant and date/);
  }
});
