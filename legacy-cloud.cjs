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
      // Only fixed SQL goes into the setup batch. Take the original shop lock
      // before any version checks, without three separate network round trips.
      await client.query([
        write ? 'BEGIN' : 'BEGIN READ ONLY',
        'SET LOCAL search_path TO shop_private,pg_catalog',
        "SET LOCAL statement_timeout='20s'", "SET LOCAL lock_timeout='10s'",
        ...(write ? ['SELECT pg_advisory_xact_lock(719307244)'] : [])
      ].join('; '));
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
  // Only the two fixed, authenticated SELECTs use the single-statement path.
  // Other operations keep their original transaction boundaries.
  const readDay=(day,key)=>legacy.listOrders(pool.query.bind(pool),day,key ?? null);
  const readUser=key=>legacy.sessionUser(pool.query.bind(pool),key);
  return {transaction,readDay,readUser,close:()=>pool.end()};
}
module.exports={openLegacy};
