'use strict';

const http = require('node:http');
const fs = require('node:fs/promises');
const path = require('node:path');
const { createCatalogStore } = require('./catalog.js');

const pages = new Map([
  ['index.html', 'text/html'],
  ['styles.css', 'text/css'],
  ['app.js', 'text/javascript'],
  ['i18n.js', 'text/javascript'],
  ['i18n-errors.js', 'text/javascript'],
  ['intake.js', 'text/javascript'],
  ['ledger.js', 'text/javascript'],
  ['settings.js', 'text/javascript'],
  ['settings.css', 'text/css'],
  ['order-catalog.js', 'text/javascript'],
  ['text-order.js', 'text/javascript'],
  ['text-intake.js', 'text/javascript'],
  ['text-intake.css', 'text/css']
]);
const host = '127.0.0.1';
const port = Number(process.env.PORT || 4173);
const catalog = createCatalogStore(path.join(process.env.KYSHOP_DATA_DIR || path.join(__dirname, '.private'), 'catalog.json'));

function sendJson(response, status, payload) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff', 'Cross-Origin-Resource-Policy': 'same-origin' });
  response.end(JSON.stringify(payload));
}

async function readJson(request) {
  let size = 0;
  const chunks = [];
  for await (const chunk of request) {
    size += chunk.length;
    if (size > 1024 * 1024) throw Object.assign(new Error('资料过大。'), {statusCode: 413});
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw Object.assign(new Error('资料格式无效。'), {statusCode: 400}); }
}

const server = http.createServer(async (request, response) => {
  const route = request.url.split('?')[0];
  if (route === '/api/catalog') {
    const localPort = server.address().port;
    const authority = request.headers.host;
    if (!['127.0.0.1:' + localPort, 'localhost:' + localPort].includes(authority) ||
        request.headers['sec-fetch-site'] === 'cross-site' ||
        (request.headers.origin && request.headers.origin !== 'http://' + authority)) {
      return sendJson(response, 403, { error: '请从本机单簿打开。' });
    }
    try {
      if (request.method === 'GET') return sendJson(response, 200, catalog.read());
      if (request.method !== 'POST') return sendJson(response, 405, { error: '操作无效。' });
      if (request.headers['content-type']?.split(';')[0] !== 'application/json') {
        return sendJson(response, 415, { error: '请使用 JSON 资料。' });
      }
      const change = await readJson(request);
      if (!change || typeof change !== 'object') return sendJson(response, 400, {error:'缺少资料。'});
      return sendJson(response, 200, catalog.save(change));
    } catch (error) {
      const status = error.statusCode || 500;
      return sendJson(response, status, {error: status >= 500 ? '无法读写本机店铺资料。' : error.message});
    }
  }
  const file = route === '/' ? 'index.html' : route.slice(1);
  if (!pages.has(file) || !['GET', 'HEAD'].includes(request.method)) {
    response.writeHead(404).end();
    return;
  }
  try {
    const data = await fs.readFile(path.join(__dirname, file));
    response.writeHead(200, { 'Content-Type': pages.get(file) + '; charset=utf-8', 'Cache-Control': 'no-cache' });
    response.end(request.method === 'HEAD' ? undefined : data);
  } catch {
    response.writeHead(500).end();
  }
});
server.on('error', error => {
  console.error(error.code === 'EADDRINUSE' ? '此端口正在使用中。' : error.message);
  process.exitCode = 1;
});
server.listen(port, host, () => console.log('鲜配助手  http://' + host + ':' + server.address().port));
