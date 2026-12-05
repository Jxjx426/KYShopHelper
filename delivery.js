const Delivery = (() => {
  const t = (zh,en)=>I18n.t(zh,en);
  const uploaded = new Set();
  async function request(day,change,snapshot) {
    const access = await ShopAccess.ready;
    if (!access) throw Error(t('请重新打开单簿。','Reopen the order book.'));
    const headers = {'Content-Type':'application/json','X-Shop-Book':access.cloud ? 'cloud' : 'local'};
    if (snapshot) headers['X-Shop-Snapshot']=snapshot;
    const url = '/api/orders?day=' + encodeURIComponent(day);
    let payload = change;
    for (;;) {
      const response = await fetch(url,payload ?
        {method:'POST',headers,body:JSON.stringify(payload)} : {cache:'no-store'});
      const result = await response.json();
      if (response.ok) return result;
      const append = result.code === 'append_required';
      const discrepancy = result.code === 'discrepancy_required';
      if (change && result.token && (append || discrepancy)) {
        const question = append ? 'This restaurant already has an order that day. Appending the same items again increases the quantities. Append?'
          : result.messageEn || 'The delivery differs from the order. Save these changes?';
        if (!window.confirm(t(result.message || result.error,question))) {
          throw Error(t('已取消。','Cancelled.'));
        }
        payload = {...change,token:result.token,[append ? 'append' : 'acknowledge']:true};
        continue;
      }
      if (response.status === 403) throw Error(t('此账号没有操作权限。','This account lacks permission.'));
      if (access.cloud && result.message) throw Error(I18n.error(result.message));
      throw Error(response.status===409 ? t('其他人已修改，请刷新后核对。','Changed elsewhere. Refresh and check again.') :
        t('未保存，请核对数量和价格。','Could not save. Check the amount and price.'));
    }
  }
  let previousText,previousDigest;
  async function read(day,known='') {
    const access = await ShopAccess.ready;
    if (access?.cloud && known && globalThis.crypto?.subtle) {
      if (known!==previousText) {
        previousText=known;
        previousDigest=crypto.subtle.digest('SHA-256',new TextEncoder().encode(known))
          .then(bytes=>Array.from(new Uint8Array(bytes),n=>n.toString(16).padStart(2,'0')).join(''));
      }
      return request(day,null,await previousDigest);
    }
    if (!access || access.cloud) return request(day);
    for (const order of Ledger.readOrders(localStorage)) {
      if (uploaded.has(order.id)) continue;
      await request(day,{action:'import',order});
      uploaded.add(order.id);
    }
    return request(day);
  }
  async function importOrder(order) {
    if (!order.restaurantId || order.lines.some(line=>!line.productId)) {
      throw Error(t('请从目录选择餐馆和商品。','Choose the restaurant and products from the catalog.'));
    }
    return request(order.date,{action:'import',order});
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
  async function mark(order,line,type,picked) {
    return request(order.date,{orderId:order.id,lineId:line.id,version:line.version,taskVersion:line.taskVersion,
      action:type,picked,requestId:crypto.randomUUID()});
  }
  function edit(order,line,refresh,access,pickSaved) {
    if (!line.picked || line.unavailable || order.finalizedDocumentId) return;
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
    price.readOnly=access.cloud && access.role==='staff';
    const error=el('p');
    error.className='error';
    const controls=el('div');
    controls.className='form-actions';
    let previous, requestId;
    async function save(type) {
      box.inert=true;
      try {
        if (pickSaved && !await pickSaved) {
          throw Error(t('拿货未确认，请返回核对后重试。','Pick not confirmed. Go back, check the item and retry.'));
        }
        const change={orderId:order.id,lineId:line.id,version:line.version,taskVersion:line.taskVersion,action:type,
          quantity:quantity.value.trim(),unit:units.value,price:price.value.trim()};
        const fingerprint=JSON.stringify(change);
        if (access.cloud && previous!==fingerprint) requestId=crypto.randomUUID();
        previous=fingerprint;
        const saved=await request(order.date,{...change,requestId});
        box.close();
        refresh(saved.line);
      } catch (cause) { error.textContent=cause.message; }
      finally { box.inert=false; }
    }
    controls.append(action(t('确认','Save'),()=>save('deliver'),'primary'),action(t('缺货','Out of stock'),()=>{
      if (window.confirm(t('标记缺货并清除实供？','Mark out of stock and clear the delivered quantity?'))) save('missing');
    }));
    controls.append(action(t('返回','Back'),()=>box.close()));
    box.append(error,controls);
    box.showModal();
  }
  async function note(orders,lang=I18n.lang) {
    const items=orders.map(({date:day,id})=>({day,id}));
    const params=new URLSearchParams({lang,...(items.length===1 ? items[0] : {items:JSON.stringify(items)})});
    const box=dialog(t('送货单','Delivery note'));
    box.classList.add('note-preview');
    const controls=el('div'), status=el('p'), pages=el('div');
    controls.className='note-tools';
    pages.className='note-sheets';
    status.setAttribute('role','status');
    status.textContent=t('正在打开…','Opening…');
    const close=action(t('关闭','Close'),()=>box.close());
    const heading=el('div');
    heading.className='note-heading';
    heading.append(box.querySelector('h2'),close);
    box.append(heading);
    box.append(controls,status,pages);
    const abort=new AbortController();
    let task, url, busy=false;
    box.addEventListener('close',()=>{
      abort.abort();
      task?.destroy().catch(()=>{});
      if (url) URL.revokeObjectURL(url);
    },{once:true});
    box.showModal();
    const fetchNote=async(check=false)=>{
      const response=await fetch('/api/note?'+params+(check?'&check=1':''),{cache:'no-store',signal:abort.signal});
      if (!response.ok || (!check && !response.headers.get('content-type')?.startsWith('application/pdf'))) {
        const data=await response.json().catch(()=>({}));
        throw Error(I18n.lang==='zh' && data.message ? data.message :
          t('无法读取送货单，请核对订单或重试。','Cannot load the note. Check the order or try again.'));
      }
      return response;
    };
    try {
      const response=await fetchNote();
      const version=response.headers.get('X-Note-Version');
      const kind=response.headers.get('X-Note-Kind');
      const titles={
        official:items.length===1 ? t('正式送货单 · 原件','Delivery note · Original') :
          t('正式送货单 · 合订','Delivery notes · Combined originals'),
        draft:t('送货单 · 草稿','Delivery note · Draft'),
        mixed:t('合订送货单 · 含草稿','Combined notes · Includes drafts')
      };
      if (titles[kind]) box.querySelector('h2').textContent=titles[kind];
      const name=decodeURIComponent(response.headers.get('X-Note-Name') || 'delivery.pdf');
      const blob=await response.blob();
      if (!box.open) return;
      url=URL.createObjectURL(blob);
      function checked(label,run,style) {
        const button=action(label,async()=>{
          if (busy) return;
          busy=true;
          button.disabled=true;
          try {
            const latest=await fetchNote(true);
            latest.body?.cancel().catch(()=>{});
            if (!box.open) return;
            if (!version || latest.headers.get('X-Note-Version')!==version) {
              status.textContent=t('单据已更新，请关闭后重新打开。','The note changed. Close and reopen it.');
              return;
            }
            await run();
          } catch (err) {
            if (err.name!=='AbortError') status.textContent=t('操作失败，请重试或下载 PDF。','Try again or download the PDF.');
          } finally { busy=false; button.disabled=false; }
        },style);
        controls.append(button);
      }
      checked(t('下载 PDF','Download PDF'),()=>{
        const link=el('a');
        link.href=url;
        link.download=name;
        box.append(link);
        link.click();
        link.remove();
      },'primary');
      const file=new File([blob],name,{type:'application/pdf'});
      if (navigator.share && navigator.canShare?.({files:[file]})) {
        const share=()=>navigator.share({files:[file]});
        checked(t('分享','Share'),async()=>{
          if (navigator.userActivation?.isActive!==false) return share();
          // Some phones expire the tap while the server checks the order.
          const confirm=dialog(t('分享 PDF','Share PDF'));
          confirm.append(action(t('选择应用','Choose app'),async()=>{
            try { await share(); } catch (err) {
              if (err.name!=='AbortError') status.textContent=t('请下载后发送。','Download the file to send it.');
            } finally { confirm.close(); }
          }),action(t('取消','Cancel'),()=>confirm.close()));
          confirm.showModal();
        });
      }
      try {
        const base='/pdfjs/';
        const pdf=await import(base+'pdf.mjs');
        pdf.GlobalWorkerOptions.workerSrc=base+'pdf.worker.mjs';
        const data=new Uint8Array(await blob.arrayBuffer());
        if (!box.open) return;
        task=pdf.getDocument({data});
        const doc=await task.promise;
        for (let i=1;i<=doc.numPages;i++) {
          if (!box.open) return;
          status.textContent=i+' / '+doc.numPages;
          const page=await doc.getPage(i);
          const size=page.getViewport({scale:1});
          const viewport=page.getViewport({scale:Math.min(2,1900/Math.max(size.width,size.height))});
          const canvas=el('canvas');
          canvas.width=Math.ceil(viewport.width);
          canvas.height=Math.ceil(viewport.height);
          await page.render({canvas,viewport}).promise;
          const image=el('img');
          image.alt=t('送货单第 '+i+' 页','Delivery note page '+i);
          image.tabIndex=0;
          image.setAttribute('role','button');
          image.title=t('放大或缩小','Zoom in or out');
          image.setAttribute('aria-pressed','false');
          image.onclick=()=>image.setAttribute('aria-pressed',String(image.classList.toggle('zoom')));
          image.onkeydown=event=>{
            if (event.key==='Enter' || event.key===' ') { event.preventDefault(); image.click(); }
          };
          image.src=canvas.toDataURL('image/png');
          await image.decode();
          pages.append(image);
          canvas.width=canvas.height=0;
          page.cleanup();
        }
        status.textContent=t('共 '+doc.numPages+' 页 · 点按放大',
          doc.numPages+(doc.numPages===1?' page':' pages')+' · Tap to zoom');
        const access=await ShopAccess.ready;
        if (kind==='draft' && items.length===1 && access?.cloud && access.canFinalize) {
          checked(t('定稿','Finalize'),async()=>{
            const {day,id}=items[0];
            if (!window.confirm(orders[0].restaurant+' · '+day+'\n'+t(
              '确认数量、价格和语言？定稿会分配正式单号并锁定订单。',
              'Checked quantities, prices and language? This issues a number and locks the order.'))) return;
            status.textContent=t('正在定稿…','Finalizing…');
            let result;
            try {
              result=await fetch('/api/finalize',{method:'POST',headers:{'Content-Type':'application/json'},
                body:JSON.stringify({id,day,lang,version,finalChecked:true})});
            } catch {
              status.textContent=t('连接中断，请重新打开核对是否已定稿。','Connection lost. Reopen to check whether the note was issued.');
              return;
            }
            if (!result.ok) {
              const error=await result.json().catch(()=>({}));
              status.textContent=t(error.message || '定稿未完成，请重新打开核对。',
                error.messageEn || 'Could not finalize. Check all quantities and prices, then reopen the note.');
              return;
            }
            document.dispatchEvent(new CustomEvent('note-finalized',{detail:{id}}));
            if (box.open) { box.close(); await note(orders,lang); }
          },'stamp');
        }
        checked(t('打印','Print'),()=>{
          const sheet=pages;
          sheet.id='print-note';
          document.body.append(sheet);
          window.addEventListener('afterprint',()=>sheet.remove(),{once:true});
          box.close();
          window.print();
        });
      } catch {
        status.textContent=t('预览未完成，请下载 PDF 查看。','Preview unavailable. Download the PDF to view it.');
      }
    } catch (error) {
      status.textContent=error.message;
    }
  }
  return {read,mark,edit,note,importOrder};
})();
