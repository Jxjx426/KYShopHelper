(() => {
  'use strict';
  // Only the separate demo origin loads this adapter. Its one remote API is opt-in scanning.
  const assets = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    if (url.origin !== location.origin) throw Error('External request blocked');
    if (!url.pathname.startsWith('/api/')) return assets(request);
    request.signal.throwIfAborted();
    const payload = request.body ? await request.text() : undefined;
    if (request.method === 'POST' && url.pathname === '/api/scan' && !url.search) {
      const scan = JSON.parse(payload || '{}');
      if (scan.consent !== true) return Response.json({code: 'consent'}, {status: 400});
      if (scan.image?.data?.length > 4 * 1024 * 1024)
        return Response.json({code: 'demo_size'}, {status: 413});
      const options = {signal: request.signal, credentials: 'omit', redirect: 'error', cache: 'no-store'};
      const {body: catalog} = await DemoStore.handle('/api/catalog');
      const label = ({id, name, aliases, active}) => ({id, name, aliases, active});
      scan.catalog = {
        restaurants: catalog.restaurants.filter(r => r.active && r.id === scan.restaurantId).map(label),
        products: catalog.products.filter(p => p.active).map(p => ({
          ...label(p), units: p.units.map(({orderUnit}) => ({orderUnit}))
        }))
      };
      const response = await assets('/api/scan', {
        method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(scan),
        ...options
      });
      if (!response.headers.get('content-type')?.includes('application/json'))
        return Response.json({code: 'disabled'}, {status: 503});
      return response;
    }
    const {status, body, headers} = await DemoStore.handle(url.pathname + url.search, request.method, payload);
    request.signal.throwIfAborted();
    return body == null || body instanceof Blob
      ? new Response(body, {status, headers})
      : Response.json(body, {status, headers});
  };
  window.ShopAccess = {ready: DemoStore.handle('/api/role').then(result => result.body)};

  // One fictional source for both the visible photo and the optional offline exercise.
  const sample = [
    ['tomato', 'Tomatoes', 2, 'kg'],
    ['carrot', 'Carrot', 500, 'g'],
    ['apple', 'Apple', 1, 'kg']
  ].map(([productId, name, quantity, unit], index) => ({
    productId, quantity, unit, sourceLine: index + 2, sourceText: [name, quantity, unit].join(' '), status: 'ready'
  }));
  window.DemoScan = {
    rows: sample,
    async available() {
      const response = await assets('/api/scan', {
        credentials: 'omit', redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(7000)
      });
      return response.ok && (await response.json()).enabled === true;
    },
    photo() {
      const canvas = document.createElement('canvas');
      canvas.width = 720;
      canvas.height = 350;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#fffdf4';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.fillStyle = '#174c40';
      ctx.font = 'bold 42px sans-serif';
      ctx.fillText('Kopi Corner', 40, 65);
      ctx.font = '36px sans-serif';
      ctx.fillStyle = '#18231f';
      sample.forEach((row, i) => ctx.fillText(row.sourceText, 40, 139 + i * 72));
      return new Promise((resolve, reject) => canvas.toBlob(blob =>
        blob ? resolve(blob) : reject(Error('image_invalid')), 'image/png'));
    }
  };

  const bar = document.createElement('aside');
  bar.className = 'demo-bar';
  const guide = document.createElement('details');
  function label(tag, zh, en) {
    const node = document.createElement(tag);
    return I18n.bind(node, 'textContent', zh, en);
  }
  guide.append(label('summary', '演示版 · 试用步骤', 'Demo · Try it'),
    label('p', '在「接新单」选「截图」，载入样图，点「在此设备识别」。核对商品后确认订单。',
      'Open New order → Photo → Load sample photo → Read on this device. Check the items and confirm the order.'),
    label('p', '在「全店配货」勾选 Kopi Corner 的 Cucumber，实供填 1.6 kg。确认差异后，到「送货单」查看 PDF。',
      'In Picking list, tick Cucumber for Kopi Corner. Enter 1.6 kg and confirm the difference. Open Delivery notes to see the PDF.'),
    label('p', '请只用模拟资料。订单保存在此浏览器。只有主动使用 Gemini 才发送资料。跨设备同步和正式定稿仅在店内版开放。',
      'Use fictional data only. Orders stay in this browser. Only an optional Gemini scan sends order data. Sync and official numbering are available in the shop.'));
  const reset = label('button', '重置', 'Reset');
  reset.type = 'button';
  reset.className = 'settings-link';
  function clearDrafts() {
    for (const key of Object.keys(sessionStorage)) {
      if (/^shophelper:(intake-draft|text-order:v1|scan):/.test(key)) sessionStorage.removeItem(key);
    }
  }
  function restart() {
    clearDrafts();
    history.replaceState(null, '', location.pathname + location.search);
    location.reload();
  }
  const resetKey = 'ky-demo-reset';
  window.addEventListener('storage', event => { if (event.key === resetKey) restart(); });
  reset.onclick = async () => {
    if (!confirm(I18n.t('清除这个浏览器的演示修改，恢复样单？', 'Discard demo changes in this browser and restore the sample orders?'))) return;
    try { await ScanImage.clearImages(); }
    catch {
      alert(I18n.t('无法清除演示图片，请清除此演示站的浏览器数据。', 'Could not clear photos. Clear browser data for this demo site.'));
      return;
    }
    for (const key of Object.keys(localStorage)) {
      if (key.startsWith('shophelper.ledger.v1.') || key.startsWith('shophelper:scan:')) localStorage.removeItem(key);
    }
    DemoStore.reset();
    localStorage.setItem(resetKey, String(Date.now()));
    restart();
  };
  const photo = label('a', '试试图片识别', 'Try photo scan');
  photo.href = '#scan';
  bar.append(guide, photo, reset);
  document.querySelector('.masthead').after(bar);
})();
