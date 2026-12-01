(() => {
  'use strict';

  const sections = { products: '商品', restaurants: '餐馆', zones: '货区', restaurantPrices: '餐馆专价' };
  const units = ['kg', 'g', '包', '箱', '粒', '条', '支'];

  function node(tag, className, text) {
    const result = document.createElement(tag);
    if (className) result.className = className;
    if (text !== undefined) result.textContent = text;
    return result;
  }

  function button(text, className, click) {
    const result = node('button', className, text);
    result.type = 'button';
    result.addEventListener('click', click);
    return result;
  }

  function field(text, control) {
    const label = node('label', 'field');
    control.setAttribute('aria-label', text);
    label.append(node('span', '', text), control);
    return label;
  }

  function input(value, required = false) {
    const control = node('input');
    control.value = value ?? '';
    control.required = required;
    return control;
  }

  function option(value, text) {
    return new Option(text, value);
  }

  function select(entries, value) {
    const control = node('select');
    for (const choice of entries) control.add(choice);
    if (value != null) control.value = value;
    return control;
  }

  function pricesInput(value) {
    const control = input(value);
    control.type = 'number';
    control.inputMode = 'decimal';
    control.min = '0';
    control.step = '0.01';
    control.placeholder = '待定';
    return control;
  }

  function renderUnits(form, original) {
    const group = node('fieldset', 'settings-units');
    const list = node('div');
    const rules = original.map(rule => ({ ...rule }));
    const add = button('＋ 单位', 'quiet', () => {
      const orderUnit = units.find(unit => !rules.some(rule => rule.orderUnit === unit));
      if (!orderUnit) return;
      const billingUnit = orderUnit === 'g' ? 'kg' : orderUnit;
      const price = rules.find(rule => rule.billingUnit === billingUnit)?.price ?? null;
      rules.push({ orderUnit, billingUnit, price });
      draw();
    });
    group.append(node('legend', '', '单位与售价'), list, add);
    form.append(group);
    function draw() {
      list.replaceChildren();
      add.disabled = rules.length >= units.length;
      const priceControls = [];
      for (const rule of rules) {
        const row = node('div', 'settings-unit');
        const available = units.filter(unit => !rules.some(other => other !== rule && other.orderUnit === unit));
        const ordered = select(available.map(unit => option(unit, unit)), rule.orderUnit);
        const billedUnits = ['kg', 'g'].includes(rule.orderUnit) ? ['kg'] : [rule.orderUnit, 'kg'];
        const billed = select(billedUnits.map(unit => option(unit, unit)), rule.billingUnit);
        const price = pricesInput(rule.price);
        priceControls.push({ rule, price });
        function setBilling(unit) {
          const other = rules.find(entry => entry !== rule && entry.billingUnit === unit);
          if (other) rule.price = other.price;
          else if (rule.billingUnit !== unit) rule.price = null;
          rule.billingUnit = unit;
          draw();
        }
        ordered.addEventListener('change', () => {
          rule.orderUnit = ordered.value;
          setBilling(rule.orderUnit === 'g' ? 'kg' : rule.orderUnit);
        });
        billed.addEventListener('change', () => setBilling(billed.value));
        price.addEventListener('input', () => {
          for (const item of priceControls) {
            if (item.rule.billingUnit !== rule.billingUnit) continue;
            item.rule.price = price.value || null;
            if (item.price !== price) item.price.value = price.value;
          }
        });
        const remove = button('移除', 'quiet', () => {
          rules.splice(rules.indexOf(rule), 1);
          draw();
        });
        remove.setAttribute('aria-label', '移除订购单位 ' + rule.orderUnit);
        remove.disabled = rules.length === 1;
        row.append(field('订购单位', ordered), field('计价单位', billed), field('售价 RM / ' + rule.billingUnit, price), remove);
        list.append(row);
      }
    }
    draw();
    return rules;
  }

  async function open(view, {read, save}) {
    const pane = node('section', 'settings');
    view.replaceChildren(pane);
    let data;
    let kind = 'products';
    let query = '';

    function heading(text) {
      const head = node('div', 'heading');
      head.append(node('h1', '', text));
      pane.replaceChildren(head);
    }

    async function load() {
      heading('设置');
      const loading = node('p', 'settings-message', '读取中…');
      pane.append(loading);
      try {
        data = await read();
        showList();
      } catch (error) {
        loading.className = 'error';
        loading.textContent = error.message || '无法读取设置。';
        pane.append(button('重试', 'stamp', load));
      }
    }

    function describe(record, lookup) {
      if (kind === 'restaurantPrices') {
        const restaurant = lookup.restaurants.get(record.restaurant_id);
        const product = lookup.products.get(record.product_id);
        return [restaurant?.name || '未找到餐馆', (product?.name || '未找到商品') + ' · RM ' + record.amount + ' / ' + record.billing_unit];
      }
      const details = [];
      if (!record.active) details.push('已停用');
      if (kind === 'products') {
        const zone = lookup.zones.get(record.zone_id);
        if (zone) details.push(zone.name);
        const priced = new Map(record.units.map(rule => [rule.billingUnit, rule.price]));
        for (const [unit, price] of priced) details.push(price == null ? unit + ' 待定价' : 'RM ' + price + ' / ' + unit);
      } else if (kind === 'restaurants' && record.aliases?.length) details.push(record.aliases.join('、'));
      return [record.name, details.join(' · ')];
    }

    function showList(message) {
      heading('设置');
      const nav = node('div', 'settings-tabs');
      nav.setAttribute('role', 'group');
      nav.setAttribute('aria-label', '设置分类');
      for (const [section, title] of Object.entries(sections)) {
        const tab = button(title, '', () => { kind = section; query = ''; showList(); });
        tab.setAttribute('aria-pressed', String(kind === section));
        nav.append(tab);
      }
      const toolbar = node('div', 'settings-tools');
      const search = input(query);
      search.className = 'settings-search';
      search.type = 'search';
      search.placeholder = kind === 'restaurantPrices' ? '查餐馆或商品' : '查' + sections[kind];
      search.setAttribute('aria-label', search.placeholder);
      toolbar.append(search, button('＋ 新增', 'stamp', () => editor()));
      const feedback = node('p', 'settings-message', message || '');
      feedback.setAttribute('role', 'status');
      const list = node('div', 'settings-list');
      pane.append(nav, toolbar, feedback, list);
      const lookup = Object.fromEntries(['zones','restaurants','products'].map(key =>
        [key, new Map(data[key].map(record => [record.id, record]))]));
      const rows = data[kind].map(record => {
        const [name, detail] = describe(record, lookup);
        const text = [name, detail, record.english_name, ...(record.aliases || [])].filter(Boolean).join(' ').toLowerCase();
        return {record, name, detail, text};
      });
      rows.sort((a, b) => Number(b.record.active ?? true) - Number(a.record.active ?? true)
        || (a.record.sort_order ?? 0) - (b.record.sort_order ?? 0) || a.name.localeCompare(b.name, 'zh'));
      function draw() {
        list.replaceChildren();
        const term = query.trim().toLowerCase();
        for (const {record, name, detail, text} of rows) {
          if (term && !text.includes(term)) continue;
          const row = node('article', 'settings-item');
          const main = node('div');
          main.append(node('strong', '', name));
          if (detail) main.append(node('p', '', detail));
          const edit = button('编辑', 'quiet', () => editor(record));
          edit.setAttribute('aria-label', '编辑' + name + (kind === 'restaurantPrices' ? ' ' + detail : ''));
          row.append(main, edit);
          list.append(row);
        }
        if (!list.childElementCount) list.append(node('p', 'settings-message', term ? '没有符合的资料' : '尚无' + sections[kind]));
      }
      search.addEventListener('input', () => { query = search.value; draw(); });
      draw();
    }

    function priceFields(form, record) {
      function choices(records, selected) {
        return [option('', '请选择'), ...records.filter(item => item.active || item.id === selected)
          .map(item => option(item.id, item.name))];
      }
      const restaurant = select(choices(data.restaurants, record?.restaurant_id), record?.restaurant_id);
      const product = select(choices(data.products, record?.product_id), record?.product_id);
      const billing = node('select');
      const amount = pricesInput(record?.amount);
      amount.placeholder = '使用标准价';
      for (const el of [restaurant, product, billing]) {
        el.required = true;
        el.disabled = !!record;
      }
      const defaultPrice = node('p', 'settings-footnote');
      function syncPrice() {
        const item = data.products.find(entry => entry.id === product.value);
        const base = item?.units.find(rule => rule.billingUnit === billing.value);
        defaultPrice.textContent = base ? (base.price == null ? '标准价待定' : '标准价 RM ' + base.price + ' / ' + billing.value) : '';
        if (!record) {
          const saved = data.restaurantPrices.find(entry => entry.restaurant_id === restaurant.value &&
            entry.product_id === product.value && entry.billing_unit === billing.value);
          amount.value = saved?.amount ?? '';
        }
      }
      function syncUnits() {
        const item = data.products.find(entry => entry.id === product.value);
        const list = new Set((item?.units || []).map(rule => rule.billingUnit));
        if (record) list.add(record.billing_unit);
        billing.replaceChildren(...Array.from(list, unit => option(unit, unit)));
        if (record) billing.value = record.billing_unit;
        syncPrice();
      }
      product.addEventListener('change', syncUnits);
      restaurant.addEventListener('change', syncPrice);
      billing.addEventListener('change', syncPrice);
      syncUnits();
      form.append(field('餐馆', restaurant), field('商品', product), field('计价单位', billing),
        field('专价 RM', amount), defaultPrice);
      return () => ({...record, restaurant_id: restaurant.value, product_id: product.value,
        billing_unit: billing.value, amount: amount.value || null});
    }

    function entityFields(form, record) {
      const name = input(record?.name, true);
      name.maxLength = 80;
      form.append(field(sections[kind] + '名称', name));
      const active = select([option('on', '启用'), option('off', '停用')], record?.active === false ? 'off' : 'on');
      let aliases, english, zones, order, productUnits;
      if (kind !== 'zones') {
        aliases = node('textarea');
        aliases.rows = 2;
        aliases.placeholder = '每行一个';
        aliases.value = (record?.aliases || []).join('\n');
        form.append(field('别名', aliases));
      }
      if (kind === 'products') {
        english = input(record?.english_name);
        english.maxLength = 120;
        zones = select([option('', '请选择'), ...data.zones.filter(zone => zone.active || zone.id === record?.zone_id)
          .map(zone => option(zone.id, zone.name))], record?.zone_id || '');
        zones.required = true;
        form.append(field('英文名', english), field('货区', zones));
        productUnits = renderUnits(form, record?.units || [{orderUnit:'kg', billingUnit:'kg', price:null}]);
      }
      if (kind !== 'restaurants') {
        order = input(record?.sort_order ?? Math.min(9999, data[kind].length + 1), true);
        order.type = 'number'; order.min = '0'; order.max = '9999'; order.step = '1';
        form.append(field('排序', order));
      }
      form.append(field('状态', active));
      if (kind === 'zones' && record && data.products.some(product => product.active && product.zone_id === record.id)) {
        active.options[1].disabled = true;
        form.append(node('p', 'settings-footnote', '此货区仍有启用的商品。'));
      }
      return () => {
        const result = {...record, name:name.value.trim(), active:active.value === 'on'};
        if (aliases) result.aliases = [...new Set(aliases.value.split(/[\n,，]+/).map(value => value.trim()).filter(Boolean))];
        if (order) result.sort_order = Number(order.value);
        if (kind === 'products') Object.assign(result, {english_name:english.value.trim() || null, zone_id:zones.value, units:productUnits});
        return result;
      };
    }

    function editor(record) {
      heading((record ? '编辑' : '新增') + sections[kind]);
      const form = node('form', 'settings-editor');
      const revision = data.revision;
      if (!record) {
        const missing = kind === 'products' && !data.zones.some(zone => zone.active) ? 'zones'
          : kind === 'restaurantPrices' && !data.restaurants.some(item => item.active) ? 'restaurants'
          : kind === 'restaurantPrices' && !data.products.some(item => item.active) ? 'products' : null;
        if (missing) {
          pane.append(node('p', 'settings-message', '请先添加或启用' + sections[missing] + '。'),
            button('去' + sections[missing], 'stamp', () => {kind = missing; query = ''; showList();}),
            button('返回', 'quiet', () => showList()));
          return;
        }
      }
      const collect = kind === 'restaurantPrices' ? priceFields(form, record) : entityFields(form, record);
      const error = node('p', 'error');
      error.setAttribute('role', 'alert');
      const actions = node('div', 'form-actions');
      const submit = node('button', 'primary', '保存');
      submit.type = 'submit';
      const reread = button('重读资料', 'quiet', () => {
        if (window.confirm('放弃本次修改并读取最新资料？')) load();
      });
      reread.hidden = true;
      actions.append(submit, button('返回', 'quiet', () => showList()), reread);
      form.append(error, actions);
      form.addEventListener('submit', async event => {
        event.preventDefault();
        if (submit.disabled) return;
        submit.disabled = true;
        form.inert = true;
        error.textContent = '';
        try {
          data = await save(kind, collect(), revision);
          showList('已保存');
        } catch (cause) {
          error.textContent = cause.message || '保存失败，请重试。';
          reread.hidden = false;
        } finally {
          form.inert = false;
          submit.disabled = false;
        }
      });
      pane.append(form);
    }
    await load();
  }
  globalThis.Settings = {open};
})();
