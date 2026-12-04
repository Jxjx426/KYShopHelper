'use strict';

const http = require('node:http');
const fs = require('node:fs/promises');
const path = require('node:path');
try {
  process.loadEnvFile(path.join(__dirname, '.env.local'));
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
}
const { createCatalogStore } = require('./catalog.js');
const { createScanService } = require('./scan-service.cjs');
const notes = require('./note-response.cjs');

const pages = new Map([
  ['node_modules/pdfjs-dist/legacy/build/pdf.mjs','text/javascript'],
  ['node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs','text/javascript'],
  ['fulfillment.js','text/javascript'],
  ['delivery.js','text/javascript'],
  ['index.html', 'text/html'],
  ['styles.css', 'text/css'],
  ['auth.js','text/javascript'],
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
  ['text-intake.css', 'text/css'],
  ['image-size.js', 'text/javascript'],
  ['scan-image.js', 'text/javascript'],
  ['scan-intake.js', 'text/javascript'],
  ['scan-intake.css', 'text/css']
]);
const host = '127.0.0.1';
const port = Number(process.env.PORT || 4173);
const directory = process.env.KYSHOP_DATA_DIR || path.join(__dirname, '.private');
const catalog = createCatalogStore(path.join(directory, 'catalog.json'));
const scanner = createScanService(directory);
let book;
const livePort=Number(process.env.KYSHOP_LIVE_PORT || 0);

function sendJson(response, status, payload) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff', 'Cross-Origin-Resource-Policy': 'same-origin' });
  response.end(JSON.stringify(payload));
}

async function readJson(request, limit) {
  let size = 0;
  const chunks = [];
  for await (const chunk of request) {
    size += chunk.length;
    if (size > limit) throw Object.assign(new Error('资料过大。'), {statusCode: 413,code:'invalid_input'});
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw Object.assign(new Error('资料格式无效。'), {statusCode: 400}); }
}

const team=require('./team.cjs').teamConfig(directory);
async function handle(request, response) {
  const route = request.url.split('?')[0];
  const role=team ? team.role(request.headers.authorization) : 'owner';
  if (!role) {
    response.setHeader('WWW-Authenticate','Basic realm="ShopHelper", charset="UTF-8"');
    return sendJson(response,401,{error:'Sign in'});
  }
  if (route.startsWith('/api/')) {
    const localPort = server.address().port;
    const authority = request.headers.host;
    const allowed=team ? authority===team.origin.host : ['127.0.0.1:' + localPort, 'localhost:' + localPort].includes(authority);
    const origin=team ? team.origin.origin : 'http://' + authority;
    if (!allowed ||
        request.headers['sec-fetch-site'] === 'cross-site' ||
        (request.headers.origin && request.headers.origin !== origin)) {
      return sendJson(response, 403, { error: '请从本机单簿打开。' });
    }
    try {
      if (route==='/api/role') return sendJson(response,200,{role,cloud:false,livePort:team ? 0 : livePort});
      if (route==='/api/note-index' && request.method==='GET') {
        book ||= require('./shared.cjs').openBook(directory);
        return sendJson(response,200,book.noteIndex());
      }
      if (route==='/api/note' && request.method==='GET') {
        book ||= require('./shared.cjs').openBook(directory);
        const {items,lang}=notes.parameters(request.url);
        const sources=notes.selectSources(items,day=>book.list(day),false,lang);
        if (lang==='en') {
          const names=new Map(catalog.read().products.map(p=>[p.id,p.english_name]));
          for (const {orders} of sources) for (const order of orders) {
            for (const line of order.lines) line.english_name=names.get(line.productId);
          }
        }
        return await notes.sendNote(response,sources,request.url);
      }
      if (route==='/api/history') {
        book ||= require('./shared.cjs').openBook(directory);
        return sendJson(response,200,book.history());
      }
      if (role!=='owner' && route==='/api/catalog' && request.method!=='GET') return sendJson(response,403,{error:'Owner only'});
      if (route === '/api/orders') {
        book ||= require('./shared.cjs').openBook(directory);
        if (request.method === 'GET') return sendJson(response,200,book.list(new URL(request.url,'http://localhost').searchParams.get('day')));
      }
      if (route === '/api/catalog' && request.method === 'GET') return sendJson(response, 200, catalog.read());
      if (request.method !== 'POST') return sendJson(response, 405, { error: '操作无效。' });
      if (request.headers['content-type']?.split(';')[0] !== 'application/json') {
        return sendJson(response, 415, { error: '请使用 JSON 资料。' });
      }
      const change = await readJson(request, route === '/api/scan' ? 7 * 1024 * 1024 : 1024 * 1024);
      if (!change || typeof change !== 'object') return sendJson(response, 400, {error:'缺少资料。'});
      if (route === '/api/orders') return sendJson(response,200,book.write(change));
      if (route === '/api/scan') return sendJson(response, 200, await scanner.scan(change,catalog.read()));
      return sendJson(response, 200, catalog.save(change));
    } catch (error) {
      const status = error.statusCode || 500;
      if (route === '/api/scan') {
        if (error.retryAfter) response.setHeader('Retry-After',String(error.retryAfter));
        return sendJson(response, status, {code:error.statusCode ? error.code || 'invalid_input' : 'interrupted',
          error:error.statusCode ? error.message : '未能完成识别，草稿已保留。',retryAfter:error.retryAfter || 0});
      }
      if (route==='/api/orders' && error.code==='discrepancy_required') return sendJson(response,status,{
        code:error.code,token:error.token,message:error.message,messageEn:error.messageEn,error:error.message});
      return sendJson(response, status, {error: status >= 500 ? '无法读写本机店铺资料。' : error.message});
    }
  }
  return servePage(request,response,route);
}
async function servePage(request,response,route) {
  const file = route === '/' ? 'index.html' : route.slice(1).replace(/^pdfjs\//,'node_modules/pdfjs-dist/legacy/build/');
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
}
const server=team ? require('node:https').createServer(team.tls,handle) : http.createServer(handle);
server.on('error', error => {
  console.error(error.code === 'EADDRINUSE' ? '此端口正在使用中。' : error.message);
  process.exitCode = 1;
});
const bindAddress=team && !['localhost','127.0.0.1'].includes(team.origin.hostname) ? '0.0.0.0' : host;
server.listen(team ? Number(team.origin.port || 443) : port, bindAddress, () =>
  console.log('鲜配助手  ' + (team ? team.origin.origin : 'http://' + host + ':' + server.address().port)));

// Keep the original browser origin for local trials. Its auto-import must never
// reach the shop database, including from a tab running an older client.
if (livePort && port && !team) {
  const db=require('./legacy-cloud.cjs').openLegacy();
  const shopId=require('node:crypto').createHash('sha256').update(new URL(process.env.SUPABASE_URL).origin).digest('hex').slice(0,20);
  const dispatch=require('./live-api.cjs').createLiveApi(db,shopId,createScanService(path.join(directory,'live',shopId)));
  const live=http.createServer(async (req,res)=>{
    const route=req.url.split('?')[0];
    const origin='http://'+host+':'+livePort;
    if (req.headers.host!==host+':'+livePort || req.headers['sec-fetch-site']==='cross-site' && req.method!=='GET' ||
        req.headers.origin && req.headers.origin!==origin) return sendJson(res,403,{error:'Invalid origin'});
    if (!route.startsWith('/api/')) return servePage(req,res,route);
    if (!['GET','POST'].includes(req.method)) return sendJson(res,405,{error:'Invalid method'});
    try {
      let body;
      if (req.method==='POST') {
        if (req.headers.origin!==origin || req.headers['content-type']?.split(';')[0]!=='application/json') {
          return sendJson(res,403,{error:'Invalid request'});
        }
        body=await readJson(req,route==='/api/scan' ? 7*1024*1024 : route==='/api/login' ? 4096 : 1024*1024);
        if (!body || typeof body!=='object') return sendJson(res,400,{error:'Invalid input'});
      }
      const result=await dispatch(req,res,route,body);
      if (route==='/api/note') return await notes.sendNote(res,result,req.url);
      if (route==='/api/role') result.localPort=port;
      return sendJson(res,200,result);
    } catch (error) {
      const status=error.statusCode || 503;
      const message=error.statusCode ? error.message : '旧店暂时无法完成操作，请重试。';
      return sendJson(res,status,{cloud:true,error:message,message,code:error.statusCode ? error.code : 'unavailable',
        messageEn:error.statusCode ? error.messageEn : undefined,token:error.statusCode ? error.token : undefined,retryAfter:error.retryAfter || 0});
    }
  });
  live.on('error',()=>console.error('正式单簿启动失败，请检查端口。'));
  live.listen(livePort,host,()=>console.log('正式单簿  http://'+host+':'+livePort));
}
