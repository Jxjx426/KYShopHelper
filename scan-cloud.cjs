'use strict';

// openLegacy serializes these short write transactions across all workers.
// Never hold the shop lock during a Gemini call. A charged reservation survives
// an interrupted worker. Cache hits refer to an immutable, actor-scoped result.
function createCloudScans(db,{engine,now,quotaDay,failure}) {
  async function ensureTable(query) {
    if ((await query("SELECT to_regclass('shop_private.ky2_scan_attempts') AS name")).rows[0].name) return;
    await query(`CREATE TABLE IF NOT EXISTS shop_private.ky2_scan_attempts (
      id text PRIMARY KEY, content text NOT NULL, started bigint NOT NULL, quota_day text NOT NULL,
      cached_id text REFERENCES shop_private.ky2_scan_attempts(id), result jsonb, error jsonb
    )`);
    await query('CREATE INDEX IF NOT EXISTS ky2_scan_content ON shop_private.ky2_scan_attempts(content,started DESC)');
    await query('CREATE INDEX IF NOT EXISTS ky2_scan_started ON shop_private.ky2_scan_attempts(started)');
    await query('CREATE INDEX IF NOT EXISTS ky2_scan_day ON shop_private.ky2_scan_attempts(quota_day)');
  }

  function reserve(id,content,force,config) {
    return db.transaction(async ({query})=>{
      await ensureTable(query);
      const time=now(),day=quotaDay.format(time);
      const prior=(await query(`SELECT a.content,a.started,a.error,coalesce(a.result,c.result) AS result
        FROM shop_private.ky2_scan_attempts a
        LEFT JOIN shop_private.ky2_scan_attempts c ON c.id=a.cached_id
        WHERE a.id=$1`,[id])).rows[0];
      if (prior) {
        if (prior.content!==content) throw failure('conflict',409,'此操作编号已用于其他内容。');
        if (prior.result) return {raw:prior.result,cached:true};
        if (prior.error) {
          const {code,status,message,until}=prior.error;
          throw failure(code,status,message,until ? Math.max(0,Math.ceil((until-time)/1000)) : 0);
        }
        if (time-Number(prior.started)>=70000) throw failure('interrupted',409,'上次识别已中断，请手动重试。');
        throw failure('in_progress',409,'上次识别尚未确认完成，请稍后手动重试。');
      }
      if (!force) {
        const hit=(await query(`SELECT id,result FROM shop_private.ky2_scan_attempts
          WHERE content=$1 AND result IS NOT NULL ORDER BY started DESC LIMIT 1`,[content])).rows[0];
        if (hit && engine.isValidExtraction(hit.result)) {
          await query(`INSERT INTO shop_private.ky2_scan_attempts(id,content,started,quota_day,cached_id)
            VALUES($1,$2,$3,$4,$5)`,[id,content,time,day,hit.id]);
          return {raw:hit.result,cached:true};
        }
      }
      if (!config.enabled) throw failure('disabled',503,config.reason);
      if ((await query(`SELECT 1 FROM shop_private.ky2_scan_attempts
        WHERE content=$1 AND started>$2 AND result IS NULL AND error IS NULL AND cached_id IS NULL LIMIT 1`,
        [content,time-70000])).rows.length) throw failure('in_progress',409,'同一内容正在识别，请稍候。');
      const limit=(await query('SELECT until_at FROM shop_private.extraction_cooldown WHERE id=1')).rows[0];
      const until=limit && new Date(limit.until_at).getTime();
      if (until>time) throw failure('cooldown',429,'识别正在冷却，可手动核对。',Math.ceil((until-time)/1000));
      const counts=(await query(`SELECT
        (SELECT count(*) FROM shop_private.ky2_scan_attempts WHERE cached_id IS NULL AND started>$1::bigint)
          + (SELECT count(*) FROM shop_private.extraction_attempts WHERE started_at>$3::timestamptz) AS recent,
        (SELECT count(*) FROM shop_private.ky2_scan_attempts WHERE cached_id IS NULL AND quota_day=$2)
          + (SELECT count(*) FROM shop_private.extraction_attempts WHERE quota_day=$2) AS daily`,
        [time-60000,day,new Date(time-60000).toISOString()])).rows[0];
      if (Number(counts.recent)>=config.maxRpm) throw failure('rate_limit',429,'已达到每分钟识别上限，可手动核对。');
      if (Number(counts.daily)>=config.maxRpd) throw failure('daily_limit',429,'已达到今日识别上限，可手动核对。');
      await query('INSERT INTO shop_private.ky2_scan_attempts(id,content,started,quota_day) VALUES($1,$2,$3,$4)',
        [id,content,time,day]);
      return null;
    },true);
  }

  function complete(id,encoded) {
    return db.transaction(({query})=>query(
      'UPDATE shop_private.ky2_scan_attempts SET result=$2::jsonb WHERE id=$1 AND error IS NULL',[id,encoded]),true);
  }

  function fail(id,error) {
    return db.transaction(async ({query})=>{
      await query('UPDATE shop_private.ky2_scan_attempts SET error=$2::jsonb WHERE id=$1 AND result IS NULL',
        [id,JSON.stringify(error)]);
      if (error.until) await query(`INSERT INTO shop_private.extraction_cooldown(id,until_at) VALUES(1,$1)
        ON CONFLICT(id) DO UPDATE SET until_at=greatest(extraction_cooldown.until_at,excluded.until_at)`,
        [new Date(error.until).toISOString()]);
    },true);
  }
  return {reserve,complete,fail};
}
module.exports={createCloudScans};
