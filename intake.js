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
        restaurant: typeof data.restaurant === "string" ? data.restaurant : "",
        date: typeof data.date === "string" ? data.date : date,
        lines
      };
    } catch {
      return empty;
    }
  }

  function open(container, { date = today(), catalog, onSave, onCancel }) {
    const key = "shophelper:intake-draft:" + date;
    const draft = restoreDraft(key, date);
    const doc = container.ownerDocument;
    const rows = [];
    let saving = false;

    function element(tag, className, text) {
      const node = doc.createElement(tag);
      if (className) node.className = className;
      if (text) node.textContent = text;
      return node;
    }

    function button(text, className, action) {
      const node = element("button", className, text);
      node.type = "button";
      node.addEventListener("click", action);
      return node;
    }

    function field(parent, labelText, name, value, type = "text", required = true) {
      const label = element("label", "field");
      const input = element("input");
      input.name = name;
      input.type = type;
      input.value = value;
      input.required = required;
      label.append(element("span", "", labelText), input);
      parent.append(label);
      return input;
    }

    const form = element("form");
    const heading = element("div", "heading");
    heading.append(element("h1", "", "记单"));
    const details = element("div", "form-grid");
    const restaurant = field(details, "餐馆", "restaurant", draft.restaurant);
    const orderDate = field(details, "送货日期", "date", draft.date, "date");
    function choices(records, describe, activeOnly = true) {
      const list = element("datalist");
      list.id = "choices-" + (++nextListId);
      for (const record of records) {
        if (activeOnly && !record.active) continue;
        const option = element("option");
        option.value = record.name;
        if (describe) option.label = describe(record);
        list.append(option);
      }
      return list;
    }
    let products, zones;
    if (catalog) {
      const restaurants = choices(catalog.restaurants, r => r.aliases.join(" / "));
      products = choices(catalog.products, p => [p.english_name, ...p.aliases].filter(Boolean).join(" / "));
      zones = choices(catalog.zones);
      restaurant.setAttribute("list", restaurants.id);
      details.append(restaurants, products, zones);
    }

    const goods = element("section");
    goods.append(element("h2", "", "商品"));
    const lineList = element("div");
    const units = element("datalist");
    units.id = "intake-units-" + (++nextListId);
    for (const unit of ["kg", "包", "个", "把", "箱", "袋"]) {
      const option = element("option");
      option.value = unit;
      units.append(option);
    }

    function renumber() {
      rows.forEach((row, index) => {
        row.wrapper.setAttribute("aria-label", "商品 " + (index + 1));
        row.remove.setAttribute("aria-label", "删除商品 " + (index + 1));
        row.remove.disabled = rows.length === 1;
      });
    }

    function addLine(values, focus = false) {
      const wrapper = element("div", "line-fields");
      wrapper.setAttribute("role", "group");
      const name = field(wrapper, "品名", "name", values.name);
      const quantity = field(wrapper, "数量", "quantity", values.quantity, "number");
      quantity.min = "0";
      quantity.step = "any";
      quantity.inputMode = "decimal";
      const unit = field(wrapper, "单位", "unit", values.unit);
      unit.setAttribute("list", units.id);
      const zone = field(wrapper, "分区", "zone", values.zone, "text", false);
      zone.placeholder = "未分区";
      const price = element("p", "field-note order-price");
      price.hidden = true;
      const productUnits = element("datalist");
      productUnits.id = "product-units-" + (++nextListId);
      let selectedProduct;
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
            option.value = rule.orderUnit;
            return option;
          }));
          if (changed && selectedProduct !== product.id) {
            unit.value = product.units.length === 1 ? product.units[0].orderUnit : "";
          }
          const customer = OrderCatalog.lookup(catalog.restaurants, restaurant.value);
          const rate = OrderCatalog.unitPrice(catalog, customer, product, unit.value);
          if (rate) {
            price.textContent = rate.price === null ? "待定价" : "RM " + rate.price + " / " + rate.billingUnit;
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
      const remove = button("删除", "quiet", () => {
        if (saving || rows.length === 1) return;
        const index = rows.indexOf(row);
        rows.splice(index, 1);
        wrapper.remove();
        renumber();
        storeDraft();
        rows[Math.min(index, rows.length - 1)].name.focus();
      });
      const row = { wrapper, name, quantity, unit, zone, remove, updateProduct };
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
    const add = button("添加商品", "quiet", () => {
      if (!saving) addLine(blankLine(), true);
    });
    goods.append(lineList, add, units);

    const error = element("p", "error");
    error.hidden = true;
    error.setAttribute("role", "alert");
    const actions = element("div", "form-actions");
    const submit = element("button", "primary", "保存");
    submit.type = "submit";
    actions.append(submit, button("返回", "quiet", leave));
    form.append(heading, details, goods, error, actions);

    function formData() {
      return {
        restaurant: restaurant.value,
        date: orderDate.value,
        lines: rows.map(({ name, quantity, unit, zone }) => ({
          name: name.value, quantity: quantity.value, unit: unit.value, zone: zone.value
        }))
      };
    }

    function storeDraft() {
      try {
        sessionStorage.setItem(key, JSON.stringify(formData()));
      } catch {
        // The form still works when browser storage is unavailable.
      }
    }

    function leave() {
      if (saving) return;
      storeDraft();
      onCancel();
    }

    form.addEventListener("input", (event) => {
      event.target.setCustomValidity?.("");
      error.hidden = true;
      storeDraft();
    });
    form.addEventListener("change", storeDraft);
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (saving) return;
      restaurant.setCustomValidity(restaurant.value.trim() ? "" : "请填写餐馆名");
      for (const row of rows) {
        row.name.setCustomValidity(row.name.value.trim() ? "" : "请填写品名");
        row.quantity.setCustomValidity(row.quantity.valueAsNumber > 0 ? "" : "数量须大于零");
        row.unit.setCustomValidity(row.unit.value.trim() ? "" : "请填写单位");
      }
      if (!form.reportValidity()) return;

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
        await onSave(data);
        try {
          sessionStorage.removeItem(key);
        } catch {
          // A completed save does not depend on draft storage.
        }
      } catch (cause) {
        error.textContent = cause instanceof Error && cause.message
          ? cause.message : "未能保存，请重试。";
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
