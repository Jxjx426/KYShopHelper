'use strict';

// Run with Playwright and Chrome against a standalone demo URL. Block all API
// traffic before navigation so even a mistaken shop URL cannot change a ledger.
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const {chromium}=require('playwright');

async function verify(url) {
  const browser=await chromium.launch({channel:'chrome'});
  try {
    const page=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true,
      serviceWorkers:'block',acceptDownloads:true});
    const errors=[];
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
    await page.locator('#language').click();
    await button('全店配货').waitFor();
    await Promise.all([page.waitForEvent('load'),confirm(button('重置'),/恢复/,true)]);
    await picking.click();
    assert.equal(await picked.isChecked(),false);
    assert.deepEqual(errors,[]);
    console.log('Mobile demo passed: picking, 20% warning, persistence, bilingual PDF previews and downloads, reset, network isolation.');
  } finally { await browser.close(); }
}

verify(new URL(process.argv[2])).catch(error=>{console.error(error);process.exitCode=1;});
