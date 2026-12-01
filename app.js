(function () {
  'use strict';

  const view = document.getElementById('view');
  const dayInput = document.getElementById('day');
  const notice = document.getElementById('notice');
  const navigation = document.querySelectorAll('[data-nav]');
  const dayPattern = /^\d{4}-\d{2}-\d{2}$/;
  let renderNumber = 0;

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
    return data;
  }

  function element(tag, className, content) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (content !== undefined) node.textContent = content;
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
    return { section: ['new', 'order', 'picking', 'settings'].includes(section) ? section : 'orders',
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
    return value.toLocaleString('zh-MY', { maximumSignificantDigits: 21 }) + ' ' + unit;
  }

  function ordersPage(orders, date) {
    const add = () => go('new', date);
    heading('送货单簿', orders.length ? button('＋ 接新单', 'primary', add) : null);
    if (!orders.length) {
      emptyState('当天还没有订单', button('＋ 接新单', 'primary', add));
      return;
    }
    tableHead('餐馆', '处理进度');
    const restaurants = new Map();
    for (const order of orders) {
      if (!restaurants.has(order.restaurant)) restaurants.set(order.restaurant, []);
      restaurants.get(order.restaurant).push(order);
    }
    const entries = Array.from(restaurants.values(), tickets => {
      const lines = tickets.flatMap(ticket => ticket.lines);
      const pending = lines.filter(line => !line.picked).length;
      const priority = pending === 0 ? 2 : pending === lines.length ? 1 : 0;
      return { order: tickets[0], total: lines.length, pending, priority };
    });
    entries.sort((left, right) => left.priority - right.priority);
    entries.forEach(({ order, total, pending }) => {
      const row = element('article', 'entry');
      const main = element('div', 'entry-main');
      main.append(element('h2', 'row-name', order.restaurant));
      const progress = pending === 0 ? '已配齐 · ' + total + ' 样' :
        pending === total ? pending + ' 样待配' : '还差 ' + pending + ' 样';
      main.append(element('p', 'sub', progress));
      const label = pending === 0 ? '看订单' : pending === total ? '去配货' : '继续配货';
      const action = button(label, pending ? 'stamp entry-action' : 'quiet entry-action', () => go('order', date, order.id));
      action.setAttribute('aria-label', order.restaurant + '，' + label);
      row.append(main, action);
      view.append(row);
    });
  }

  function pickBox(order, line, label) {
    const row = element('label', 'pick-row' + (line.picked ? ' is-picked' : ''));
    const check = element('input');
    check.type = 'checkbox';
    check.checked = line.picked;
    check.id = 'pick-' + order.id + '-' + line.id;
    check.setAttribute('aria-label', [order.restaurant, line.name, amount(line.quantity, line.unit)].join('，'));
    check.addEventListener('change', () => {
      try {
        Ledger.setPicked(window.localStorage, order.id, line.id, check.checked);
        render();
        document.getElementById(check.id)?.focus({ preventScroll: true });
      } catch (error) {
        check.checked = !check.checked;
        notice.textContent = error.message || '未保存，请重试。';
      }
    });
    row.append(check, element('span', '', label), element('strong', '', amount(line.quantity, line.unit)));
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

  function pickingPage(orders, date, singleOrder) {
    if (singleOrder) view.append(button('‹ 订单', 'quiet back', () => go('orders', date)));
    heading(singleOrder ? singleOrder.restaurant : '全店配货');
    if (!orders.length) {
      emptyState('当天没有配货项目', button('接新单', 'stamp', () => go('new', date)));
      return;
    }
    const lines = orders.flatMap(order => order.lines);
    const left = lines.filter(line => !line.picked).length;
    tableHead(singleOrder ? '商品' : orders.length + ' 张订单', left ? '还差 ' + left + ' 样' : '已配齐');
    for (const [zone, records] of groups(orders)) {
      const group = element('section', 'group');
      group.append(element('h2', 'zone-title', zone));
      for (const {order, line} of records) {
        const label = singleOrder ? line.name : line.name + ' · ' + order.restaurant;
        group.append(pickBox(order, line, label));
      }
      view.append(group);
    }
    if (singleOrder && left === 0) view.append(button('回单簿', 'stamp back', () => go('orders', date)));
  }

  async function render() {
    const currentRender = ++renderNumber;
    const {section, date, id} = locationState();
    dayInput.value = date;
    view.replaceChildren();
    notice.textContent = '';
    navigation.forEach(node => {
      const current = node.dataset.nav === (['settings', 'picking'].includes(section) ? section : 'orders');
      if (current) node.setAttribute('aria-current', 'page');
      else node.removeAttribute('aria-current');
    });
    if (section === 'settings') {
      if (location.protocol === 'file:') {
        heading('店铺设置');
        const link = element('a', 'stamp', '打开本机设置');
        link.href = 'http://127.0.0.1:4173/#settings/' + date;
        emptyState('店铺资料保存在本机服务。', link);
        view.append(element('p', 'field-note', '启动方式：node serve.cjs'));
      } else {
        const panel = element('section');
        view.append(panel);
        await Settings.open(panel, {read: () => requestCatalog(),
          save: (collection, record, revision) => requestCatalog({collection, record, revision})});
      }
      return;
    }
    if (section === 'new') {
      let catalog;
      if (location.protocol !== 'file:') {
        view.append(element('p', 'sub', '正在读取店铺资料…'));
        try { catalog = await requestCatalog(); }
        catch (error) {
          if (currentRender !== renderNumber) return;
          view.replaceChildren();
          emptyState(error.message, button('重试', 'stamp', render));
          return;
        }
        if (currentRender !== renderNumber) return;
      }
      Intake.open(view, {
        date, catalog,
        onCancel: () => go('orders', date),
        onSave: draft => {
          Ledger.addOrder(window.localStorage, catalog ? OrderCatalog.link(draft, catalog) : draft);
          go('orders', draft.date);
        }
      });
      return;
    }
    try {
      const orders = Ledger.readOrders(window.localStorage).filter(order => order.date === date);
      if (section === 'order') {
        const order = orders.find(candidate => candidate.id === id);
        if (order) pickingPage(orders.filter(ticket => ticket.restaurant === order.restaurant), date, order);
        else {
          heading('订单');
          emptyState('找不到这张单', button('回单簿', 'stamp', () => go('orders', date)));
        }
      } else if (section === 'picking') pickingPage(orders, date);
      else ordersPage(orders, date);
    } catch (error) {
      heading('送货单簿');
      emptyState(error.message || '订单暂时读不出来。', button('重试', 'stamp', render));
    }
  }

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
  window.addEventListener('storage', () => {
    if (!['new', 'settings'].includes(locationState().section)) render();
  });
  if (!location.hash) history.replaceState(null, '', '#orders/' + Ledger.today());
  view.tabIndex = -1;
  render();
})();
