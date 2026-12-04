'use strict';
const Decimal = require('decimal.js');
const {createHash} = require('node:crypto');

// Preserve the old shop's per-weight warning and acknowledgement format.
// The paper book also checks the inclusive 20% boundary and counted items.
function discrepancy(item,actual,shop={}) {
  const weight = unit => unit==='kg' || unit==='g';
  const comparableWeight = weight(item.ordered_unit) && weight(actual.unit);
  if (!comparableWeight && item.ordered_unit!==actual.unit) return null;
  const normalize = (value,unit) => new Decimal(value).div(unit==='g' ? 1000 : 1);
  const ordered = normalize(item.ordered_quantity,item.ordered_unit);
  const supplied = normalize(actual.quantity,actual.unit);
  const limit = new Decimal(comparableWeight ?
    (ordered.lt('0.5') ? shop.small_weight_percent : shop.large_weight_percent) ?? 20 : 20);
  const delta = supplied.minus(ordered).abs().mul(100);
  if (delta.lt(ordered.mul(20)) && delta.lte(ordered.mul(limit))) return null;
  return {
    key:JSON.stringify([ordered.toString(),supplied.toString(),limit.toString()]),
    less:supplied.lt(ordered),
    percent:delta.div(ordered).toDecimalPlaces(2,Decimal.ROUND_UP).toString()
  };
}

function discrepancyKey(item,actual,shop) {
  return discrepancy(item,actual,shop)?.key ?? null;
}

function confirmSupply(item,actual,shop,change) {
  const warning = discrepancy(item,actual,shop);
  if (!warning) return null;
  const token = createHash('sha256').update(JSON.stringify([
    change.orderId,change.lineId,change.version,change.taskVersion,warning.key,
    item.ordered_unit,actual.quantity,actual.unit,actual.price
  ])).digest('hex');
  if (change.acknowledge!==true || change.token!==token) {
    const ordered = new Decimal(item.ordered_quantity).toString()+' '+item.ordered_unit;
    const supplied = actual.quantity+' '+actual.unit;
    const percent = warning.percent+'%';
    const message = '订购 '+ordered+'，实供 '+supplied+'，'+(warning.less?'少':'多')+percent+'。确认保存？';
    const messageEn = 'Ordered '+ordered+', supplied '+supplied+' ('+percent+(warning.less?' less':' more')+'). Save?';
    throw Object.assign(Error(message),{statusCode:422,code:'discrepancy_required',token,messageEn});
  }
  return warning.key;
}

module.exports={discrepancyKey,confirmSupply};
