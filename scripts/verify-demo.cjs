'use strict';

// Run with Playwright and Chrome against a standalone demo URL. Block all API
// traffic before navigation so even a mistaken shop URL cannot change a ledger.
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const {chromium}=require('playwright');

// Mock availability and all Gemini POSTs. On-device recognition runs for real.
function scanMock() {
  let next;
  const calls=[];
  return {
    calls,enabled:false,
    expect(result) { assert.equal(next,undefined); next=result; },
    async respond(route) {
      if (route.request().method()==='GET') return route.fulfill({json:{enabled:this.enabled}});
      calls.push(route.request().postDataJSON());
      const result=next;
      next=undefined;
      if (!result || result==='offline') return route.abort('internetdisconnected');
      return route.fulfill({json:{rows:[result]}});
    }
  };
}

async function verifyIntake(page,scans,noOverflow) {
  const button=name=>page.getByRole('button',{name,exact:true});
  const field=name=>page.getByLabel(name,{exact:true});
  const orders=page.locator('[data-nav="orders"]');
  const add=button('+ New order');
  const sample=button('Review sample without AI');
  const scan=button('Scan');
  const consent=page.locator('.scan-options').getByRole('checkbox',{name:/Gemini/});
  const confirmed=field('Checked against source');
  async function photo() {
    await orders.click();
    await add.click();
    await button('Photo').click();
    await button('Load sample photo').waitFor();
  }
  async function send(result) {
    await consent.waitFor();
    assert.equal(await consent.isChecked(),false);
    assert(await scan.isDisabled());
    await consent.check();
    scans.expect(result);
    await scan.click();
  }
  async function save(restaurant,expected) {
    await confirmed.check();
    await button('Confirm order').click();
    await add.waitFor();
    await page.reload();
    await page.locator('.entry').filter({hasText:restaurant}).locator('.entry-action').click();
    await page.locator('.pick-detail').filter({hasText:expected}).waitFor();
  }
  await photo();
  await button('Load sample photo').click();
  await sample.waitFor();
  await noOverflow();
  await button('Check availability again').waitFor();
  await page.locator('.scan-options summary').click();
  assert(await scan.isDisabled());
  assert(await consent.isDisabled());
  assert.equal(scans.calls.length,0);
  scans.enabled=true;
  await button('Check availability again').click();
  await send('offline');
  await page.locator('.scan-form [role=alert]').waitFor();
  assert.equal(scans.calls.length,1);
  assert.equal(scans.calls[0].consent,true);
  await sample.click();
  await page.getByText('Prepared sample · No AI used for these rows.').waitFor();
  await confirmed.waitFor();
  assert.equal(await page.locator('.text-order-row').count(),3);
  await button('Confirm order').click();
  await page.getByText('Check the source and restaurant first.').waitFor();
  await save('Kopi Corner',/Carrot\s*500 g/);
  await page.getByText('Original photo',{exact:true}).click();
  await page.locator('.order-photo').evaluate(img=>img.decode());
  assert.equal(scans.calls.length,1,'Offline review and confirmation must stay local');

  // A user upload must never inherit the canned sample result.
  await photo();
  await field('Restaurant').selectOption({label:'Garden Noodles'});
  const buffer=await require('sharp')(Buffer.from(
    '<svg width="400" height="150"><text x="12" y="60" font-size="32">Apple 750 g</text></svg>'
  )).png().toBuffer();
  await field('Order screenshot').setInputFiles({name:'fixture.png',mimeType:'image/png',buffer});
  await consent.waitFor();
  assert.equal(await sample.isVisible(),false);
  assert.equal(scans.calls.length,1);
  await send({sourceLine:1,sourceText:'Apple 750 g',productId:'apple',quantity:'750',unit:'g',status:'ready'});
  await confirmed.waitFor();
  const upload=scans.calls[1];
  assert.equal(upload.consent,true);
  assert.equal(upload.sourceType,'image');
  assert.equal(upload.image.mimeType,'image/jpeg');
  assert.deepEqual(upload.catalog.restaurants.map(r=>r.id),['garden']);
  assert.doesNotMatch(JSON.stringify(upload.catalog),/price|orders/i);
  assert((await require('sharp')(Buffer.from(upload.image.data,'base64')).metadata()).width>0);
  await save('Garden Noodles',/Apple\s*750 g/);

  await orders.click();
  await add.click();
  await field('Restaurant').selectOption({label:'Garden Noodles'});
  const text='please send four kg of cucumber';
  await field('WhatsApp message').fill(text);
  await button('Review order').click();
  await button('Scan unresolved lines').click();
  await send({sourceLine:1,sourceText:text,productId:'cucumber',quantity:'4',unit:'kg',status:'ready'});
  await save('Garden Noodles',/Cucumber\s*4 kg/);
  assert.equal(scans.calls.length,3);
  assert.equal(scans.calls[2].sourceType,'text');
  assert.equal(scans.calls[2].sourceText,text);
  assert.equal(scans.calls[2].consent,true);
  // Run the real bundled OCR while the cloud service is unavailable.
  // Leave these unsaved review rows and the original image for the reset test.
  scans.enabled=false;
  await photo();
  await button('Load sample photo').click();
  await button('Check availability again').waitFor();
  await button('Read on this device').click();
  await page.getByText('On-device OCR · Check every row against the photo.').waitFor({timeout:60000});
  const rows=page.locator('.text-order-lines .text-order-row');
  const extracted=await rows.evaluateAll(nodes=>nodes.map(node=>
    ['Item','Quantity','Unit'].map(label=>node.querySelector('[aria-label="'+label+'"]')?.value)));
  assert.deepEqual(extracted,[['Tomatoes','2','kg'],['Carrot','500','g'],['Apple','1','kg']]);
}

async function verify(url) {
  const browser=await chromium.launch({channel:'chrome'});
  try {
    const page=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true,
      serviceWorkers:'block',acceptDownloads:true});
    const errors=[];
    const scans=scanMock();
    page.on('pageerror',error=>errors.push(error.message));
    // A plain local static server ignores Netlify's _headers file.
    let policy;
    if (process.argv.includes('--local-headers')) {
      assert(['localhost','127.0.0.1'].includes(url.hostname));
      const headers=await (await fetch(new URL('/_headers',url))).text();
      policy=headers.match(/Content-Security-Policy: (.+)/)?.[1];
      assert(policy,'Missing local demo policy');
    }
    await page.context().route('**/*',async route=>{
      const request=route.request();
      const target=new URL(request.url());
      if (target.origin===url.origin && target.pathname==='/api/scan' && !target.search && ['GET','POST'].includes(request.method()))
        return scans.respond(route);
      if (target.origin!==url.origin || request.method()!=='GET' ||
          /^\/(api|\.netlify\/functions)(\/|$)/.test(target.pathname)) {
        errors.push('Unexpected network request '+target.pathname);
        return route.abort();
      }
      if (policy && request.isNavigationRequest()) {
        const response=await route.fetch();
        return route.fulfill({response,headers:{...response.headers(),'content-security-policy':policy}});
      }
      return route.continue();
    });
    const button=name=>page.getByRole('button',{name,exact:true});
    const picking=page.locator('[data-nav="picking"]');
    const picked=page.getByRole('checkbox',{name:/Kopi Corner.*Cucumber/});
    const noOverflow=async()=>assert(await page.evaluate(()=>
      document.documentElement.scrollWidth<=window.innerWidth),'Mobile page overflows');
    async function confirm(action,expected,accept) {
      const [message]=await Promise.all([
        page.waitForEvent('dialog').then(async dialog=>{
          await (accept ? dialog.accept() : dialog.dismiss());
          return dialog.message();
        }),
        action.click()
      ]);
      assert.match(message,expected);
    }
    await page.goto(url.href);
    await page.locator('.demo-bar').waitFor();
    assert.match(await page.locator('html').getAttribute('lang'),/^en/);
    await noOverflow();
    await picking.click();
    assert.equal(await picked.isChecked(),false);
    await picked.check();
    await button('Enter actual').click();
    await page.getByLabel('Delivered',{exact:true}).fill('1.6');
    await confirm(button('Save'),/20(\.0+)?%/,false);
    await page.getByText('Cancelled.',{exact:true}).waitFor();
    await confirm(button('Save'),/20(\.0+)?%/,true);
    await page.getByRole('button',{name:/1\.6.*RM 8\.00/}).waitFor();
    await page.reload();
    await picking.click();
    assert(await picked.isChecked());
    await page.locator('[data-nav="notes"]').click();
    await page.locator('.note-card').filter({hasText:'Kopi Corner'}).click();
    await noOverflow();

    async function preview(count,label) {
      await button('View PDF').click();
      await page.locator('.note-sheets img').nth(count-1).waitFor({timeout:90000});
      const [download]=await Promise.all([page.waitForEvent('download'),button('Download PDF').click()]);
      const {getDocument}=await import('pdfjs-dist/legacy/build/pdf.mjs');
      const task=getDocument({data:new Uint8Array(await fs.readFile(await download.path()))});
      try {
        const doc=await task.promise;
        assert.equal(doc.numPages,count);
        const content=await (await doc.getPage(count)).getTextContent();
        const text=content.items.map(item=>item.str).join(' ');
        assert.match(text,label);
        assert.match(text,/RM 26\.00/);
      } finally { await task.destroy(); }
      await button('Close').click();
    }
    await preview(1,/DEMO.*Delivery note/);
    // Keyboard navigation also crosses the month boundary on the first day.
    await page.locator('.calendar-day[aria-pressed=true]').press('ArrowLeft');
    await page.locator('.calendar-day:enabled[aria-pressed=false]').click();
    await page.getByLabel('PDF language').selectOption('zh');
    await preview(2,/演示样单.*送货单/);
    await verifyIntake(page,scans,noOverflow);
    await page.locator('#language').click();
    await button('全店配货').waitFor();
    await Promise.all([page.waitForEvent('load'),confirm(button('重置'),/恢复/,true)]);
    await picking.click();
    assert.equal(await picked.isChecked(),false);
    assert.equal(await page.locator('.pick-detail').count(),4);
    assert.equal(scans.calls.length,3);
    const storage=await page.context().storageState({indexedDB:true});
    const origin=storage.origins.find(item=>item.origin===url.origin);
    assert(!origin.localStorage.some(item=>item.name.includes('shophelper:scan:')));
    assert(!origin.indexedDB.some(db=>db.stores.some(store=>store.name==='images' && store.records.length)));
    assert(!await page.evaluate(()=>Object.keys(sessionStorage).some(key=>key.includes('shophelper:scan:'))));
    assert.deepEqual(errors,[]);
    console.log('Mobile demo passed: on-device OCR, offline sample, mock photo/text scans, consent, order confirmation, picking, 20% warning, persistence, bilingual PDFs, reset and network isolation.');
  } finally { await browser.close(); }
}

verify(new URL(process.argv[2])).catch(error=>{console.error(error);process.exitCode=1;});
