'use strict';

// Preserve ShopHelper d62d3ed documents.server.ts numbering, snapshot and audit
// format. The caller holds the same transaction advisory lock as ShopHelper 1.0.
const {randomUUID}=require('node:crypto');
const {listOrders}=require('./legacy-read.cjs');
const {selectSources,hydrateDrafts,noteVersion}=require('./note-response.cjs');
const {renderNote}=require('./note-pdf.cjs');
const {readOriginal,storePdf}=require('./stored-pdf.cjs');
const {deliver,total,finalTotals}=require('./fulfillment.js');
const {discrepancyKey}=require('./supply-warning.cjs');

function fail(message,messageEn,statusCode=422,code='not_ready') {
  throw Object.assign(Error(message),{statusCode,code,messageEn});
}

function snapshotItems(lines,rows,shop) {
  if (!lines.length || lines.length>200 || rows.length!==lines.length)
    fail('请核对订单商品。','Check the order items.');
  const items=new Map(rows.map(row=>[row.id,row]));
  return lines.map(line=>{
    const row=items.get(line.id);
    const reject=(zh,en)=>fail(line.name+' · '+zh,line.name+' · '+en);
    if (!row || row.state!==(line.unavailable?'unavailable':'picked') || row.unavailable!==line.unavailable)
      reject('请先完成配货','Finish picking first.');
    const label={name:line.name,productId:line.productId,billingUnit:line.billingUnit,
      ...(row.english_name ? {nameEnglish:row.english_name} : {})};
    if (line.unavailable) return {...label,unavailable:true,quantity:'0',unit:line.billingUnit,
      price:line.priceSnapshot,amount:'0.00'};
    if (!line.actual) reject('请确认实供和价格','Confirm the delivered quantity and price.');
    let expected;
    try { expected=deliver(line,{action:'deliver',...line.actual}).actual; }
    catch { reject('请核对实供和价格','Check the delivered quantity and price.'); }
    if (expected.amount!==line.actual.amount)
      reject('金额已变化，请重新保存实供','Save the delivered quantity again to update the amount.');
    const ack=discrepancyKey(row,expected,shop);
    if (ack && ack!==row.discrepancy_ack)
      reject('请重新保存实供并确认差异','Save the delivered quantity again and confirm the difference.');
    return {...label,unavailable:false,...expected};
  });
}

async function supersede(tx,old,revision) {
  // Mark a separate copy. Keep the exact original, including its language.
  const {PDFDocument,rgb}=require('pdf-lib');
  const {bytes}=await readOriginal(old);
  const pdf=await PDFDocument.load(bytes);
  for (const page of pdf.getPages()) {
    page.drawText('SUPERSEDED  /  Replaced by revision '+revision,
      {x:36,y:page.getHeight()-22,size:12,color:rgb(.65,.12,.08)});
  }
  const copy=await storePdf(tx,Buffer.from(await pdf.save()));
  await tx.query('UPDATE documents SET superseded_at=now(),superseded_pdf=$1,superseded_asset_id=$2 WHERE id=$3',
    [copy.bytes,copy.assetId,old.id]);
}

async function finalize(tx,user,body) {
  if (!user?.id || user.active===false || !(['owner','admin'].includes(user.role) ||
      (user.role==='staff' && user.can_finalize===true)))
    fail('此账号不能定稿。','This account cannot finalize notes.',403,'forbidden');
  const {id,day,lang,version,finalChecked}=body || {};
  if (typeof id!=='string' || !id || id.length>100 || typeof day!=='string' ||
      !/^\d{4}-\d{2}-\d{2}$/.test(day) || !['zh','en'].includes(lang) ||
      typeof version!=='string' || !/^[a-f0-9]{64}$/.test(version) || finalChecked!==true)
    fail('请核对预览并确认定稿。','Review the preview and confirm finalization.',400,'invalid_confirmation');
  const locked=(await tx.query(`SELECT finalized_document_id FROM orders
    WHERE id=$1 AND deleted_at IS NULL FOR UPDATE`,[id])).rows[0];
  if (!locked) fail('找不到订单。','Order not found.',404,'missing');
  if (locked.finalized_document_id)
    fail('已定稿，请重新打开查看原件。','Already finalized. Reopen the original.',409,'already_final');
  const orders=await listOrders(tx.query,[id]);
  const sources=await hydrateDrafts(tx,selectSources([{day,id}],()=>orders,true,lang),lang);
  if (noteVersion(sources)!==version)
    fail('单据已更新，请重新打开核对。','The note changed. Reopen and review it.',409,'conflict');
  const source=sources[0],order=source.orders[0];
  const shop=(await tx.query('SELECT small_weight_percent,large_weight_percent FROM shop WHERE id=1')).rows[0];
  const {rows}=await tx.query(`SELECT i.id,i.ordered_quantity,i.ordered_unit,i.unavailable,i.discrepancy_ack,
    p.english_name,t.state FROM order_items i JOIN products p ON p.id=i.product_id
    JOIN picking_tasks t ON t.order_item_id=i.id WHERE i.order_id=$1`,[id]);
  const items=snapshotItems(order.lines,rows,shop);
  const subtotal=total(order.lines);
  const previous=(await tx.query(`SELECT d.id,d.revision,d.number,d.pdf,d.pdf_sha256,d.pdf_asset_id,a.mime,a.size,a.parts
    FROM documents d LEFT JOIN file_assets a ON a.id=d.pdf_asset_id
    WHERE d.order_id=$1 ORDER BY d.revision DESC LIMIT 1`,[id])).rows[0];
  const revision=(previous?.revision || 0)+1;
  const seq=(await tx.query("SELECT nextval('delivery_document_no')::text AS seq")).rows[0].seq;
  const number='DO-'+day.replaceAll('-','')+'-'+seq.padStart(6,'0');
  const snapshot={shopName:source.shopName,restaurantName:order.restaurant,date:day,number,revision,draft:false,
    createdAt:new Date().toISOString(),issues:[],items,subtotal,...finalTotals(subtotal)};
  const stored=await storePdf(tx,await renderNote({...source,number,revision}));
  const documentId=randomUUID();
  await tx.query(`INSERT INTO documents(id,order_id,number,revision,sequence_no,snapshot,pdf,pdf_sha256,created_by,pdf_asset_id)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
    [documentId,id,number,revision,seq,JSON.stringify(snapshot),stored.bytes,stored.digest,user.id,stored.assetId]);
  if (previous) await supersede(tx,previous,revision);
  await tx.query('UPDATE orders SET finalized_document_id=$1,version=version+1 WHERE id=$2',[documentId,id]);
  await tx.query(`INSERT INTO change_records(id,actor_id,action,entity_id,details)
    VALUES($1,$2,'finalizeOrder',$3,$4)`,[randomUUID(),user.id,id,JSON.stringify({number,revision,lang})]);
  return {id:documentId,number,revision};
}

module.exports={finalize};
