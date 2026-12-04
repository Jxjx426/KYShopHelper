(() => {
  'use strict';
  const nativeFetch=window.fetch.bind(window);
  let account;
  const language=()=>I18n.lang==='en';
  const text=(zh,en)=>language()?en:zh;
  function element(tag,zh,en) {
    const node=document.createElement(tag);
    if (zh) I18n.bind(node,'textContent',zh,en);
    return node;
  }
  async function submit(path,data) {
    return nativeFetch(path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
  }
  function changedAccount() {
    try { localStorage.setItem('shophelper.accountChange',String(Date.now())); } catch {}
    location.reload();
  }
  window.addEventListener('storage',event=>{
    if (event.key==='shophelper.accountChange') location.reload();
  });
  function login() {
    if (document.getElementById('shop-login')) return;
    const box=element('dialog');
    box.id='shop-login';
    box.className='delivery';
    box.oncancel=event=>event.preventDefault();
    const form=element('form');
    form.className='settings-editor';
    const field=(zh,en,type,name)=>{
      const label=element('label');
      label.className='field';
      const input=element('input');
      input.type=type;
      input.name=name;
      input.autocomplete=name;
      input.required=true;
      label.append(element('span',zh,en),input);
      form.append(label);
      return input;
    };
    const username=field('旧店账号','Shop username','text','username');
    const password=field('密码','Password','password','current-password');
    const error=element('p');
    error.setAttribute('role','alert');
    const send=element('button','登录正式单簿','Sign in');
    send.className='primary';
    form.append(error,send);
    form.onsubmit=async event=>{
      event.preventDefault();
      send.disabled=true;
      try {
        const response=await submit('/api/login',{username:username.value,password:password.value});
        if (response.ok) return changedAccount();
        error.textContent=response.status===401 ? text('账号或密码不正确。','Check your username and password.') :
          response.status===429 ? text('请稍后再试。','Try again later.') : text('旧店暂时无法连接。','Shop unavailable.');
      } catch { error.textContent=text('连接失败。','Connection failed.'); }
      finally { send.disabled=false; }
    };
    box.append(element('h2','正式单簿','Live shop'),form);
    document.body.append(box);
    box.showModal();
  }
  window.fetch=async (input,options={})=>{
    const url=new URL(typeof input==='string'?input:input.url,location.href);
    if (url.origin!==location.origin || !url.pathname.startsWith('/api/')) return nativeFetch(input,options);
    if (account?.cloud && options.method==='POST') {
      const headers=new Headers(options.headers);
      headers.set('X-Shop-User',account.id);
      options={...options,headers};
    }
    const response=await nativeFetch(input,options);
    if (response.status===401 && account?.cloud) login();
    return response;
  };
  async function start() {
    if (location.protocol==='file:') return {cloud:false,role:'owner'};
    const response=await nativeFetch('/api/role',{cache:'no-store'});
    if (response.status===401) { login(); return null; }
    if (!response.ok) throw Error();
    account=await response.json();
    if (account.cloud || account.livePort) {
      const bar=element('div');
      bar.className='book-source';
      bar.append(account.cloud ? element('strong','正式账本','Live shop') : element('strong','本机试单','Local trials'));
      const link=account.cloud ? element('a','打开本机','Local book') : element('a','进入正式账本','Open live shop');
      link.href='http://127.0.0.1:'+(account.cloud?account.localPort:account.livePort)+'/';
      if (account.localPort || account.livePort) bar.append(link);
      if (account.cloud) {
        const logout=element('button','退出','Sign out');
        logout.className='settings-link';
        logout.onclick=async()=>{
          try {
            const response=await submit('/api/logout',{});
            if (!response.ok) throw Error();
            changedAccount();
          } catch { document.getElementById('notice').textContent=text('退出失败，请重试。','Sign out failed. Retry.'); }
        };
        bar.append(logout);
      }
      document.querySelector('.masthead').after(bar);
    }
    return account;
  }
  window.ShopAccess={ready:start().catch(()=>{
    document.getElementById('notice').textContent=text('无法读取账本，请刷新。','Cannot open the book. Refresh to retry.');
    return null;
  })};
})();
