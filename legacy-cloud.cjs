'use strict';
const fs = require('node:fs');
const path = require('node:path');
const legacy = require('./legacy-read.cjs');

function openLegacy() {
  const {Pool} = require('pg');
  const url = new URL(process.env.DATABASE_URL);
  for (const key of ['sslmode','sslcert','sslkey','sslrootcert']) url.searchParams.delete(key);
  const certificate = process.env.SHOP_DB_CA_FILE;
  const ca = certificate ? fs.readFileSync(path.resolve(process.env.LAMBDA_TASK_ROOT || __dirname, certificate),'utf8') : undefined;
  const pool = new Pool({connectionString:url.href,ssl:{rejectUnauthorized:true,ca},
    max:2,connectionTimeoutMillis:10000,idleTimeoutMillis:15000});
  pool.on('error',()=>console.warn('Supabase connection closed.'));
  async function transaction(work,write=false) {
    const client = await pool.connect();
    try {
      await client.query(write ? 'BEGIN' : 'BEGIN READ ONLY');
      await client.query("SET LOCAL search_path TO shop_private,pg_catalog; SET LOCAL statement_timeout='20s'; SET LOCAL lock_timeout='10s'");
      // Same transaction lock as ShopHelper d62d3ed postgres.server.ts.
      if (write) await client.query('SELECT pg_advisory_xact_lock(719307244)');
      const query=async (sql,params)=>{
        const result=await client.query(sql,params);
        return {rows:result.rows,affectedRows:result.rowCount || 0};
      };
      const result = await work({query});
      await client.query('COMMIT');
      client.release();
      return result;
    } catch (error) {
      await client.query('ROLLBACK').catch(()=>{});
      client.release(true);
      throw error;
    }
  }
  return {transaction,close:()=>pool.end()};
}
module.exports={openLegacy};
