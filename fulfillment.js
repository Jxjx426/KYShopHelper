'use strict';

// ShopHelper d62d3ed domain.ts rounds each converted line half up before summing.
function scaled(value, places, digits) {
  const [whole, fraction = '', ...extra] = String(value).split('.');
  if (extra.length || !/^\d+$/.test(whole) || whole.length > digits ||
      !/^\d*$/.test(fraction) || fraction.length > places) throw Error('invalid_amount');
  return BigInt(whole + fraction.padEnd(places,'0'));
}

function money(cents) {
  return String(cents / 100n) + '.' + String(cents % 100n).padStart(2,'0');
}

function deliver(line, change) {
  if (change.action === 'reset') return {...line,picked:false,actual:null,unavailable:false};
  if (change.action === 'missing') return {...line,picked:true,actual:null,unavailable:true};
  if (change.action !== 'deliver') throw Error('invalid_amount');
  const billing = line.billingUnit || line.unit;
  const unit = change.unit;
  const weight = ['kg','g'].includes(billing);
  if (weight ? !['kg','g'].includes(unit) : unit !== billing) throw Error('invalid_amount');
  const quantity = scaled(change.quantity,3,8);
  if (!quantity || (!weight && quantity % 1000n)) throw Error('invalid_amount');
  const price = scaled(change.price,2,7);
  let numerator = quantity * price;
  let divisor = 1000n;
  if (unit === 'g' && billing === 'kg') divisor *= 1000n;
  if (unit === 'kg' && billing === 'g') numerator *= 1000n;
  const cents = (numerator + divisor / 2n) / divisor;
  if (cents > 99999999999999n) throw Error('invalid_amount');
  return {...line,picked:true,unavailable:false,actual:{
    quantity:String(change.quantity),unit,price:money(price),amount:money(cents)
  }};
}

function total(lines) {
  let cents = 0n;
  for (const line of lines) {
    if (line.unavailable) continue;
    if (!line.actual) return null;
    cents += scaled(line.actual.amount,2,12);
  }
  return money(cents);
}
// The original shop rounds the subtotal to the nearest RM 0.10 (billing.ts, d62d3ed).
function finalTotals(subtotal) {
  const cents = scaled(subtotal,2,24);
  const rounded = (cents + 5n) / 10n * 10n;
  const adjustment = rounded - cents;
  return {total:money(rounded), rounding:adjustment < 0n ? '-' + money(-adjustment) : money(adjustment)};
}
const Fulfillment = {deliver,total,finalTotals};
if (typeof module !== 'undefined') module.exports = Fulfillment;
