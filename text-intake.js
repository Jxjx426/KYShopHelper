(() => {
  'use strict';

  const draftKey = date => 'shophelper:text-order:v1:' + date;
  const validQuantity = (value, unit) =>
    /^\d{1,8}(?:\.\d{1,3})?$/.test(value) && Number(value) > 0 &&
    (unit === 'kg' || unit === 'g' || Number.isInteger(Number(value)));

  function draftId() {
    if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    bytes[6] = (bytes[6] & 15) | 64;
    bytes[8] = (bytes[8] & 63) | 128;
    const hex = Array.from(bytes, value => value.toString(16).padStart(2, '0')).join('');
    return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-');
  }

  function open(view, {date, catalog, onCancel, onSave, onScan, scope = ''}) {
    const key = scope + draftKey(date);
    const products = catalog.products.filter(item => item.active);
    const restaurants = catalog.restaurants.filter(item => item.active);
    const productById = new Map(products.map(item => [item.id, item]));
    const zoneById = new Map(catalog.zones.map(item => [item.id, item.name]));
    let state = {id: draftId(), restaurantId: '', date, text: '', edits: [], reviewing: false};
    try {
      const saved = JSON.parse(sessionStorage.getItem(key));
      if (saved && /^[a-z0-9-]{36}$/i.test(saved.id) && typeof saved.text === 'string' &&
          typeof saved.restaurantId === 'string' && typeof saved.date === 'string' && Array.isArray(saved.edits)) {
        state = saved;
      }
    } catch { /* The current order can still be entered without session storage. */ }
    const ui = (tag, cls, zh, en) => {
      const node = document.createElement(tag);
      if (cls) node.className = cls;
      if (zh !== undefined) I18n.bind(node, 'textContent', zh, en);
      return node;
    };
    function button(zh, en, cls, action) {
      const node = ui('button', cls, zh, en);
      node.type = 'button';
      node.addEventListener('click', action);
      return node;
    }
    function field(control, zh, en) {
      const label = ui('label', 'field');
      I18n.bind(control, 'aria-label', zh, en);
      label.append(ui('span', '', zh, en), control);
      return label;
    }
    const body = ui('div', 'text-intake');
    const warning = ui('p', 'error', '草稿未能保存，请保持本页打开。', 'Draft could not be saved. Keep this page open.');
    warning.hidden = true;
    warning.setAttribute('role', 'status');
    const feedback = ui('p', 'error');
    feedback.setAttribute('role', 'alert');
    function tell(zh, en) {
      I18n.bind(feedback, 'textContent', zh, en);
      feedback.hidden = false;
    }
    function persist() {
      try {
        sessionStorage.setItem(key, JSON.stringify(state));
        warning.hidden = true;
      } catch { warning.hidden = false; }
    }
    let saving = false;
    function leave() {
      if (!saving) { persist(); onCancel(); }
    }
    function startScreen(zh, en) {
      feedback.hidden = true;
      const heading = ui('div', 'heading');
      heading.append(ui('h1', '', zh, en));
      body.replaceChildren(heading);
      view.replaceChildren(body);
    }
    function sourceScreen() {
      state.reviewing = false;
      startScreen('文字接单', 'Text order');
      const form = ui('form');
      form.noValidate = true;
      const grid = ui('div', 'form-grid');
      const restaurant = ui('select');
      restaurant.name = 'restaurant';
      restaurant.append(ui('option', '', '选择餐馆', 'Choose a restaurant'));
      restaurant.options[0].value = '';
      for (const record of restaurants) restaurant.add(new Option(record.name, record.id));
      restaurant.value = state.restaurantId;
      const delivery = ui('input');
      delivery.name = 'date';
      delivery.type = 'date';
      delivery.value = state.date;
      const text = ui('textarea');
      text.name = 'sourceText';
      text.rows = 7;
      text.value = state.text;
      grid.append(field(restaurant, '餐馆', 'Restaurant'), field(delivery, '送货日期', 'Delivery date'));
      const actions = ui('div', 'form-actions');
      const review = ui('button', 'primary', '核对订单', 'Review order');
      review.type = 'submit';
      actions.append(review, button('返回', 'Back', 'quiet', leave));
      form.append(grid, field(text, 'WhatsApp 原文', 'WhatsApp message'), feedback, warning, actions);
      function storeSource() {
        state.restaurantId = restaurant.value;
        state.date = delivery.value;
        state.text = text.value;
        feedback.hidden = true;
        persist();
      }
      form.addEventListener('input', storeSource);
      form.addEventListener('change', storeSource);
      form.addEventListener('submit', event => {
        event.preventDefault();
        storeSource();
        if (!restaurant.value) {
          tell('请选择已启用的餐馆。', 'Choose an active restaurant.'); restaurant.focus(); return;
        }
        if (!/^\d{4}-\d{2}-\d{2}$/.test(delivery.value)) {
          tell('请选择送货日期。', 'Choose a delivery date.'); delivery.focus(); return;
        }
        if (!state.text.trim()) {
          tell('请粘贴订单原文。', 'Paste the order message.'); text.focus(); return;
        }
        beginReview();
      });
      body.append(form);
    }
    function beginReview() {
      const restaurant = restaurants.find(item => item.id === state.restaurantId);
      if (!restaurant || !state.text.trim()) { sourceScreen(); return; }
      let parsed;
      try { parsed = TextOrder.parse(state.text, catalog, restaurant); }
      catch (error) {
        sourceScreen();
        if (error.code === 'text_limit') tell('一次最多 200 行、20000 字，请拆分订单。', 'Split messages over 200 lines or 20,000 characters.');
        else tell('无法整理文字，原文已保留。', 'Could not read the message. Your text is still here.');
        return;
      }
      const previous = new Map(state.edits.filter(line => line?.edited).map(line => [line.lineNumber, line]));
      state.edits = parsed.map(line => {
        const old = previous.get(line.lineNumber);
        if (old?.source === line.source && (old.restaurantId === restaurant.id || !old.wasSkip && line.status !== 'skip')) {
          return {...old, restaurantId: restaurant.id};
        }
        const product = OrderCatalog.lookup(products, line.name);
        return {lineNumber: line.lineNumber, source: line.source, restaurantId: restaurant.id,
          wasSkip: line.status === 'skip', needsReview: line.status === 'review', edited: false,
          included: line.status !== 'skip', productId: product?.id || '', typed: product ? '' : line.name,
          quantity: line.quantity, unit: line.unit};
      });
      state.reviewing = true;
      persist();
      reviewScreen(restaurant);
    }
    function isReady(line) {
      const product = productById.get(line.productId);
      return product && product.units.some(rule => rule.orderUnit === line.unit) &&
        validQuantity(line.quantity, line.unit) && (!line.needsReview || line.edited);
    }
    function choiceName(product) {
      const display = I18n.product(product);
      return OrderCatalog.lookup(products, display)?.id === product.id ? display : product.name;
    }
    function reviewScreen(restaurant) {
      startScreen('核对订单', 'Review order');
      const form = ui('form');
      form.noValidate = true;
      const customer = ui('p', 'text-order-customer');
      customer.textContent = restaurant.name + ' · ' + state.date;
      const choices = ui('datalist');
      choices.id = 'text-order-products';
      for (const product of products) {
        const option = ui('option');
        I18n.bind(option, 'value', () => choiceName(product));
        option.label = [...new Set([product.name, product.english_name, ...product.aliases].filter(Boolean))].join(' / ');
        choices.append(option);
      }
      const list = ui('div', 'text-order-lines');
      const verified = ui('input');
      verified.type = 'checkbox';
      const finalCheck = ui('label', 'text-order-check');
      finalCheck.append(verified, ui('span', '', '已核对原文', 'Checked against the message'));
      const confirm = ui('button', 'primary', '确认订单', 'Confirm order');
      confirm.type = 'submit';
      const actions = ui('div', 'form-actions');
      actions.append(confirm, button('修改原文', 'Edit message', 'quiet', () => {
        if (saving) return;
        sourceScreen(); persist();
      }), button('返回', 'Back', 'quiet', leave));
      const recognize = button('识别待核对行', 'Scan unresolved lines', 'quiet', () => {
        persist();
        onScan({...state,keyDate:date});
      });
      function syncRecognition() {
        recognize.hidden = !onScan || !state.edits.some(line => line.included && !line.edited && !isReady(line));
      }
      syncRecognition();
      actions.append(recognize);
      const rowControls = [];
      function changed(line) {
        line.edited = true;
        syncRecognition();
        verified.checked = false;
        feedback.hidden = true;
        persist();
      }
      for (const line of state.edits) {
        const section = ui('div', 'text-order-row');
        const top = ui('div', 'text-order-source');
        const include = ui('input');
        include.type = 'checkbox';
        include.checked = line.included;
        I18n.bind(include, 'aria-label', '计入第 ' + line.lineNumber + ' 行', 'Include line ' + line.lineNumber);
        const label = ui('label');
        const original = ui('span', 'text-order-original');
        original.textContent = line.source;
        const number = ui('span', 'text-order-number');
        number.textContent = String(line.lineNumber);
        label.append(include, number, original);
        top.append(label);
        const details = ui('details');
        const summary = ui('summary');
        const status = () => {
          if (!line.included) return I18n.t('已排除', 'Excluded');
          if (!isReady(line)) return I18n.t('待核对', 'Needs review');
          return [I18n.product(productById.get(line.productId)), line.quantity, I18n.unit(line.unit)].join(' ');
        };
        I18n.bind(summary, 'textContent', status);
        details.open = line.included && !isReady(line);
        const fields = ui('div', 'text-order-fields');
        const name = ui('input');
        name.type = 'text';
        name.setAttribute('list', choices.id);
        if (!productById.has(line.productId)) line.productId = '';
        I18n.bind(name, 'value', () => line.typed || (productById.has(line.productId) ? choiceName(productById.get(line.productId)) : ''));
        const quantity = ui('input');
        quantity.type = 'text';
        quantity.inputMode = 'decimal';
        quantity.value = line.quantity;
        const unit = ui('select');
        function showUnits() {
          const product = productById.get(line.productId);
          unit.replaceChildren();
          const blank = ui('option', '', '选择单位', 'Choose unit');
          blank.value = '';
          unit.append(blank);
          for (const rule of product?.units || []) {
            const option = ui('option', '', () => I18n.unit(rule.orderUnit));
            option.value = rule.orderUnit;
            unit.append(option);
          }
          unit.value = line.unit;
          if (unit.selectedIndex < 0) unit.value = '';
        }
        showUnits();
        function rowState() {
          fields.hidden = !line.included;
          section.classList.toggle('text-order-unresolved', line.included && !isReady(line));
          I18n.refresh(summary);
        }
        name.addEventListener('input', () => {
          const product = OrderCatalog.lookup(products, name.value);
          const newId = product?.id || '';
          if (newId !== line.productId) {
            if (!product?.units.some(rule => rule.orderUnit === line.unit)) {
              line.unit = product?.units.length === 1 ? product.units[0].orderUnit : '';
            }
            line.productId = newId;
            showUnits();
          }
          line.typed = name.value;
          changed(line); rowState();
        });
        name.addEventListener('change', () => {
          if (productById.has(line.productId)) {
            line.typed = '';
            I18n.refresh(name);
            persist();
          }
        });
        quantity.addEventListener('input', () => {
          line.quantity = quantity.value.trim(); changed(line); rowState();
        });
        unit.addEventListener('change', () => { line.unit = unit.value; changed(line); rowState(); });
        include.addEventListener('change', () => {
          line.included = include.checked;
          details.open = line.included;
          changed(line); rowState();
        });
        fields.append(field(name, '品名', 'Item name'), field(quantity, '数量', 'Quantity'), field(unit, '单位', 'Unit'));
        details.append(summary, fields);
        section.append(top, details);
        rowState();
        rowControls.push({line, details, name, quantity, unit});
        list.append(section);
      }
      form.append(customer, choices, list, finalCheck, feedback, warning, actions);
      body.append(form);
      form.addEventListener('submit', async event => {
        event.preventDefault();
        if (saving) return;
        const included = state.edits.filter(line => line.included);
        if (!included.length) { tell('请至少计入一行商品。', 'Include at least one item.'); return; }
        const invalid = rowControls.find(row => row.line.included && !isReady(row.line));
        if (invalid) {
          invalid.details.open = true;
          const n = invalid.line.lineNumber;
          tell('请核对第 ' + n + ' 行的商品、数量和单位。', 'Check the item, quantity and unit on line ' + n + '.');
          const control = !productById.has(invalid.line.productId) ? invalid.name :
            !validQuantity(invalid.line.quantity, invalid.line.unit) ? invalid.quantity : invalid.unit;
          control.focus(); return;
        }
        if (!verified.checked) {
          tell('请先核对原文。', 'Check the order against the message first.'); verified.focus(); return;
        }
        const lines = included.map(line => {
          const product = productById.get(line.productId);
          return {name: product.name, quantity: Number(line.quantity), unit: line.unit,
            zone: zoneById.get(product.zone_id) || '', sourceLine: line.lineNumber};
        });
        saving = true;
        confirm.disabled = true;
        form.inert = true;
        persist();
        const submitted = JSON.stringify(state);
        try {
          await onSave({restaurant: restaurant.name, date: state.date, sourceText: state.text, lines}, state.id);
        } catch (error) {
          saving = false;
          confirm.disabled = false;
          form.inert = false;
          tell(() => I18n.error(error?.message || I18n.t('未能保存，请重试。', 'Could not save. Try again.')));
          return;
        }
        try {
          if (sessionStorage.getItem(key) === submitted) sessionStorage.removeItem(key);
        } catch { /* The order has already been saved. */ }
      });
    }
    if (state.reviewing) beginReview();
    else sourceScreen();
  }

  function clearTransferred(id, text, date, scope = '') {
    try {
      const key = scope + draftKey(date);
      const draft = JSON.parse(sessionStorage.getItem(key));
      if (draft?.id === id && draft.text === text) sessionStorage.removeItem(key);
    } catch { /* The confirmed order is already in the ledger. */ }
  }
  globalThis.TextIntake = {open,clearTransferred};
})();
