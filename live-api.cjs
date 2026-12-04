'use strict';
const crypto=require('node:crypto');
const derive=require('node:util').promisify(crypto.scrypt);
const legacy=require('./legacy-read.cjs');
const digest=value=>crypto.createHash('sha256').update(value).digest('hex');

function problem(statusCode,message,code) {
  return Object.assign(Error(message),{statusCode,code});
}

// Match the original ShopHelper login policy and shared login counters (d62d3ed).
// Each local server process owns its own sign-ins and checks current roles on every request.
async function authenticate(db,body) {
  const username=String(body.username || 'owner').trim().toLowerCase();
  if (username.length>32 || typeof body.password!=='string' || body.password.length>128) throw problem(400,'登录资料无效');
  const key=digest('login:'+username);
  const account=await db.transaction(async ({query})=>{
    await query('DELETE FROM login_attempts WHERE expires_at<now()');
    for (const [id,limit] of [['all',100],[key,10]]) {
      const result=await query("INSERT INTO login_attempts(id,attempts,expires_at) VALUES($1,1,now()+interval '5 minutes') ON CONFLICT(id) DO UPDATE SET attempts=login_attempts.attempts+1 RETURNING attempts",[id]);
      if (result.rows[0].attempts>limit) throw problem(429,'请稍后再登录');
    }
    return (await query("SELECT id,password_hash FROM users WHERE active AND lower(username)=$1 AND role IN ('owner','admin','staff')",[username])).rows[0];
  },true);
  const [salt,encoded]=(account?.password_hash || ':').split(':');
  const expected=Buffer.from(encoded,'hex');
  const actual=await derive(body.password,salt,64);
  if (!account || expected.length!==actual.length || !crypto.timingSafeEqual(expected,actual)) throw problem(401,'登录资料不正确');
  await db.transaction(({query})=>query('DELETE FROM login_attempts WHERE id=$1',[key]),true);
  return account.id;
}

function createLiveApi(db,shopId,scanner) {
  const sessions=new Map();
  return async function dispatch(req,res,path,body) {
    const token=(req.headers.cookie || '').match(/(?:^|;\s*)ky_live=([a-f0-9]{64})(?:;|$)/)?.[1];
    const key=digest(token || '');
    const post=req.method==='POST';
    const cookie='; HttpOnly; SameSite=Strict; Path=/api'+(req.socket.encrypted ? '; Secure' : '');
    if (path==='/api/logout' && post) {
      sessions.delete(key);
      res.setHeader('Set-Cookie','ky_live=; Max-Age=0'+cookie);
      return {ok:true};
    }
    if (path==='/api/login' && post) {
      const id=await authenticate(db,body);
      const fresh=crypto.randomBytes(32).toString('hex');
      sessions.delete(key);
      for (const [name,entry] of sessions) if (entry.until<=Date.now()) sessions.delete(name);
      sessions.set(digest(fresh),{id,until:Date.now()+12*3600000});
      res.setHeader('Set-Cookie','ky_live='+fresh+cookie);
      return {ok:true};
    }
    const session=sessions.get(key);
    if (!session || session.until<=Date.now()) throw problem(401,'请登录');
    const day=new URL(req.url,'http://localhost').searchParams.get('day');
    const result=await db.transaction(async tx=>{
      const user=(await tx.query("SELECT id,name,role,can_import,can_finalize FROM users WHERE id=$1 AND active AND role IN ('owner','admin','staff')",[session.id])).rows[0];
      if (!user) throw problem(401,'请重新登录');
      const manage=user.role!=='staff';
      const canImport=manage || user.can_import;
      if (!post) {
        if (path==='/api/role') return {id:user.id,name:user.name,role:user.role,shopId,cloud:true,canImport,canFinalize:manage || user.can_finalize};
        if (path==='/api/catalog') return legacy.readCatalog(tx.query);
        if (path==='/api/history') return legacy.history(tx.query);
        if (path==='/api/note-index') return (await tx.query(`
          SELECT id,restaurant_id AS "restaurantId",restaurant_name AS restaurant,
                 delivery_date::text AS date,finalized_document_id IS NOT NULL AS official
          FROM orders WHERE deleted_at IS NULL ORDER BY delivery_date DESC,restaurant_name`)).rows;
        if (path==='/api/note') {
          const notes=require('./note-response.cjs');
          const {items,lang}=notes.parameters(req.url);
          const orders=await legacy.listOrders(tx.query,items.map(item=>item.id));
          const sources=notes.selectSources(items,()=>orders,true,lang);
          // Before sharing, compare the stored hashes of the already verified
          // originals without downloading every private storage object again.
          const check=new URL(req.url,'http://localhost').searchParams.get('check')==='1';
          const finalized=orders.filter(order=>order.finalizedDocumentId);
          let hashes;
          if (check && finalized.length) {
            const {rows}=await tx.query(`SELECT o.id,d.pdf_sha256 FROM orders o
              JOIN documents d ON d.id=o.finalized_document_id AND d.order_id=o.id
              WHERE o.id=ANY($1::text[]) AND o.deleted_at IS NULL AND d.superseded_at IS NULL`,
              [finalized.map(order=>order.id)]);
            hashes=new Map(rows.map(row=>[row.id,row.pdf_sha256]));
          }
          let size=0;
          for (const source of sources) {
            const order=source.orders[0];
            if (!order.finalizedDocumentId) continue;
            if (check) {
              const digest=hashes.get(order.id);
              if (!/^[a-f0-9]{64}$/.test(digest)) throw problem(409,'请重新打开送货单');
              source.official={digest};
              continue;
            }
            source.official=await require('./stored-pdf.cjs').officialNote(tx,order.id);
            if (!source.official) throw problem(409,'请重新打开送货单');
            size+=source.official.bytes.length;
            if (size>128*1024*1024) throw problem(413,'文件太大，请分批选择日期');
          }
          const drafts=sources.filter(source=>!source.official);
          if (!drafts.length) return sources;
          const shopName=(await tx.query('SELECT name FROM shop WHERE id=1')).rows[0]?.name || '';
          for (const draft of drafts) draft.shopName=shopName;
          if (lang==='en') {
            const names=new Map((await tx.query('SELECT id,english_name FROM products')).rows.map(p=>[p.id,p.english_name]));
            for (const draft of drafts) for (const line of draft.orders[0].lines) line.english_name=names.get(line.productId);
          }
          return sources;
        }
        if (path==='/api/orders' && /^\d{4}-\d{2}-\d{2}$/.test(day)) return legacy.listOrders(tx.query,day);
      } else {
        if (req.headers['x-shop-user']!==user.id) throw problem(409,'登录账号已改变，请刷新。');
        if (path==='/api/catalog' && manage) return require('./live-catalog.cjs').saveCatalog(tx,user,body);
        if (path==='/api/orders' && req.headers['x-shop-book']==='cloud' && (body.action!=='import' || canImport)) {
          return require('./live-orders.cjs').writeOrder(tx,user,body);
        }
        if (path==='/api/scan' && canImport) return legacy.readCatalog(tx.query);
      }
      throw problem(403,'此账号没有操作权限');
    },post && path!=='/api/scan');
    if (path==='/api/scan') return scanner.scan(body,result,session.id);
    return result;
  };
}
module.exports={createLiveApi,problem};
