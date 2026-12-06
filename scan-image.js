(() => {
  'use strict';

  const maxBytes = 5 * 1024 * 1024;
  let database;
  function imageStore() {
    if (!database) database = new Promise((resolve, reject) => {
      const request = indexedDB.open('shophelper-scan-images', 1);
      request.onupgradeneeded = () => request.result.createObjectStore('images');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    }).catch(error => { database = null; throw error; });
    return database;
  }
  async function read(id) {
    const db = await imageStore();
    return new Promise((resolve, reject) => {
      const req = db.transaction('images').objectStore('images').get(id);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  async function write(id, record, canWrite = () => true) {
    const db = await imageStore();
    return new Promise((resolve, reject) => {
      if (!canWrite()) { reject(new Error('conflict')); return; }
      const tx = db.transaction('images', 'readwrite');
      const store = tx.objectStore('images');
      if (record === null) store.delete(id);
      else store.put(record, id);
      tx.oncomplete = resolve;
      tx.onabort = tx.onerror = () => reject(tx.error);
    });
  }
  function encoded(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result.split(',')[1]);
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob);
    });
  }

  // A canvas would silently flatten APNG and animated WebP to one frame.
  // Inspect the original container's chunk headers before decoding it.
  async function animated(file) {
    const data = new Uint8Array(await file.arrayBuffer());
    const view = new DataView(data.buffer);
    const tag = offset => String.fromCharCode(...data.subarray(offset, offset + 4));
    const png = [137,80,78,71,13,10,26,10].every((n,i) => data[i] === n);
    const webp = tag(0) === 'RIFF' && tag(8) === 'WEBP';
    const jpeg = data[0] === 255 && data[1] === 216 && data[2] === 255;
    if (!({'image/png': png, 'image/webp': webp, 'image/jpeg': jpeg})[file.type]) throw new Error('image_invalid');
    if (!png && !webp) return false;
    let pos = png ? 8 : 12;
    while (pos + 8 <= data.length) {
      const name = tag(png ? pos + 4 : pos);
      const size = view.getUint32(png ? pos : pos + 4, webp);
      if (png && name === 'acTL' || webp && ['ANIM', 'ANMF'].includes(name)) return true;
      if (webp && name === 'VP8X' && size > 0 && (data[pos + 8] & 2)) return true;
      pos += png ? 12 + size : 8 + size + (size % 2);
    }
    return false;
  }

  async function decode(file) {
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) throw new Error('image_invalid');
    if (file.size > maxBytes) throw new Error('image_bytes');
    if (await animated(file)) throw new Error('image_animated');
    let image;
    try { image = await createImageBitmap(file, {imageOrientation: 'from-image'}); }
    catch { throw new Error('image_invalid'); }
    if (image.width > 20000 || image.height > 20000 || image.width * image.height > 24000000) {
      image.close();
      throw new Error('image_dimensions');
    }
    return image;
  }

  // Crop/mask order, output resolution and JPEG quality follow the pre-event screenshot editor at d62d3ed.
  async function prepare(bitmap, crop, masks) {
    const area = crop || {x: 0, y: 0, width: bitmap.width, height: bitmap.height};
    let size;
    try { size = OrderImageSize.preparedImageSize(area.width, area.height); }
    catch { throw new Error('image_limits'); }
    const canvas = document.createElement('canvas');
    canvas.width = size.width;
    canvas.height = size.height;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, size.width, size.height);
    ctx.scale(size.width / area.width, size.height / area.height);
    ctx.translate(-area.x, -area.y);
    ctx.drawImage(bitmap, 0, 0);
    ctx.fillStyle = '#000';
    for (const mask of masks) ctx.fillRect(mask.x, mask.y, mask.width, mask.height);
    const result = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.94));
    if (!result || result.size > maxBytes) throw new Error('image_bytes');
    return result;
  }

  function editor(bitmap, crop, masks, changed, ui, button) {
    const box = ui('div', 'scan-editor');
    const canvas = ui('canvas');
    I18n.bind(canvas, 'aria-label', '截图裁剪及遮盖预览', 'Screenshot crop and mask preview');
    const scale = Math.min(1, 800 / bitmap.width, 1600 / bitmap.height);
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    let mode = 'crop', start = null, preview = null;
    function draw() {
      const ctx = canvas.getContext('2d');
      ctx.setTransform(canvas.width / bitmap.width, 0, 0, canvas.height / bitmap.height, 0, 0);
      ctx.drawImage(bitmap, 0, 0);
      ctx.fillStyle = '#000';
      for (const mask of masks) ctx.fillRect(mask.x, mask.y, mask.width, mask.height);
      const region = preview || crop;
      if (!region) return;
      ctx.lineWidth = 2 / scale;
      ctx.setLineDash([6 / scale, 4 / scale]);
      ctx.strokeStyle = preview && mode === 'mask' ? '#a5352d' : '#2b7e4a';
      ctx.strokeRect(region.x, region.y, region.width, region.height);
    }
    function point(event) {
      const bounds = canvas.getBoundingClientRect();
      const clamp = (v, max) => Math.min(max, Math.max(0, Math.round(v)));
      return {x: clamp((event.clientX - bounds.left) * bitmap.width / bounds.width, bitmap.width),
        y: clamp((event.clientY - bounds.top) * bitmap.height / bounds.height, bitmap.height)};
    }
    function region(end) {
      return {x: Math.min(start.x, end.x), y: Math.min(start.y, end.y),
        width: Math.abs(start.x - end.x), height: Math.abs(start.y - end.y)};
    }
    canvas.onpointerdown = event => {
      if (!event.isPrimary) return;
      start = point(event);
      canvas.setPointerCapture(event.pointerId);
    };
    canvas.onpointermove = event => {
      if (start && event.isPrimary) { preview = region(point(event)); draw(); }
    };
    canvas.onpointercancel = () => { start = null; preview = null; draw(); };
    canvas.onpointerup = event => {
      if (!start || !event.isPrimary) return;
      const rect = region(point(event));
      start = null; preview = null;
      if (rect.width < 4 || rect.height < 4) { draw(); return; }
      if (mode === 'mask') masks = [...masks, rect];
      else crop = rect;
      draw();
      changed(crop, masks);
    };
    const controls = ui('div', 'scan-tools');
    const cropButton = button('裁剪', 'Crop', () => setMode('crop'));
    const maskButton = button('遮盖', 'Mask', () => setMode('mask'));
    function setMode(value) {
      mode = value;
      cropButton.setAttribute('aria-pressed', String(mode === 'crop'));
      maskButton.setAttribute('aria-pressed', String(mode === 'mask'));
    }
    setMode(mode);
    controls.append(cropButton, maskButton, button('还原图片', 'Reset image', () => {
      crop = null; masks = []; draw(); changed(crop, masks);
    }));
    box.append(controls, ui('p', 'sub', '在图上拖选范围。', 'Drag on the image to select an area.'), canvas);
    draw();
    return box;
  }
  async function clearImages() {
    const db = await imageStore();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('images', 'readwrite');
      tx.objectStore('images').clear();
      tx.oncomplete = resolve;
      tx.onabort = tx.onerror = () => reject(tx.error);
    });
  }
  globalThis.ScanImage = {read, write, encoded, decode, prepare, editor, clearImages};
})();
