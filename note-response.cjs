'use strict';
const {createHash} = require('node:crypto');
const {total} = require('./fulfillment.js');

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

function kindOf({orders,official,cloud}) {
  if (official) return 'official';
  const lines = orders.flatMap(order=>order.lines);
  return cloud || !lines.length || total(lines)===null ? 'draft' : 'delivery';
}

function documentBytes(source) {
  return source.official?.bytes || require('./note-pdf.cjs').renderNote(source);
}

async function combine(sources) {
  if (sources.length===1) return documentBytes(sources[0]);
  const {PDFDocument}=require('pdf-lib');
  const output=await PDFDocument.create();
  for (const source of sources) {
    const doc=await PDFDocument.load(await documentBytes(source));
    if (!doc.getPageCount()) throw Error('Empty delivery note');
    for (const page of await output.copyPages(doc,doc.getPageIndices())) output.addPage(page);
  }
  return Buffer.from(await output.save());
}

async function hydrateDrafts(tx,sources,lang) {
  const drafts=sources.filter(source=>!source.official);
  if (!drafts.length) return sources;
  const shopName=(await tx.query('SELECT name FROM shop WHERE id=1')).rows[0]?.name || '';
  for (const draft of drafts) draft.shopName=shopName;
  if (lang==='en') {
    const names=new Map((await tx.query('SELECT id,english_name FROM products')).rows.map(p=>[p.id,p.english_name]));
    for (const draft of drafts) for (const line of draft.orders[0].lines) line.english_name=names.get(line.productId);
  }
  return sources;
}

function noteVersion(sources) {
  // PDF creation timestamps vary. Compare the ordered source snapshots instead.
  const hash=createHash('sha256');
  for (const source of sources) {
    const digest=source.official?.digest || createHash('sha256')
      .update(source.official?.bytes || JSON.stringify(source)).digest('hex');
    hash.update(digest);
  }
  return hash.digest('hex');
}

async function sendNote(response,sources,url) {
  const first=sources[0].orders[0];
  const last=sources.at(-1).orders[0];
  const kinds=new Set(sources.map(kindOf));
  const kind=kinds.size===1 ? kindOf(sources[0]) : 'mixed';
  const version=noteVersion(sources);
  if (new URL(url,'http://localhost').searchParams.get('check')==='1') {
    response.writeHead(204,{'X-Note-Version':version,'Cache-Control':'private, no-store'});
    return response.end();
  }
  const bytes=await combine(sources);
  const dates=sources.length===1 ? first.date : first.date+'_'+last.date;
  const label=sources.length===1 ? sources[0].official?.number || kind : kind;
  const name=[dates,last.restaurant,label].join('-').replace(/[\\/:*?"<>|\x00-\x1f]/g,'-')+'.pdf';
  response.writeHead(200,{
    'Content-Type':'application/pdf',
    'Content-Disposition':"inline; filename=delivery.pdf; filename*=UTF-8''"+encodeURIComponent(name),
    'Content-Length':bytes.length,
    'X-Note-Kind':kind,
    'X-Note-Version':version,
    'X-Note-Name':encodeURIComponent(name),
    'Cache-Control':'private, no-store',
    'X-Content-Type-Options':'nosniff',
    'Cross-Origin-Resource-Policy':'same-origin'
  });
  response.end(bytes);
}
module.exports={parameters,selectSources,sendNote,hydrateDrafts,noteVersion};
