'use strict';

// Run with Playwright and Chrome installed. No shop credentials or ledger required.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const http = require('node:http');
const path = require('node:path');
const {chromium} = require('playwright');
const {deliver, total, finalTotals} = require('../fulfillment.js');
const {renderNote} = require('../note-pdf.cjs');
const {sendNote} = require('../note-response.cjs');
const files = require('../public-files.cjs');
const root = path.resolve(__dirname, '..');

function item(name, english_name, quantity, unit, supplied, price) {
  return deliver({name, english_name, quantity, unit, billingUnit:unit},
    supplied == null ? {action:'missing'} : {action:'deliver', quantity:supplied, unit, price});
}
const order = {
  id:'demo', restaurant:'Kopi Corner', date:'2026-12-05',
  lines:[
    item('黄瓜','Cucumber',2,'kg',1.6,5),
    item('番茄','Tomatoes',3,'kg',3.05,4.5),
    item('红萝卜','Carrots',1,'kg',1,3.8),
    item('豆腐','Tofu',4,'包',4,2),
    item('青柠','Limes',2,'kg')
  ]
};

async function main() {
  const samples = new Map();
  for (const lang of ['en','zh']) {
    const source = {orders:[order], cloud:true, lang, number:'DEMO-20261205-001', revision:1,
      shopName:lang === 'en' ? 'ShopHelper · Sample' : '鲜配助手 · 示例'};
    source.official = {number:source.number, bytes:await renderNote(source)};
    samples.set(lang, source);
  }
  // Serve the real preview and PDF endpoint on loopback with synthetic originals.
  const server = http.createServer(async (req,res)=>{
    try {
      const url = new URL(req.url,'http://localhost');
      if (url.pathname === '/') {
        res.setHeader('Content-Type','text/html; charset=utf-8');
        return res.end('<!doctype html><link rel="stylesheet" href="/styles.css"><body>' +
          '<script>window.ShopAccess={ready:Promise.resolve({cloud:true,canFinalize:false})}</script>' +
          '<script src="/i18n.js"></script><script src="/delivery.js"></script>');
      }
      if (url.pathname === '/api/note') {
        return await sendNote(res,[samples.get(url.searchParams.get('lang'))],req.url);
      }
      const file = url.pathname.slice(1).replace(/^pdfjs\//,'node_modules/pdfjs-dist/legacy/build/');
      if (!files.has(file)) return res.writeHead(404).end();
      res.setHeader('Content-Type',files.get(file));
      res.end(await fs.readFile(path.join(root,file)));
    } catch (err) {
      console.error(err);
      res.destroy(err);
    }
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  let browser;
  try {
    browser = await chromium.launch({channel:'chrome'});
    for (const dir of ['images','samples']) await fs.mkdir(path.join(root,'docs',dir),{recursive:true});
    for (const [lang,source] of samples) {
      const page = await browser.newPage({viewport:{width:1000,height:800}, deviceScaleFactor:1.5});
      await page.goto('http://127.0.0.1:'+server.address().port+'/?lang='+lang);
      await page.evaluate(order=>Delivery.note([order]),order);
      assert.equal(await page.locator('.note-sheets img').count(),1,await page.locator('[role=status]').innerText());
      const name = lang === 'en' ? 'delivery' : 'delivery-zh';
      await page.evaluate(()=>document.activeElement.blur());
      await page.locator('.note-preview').screenshot({path:path.join(root,'docs/images',name+'.png')});
      const [download] = await Promise.all([
        page.waitForEvent('download'),
        page.getByRole('button',{name:lang === 'en' ? 'Download PDF' : '下载 PDF'}).click()
      ]);
      const file = path.join(root,'docs/samples',name+'.pdf');
      await download.saveAs(file);
      assert.deepEqual(await fs.readFile(file),source.official.bytes);
      await page.close();
    }
    console.log(finalTotals(total(order.lines)));
  } finally {
    await browser?.close();
    server.close();
  }
}

main().catch(err=>{console.error(err); process.exitCode=1;});
