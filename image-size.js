"use strict";
// Adapted from the pre-competition ShopHelper prototype, commit d62d3ed.
// https://github.com/Jxjx426/shopHelper/tree/d62d3ed/src/lib (image-limits.ts)
(() => {
  function preparedImageSize(width, height) {
    const scale = Math.min(
      1,
      1600 / width,
      12000 / height,
      Math.sqrt(12000000 / (width * height)),
    );
    if (width * scale < Math.min(width, 900))
      throw new Error("截图太长，缩小后文字难以辨认，请裁剪或分成多张截图");
    return {
      width: Math.max(1, Math.round(width * scale)),
      height: Math.max(1, Math.round(height * scale)),
    };
  }

  if (typeof module !== "undefined" && module.exports) module.exports = { preparedImageSize };
  else globalThis.OrderImageSize = { preparedImageSize };
})();
