'use strict';
const fs = require('node:fs');
const path = require('node:path');
const pages = require('../public-files.cjs');
const root = path.resolve(__dirname, '..');
if (!process.argv[2]) throw Error('Pass a fresh output directory outside the shop build');
const out = path.resolve(process.argv[2]);
fs.mkdirSync(out, {recursive: true});
if (fs.readdirSync(out).length) throw Error('Use an empty directory for the public demo');

for (const file of [...pages.keys(), 'demo-store.js', 'demo-browser.js', 'demo.css']) {
  if (['index.html', 'auth.js', 'scan-intake.js', 'scan-image.js', 'image-size.js'].includes(file)) continue;
  const dest = path.join(out, file.replace('node_modules/pdfjs-dist/legacy/build/', 'pdfjs/'));
  fs.mkdirSync(path.dirname(dest), {recursive:true});
  fs.copyFileSync(path.join(root,file),dest);
}
const html = fs.readFileSync(path.join(root,'index.html'),'utf8')
  .replace('lang="zh-Hans"', 'lang="en"')
  .replace(/<title>.*?<\/title>/, '<title>ShopHelper · Demo</title>\n  <link rel="stylesheet" href="demo.css">')
  .replace(/^.*src="(?:scan-intake|scan-image|image-size)\.js".*\n/gm, '')
  .replace('<script defer src="auth.js"></script>', ['demo-store.js','demo/demo-pdf.js','demo-browser.js']
    .map(file => '<script defer src="' + file + '"></script>').join('\n  '));
if (!html.includes('src="demo-browser.js"') || html.includes('src="auth.js"')) throw Error('Check demo entry point');
fs.writeFileSync(path.join(out,'index.html'),html);
require('./build-demo-pdf.cjs')(out);
fs.writeFileSync(path.join(out,'_headers'),`/*
  Cache-Control: no-cache
  X-Content-Type-Options: nosniff
  X-Frame-Options: DENY
  Referrer-Policy: no-referrer
  Content-Security-Policy: default-src 'self'; connect-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; font-src 'self' data: blob:; worker-src 'self' blob:; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'
`);
