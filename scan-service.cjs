'use strict';

const {createHash, randomUUID} = require('node:crypto');
const {mkdirSync} = require('node:fs');
const path = require('node:path');
const TextOrder = require('./text-order.js');
const OrderCatalog = require('./order-catalog.js');

const maximumImage = 5 * 1024 * 1024;
const quotaDay = new Intl.DateTimeFormat('en-CA', {timeZone: 'America/Los_Angeles'});
const hash = value => createHash('sha256').update(value).digest('hex');

function failure(code, statusCode, message, retryAfter = 0) {
  return Object.assign(new Error(message), {code, statusCode, retryAfter});
}

function invalid(message) { return failure('invalid_input', 400, message); }

// Raster checks and prepared dimensions follow ShopHelper d62d3ed, imports.server.ts.
async function prepareImage(image) {
  if (!image || !['image/png','image/jpeg','image/webp'].includes(image.mimeType) ||
      typeof image.data !== 'string' || !image.data.length || image.data.length > Math.ceil(maximumImage / 3) * 4 ||
      !/^[A-Za-z0-9+/]+={0,2}$/.test(image.data)) throw invalid('请选择 5 MB 以内的 PNG、JPG 或 WebP 截图。');
  const bytes = Buffer.from(image.data, 'base64');
  if (!bytes.length || bytes.length > maximumImage || bytes.toString('base64') !== image.data) throw invalid('图片编码或大小无效。');
  const sharp = require('sharp');
  const {preparedImageSize} = require('./image-size.js');
  try {
    const raster = sharp(bytes, {limitInputPixels: 24000000, animated: false});
    const meta = await raster.metadata();
    if ('image/' + meta.format !== image.mimeType || (meta.pages || 1) !== 1 ||
        !meta.width || !meta.height || meta.width > 20000 || meta.height > 20000 ||
        meta.width * meta.height > 24000000) throw invalid('图片格式或尺寸不支持。');
    const rotated = meta.orientation >= 5;
    const size = preparedImageSize(rotated ? meta.height : meta.width, rotated ? meta.width : meta.height);
    const clean = await raster.rotate().resize(size).jpeg({quality:94}).toBuffer();
    if (clean.length > maximumImage * 2) throw invalid('截图过大，请裁剪后再试。');
    return {mimeType:'image/jpeg', data:clean.toString('base64')};
  } catch (error) {
    throw failure('image_invalid', 400, error.statusCode || error.message?.startsWith('截图太长') ? error.message : '图片无法读取，请重新选择截图。');
  }
}

// One loopback service per shop. SQLite transactions also protect concurrent processes
// sharing the same private directory and retain quota reservations after an interruption.
function createScanService(directory, options = {}) {
  const engine = options.engine || require('./ai-engine.cjs');
  const now = options.now || Date.now;
  const cloud = options.cloudDb && require('./scan-cloud.cjs').createCloudScans(options.cloudDb,{engine,now,quotaDay,failure});
  const pending = new Map();
  let db;
  function store() {
    if (db) return db;
    mkdirSync(directory, {recursive:true});
    const {DatabaseSync} = require('node:sqlite');
    db = new DatabaseSync(path.join(directory, 'recognition.sqlite'));
    db.exec(`PRAGMA busy_timeout=3000;
      CREATE TABLE IF NOT EXISTS cache (id TEXT PRIMARY KEY, result TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS attempts (id TEXT PRIMARY KEY, content TEXT NOT NULL, started INTEGER NOT NULL,
        day TEXT NOT NULL, charged INTEGER NOT NULL, result TEXT, error TEXT);
      CREATE INDEX IF NOT EXISTS attempts_content ON attempts(content, started);
      CREATE TABLE IF NOT EXISTS limits (id INTEGER PRIMARY KEY, until_ms INTEGER NOT NULL);`);
    return db;
  }
  function transaction(action) {
    const conn = store();
    conn.exec('BEGIN IMMEDIATE');
    try { const value = action(conn); conn.exec('COMMIT'); return value; }
    catch (error) { conn.exec('ROLLBACK'); throw error; }
  }
  function reserve(id, content, force, config) {
    return transaction(conn => {
      const time = now();
      const prior = conn.prepare('SELECT * FROM attempts WHERE id=?').get(id);
      if (prior) {
        if (prior.content !== content) throw failure('conflict',409,'此操作编号已用于其他内容。');
        if (prior.result) return {raw:JSON.parse(prior.result), cached:true};
        if (prior.error) {
          const saved = JSON.parse(prior.error);
          throw failure(saved.code,saved.status,saved.message,saved.until ? Math.max(0,Math.ceil((saved.until-time)/1000)) : 0);
        }
        if (time - prior.started >= 70000) throw failure('interrupted',409,'上次识别已中断，请手动重试。');
        throw failure('in_progress',409,'上次识别尚未确认完成，请稍后手动重试。');
      }
      if (!force) {
        const cached = conn.prepare('SELECT result FROM cache WHERE id=?').get(content);
        if (cached && engine.isValidExtraction(JSON.parse(cached.result))) {
          conn.prepare('INSERT INTO attempts VALUES(?,?,?,?,0,?,NULL)').run(id,content,time,quotaDay.format(time),cached.result);
          return {raw:JSON.parse(cached.result), cached:true};
        }
      }
      if (!config.enabled) throw failure('disabled',503,config.reason);
      if (conn.prepare('SELECT 1 FROM attempts WHERE content=? AND result IS NULL AND error IS NULL AND started>?')
          .get(content,time-70000)) throw failure('in_progress',409,'同一内容正在识别，请稍候。');
      const until = conn.prepare('SELECT until_ms FROM limits WHERE id=1').get()?.until_ms || 0;
      if (until > time) throw failure('cooldown',429,'识别正在冷却，可手动核对。',Math.ceil((until-time)/1000));
      const day = quotaDay.format(time);
      const recent = conn.prepare('SELECT count(*) AS n FROM attempts WHERE charged=1 AND started>?').get(time-60000).n;
      const daily = conn.prepare('SELECT count(*) AS n FROM attempts WHERE charged=1 AND day=?').get(day).n;
      if (recent >= config.maxRpm) throw failure('rate_limit',429,'已达到每分钟识别上限，可手动核对。');
      if (daily >= config.maxRpd) throw failure('daily_limit',429,'已达到今日识别上限，可手动核对。');
      conn.prepare('INSERT INTO attempts VALUES(?,?,?,?,1,NULL,NULL)').run(id,content,time,day);
      return null;
    });
  }
  async function recognize(id, content, force, config, input, checkReview) {
    const existing = pending.get(id);
    if (existing) {
      if (existing.content !== content) throw failure('conflict',409,'此操作编号已用于其他内容。');
      return existing.promise;
    }
    const promise = (async () => {
      const prior = cloud ? await cloud.reserve(id,content,force,config) : reserve(id,content,force,config);
      if (prior) return prior;
      try {
        const raw = await engine.requestExtraction(input);
        checkReview(raw);
        const encoded = JSON.stringify(raw);
        if (cloud) await cloud.complete(id,encoded);
        else transaction(conn => {
          conn.prepare('INSERT OR REPLACE INTO cache VALUES(?,?)').run(content,encoded);
          conn.prepare('UPDATE attempts SET result=? WHERE id=?').run(encoded,id);
        });
        return {raw,cached:false};
      } catch (error) {
        const code = ['quota','access','model','api','invalid_output','incomplete','network','disabled'].includes(error.code) ? error.code : 'interrupted';
        const retry = code === 'quota' ? Math.max(1,Math.min(86400,error.cooldownSeconds || 60)) : 0;
        const status = code === 'quota' ? 429 : code === 'disabled' ? 503 : 502;
        const message = code === 'interrupted' ? '识别中断，草稿已保留。' : error.message;
        const until = retry ? now() + retry * 1000 : 0;
        if (cloud) await cloud.fail(id,{code,status,message,until});
        else transaction(conn => {
          conn.prepare('UPDATE attempts SET error=? WHERE id=?').run(JSON.stringify({code,status,message,until}),id);
          if (until) conn.prepare('INSERT INTO limits VALUES(1,?) ON CONFLICT(id) DO UPDATE SET until_ms=max(until_ms,excluded.until_ms)').run(until);
        });
        throw failure(code,status,message,retry);
      }
    })();
    pending.set(id,{content,promise});
    try { return await promise; } finally { pending.delete(id); }
  }
  async function scan(body, catalog, actor='') {
    if (!body || !['text','image'].includes(body.sourceType)) throw invalid('请选择文字或截图。');
    if (body.consent !== true || body.privacyVersion !== 'gemini-unpaid-2026-11-v1') {
      throw failure('consent',400,'发送前请确认已去除敏感资料并同意交给 Gemini 识别。');
    }
    const restaurant = catalog.restaurants.find(r => r.id === body.restaurantId && r.active);
    if (!restaurant) throw invalid('请选择已启用的餐馆。');
    const id = body.requestId === undefined ? randomUUID() : body.requestId;
    if (typeof id !== 'string' || !/^[a-zA-Z0-9-]{16,100}$/.test(id)) throw invalid('操作编号无效。');
    const protectedLines = body.protectedLines ?? [];
    if (!Array.isArray(protectedLines) || protectedLines.length > 200 ||
        !protectedLines.every(n => Number.isInteger(n) && n >= 1 && n <= 200)) throw invalid('原文行号无效。');
    const local = [];
    const input = {sourceType:body.sourceType, catalog, restaurantId:restaurant.id};
    const config = engine.extractionConfig();
    let fingerprint;
    if (body.sourceType === 'text') {
      if (typeof body.sourceText !== 'string' || !body.sourceText.trim()) throw invalid('请先填写订单原文。');
      let parsed;
      try { parsed = TextOrder.parse(body.sourceText,catalog,restaurant); } catch (error) { throw invalid(error.message); }
      const protectedSet = new Set(protectedLines);
      input.sourceText = body.sourceText;
      input.textLines = [];
      for (const line of parsed) {
        if (line.status === 'review' && !protectedSet.has(line.lineNumber)) input.textLines.push({lineNumber:line.lineNumber,text:line.source});
        else local.push({sourceLine:line.lineNumber,sourceText:line.source,name:line.name,
          productId:OrderCatalog.lookup(catalog.products,line.name)?.id || '',quantity:line.quantity,unit:line.unit,status:line.status,issues:[]});
      }
      if (!input.textLines.length) return {rows:local,detectedRestaurant:null,warning:false,cached:false};
      fingerprint = input.textLines.map(line => [line.lineNumber,line.text]);
    } else {
      input.image = await prepareImage(body.image);
      fingerprint = hash(Buffer.from(input.image.data,'base64'));
    }
    const content = hash(JSON.stringify([...(actor ? [actor] : []),config.model,engine.PROMPT_VERSION,engine.SCHEMA_VERSION,body.sourceType,fingerprint]));
    let reviewed;
    function checkReview(raw) {
      if (!engine.isValidExtraction(raw)) throw failure('invalid_output',502,'识别结果无效，请手动核对。');
      try { reviewed = engine.reviewExtraction(raw,input); }
      catch { throw failure('invalid_output',422,'识别项目太多或没有可读内容，请手动处理。'); }
      if (!reviewed.lines.length || reviewed.lines.length + local.length > 200) {
        throw failure('invalid_output',422,'识别项目太多或没有可读内容，请手动处理。');
      }
    }
    const {raw,cached} = await recognize(id,content,body.force === true,config,input,checkReview);
    if (!reviewed) checkReview(raw);
    const remote = reviewed.lines.map(line => ({sourceLine:line.lineNumber,sourceText:line.source,name:line.name,
      productId:line.productId,quantity:line.quantity,unit:line.unit,status:line.status,issues:line.issues,
      unitNote:line.unitNote,productText:line.productText,candidates:line.candidates,ignoreReason:line.ignoreReason}));
    const rows = body.sourceType === 'text' ? [...local,...remote].sort((a,b) => a.sourceLine-b.sourceLine) : remote;
    return {rows,warning:reviewed.warning,detectedRestaurant:reviewed.detectedRestaurant,cached};
  }
  return {scan, close() { db?.close(); db = null; }};
}
module.exports = {createScanService,prepareImage};
