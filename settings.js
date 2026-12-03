(() => {
  'use strict';

  const sections = { products: ['商品', 'Products'], restaurants: ['餐馆', 'Restaurants'],
    zones: ['货区', 'Zones'], restaurantPrices: ['餐馆专价', 'Special prices'] };
  const singular = {products:'product', restaurants:'restaurant', zones:'zone', restaurantPrices:'special price'};
  const units = ['kg', 'g', '包', '箱', '粒', '条', '支'];

  function setText(element, property, text) {
    if (Array.isArray(text)) I18n.bind(element, property, text[0], text[1]);
    else if (typeof text === 'function') I18n.bind(element, property, text);
    else if (property === 'textContent') element.textContent = text;
    else element.setAttribute(property, text);
  }

  function node(tag, className, text) {
    const result = document.createElement(tag);
    if (className) result.className = className;
    if (text !== undefined) setText(result, 'textContent', text);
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
    setText(control, 'aria-label', text);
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
    const choice = node('option', '', text);
    choice.value = value;
    return choice;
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
    setText(control, 'placeholder', ['待定', 'Unset']);
    return control;
  }

  function renderUnits(form, original) {
    const group = node('fieldset', 'settings-units');
    const list = node('div');
    const rules = original.map(rule => ({ ...rule }));
    const add = button(['＋ 单位', '+ Unit'], 'quiet', () => {
      const orderUnit = units.find(unit => !rules.some(rule => rule.orderUnit === unit));
      if (!orderUnit) return;
      const billingUnit = orderUnit === 'g' ? 'kg' : orderUnit;
      const price = rules.find(rule => rule.billingUnit === billingUnit)?.price ?? null;
      rules.push({ orderUnit, billingUnit, price });
      draw();
    });
    group.append(node('legend', '', ['单位与售价', 'Units and prices']), list, add);
    form.append(group);
    function draw() {
      list.replaceChildren();
      add.disabled = rules.length >= units.length;
      const priceControls = [];
      for (const rule of rules) {
        const row = node('div', 'settings-unit');
        const available = units.filter(unit => !rules.some(other => other !== rule && other.orderUnit === unit));
        const ordered = select(available.map(unit => option(unit, () => I18n.unit(unit))), rule.orderUnit);
        const billedUnits = ['kg', 'g'].includes(rule.orderUnit) ? ['kg'] : [rule.orderUnit, 'kg'];
        const billed = select(billedUnits.map(unit => option(unit, () => I18n.unit(unit))), rule.billingUnit);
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
        const remove = button(['移除', 'Remove'], 'quiet', () => {
          rules.splice(rules.indexOf(rule), 1);
          draw();
        });
        setText(remove, 'aria-label', () => I18n.t('移除订购单位 ', 'Remove order unit ') + I18n.unit(rule.orderUnit));
        remove.disabled = rules.length === 1;
        row.append(field(['订购单位', 'Order unit'], ordered), field(['计价单位', 'Billing unit'], billed),
          field(() => I18n.t('售价 RM / ', 'Price RM / ') + I18n.unit(rule.billingUnit), price), remove);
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
    const expandedGroups = {products: new Set(), restaurantPrices: new Set()};

    function heading(text) {
      const head = node('div', 'heading');
      head.append(node('h1', '', text));
      pane.replaceChildren(head);
    }

    async function load() {
      heading(['设置', 'Settings']);
      const loading = node('p', 'settings-message', ['读取中…', 'Loading…']);
      pane.append(loading);
      try {
        data = await read();
        showList();
      } catch (error) {
        loading.className = 'error';
        setText(loading, 'textContent', () => error.message ? I18n.error(error.message) : I18n.t('无法读取设置。', 'Could not load settings.'));
        pane.append(button(['重试', 'Retry'], 'stamp', load));
      }
    }

    function describe(record, lookup) {
      if (kind === 'restaurantPrices') {
        const restaurant = lookup.restaurants.get(record.restaurant_id);
        const product = lookup.products.get(record.product_id);
        return [restaurant?.name || I18n.t('未找到餐馆', 'Restaurant missing'),
          (product ? I18n.product(product) : I18n.t('未找到商品', 'Product missing')) + ' · RM ' + record.amount + ' / ' + I18n.unit(record.billing_unit)];
      }
      const details = [];
      if (!record.active) details.push(I18n.t('已停用', 'Inactive'));
      if (kind === 'products') {
        const priced = new Map(record.units.map(rule => [rule.billingUnit, rule.price]));
        for (const [unit, price] of priced) details.push(price == null ? I18n.unit(unit) + I18n.t(' 待定价', ' · Price unset') : 'RM ' + price + ' / ' + I18n.unit(unit));
      } else if (kind === 'restaurants' && record.aliases?.length) details.push(record.aliases.join(I18n.t('、', ', ')));
      return [kind === 'products' ? I18n.product(record) : record.name, details.join(' · ')];
    }

    function showList(message) {
      heading(['设置', 'Settings']);
      const nav = node('div', 'settings-tabs');
      nav.setAttribute('role', 'group');
      setText(nav, 'aria-label', ['设置分类', 'Settings categories']);
      for (const [section, title] of Object.entries(sections)) {
        const tab = button(title, '', () => { kind = section; query = ''; showList(); });
        tab.setAttribute('aria-pressed', String(kind === section));
        nav.append(tab);
      }
      const toolbar = node('div', 'settings-tools');
      const search = input(query);
      search.className = 'settings-search';
      search.type = 'search';
      const searchLabel = kind === 'products' ? ['搜品名、别名或货区', 'Search name, alias or zone']
        : kind === 'restaurantPrices' ? ['查餐馆或商品', 'Find restaurant or product']
        : ['查' + sections[kind][0], 'Find ' + sections[kind][1].toLowerCase()];
      setText(search, 'placeholder', searchLabel);
      setText(search, 'aria-label', searchLabel);
      toolbar.append(search, button(['＋ 新增', '+ Add'], 'stamp', () => editor()));
      const feedback = node('p', 'settings-message', message || '');
      feedback.setAttribute('role', 'status');
      const list = node('div', 'settings-list');
      pane.append(nav, toolbar, feedback, list);
      const lookup = Object.fromEntries(['zones','restaurants','products'].map(key =>
        [key, new Map(data[key].map(record => [record.id, record]))]));
      const grouped = Object.hasOwn(expandedGroups,kind);
      const normalized = value => value.normalize('NFKC').trim().toLowerCase();
      const rows = data[kind].map(record => {
        const [name, detail] = describe(record, lookup);
        const group = kind === 'products' ? lookup.zones.get(record.zone_id) : lookup.restaurants.get(record.restaurant_id);
        const product = kind === 'restaurantPrices' ? lookup.products.get(record.product_id) : null;
        const text = [name, detail, record.name, record.english_name, ...(record.aliases || []), group?.name,
          ...(group?.aliases || []), product?.name, product?.english_name, ...(product?.aliases || [])];
        return {record, name, group, text:normalized(text.filter(Boolean).join(' '))};
      });
      rows.sort((a, b) => Number(b.record.active ?? true) - Number(a.record.active ?? true)
        || (a.record.sort_order ?? 0) - (b.record.sort_order ?? 0) || a.name.localeCompare(b.name, 'zh'));
      function item(record) {
        if (grouped) {
          const row = button('', 'catalog-entry', () => editor(record));
          const product = kind === 'restaurantPrices' ? lookup.products.get(record.product_id) : record;
          const title = () => product ? I18n.product(product) : I18n.t('未找到商品','Product missing');
          const price = () => kind === 'restaurantPrices' ? 'RM ' + record.amount + ' / ' + I18n.unit(record.billing_unit)
            : describe(record,lookup)[1];
          setText(row,'aria-label',() => I18n.t('编辑','Edit ') + title() + ' · ' + price());
          row.append(node('strong','',title),node('span','catalog-price',price));
          return row;
        }
        const row = node('article', 'settings-item');
        const main = node('div');
        main.append(node('strong', '', record.name));
        if (describe(record, lookup)[1]) main.append(node('p', '', () => describe(record, lookup)[1]));
        const edit = button(['编辑', 'Edit'], 'quiet', () => editor(record));
        setText(edit, 'aria-label', () => I18n.t('编辑', 'Edit ') + record.name);
        row.append(main, edit);
        return row;
      }
      function groupSection(group, records, searching) {
        const section = node('details', 'catalog-group');
        const expanded = expandedGroups[kind];
        const groupId = group?.id ?? null;
        section.open = searching || expanded.has(groupId);
        section.addEventListener('toggle', () => {
          if (searching || !section.isConnected) return;
          if (section.open) expanded.add(groupId);
          else expanded.delete(groupId);
        });
        const summary = node('summary');
        const title = group?.name || (kind === 'products' ? ['未分区','Unassigned'] : ['未找到餐馆','Restaurant missing']);
        const count = records.length;
        const amount = kind === 'products' ? [count + ' 种商品',count + (count === 1 ? ' product' : ' products')]
          : [count + ' 项专价',count + (count === 1 ? ' price' : ' prices')];
        summary.append(node('strong','',title),node('span','catalog-count',amount));
        section.append(summary,...records.map(({record}) => item(record)));
        return section;
      }
      function draw() {
        list.replaceChildren();
        const term = normalized(query);
        const matches = rows.filter(row => !term || row.text.includes(term));
        if (grouped) {
          const groups = new Map();
          for (const row of matches) {
            if (!groups.has(row.group)) groups.set(row.group,[]);
            groups.get(row.group).push(row);
          }
          const ordered = Array.from(groups).sort(([a],[b]) =>
            Number(b?.active ?? false) - Number(a?.active ?? false) ||
            (a?.sort_order ?? 0) - (b?.sort_order ?? 0) || (a?.name || '').localeCompare(b?.name || '', 'zh'));
          for (const [group,records] of ordered) list.append(groupSection(group,records,Boolean(term)));
        } else {
          for (const {record} of matches) list.append(item(record));
        }
        if (!list.childElementCount) list.append(node('p', 'settings-message', term ? ['没有符合的资料', 'No matches']
          : ['尚无' + sections[kind][0], 'No ' + sections[kind][1].toLowerCase() + ' yet']));
      }
      search.addEventListener('input', () => { query = search.value; draw(); });
      draw();
    }

    function priceFields(form, record) {
      function choices(records, selected, name = item => item.name) {
        return [option('', ['请选择', 'Select…']), ...records.filter(item => item.active || item.id === selected)
          .map(item => option(item.id, () => name(item)))];
      }
      const restaurant = select(choices(data.restaurants, record?.restaurant_id), record?.restaurant_id);
      const product = select(choices(data.products, record?.product_id, item => I18n.product(item)), record?.product_id);
      const billing = node('select');
      const amount = pricesInput(record?.amount);
      setText(amount, 'placeholder', ['使用标准价', 'Use standard price']);
      for (const el of [restaurant, product, billing]) {
        el.required = true;
        el.disabled = !!record;
      }
      const defaultPrice = node('p', 'settings-footnote');
      function syncPrice() {
        const item = data.products.find(entry => entry.id === product.value);
        const base = item?.units.find(rule => rule.billingUnit === billing.value);
        setText(defaultPrice, 'textContent', () => !base ? '' : base.price == null ? I18n.t('标准价待定', 'Standard price unset')
          : I18n.t('标准价 RM ', 'Standard price RM ') + base.price + ' / ' + I18n.unit(billing.value));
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
        billing.replaceChildren(...Array.from(list, unit => option(unit, () => I18n.unit(unit))));
        if (record) billing.value = record.billing_unit;
        syncPrice();
      }
      product.addEventListener('change', syncUnits);
      restaurant.addEventListener('change', syncPrice);
      billing.addEventListener('change', syncPrice);
      syncUnits();
      form.append(field(['餐馆', 'Restaurant'], restaurant), field(['商品', 'Product'], product), field(['计价单位', 'Billing unit'], billing),
        field(['专价 RM', 'Special price (RM)'], amount), defaultPrice);
      return () => ({...record, restaurant_id: restaurant.value, product_id: product.value,
        billing_unit: billing.value, amount: amount.value || null});
    }

    function entityFields(form, record) {
      const name = input(record?.name, true);
      name.maxLength = 80;
      const entityName = singular[kind];
      form.append(field([sections[kind][0] + '名称', entityName[0].toUpperCase() + entityName.slice(1) + ' name'], name));
      const active = select([option('on', ['启用', 'Active']), option('off', ['停用', 'Inactive'])], record?.active === false ? 'off' : 'on');
      let aliases, english, zones, order, productUnits;
      if (kind !== 'zones') {
        aliases = node('textarea');
        aliases.rows = 2;
        setText(aliases, 'placeholder', ['每行一个', 'One per line']);
        aliases.value = (record?.aliases || []).join('\n');
        form.append(field(['别名', 'Aliases'], aliases));
      }
      if (kind === 'products') {
        english = input(record?.english_name);
        english.maxLength = 120;
        zones = select([option('', ['请选择', 'Select…']), ...data.zones.filter(zone => zone.active || zone.id === record?.zone_id)
          .map(zone => option(zone.id, zone.name))], record?.zone_id || '');
        zones.required = true;
        form.append(field(['英文名', 'English name'], english), field(['货区', 'Zone'], zones));
        productUnits = renderUnits(form, record?.units || [{orderUnit:'kg', billingUnit:'kg', price:null}]);
      }
      if (kind !== 'restaurants') {
        order = input(record?.sort_order ?? Math.min(9999, data[kind].length + 1), true);
        order.type = 'number'; order.min = '0'; order.max = '9999'; order.step = '1';
        form.append(field(['排序', 'Sort order'], order));
      }
      form.append(field(['状态', 'Status'], active));
      if (kind === 'zones' && record && data.products.some(product => product.active && product.zone_id === record.id)) {
        active.options[1].disabled = true;
        form.append(node('p', 'settings-footnote', ['此货区仍有启用的商品。', 'This zone has active products.']));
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
      heading([(record ? '编辑' : '新增') + sections[kind][0], (record ? 'Edit ' : 'New ') + singular[kind]]);
      const form = node('form', 'settings-editor');
      const revision = data.revision;
      if (!record) {
        const missing = kind === 'products' && !data.zones.some(zone => zone.active) ? 'zones'
          : kind === 'restaurantPrices' && !data.restaurants.some(item => item.active) ? 'restaurants'
          : kind === 'restaurantPrices' && !data.products.some(item => item.active) ? 'products' : null;
        if (missing) {
          pane.append(node('p', 'settings-message', ['请先添加或启用' + sections[missing][0] + '。',
            'Add or enable a ' + singular[missing] + ' first.']),
            button(['去' + sections[missing][0], 'Open ' + sections[missing][1].toLowerCase()], 'stamp', () => {kind = missing; query = ''; showList();}),
            button(['返回', 'Back'], 'quiet', () => showList()));
          return;
        }
      }
      const collect = kind === 'restaurantPrices' ? priceFields(form, record) : entityFields(form, record);
      const error = node('p', 'error');
      error.setAttribute('role', 'alert');
      const actions = node('div', 'form-actions');
      const submit = node('button', 'primary', ['保存', 'Save']);
      submit.type = 'submit';
      const reread = button(['重读资料', 'Reload'], 'quiet', () => {
        if (window.confirm(I18n.t('放弃本次修改并读取最新资料？', 'Discard these edits and reload?'))) load();
      });
      reread.hidden = true;
      actions.append(submit, button(['返回', 'Back'], 'quiet', () => showList()), reread);
      form.append(error, actions);
      form.addEventListener('submit', async event => {
        event.preventDefault();
        if (submit.disabled) return;
        submit.disabled = true;
        form.inert = true;
        setText(error, 'textContent', () => '');
        try {
          const changed = collect();
          data = await save(kind, changed, revision);
          if (!query.trim() && kind === 'products') expandedGroups.products.add(changed.zone_id);
          if (!query.trim() && kind === 'restaurantPrices') expandedGroups.restaurantPrices.add(changed.restaurant_id);
          showList(['已保存', 'Saved']);
        } catch (cause) {
          setText(error, 'textContent', () => cause.message ? I18n.error(cause.message) : I18n.t('保存失败，请重试。', 'Could not save. Try again.'));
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
