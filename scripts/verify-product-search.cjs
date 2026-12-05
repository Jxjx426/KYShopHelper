'use strict';
// Requires Chrome and Playwright. Only a synthetic catalog is loaded.
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const path=require('node:path');

async function main() {
  const browser=await chromium.launch({channel:'chrome'});
  try {
    const page=await browser.newPage({viewport:{width:375,height:812},isMobile:true,hasTouch:true});
    page.setDefaultTimeout(4500);
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    await page.route('**/*',route=>route.fulfill({contentType:'text/html',body:
      '<meta name="viewport" content="width=device-width"><main></main>'}));
    await page.goto('http://localhost/?lang=en');
    for (const file of ['styles.css','text-intake.css']) await page.addStyleTag({path:path.join(__dirname,'..',file)});
    for (const file of ['i18n-errors','i18n','ledger','order-catalog','text-order','paper-dates','product-search','intake','text-intake','scan-intake']) {
      await page.addScriptTag({path:path.join(__dirname,'..',file+'.js')});
    }
    await page.evaluate(()=>{
      const item=(id,name,english_name,aliases,active=true)=>({id,name,english_name,aliases,active,zone_id:'z',
        units:[{orderUnit:'kg',billingUnit:'kg',price:'4.00'}]});
      const catalog={restaurants:[{id:'r',active:true,name:'Cafe',aliases:[]}],zones:[{id:'z',active:true,name:'A'}],
        products:[item('a','本地黄瓜','Local cucumber',['Timun']),item('b','日本黄瓜','Japanese cucumber',['Timun','Kyuri']),
          item('c','停售黄瓜','Old cucumber',['Kyuri'],false)],
        restaurantPrices:[{restaurant_id:'r',product_id:'b',billing_unit:'kg',amount:'3.25'}]};
      window.options={date:'2026-12-05',catalog,onCancel(){},onSave(draft){window.saved=OrderCatalog.link(draft,catalog);}};
      TextIntake.open(document.querySelector('main'),options);
    });
    const input=page.getByRole('combobox').and(page.locator('input[type=search]'));
    const choices=page.getByRole('option').and(page.locator('.product-results div'));
    await page.locator('[name=restaurant]').selectOption('r');
    await page.locator('textarea').fill('Unknown 2kg');
    await page.getByText('Review order',{exact:true}).click();
    await input.fill('Timun');
    assert.equal(await choices.count(),2);
    await input.press('ArrowDown');
    await input.press('ArrowDown');
    await input.press('Enter');
    assert.equal(await input.inputValue(),'Japanese cucumber');
    await page.locator('.text-order-fields input[inputmode=decimal]').fill('2');
    await page.locator('.text-order-check input').check();
    await page.getByText('Confirm order').click();
    const line=await page.evaluate(()=>saved.lines[0]);
    assert.equal(line.productId,'b');
    assert.equal(line.priceSnapshot,'3.25');
    await page.evaluate(()=>ScanIntake.open(document.querySelector('main'),{...options,initialText:{
      id:crypto.randomUUID(),restaurantId:'r',text:'Unknown 2kg',edits:[]}}));
    await input.fill('不存在');
    assert.equal(await choices.count(),0);
    await input.fill('ＫＹＵ');
    assert.equal(await choices.count(),1);
    await choices.first().tap();
    assert.equal(await input.inputValue(),'Japanese cucumber');
    await page.evaluate(()=>I18n.setLanguage('zh'));
    assert.equal(await input.inputValue(),'日本黄瓜');
    await input.fill('本地');
    await choices.first().tap();
    assert.equal(await input.inputValue(),'本地黄瓜');
    assert.equal(await page.locator('.text-order-fields select').inputValue(),'kg');
    await page.evaluate(()=>Intake.open(document.querySelector('main'),options));
    await page.locator('[name=restaurant]').fill('Cafe');
    await input.fill('japanese cu');
    await choices.first().tap();
    assert.equal(await page.locator('[name=zone]').inputValue(),'A');
    assert.match(await page.locator('.order-price').innerText(),/3\.25/);
    assert.deepEqual(errors,[]);
    console.log('PASS text, scan and manual search, mobile taps, keyboard, aliases, units, zones and special prices');
  } finally { await browser.close(); }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
