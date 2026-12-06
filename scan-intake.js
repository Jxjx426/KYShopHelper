(() => {
  'use strict';

  function ui(tag, cls, zh, en) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (zh !== undefined) I18n.bind(node, 'textContent', zh, en);
    return node;
  }
  function button(zh, en, click, cls = 'quiet') {
    const node = ui('button', cls, zh, en);
    node.type = 'button';
    node.onclick = click;
    return node;
  }
  function field(control, zh, en) {
    const label = ui('label', 'field');
    label.append(ui('span', '', zh, en), control);
    I18n.bind(control, 'aria-label', zh, en);
    return label;
  }
  function checkbox(zh, en, checked, change) {
    const box = ui('input');
    box.type = 'checkbox';
    box.checked = checked;
    box.onchange = () => change(box.checked);
    const label = ui('label', 'text-order-check');
    label.append(box, ui('span', '', zh, en));
    return label;
  }
  const messages = {
    ocr_failed: ['本机未能读出文字。请试用较清晰的印刷体截图，或手动加行。', 'Could not read the photo on this device. Try clearer printed text or add rows manually.'],
    demo_disabled: ['Gemini 暂不可用。仍可在本机识别图片。', 'Gemini is unavailable. You can still read photos on this device.'],
    demo_size: ['处理后图片超过演示版 3 MB 限制，请裁小后再试。', 'The prepared image exceeds the 3 MB demo limit. Crop it and try again.'],
    consent: ['请先同意发送给 Gemini。', 'Consent is required to send to Gemini.'],
    invalid_input: ['请检查餐馆和订单原文。', 'Check the restaurant and order source.'],
    image_invalid: ['请选择可读取的 JPG、PNG 或 WebP 截图。', 'Choose a readable JPG, PNG or WebP image.'],
    image_animated: ['动图不能作为订单截图，请选择静态图。', 'Choose a still image for the order.'],
    image_bytes: ['图片超过 5 MB，请在相册裁剪后重选。', 'Image exceeds 5 MB. Crop it in your gallery and try again.'],
    image_dimensions: ['图片尺寸过大，请在相册裁小后重选。', 'Crop this large image in your gallery and try again.'],
    image_limits: ['截图太长，请拖选较小范围。', 'Image is too long. Select a smaller crop.'],
    disabled: ['本机还未启用 Gemini。可手动核对。', 'Gemini is not configured. You can review manually.'],
    cooldown: ['识别暂时冷却，可稍后重试或手动核对。', 'Recognition is cooling down. Retry later or review manually.'],
    rate_limit: ['识别次数已达上限。稍后重试或手动核对。', 'Request limit reached. Retry later or review manually.'],
    daily_limit: ['当天识别次数已用完。可手动核对。', 'Daily limit reached. You can review manually.'],
    invalid_output: ['识别结果无法读取。可重试或手动核对。', 'The result could not be read. Retry or review manually.'],
    network: ['未能连接识别服务。可重试或手动核对。', 'Connection failed. Retry or review manually.'],
    busy: ['识别仍在进行。稍后重试。', 'Recognition is still running. Try again shortly.'],
    access: ['Gemini 凭据或权限有误。可手动核对。', 'Gemini access was denied. You can review manually.'],
    model: ['当前 Gemini 模型不可用。可手动核对。', 'The configured Gemini model is unavailable. You can review manually.'],
    api: ['Gemini 服务暂时不可用。稍后重试或手动核对。', 'Gemini is unavailable. Retry later or review manually.'],
    incomplete: ['识别结果不完整。请逐行手动核对。', 'Recognition was incomplete. Review each row manually.'],
    interrupted: ['识别中断。可重试或继续手动核对。', 'Recognition was interrupted. Retry or review manually.'],
    conflict: ['此草稿已在另一页更新，请刷新。', 'This draft changed in another tab. Reload it.'],
    source: ['请先选择餐馆、日期和订单来源。', 'Choose a restaurant, delivery date and order source.'],
    missing_image: ['原图无法读取，请重选截图。', 'The saved image is unavailable. Select it again.'],
    draft_store: ['本机未能保存草稿，请检查浏览器存储。', 'The draft could not be saved. Check browser storage.'],
    manual: ['请逐行核对商品、数量和单位。', 'Check the item, quantity and unit on each included row.'],
    source_check: ['请先核对来源和餐馆。', 'Check the source and restaurant first.'],
    row_limit: ['最多可核对 200 行。', 'Up to 200 lines can be reviewed.']
  };
  const aliases = {quota: 'rate_limit', timeout: 'network', unavailable: 'network', image_too_large: 'image_bytes',
    in_progress: 'busy', invalid_response: 'invalid_output'};
  const issueText = {
    '模型原文与粘贴内容不一致，请逐项核对': 'The returned text differs from the message.',
    '商品文字无法在原文中核实，请手动选择': 'Choose the item shown in the source.',
    '数量不完整或无法核实，请手动填写': 'The quantity is incomplete or could not be verified.',
    '数量无效，请手动填写': 'Enter the quantity shown in the source.',
    '单位无法核实或无法换算，请手动选择': 'The unit could not be verified or converted.',
    '重量换算超出数量范围，请手动核对': 'The converted weight is outside the supported range.',
    '按件商品的数量需要人工确认': 'Check the number of pieces.',
    '模型标记内容不确定，请对照原文核对': 'The scan marked this row as uncertain.',
    '请选择商品': 'Choose an item.', '请填写有效数量': 'Enter a valid quantity.', '请选择订购单位': 'Choose a unit.',
    '商品未设置此订购单位': 'Select a unit configured for this item.', '按件数量必须是整数': 'Enter a whole number of pieces.'
  };
  function ready(row, product) {
    const unit = row.unit;
    return product?.units.some(rule => rule.orderUnit === unit) && /^\d{1,8}(?:\.\d{1,3})?$/.test(row.quantity) &&
      Number(row.quantity) > 0 && (unit === 'kg' || unit === 'g' || Number.isInteger(Number(row.quantity)));
  }

  async function open(panel, {date, catalog, onCancel, onSave, initialText, scope = '', demo}) {
    const restaurants = catalog.restaurants.filter(item => item.active);
    const products = catalog.products.filter(item => item.active);
    const productById = new Map(products.map(item => [item.id, item]));
    const pointer = scope + 'shophelper:scan:active:' + date;
    const draftKey = id => scope + 'shophelper:scan:v1:' + id;
    const shell = ui('div', 'scan-intake');
    panel.replaceChildren(shell);
    const uuid = () => crypto.randomUUID();
    let state, snapshot = null, original, bitmap, busy = false, errorCode = '', failedStorage = false;
    let consent = false, verified = false, mismatchChecked = false, replacing = false, force = false;
    let editorOpen = false, locked = false, saveError = '';
    let live = demo ? 'checking' : 'ready', reading = false;
    async function checkLive() {
      live = 'checking';
      render();
      try { live = await demo.available() ? 'ready' : 'unavailable'; }
      catch { live = 'unavailable'; }
      render();
    }
    const fresh = id => ({id, restaurantId: '', date, sourceType: 'image', text: '', imageKey: '', crop: null, masks: [],
      rows: [], requestId: '', warning: false, detectedRestaurant: '', attempts: 0, errorCode: '', retryAt: 0});
    try {
      const id = initialText?.id || sessionStorage.getItem(pointer) || localStorage.getItem(pointer) || uuid();
      snapshot = localStorage.getItem(draftKey(id));
      state = snapshot ? JSON.parse(snapshot) : fresh(id);
    } catch { state = fresh(uuid()); failedStorage = true; }
    function persist() {
      if (locked) return false;
      try {
        if (localStorage.getItem(draftKey(state.id)) !== snapshot) {
          locked = true; errorCode = 'conflict'; render(); return false;
        }
        const next = JSON.stringify(state);
        localStorage.setItem(draftKey(state.id), next);
        snapshot = next;
        localStorage.setItem(pointer, state.id);
        sessionStorage.setItem(pointer, state.id);
        failedStorage = false;
        return true;
      } catch { failedStorage = true; return false; }
    }
    function localRows(text = state.text) {
      const restaurant = restaurants.find(item => item.id === state.restaurantId);
      return TextOrder.parse(text, catalog, restaurant).map(line => ({
        sourceLine: line.lineNumber, sourcePart: 1, sourceText: line.source, quantity: line.quantity,
        productId: OrderCatalog.lookup(products, line.name)?.id || '', unit: line.unit, status: line.status,
        included: line.status !== 'skip', edited: false
      }));
    }
    if (initialText) {
      const sourceChanged = !snapshot || state.text !== initialText.text;
      const oldRestaurant = state.restaurantId;
      Object.assign(state, {sourceType: 'text', text: initialText.text, restaurantId: initialText.restaurantId,
        date: initialText.date || date, textDraftDate: initialText.keyDate || date});
      const base = localRows();
      if (sourceChanged) {
        const sourceAt = new Map(base.map(row => [row.sourceLine, row.sourceText]));
        // Keep previous manual work only where it still points to the same literal input line.
        state.rows = state.rows.filter(row => row.edited && sourceAt.get(row.sourceLine) === row.sourceText);
        merge(base);
        state.attempts = 0; state.detectedRestaurant = ''; state.warning = false; state.errorCode = ''; state.retryAt = 0;
        state.requestId = '';
      } else if (oldRestaurant !== state.restaurantId && !state.attempts) merge(base);
      const lastEdits = state.textHandoff || {};
      const snapshots = {};
      for (const old of initialText.edits || []) {
        if (!old.edited) continue;
        const line = base.find(row => row.sourceLine === old.lineNumber && row.sourceText === old.source);
        if (!line) continue;
        const signature = JSON.stringify([old.source, old.included, old.productId, old.quantity, old.unit,old.typed]);
        snapshots[old.lineNumber] = signature;
        if (lastEdits[old.lineNumber] === signature) continue;
        const first = state.rows.findIndex(row => row.sourceLine === old.lineNumber);
        const amended = {...line, productId: old.productId, typed:old.typed, unit: old.unit, quantity: old.quantity, included: old.included, edited: true};
        state.rows = state.rows.filter(row => row.sourceLine !== old.lineNumber);
        state.rows.splice(first < 0 ? state.rows.length : first, 0, amended);
      }
      state.textHandoff = snapshots;
      persist();
    }
    if (state.imageKey) {
      try {
        original = (await ScanImage.read(state.imageKey))?.original;
        if (!original) throw new Error();
        bitmap = await ScanImage.decode(original);
      } catch { errorCode = 'missing_image'; }
    }
    if (!shell.isConnected) { bitmap?.close(); return; }
    errorCode ||= state.errorCode;
    function report(code) { errorCode = code; render(); }
    function touch() {
      verified = false;
      mismatchChecked = false;
      state.requestId = '';
      saveError = '';
      return persist();
    }
    function clearResult() {
      Object.assign(state, {rows: [], requestId: '', detectedRestaurant: '', warning: false, errorCode: '', retryAt: 0, attempts: 0});
      verified = mismatchChecked = replacing = force = consent = false;
      errorCode = '';
    }
    function conflicts() {
      const normalized = text => (text || '').normalize('NFKC').trim().toLowerCase();
      const selected = restaurants.find(r => r.id === state.restaurantId);
      if (!selected) return [];
      const detected = normalized(state.detectedRestaurant);
      const lines = new Set(state.text.split(/\r\n?|\n/).map(normalized));
      const matches = restaurants.filter(r => r.id !== selected.id && [r.name, ...r.aliases].some(n =>
        normalized(n) === detected || lines.has(normalized(n)))).map(r => r.name);
      if (detected && ![selected.name, ...selected.aliases].some(n => normalized(n) === detected)) matches.push(state.detectedRestaurant);
      return [...new Set(matches)];
    }

    async function choose(file, sample = false) {
      if ((!file && !sample) || busy || locked) return;
      if (state.rows.length && !window.confirm(I18n.t('更换截图会清除当前核对行，继续吗？', 'Replace the screenshot and clear these review rows?'))) return;
      busy = true; render();
      let next;
      try {
        if (sample) file = await demo.photo();
        next = await ScanImage.decode(file);
        const key = uuid();
        await ScanImage.write(key, {original: file});
        if (!shell.isConnected) return;
        const previousKey = state.imageKey;
        clearResult();
        if (demo) {
          state.sample = sample;
          state.preparedRows = false;
          state.deviceRows = false;
          if (sample) state.restaurantId = restaurants.some(r => r.id === 'kopi') ? 'kopi' : '';
        }
        state.sourceType = 'image'; state.text = ''; state.imageKey = key; state.crop = null; state.masks = [];
        bitmap?.close(); bitmap = next; next = null; original = file;
        editorOpen = true;
        if (persist() && previousKey) await ScanImage.write(previousKey, null).catch(() => {});
      } catch (error) { errorCode = messages[error.message] ? error.message : 'draft_store'; }
      finally { next?.close(); busy = false; render(); }
    }
    function reviewSample() {
      if (!demo || !state.sample || !bitmap || state.rows.length || busy || locked) return;
      merge(demo.rows);
      state.detectedRestaurant = 'Kopi Corner';
      state.preparedRows = true;
      state.errorCode = errorCode = '';
      consent = editorOpen = false;
      touch(); render();
      revealReview();
    }
    function revealReview() {
      if (!demo) return;
      const target = shell.querySelector('[role=alert]') || shell.querySelector('.demo-result, .text-order-lines');
      target?.scrollIntoView({block: 'nearest'});
    }
    async function readOnDevice() {
      if (!demo || !bitmap || busy || locked) return;
      if (!state.restaurantId) { report('source'); return; }
      if (state.rows.length && !window.confirm(I18n.t('重新识别会替换当前核对行，继续吗？', 'Read again and replace the current review rows?'))) return;
      busy = reading = true;
      consent = verified = replacing = mismatchChecked = false;
      errorCode = saveError = '';
      render();
      try {
        const image = await ScanImage.prepare(bitmap, state.crop, state.masks);
        const text = await window.DemoOCR.read(image, percent => {
          const progress = shell.querySelector('progress');
          if (progress) progress.value = percent;
        });
        // OCR can insert spaces between Chinese characters. Match the catalog
        // without those spaces, but keep each original reading visible for review.
        const source = text.trim().split(/\r\n?|\n/);
        const normalized = source.map(line => line.replace(/(\p{Script=Han})[ \t]+(?=\p{Script=Han})/gu, '$1'));
        const rows = localRows(normalized.join('\n'));
        for (const row of rows) row.sourceText = source[row.sourceLine - 1];
        if (!rows.length) throw Error('ocr_failed');
        state.rows = [];
        merge(rows);
        const labels = new Set(normalized.map(line => line.trim().toLowerCase()));
        state.detectedRestaurant = restaurants.find(r => [r.name, ...r.aliases].some(n => labels.has(n.toLowerCase())))?.name || '';
        state.deviceRows = true;
        state.preparedRows = state.warning = editorOpen = false;
        state.errorCode = '';
        touch();
      } catch (error) {
        errorCode = error.code === 'text_limit' ? 'row_limit' : messages[error.message] ? error.message : 'ocr_failed';
      } finally { busy = reading = false; render(); revealReview(); }
    }
    function addManual() {
      if (!bitmap || state.rows.length >= 200) { report('row_limit'); return; }
      const used = new Set(state.rows.map(row => row.sourceLine));
      let n = Math.max(0, ...used) + 1;
      if (n > 200) { n = 1; while (used.has(n)) n++; }
      state.rows.push({sourceLine: n, sourcePart: 1, sourceText: '', productId: '', quantity: '', unit: '',
        status: 'review', included: true, edited: true, manual: true});
      consent = false; editorOpen = false; touch(); render();
    }
    function merge(rows) {
      const protectedRows = state.rows.filter(row => row.edited);
      const protectedNumbers = new Set(protectedRows.map(row => row.sourceLine));
      const parts = new Map();
      const incoming = rows.filter(row => !protectedNumbers.has(row.sourceLine)).map(row => {
        const part = (parts.get(row.sourceLine) || 0) + 1;
        parts.set(row.sourceLine, part);
        return {...row, sourcePart: row.sourcePart || part, quantity: String(row.quantity ?? ''), unit: row.unit || '',
          productId: row.productId || '', included: row.status !== 'skip', edited: false};
      });
      // For a split text row, protecting a line protects all its siblings from a partial retry.
      const savedRows = state.rows.filter(row => protectedNumbers.has(row.sourceLine));
      state.rows = [...incoming, ...savedRows].sort((a, b) => a.sourceLine - b.sourceLine || a.sourcePart - b.sourcePart);
    }
    async function recognize() {
      if (busy || locked || live !== 'ready') return;
      if (!state.restaurantId || !state.date || !(state.sourceType === 'text' ? state.text.trim() : bitmap)) { report('source'); return; }
      if (!consent) { report('consent'); return; }
      if (state.sourceType === 'image' && state.rows.some(row => row.edited) && !replacing) return;
      if (state.retryAt > Date.now()) { report('cooldown'); return; }
      busy = true; errorCode = ''; saveError = ''; verified = false;
      state.requestId ||= uuid();
      state.attempts++;
      if (!persist()) { busy = false; render(); return; }
      render();
      try {
        const payload = {sourceType: state.sourceType, restaurantId: state.restaurantId, consent: true,
          privacyVersion: 'gemini-unpaid-2026-11-v1', requestId: state.requestId, force};
        if (state.sourceType === 'text') {
          payload.sourceText = state.text;
          payload.protectedLines = [...new Set(state.rows.filter(row => row.edited).map(row => row.sourceLine))];
        } else {
          const prepared = await ScanImage.prepare(bitmap, state.crop, state.masks);
          payload.image = {mimeType: prepared.type, data: await ScanImage.encoded(prepared)};
        }
        const response = await fetch('/api/scan', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(payload)});
        const result = await response.json().catch(() => { throw new Error('invalid_output'); });
        if (!response.ok) {
          state.requestId = ''; // The service acknowledged this attempt.
          const delay = Number(result.retryAfter || response.headers.get('retry-after'));
          if (delay > 0 && Number.isFinite(delay)) state.retryAt = Date.now() + delay * 1000;
          throw new Error(result.code || 'network');
        }
        if (!Array.isArray(result.rows)) throw new Error('invalid_output');
        if (demo) state.deviceRows = state.preparedRows = false;
        if (state.sourceType === 'image') state.rows = [];
        merge(result.rows);
        state.detectedRestaurant = typeof result.detectedRestaurant === 'string' ? result.detectedRestaurant : '';
        state.warning = Boolean(result.warning); state.requestId = ''; state.retryAt = 0; state.errorCode = '';
        consent = force = replacing = mismatchChecked = editorOpen = false;
      } catch (error) {
        const code = aliases[error.message] || error.message;
        if (demo && ['disabled', 'demo_disabled', 'unavailable'].includes(code)) {
          live = 'unavailable';
          consent = false;
          state.errorCode = '';
        } else state.errorCode = messages[code] ? code : 'network';
        errorCode = state.errorCode;
      } finally { busy = false; persist(); render(); revealReview(); }
    }

    async function confirm() {
      if (busy || locked) return;
      const included = state.rows.filter(row => row.included);
      if (!state.restaurantId || !state.date) { report('source'); return; }
      if (!included.length || included.some(row => !ready(row, productById.get(row.productId)) ||
        (row.status === 'review' && !row.edited) || (row.manual && !row.sourceText.trim()))) { report('manual'); return; }
      if (!verified || (conflicts().length && !mismatchChecked)) { report('source_check'); return; }
      busy = true; saveError = ''; errorCode = '';
      if (!persist()) { busy = false; render(); return; }
      render();
      try {
        let sourceText = state.text;
        const transcript = new Map();
        if (state.sourceType === 'image') {
          // Keep physical screenshot row numbers even when Gemini only returns a few selected rows.
          for (const row of state.rows) {
            if (!transcript.has(row.sourceLine)) transcript.set(row.sourceLine, []);
            const texts = transcript.get(row.sourceLine);
            if (row.sourceText && !texts.includes(row.sourceText)) texts.push(row.sourceText.replace(/[\r\n]+/g, ' '));
          }
          const physical = Array.from({length: Math.max(...transcript.keys())}, (_, i) => (transcript.get(i + 1) || []).join(' / '));
          sourceText = physical.join('\n');
          if (!original) throw new Error('missing_image');
          const prepared = await ScanImage.prepare(bitmap, state.crop, state.masks).catch(() => null);
          await ScanImage.write(state.id, {original, prepared, crop: state.crop, masks: state.masks},
            () => localStorage.getItem(draftKey(state.id)) === snapshot);
        }
        const lines = included.map(row => ({
          name: productById.get(row.productId).name, quantity: Number(row.quantity), unit: row.unit,
          sourceLine: row.sourceLine, sourcePart: row.sourcePart || 1
        }));
        const restaurant = restaurants.find(item => item.id === state.restaurantId);
        const draft = {restaurant: restaurant.name, date: state.date, sourceText, lines, textDraftDate: state.textDraftDate};
        if (state.sourceType === 'image') draft.sourceImageId = state.id;
        if (!persist()) return;
        await onSave(draft, state.id);
        try {
          if (localStorage.getItem(draftKey(state.id)) === snapshot) localStorage.removeItem(draftKey(state.id));
          if (localStorage.getItem(pointer) === state.id) localStorage.removeItem(pointer);
          if (sessionStorage.getItem(pointer) === state.id) sessionStorage.removeItem(pointer);
        } catch { /* The ledger has already committed the order. */ }
        if (state.sourceType === 'image') await ScanImage.write(state.imageKey, null).catch(() => {});
      } catch (error) {
        const code = error.message;
        if (messages[code]) errorCode = code;
        else saveError = error.message || I18n.t('无法保存订单。', 'Could not save order.');
      } finally { busy = false; render(); }
    }

    function reviewRow(row) {
      const section = ui('div', 'text-order-row');
      const keep = ui('input');
      keep.type = 'checkbox';
      keep.checked = row.included;
      I18n.bind(keep, 'aria-label', '计入第 ' + row.sourceLine + ' 行', 'Include line ' + row.sourceLine);
      keep.onchange = () => { row.included = keep.checked; row.edited = true; touch(); render(); };
      const source = ui('div', 'text-order-source');
      const title = ui('label');
      const number = ui('span', 'text-order-number');
      number.textContent = row.sourceLine + (row.sourcePart > 1 ? '.' + row.sourcePart : '');
      const raw = ui('span', 'text-order-original');
      raw.textContent = row.sourceText;
      title.append(keep, number, raw); source.append(title);
      section.append(source);
      if (!row.included) return section;
      const details = ui('details');
      const summary = ui('summary');
      const isReviewed = () => ready(row, productById.get(row.productId)) && (row.edited || row.status === 'ready');
      I18n.bind(summary, 'textContent', () => isReviewed() ?
        [I18n.product(productById.get(row.productId)), row.quantity, I18n.unit(row.unit)].join(' ') :
        I18n.t('待核对', 'Needs review'));
      details.open = !isReviewed();
      const fields = ui('div', 'text-order-fields');
      function changed() {
        row.edited = true; touch(); I18n.refresh(summary);
        section.classList.toggle('text-order-unresolved', !isReviewed());
        const final = shell.querySelector('[data-verified] input');
        if (final) final.checked = false;
        const ack = shell.querySelector('[data-mismatch] input');
        if (ack) ack.checked = false;
        if (state.sourceType === 'image' && state.rows.some(r => r.edited)) {
          const replace = shell.querySelector('[data-replace]');
          if (replace) replace.hidden = false;
        }
      }
      if (row.manual) {
        const evidence = ui('input');
        evidence.value = row.sourceText;
        evidence.maxLength = 300;
        evidence.oninput = () => { row.sourceText = evidence.value; raw.textContent = evidence.value; changed(); };
        details.append(field(evidence, '图上原文', 'Text on image'));
      }
      const item = ui('input');
      const display = product => {
        const name = I18n.product(product);
        return OrderCatalog.lookup(products,name)?.id===product.id ? name : product.name;
      };
      I18n.bind(item,'value',()=>row.typed || (productById.has(row.productId) ? display(productById.get(row.productId)) : ''));
      ProductSearch.attach(item,products,display);
      const qty = ui('input');
      qty.inputMode = 'decimal'; qty.value = row.quantity;
      qty.oninput = () => { row.quantity = qty.value.trim(); changed(); };
      const unit = ui('select');
      function units() {
        const rules = productById.get(row.productId)?.units || [];
        const first = ui('option', '', '选单位', 'Choose unit');
        first.value = ''; unit.replaceChildren(first);
        for (const rule of rules) {
          const opt = ui('option', '', () => I18n.unit(rule.orderUnit));
          opt.value = rule.orderUnit; unit.append(opt);
        }
        unit.value = row.unit;
      }
      units();
      item.oninput = () => {
        row.typed = item.value;
        const product = OrderCatalog.lookup(products,item.value);
        row.productId = product?.id || '';
        const rules = product?.units || [];
        if (product && !rules.some(rule => rule.orderUnit === row.unit)) row.unit = rules.length === 1 ? rules[0].orderUnit : '';
        units(); changed();
      };
      item.onchange = () => {
        if (!productById.has(row.productId)) return;
        row.typed = '';
        I18n.refresh(item);
        persist();
      };
      unit.onchange = () => { row.unit = unit.value; changed(); };
      fields.append(field(item, '商品', 'Item'), field(qty, '数量', 'Quantity'), field(unit, '单位', 'Unit'));
      details.prepend(summary);
      const issue = row.issues?.[0];
      if (issue && !row.edited) details.append(ui('p', 'sub', issue, issueText[issue] || 'Check this row against the source.'));
      if (row.unitNote) {
        const carton = row.unitNote.match(/^原单单位 (.+)，按箱处理$/u);
        const note = carton ? 'Source unit ' + carton[1] + ', counted by box.' :
          row.unitNote === '沿用商品已设单位' ? 'Used the catalog unit.' : row.unitNote.replace(/^原单 /u, 'Source: ');
        details.append(ui('p', 'sub', row.unitNote, note));
      }
      details.append(fields);
      if (row.status === 'review' && !row.edited) {
        details.append(button('已核对', 'Mark reviewed', () => {
          if (!ready(row, productById.get(row.productId))) { report('manual'); return; }
          changed(); render();
        }));
      }
      section.classList.toggle('text-order-unresolved', !isReviewed());
      section.append(details);
      return section;
    }

    function render() {
      if (!shell.isConnected) return;
      const form = ui('div', 'scan-form');
      const title = ui('div', 'heading');
      title.append(state.sourceType === 'image' ? ui('h1', '', '截图接单', 'Screenshot order') : ui('h1', '', '核对文字', 'Review text'));
      const grid = ui('div', 'form-grid');
      const restaurant = ui('select');
      restaurant.append(ui('option', '', '选择餐馆', 'Choose a restaurant'));
      restaurant.options[0].value = '';
      for (const record of restaurants) restaurant.add(new Option(record.name, record.id));
      restaurant.value = state.restaurantId;
      restaurant.onchange = () => {
        state.restaurantId = restaurant.value;
        if (state.sourceType === 'text' && !state.attempts) merge(localRows());
        consent = false; touch(); render();
      };
      const day = ui('input'); day.type = 'date'; day.value = state.date;
      day.onchange = () => { state.date = day.value; touch(); render(); };
      grid.append(field(restaurant, '餐馆', 'Restaurant'), field(day, '送货日期', 'Delivery date'));
      PaperDates.attach(day);
      form.append(title, grid);
      let status;
      if (demo) {
        status = ui('div', 'demo-scan-status');
        status.setAttribute('role', 'status');
        if (live === 'checking') status.append(ui('p', '', '正在检查在线识别服务…', 'Checking live scan availability…'));
        else if (live === 'ready') status.append(ui('p', '', '已配置 Gemini。在线识别有次数限制，需先同意发送。', 'Gemini is configured. Live scans need your consent and are subject to usage limits.'));
        else {
          status.append(state.sourceType === 'text'
            ? ui('p', '', '在线识别暂不可用。仍可手动核对下方文字。', 'Live scanning is unavailable. You can still review the text below manually.')
            : ui('p', '', ...messages.demo_disabled));
          status.append(button('重新检查', 'Check availability again', checkLive));
        }
      }
      if (state.sourceType === 'text') {
        const src = ui('details', 'scan-original');
        src.append(ui('summary', '', '原消息', 'Original message'));
        const text = ui('p', 'text-order-original');
        text.textContent = state.text; src.append(text); form.append(src);
        form.append(button('新截图单', 'New photo order', () => {
          if (!persist()) { render(); return; }
          state = fresh(uuid()); snapshot = null;
          consent = verified = mismatchChecked = replacing = force = false;
          saveError = errorCode = ''; editorOpen = false; persist(); render();
        }));
      } else {
        if (demo) {
          const sample = ui('div', 'demo-sample');
          sample.append(ui('p', '', '只用虚构订单。截图保存在此浏览器，可用「重置」清除。', 'Use fictional orders only. Reset clears photos saved in this browser.'));
          if (!state.sample || !bitmap) sample.append(button('载入样图', 'Load sample photo', () => choose(null, true)));
          else sample.append(ui('strong', '', '样图 · Kopi Corner', 'Sample photo · Kopi Corner'));
          form.append(sample);
        }
        const upload = ui('input');
        upload.type = 'file'; upload.accept = 'image/png,image/jpeg,image/webp';
        upload.onchange = () => choose(upload.files[0]);
        form.append(field(upload, bitmap ? '更换截图' : '订单截图', bitmap ? 'Replace screenshot' : 'Order screenshot'));
        if (bitmap) {
          const box = ui('details', 'scan-original');
          box.open = editorOpen;
          box.ontoggle = () => { if (box.isConnected) editorOpen = box.open; };
          box.append(ui('summary', '', '查看或裁剪截图', 'View or crop screenshot'));
          box.append(ScanImage.editor(bitmap, state.crop, state.masks, (crop, masks) => {
            state.crop = crop; state.masks = masks; consent = false; replacing = false; touch(); render();
          }, ui, button));
          form.append(box);
          if (demo) {
            const read = button('在此设备识别', 'Read on this device', readOnDevice, 'primary');
            read.disabled = !state.restaurantId || busy;
            const hint = ui('p', 'sub', '选好餐馆后识别。清晰的英文印刷体效果最好，中文请仔细核对。首次需下载字库，图片不会上传。',
              'Select a restaurant first. Clear printed English works best. Check Chinese text carefully. The first scan downloads language files. Your photo stays on this device.');
            form.append(read, hint);
            if (reading) {
              const progress = ui('p', 'demo-progress', '正在此设备上识别，首次加载可能需要一些时间…',
                'Reading on this device. The first run may take a moment…');
              progress.setAttribute('role', 'status');
              const meter = ui('progress');
              meter.max = 100;
              I18n.bind(meter, 'aria-label', '本机识别进度', 'On-device OCR progress');
              form.append(progress, meter);
            }
          }
          if (demo && state.sample && !state.rows.length) {
            form.append(button('离线核对预填样单', 'Review sample without AI', reviewSample),
              ui('p', 'sub', '使用完整样图的预填行，不会分析图片或发送请求。', 'Use prepared rows for the full sample photo. This does not analyse or send the image.'));
          }
        }
      }
      const hasSource = state.sourceType === 'text' ? Boolean(state.text) : Boolean(bitmap);
      if (demo && hasSource) form.append(status);
      if (hasSource) {
        const scan = ui('details', 'scan-options');
        scan.open = live === 'ready' && (!state.rows.length || Boolean(errorCode) || (state.sourceType === 'text' && !state.attempts));
        scan.append(ui('summary', '', '用 Gemini 识别', 'Read with Gemini'));
        if (demo) scan.append(ui('p', 'sub',
          '仅用虚构资料。点识别会将处理后的图片或整段文字及目录名称、别名和单位发至演示服务。服务会把图片或待核对文字发送给 Google Gemini。',
          'Use fictional data only. Scan sends the prepared image or full text, plus catalog names, aliases and units, to the demo service. It forwards the image or unresolved text to Google Gemini.'));
        const agree = checkbox('已移除敏感资料，同意发送给免费 Gemini。', 'I removed sensitive details and agree to send this order to free Gemini.',
          consent, value => { consent = value; updateScanButton(); });
        agree.querySelector('input').disabled = live !== 'ready';
        const privacy = ui('a', 'scan-terms', '免费服务数据条款', 'Free service data terms');
        privacy.href = 'https://ai.google.dev/gemini-api/terms'; privacy.target = '_blank'; privacy.rel = 'noopener noreferrer';
        const action = busy ? button('处理中…', 'Working…', recognize, 'primary') :
          state.attempts ? button('再次识别', 'Retry scan', recognize, 'primary') : button('识别', 'Scan', recognize, 'primary');
        const replace = checkbox('替换当前核对行', 'Replace current review rows', replacing, value => {
          replacing = value; updateScanButton();
        });
        replace.dataset.replace = '';
        replace.hidden = state.sourceType !== 'image' || !state.rows.some(row => row.edited);
        function updateScanButton() {
          action.disabled = live !== 'ready' || busy || !consent || !state.restaurantId || !state.date ||
            (state.sourceType === 'image' && state.rows.some(row => row.edited) && !replacing);
        }
        scan.append(ui('p', 'sub', 'Google 可能将内容用于模型改进或人工审核。', 'Google may use submitted content for model improvement or human review.'), privacy, agree, replace);
        if (!demo && state.attempts) scan.append(checkbox('跳过缓存', 'Skip cached result', force, value => { force = value; state.requestId = ''; persist(); }));
        updateScanButton(); scan.append(action); form.append(scan);
      }
      if (state.warning) form.append(ui('p', 'error', '识别结果可能不完整，请逐行对照原单。', 'The result may be incomplete. Check each row against the source.'));
      if (state.rows.length) {
        if (demo && state.preparedRows) form.append(ui('p', 'demo-sample demo-result', '预填样单 · 这些行未使用 AI 识别。', 'Prepared sample · No AI used for these rows.'));
        if (demo && state.deviceRows) form.append(ui('p', 'demo-sample demo-result', '本机文字识别 · 请逐行对照图片。', 'On-device OCR · Check every row against the photo.'));
        const rows = ui('div', 'text-order-lines');
        const excluded = ui('details', 'scan-excluded');
        const omitted = state.rows.filter(row => !row.included);
        if (omitted.length) excluded.append(ui('summary', '', '已排除 ' + omitted.length + ' 行', omitted.length + ' excluded'));
        for (const row of state.rows) (row.included ? rows : excluded).append(reviewRow(row));
        form.append(rows);
        if (omitted.length) form.append(excluded);
      }
      if (bitmap) form.append(button('手动加一行', 'Add a row', addManual));
      if (state.rows.length) {
        const names = conflicts();
        if (names.length) {
          const selected = restaurants.find(r => r.id === state.restaurantId)?.name || '';
          const ack = checkbox('单上写有 ' + names.join('、') + '，确认归入 ' + selected,
            'Source mentions ' + names.join(', ') + '. Assign to ' + selected, mismatchChecked, value => { mismatchChecked = value; });
          ack.dataset.mismatch = ''; form.append(ack);
        }
        const checked = checkbox('已对照原单', 'Checked against source', verified, value => { verified = value; });
        checked.dataset.verified = ''; form.append(checked);
      }
      if (failedStorage) form.append(ui('p', 'error', ...messages.draft_store));
      if (errorCode || saveError) {
        const pair = messages[errorCode] || messages.network;
        const msg = saveError ? ui('p', 'error', () => I18n.error(saveError)) : ui('p', 'error', ...pair);
        msg.setAttribute('role', 'alert'); form.append(msg);
      }
      const actions = ui('div', 'form-actions');
      if (state.rows.length) actions.append(button('确认订单', 'Confirm order', confirm, 'primary'));
      actions.append(button('返回', 'Back', onCancel));
      form.append(actions);
      form.inert = busy || locked;
      shell.replaceChildren(form);
    }
    if (demo) checkLive();
    else render();
  }

  globalThis.ScanIntake = {open, readImage: id => ScanImage.read(id)};
})();
