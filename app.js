(function () {
  'use strict';

  const view = document.getElementById('view');
  const dayInput = document.getElementById('day');
  const notice = document.getElementById('notice');
  const navigation = document.querySelectorAll('[data-nav]');
  const dayPattern = /^\d{4}-\d{2}-\d{2}$/;
  let renderNumber = 0;
  const shared = location.protocol !== 'file:';
  let access;
  let scope = '';
  let canImport = false;
  let lastOrders = '';
  let picker = null;
  let displayedRoute = '';
  let changeNumber = 0;
  let loadingOrders = 0;
  let productsById = new Map();
  let scanTransfer;
  const imageUrls = [];

  const msg = (zh, en) => () => I18n.t(zh, en);
  const items = count => count + (count === 1 ? ' item' : ' items');
  function remaining(count) {
    return I18n.t('还差 ' + count + ' 样', items(count) + ' left');
  }

  async function requestCatalog(change) {
    let response;
    try {
      response = await fetch('/api/catalog', change ? {method: 'POST',
        headers: {'Content-Type': 'application/json'}, body: JSON.stringify(change)} : {cache: 'no-store'});
    } catch {
      throw new Error('连不上本机单簿，请检查服务后重试。');
    }
    let data;
    try { data = await response.json(); }
    catch { throw new Error('未能读取店铺资料，请用本机服务打开。'); }
    if (!response.ok) {
      const error = new Error(data.error || '店铺资料未保存。');
      error.status = response.status;
      error.statusCode = response.status;
      throw error;
    }
    if (Array.isArray(data.products)) productsById = new Map(data.products.map(product => [product.id, product]));
    return data;
  }

  function element(tag, className, content) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (typeof content === 'function') I18n.bind(node, 'textContent', content);
    else if (content !== undefined) node.textContent = content;
    return node;
  }

  function button(label, className, action) {
    const node = element('button', className, label);
    node.type = 'button';
    node.addEventListener('click', action);
    return node;
  }

  function locationState() {
    const [section, date, id] = location.hash.slice(1).split('/');
    const validDate = dayPattern.test(date || '') && Number.isFinite(Date.parse(date + 'T12:00:00Z'))
      && new Date(date + 'T12:00:00Z').toISOString().slice(0, 10) === date;
    return { section: ['new', 'text', 'scan', 'order', 'picking', 'settings','notes'].includes(section) ? section : 'orders',
      date: validDate ? date : Ledger.today(), id };
  }

  function go(section, date, id) {
    location.hash = [section, date, id].filter(Boolean).join('/');
  }

  function heading(title, action) {
    const head = element('div', 'heading');
    head.append(element('h1', '', title));
    if (action) head.append(action);
    view.append(head);
  }

  function emptyState(message, action) {
    const box = element('div', 'empty');
    box.append(element('p', '', message));
    if (action) box.append(action);
    view.append(box);
  }

  function tableHead(left, right) {
    const head = element('div', 'ledger-head');
    head.append(element('span', '', left), element('span', '', right));
    view.append(head);
    return head;
  }

  function amount(value, unit) {
    return value.toLocaleString(I18n.t('zh-MY', 'en-MY'), { maximumSignificantDigits: 21 }) + ' ' + I18n.unit(unit);
  }

  function ordersPage(orders, date) {
    const add = () => go(location.protocol === 'file:' ? 'new' : 'text', date);
    const addOrder = msg('＋ 接新单', '+ New order');
    heading(msg('送货单簿', 'Order book'), orders.length && canImport ? button(addOrder, 'primary', add) : null);
    if (shared) view.append(button(msg('历史订单','History'),'quiet history-link',()=>
      PaperDates.open(date,day=>go('orders',day),true)));
    if (!orders.length) {
      emptyState(msg('当天还没有订单', 'No orders for this date'), canImport ? button(addOrder, 'primary', add) : null);
      return;
    }
    tableHead(msg('餐馆', 'Restaurant'), msg('处理进度', 'Progress'));
    const restaurants = new Map();
    for (const order of orders) {
      if (!restaurants.has(order.restaurant)) restaurants.set(order.restaurant, []);
      restaurants.get(order.restaurant).push(order);
    }
    const entries = Array.from(restaurants.values(), tickets => {
      const lines = tickets.flatMap(ticket => ticket.lines);
      const waiting=shared ? lines.filter(line=>line.picked && !line.actual && !line.unavailable).length : 0;
      const pending = lines.filter(line => !line.picked).length + waiting;
      const priority = pending === 0 ? 2 : pending === lines.length && !waiting ? 1 : 0;
      return { order: tickets[0], total: lines.length, pending, waiting, priority };
    });
    entries.sort((left, right) => left.priority - right.priority);
    entries.forEach(({ order, total, pending, waiting }) => {
      const row = element('article', 'entry');
      const main = element('div', 'entry-main');
      main.append(element('h2', 'row-name', order.restaurant));
      const progress = () => waiting ? pickingProgress(pending-waiting,waiting) :
        pending === 0 ? I18n.t('已处理 · ' + total + ' 样', 'Done · ' + items(total)) :
        pending === total ? I18n.t(pending + ' 样待配', items(pending) + ' to pick') : remaining(pending);
      main.append(element('p', 'sub', progress));
      const label = pending === 0 ? msg('看订单', 'View order') :
        pending === total && !waiting ? msg('去配货', 'Pick') : msg('继续配货', 'Continue');
      const action = button(label, pending ? 'stamp entry-action' : 'quiet entry-action', () => go('order', date, order.id));
      I18n.bind(action, 'aria-label', () => order.restaurant + I18n.t('，', ', ') + label());
      row.append(main);
      if (shared) {
        const pdf=button('PDF','quiet quick-note',()=>Delivery.note([order]));
        I18n.bind(pdf,'aria-label',()=>order.restaurant+' · '+I18n.t('送货单 PDF','Delivery note PDF'));
        row.append(pdf);
      }
      row.append(action);
      view.append(row);
    });
  }

  function pickingProgress(left,waiting) {
    return [left && I18n.t(left+' 样待拿',left+' to pick'),
      waiting && I18n.t(waiting+' 样待填实供',waiting+' to measure')].filter(Boolean).join(' · ') ||
      I18n.t('已处理','Done');
  }

  // Quantities, prices, checkmarks and locks can change in place. Only rebuild
  // the list if its grouping, membership or original order message changes.
  function pickingShape(orders) {
    return JSON.stringify(orders.map(o=>[o.id,o.restaurant,o.sourceText,o.sourceImageId,
      o.lines.map(l=>[l.id,l.zone,l.name,l.productId,l.quantity,l.unit])]));
  }

  function refreshProgress(panel) {
    const left=panel.lines.filter(line=>!line.picked).length;
    const waiting=panel.lines.filter(line=>line.picked && !line.actual && !line.unavailable).length;
    I18n.bind(panel.progress,'textContent',()=>pickingProgress(left,waiting));
    if (panel.done) panel.done.hidden=Boolean(left || waiting || panel.pending);
  }

  function syncPicker(orders) {
    if (!picker || picker.shape!==pickingShape(orders)) return false;
    orders.forEach((next,i)=>{
      const order=picker.orders[i];
      const lockChanged=order.finalizedDocumentId!==next.finalizedDocumentId;
      order.finalizedDocumentId=next.finalizedDocumentId;
      next.lines.forEach((line,j)=>{
        const current=order.lines[j];
        if (!lockChanged && JSON.stringify(current)===JSON.stringify(line)) return;
        Object.assign(current,line);
        picker.refresh.get(current)();
      });
    });
    refreshProgress(picker);
    return true;
  }

  function pickBox(order, line, label) {
    if (shared) {
      const panel=picker;
      const row = element('div','pick-row delivery-row');
      let saving=false;
      let pickSaved;
      const check=element('input');
      check.type='checkbox';
      I18n.bind(check,'aria-label',()=>I18n.t('已拿货','Picked')+' · '+order.restaurant+' · '+productName(line));
      const item=element('label','pick-item');
      const detail=element('span','pick-detail');
      detail.append(element('span','',label),element('strong','',()=>amount(line.quantity,line.unit)));
      item.append(check,detail);
      const error=element('small','pick-error');
      error.setAttribute('role','alert');
      function update() {
        const locked=Boolean(order.finalizedDocumentId);
        check.checked=line.picked && !line.unavailable;
        check.disabled=locked || line.unavailable;
        check.setAttribute('aria-disabled',String(check.disabled || saving));
        // Allow typing while the pick request is in flight. The editor waits
        // for the persisted line version before submitting quantities.
        action.disabled=locked || (saving && (!line.picked || line.unavailable));
        action.className=line.picked && !line.actual && !line.unavailable ? 'stamp':'quiet';
        row.setAttribute('aria-busy',String(saving));
        I18n.refresh(row);
      }
      function saved(patch) {
        changeNumber++;
        lastOrders='';
        if (!patch || patch.id!==line.id) {
          // Old servers and stored receipts may lack the updated line.
          if (panel===picker) render();
          return;
        }
        Object.assign(line,patch);
        error.textContent='';
        update();
        refreshProgress(panel);
      }
      async function mark(type,picked) {
        if (saving) return;
        const previous={picked:line.picked,actual:line.actual,unavailable:line.unavailable};
        saving=true;
        panel.pending++;
        changeNumber++;
        error.textContent='';
        line.unavailable=type==='missing';
        line.picked=line.unavailable || Boolean(picked);
        if (type!=='pick') line.actual=null;
        update();
        refreshProgress(panel);
        try {
          const result=await Delivery.mark(order,line,type,picked);
          saved(result.line);
          return Boolean(result.line);
        } catch (cause) {
          Object.assign(line,previous);
          error.textContent=cause instanceof TypeError ?
            I18n.t('连接中断，请核对后重试。','Connection lost. Check and retry.') : cause.message;
          lastOrders='';
        } finally {
          changeNumber++;
          saving=false;
          panel.pending--;
          update();
          refreshProgress(panel);
        }
      }
      // Keep keyboard focus on the checkbox while preventing duplicate writes.
      check.onclick=event=>{ if (saving) event.preventDefault(); };
      check.onchange=()=>{
        if (!check.checked && line.actual) {
          if (!window.confirm(I18n.t('撤销拿货并清除这项实供和金额？','Unpick and clear the delivered quantity and amount?'))) {
            check.checked=true;
            return;
          }
          return mark('reset');
        }
        pickSaved=mark('pick',check.checked);
      };
      const status=()=>line.unavailable ? I18n.t('缺货','Out of stock')+(order.finalizedDocumentId?'':I18n.t(' · 恢复',' · Restore')) :
        !line.picked ? I18n.t('缺货','Out of stock') :
        line.actual ? amount(line.actual.quantity,line.actual.unit)+' · RM '+line.actual.amount :
        I18n.t('填实供','Enter actual');
      const action=button(status,'quiet',()=>{
        if (line.unavailable) return mark('reset');
        if (line.picked) return Delivery.edit(order,line,saved,access,saving ? pickSaved : null);
        if (window.confirm(label()+' · '+I18n.t('确认缺货？','Mark out of stock?'))) return mark('missing');
      });
      panel.refresh.set(line,update);
      row.append(item,action,error);
      update();
      return row;
    }
    const row = element('label', 'pick-row' + (line.picked ? ' is-picked' : ''));
    const check = element('input');
    check.type = 'checkbox';
    check.checked = line.picked;
    check.id = 'pick-' + order.id + '-' + line.id;
    I18n.bind(check, 'aria-label', () => [order.restaurant, productName(line), amount(line.quantity, line.unit)].join(I18n.t('，', ', ')));
    check.addEventListener('change', () => {
      try {
        Ledger.setPicked(window.localStorage, order.id, line.id, check.checked);
        render();
        document.getElementById(check.id)?.focus({ preventScroll: true });
      } catch (error) {
        check.checked = !check.checked;
        I18n.bind(notice, 'textContent', () => I18n.error(error.message || '未保存，请重试。'));
      }
    });
    row.append(check, element('span', '', label), element('strong', '', () => amount(line.quantity, line.unit)));
    return row;
  }

  function groups(orders) {
    const zones = new Map();
    for (const order of orders) {
      for (const line of order.lines) {
        const zone = line.zone || '未分区';
        if (!zones.has(zone)) zones.set(zone, []);
        zones.get(zone).push({ order, line });
      }
    }
    return zones;
  }

  function productName(line) {
    return I18n.lang === 'en' ? productsById.get(line.productId)?.english_name || line.name : line.name;
  }

  function photoKeys(orderId) {
    try {
      const keys = JSON.parse(localStorage.getItem(scope + 'photos:' + orderId));
      return Array.isArray(keys) ? keys : [];
    } catch { return []; }
  }

  function rememberPhoto(orderId,imageId) {
    const keys = new Set(photoKeys(orderId));
    keys.add(imageId);
    try { localStorage.setItem(scope + 'photos:' + orderId,JSON.stringify([...keys])); }
    catch {
      window.alert(I18n.t('订单已保存，本机未能关联原图。','Order saved. The original photo could not be linked on this device.'));
    }
  }

  function pickingPage(orders, date, singleOrder) {
    if (singleOrder) view.append(button(msg('‹ 订单', '‹ Orders'), 'quiet back', () => go('orders', date)));
    heading(singleOrder ? singleOrder.restaurant : msg('全店配货', 'Picking list'));
    if (shared && singleOrder) view.append(button(msg('送货单 PDF','Delivery note PDF'),'stamp',async()=>{
      try { await Delivery.note([singleOrder]); } catch (error) { notice.textContent=error.message; }
    }));
    if (!orders.length) {
      emptyState(msg('当天没有配货项目', 'Nothing to pick for this date'), canImport ? button(msg('接新单', 'New order'), 'stamp',
        () => go(location.protocol === 'file:' ? 'new' : 'text', date)) : null);
      return;
    }
    const lines = orders.flatMap(order => order.lines);
    const left = lines.filter(line => !line.picked).length;
    const waiting=shared ? lines.filter(line=>line.picked && !line.actual && !line.unavailable).length : 0;
    const header=tableHead(shared ? msg('勾选已拿货','Picked') :
      singleOrder ? msg('商品', 'Products') : msg(orders.length + ' 张订单', orders.length + (orders.length === 1 ? ' order' : ' orders')),
      ()=>pickingProgress(left,waiting));
    if (shared) picker={orders,lines,shape:pickingShape(orders),refresh:new Map(),pending:0,
      progress:header.lastElementChild};
    for (const [zone, records] of groups(orders)) {
      const group = element('section', 'group');
      group.append(element('h2', 'zone-title', zone === '未分区' ? msg(zone, 'Unassigned') : zone));
      for (const {order, line} of records) {
        const label = () => singleOrder ? productName(line) : productName(line) + ' · ' + order.restaurant;
        group.append(pickBox(order, line, label));
      }
      view.append(group);
    }
    if (singleOrder && (shared || left===0)) {
      const done=button(msg('回单簿', 'Back to orders'), 'stamp back', () => go('orders', date));
      done.hidden=Boolean(left || waiting);
      if (shared) picker.done=done;
      view.append(done);
    }
    if (singleOrder) {
      for (const order of orders) {
        const photos = access.cloud ? photoKeys(order.id) : order.sourceImageId ? [order.sourceImageId] : [];
        if (!order.sourceText && !photos.length) continue;
        const original = element('details', 'original-order');
        original.append(element('summary', '', msg('原消息', 'Original message')), element('p', '', order.sourceText));
        if (photos.length) {
          I18n.bind(original.firstChild,'textContent','原始截图','Original photo');
          original.addEventListener('toggle', async () => {
            if (!original.open || original.querySelector('img')) return;
            try {
              const images = await Promise.all(photos.map(id => ScanIntake.readImage(id)));
              if (!original.isConnected || original.querySelector('img')) return;
              for (const record of images) {
                if (!record?.original) continue;
                const picture = element('img','order-photo');
                I18n.bind(picture,'alt','这张订单的原始截图','Original photo for this order');
                picture.src = URL.createObjectURL(record.original);
                imageUrls.push(picture.src);
                original.insertBefore(picture,original.lastChild);
              }
              if (images.some(record=>!record?.original)) throw Error();
            } catch {
              if (original.isConnected) I18n.bind(notice,'textContent','本机没有找到这张原图。','The original photo could not be opened on this device.');
            }
          });
        }
        view.append(original);
      }
    }
    // Saved picking progress is usable offline. Fill in optional catalog translations when available.
    if (!productsById.size && location.protocol !== 'file:' && lines.some(line => line.productId)) {
      requestCatalog().then(() => I18n.refresh(view)).catch(() => {});
    }
  }

  async function notesPage(date,version) {
    heading(msg('送货单','Delivery notes'));
    if (!shared) return emptyState(msg('请用本机服务打开送货单。','Open the local server to view PDFs.'));
    const loading=element('p','sub',msg('正在读取…','Loading…'));
    view.append(loading);
    const groups=new Map();
    try {
      if (!access.cloud) await Delivery.read(date);
      const response=await fetch('/api/note-index',{cache:'no-store'});
      if (!response.ok) throw Error();
      for (const row of await response.json()) {
        const key=row.restaurantId || row.restaurant;
        if (!groups.has(key)) groups.set(key,[]);
        groups.get(key).push(row);
      }
    } catch {
      if (version!==renderNumber) return;
      loading.remove();
      return emptyState(msg('无法读取送货单。','Cannot load delivery notes.'),button(msg('重试','Retry'),'stamp',render));
    }
    if (version!==renderNumber) return;
    loading.remove();
    if (!groups.size) return emptyState(msg('还没有订单','No orders yet'));
    const search=element('input','note-search');
    search.type='search';
    I18n.bind(search,'placeholder','查餐馆','Find a restaurant');
    I18n.bind(search,'aria-label','查餐馆','Find a restaurant');
    const cards=element('div','note-cards');
    const empty=element('p','sub',msg('没有匹配的餐馆','No matching restaurants'));
    empty.hidden=true;
    function list() {
      view.replaceChildren();
      heading(msg('送货单','Delivery notes'));
      view.append(search,cards,empty);
      I18n.refresh(view);
    }
    function choose(rows,card) {
      view.replaceChildren(button(msg('‹ 餐馆','‹ Restaurants'),'quiet back',()=>{list();card.focus();}));
      heading(rows[0].restaurant);
      const byDay=new Map(rows.map(row=>[row.date,row]));
      const selected=new Set([rows[0].date]);
      const layout=element('div','note-planner');
      const summary=element('section','note-summary');
      const count=element('h3','',()=>I18n.t('已选 '+selected.size+' 天',selected.size+' selected'));
      const choices=element('div','chosen-days');
      const controls=element('div','note-output');
      const language=element('select');
      I18n.bind(language,'aria-label','PDF 语言','PDF language');
      language.add(new Option('中文','zh'));
      language.add(new Option('English','en'));
      language.value=I18n.lang;
      const preview=button(msg('查看 PDF','View PDF'),'primary',()=>Delivery.note([...selected].map(day=>byDay.get(day)),language.value));
      const hint=element('p','sub');
      const cal=PaperDates.calendar({
        start:rows[0].date,available:new Set(byDay.keys()),selected:key=>selected.has(key),
        pick:key=>{if(selected.has(key)) selected.delete(key);else selected.add(key);update();}
      });
      function update() {
        let originals=0;
        choices.replaceChildren();
        for(const day of [...selected].sort()){
          const row=byDay.get(day);
          if(row.official) originals++;
          const line=element('div','chosen-day');
          line.append(element('span','',()=>PaperDates.format(day)));
          if(access.cloud) line.append(element('small',row.official?'issued':'',row.official?msg('正式','Final'):msg('草稿','Draft')));
          const remove=button('×','remove-day',()=>{
            selected.delete(day);cal.refresh();update();
            cal.root.querySelector('button[aria-pressed]:enabled')?.focus({preventScroll:true});
          });
          I18n.bind(remove,'aria-label',()=>I18n.t('移除 ','Remove ')+PaperDates.format(day));
          line.append(remove);
          choices.append(line);
        }
        if(!selected.size) choices.append(element('p','sub',msg('点日期加入送货单','Select delivery dates')));
        language.disabled=originals===selected.size;
        preview.disabled=!selected.size || selected.size>93;
        hint.hidden=!originals && selected.size<=93;
        I18n.bind(hint,'textContent',selected.size>93 ? msg('一次最多选 93 天','Select up to 93 days') :
          msg('正式单保留原件语言','Finalized notes keep their original language'));
        I18n.refresh(count);
      }
      controls.append(language,preview);
      summary.append(count,controls,hint,choices);
      layout.append(cal.root,summary);
      view.append(layout);
      update();
    }
    for (const rows of groups.values()) {
      const card=button('','note-card',()=>choose(rows,card));
      card.append(element('strong','',rows[0].restaurant),element('small','',()=>I18n.t(
        rows.length+' 天',rows.length+(rows.length===1?' day':' days'))+' · '+rows[0].date));
      cards.append(card);
    }
    search.oninput=()=>{
      const term=search.value.trim().toLowerCase();
      for (const card of cards.children) card.hidden=!card.firstChild.textContent.toLowerCase().includes(term);
      empty.hidden=!!cards.querySelector('button:not([hidden])');
    };
    list();
  }

  function clearPage() {
    picker=null;
    lastOrders='';
    displayedRoute='';
    imageUrls.splice(0).forEach(url => URL.revokeObjectURL(url));
    view.replaceChildren();
  }

  function showOrders(orders,{section,date,id}) {
    const snapshot=JSON.stringify(orders);
    const single=section==='order' && orders.find(order=>order.id===id);
    const selected=single ? orders.filter(order=>order.restaurant===single.restaurant) : orders;
    if (displayedRoute===location.hash && picker && syncPicker(selected)) {
      lastOrders=snapshot;
      return;
    }
    // No asynchronous work between clearing the page and painting the new rows.
    clearPage();
    displayedRoute=location.hash;
    lastOrders=snapshot;
    if (section==='order' && !single) {
      heading(msg('订单','Orders'));
      emptyState(msg('找不到这张单','Order not found'),button(msg('回单簿','Back to orders'),'stamp',()=>go('orders',date)));
    } else if (section==='orders') ordersPage(orders,date);
    else pickingPage(selected,date,single);
  }

  async function render() {
    if (!access) return;
    const currentRender = ++renderNumber;
    const {section, date, id} = locationState();
    if (access.demo && section === 'scan') return go('text', date);
    if ((section === 'settings' && access.role === 'staff') || (!canImport && ['new','text','scan'].includes(section))) {
      go('orders',date);
      return;
    }
    dayInput.value = date;
    I18n.refresh(dayInput);
    dayInput.hidden = ['notes','new','text','scan','settings'].includes(section);
    const listPage=['orders','order','picking'].includes(section);
    if (!listPage || displayedRoute!==location.hash) {
      clearPage();
      if (listPage) view.append(element('p','sub',msg('正在读取订单…','Loading orders…')));
    }
    I18n.bind(notice, 'textContent', '', '');
    navigation.forEach(node => {
      const current = node.dataset.nav === (['settings', 'picking','notes'].includes(section) ? section : 'orders');
      if (current) node.setAttribute('aria-current', 'page');
      else node.removeAttribute('aria-current');
    });
    if (section==='notes') return notesPage(date,currentRender);
    if (section === 'settings') {
      if (location.protocol === 'file:') {
        heading(msg('店铺设置', 'Shop settings'));
        const link = element('a', 'stamp', msg('打开本机设置', 'Open local settings'));
        I18n.bind(link, 'href', () => 'http://127.0.0.1:4173/?lang=' + I18n.lang + '#settings/' + date);
        emptyState(msg('店铺资料保存在本机服务。', 'Your shop catalog is saved on the local server.'), link);
        view.append(element('p', 'field-note', msg('启动方式：node serve.cjs', 'Start it with node serve.cjs')));
      } else {
        const panel = element('section');
        view.append(panel);
        await Settings.open(panel, {read: () => requestCatalog(),
          save: (collection, record, revision) => requestCatalog({collection, record, revision})});
      }
      return;
    }
    if (['new','text','scan'].includes(section)) {
      let catalog;
      if (location.protocol !== 'file:') {
        view.append(element('p', 'sub', msg('正在读取店铺资料…', 'Loading catalog…')));
        try { catalog = await requestCatalog(); }
        catch (error) {
          if (currentRender !== renderNumber) return;
          view.replaceChildren();
          emptyState(() => I18n.error(error.message), button(msg('重试', 'Retry'), 'stamp', render));
          return;
        }
        if (currentRender !== renderNumber) return;
      }
      view.replaceChildren();
      const panel = element('section');
      if (catalog) {
        const modes = element('div', 'intake-modes');
        modes.setAttribute('role', 'group');
        I18n.bind(modes, 'aria-label', '录单方式', 'Order entry method');
        for (const [mode, label] of [['text', msg('粘贴文字', 'Paste text')], ['scan', msg('截图', 'Photo')], ['new', msg('手动填写', 'Enter manually')]]) {
          if (access.demo && mode === 'scan') continue;
          const tab = button(label, 'quiet', () => go(mode, date));
          tab.setAttribute('aria-pressed', String(mode === section));
          modes.append(tab);
        }
        view.append(modes);
      }
      view.append(panel);
      if (section !== 'new' && catalog) {
        const controller = section === 'scan' ? ScanIntake : TextIntake;
        const initialText = section === 'scan' ? scanTransfer : undefined;
        scanTransfer = undefined;
        await controller.open(panel, { date, catalog, initialText, scope, onCancel: () => go('orders', date),
          onScan: access.demo ? undefined : transfer => { scanTransfer = transfer; go('scan',date); },
          onSave: async (draft, importId) => {
            const linked = OrderCatalog.link(draft, catalog);
            if (access.cloud) {
              const saved = await Delivery.importOrder(Ledger.buildTextOrder(linked,importId));
              if (draft.sourceImageId) rememberPhoto(saved.id,draft.sourceImageId);
            } else await Ledger.confirmTextOrder(window.localStorage,linked,importId);
            if (section === 'scan' && draft.textDraftDate) TextIntake.clearTransferred(importId,draft.sourceText,draft.textDraftDate,scope);
            go('orders', draft.date);
          }
        });
        return;
      }
      Intake.open(panel, {
        date, catalog, scope,
        onCancel: () => go('orders', date),
        onSave: async (draft,importId) => {
          const linked = catalog ? OrderCatalog.link(draft, catalog) : draft;
          if (access.cloud) await Delivery.importOrder(Ledger.buildOrder(linked,importId));
          else Ledger.addOrder(window.localStorage,linked);
          go('orders', draft.date);
        }
      });
      return;
    }
    const change=changeNumber;
    loadingOrders=currentRender;
    try {
      const orders = shared ? await Delivery.read(date) : Ledger.readOrders(window.localStorage).filter(order => order.date === date);
      if (currentRender !== renderNumber || picker?.pending || (picker && change!==changeNumber)) return;
      showOrders(orders,{section,date,id});
    } catch (error) {
      if (currentRender!==renderNumber) return;
      if (displayedRoute===location.hash) {
        I18n.bind(notice,'textContent','同步暂停，请检查连接。','Sync paused. Check connection.');
        notice.dataset.sync='paused';
        return;
      }
      clearPage();
      heading(msg('送货单簿', 'Order book'));
      emptyState(() => I18n.error(error.message || '订单暂时读不出来。'), button(msg('重试', 'Retry'), 'stamp', render));
    } finally {
      if (loadingOrders===currentRender) loadingOrders=0;
    }
  }

  I18n.bind(document.querySelector('title'), 'textContent', '鲜配助手 · 送货单簿', 'ShopHelper · Order book');
  I18n.bind(document.getElementById('brand-label'), 'textContent', '鲜配助手', 'ShopHelper');
  PaperDates.decorate(dayInput,()=>dayInput.value,true);
  I18n.bind(document.querySelector('nav.tabs'), 'aria-label', '主导航', 'Main navigation');
  I18n.bind(document.querySelector('[data-nav="settings"]'), 'textContent', '设置', 'Settings');
  I18n.bind(document.querySelector('[data-nav="orders"] span'), 'textContent', '订单', 'Orders');
  I18n.bind(document.querySelector('[data-nav="picking"] span'), 'textContent', '全店配货', 'Picking list');
  I18n.bind(document.querySelector('[data-nav="notes"] span'), 'textContent', '送货单', 'Delivery notes');
  const languageSwitch = document.getElementById('language');
  I18n.bind(languageSwitch, 'textContent', 'EN', '中文');
  I18n.bind(languageSwitch, 'lang', 'en', 'zh-Hans');
  I18n.bind(languageSwitch, 'aria-label', 'Switch to English', '切换至中文');
  languageSwitch.addEventListener('click', () => I18n.setLanguage(I18n.t('en', 'zh')));
  navigation.forEach(node => node.addEventListener('click', () => go(node.dataset.nav, locationState().date)));
  dayInput.addEventListener('click',()=>{
    const current=locationState();
    PaperDates.open(current.date,key=>go(current.section==='order'?'orders':current.section,key));
  });
  window.addEventListener('hashchange', () => {
    render();
    view.focus({ preventScroll: true });
    window.scrollTo(0, 0);
  });
  document.addEventListener('note-finalized',()=>render());
  window.addEventListener('storage', event => {
    if (event.key === I18n.storageKey) return;
    if (!['new', 'text', 'scan', 'settings'].includes(locationState().section)) render();
  });
  if (!location.hash) history.replaceState(null, '', '#orders/' + Ledger.today());
  if (shared) {
    let checking=false;
    setInterval(async()=>{
      const route=locationState();
      if (!access || checking || loadingOrders===renderNumber || picker?.pending || document.hidden || document.querySelector('dialog[open]') || !['orders','order','picking'].includes(route.section)) return;
      checking=true;
      const version=renderNumber;
      const change=changeNumber;
      try {
        const orders=await Delivery.read(route.date,lastOrders);
        if (version===renderNumber && change===changeNumber && !picker?.pending && !document.querySelector('dialog[open]')) {
          if (notice.dataset.sync==='paused') {
            delete notice.dataset.sync;
            I18n.bind(notice,'textContent','','');
          }
          if (orders!==null && JSON.stringify(orders)!==lastOrders) showOrders(orders,route);
        }
      } catch {
        if (version===renderNumber) {
          notice.dataset.sync='paused';
          I18n.bind(notice,'textContent','同步暂停，请检查连接。','Sync paused. Check connection.');
        }
      } finally { checking=false; }
    },2000);
  }
  view.tabIndex = -1;
  ShopAccess.ready.then(role=>{
    if (!role) return;
    access = role;
    canImport = !role.cloud || role.role !== 'staff' || Boolean(role.canImport);
    if (role.cloud) scope = 'cloud:' + role.shopId + ':' + role.id + ':';
    document.querySelector('[data-nav="settings"]').hidden = role.role === 'staff';
    render();
  });
})();
