(() => {
  "use strict";

  let nextListId = 0;
  const blankLine = () => ({ name: "", quantity: "", unit: "kg", zone: "" });

  function today() {
    const now = new Date();
    const month = String(now.getMonth() + 1).padStart(2, "0");
    const day = String(now.getDate()).padStart(2, "0");
    return `${now.getFullYear()}-${month}-${day}`;
  }

  function restoreDraft(key, date) {
    const empty = { restaurant: "", date, lines: [blankLine()] };
    try {
      const data = JSON.parse(sessionStorage.getItem(key));
      if (!data || !Array.isArray(data.lines) || !data.lines.length) return empty;
      const lines = data.lines.map((line) => {
        const restored = blankLine();
        for (const field of Object.keys(restored)) {
          if (typeof line?.[field] === "string") restored[field] = line[field];
        }
        return restored;
      });
      return {
        importId: typeof data.importId === "string" ? data.importId : undefined,
        restaurant: typeof data.restaurant === "string" ? data.restaurant : "",
        date: typeof data.date === "string" ? data.date : date,
        lines
      };
    } catch {
      return empty;
    }
  }

  function open(container, { date = today(), catalog, onSave, onCancel, scope = "" }) {
    const key = scope + "shophelper:intake-draft:" + date;
    const draft = restoreDraft(key, date);
    const importId = scope ? draft.importId || crypto.randomUUID() : undefined;
    const doc = container.ownerDocument;
    const rows = [];
    let saving = false;

    function element(tag, className, zh, en) {
      const node = doc.createElement(tag);
      if (className) node.className = className;
      if (zh !== undefined) I18n.bind(node, "textContent", zh, en);
      return node;
    }

    function button(zh, en, className, action) {
      const node = element("button", className, zh, en);
      node.type = "button";
      node.addEventListener("click", action);
      return node;
    }

    function field(parent, zh, en, name, value, type = "text", required = true) {
      const label = element("label", "field");
      const input = element("input");
      input.name = name;
      input.type = type;
      input.value = value;
      input.required = required;
      label.append(element("span", "", zh, en), input);
      parent.append(label);
      return input;
    }

    const form = element("form");
    form.noValidate = true;
    const heading = element("div", "heading");
    heading.append(element("h1", "", "记单", "New order"));
    const details = element("div", "form-grid");
    const restaurant = field(details, "餐馆", "Restaurant", "restaurant", draft.restaurant);
    const orderDate = field(details, "送货日期", "Delivery date", "date", draft.date, "date");
    function productChoice(record) {
      const display = I18n.product(record);
      return OrderCatalog.lookup(catalog.products, display)?.id === record.id ? display : record.name;
    }
    function choices(records, describe, productNames = false) {
      const list = element("datalist");
      list.id = "choices-" + (++nextListId);
      for (const record of records) {
        if (!record.active) continue;
        const option = element("option");
        if (productNames) I18n.bind(option, "value", () => productChoice(record));
        else option.value = record.name;
        if (describe) option.label = describe(record);
        list.append(option);
      }
      return list;
    }
    let products, zones;
    if (catalog) {
      const restaurants = choices(catalog.restaurants, r => r.aliases.join(" / "));
      products = choices(catalog.products, p => [...new Set([p.name, p.english_name, ...p.aliases].filter(Boolean))].join(" / "), true);
      zones = choices(catalog.zones);
      restaurant.setAttribute("list", restaurants.id);
      details.append(restaurants, products, zones);
    }

    const goods = element("section");
    goods.append(element("h2", "", "商品", "Items"));
    const lineList = element("div");
    const units = element("datalist");
    units.id = "intake-units-" + (++nextListId);
    const commonUnits = ["kg", "包", "个", "把", "箱", "袋"];
    for (const unit of commonUnits) {
      const option = element("option");
      I18n.bind(option, "value", () => I18n.unit(unit));
      units.append(option);
    }

    function renumber() {
      rows.forEach((row, index) => {
        I18n.bind(row.wrapper, "aria-label", "商品 " + (index + 1), "Item " + (index + 1));
        I18n.bind(row.remove, "aria-label", "删除商品 " + (index + 1), "Remove item " + (index + 1));
        row.remove.disabled = rows.length === 1;
      });
    }

    function addLine(values, focus = false) {
      const wrapper = element("div", "line-fields");
      wrapper.setAttribute("role", "group");
      const name = field(wrapper, "品名", "Item name", "name", values.name);
      const quantity = field(wrapper, "数量", "Quantity", "quantity", values.quantity, "number");
      quantity.min = "0";
      quantity.step = "any";
      quantity.inputMode = "decimal";
      const unit = field(wrapper, "单位", "Unit", "unit", values.unit);
      unit.setAttribute("list", units.id);
      const zone = field(wrapper, "分区", "Zone", "zone", values.zone, "text", false);
      I18n.bind(zone, "placeholder", "未分区", "Unassigned");
      const price = element("p", "field-note order-price");
      price.hidden = true;
      const productUnits = element("datalist");
      productUnits.id = "product-units-" + (++nextListId);
      let selectedProduct;
      let rawUnit = values.unit;
      let typedName = values.name;
      const initialProduct = catalog && OrderCatalog.lookup(catalog.products, values.name);
      let namedProduct = initialProduct?.name === values.name ? initialProduct : null;
      I18n.bind(name, "value", () => namedProduct ? productChoice(namedProduct) : typedName);
      name.addEventListener("input", () => {
        namedProduct = null;
        typedName = name.value;
      });
      I18n.bind(unit, "value", () => I18n.unit(rawUnit));
      function readUnit() {
        const entered = unit.value.trim();
        const product = catalog && OrderCatalog.lookup(catalog.products, name.value);
        const options = product ? product.units.map(rule => rule.orderUnit) : commonUnits;
        const match = options.find(option => option === entered) ||
          (I18n.lang === "en" && options.find(option => I18n.unit(option, "en").toLowerCase() === entered.toLowerCase()));
        rawUnit = match || unit.value;
      }
      unit.addEventListener("input", readUnit);
      unit.addEventListener("change", readUnit);
      function updateProduct(changed = false) {
        if (!catalog) return;
        const product = OrderCatalog.lookup(catalog.products, name.value);
        zone.readOnly = Boolean(product);
        price.hidden = true;
        if (product) {
          zone.value = catalog.zones.find(item => item.id === product.zone_id)?.name || "";
          unit.setAttribute("list", productUnits.id);
          productUnits.replaceChildren(...product.units.map(rule => {
            const option = element("option");
            I18n.bind(option, "value", () => I18n.unit(rule.orderUnit));
            return option;
          }));
          if (changed && selectedProduct !== product.id) {
            rawUnit = product.units.length === 1 ? product.units[0].orderUnit : "";
            unit.value = I18n.unit(rawUnit);
          }
          if (changed) {
            typedName = name.value;
            namedProduct = [product.name, product.english_name].includes(name.value) ? product : null;
          }
          const customer = OrderCatalog.lookup(catalog.restaurants, restaurant.value);
          const rate = OrderCatalog.unitPrice(catalog, customer, product, rawUnit);
          if (rate) {
            I18n.bind(price, "textContent", () => rate.price === null
              ? I18n.t("待定价", "Price pending") : "RM " + rate.price + " / " + I18n.unit(rate.billingUnit));
            price.hidden = false;
          }
        } else {
          if (changed && selectedProduct) zone.value = "";
          unit.setAttribute("list", units.id);
        }
        selectedProduct = product?.id;
      }
      if (catalog) {
        name.setAttribute("list", products.id);
        zone.setAttribute("list", zones.id);
        name.addEventListener("change", () => updateProduct(true));
        unit.addEventListener("input", () => updateProduct());
        unit.addEventListener("change", () => updateProduct());
        updateProduct();
      }
      const remove = button("删除", "Remove", "quiet", () => {
        if (saving || rows.length === 1) return;
        const index = rows.indexOf(row);
        rows.splice(index, 1);
        wrapper.remove();
        renumber();
        storeDraft();
        rows[Math.min(index, rows.length - 1)].name.focus();
      });
      const row = { wrapper, name, quantity, unit, zone, remove, updateProduct,
        storedName: () => namedProduct?.name || name.value, storedUnit: () => rawUnit };
      wrapper.append(remove);
      if (catalog) wrapper.append(productUnits, price);
      lineList.append(wrapper);
      rows.push(row);
      if (focus) {
        renumber();
        storeDraft();
        name.focus();
      }
    }

    for (const line of draft.lines) addLine(line);
    renumber();
    restaurant.addEventListener("input", () => rows.forEach(row => row.updateProduct()));
    const add = button("添加商品", "Add item", "quiet", () => {
      if (!saving) addLine(blankLine(), true);
    });
    goods.append(lineList, add, units);

    const error = element("p", "error");
    error.hidden = true;
    error.setAttribute("role", "alert");
    const actions = element("div", "form-actions");
    const submit = element("button", "primary", "保存", "Save");
    submit.type = "submit";
    actions.append(submit, button("返回", "Back", "quiet", leave));
    form.append(heading, details, goods, error, actions);

    function formData() {
      return {
        restaurant: restaurant.value,
        date: orderDate.value,
        lines: rows.map(({ storedName, quantity, storedUnit, zone }) => ({
          name: storedName(), quantity: quantity.value, unit: storedUnit(), zone: zone.value
        }))
      };
    }

    function storeDraft() {
      try {
        sessionStorage.setItem(key, JSON.stringify({...formData(), importId}));
      } catch {
        // The form still works when browser storage is unavailable.
      }
    }

    function leave() {
      if (saving) return;
      storeDraft();
      onCancel();
    }

    form.addEventListener("input", () => {
      error.hidden = true;
      storeDraft();
    });
    form.addEventListener("change", storeDraft);
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (saving) return;
      const checks = [
        [restaurant, restaurant.value.trim(), "请填写餐馆名", "Enter a restaurant name."],
        [orderDate, orderDate.validity.valid, "请选择送货日期", "Choose a delivery date."]
      ];
      for (const row of rows) checks.push(
        [row.name, row.name.value.trim(), "请填写品名", "Enter an item name."],
        [row.quantity, row.quantity.valueAsNumber > 0, "数量须大于零", "Enter a quantity greater than zero."],
        [row.unit, row.unit.value.trim(), "请填写单位", "Enter a unit."]
      );
      const invalid = checks.find(([, valid]) => !valid);
      if (invalid) {
        I18n.bind(error, "textContent", invalid[2], invalid[3]);
        error.hidden = false;
        invalid[0].focus();
        return;
      }

      const data = formData();
      data.restaurant = data.restaurant.trim();
      data.lines = data.lines.map((line) => ({
        name: line.name.trim(),
        quantity: Number(line.quantity),
        unit: line.unit.trim(),
        zone: line.zone.trim() || "未分区"
      }));
      storeDraft();
      saving = true;
      submit.disabled = true;
      form.inert = true;
      error.hidden = true;
      try {
        await onSave(data, importId);
        try {
          sessionStorage.removeItem(key);
        } catch {
          // A completed save does not depend on draft storage.
        }
      } catch (cause) {
        I18n.bind(error, "textContent", () => cause instanceof Error && cause.message
          ? I18n.error(cause.message) : I18n.t("未能保存，请重试。", "Could not save. Try again."));
        error.hidden = false;
      } finally {
        form.inert = false;
        submit.disabled = false;
        saving = false;
      }
    });
    container.replaceChildren(form);
  }

  globalThis.Intake = { open };
})();
