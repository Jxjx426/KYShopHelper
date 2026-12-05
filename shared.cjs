'use strict';
const {mkdirSync} = require('node:fs');
const path = require('node:path');
const {deliver} = require('./fulfillment.js');
const {confirmSupply} = require('./supply-warning.cjs');
const {decodeOrder} = require('./ledger.js');

function problem(message,statusCode=400) {
  return Object.assign(Error(message),{statusCode});
}

function openBook(directory) {
  mkdirSync(directory,{recursive:true});
  const {DatabaseSync} = require('node:sqlite');
  const db = new DatabaseSync(path.join(directory,'orders.sqlite'));
  db.exec('PRAGMA busy_timeout=3000; CREATE TABLE IF NOT EXISTS orders(id TEXT PRIMARY KEY, day TEXT NOT NULL, body TEXT NOT NULL)');
  const find = db.prepare('SELECT body FROM orders WHERE id=?');
  const insert = db.prepare('INSERT INTO orders VALUES(?,?,?)');
  const update = db.prepare('UPDATE orders SET body=? WHERE id=?');
  function list(day) {
    return db.prepare('SELECT body FROM orders WHERE day=? ORDER BY rowid DESC').all(day).map(row=>JSON.parse(row.body));
  }
  function write(change) {
    let savedLine;
    db.exec('BEGIN IMMEDIATE');
    try {
      if (change.action === 'import') {
        const input = change.order;
        let order;
        try { order = decodeOrder(JSON.stringify(input),input.id); }
        catch { throw problem('invalid_order'); }
        const existing = find.get(order.id);
        if (!existing) {
          for (const line of order.lines) {
            line.version = 0;
            line.actual = null;
            line.unavailable = false;
          }
          insert.run(order.id,order.date,JSON.stringify(order));
        } else {
          const previous = JSON.parse(existing.body);
          if (previous.restaurant !== order.restaurant || previous.date !== order.date ||
              previous.lines.length !== order.lines.length || previous.lines.some((line,i)=>{
                const other = order.lines[i];
                return line.id !== other.id || line.name !== other.name || line.quantity !== other.quantity || line.unit !== other.unit;
              })) throw problem('conflict',409);
        }
      } else {
        const saved = find.get(change.orderId);
        if (!saved) throw problem('conflict',409);
        const order = JSON.parse(saved.body);
        const index = order.lines.findIndex(item=>item.id===change.lineId);
        const line = order.lines[index];
        if (!line || change.version !== line.version) throw problem('conflict',409);
        let next;
        if (change.action==='pick') {
          if (typeof change.picked!=='boolean' || line.unavailable || (!change.picked && line.actual)) throw problem('conflict',409);
          next={...line,picked:change.picked};
        } else {
          if (change.action==='deliver' && (!line.picked || line.unavailable)) throw problem('pick_required',409);
          try { next=deliver(line,change); }
          catch { throw problem('invalid_amount'); }
          if (change.action==='deliver') {
            confirmSupply({ordered_quantity:line.quantity,ordered_unit:line.unit},next.actual,{},change);
          }
        }
        order.lines[index]={...next,version:line.version+1};
        savedLine=order.lines[index];
        update.run(JSON.stringify(order),order.id);
      }
      db.exec('COMMIT');
      return savedLine ? {saved:true,line:savedLine} : {saved:true};
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }
  function history() {
    return db.prepare('SELECT day,count(*) AS count FROM orders GROUP BY day ORDER BY day DESC').all();
  }
  function noteIndex() {
    return db.prepare(`SELECT min(id) AS id,day AS date,json_extract(body,'$.restaurant') AS restaurant
      FROM orders GROUP BY day,json_extract(body,'$.restaurant') ORDER BY day DESC,restaurant`).all();
  }
  return {list,write,history,noteIndex,close:()=>db.close()};
}
module.exports = {openBook};
