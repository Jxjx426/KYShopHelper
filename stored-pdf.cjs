'use strict';

const {createHash} = require('node:crypto');

// ShopHelper d62d3ed stores the signed-off bytes inline or as ordered,
// content-addressed parts (documents.server.ts and file-store.server.ts).
const maxBytes = 128 * 1024 * 1024;

function unavailable() {
  return Object.assign(new Error('暂时无法读取正式送货单原件，请稍后再试。'), {statusCode:503});
}

function storage() {
  const endpoint = new URL(process.env.SUPABASE_URL);
  const bucket = process.env.SUPABASE_STORAGE_BUCKET || 'shop-private';
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (endpoint.protocol !== 'https:' || !endpoint.hostname.endsWith('.supabase.co') ||
      !key || !/^[a-zA-Z0-9_.-]+$/.test(bucket) || ['.','..'].includes(bucket)) throw unavailable();
  const headers = {apikey:key};
  if (!key.startsWith('sb_secret_')) headers.Authorization = 'Bearer ' + key;
  return {headers,base:endpoint.origin + '/storage/v1/object/' + bucket + '/'};
}

async function readParts(row) {
  const size = Number(row.size);
  if (row.mime !== 'application/pdf' || row.pdf_asset_id !== row.pdf_sha256 ||
      !Number.isSafeInteger(size) || size <= 0 || size > maxBytes ||
      !Array.isArray(row.parts) || !row.parts.length) throw unavailable();
  const {base,headers}=storage();

  const chunks = [];
  let received = 0;
  const signal = AbortSignal.timeout(60000);
  for (const [index,part] of row.parts.entries()) {
    if (part.path !== 'objects/' + row.pdf_asset_id + '/' + index ||
        !Number.isSafeInteger(part.size) || part.size <= 0 || received + part.size > size) throw unavailable();
    const url = base + part.path;
    const response = await fetch(url,{headers,signal,redirect:'error'});
    if (!response.ok) throw unavailable();
    let remaining = part.size;
    for await (const chunk of response.body) {
      remaining -= chunk.length;
      if (remaining < 0) throw unavailable();
      chunks.push(chunk);
    }
    if (remaining !== 0) throw unavailable();
    received += part.size;
  }
  if (received !== size) throw unavailable();
  return Buffer.concat(chunks,size);
}

async function officialNote(tx,orderId) {
  const {rows} = await tx.query(`
    SELECT o.finalized_document_id,d.number,d.pdf,d.pdf_sha256,d.pdf_asset_id,
           a.mime,a.size,a.parts
    FROM shop_private.orders o
    LEFT JOIN shop_private.documents d ON d.id=o.finalized_document_id
      AND d.order_id=o.id AND d.superseded_at IS NULL
    LEFT JOIN shop_private.file_assets a ON a.id=d.pdf_asset_id
    WHERE o.id=$1 AND o.deleted_at IS NULL
  `,[orderId]);
  const row = rows[0];
  if (!row) throw Object.assign(new Error('找不到这张订单。'),{statusCode:404});
  if (row.finalized_document_id === null) return null;
  return readOriginal(row);
}

async function readOriginal(row) {
  try {
    if (!row.number || !/^[a-f0-9]{64}$/.test(row.pdf_sha256)) throw unavailable();
    const bytes = row.pdf == null ? await readParts(row) : Buffer.from(row.pdf);
    if (bytes.length > maxBytes || !bytes.subarray(0,5).equals(Buffer.from('%PDF-')) ||
        createHash('sha256').update(bytes).digest('hex') !== row.pdf_sha256) throw unavailable();
    return {bytes,number:row.number};
  } catch {
    throw unavailable();
  }
}

// Same content-addressed layout and quota reserves as ShopHelper's file-store.server.ts.
// A failed transaction can leave an object in storage. Reuse it only after
// reading the bytes back and verifying the digest, never overwriting it.
async function storePdf(tx,bytes) {
  const digest=createHash('sha256').update(bytes).digest('hex');
  if (tx.backend==='memory') return {digest,bytes,assetId:null};
  const existing=(await tx.query('SELECT mime,size,parts FROM file_assets WHERE id=$1',[digest])).rows[0];
  if (existing) {
    await readOriginal({...existing,number:'existing',pdf_asset_id:digest,pdf_sha256:digest});
    return {digest,bytes:null,assetId:digest};
  }
  const usage=(await tx.query(`SELECT (SELECT coalesce(sum(size),0) FROM file_assets) AS used,
    (SELECT coalesce(sum(size),0) FROM staged_uploads) AS staged`)).rows[0];
  const after=Number(usage.used)+bytes.length;
  if (bytes.length>maxBytes || after>700*1024*1024 || after+Number(usage.staged)>900*1024*1024)
    throw Object.assign(Error('云端文件容量不足，请联系店主。'),{statusCode:507,code:'storage_full'});
  const parts=[];
  try {
    const {base,headers}=storage();
    const chunkSize=bytes.length>40*1024*1024 ? 8*1024*1024 : bytes.length;
    for (let offset=0;offset<bytes.length;offset+=chunkSize) {
      const chunk=bytes.subarray(offset,offset+chunkSize);
      const path='objects/'+digest+'/'+parts.length;
      const result=await fetch(base+path,{method:'POST',headers:{...headers,'Content-Type':'application/pdf','x-upsert':'false'},
        body:chunk,signal:AbortSignal.timeout(60000),redirect:'error'});
      await result.body?.cancel();
      if (!result.ok && ![400,409].includes(result.status)) throw unavailable();
      parts.push({path,size:chunk.length});
    }
    await readOriginal({number:'new',pdf_asset_id:digest,pdf_sha256:digest,mime:'application/pdf',size:bytes.length,parts});
  } catch {
    throw Object.assign(Error('云端 PDF 保存或校验失败，请重新打开送货单后重试。'),{statusCode:503,code:'storage_error'});
  }
  await tx.query(`INSERT INTO file_assets(id,mime,size,parts,kind)
    VALUES($1,'application/pdf',$2,$3,'business')`,[digest,bytes.length,JSON.stringify(parts)]);
  return {digest,bytes:null,assetId:digest};
}

module.exports = {officialNote,readOriginal,storePdf};
