'use strict';

const path = require('node:path');
const PDFDocument = require('pdfkit');
const {total, finalTotals} = require('./fulfillment.js');

// The embedded Noto font and A4 delivery table follow ShopHelper d62d3ed,
// src/lib/pdf.server.ts. The paper book can also preview partially picked orders.
const font = path.join(process.env.LAMBDA_TASK_ROOT || __dirname, 'assets', 'pdf-fonts', 'NotoSansCJKsc-Regular.otf');
const units = {包:'pack',箱:'box',粒:'pc',条:'piece',支:'stick'};
const ink = '#302921', muted = '#665c50', stamp = '#92391e', rule = '#d7caba';
const left = 39, right = 556, bottom = 781;
const widths = [158,78,86,94,101];

async function renderNote({orders,shopName,lang,cloud,number,revision}) {
  const first = orders[0];
  if (!first || orders.some(order => order.restaurant !== first.restaurant || order.date !== first.date)) {
    throw new Error('Choose orders for one restaurant and date.');
  }
  const lines = orders.flatMap(order => order.lines);
  const subtotal = lines.length ? total(lines) : null;
  if (number && (!cloud || subtotal===null || !revision)) throw Error('Incomplete official note');
  const draft = (cloud && !number) || subtotal === null;
  const totals = cloud && subtotal!==null ? finalTotals(subtotal) : null;
  const adjusted = totals && totals.rounding!=='0.00';
  const english = lang === 'en';
  const t = (zh,en) => english ? en : zh;
  const unit = value => english && Object.hasOwn(units,value) ? units[value] : value;
  const title = t('送货单','Delivery note');
  const issuer = shopName || t('鲜配助手','ShopHelper');
  const doc = new PDFDocument({
    size:'A4',margin:0,font,bufferPages:true,autoFirstPage:false,
    info:{Title:title + ' · ' + first.restaurant + ' · ' + first.date,Author:issuer}
  });
  const chunks = [];
  const finished = new Promise((resolve,reject) => {
    doc.on('data',chunk => chunks.push(chunk));
    doc.on('error',reject);
    doc.on('end',() => resolve(Buffer.concat(chunks)));
  });
  let y;
  function divider(position,color=rule) {
    doc.moveTo(left,position).lineTo(right,position).strokeColor(color).lineWidth(0.65).stroke();
  }
  function text(value,x,top,width,size,align='left',color=ink) {
    doc.fontSize(size).fillColor(color).text(value,x,top,{width,align});
    return doc.y;
  }
  function tableRow(values,header=false,reserve=0) {
    const size = header ? 9 : 10;
    const height = 14 + Math.max(...values.map((value,i) =>
      doc.fontSize(size).heightOfString(value,{width:widths[i]-14})));
    if (!header && y+height+reserve>bottom) newPage();
    if (header) doc.rect(left,y,right-left,height).fill('#f4ede0');
    let x = left;
    values.forEach((value,i) => {
      text(value,x+7,y+6,widths[i]-14,size,i ? 'right' : 'left',header ? muted : ink);
      x += widths[i];
    });
    y += height;
    divider(y);
  }
  function newPage() {
    doc.addPage();
    const issuerEnd = text(issuer,left,34,330,12);
    text(first.date,right-160,34,160,12,'right');
    y = issuerEnd+9;
    text(title,left,y,360,23);
    if (draft) {
      doc.rect(right-84,y+4,84,31).strokeColor(stamp).lineWidth(1).stroke();
      text(t('草稿','DRAFT'),right-84,y+8,84,13,'center',stamp);
    } else if (number) {
      text(number,right-240,y+4,240,14,'right',stamp);
      text(t('第 '+revision+' 版','Revision '+revision),right-240,y+24,240,9,'right',muted);
    }
    y = text(first.restaurant,left,y+48,right-left,15)+15;
    divider(y,ink);
    tableRow([t('商品','Item'),t('订购','Ordered'),t('实供','Delivered'),t('单价 (RM)','Rate (RM)'),t('金额 (RM)','Amount (RM)')],true);
  }
  newPage();
  for (const [index,line] of lines.entries()) {
    const actual = line.unavailable ? null : line.actual;
    const status = line.unavailable ? t('缺货','Out of stock') : t('待确认','Pending');
    const price = actual?.price ?? line.priceSnapshot;
    tableRow([
      english && line.english_name ? line.english_name : line.name,
      line.quantity+' '+unit(line.unit),
      actual ? actual.quantity+' '+unit(actual.unit) : status,
      price == null || line.unavailable ? '—' : price+' / '+unit(line.billingUnit || line.unit),
      actual?.amount ?? '—'
    ],false,index===lines.length-1 ? (adjusted ? 110 : 55) : 0);
  }
  y += 14;
  function amount(label,value,size) {
    text(label,left,y,320,size,'right');
    y = text(value,left+326,y,right-left-333,size,'right')+4;
  }
  if (subtotal === null) {
    text(t('实供或价格尚未确认，合计待定。','Total pending confirmation of quantities and prices.'),
      left,y,right-left,11,'right',stamp);
  } else {
    if (adjusted) {
      amount(t('小计','Subtotal'),subtotal,10);
      amount(t('舍入','Rounding'),totals.rounding,10);
    }
    amount(t('合计','Total'),'RM '+(totals?.total ?? subtotal),15);
  }
  const pages = doc.bufferedPageRange().count;
  for (let i=0;i<pages;i++) {
    doc.switchToPage(i);
    divider(797);
    text(first.date,left,803,140,9,'left',muted);
    text((i+1)+' / '+pages,right-100,803,100,9,'right',muted);
  }
  doc.end();
  return finished;
}

module.exports = {renderNote};
