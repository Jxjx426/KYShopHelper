const Delivery = (() => {
  const t = (zh,en)=>I18n.t(zh,en);
  const uploaded = new Set();
  async function request(day,change) {
    const response = await fetch('/api/orders?day='+encodeURIComponent(day),change ?
      {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(change)} : {cache:'no-store'});
    const result = await response.json();
    if (!response.ok) throw Error(response.status===409 ? t('其他人已修改，请刷新后核对。','Changed elsewhere. Refresh and check again.') :
      t('未保存，请核对数量和价格。','Could not save. Check the amount and price.'));
    return result;
  }
  async function read(day) {
    for (const order of Ledger.readOrders(localStorage)) {
      if (uploaded.has(order.id)) continue;
      await request(day,{action:'import',order});
      uploaded.add(order.id);
    }
    return request(day);
  }
  function el(tag,text) {
    const node=document.createElement(tag);
    if (text!==undefined) node.textContent=text;
    return node;
  }
  function dialog(title) {
    const box=el('dialog');
    box.className='delivery';
    box.append(el('h2',title));
    box.addEventListener('close',()=>box.remove());
    document.body.append(box);
    return box;
  }
  function action(label,handler,style='quiet') {
    const button=el('button',label);
    button.type='button';
    button.className=style;
    button.onclick=handler;
    return button;
  }
  function edit(order,line,refresh) {
    const box=dialog(order.restaurant+' · '+I18n.product(line));
    box.append(el('p',t('订购 ','Ordered ')+line.quantity+' '+I18n.unit(line.unit)));
    const billing=line.billingUnit || line.unit;
    const weight=['g','kg'].includes(billing);
    const choices=weight ? ['kg','g'] : [billing];
    const compatible=choices.includes(line.unit);
    function field(label,control,value) {
      const wrapper=el('label',label);
      wrapper.className='field';
      control.value=value;
      wrapper.append(control);
      box.append(wrapper);
      return control;
    }
    const quantity=field(t('实供','Delivered'),el('input'),line.actual?.quantity ?? (compatible ? line.quantity : ''));
    quantity.inputMode='decimal';
    const units=el('select');
    for (const unit of choices) units.add(new Option(I18n.unit(unit),unit));
    field(t('单位','Unit'),units,line.actual?.unit || (compatible ? line.unit : billing));
    const price=field('RM / '+I18n.unit(billing),el('input'),line.actual?.price ?? line.priceSnapshot ?? '');
    price.inputMode='decimal';
    const error=el('p');
    error.className='error';
    const controls=el('div');
    controls.className='form-actions';
    async function save(type) {
      box.inert=true;
      try {
        await request(order.date,{orderId:order.id,lineId:line.id,version:line.version,action:type,
          quantity:quantity.value.trim(),unit:units.value,price:price.value.trim()});
        box.close();
        refresh();
      } catch (cause) { error.textContent=cause.message; }
      finally { box.inert=false; }
    }
    controls.append(action(t('确认','Save'),()=>save('deliver'),'primary'),action(t('缺货','Out of stock'),()=>save('missing')));
    if (line.picked) controls.append(action(t('撤销配货','Reset'),()=>save('reset')));
    controls.append(action(t('返回','Back'),()=>box.close()));
    box.append(error,controls);
    box.showModal();
  }
  async function note(orders) {
    const first=orders[0];
    const current=(await request(first.date)).filter(order=>order.restaurant===first.restaurant);
    const lines=current.flatMap(order=>order.lines);
    const sum=Fulfillment.total(lines);
    const box=dialog(t('送货单','Delivery note'));
    box.append(el('h3',first.restaurant),el('p',first.date));
    const table=el('table');
    const header=table.createTHead().insertRow();
    for (const title of [t('商品','Item'),t('实供','Delivered'),t('单价','Rate'),t('金额','Amount')]) header.append(el('th',title));
    const body=table.createTBody();
    for (const line of lines) {
      const row=body.insertRow();
      const actual=line.actual;
      row.insertCell().textContent=I18n.product(line);
      row.insertCell().textContent=line.unavailable ? t('缺货','Out of stock') : actual ? actual.quantity+' '+I18n.unit(actual.unit) : t('待确认','Pending');
      row.insertCell().textContent=actual ? actual.price+' / '+I18n.unit(line.billingUnit || line.unit) : '—';
      row.insertCell().textContent=actual?.amount || '—';
    }
    box.append(table);
    if (sum===null || !lines.length) box.append(el('p',t('请先确认每项实供和价格。','Confirm each quantity and price first.')));
    else {
      box.append(el('h3',t('合计','Total')+' RM '+sum));
      const warning=el('p');
      warning.className='error';
      box.append(warning);
      box.append(action(t('打印 / 保存 PDF','Print / Save PDF'),async()=>{
        let latest;
        try { latest=(await request(first.date)).filter(order=>order.restaurant===first.restaurant); }
        catch { warning.textContent=t('连接失败，请重试。','Connection failed. Try again.'); return; }
        if (!box.open) return;
        if (JSON.stringify(latest)!==JSON.stringify(current)) {
          warning.textContent=t('配货已改变，请重新打开送货单核对。','Picking changed. Reopen the note to check it.');
          return;
        }
        warning.remove();
        box.close();
        const sheet=el('section');
        sheet.id='print-note';
        for (const child of box.children) if (child.tagName!=='BUTTON') sheet.append(child.cloneNode(true));
        document.body.append(sheet);
        const old=document.title;
        document.title=first.restaurant+' '+first.date;
        window.addEventListener('afterprint',()=>{sheet.remove();document.title=old;},{once:true});
        window.print();
      },'primary'));
    }
    box.append(action(t('返回','Back'),()=>box.close()));
    box.showModal();
  }
  return {read,edit,note};
})();
