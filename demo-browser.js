(() => {
  'use strict';
  // Only the standalone static build loads this adapter. Never forward API calls.
  const assets = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    if (url.origin !== location.origin) throw Error('External request blocked');
    if (!url.pathname.startsWith('/api/')) return assets(request);
    request.signal.throwIfAborted();
    const payload = request.body ? await request.text() : undefined;
    const {status, body, headers} = await DemoStore.handle(url.pathname + url.search, request.method, payload);
    request.signal.throwIfAborted();
    return body == null || body instanceof Blob
      ? new Response(body, {status, headers})
      : Response.json(body, {status, headers});
  };
  window.ShopAccess = {ready: DemoStore.handle('/api/role').then(result => result.body)};

  const bar = document.createElement('aside');
  bar.className = 'demo-bar';
  const guide = document.createElement('details');
  function label(tag, zh, en) {
    const node = document.createElement(tag);
    return I18n.bind(node, 'textContent', zh, en);
  }
  guide.append(label('summary', '演示版 · 试用步骤', 'Demo · Try it'),
    label('p', '在「全店配货」勾选 Kopi Corner 的 Cucumber，实供填 1.6 kg。确认差异后，到「送货单」查看 PDF。',
      'In Picking list, tick Cucumber for Kopi Corner. Enter 1.6 kg and confirm the difference. Open Delivery notes to see the PDF.'),
    label('p', '请只用模拟资料。修改保留在此浏览器。AI 扫单、跨设备同步和正式定稿仅在店内版开放。',
      'Use sample data only. Changes stay in this browser. AI scans, cross-device sync and official numbering are available in the shop.'));
  const reset = label('button', '重置', 'Reset');
  reset.type = 'button';
  reset.className = 'settings-link';
  function clearDrafts() {
    for (const key of Object.keys(sessionStorage)) {
      if (/^shophelper:(intake-draft|text-order:v1):/.test(key)) sessionStorage.removeItem(key);
    }
  }
  function restart() {
    clearDrafts();
    history.replaceState(null, '', location.pathname + location.search);
    location.reload();
  }
  const resetKey = 'ky-demo-reset';
  window.addEventListener('storage', event => { if (event.key === resetKey) restart(); });
  reset.onclick = () => {
    if (!confirm(I18n.t('清除这个浏览器的演示修改，恢复样单？', 'Discard demo changes in this browser and restore the sample orders?'))) return;
    for (const key of Object.keys(localStorage)) {
      if (key.startsWith('shophelper.ledger.v1.')) localStorage.removeItem(key);
    }
    DemoStore.reset();
    localStorage.setItem(resetKey, String(Date.now()));
    restart();
  };
  bar.append(guide, reset);
  document.querySelector('.masthead').after(bar);
})();
