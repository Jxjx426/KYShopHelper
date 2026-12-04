'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
require('../scan-image.js');

test('rejects animated PNG and WebP originals before the canvas can flatten them', async () => {
  const pngHeader = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const animationChunk = Buffer.concat([Buffer.from([0, 0, 0, 8]), Buffer.from('acTL'), Buffer.alloc(12)]);
  const png = new Blob([pngHeader, animationChunk], {type: 'image/png'});
  const webp = new Blob([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBPANIM'), Buffer.alloc(4)], {type: 'image/webp'});
  await assert.rejects(ScanImage.decode(png), {message: 'image_animated'});
  await assert.rejects(ScanImage.decode(webp), {message: 'image_animated'});
});

test('rejects disguised files and oversized originals before decoding', async () => {
  const svg = new Blob(['<svg/>'], {type: 'image/png'});
  const large = new Blob([new Uint8Array(5 * 1024 * 1024 + 1)], {type: 'image/jpeg'});
  await assert.rejects(ScanImage.decode(svg), {message: 'image_invalid'});
  await assert.rejects(ScanImage.decode(large), {message: 'image_bytes'});
});
