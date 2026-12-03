"use strict";
// Adapted from the pre-competition ShopHelper prototype, commit d62d3ed.
// https://github.com/Jxjx426/shopHelper/tree/d62d3ed/src/lib (extraction.ts, domain.ts, import-types.ts)

// Equivalent to the old strict Zod schema, including optional fields on older cached rows.
const envelopeFields = ["detectedRestaurant", "unreadableContent", "lines"];
const rowFields = [
  "sourceLine",
  "sourceText",
  "productText",
  "quantity",
  "unitText",
  "uncertain",
  "quantityText",
  "quantityStatus",
];
const nullableString = (value, limit) =>
  value === null || (typeof value === "string" && value.length <= limit);
const onlyFields = (value, allowed) =>
  value !== null &&
  typeof value === "object" &&
  !Array.isArray(value) &&
  Object.keys(value).every((key) => allowed.includes(key));

function isValidExtraction(value) {
  return (
    onlyFields(value, envelopeFields) &&
    nullableString(value.detectedRestaurant, 100) &&
    typeof value.unreadableContent === "boolean" &&
    Array.isArray(value.lines) &&
    value.lines.length <= 200 &&
    value.lines.every(
      (row) =>
        onlyFields(row, rowFields) &&
        Number.isInteger(row.sourceLine) &&
        row.sourceLine >= 1 &&
        row.sourceLine <= 200 &&
        typeof row.sourceText === "string" &&
        row.sourceText.length <= 3000 &&
        nullableString(row.productText, 100) &&
        nullableString(row.quantity, 30) &&
        nullableString(row.unitText, 30) &&
        typeof row.uncertain === "boolean" &&
        (row.quantityText === undefined ||
          nullableString(row.quantityText, 100)) &&
        (row.quantityStatus === undefined ||
          ["blank", "present", "unreadable"].includes(row.quantityStatus)),
    )
  );
}
const extractionSchema = {
  safeParse(data) {
    return isValidExtraction(data)
      ? { success: true, data }
      : { success: false };
  },
};
const normalizeName = (value) =>
  value.normalize("NFKC").trim().toLocaleLowerCase("en").replace(/\s+/g, " ");
const isWeight = (unit) => unit === "g" || unit === "kg";

function quantity(input) {
  if (
    typeof input !== "string" ||
    !/^\d{1,8}(?:\.\d{1,3})?$/.test(input.trim())
  )
    throw new Error("请输入有效数量，最多三位小数");
  const value = Number(input.trim());
  if (!value) throw new Error("数量必须大于零");
  return String(value);
}
function convertWeight(value, from, to) {
  if (!isWeight(from) || !isWeight(to))
    throw new Error("只允许克与公斤自动换算");
  if (from === to) return value;
  // Shift the decimal point exactly before applying the shop's precision and range checks.
  const [whole, fraction = ""] = value.split(".");
  if (from === "kg") return String(Number(whole + fraction.padEnd(3, "0")));
  const padded = whole.padStart(4, "0");
  const decimal = (padded.slice(-3) + fraction).replace(/0+$/, "");
  return String(Number(padded.slice(0, -3))) + (decimal ? "." + decimal : "");
}

const EXTRACTION_JSON_SCHEMA = {
  type: "object",
  properties: {
    detectedRestaurant: {
      type: ["string", "null"],
    },
    unreadableContent: {
      type: "boolean",
    },
    lines: {
      type: "array",
      items: {
        type: "object",
        properties: {
          sourceLine: {
            type: "integer",
          },
          sourceText: {
            type: "string",
          },
          productText: {
            type: ["string", "null"],
          },
          quantity: {
            type: ["string", "null"],
          },
          unitText: {
            type: ["string", "null"],
          },
          uncertain: {
            type: "boolean",
          },
          quantityText: {
            type: ["string", "null"],
          },
          quantityStatus: {
            type: "string",
            enum: ["present", "blank", "unreadable"],
          },
        },
        required: [
          "sourceLine",
          "sourceText",
          "productText",
          "quantity",
          "unitText",
          "uncertain",
          "quantityText",
          "quantityStatus",
        ],
        additionalProperties: false,
      },
    },
  },
  required: ["detectedRestaurant", "unreadableContent", "lines"],
  additionalProperties: false,
};
const equivalents = {
  kg: "kg",
  kgs: "kg",
  kilogram: "kg",
  kilograms: "kg",
  公斤: "kg",
  千克: "kg",
  g: "g",
  gm: "g",
  gms: "g",
  gram: "g",
  grams: "g",
  克: "g",
  包: "包",
  pack: "包",
  packs: "包",
  pkt: "包",
  pkts: "包",
  packet: "包",
  packets: "包",
  箱: "箱",
  box: "箱",
  boxes: "箱",
  粒: "粒",
  piece: "粒",
  pieces: "粒",
  pcs: "粒",
  pc: "粒",
  biji: "粒",
  条: "条",
  支: "支",
};
const normalizeUnit = (value, product) => {
  if (!value) return "";
  const label = normalizeName(value);
  if (
    (label === "排" || label === "盒") &&
    product?.units.some((unit) => unit.orderUnit === "箱") &&
    [product.name, ...product.aliases].some((name) =>
      /^(?:鸡蛋(?:\s*[a-z])?|(?:chicken\s+)?eggs?(?:\s*[a-z])?)$/iu.test(
        normalizeName(name),
      ),
    )
  )
    return "箱";
  return equivalents[label] ?? "";
};
function sourceLines(text) {
  return text
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((text, index) => ({
      text: text.trim(),
      line: index + 1,
    }))
    .filter((l) => l.text.length > 0);
}
function requirementText(source) {
  return source
    .normalize("NFKC")
    .trim()
    .replace(/^(?:\(?\d{1,3}\s*[)、]|\d{1,3}\.(?!\d))\s*/u, "")
    .replace(/^[•*+-]\s+/u, "");
}
function exactProductLabel(label, products) {
  const term = normalizeName(label);
  return products.some(
    (product) =>
      product.active &&
      [product.name, ...product.aliases].some(
        (name) => normalizeName(name) === term,
      ),
  );
}
function blankRequirement(source, products) {
  const content = requirementText(source);
  const match = content.match(/^(.+?)\s*[-–—:：]\s*$/u);
  if (!match || /[?？]|unreadable|看不清|无法辨认|模糊/i.test(content))
    return null;
  const label = match[1].trim();
  if (/\d/.test(label) && !exactProductLabel(label, products)) return null;
  return label;
}
function parseTextLocally(text, products) {
  const pattern = new RegExp(
    `^(.+?)\\s*(?:[-–—x×:：]\\s*)?(\\d+(?:\\.\\d+)?)\\s*([\\p{L}]+)?$`,
    "iu",
  );
  return buildReview(
    {
      detectedRestaurant: null,
      unreadableContent: false,
      lines: sourceLines(text).map(({ text: source, line }) => {
        const content = requirementText(source);
        const blank = blankRequirement(source, products);
        const match =
          blank || exactProductLabel(content, products)
            ? null
            : content.match(pattern);
        const label = blank ?? match?.[1].trim() ?? content;
        return {
          sourceLine: line,
          sourceText: source,
          productText: label.length <= 100 ? label : null,
          quantity: match?.[2] ?? null,
          unitText: match?.[3] ?? null,
          uncertain: false,
        };
      }),
    },
    text,
    products,
  );
}
function matchProduct(term, products) {
  const normalized = normalizeName(term);
  if (!normalized)
    return {
      id: "",
      by: "unknown",
      candidates: [],
    };
  const active = products.filter((p) => p.active);
  const names = active.filter((p) => normalizeName(p.name) === normalized);
  if (names.length === 1)
    return {
      id: names[0].id,
      by: "name",
      candidates: [names[0].id],
    };
  const aliases = active.filter((p) =>
    p.aliases.some((a) => normalizeName(a) === normalized),
  );
  if (aliases.length === 1)
    return {
      id: aliases[0].id,
      by: "alias",
      candidates: [aliases[0].id],
    };
  if (aliases.length > 1)
    return {
      id: "",
      by: "ambiguous",
      candidates: aliases.map((p) => p.id),
    };
  if (/\p{Script=Han}/u.test(normalized) && /[a-z]/i.test(normalized)) {
    const fragments = [
      normalized.replace(/[a-z][a-z\s'-]*/gi, " ").trim(),
      normalized
        .replace(/[^a-z\s'-]/gi, " ")
        .replace(/\s+/g, " ")
        .trim(),
    ];
    const matches = active.filter((p) =>
      fragments.some(
        (part) =>
          part &&
          [p.name, ...p.aliases].some((name) => normalizeName(name) === part),
      ),
    );
    if (matches.length === 1)
      return {
        id: matches[0].id,
        by: "alias",
        candidates: [matches[0].id],
      };
    if (matches.length > 1)
      return {
        id: "",
        by: "ambiguous",
        candidates: matches.map((p) => p.id),
      };
  }
  const suggestions = active
    .filter((p) =>
      [p.name, ...p.aliases].some((name) => {
        const candidate = normalizeName(name);
        return (
          normalized.length >= 2 &&
          (candidate.includes(normalized) || normalized.includes(candidate))
        );
      }),
    )
    .slice(0, 5);
  return {
    id: "",
    by: suggestions.length ? "suggested" : "unknown",
    candidates: suggestions.map((p) => p.id),
  };
}
function blankLine(
  sourceText = "",
  sourceLine = 0,
  id = `manual-${Date.now()}`,
) {
  return {
    id,
    sourceLine,
    sourceText,
    productText: "",
    productId: "",
    quantity: "",
    unit: "",
    matchedBy: "manual",
    candidates: [],
    extractionIssues: [],
    disposition: "item",
    ignoreReason: "",
    reviewed: false,
    saveAlias: false,
  };
}
function literalQuantity(value, source) {
  const tokens = source.match(/\d+(?:\.\d+)?/g) ?? [];
  return tokens.some((token) => {
    try {
      return quantity(token) === quantity(value);
    } catch {
      return false;
    }
  });
}
function buildReview(result, text, products) {
  const originals = text === null ? null : sourceLines(text);
  const proposals = [];
  if (originals) {
    for (const original of originals) {
      const entries = result.lines.filter(
        (line) => line.sourceLine === original.line,
      );
      if (!entries.length)
        proposals.push({
          raw: null,
          source: original.text,
          line: original.line,
        });
      else
        for (const raw of entries)
          proposals.push({
            raw,
            source: original.text,
            line: original.line,
          });
    }
  } else
    result.lines.forEach((raw) =>
      proposals.push({
        raw,
        source:
          raw.quantityText && !raw.sourceText.includes(raw.quantityText)
            ? `${raw.sourceText} ${raw.quantityText}`
            : raw.sourceText,
        line: raw.sourceLine,
      }),
    );
  return proposals.map(({ raw, source, line }, index) => {
    const entry = blankLine(source, line, `line-${index + 1}`);
    const content = requirementText(source);
    const blank = text !== null ? blankRequirement(source, products) : null;
    if (blank !== null) {
      entry.productText = blank.length <= 100 ? blank : "";
      entry.disposition = "ignored";
      entry.ignoreReason = "数量栏空白，本次未订购";
      return entry;
    }
    if (!raw) {
      entry.extractionIssues.push("此原文行未被模型识别，请手动处理或明确忽略");
      return entry;
    }
    if (
      text === null &&
      raw.quantityStatus === "blank" &&
      !raw.uncertain &&
      !raw.quantity &&
      !raw.unitText &&
      !raw.quantityText?.trim() &&
      !/\d/.test(content) &&
      !/[?？]|unreadable|看不清|无法辨认|模糊/i.test(source)
    ) {
      entry.productText = raw.productText ?? "";
      entry.disposition = "ignored";
      entry.ignoreReason = "数量栏空白，本次未订购";
      return entry;
    }
    const evidence = normalizeName(source);
    const productText = raw.productText ?? "";
    entry.productText = productText;
    const issues = [];
    if (originals && normalizeName(raw.sourceText) !== evidence)
      issues.push("模型原文与粘贴内容不一致，请逐项核对");
    const groundedProduct =
      productText && evidence.includes(normalizeName(productText));
    const quantityEvidence = groundedProduct
      ? normalizeName(content).replace(normalizeName(productText), "")
      : content;
    const match = matchProduct(groundedProduct ? productText : "", products);
    entry.productId = match.id;
    entry.matchedBy = match.by;
    entry.candidates = match.candidates;
    if (productText && !groundedProduct)
      issues.push("商品文字无法在原文中核实，请手动选择");
    const cell =
      text === null && raw.quantityText?.trim()
        ? raw.quantityText.trim().match(/^(\d+(?:\.\d+)?)\s*([^\d\s]+)?$/u)
        : null;
    const rawQuantity = cell?.[1] ?? raw.quantity;
    const rawUnit = cell ? (cell[2] ?? null) : raw.unitText;
    if (rawQuantity) {
      try {
        const q = quantity(rawQuantity);
        if (
          !literalQuantity(q, quantityEvidence) ||
          /\d+\.(?!\d)|\d+,\d/.test(quantityEvidence)
        )
          issues.push("数量不完整或无法核实，请手动填写");
        else entry.quantity = q;
      } catch {
        issues.push("数量无效，请手动填写");
      }
    }
    const product = products.find((p) => p.id === entry.productId);
    const normalized = normalizeUnit(rawUnit, product);
    const unitLiteral = rawUnit
      ? normalizeName(rawUnit).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
      : "";
    const unitEvidence =
      unitLiteral &&
      new RegExp(
        `(?:\\d\\s*${unitLiteral}(?![a-z])|(?<![a-z])${unitLiteral}\\s*\\d)`,
        "iu",
      ).test(quantityEvidence);
    if (normalized && unitEvidence) {
      entry.unit = normalized;
      if (normalizeUnit(rawUnit) !== normalized)
        entry.unitNote = `原单单位 ${rawUnit}，按箱处理`;
    } else if (rawUnit) issues.push("单位无法核实或无法换算，请手动选择");
    const units = [...new Set(product?.units.map((u) => u.orderUnit) ?? [])];
    if (
      !entry.unit &&
      !rawUnit &&
      entry.quantity &&
      units.length === 1 &&
      new RegExp(`\\d(?:\\.\\d+)?\\s*$`).test(quantityEvidence)
    ) {
      entry.unit = units[0];
      entry.unitNote = "沿用商品已设单位";
    }
    if (entry.quantity && isWeight(entry.unit) && !units.includes(entry.unit)) {
      const weights = units.filter(isWeight);
      if (weights.length === 1) {
        const original = `${entry.quantity} ${entry.unit}`;
        try {
          const converted = quantity(
            convertWeight(entry.quantity, entry.unit, weights[0]),
          );
          entry.quantity = converted;
          entry.unit = weights[0];
          entry.unitNote = `原单 ${original}`;
        } catch {
          issues.push("重量换算超出数量范围，请手动核对");
        }
      }
    }
    if (entry.unit && !isWeight(entry.unit) && entry.quantity.includes(".")) {
      entry.quantity = "";
      issues.push("按件商品的数量需要人工确认");
    }
    if (raw.uncertain || raw.quantityStatus === "unreadable")
      issues.push("模型标记内容不确定，请对照原文核对");
    entry.extractionIssues = issues;
    return entry;
  });
}
function lineProblems(line, products) {
  if (line.disposition === "ignored")
    return line.ignoreReason.trim() ? [] : ["请填写忽略原因"];
  const errors = [];
  const product = products.find((p) => p.id === line.productId && p.active);
  if (!product) errors.push("请选择商品");
  try {
    quantity(line.quantity);
  } catch {
    errors.push("请填写有效数量");
  }
  if (!line.unit) errors.push("请选择订购单位");
  else if (product && !product.units.some((u) => u.orderUnit === line.unit))
    errors.push("商品未设置此订购单位");
  if (
    line.unit &&
    !isWeight(line.unit) &&
    line.quantity &&
    Number(line.quantity) % 1 !== 0
  )
    errors.push("按件数量必须是整数");
  return errors;
}

module.exports = {
  isValidExtraction,
  extractionSchema,
  EXTRACTION_JSON_SCHEMA,
  normalizeName,
  buildReview,
  lineProblems,
  normalizeUnit,
  matchProduct,
  parseTextLocally,
};
