const test = require('node:test');
const assert = require('node:assert/strict');
const {parse} = require('../text-order.js');

function item(name, aliases, units, english_name = null, active = true) {
  return {id: name, name, aliases, english_name, active, units: units.map(orderUnit => ({orderUnit}))};
}
const shop = {products: [
  item('本地黄瓜', ['Timun', '黄瓜', 'Cucumber'], ['kg'], 'Cucumber'),
  item('日本黄瓜', ['日本timun','Japanese Cucumber'], ['kg', '粒'], 'Japanese Cucumber'),
  item('芥兰', ['Kale'], ['包'], 'Kale'),
  item('鸡蛋 B', ['Egg B'], ['箱']),
  item('鸡蛋豆腐', [], ['箱']),
  item('鸡蛋', [], ['粒']),
  item('B2', [], ['包']),
  item('小包菜', ['Gobis'], ['kg']),
  item('大包菜', ['Gobis'], ['粒']),
  item('停售菜', ['停售别名'], ['kg'], null, false)
], restaurants: [{id: 'r1', name: '测试茶室', aliases: ['Test Cafe']}]};

const fields = row => [row.name, row.quantity, row.unit, row.status];

test('nonempty source lines retain original numbering and spelling, including restaurant headers', () => {
  const source = '  TEST CAFE： \r\n\r\n１）日本timun 500g\n  2. 芥兰 — 3pkts  \r3、黄瓜 2 公斤';
  const result = parse(source, shop, 'r1');
  assert.deepEqual(result.map(r => [r.lineNumber, r.source]), [
    [1, '  TEST CAFE： '], [3, '１）日本timun 500g'], [4, '  2. 芥兰 — 3pkts  '], [5, '3、黄瓜 2 公斤']
  ]);
  assert.deepEqual(result.map(fields), [
    ['TEST CAFE', '', '', 'skip'], ['日本黄瓜', '0.5', 'kg', 'ready'], ['芥兰', '3', '包', 'ready'], ['本地黄瓜', '2', 'kg', 'ready']
  ]);
  assert.equal(parse('另一家茶室', shop, '测试茶室')[0].status, 'review');
  assert.equal(parse('Test Cafe', shop, 'r1')[0].status, 'skip');
  assert.equal(parse('1) Test Cafe', shop, 'r1')[0].status, 'review');
  assert.equal(parse('B2', shop, {name: 'B2', aliases: []})[0].status, 'review');
  assert.equal(parse('芥兰', shop, {name: '芥兰', aliases: []})[0].status, 'review');
});

test('literal names, product codes, explicit blank rows and damaged quantities remain distinct', () => {
  const result = parse('1) B2\n2) B2 -\n3) B2 - 4pkt\n4) 未收录商品 -\n5) 芥兰 - ?\n6) 芥兰 2. -\n7) 芥兰 1.\n8) 芥兰 0包\n9) B2 1.5pkt', shop);
  assert.deepEqual(result.map(r => r.status), ['review','skip','ready','skip','review','review','review','review','review']);
  assert.deepEqual(result[2], {lineNumber: 3, source: '3) B2 - 4pkt', name: 'B2', quantity: '4', unit: '包', status: 'ready'});
  assert.ok(result.filter((r, i) => i !== 2).every(r => r.quantity === ''));
});

test('English and mixed-language labels can resolve only one active product', () => {
  const result = parse('芥兰 Kale 2pack\n日本黄瓜 Japanese Cucumber 3pcs\n日本黄瓜 Cucumber 2kg\nGobis 1kg\n停售别名 5kg\nUnknown 3 box', shop);
  assert.deepEqual(result.slice(0, 2).map(fields), [['芥兰','2','包','ready'],['日本黄瓜','3','粒','ready']]);
  assert.ok(result.slice(2).every(r => r.status === 'review'));
  assert.deepEqual(fields(result[5]), ['Unknown', '3', '箱', 'review']);
});

test('only an unambiguous configured unit can fill a missing unit, and conversion must be exact', () => {
  const result = parse('Timun 5\n日本timun 5\n芥兰 5lb\nTimun 200gms\nTimun 0.5gm\n日本黄瓜 2biji\nTimun 100000000kg', shop);
  assert.deepEqual(result.map(fields), [
    ['本地黄瓜','5','kg','ready'], ['日本黄瓜','5','','review'], ['芥兰','5','','review'],
    ['本地黄瓜','0.2','kg','ready'], ['本地黄瓜','0.5','g','review'], ['日本黄瓜','2','粒','ready'], ['本地黄瓜','','kg','review']
  ]);
});

test('egg trays and cartons apply only to boxed eggs; count quantities must be whole', () => {
  const result = parse('(1) 鸡蛋 B - 2排\nEgg B 3盒\n鸡蛋豆腐 2盒\n鸡蛋 2排\n鸡蛋 B 1.5盒', shop);
  assert.deepEqual(result.map(fields), [
    ['鸡蛋 B','2','箱','ready'], ['鸡蛋 B','3','箱','ready'], ['鸡蛋豆腐','2','','review'],
    ['鸡蛋','2','','review'], ['鸡蛋 B','','箱','review']
  ]);
});

test('a source exceeding either limit is rejected as a whole', () => {
  assert.deepEqual(parse('', shop), []);
  assert.equal(parse(Array(200).fill('芥兰 1包').join('\n'), shop).length, 200);
  assert.throws(() => parse(Array(201).fill('A').join('\r\n'), shop), {code: 'text_limit'});
  assert.throws(() => parse('a'.repeat(20001), shop), {code: 'text_limit'});
});

test('separators, invalid quantities and numeric labels preserve literal fields for review', () => {
  const catalog = {products: [item('青菜', ['Green Coral'], ['kg'], 'Coral lettuce')]};
  const result = parse('Green Coral -2kg\nGreen Coralx1kg\nGreen Coral - 0kg\nGreen Coral 0.0001kg\nB12 2kg\n无名2号菜 3kg\nCoral lettuce 1kg\nGreen Coral 1.2.3kg\nGreen Coral 2,5kg', catalog);
  assert.deepEqual(result.map(row => [row.quantity, row.unit, row.status]), [
    ['2','kg','ready'], ['1','kg','ready'], ['','kg','review'], ['','kg','review'],
    ['2','kg','review'], ['3','kg','review'], ['1','kg','review'], ['2.3','kg','review'], ['5','kg','review']
  ]);
});
