'use strict';

const {createHash} = require('node:crypto');

// ShopHelper d62d3ed stores the signed-off bytes inline or as ordered,
// content-addressed parts (documents.server.ts and file-store.server.ts).
const maxBytes = 128 * 1024 * 1024;

function unavailable() {
  return Object.assign(new Error('暂时无法读取正式送货单原件，请稍后再试。'), {statusCode:503});
}

async function readParts(row) {
  const size = Number(row.size);
  if (row.mime !== 'application/pdf' || row.pdf_asset_id !== row.pdf_sha256 ||
      !Number.isSafeInteger(size) || size <= 0 || size > maxBytes ||
      !Array.isArray(row.parts) || !row.parts.length) throw unavailable();

  const endpoint = new URL(process.env.SUPABASE_URL);
  const bucket = process.env.SUPABASE_STORAGE_BUCKET || 'shop-private';
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (endpoint.protocol !== 'https:' || !endpoint.hostname.endsWith('.supabase.co') ||
      !key || !/^[a-zA-Z0-9_.-]+$/.test(bucket) || ['.','..'].includes(bucket)) throw unavailable();
  const headers = {apikey:key};
  if (!key.startsWith('sb_secret_')) headers.Authorization = 'Bearer ' + key;

  const chunks = [];
  let received = 0;
  const signal = AbortSignal.timeout(60000);
  for (const [index,part] of row.parts.entries()) {
    if (part.path !== 'objects/' + row.pdf_asset_id + '/' + index ||
        !Number.isSafeInteger(part.size) || part.size <= 0 || received + part.size > size) throw unavailable();
    const url = endpoint.origin + '/storage/v1/object/' + bucket + '/' + part.path;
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

module.exports = {officialNote};
