const test = require("node:test");
const assert = require("node:assert/strict");
const { readOrders, addOrder, confirmTextOrder, setPicked, today } = require("../ledger.js");
const { link } = require("../order-catalog.js");

class MemoryStorage {
  values = new Map();
  get length() { return this.values.size; }
  key(index) { return [...this.values.keys()][index] ?? null; }
  getItem(key) { return this.values.get(key) ?? null; }
  setItem(key, value) { this.values.set(key, String(value)); }
}

function reviewedText() {
  return { restaurantId: "restaurant-1", restaurant: "示例茶室", date: "2026-12-02",
    sourceText: "示例茶室\n1) 黄瓜 2kg",
    lines: [{ name: "黄瓜", productId: "item-1", quantity: "2", unit: "kg", billingUnit: "kg",
      zoneId: "zone-1", zone: "瓜菜区", priceSnapshot: "3.20", sourceLine: 2 }] };
}

test("confirming a reviewed text draft twice retains its source, original price and picking state", async () => {
  const storage = new MemoryStorage();
  const input = reviewedText();
  const order = await confirmTextOrder(storage, input, "draft-1");
  setPicked(storage, order.id, order.lines[0].id, true);
  input.lines[0].priceSnapshot = "5.80";
  const saved = await confirmTextOrder(storage, input, "draft-1");
  assert.equal(readOrders(storage).length, 1);
  assert.equal(saved.sourceText, input.sourceText);
  assert.equal(saved.lines[0].sourceLine, 2);
  assert.equal(saved.lines[0].priceSnapshot, "3.20");
  assert.equal(saved.lines[0].picked, true);
  input.lines[0].quantity = "3";
  await assert.rejects(confirmTextOrder(storage, input, "draft-1"), /已确认/);
  assert.equal(readOrders(storage)[0].lines[0].quantity, 2);
});

test("incomplete text review cannot create picking demand and failed writes can be retried", async () => {
  const storage = new MemoryStorage();
  const input = reviewedText();
  for (const badLine of [{sourceLine: 3}, {sourceLine: 0}, {productId: null}]) {
    await assert.rejects(confirmTextOrder(storage, {...input, lines: [{...input.lines[0], ...badLine}]}, "draft-2"));
  }
  assert.equal(storage.length, 0);
  storage.setItem = () => { throw Error("quota"); };
  await assert.rejects(confirmTextOrder(storage, input, "draft-2"), /保存失败/);
  delete storage.setItem;
  await confirmTextOrder(storage, input, "draft-2");
  assert.equal(readOrders(storage).length, 1);
});

test("one photo row may contain two reviewed items and repeated confirmation preserves their independent picking states", async () => {
  const storage = new MemoryStorage();
  const input = reviewedText();
  input.sourceImageId = 'photo-1';
  input.lines.push({...input.lines[0],name:'番茄',productId:'item-2',sourcePart:2});
  const saved = await confirmTextOrder(storage,input,'photo-1');
  assert.notEqual(saved.lines[0].id,saved.lines[1].id);
  assert.equal(saved.sourceImageId,'photo-1');
  setPicked(storage,saved.id,saved.lines[1].id,true);
  const replay = await confirmTextOrder(storage,input,'photo-1');
  assert.deepEqual(replay.lines.map(line => line.picked),[false,true]);
  assert.deepEqual(replay.lines.map(line => line.sourceLine),[2,2]);
  input.lines[1].sourcePart = 1;
  await assert.rejects(confirmTextOrder(storage,input,'photo-1'),/先核对/);
});

function sampleOrder() {
  return {
    restaurant: "  阿明茶室 ",
    date: "2026-12-01",
    lines: [
      { name: "菜心", quantity: "1.75", unit: "kg", zone: "青菜" },
      { name: "鸡蛋", quantity: "12", unit: "粒", zone: "  " },
    ],
  };
}

test("manual intake keeps catalog identities and the price at the time of the order", () => {
  const product = {id: "p-1", active: true, name: "菜心", aliases: ["测试青菜"], zone_id: "z-1",
    units: [{orderUnit: "g", billingUnit: "kg", price: "6.80"}]};
  const catalog = {restaurants: [{id: "r-1", active: true, name: "测试食堂", aliases: ["食堂一号"]}],
    products: [product], zones: [{id: "z-1", name: "叶菜区"}],
    restaurantPrices: [{restaurant_id: "r-1", product_id: "p-1", billing_unit: "kg", amount: "0.00"}]};
  const draft = {date: "2026-12-01", restaurant: "食堂一号", lines: [{name: "测试青菜", quantity: 350, unit: "g"}]};
  const storage = new MemoryStorage();
  const saved = addOrder(storage, link(draft, catalog));
  assert.equal(saved.restaurantId, "r-1");
  assert.equal(saved.restaurant, "测试食堂");
  assert.equal(saved.lines[0].name, "菜心");
  assert.equal(saved.lines[0].zone, "叶菜区");
  assert.equal(saved.lines[0].productId, "p-1");
  assert.equal(saved.lines[0].billingUnit, "kg");
  catalog.restaurantPrices = [];
  assert.equal(link(draft, catalog).lines[0].priceSnapshot, "6.80");
  assert.equal(readOrders(storage)[0].lines[0].priceSnapshot, "0.00");
  product.units[0].price = null;
  assert.equal(link(draft, catalog).lines[0].priceSnapshot, null);
});

test("reading back a saved order preserves item identity, quantities and picking state", () => {
  const storage = new MemoryStorage();
  storage.setItem("unrelated", "[]");
  assert.deepEqual(readOrders(storage), []);
  const order = addOrder(storage, sampleOrder());
  assert.equal(order.restaurant, "阿明茶室");
  assert.equal(order.lines[0].quantity, 1.75);
  assert.equal(order.lines[1].zone, "");
  assert.equal(order.lines[0].picked, false);
  assert.notEqual(order.lines[0].id, order.lines[1].id);
  assert.deepEqual(readOrders(storage), [order]);
  const update = setPicked(storage, order.id, order.lines[1].id, true);
  assert.equal(update.lines[1].picked, true);
  assert.deepEqual(readOrders(storage), [update]);
  setPicked(storage, order.id, order.lines[1].id, false);
  assert.deepEqual(readOrders(storage), [order]);
});

test("malformed inputs and fractional pieces never partially save an order", () => {
  const storage = new MemoryStorage();
  for (const value of [-1, 0, Infinity, NaN, true, null, "", "0x10", "4abc", "1.1"]) {
    const order = sampleOrder();
    order.lines[1].quantity = value;
    assert.throws(() => addOrder(storage, order), /数量|整数/);
  }
  for (const partial of [{ date: "2025-02-29" }, { date: "2026-13-11" }, { restaurant: " " }, { lines: [] }]) {
    assert.throws(() => addOrder(storage, { ...sampleOrder(), ...partial }));
  }
  for (const partial of [{ name: " " }, { unit: " " }]) {
    const order = sampleOrder();
    Object.assign(order.lines[0], partial);
    assert.throws(() => addOrder(storage, order));
  }
  assert.deepEqual(readOrders(storage), []);
});

test("invalid changes leave the order intact", () => {
  const storage = new MemoryStorage();
  const order = addOrder(storage, sampleOrder());
  assert.throws(() => setPicked(storage, "missing", order.lines[0].id, true), /找不到/);
  assert.throws(() => setPicked(storage, order.id, "missing", true), /找不到/);
  assert.throws(() => setPicked(storage, order.id, order.lines[0].id, "true"), /配货状态/);
  assert.deepEqual(readOrders(storage), [order]);
});

test("interleaved saves to different orders and lines survive a stale read from another tab", () => {
  const storage = new MemoryStorage();
  const order = addOrder(storage, sampleOrder());
  const originalWrite = storage.setItem.bind(storage);
  let otherOrder;
  storage.setItem = (key, value) => {
    storage.setItem = originalWrite;
    otherOrder = addOrder(storage, { ...sampleOrder(), restaurant: "美味坊" });
    setPicked(storage, order.id, order.lines[1].id, true);
    originalWrite(key, value);
  };
  setPicked(storage, order.id, order.lines[0].id, true);
  const orders = readOrders(storage);
  assert.equal(orders.length, 2);
  assert.deepEqual(orders.find(item => item.id === otherOrder.id), otherOrder);
  assert.deepEqual(orders.find(item => item.id === order.id).lines.map(line => line.picked), [true, true]);
  setPicked(storage, order.id, order.lines[0].id, false);
  assert.deepEqual(readOrders(storage).find(item => item.id === order.id).lines.map(line => line.picked), [false, true]);
});

test("damaged orders or flags are reported and retained", () => {
  const storage = new MemoryStorage();
  const order = addOrder(storage, sampleOrder());
  const orderKey = storage.key(0);
  const original = storage.getItem(orderKey);
  for (const bad of ["{incomplete", JSON.stringify({ ...order, lines: [] })]) {
    storage.setItem(orderKey, bad);
    assert.throws(() => readOrders(storage), /资料损坏/);
    assert.throws(() => setPicked(storage, order.id, order.lines[0].id, true), /资料损坏/);
    assert.equal(storage.getItem(orderKey), bad);
  }
  storage.setItem(orderKey, original);
  setPicked(storage, order.id, order.lines[0].id, true);
  const pickedKey = storage.key(1);
  storage.setItem(pickedKey, "invalid");
  assert.throws(() => setPicked(storage, order.id, order.lines[0].id, false), /资料损坏/);
  assert.equal(storage.getItem(pickedKey), "invalid");
});

test("storage quota and access failures surface without claiming a save", () => {
  const storage = new MemoryStorage();
  const order = addOrder(storage, sampleOrder());
  storage.setItem = () => { throw new Error("quota"); };
  assert.throws(() => addOrder(storage, sampleOrder()), /保存失败/);
  assert.throws(() => setPicked(storage, order.id, order.lines[0].id, true), /保存失败/);
  assert.deepEqual(readOrders(storage), [order]);
  storage.getItem = () => { throw new Error("denied"); };
  assert.throws(() => readOrders(storage), /无法读取/);
});

test("today follows the Malaysian business date across local midnight", context => {
  context.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-11-30T15:59:59Z") });
  assert.equal(today(), "2026-11-30");
  context.mock.timers.tick(1000);
  assert.equal(today(), "2026-12-01");
});
