(() => {
  "use strict";

  const orderPrefix = "shophelper.ledger.v1.order.";
  const pickedPrefix = "shophelper.ledger.v1.picked.";
  const divisibleUnit = /^(?:kg|g|mg|斤|两|公斤|千克|克|毫克|公升|升|毫升|l|ml|lb|oz)$/i;
  const localDate = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kuala_Lumpur",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });

  function today() {
    const parts = Object.fromEntries(localDate.formatToParts(Date.now()).map(part => [part.type, part.value]));
    return [parts.year, parts.month, parts.day].join("-");
  }

  function newId() {
    if (typeof globalThis.crypto.randomUUID === "function") {
      return globalThis.crypto.randomUUID();
    }
    const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16));
    return Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
  }

  function label(value) {
    return typeof value === "string" ? value.trim() : "";
  }

  function validDate(value) {
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const date = new Date(value + "T00:00:00.000Z");
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
  }

  function validatedLine(line) {
    const name = label(line?.name);
    const unit = label(line?.unit);
    const zone = label(line?.zone);
    if (!name) throw new Error("请填写商品名。");
    if (!unit) throw new Error("请选择单位。");
    const input = line.quantity;
    const quantity = typeof input === "number" ||
      (typeof input === "string" && /^(?:\d+(?:\.\d*)?|\.\d+)$/.test(input.trim()))
      ? Number(input) : NaN;
    if (!Number.isFinite(quantity) || quantity <= 0 || quantity > Number.MAX_SAFE_INTEGER) {
      throw new Error("商品数量须为有效正数。");
    }
    if (!divisibleUnit.test(unit) && !Number.isInteger(quantity)) {
      throw new Error("以「" + unit + "」计数的商品须填整数。");
    }
    const result = { name, quantity, unit, zone };
    if (line.productId) {
      if (!validId(line.productId) || !validId(line.zoneId) || !label(line.billingUnit) ||
          (line.priceSnapshot !== null && (typeof line.priceSnapshot !== 'string' || !/^\d+\.\d{2}$/.test(line.priceSnapshot)))) {
        throw new Error("商品的计价资料有误，请重新选择。");
      }
      Object.assign(result, {productId: line.productId, zoneId: line.zoneId, billingUnit: line.billingUnit, priceSnapshot: line.priceSnapshot});
    }
    return result;
  }

  function validId(value) {
    return typeof value === "string" && /^[a-zA-Z0-9-]+$/.test(value);
  }

  function damaged() {
    return new Error("本机订单资料损坏，已保留原始资料。");
  }

  function decodeOrder(raw, id) {
    let order;
    try {
      order = JSON.parse(raw);
      if (!validId(id) || order.id !== id || !label(order.restaurant) || !validDate(order.date) ||
          typeof order.createdAt !== "string" || !Number.isFinite(Date.parse(order.createdAt)) ||
          !Array.isArray(order.lines) || !order.lines.length) throw damaged();
      const ids = new Set();
      for (const line of order.lines) {
        if (!validId(line.id) || ids.has(line.id) || typeof line.quantity !== "number" ||
            typeof line.zone !== "string" || typeof line.picked !== "boolean") throw damaged();
        validatedLine(line);
        ids.add(line.id);
      }
    } catch {
      throw damaged();
    }
    return order;
  }

  function get(storage, key) {
    try {
      return storage.getItem(key);
    } catch (cause) {
      throw new Error("无法读取本机订单，请检查浏览器存储权限。", { cause });
    }
  }

  function put(storage, key, value) {
    try {
      storage.setItem(key, value);
    } catch (cause) {
      throw new Error("保存失败，请检查浏览器存储空间及权限。", { cause });
    }
  }

  function pickedKey(orderId, lineId) {
    return pickedPrefix + orderId + "." + lineId;
  }

  function loadOrder(storage, id) {
    const raw = get(storage, orderPrefix + id);
    if (raw === null) return null;
    const order = decodeOrder(raw, id);
    for (const line of order.lines) {
      const flag = get(storage, pickedKey(id, line.id));
      if (flag === null) continue;
      if (flag !== "true" && flag !== "false") throw damaged();
      line.picked = flag === "true";
    }
    return order;
  }

  function readOrders(storage) {
    const ids = [];
    try {
      for (let index = 0; index < storage.length; index++) {
        const key = storage.key(index);
        if (key?.startsWith(orderPrefix)) ids.push(key.slice(orderPrefix.length));
      }
    } catch (cause) {
      throw new Error("无法读取本机订单，请检查浏览器存储权限。", { cause });
    }
    return ids.map(id => loadOrder(storage, id)).filter(Boolean)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));
  }

  function buildOrder(input, id) {
    const restaurant = label(input?.restaurant);
    if (!restaurant) throw new Error("请填写餐馆名。");
    if (!validDate(input.date)) throw new Error("请选择有效的送货日期。");
    if (!Array.isArray(input.lines) || !input.lines.length) throw new Error("请添加商品。");
    const lines = input.lines.map(line => ({ ...validatedLine(line), id: newId(), picked: false }));
    const order = { id, restaurant, date: input.date, createdAt: new Date().toISOString(), lines };
    if (input.restaurantId && validId(input.restaurantId)) order.restaurantId = input.restaurantId;
    return order;
  }

  function addOrder(storage, input) {
    const order = buildOrder(input, newId());
    if (get(storage, orderPrefix + order.id) !== null) throw new Error("订单编号重复，请再保存一次。");
    put(storage, orderPrefix + order.id, JSON.stringify(order));
    return order;
  }

  function buildTextOrder(input, importId) {
    if (!validId(importId) || importId.length > 100 || !validId(input?.restaurantId) ||
        typeof input.sourceText !== "string" || !input.sourceText.trim() ||
        input.sourceText.length > (input.sourceImageId ? 650000 : 20000)) {
      throw new Error("请先核对文字单。");
    }
    const id = "text-" + importId;
    const sourceRows = input.sourceText.split(/\r\n?|\n/);
    if (sourceRows.length > 200) throw new Error("请先核对文字单。");
    const order = buildOrder(input, id);
    order.sourceText = input.sourceText;
    if (input.sourceImageId !== undefined) {
      if (input.sourceImageId !== importId) throw new Error("请先核对文字单。");
      order.sourceImageId = importId;
    }
    const rowNumbers = new Set();
    for (const [index, line] of order.lines.entries()) {
      const n = input.lines[index].sourceLine;
      const part = input.lines[index].sourcePart ?? 1;
      const reference = n + "-" + part;
      if (!line.productId || !Number.isInteger(n) || n < 1 || !sourceRows[n - 1]?.trim() ||
          !Number.isInteger(part) || part < 1 || part > 200 || rowNumbers.has(reference)) {
        throw new Error("请先核对文字单。");
      }
      rowNumbers.add(reference);
      line.sourceLine = n;
      if (part !== 1) line.sourcePart = part;
      line.id = id + "-" + n + (part === 1 ? "" : "-" + part);
    }
    return order;
  }

  async function confirmTextOrder(storage, input, importId) {
    const order = buildTextOrder(input, importId);
    const id = order.id;
    const key = orderPrefix + id;
    function save() {
      const existing = loadOrder(storage, id);
      if (existing) {
        // A retry after a lost acknowledgement keeps the original price and picking progress.
        const matches = order.sourceText === existing.sourceText && order.sourceImageId === existing.sourceImageId && order.date === existing.date &&
          order.restaurantId === existing.restaurantId && order.lines.length === existing.lines.length &&
          order.lines.every((line, i) => {
            const old = existing.lines[i];
            return old.sourceLine === line.sourceLine && old.sourcePart === line.sourcePart && old.productId === line.productId &&
              old.unit === line.unit && old.quantity === line.quantity;
          });
        if (!matches) throw new Error("这份草稿已确认，请回单簿查看。");
        return existing;
      }
      put(storage, key, JSON.stringify(order));
      return order;
    }
    const locks = globalThis.window?.navigator?.locks;
    return locks ? locks.request(key, async () => save()) : save();
  }

  function setPicked(storage, orderId, lineId, picked) {
    if (typeof picked !== "boolean") throw new Error("请选择有效的配货状态。");
    const order = validId(orderId) ? loadOrder(storage, orderId) : null;
    if (!order) throw new Error("找不到这张订单。");
    const line = order.lines.find(item => item.id === lineId);
    if (!line) throw new Error("找不到这项商品。");
    // One atomic write per line keeps unrelated changes from other tabs intact.
    put(storage, pickedKey(orderId, lineId), String(picked));
    line.picked = picked;
    return order;
  }

  const api = { readOrders, addOrder, buildOrder, buildTextOrder, confirmTextOrder, setPicked, today };
  globalThis.Ledger = api;
  if (typeof module !== "undefined" && module.exports) module.exports = {...api,decodeOrder};
})();
