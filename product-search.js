(() => {
  'use strict';
  let nextId = 0;
  const fold = text => String(text || '').normalize('NFKC').toLowerCase().replace(/\s+/g, '');
  const index = new WeakMap();

  function matches(products, query) {
    if (!index.has(products)) {
      index.set(products, products.filter(p => p.active).map(product => ({
        product,
        names: [...new Set([product.name, product.english_name, ...(product.aliases || [])].filter(Boolean))]
          .map(name => ({name, key:fold(name)}))
      })));
    }
    const needle = fold(query);
    return index.get(products).flatMap(({product,names}) => {
      let rank = 3, matched = '';
      for (const {name,key} of names) {
        const score = key === needle ? 0 : key.startsWith(needle) ? 1 : key.includes(needle) ? 2 : 3;
        if (score < rank) { rank = score; matched = name; }
      }
      return rank < 3 ? [{product,matched,rank}] : [];
    }).sort((a,b) => a.rank - b.rank);
  }

  // Each screen owns its validation and draft. Choosing a suggestion goes
  // through the same input/change handlers as entering the canonical name.
  function attach(input, products, display) {
    const id = 'product-results-' + (++nextId);
    const list = document.createElement('div');
    list.id = id;
    list.className = 'product-results';
    list.setAttribute('role','listbox');
    input.type = 'search';
    input.autocomplete = 'off';
    input.spellcheck = false;
    input.setAttribute('role','combobox');
    input.setAttribute('aria-autocomplete','list');
    input.setAttribute('aria-expanded','false');
    I18n.bind(input,'placeholder','查品名或别名','Search name or alias');
    let results = [], active = -1, listeners, choosing = false;

    function close() {
      listeners?.abort();
      listeners = null;
      list.remove();
      input.setAttribute('aria-expanded','false');
      input.removeAttribute('aria-controls');
      input.removeAttribute('aria-activedescendant');
    }
    function place() {
      if (!input.isConnected) return close();
      const rect = input.getBoundingClientRect(), viewport = window.visualViewport;
      const top = viewport?.offsetTop || 0, left = viewport?.offsetLeft || 0;
      const bottom = top + (viewport?.height || innerHeight);
      const width = viewport?.width || document.documentElement.clientWidth;
      const w = Math.min(width-20,Math.max(rect.width,285));
      const below = bottom-rect.bottom-6, above = rect.top-top-6;
      const up = below < 160 && above > below;
      list.style.width = w+'px';
      list.style.maxHeight = Math.max(48,Math.min(246,(up ? above : below)-6))+'px';
      list.style.left = Math.max(left+10,Math.min(rect.left,left+width-w-10))+'px';
      list.style.top = (up ? rect.top-list.offsetHeight-4 : rect.bottom+4)+'px';
    }
    function choose(i) {
      const product = results[i]?.product;
      if (!product) return;
      choosing = true;
      input.value = display(product);
      input.dispatchEvent(new Event('input',{bubbles:true}));
      input.dispatchEvent(new Event('change',{bubbles:true}));
      choosing = false;
      close();
    }
    function open() {
      if (choosing || document.activeElement !== input) return;
      if (!listeners) {
        listeners = new AbortController();
        const {signal} = listeners;
        document.body.append(list);
        input.setAttribute('aria-controls',id);
        input.setAttribute('aria-expanded','true');
        window.addEventListener('resize',place,{signal});
        window.addEventListener('scroll',place,{signal,capture:true});
        window.visualViewport?.addEventListener('resize',place,{signal});
        window.visualViewport?.addEventListener('scroll',place,{signal});
        document.addEventListener('pointerdown',e=>{
          if (e.target !== input && !list.contains(e.target)) close();
        },{signal,capture:true});
        window.addEventListener('hashchange',close,{signal});
      }
      list.setAttribute('aria-label',I18n.t('商品','Items'));
      active = -1;
      input.removeAttribute('aria-activedescendant');
      results = matches(products,input.value);
      list.replaceChildren();
      if (!results.length) {
        const empty = document.createElement('div');
        empty.setAttribute('role','status');
        empty.textContent = I18n.t('没有匹配的商品','No matching items');
        list.append(empty);
      }
      appendResults(32);
      list.scrollTop = 0;
      place();
    }
    // A large catalog should not construct hundreds of nodes on every keystroke.
    function appendResults(limit) {
      for (let i=list.childElementCount;i<Math.min(limit,results.length);i++) {
        const {product,matched} = results[i];
        const option = document.createElement('div');
        option.id = id+'-'+i;
        option.setAttribute('role','option');
        option.setAttribute('aria-selected','false');
        option.setAttribute('aria-posinset',String(i+1));
        option.setAttribute('aria-setsize',String(results.length));
        const title = I18n.product(product);
        option.textContent = title;
        const other = [...new Set([matched,product.name,product.english_name])].filter(n=>n && n!==title);
        if (other.length) {
          const small = document.createElement('small');
          small.textContent = other.join(' · ');
          option.append(small);
        }
        option.onclick = ()=>choose(i);
        list.append(option);
      }
    }
    list.addEventListener('scroll',()=>{
      if (list.scrollHeight-list.scrollTop-list.clientHeight<100) appendResults(list.childElementCount+32);
    });
    list.addEventListener('mousedown',e=>e.preventDefault());
    input.addEventListener('focus',open);
    input.addEventListener('click',()=>{ if (!listeners) open(); });
    input.addEventListener('input',open);
    input.addEventListener('blur',close);
    input.addEventListener('keydown',event=>{
      if (event.isComposing || event.keyCode===229) return;
      if (event.key==='Escape' && listeners) { event.preventDefault(); close(); return; }
      if (event.key==='Enter' && listeners) {
        event.preventDefault();
        if (active>=0 || results.length===1) choose(Math.max(active,0));
        else close();
        return;
      }
      if (!['ArrowDown','ArrowUp'].includes(event.key)) return;
      event.preventDefault();
      if (!listeners) open();
      if (!results.length) return;
      list.children[active]?.setAttribute('aria-selected','false');
      active = event.key==='ArrowDown' ? (active+1)%results.length :
        active<=0 ? results.length-1 : active-1;
      if (active>=list.childElementCount) appendResults(active+32);
      const option = list.children[active];
      option.setAttribute('aria-selected','true');
      input.setAttribute('aria-activedescendant',option.id);
      option.scrollIntoView({block:'nearest'});
    });
  }
  globalThis.ProductSearch = {attach};
})();
