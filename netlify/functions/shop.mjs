import {createHash} from 'node:crypto';
import legacy from '../../legacy-cloud.cjs';
import live from '../../live-api.cjs';
import scans from '../../scan-service.cjs';
import notes from '../../note-response.cjs';

export const config={path:'/api/*'};
let dispatch;
function shop() {
  if (!dispatch) {
    const db=legacy.openLegacy();
    const id=createHash('sha256').update(new URL(process.env.SUPABASE_URL).origin).digest('hex').slice(0,20);
    dispatch=live.createLiveApi(db,id,scans.createScanService('/tmp',{cloudDb:db}));
  }
  return dispatch;
}

export default async function handler(request) {
  const url=new URL(request.url);
  const headers=new Headers({'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'});
  const json=(status,body)=>Response.json(body,{status,headers});
  const method=request.method;
  const origin=request.headers.get('origin');
  if (!['GET','POST'].includes(method)) return json(405,{error:'Invalid method'});
  if ((origin && origin!==url.origin) || request.headers.get('sec-fetch-site')==='cross-site' ||
      (method==='POST' && origin!==url.origin)) return json(403,{error:'Invalid origin'});
  const route=url.pathname;
  let body;
  if (method==='POST') {
    if (request.headers.get('content-type')?.split(';')[0]!=='application/json') return json(415,{error:'Expected JSON'});
    const bytes=await request.arrayBuffer();
    if (bytes.byteLength>(route==='/api/scan'?7*1024*1024:route==='/api/login'?4096:1024*1024)) return json(413,{error:'Too large'});
    try {body=JSON.parse(new TextDecoder().decode(bytes));} catch {}
    if (!body || typeof body!=='object') return json(400,{error:'Invalid input'});
  }
  const req={method,url:url.pathname+url.search,headers:Object.fromEntries(request.headers),socket:{encrypted:true}};
  let status=200,payload;
  const res={
    setHeader:(key,value)=>headers.set(key,value),
    writeHead(code,extra){status=code;for(const [key,value] of Object.entries(extra)) headers.set(key,value);},
    end(bytes){payload=bytes;}
  };
  try {
    const result=await shop()(req,res,route,body);
    if (route!=='/api/note') return json(200,result);
    await notes.sendNote(res,result,req.url);
    return new Response(payload,{status,headers});
  } catch (err) {
    const code=err.statusCode || 503;
    const message=err.statusCode ? err.message : '暂时无法完成操作，请重试。';
    return json(code,{cloud:true,error:message,message,messageEn:err.messageEn,
      code:err.statusCode ? err.code : 'unavailable',token:err.statusCode ? err.token : undefined,retryAfter:err.retryAfter || 0});
  }
}
