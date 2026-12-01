'use strict';

const http = require('node:http');
const fs = require('node:fs/promises');
const path = require('node:path');

const pages = new Map([
  ['index.html', 'text/html'],
  ['styles.css', 'text/css'],
  ['app.js', 'text/javascript'],
  ['intake.js', 'text/javascript'],
  ['ledger.js', 'text/javascript']
]);
const host = '127.0.0.1';
const port = Number(process.env.PORT || 4173);
const server = http.createServer(async (request, response) => {
  const route = request.url.split('?')[0];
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
