import {createServer} from 'node:http';
import {readFile,stat} from 'node:fs/promises';
import {resolve,extname,sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomBytes} from 'node:crypto';
import {openDB,d1,normalizePhone,passwordOK,passwordHash,matches,saveMember,digest} from './db.mjs';
import worker,{buckets,cleanNames} from './build/worker.mjs';
const root=fileURLToPath(new URL('./build/web/',import.meta.url));
const types={'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.mjs':'text/javascript; charset=utf-8','.js':'text/javascript; charset=utf-8','.woff2':'font/woff2','.woff':'font/woff','.ttf':'font/ttf','.webp':'image/webp','.txt':'text/plain; charset=utf-8','.png':'image/png','.svg':'image/svg+xml','.ico':'image/x-icon','.json':'application/json'};
const ttl=7*86400000;
const publicAccount=row=>({id:row.user_id,phone:row.phone,label:row.label,role:row.role,names:cleanNames(JSON.parse(row.names_json)),enabled:row.enabled===1,registered:row.registered===1,createdAt:row.created_at});

export function makeServer({db,origin}){
 origin=new URL(origin).origin;
 if(!origin.startsWith('https://')&&!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin))throw Error('HTTPS origin required');
 const secure=origin.startsWith('https:'),cookie=secure?'__Host-gp_session':'gp_session';
 const limits=new Map();let hashing=false;
 const dummyPromise=passwordHash(randomBytes(24).toString('hex'));
 function rate(key,max){const now=Date.now();if(limits.size>10000)for(const [k,v] of limits)if(v.until<now)limits.delete(k);if(limits.size>10000&&!limits.has(key))return false;let v=limits.get(key);if(!v||v.until<now)v={n:0,until:now+15*60000};v.n++;limits.set(key,v);return v.n<=max;}
 return createServer(async(req,res)=>{
 const reply=(status,obj,extra={})=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff',...extra});res.end(JSON.stringify(obj));};
 try{
 const url=new URL(req.url,origin);if(url.origin!==origin)return reply(400,{error:'درخواست نامعتبر است.'});
 const pathname=url.pathname;
 const token=(req.headers.cookie??'').split(';').map(v=>v.trim()).find(v=>v.startsWith(cookie+'='))?.slice(cookie.length+1);
 let actor=null;
 if(token&&/^[a-f0-9]{64}$/.test(token)){
  actor=db.prepare(`SELECT i.* FROM gp_sessions s JOIN gp_identities i ON i.user_id=s.user_id
   WHERE s.token_hash=? AND s.expires>? AND i.enabled=1`).get(digest(token),Date.now());
 }
 if(pathname.startsWith('/api/')){
 const mutation=req.method!=='GET'&&req.method!=='HEAD';
 let body;
 if(mutation){if(req.headers.origin!==origin)return reply(403,{error:'مبدأ درخواست نامعتبر است.'});if(!req.headers['content-type']?.startsWith('application/json'))return reply(415,{error:'فرمت نامعتبر است.'});let n=0;const parts=[];for await(const chunk of req){n+=chunk.length;if(n>1100000)return reply(413,{error:'حجم بیش از حد است.'});parts.push(chunk);}body=Buffer.concat(parts); }
 if(pathname==='/api/auth/login'&&req.method==='POST'){
 const b=JSON.parse(body),phone=normalizePhone(b?.phone);
 const denied=()=>reply(401,{error:'شماره موبایل یا رمز عبور نادرست است.'});
 if(!phone||!passwordOK(b.password))return denied();
 if(hashing||!rate('global',150)||!rate('phone:'+phone,5))return reply(429,{error:'کمی بعد دوباره تلاش کنید.'});
 hashing=true;try{
 const candidate=db.prepare('SELECT user_id,password_hash FROM gp_identities WHERE phone=? AND enabled=1').get(phone);
 const valid=await matches(b.password,candidate?.password_hash??await dummyPromise);
 if(!valid||!candidate?.password_hash)return denied();
 const account=db.prepare('SELECT user_id FROM gp_identities WHERE user_id=? AND phone=? AND enabled=1 AND password_hash=?')
  .get(candidate.user_id,phone,candidate.password_hash);
 if(!account)return denied();
 const t=randomBytes(32).toString('hex');db.prepare('DELETE FROM gp_sessions WHERE expires<=?').run(Date.now());if(token)db.prepare('DELETE FROM gp_sessions WHERE token_hash=?').run(digest(token));
 db.prepare('INSERT INTO gp_sessions VALUES(?,?,?)').run(digest(t),account.user_id,Date.now()+ttl);
 db.prepare('UPDATE gp_identities SET registered=1 WHERE user_id=?').run(account.user_id);
 return reply(200,{ok:true},{'Set-Cookie':cookie+'='+t+'; Path=/; HttpOnly; SameSite=Strict; Max-Age='+ttl/1000+(secure?'; Secure':'')});
 }finally{hashing=false;}
 }
 if(pathname==='/api/auth/logout'&&req.method==='POST'){if(token)db.prepare('DELETE FROM gp_sessions WHERE token_hash=?').run(digest(token));return reply(200,{ok:true},{'Set-Cookie':cookie+'=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0'+(secure?'; Secure':'')});}
 if(!actor)return reply(401,{error:'ابتدا وارد حساب شوید.'});
 const database={DB:d1(db)};
 if(pathname.startsWith('/api/admin/')){
  if(actor.role!=='superadmin')return reply(403,{error:'دسترسی مدیریت ندارید.'});
  if(pathname==='/api/admin/users'&&req.method==='GET'){
   const users=db.prepare("SELECT * FROM gp_identities WHERE role='user' ORDER BY created_at DESC").all().map(publicAccount);
   return reply(200,{users});
  }
  if(pathname==='/api/admin/users'&&req.method==='PUT'){
   const b=JSON.parse(body),phone=normalizePhone(b?.phone),id=b?.id;
   const label=typeof b?.label==='string'?b.label.trim():'',names=cleanNames(b?.names);
   const password=b?.password;
   if(!phone||!label||label.length>80||typeof b.enabled!=='boolean'||(id!==undefined&&(typeof id!=='string'||!id||id.length>100))||
      !Array.isArray(b.names)||b.names.length!==names.length||(!id&&!passwordOK(password))||
      (password!==undefined&&!passwordOK(password))){
    return reply(400,{error:'شماره موبایل، نام، نام‌های مجاز یا رمز عبور معتبر نیست.'});
   }
   if(hashing)return reply(429,{error:'کمی بعد دوباره تلاش کنید.'});
   hashing=!!password;
   try{
    const status=await saveMember(db,{id,phone,label,names,enabled:b.enabled,password});
    if(status===409)return reply(409,{error:'این شماره موبایل قبلاً ثبت شده است.'});
    if(status===404)return reply(404,{error:'کاربر پیدا نشد.'});
    return reply(200,{ok:true});
   }finally{hashing=false;}
  }
  if(pathname==='/api/admin/export'&&req.method==='GET'){
   const phone=normalizePhone(url.searchParams.get('phone'));
   const account=phone&&db.prepare('SELECT user_id FROM gp_identities WHERE phone=?').get(phone);
   if(!account)return reply(404,{error:'کاربر پیدا نشد.'});
   return reply(200,{phone,exportedAt:new Date().toISOString(),data:(await buckets(database,account.user_id)).data});
  }
  return reply(404,{error:'مسیر پیدا نشد.'});
 }
 const headers=new Headers();
 if(mutation){headers.set('Origin',origin);headers.set('Content-Type','application/json');}
 const response=await worker.fetch(new Request(url,{method:req.method,headers,...(body?{body}: {})}),{...database,localActor:publicAccount(actor)});
 res.writeHead(response.status,Object.fromEntries(response.headers));return res.end(Buffer.from(await response.arrayBuffer()));
 }
 if(!['GET','HEAD'].includes(req.method))return reply(405,{error:'روش نامعتبر است.'});
 const name=pathname==='/'||pathname==='/login'?'/index.html':decodeURIComponent(pathname);
 const file=resolve(root,'.'+name);
 if(!file.startsWith(resolve(root)+sep)||!types[extname(file)])return reply(404,{error:'پیدا نشد.'});
 try{if(!(await stat(file)).isFile())throw Error();const data=await readFile(file);res.writeHead(200,{'Content-Type':types[extname(file)],'Cache-Control':'no-cache','X-Content-Type-Options':'nosniff','Referrer-Policy':'same-origin'});return res.end(req.method==='HEAD'?null:data);}catch{return reply(404,{error:'پیدا نشد.'});}
 }catch(e){if(!res.headersSent)reply(e instanceof SyntaxError?400:500,{error:'درخواست کامل نشد.'});else res.end();}
 });
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const db=openDB(process.env.GP_DB??'./state/goldpayamak.sqlite');const origin=process.env.GP_ORIGIN;
 if(!origin)throw Error('GP_ORIGIN required');makeServer({db,origin}).listen(Number(process.env.PORT??8080),'0.0.0.0');
}
