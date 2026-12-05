const PaperDates=(()=>{
  'use strict';
  const t=(zh,en)=>I18n.t(zh,en);
  const pad=n=>String(n).padStart(2,'0');
  const date=s=>new Date(s+'T12:00:00Z');
  function format(day,options={day:'numeric',month:'short',year:'numeric'}) {
    return date(day).toLocaleDateString(t('zh-CN','en-GB'),{...options,timeZone:'UTC'});
  }
  const monthName=month=>format(month+'-01',{month:'long',year:'numeric'});
  function el(tag,cls,text) {
    const node=document.createElement(tag);
    node.className=cls;
    if(typeof text==='function') I18n.bind(node,'textContent',text);
    else if(text!==undefined) node.textContent=text;
    return node;
  }
  function btn(cls,text,run) {
    const b=el('button',cls,text);
    b.type='button';
    b.onclick=run;
    return b;
  }
  function shift(month,offset) {
    const d=date(month+'-01');
    d.setUTCMonth(d.getUTCMonth()+offset);
    return d.toISOString().slice(0,7);
  }
  // A restricted calendar skips months with no orders. Selection lives outside
  // the displayed month so a combined PDF can span any number of months.
  function calendar({start,available,selected,pick,marks=new Map()}) {
    const months=available ? [...new Set([...available].map(d=>d.slice(0,7)))].sort() : null;
    let month=start.slice(0,7);
    if(months && !months.includes(month)) month=months.at(-1);
    const root=el('section','paper-calendar');
    const nav=el('div','month-nav'),grid=el('div','month-grid');
    const move=step=>months ? months[months.indexOf(month)+step] : shift(month,step);
    const prev=btn('turn-month','‹',()=>show(move(-1)));
    const next=btn('turn-month','›',()=>show(move(1)));
    I18n.bind(prev,'aria-label','上个月','Previous month');
    I18n.bind(next,'aria-label','下个月','Next month');
    const title=el('div','month-name');
    const caption=el('strong','',()=>monthName(month));
    const jump=el('select','month-jump');
    I18n.bind(jump,'aria-label','跳到月份','Jump to month');
    jump.onchange=()=>show(jump.value);
    title.append(caption,jump);
    nav.append(prev,title,next);
    root.append(nav,grid);
    function show(value,focus) {
      if(!value)return;
      month=value;
      prev.disabled=!move(-1);
      next.disabled=!move(1);
      const choices=months || Array.from({length:121},(_,i)=>shift(month,i-60));
      jump.replaceChildren(...choices.map(key=>{
        const option=el('option','',()=>monthName(key));
        option.value=key;
        return option;
      }));
      jump.value=month;
      I18n.refresh(caption);
      grid.replaceChildren();
      for(let i=0;i<7;i++) grid.append(el('span','weekday',()=>t('一二三四五六日'[i],['Mo','Tu','We','Th','Fr','Sa','Su'][i])));
      const first=date(month+'-01');
      const length=date(shift(month,1)+'-01').getTime()-first.getTime();
      const today=Ledger.today();
      for(let n=1;n<=length/86400000;n++){
        const key=month+'-'+pad(n);
        const b=btn('calendar-day',String(n),()=>{pick(key);refresh();});
        b.dataset.day=key;
        if(n===1)b.style.gridColumn=String((first.getUTCDay()+6)%7+1);
        b.disabled=!!available && !available.has(key);
        if(key===today)b.setAttribute('aria-current','date');
        if(marks.has(key))b.classList.add('has-orders');
        I18n.bind(b,'aria-label',()=>format(key)+(marks.has(key)?t('，有订单',', orders available'):''));
        grid.append(b);
      }
      refresh();
      if(focus) grid.querySelector('[data-day="'+focus+'"]:enabled')?.focus();
    }
    function refresh(){
      for(const b of grid.querySelectorAll('button')) b.setAttribute('aria-pressed',String(selected(b.dataset.day)));
    }
    grid.onkeydown=e=>{
      const offset={ArrowLeft:-1,ArrowRight:1,ArrowUp:-7,ArrowDown:7}[e.key];
      if(!offset || !e.target.dataset.day)return;
      e.preventDefault();
      const d=date(e.target.dataset.day);
      d.setUTCDate(d.getUTCDate()+offset);
      let key=d.toISOString().slice(0,10);
      if(available && !available.has(key)){
        const keys=[...available].sort();
        key=offset>0?keys.find(k=>k>=key):keys.reverse().find(k=>k<=key);
      }
      if(key)show(key.slice(0,7),key);
    };
    show(month);
    return {root,refresh,show};
  }

  function open(value,choose,history=false){
    const box=el('dialog','date-dialog');
    const head=el('div','date-head');
    const heading=el('h2','',history?t('历史订单','Order history'):t('送货日期','Delivery date'));
    const close=btn('date-close','×',()=>box.close());
    close.setAttribute('aria-label',t('关闭','Close'));
    box.setAttribute('aria-label',heading.textContent);
    head.append(heading,close);
    const panel=el('div','date-panel');
    const foot=el('div','date-foot');
    box.append(head,panel,foot);
    const pick=key=>{box.close();choose(key);};
    const current=value || Ledger.today();
    const settings={start:current,selected:key=>key===current,pick};
    if(!history){
      panel.append(calendar(settings).root);
      foot.append(btn('stamp',t('今天','Today'),()=>pick(Ledger.today())));
      const tomorrow=date(Ledger.today());
      tomorrow.setUTCDate(tomorrow.getUTCDate()+1);
      foot.append(btn('quiet',t('明天','Tomorrow'),()=>pick(tomorrow.toISOString().slice(0,10))));
    } else {
      panel.textContent=t('正在读取…','Loading…');
      fetch('/api/history',{cache:'no-store'}).then(async r=>{
        if(!r.ok)throw Error();
        const days=await r.json();
        if(!box.open)return;
        if(!days.length){panel.textContent=t('还没有订单','No orders yet');return;}
        const marks=new Map(days.map(row=>[row.day,row.count]));
        const cal=calendar({...settings,available:new Set(marks.keys()),marks});
        panel.replaceChildren(cal.root);
        const recent=el('div','recent-days');
        recent.append(el('h3','',t('最近送货','Recent deliveries')));
        for(const {day,count} of days.slice(0,3)){
          const b=btn('recent-day',format(day),()=>pick(day));
          b.append(el('small','',t(count+' 单',count+(count===1?' order':' orders'))+'  ›'));
          recent.append(b);
        }
        foot.append(recent);
      }).catch(()=>{panel.textContent=t('无法读取订单，请重试。','Cannot load orders. Try again.');});
    }
    box.onclose=()=>box.remove();
    box.onclick=e=>{if(e.target===box){const r=box.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)box.close();}};
    document.body.append(box);
    box.showModal();
    panel.querySelector('[aria-pressed=true]:enabled')?.focus({preventScroll:true});
  }
  function decorate(button,get,short=false){
    button.setAttribute('aria-haspopup','dialog');
    button.append(el('i','calendar-icon'),el('span','',()=>get()?format(get(),
      short && get().slice(0,4)===Ledger.today().slice(0,4)?{day:'numeric',month:'short'}:undefined):t('选择日期','Choose date')));
    I18n.bind(button,'aria-label',()=>t('送货日期 ','Delivery date ')+(get()?format(get()):''));
  }
  function attach(input){
    const trigger=btn('date-trigger',undefined,()=>{
      if(input.disabled)return;
      open(input.value,key=>{
        input.value=key;
        I18n.refresh(trigger);
        input.dispatchEvent(new Event('input',{bubbles:true}));
        input.dispatchEvent(new Event('change',{bubbles:true}));
      });
    });
    decorate(trigger,()=>input.value);
    input.hidden=true;
    input.after(trigger);
    input.addEventListener('change',()=>I18n.refresh(trigger));
  }
  return {calendar,open,decorate,attach,format};
})();
