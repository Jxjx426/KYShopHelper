(() => {
  'use strict';

  const messages = {
    '资料过大': 'This entry is too large to save.',
    '资料格式无效': 'This entry has an invalid format.',
    '请从本机单簿打开': 'Open the ledger on this computer.',
    '操作无效': 'This action is unavailable.',
    '请使用 JSON 资料': 'The request must use JSON.',
    '缺少资料': 'The entry is missing.',
    '无法读写本机店铺资料': 'The local shop catalog could not be accessed.',
    '资料含未识别的字段，请检查来源版本': 'This entry contains fields from an unsupported version.',
    '资料编号无效': 'Invalid record ID.',
    '请输入 1 至 80 字的名称': 'Enter a name between 1 and 80 characters.',
    '版本或排序数值无效': 'Invalid version or sort order.',
    '价格请输入非负金额，最多两位小数': 'Enter a price of zero or more, with up to two decimal places.',
    '单位无效': 'Invalid unit.',
    '请设置商品的订购和计价单位': 'Choose an order unit and a pricing unit.',
    '同一订购单位只能设置一次': 'Each order unit can appear only once.',
    '重量按公斤计价，按件订购可按原单位或公斤计价': 'Price weight by kg. Price counted items by their order unit or by kg.',
    '同一计价单位的默认价须相同': 'Use the same standard price for each matching pricing unit.',
    '餐馆专价不能为空': 'Enter a restaurant price.',
    '请指定启用状态': 'Choose an active or inactive status.',
    '别名格式无效': 'Invalid alias format.',
    '英文名须为单行，最多 80 字': 'Use one line and up to 80 characters for the English name.',
    '目录缺少资料表': 'The catalog is missing required records.',
    '目录含重复编号或专价': 'The catalog contains duplicate IDs or restaurant prices.',
    '此名称已在同类资料中使用': 'This name is already used in this category.',
    '商品所属货区不存在': 'The product’s zone could not be found.',
    '启用的商品须使用启用中的货区': 'Choose an active zone for an active product.',
    '餐馆专价引用的餐馆或商品不存在': 'The restaurant or product for this price could not be found.',
    '本机目录文件无法验证，原资料已保留': 'The local catalog could not be verified. The original data was kept.',
    '资料已在别处更新，请重新读取': 'The catalog changed elsewhere. Reload the latest version.',
    '资料正在保存，请稍后重试': 'Another save is in progress. Try again shortly.',
    '资料类型无效': 'Invalid record type.',
    '这条资料已变化，请重新读取': 'This entry has changed. Reload the latest version.',
    '商品未设置此计价单位': 'Choose a pricing unit configured for this product.',
    '此资料已不存在，请重新读取': 'This entry no longer exists. Reload the catalog.',
    '旧资料与本机同一编号内容不同，导入已取消': 'Import cancelled. An existing ID has different data.',
    '请填写商品名': 'Enter a product name.',
    '请填写品名': 'Enter a product name.',
    '请选择单位': 'Choose a unit.',
    '请填写单位': 'Enter a unit.',
    '商品数量须为有效正数': 'Enter a quantity greater than zero.',
    '数量须大于零': 'Enter a quantity greater than zero.',
    '商品的计价资料有误，请重新选择': 'The pricing details are invalid. Select the product again.',
    '本机订单资料损坏，已保留原始资料': 'The saved order is damaged. The original data was kept.',
    '无法读取本机订单，请检查浏览器存储权限': 'Orders could not be read. Check browser storage permissions.',
    '保存失败，请检查浏览器存储空间及权限': 'Save failed. Check browser storage space and permissions.',
    '请填写餐馆名': 'Enter a restaurant name.',
    '请选择有效的送货日期': 'Choose a valid delivery date.',
    '请添加商品': 'Add at least one item.',
    '订单编号重复，请再保存一次': 'The order ID is already in use. Save again.',
    '请先核对文字单': 'Review the text order before saving.',
    '这份草稿已确认，请回单簿查看': 'This draft was already confirmed. Open it in the order book.',
    '请选择有效的配货状态': 'Choose a valid picking status.',
    '找不到这张订单': 'Order not found.',
    '找不到这项商品': 'Item not found.',
    '连不上本机单簿，请检查服务后重试': 'Could not reach the local ledger. Check the service and try again.',
    '未能读取店铺资料，请用本机服务打开': 'Open the ledger through the local service to load the catalog.',
    '店铺资料未保存': 'Changes to the shop catalog were not saved.',
    '订单暂时读不出来': 'Orders could not be loaded. Try again.',
    '无法读取设置': 'Settings could not be loaded.',
    '未保存，请重试': 'Changes were not saved. Try again.',
    '未能保存，请重试': 'Changes were not saved. Try again.',
    '保存失败，请重试': 'Changes were not saved. Try again.'
  };

  function englishLedgerError(message, unitLabel = value => value) {
    const value = typeof message === 'string' ? message : message?.message;
    const fallback = 'Something went wrong. Please try again.';
    if (typeof value !== 'string' || !value.trim()) return fallback;
    const key = value.trim().replace(/。$/, '');
    if (Object.hasOwn(messages, key)) return messages[key];
    const units = key.match(/^(.+)可选单位：(.+)$/su);
    if (units) {
      const choices = units[2].split('、').map(unit => unitLabel(unit)).join(', ');
      return `Choose a unit for ${units[1]} (${choices}).`;
    }
    const count = key.match(/^以「(.+)」计数的商品须填整数$/su);
    if (count) return `Enter a whole-number quantity (${unitLabel(count[1])}).`;
    return /\p{Script=Han}/u.test(value) ? fallback : value;
  }

  globalThis.englishLedgerError = englishLedgerError;
  if (typeof module !== 'undefined' && module.exports) module.exports = englishLedgerError;
})();
