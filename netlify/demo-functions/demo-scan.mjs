import {createHmac} from 'node:crypto';
import {getStore} from '@netlify/blobs';
import jpeg from 'jpeg-js';
import engine from '../../ai-engine.cjs';
import TextOrder from '../../text-order.js';
import OrderCatalog from '../../order-catalog.js';

export const config = {path: '/api/scan'};
const day = new Intl.DateTimeFormat('en-CA', {timeZone:'America/Los_Angeles'});
const maxBody = 4500000;

class Failure extends Error {
  constructor(code, status = 400, retryAfter = 0) {
    super(code);
    Object.assign(this, {code, status, retryAfter});
  }
}
function check(condition, code = 'invalid_input') {
  if (!condition) throw new Failure(code);
}
function json(body, status = 200, headers = {}) {
  return Response.json(body, {status, headers: {'Cache-Control':'no-store', ...headers}});
}
async function read(req) {
  check(req.headers.get('content-type')?.split(';')[0].trim().toLowerCase() === 'application/json');
  const origin = req.headers.get('origin');
  if (origin && origin !== new URL(req.url).origin) throw new Failure('access', 403);
  if (Number(req.headers.get('content-length')) > maxBody) throw new Failure('image_bytes', 413);
  const chunks = [];
  let size = 0;
  for await (const chunk of req.body || []) {
    size += chunk.length;
    if (size > maxBody) throw new Failure('image_bytes', 413);
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString()); }
  catch { throw new Failure('invalid_input'); }
}

const label = s => typeof s === 'string' && s.length <= 100 && s.trim().length > 0;
const entity = item => item?.active === true && label(item.id) && label(item.name) &&
  Array.isArray(item.aliases) && item.aliases.length <= 50 && item.aliases.every(label);
function validate(body) {
  check(body?.consent === true && body.privacyVersion === 'gemini-unpaid-2026-11-v1', 'consent');
  check(['image','text'].includes(body.sourceType));
  check(typeof body.requestId === 'string' && /^[a-zA-Z0-9-]{16,100}$/.test(body.requestId));
  const {restaurants, products} = body.catalog || {};
  check(Array.isArray(restaurants) && restaurants.length === 1 && entity(restaurants[0]) &&
    restaurants[0].id === body.restaurantId);
  check(Array.isArray(products) && products.length <= 300 &&
    products.every(p => entity(p) && Array.isArray(p.units) && p.units.length > 0 &&
      p.units.length <= 20 && p.units.every(u => label(u?.orderUnit))) &&
    new Set(products.map(p => p.id)).size === products.length);
}

// The browser crops, masks and flattens all supported formats to JPEG. Decode
// with bounded memory and encode only pixels to discard comments and metadata.
function imageInput(image) {
  check(image?.mimeType === 'image/jpeg' && typeof image.data === 'string', 'image_invalid');
  check(image.data.length <= 4 * 1024 * 1024, 'image_bytes');
  const bytes = Buffer.from(image.data, 'base64');
  check(bytes.length && bytes.toString('base64') === image.data, 'image_invalid');
  try {
    const {width,height,data} = jpeg.decode(bytes, {
      maxResolutionInMP:13, maxMemoryUsageInMB:256, tolerantDecoding:false, useTArray:true
    });
    check(width && height && width <= 1600 && height <= 12000 && width * height <= 12010000);
    const clean = jpeg.encode({width,height,data}, 94).data;
    return {mimeType:'image/jpeg', data:clean.toString('base64')};
  } catch { throw new Failure('image_invalid'); }
}

function selectText(body, input, local) {
  check(typeof body.sourceText === 'string' && body.sourceText.trim());
  const protectedLines = body.protectedLines ?? [];
  check(Array.isArray(protectedLines) && protectedLines.length <= 200 &&
    protectedLines.every(n => Number.isInteger(n) && n >= 1 && n <= 200));
  input.sourceText = body.sourceText;
  input.textLines = [];
  let parsed;
  try { parsed = TextOrder.parse(body.sourceText, input.catalog, input.catalog.restaurants[0]); }
  catch { throw new Failure('invalid_input'); }
  for (const {lineNumber,source,name,quantity,unit,status} of parsed) {
    if (status === 'review' && !protectedLines.includes(lineNumber)) {
      input.textLines.push({lineNumber,text:source});
    } else {
      const productId = OrderCatalog.lookup(input.catalog.products,name)?.id || '';
      local.push({sourceLine:lineNumber,sourceText:source,name,quantity,unit,status,productId,issues:[]});
    }
  }
}

// Listing only skips occupied slots. The conditional write decides who wins
// across concurrent invocations. Failed/ambiguous requests never release slots.
async function available(store, prefix, count, code, retryAfter = 0) {
  const {blobs} = await store.list({prefix:prefix + '/'});
  const used = new Set(blobs.map(b => b.key));
  const keys = Array.from({length:count},(_,i) => prefix + '/' + i).filter(key => !used.has(key));
  const full = new Failure(code,429,retryAfter);
  if (!keys.length) throw full;
  return {keys,full};
}
async function reserve(store, {keys,full}) {
  for (const key of keys) {
    const {modified} = await store.set(key, '1', {onlyIfNew:true});
    if (modified === true) return;
    if (modified !== false) throw new Failure('unavailable',503);
  }
  throw full;
}
async function charge(store, ip, key, now, limits) {
  if (!ip) throw new Failure('unavailable',503);
  const date = day.format(now);
  const client = createHmac('sha256',key).update(date + '/' + ip).digest('hex');
  // Check all windows first so a full minute normally costs no client slots.
  const windows = await Promise.all([
    available(store,'client/' + date + '/' + client,6,'daily_limit'),
    available(store,'minute/' + Math.floor(now/60000),limits.maxRpm,'rate_limit',Math.ceil((60000-now%60000)/1000)),
    available(store,'day/' + date,limits.maxRpd,'daily_limit')
  ]);
  for (const window of windows) await reserve(store,window);
}

export function createHandler({
  env = name => process.env[name],
  store = () => getStore({name:'demo-scan-limits',consistency:'strong'}),
  now = Date.now, fetchImpl = fetch
} = {}) {
  return async (req, context) => {
    try {
      const settings = {
        GEMINI_API_KEY:env('DEMO_GEMINI_API_KEY'),
        GEMINI_FREE_TIER_CONFIRMED:env('DEMO_GEMINI_FREE_TIER_CONFIRMED')
      };
      const limits = engine.extractionConfig(settings);
      if (req.method === 'GET') return json({enabled:limits.enabled});
      if (req.method !== 'POST') return json({code:'invalid_input'},405,{Allow:'GET, POST'});
      if (!limits.enabled) throw new Failure('disabled',503);
      const body = await read(req);
      validate(body);
      const {sourceType,restaurantId,catalog} = body;
      const input = {sourceType,restaurantId,catalog,fetchImpl};
      const local = [];
      if (sourceType === 'text') {
        selectText(body,input,local);
        if (!input.textLines.length) return json({rows:local,warning:false,detectedRestaurant:null,cached:false});
      } else input.image = imageInput(body.image);
      await charge(store(),context.ip,settings.GEMINI_API_KEY.trim(),now(),limits);
      const raw = await engine.requestExtraction(input,settings);
      const {lines,warning,detectedRestaurant} = engine.reviewExtraction(raw,input);
      if (!lines.length || lines.length + local.length > 200) throw new Failure('invalid_output',422);
      const rows = local.concat(lines.map(({lineNumber,source,...row}) =>
        ({sourceLine:lineNumber,sourceText:source,...row}))).sort((a,b) => a.sourceLine-b.sourceLine);
      return json({rows,warning,detectedRestaurant,cached:false});
    } catch (error) {
      let failure = error;
      if (error instanceof engine.ExtractionFailure) {
        failure = new Failure(error.code,error.code === 'quota' ? 429 : 502,error.cooldownSeconds);
      }
      if (!(failure instanceof Failure)) failure = new Failure('unavailable',503);
      const {code,status,retryAfter} = failure;
      return json({code,retryAfter},status,retryAfter ? {'Retry-After':String(retryAfter)} : {});
    }
  };
}
export default createHandler();
