'use strict';

const NoteSelection = (() => {
function invalid() {
  return Object.assign(Error('请选择同一家餐馆的有效订单，每次最多 93 天。'),{statusCode:400});
}

function parameters(url) {
  const query = new URL(url,'http://localhost').searchParams;
  let items=[{day:query.get('day'),id:query.get('id')}];
  if (query.has('items')) {
    try { items=JSON.parse(query.get('items')); }
    catch { throw invalid(); }
  }
  if (!Array.isArray(items) || !items.length || items.length>93) throw invalid();
  const days=new Set();
  for (const item of items) {
    const {day,id}=item || {};
    if (typeof day!=='string' || !/^\d{4}-\d{2}-\d{2}$/.test(day) ||
        !Number.isFinite(Date.parse(day)) || new Date(day).toISOString().slice(0,10)!==day ||
        typeof id!=='string' || !id.trim() || days.has(day)) throw invalid();
    days.add(day);
  }
  items.sort((a,b)=>a.day.localeCompare(b.day));
  return {items,lang:query.get('lang')==='en' ? 'en' : 'zh'};
}

function selectSources(items,list,cloud,lang) {
  let restaurant;
  return items.map(({day,id})=>{
    const rows=list(day);
    const first=rows.find(order=>order.id===id && order.date===day);
    if (!first) throw Object.assign(Error('找不到这张订单。'),{statusCode:404});
    const key=cloud ? first.restaurantId : first.restaurant;
    restaurant ??= key;
    if (!key || restaurant!==key) throw invalid();
    const orders=cloud ? [first] : rows.filter(order=>order.date===day && order.restaurant===key);
    return {orders,cloud,lang,shopName:''};
  });
}

return {parameters,selectSources};
})();
if (typeof module !== 'undefined') module.exports = NoteSelection;
