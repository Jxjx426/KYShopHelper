(function () {
  'use strict';

  function normalized(name) {
    return String(name || '').trim().normalize('NFKC').toLowerCase();
  }

  function lookup(records, input) {
    const needle = normalized(input);
    if (!needle) return null;
    const active = records.filter(record => record.active);
    const exact = active.filter(record => normalized(record.name) === needle);
    if (exact.length) return exact.length === 1 ? exact[0] : null;
    const matches = active.filter(record =>
      [record.english_name, ...(record.aliases || [])].some(value => value && normalized(value) === needle));
    return matches.length === 1 ? matches[0] : null;
  }

  function unitPrice(catalog, restaurant, product, unit) {
    const rule = product.units.find(candidate => candidate.orderUnit === unit);
    if (!rule) return null;
    const override = restaurant && catalog.restaurantPrices.find(price => price.restaurant_id === restaurant.id &&
      price.product_id === product.id && price.billing_unit === rule.billingUnit);
    return { billingUnit: rule.billingUnit, price: override?.amount ?? rule.price };
  }

  function link(draft, catalog) {
    const restaurant = lookup(catalog.restaurants, draft.restaurant);
    const lines = draft.lines.map(line => {
      const product = lookup(catalog.products, line.name);
      if (!product) return line;
      const rule = unitPrice(catalog, restaurant, product, line.unit);
      if (!rule) throw new Error(product.name + '可选单位：' + product.units.map(item => item.orderUnit).join('、'));
      const zone = catalog.zones.find(candidate => candidate.id === product.zone_id);
      return {...line, name: product.name, zone: zone?.name || line.zone, zoneId: product.zone_id,
        productId: product.id, billingUnit: rule.billingUnit, priceSnapshot: rule.price};
    });
    return {...draft, restaurant: restaurant?.name || draft.restaurant, restaurantId: restaurant?.id || null, lines};
  }

  const api = {lookup, unitPrice, link};
  globalThis.OrderCatalog = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
