const test = require('node:test');
const assert = require('node:assert/strict');
const englishLedgerError = require('../i18n-errors.js');

test('known validation and storage errors keep their specific actions', () => {
  assert.equal(englishLedgerError('请填写餐馆名'), 'Enter a restaurant name.');
  assert.equal(englishLedgerError('请填写餐馆名。'), 'Enter a restaurant name.');
  assert.match(englishLedgerError(new Error('这条资料已变化，请重新读取。')), /Reload the latest version/);
  assert.match(englishLedgerError('保存失败，请检查浏览器存储空间及权限。'), /storage space and permissions/);
});

test('dynamic errors keep the literal product name and use the display unit labels', () => {
  const unit = value => ({'包': 'pack', '箱': 'box'})[value] || value;
  assert.equal(englishLedgerError('菜心 Choy Sum可选单位：kg、包', unit), 'Choose a unit for 菜心 Choy Sum (kg, pack).');
  assert.equal(englishLedgerError('以「箱」计数的商品须填整数。', unit), 'Enter a whole-number quantity (box).');
});

test('English errors pass through and an unrecognized Chinese message gets an English fallback', () => {
  assert.equal(englishLedgerError('Network request failed.'), 'Network request failed.');
  assert.equal(englishLedgerError('未知错误，附带原始店铺资料。'), englishLedgerError(null));
  assert.equal(englishLedgerError('constructor'), 'constructor');
});
