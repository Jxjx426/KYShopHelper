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
  }

  function amount(value, unit) {
    return value.toLocaleString(I18n.t('zh-MY', 'en-MY'), { maximumSignificantDigits: 21 }) + ' ' + I18n.unit(unit);
  }

  function ordersPage(orders, date) {
    const add = () => go(location.protocol === 'file:' ? 'new' : 'text', date);
    const addOrder = msg('＋ 接新单', '+ New order');
    heading(msg('送货单簿', 'Order book'), orders.length && canImport ? button(addOrder, 'primary', add) : null);
    if (shared) view.append(button(msg('历史订单','History'),'quiet',async()=>{
      try {
        const response=await fetch('/api/history');
        if (!response.ok) throw Error();
        const days=await response.json();
        const box=element('dialog','delivery');
        box.append(element('h2','',msg('历史订单','History')));
        if (!days.length) box.append(element('p','',msg('还没有订单','No orders yet')));
        for (const day of days) box.append(button(day.day+' · '+day.count,'quiet',()=>{
          box.close();
          go('orders',day.day);
        }));
        box.append(button(msg('返回','Back'),'stamp',()=>box.close()));
        box.onclose=()=>box.remove();
        document.body.append(box);
        box.showModal();
      } catch { notice.textContent=I18n.t('无法读取历史订单。','Could not load history.'); }
    }));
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
        pending === total && !waiting ? msg('去配货', 'Start picking') : msg('继续配货', 'Keep picking');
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
      waiting && I18n.t(waiting+' 样待填实供',waiting+' awaiting actuals')].filter(Boolean).join(' · ') ||
      I18n.t('已处理','Done');
  }

  function pickBox(order, line, label) {
    if (shared) {
      const row = element('div','pick-row delivery-row');
      const locked=Boolean(order.finalizedDocumentId);
      const check=element('input');
      check.type='checkbox';
      check.checked=line.picked && !line.unavailable;
      check.disabled=locked || line.unavailable;
      I18n.bind(check,'aria-label',()=>I18n.t('已拿货','Picked')+' · '+order.restaurant+' · '+productName(line));
      const item=element('label','pick-item');
      const detail=element('span','pick-detail');
      detail.append(element('span','',label),element('strong','',()=>amount(line.quantity,line.unit)));
      item.append(check,detail);
      async function mark(type,picked) {
        check.disabled=action.disabled=true;
        try {
          await Delivery.mark(order,line,type,picked);
          await render();
        } catch (error) {
          check.checked=line.picked && !line.unavailable;
          check.disabled=locked || line.unavailable;
          action.disabled=locked;
          I18n.bind(notice,'textContent',()=>error.message);
        }
      }
      check.onchange=()=>{
        if (!check.checked && line.actual) {
          if (!window.confirm(I18n.t('撤销拿货并清除这项实供和金额？','Unpick and clear the delivered quantity and amount?'))) {
            check.checked=true;
            return;
          }
          return mark('reset');
        }
        return mark('pick',check.checked);
      };
      const status=()=>line.unavailable ? I18n.t('缺货','Out of stock')+(locked?'':I18n.t(' · 恢复',' · Restore')) :
        !line.picked ? I18n.t('缺货','Out of stock') :
        line.actual ? amount(line.actual.quantity,line.actual.unit)+' · RM '+line.actual.amount :
        I18n.t('填实供','Enter actual');
      const action=button(status,line.picked && !line.actual && !line.unavailable ? 'stamp':'quiet',()=>{
        if (line.unavailable) return mark('reset');
        if (line.picked) return Delivery.edit(order,line,render,access);
        if (window.confirm(label()+' · '+I18n.t('确认缺货？','Mark out of stock?'))) return mark('missing');
      });
      action.disabled=locked;
      row.append(item,action);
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
    tableHead(shared ? msg('勾选已拿货','Tick when picked') :
      singleOrder ? msg('商品', 'Products') : msg(orders.length + ' 张订单', orders.length + (orders.length === 1 ? ' order' : ' orders')),
      ()=>pickingProgress(left,waiting));
    for (const [zone, records] of groups(orders)) {
      const group = element('section', 'group');
      group.append(element('h2', 'zone-title', zone === '未分区' ? msg(zone, 'Unassigned') : zone));
      for (const {order, line} of records) {
        const label = () => singleOrder ? productName(line) : productName(line) + ' · ' + order.restaurant;
        group.append(pickBox(order, line, label));
      }
      view.append(group);
    }
    if (singleOrder && left === 0 && !waiting) view.append(button(msg('回单簿', 'Back to orders'), 'stamp back', () => go('orders', date)));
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
      const selected=new Set([rows[0]]);
      const tools=element('div','note-options');
      const language=element('select');
      I18n.bind(language,'aria-label','PDF 语言','PDF language');
      language.add(new Option('中文','zh'));
      language.add(new Option('English','en'));
      language.value=I18n.lang;
      const preview=button(msg('查看 PDF','View PDF'),'stamp',()=>Delivery.note([...selected],language.value));
      const count=element('p','sub',()=>I18n.t('已选 '+selected.size+' 天',selected.size+' selected'));
      const hint=element('p','sub');
      function update() {
        const originals=[...selected].filter(r=>r.official).length;
        language.disabled=originals===selected.size;
        preview.disabled=!selected.size || selected.size>93;
        hint.hidden=!originals && selected.size<=93;
        I18n.bind(hint,'textContent',selected.size>93 ? msg('一次最多选 93 天','Select up to 93 days') :
          msg('正式单保留原件语言','Finalized notes keep their original language'));
        I18n.refresh(tools);
      }
      tools.append(language,preview,count,hint);
      view.append(tools);
      const days=element('div','note-days');
      for (const row of rows) {
        const label=element('label');
        const input=element('input');
        input.type='checkbox';
        input.checked=selected.has(row);
        input.onchange=()=>{if(input.checked) selected.add(row); else selected.delete(row);update();};
        label.append(input,element('span','',row.date));
        if (access.cloud) label.append(element('small','',row.official ? msg('正式','Final') : msg('草稿','Draft')));
        days.append(label);
      }
      view.append(days);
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

  async function render() {
    if (!access) return;
    const currentRender = ++renderNumber;
    imageUrls.splice(0).forEach(url => URL.revokeObjectURL(url));
    const {section, date, id} = locationState();
    if ((section === 'settings' && access.role === 'staff') || (!canImport && ['new','text','scan'].includes(section))) {
      go('orders',date);
      return;
    }
    dayInput.value = date;
    dayInput.hidden = section==='notes';
    view.replaceChildren();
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
          onScan: transfer => { scanTransfer = transfer; go('scan',date); },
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
    try {
      const orders = shared ? await Delivery.read(date) : Ledger.readOrders(window.localStorage).filter(order => order.date === date);
      if (currentRender !== renderNumber) return;
      lastOrders = JSON.stringify(orders);
      if (section === 'order') {
        const order = orders.find(candidate => candidate.id === id);
        if (order) pickingPage(orders.filter(ticket => ticket.restaurant === order.restaurant), date, order);
        else {
          heading(msg('订单', 'Orders'));
          emptyState(msg('找不到这张单', 'Order not found'), button(msg('回单簿', 'Back to orders'), 'stamp', () => go('orders', date)));
        }
      } else if (section === 'picking') pickingPage(orders, date);
      else ordersPage(orders, date);
    } catch (error) {
      heading(msg('送货单簿', 'Order book'));
      emptyState(() => I18n.error(error.message || '订单暂时读不出来。'), button(msg('重试', 'Retry'), 'stamp', render));
    }
  }

  I18n.bind(document.querySelector('title'), 'textContent', '鲜配助手 · 送货单簿', 'ShopHelper · Order book');
  I18n.bind(document.getElementById('brand-label'), 'textContent', '鲜配助手', 'ShopHelper');
  I18n.bind(dayInput, 'aria-label', '送货日期', 'Delivery date');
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
  dayInput.addEventListener('change', () => {
    const current = locationState();
    if (dayInput.value) go(current.section === 'order' ? 'orders' : current.section, dayInput.value);
    else dayInput.value = current.date;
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
      const {section,date}=locationState();
      if (!access || checking || document.hidden || document.querySelector('dialog[open]') || !['orders','order','picking'].includes(section)) return;
      checking=true;
      const version=renderNumber;
      try {
        const orders=await Delivery.read(date);
        if (version===renderNumber && !document.querySelector('dialog[open]') &&
            (JSON.stringify(orders)!==lastOrders || notice.dataset.sync==='paused')) {
          delete notice.dataset.sync;
          render();
        }
      } catch {
        if (version===renderNumber) {
          notice.dataset.sync='paused';
          notice.textContent=I18n.t('同步暂停，请检查连接。','Sync paused. Check connection.');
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
