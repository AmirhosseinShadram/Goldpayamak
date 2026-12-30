import {createServer} from 'node:http';
import {createReadStream} from 'node:fs';
import {mkdtemp,readFile,rm,stat} from 'node:fs/promises';
import {join,resolve,extname,sep} from 'node:path';
import {tmpdir} from 'node:os';
import {DatabaseSync,backup} from 'node:sqlite';
import {pipeline} from 'node:stream/promises';
import {fileURLToPath} from 'node:url';
import {randomBytes} from 'node:crypto';
import {openDB,d1,normalizePhone,passwordOK,passwordHash,matches,saveMember,archiveMember,recordPresence,digest} from './db.mjs';
import worker,{buckets,cleanNames} from './build/worker.mjs';
const root=fileURLToPath(new URL('./build/web/',import.meta.url));
const types={'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.mjs':'text/javascript; charset=utf-8','.js':'text/javascript; charset=utf-8','.woff2':'font/woff2','.woff':'font/woff','.ttf':'font/ttf','.webp':'image/webp','.txt':'text/plain; charset=utf-8','.png':'image/png','.svg':'image/svg+xml','.ico':'image/x-icon','.json':'application/json'};
const ttl=7*86400000;
const onlineWindow=90000;
const publicAccount=row=>({id:row.user_id,phone:row.phone,label:row.label,role:row.role,names:cleanNames(JSON.parse(row.names_json)),partyNames:cleanNames(JSON.parse(row.party_names_json)),enabled:row.enabled===1,registered:row.registered===1,createdAt:row.created_at});
const validUserId=id=>typeof id==='string'&&id.length>0&&id.length<=100;

async function sendBackup(db,res){
 const directory=await mkdtemp(join(tmpdir(),'goldpayamak-backup-'));
 const file=join(directory,'goldpayamak.sqlite');
 try{
  await backup(db,file,{rate:64});
  const snapshot=new DatabaseSync(file);
  try{
   snapshot.exec('PRAGMA journal_mode=DELETE; PRAGMA secure_delete=ON; DELETE FROM gp_sessions;');
  }finally{snapshot.close();}
  const {size}=await stat(file);
  const date=new Date().toISOString().slice(0,10);
  res.writeHead(200,{'Content-Type':'application/vnd.sqlite3','Content-Length':size,
   'Content-Disposition':`attachment; filename="goldpayamak-${date}.sqlite"`,
   'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
  await pipeline(createReadStream(file),res);
 }finally{await rm(directory,{recursive:true,force:true});}
}

export function makeServer({db,origin}){
 origin=new URL(origin).origin;
 if(!origin.startsWith('https://')&&!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin))throw Error('HTTPS origin required');
 const secure=origin.startsWith('https:'),cookie=secure?'__Host-gp_session':'gp_session';
 const limits=new Map();let hashing=false,backupRunning=false;
 const dummyPromise=passwordHash(randomBytes(24).toString('hex'));
 function rate(key,max){const now=Date.now();if(limits.size>10000)for(const [k,v] of limits)if(v.until<now)limits.delete(k);if(limits.size>10000&&!limits.has(key))return false;let v=limits.get(key);if(!v||v.until<now)v={n:0,until:now+15*60000};v.n++;limits.set(key,v);return v.n<=max;}
 return createServer(async(req,res)=>{
 const reply=(status,obj,extra={})=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff',...extra});res.end(JSON.stringify(obj));};
 try{
 const url=new URL(req.url,origin);if(url.origin!==origin)return reply(400,{error:'درخواست نامعتبر است.'});
 const pathname=url.pathname;
 const token=(req.headers.cookie??'').split(';').map(v=>v.trim()).find(v=>v.startsWith(cookie+'='))?.slice(cookie.length+1);
 const tokenHash=token&&/^[a-f0-9]{64}$/.test(token)?digest(token):null;
 let actor=null;
 if(tokenHash&&pathname.startsWith('/api/')){
  actor=db.prepare(`SELECT i.*,s.last_seen_at AS session_seen_at FROM gp_sessions s JOIN gp_identities i ON i.user_id=s.user_id
   WHERE s.token_hash=? AND s.expires>? AND i.enabled=1 AND i.archived_at IS NULL`).get(tokenHash,Date.now());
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
 const candidate=db.prepare('SELECT user_id,password_hash FROM gp_identities WHERE phone=? AND enabled=1 AND archived_at IS NULL').get(phone);
 const valid=await matches(b.password,candidate?.password_hash??await dummyPromise);
 if(!valid||!candidate?.password_hash)return denied();
 const account=db.prepare('SELECT user_id,role FROM gp_identities WHERE user_id=? AND phone=? AND enabled=1 AND password_hash=? AND archived_at IS NULL')
  .get(candidate.user_id,phone,candidate.password_hash);
 if(!account)return denied();
 const t=randomBytes(32).toString('hex'),now=Date.now();db.prepare('DELETE FROM gp_sessions WHERE expires<=?').run(now);if(tokenHash)db.prepare('DELETE FROM gp_sessions WHERE token_hash=?').run(tokenHash);
 db.prepare('INSERT INTO gp_sessions(token_hash,user_id,expires,last_seen_at) VALUES(?,?,?,?)')
  .run(digest(t),account.user_id,now+ttl,account.role==='user'?now:null);
 db.prepare('UPDATE gp_identities SET registered=1,last_seen_at=? WHERE user_id=?').run(account.role==='user'?now:null,account.user_id);
 return reply(200,{ok:true},{'Set-Cookie':cookie+'='+t+'; Path=/; HttpOnly; SameSite=Strict; Max-Age='+ttl/1000+(secure?'; Secure':'')});
 }finally{hashing=false;}
 }
 if(pathname==='/api/auth/logout'&&req.method==='POST'){if(tokenHash)db.prepare('DELETE FROM gp_sessions WHERE token_hash=?').run(tokenHash);return reply(200,{ok:true},{'Set-Cookie':cookie+'=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0'+(secure?'; Secure':'')});}
 if(!actor)return reply(401,{error:'ابتدا وارد حساب شوید.'});
 const database={DB:d1(db)};
 if(pathname.startsWith('/api/admin/')){
  if(actor.role!=='superadmin')return reply(403,{error:'دسترسی مدیریت ندارید.'});
  if(pathname==='/api/admin/users'&&req.method==='GET'){
   const now=Date.now();
   const users=db.prepare(`SELECT i.*,EXISTS(SELECT 1 FROM gp_sessions s WHERE s.user_id=i.user_id
    AND s.expires>? AND s.last_seen_at>=?) AS current_session FROM gp_identities i
    WHERE i.role='user' ORDER BY i.archived_at IS NOT NULL,i.created_at DESC`)
    .all(now,now-onlineWindow).map(row=>({...publicAccount(row),archivedAt:row.archived_at,lastSeenAt:row.last_seen_at,
     online:row.archived_at===null&&row.enabled===1&&row.current_session===1}));
   return reply(200,{users});
  }
  if(pathname==='/api/admin/users'&&req.method==='PUT'){
   const b=JSON.parse(body),phone=normalizePhone(b?.phone),id=b?.id;
   const label=typeof b?.label==='string'?b.label.trim():'',names=cleanNames(b?.names);
   const partyNames=cleanNames(b?.partyNames);
   const password=b?.password;
   if(!phone||!label||label.length>80||typeof b.enabled!=='boolean'||(id!==undefined&&!validUserId(id))||
      !Array.isArray(b.names)||b.names.length!==names.length||!Array.isArray(b.partyNames)||b.partyNames.length!==partyNames.length||(!id&&!passwordOK(password))||
      (password!==undefined&&!passwordOK(password))){
    return reply(400,{error:'شماره موبایل، نام، نام‌های مجاز یا رمز عبور معتبر نیست.'});
   }
   if(hashing)return reply(429,{error:'کمی بعد دوباره تلاش کنید.'});
   hashing=!!password;
   try{
    const status=await saveMember(db,{id,phone,label,names,partyNames,enabled:b.enabled,password});
    if(status===409)return reply(409,{error:'این شماره موبایل قبلاً ثبت شده است.'});
    if(status===404)return reply(404,{error:'کاربر پیدا نشد.'});
    return reply(200,{ok:true});
   }finally{hashing=false;}
  }
  if((pathname==='/api/admin/users'&&req.method==='DELETE')||(pathname==='/api/admin/users/restore'&&req.method==='POST')){
   const {id}=JSON.parse(body)??{};
   if(!validUserId(id))return reply(400,{error:'شناسه کاربر معتبر نیست.'});
   if(!archiveMember(db,id,req.method==='DELETE'))return reply(404,{error:'کاربر در وضعیت مورد انتظار پیدا نشد.'});
   return reply(200,{ok:true});
  }
  if(pathname==='/api/admin/backup'&&req.method==='POST'){
   if(backupRunning||hashing||!rate('backup:'+actor.user_id,5))return reply(429,{error:'کمی بعد دوباره تلاش کنید.'});
   const {password}=JSON.parse(body)??{};
   hashing=true;backupRunning=true;
   try{
    let valid;
    try{valid=await matches(password,actor.password_hash);}finally{hashing=false;}
    if(!valid)return reply(403,{error:'رمز سوپرادمین نادرست است.'});
    const current=db.prepare(`SELECT 1 FROM gp_sessions s JOIN gp_identities i ON i.user_id=s.user_id
     WHERE s.token_hash=? AND s.expires>? AND i.role='superadmin' AND i.password_hash=?`)
     .get(tokenHash,Date.now(),actor.password_hash);
    if(!current)return reply(401,{error:'دوباره وارد حساب شوید.'});
    return await sendBackup(db,res);
   }finally{backupRunning=false;}
  }
  if(pathname==='/api/admin/export'&&req.method==='GET'){
   const phone=normalizePhone(url.searchParams.get('phone'));
   const account=phone&&db.prepare("SELECT user_id FROM gp_identities WHERE phone=? AND role='user'").get(phone);
   if(!account)return reply(404,{error:'کاربر پیدا نشد.'});
   return reply(200,{phone,exportedAt:new Date().toISOString(),data:(await buckets(database,account.user_id)).data});
  }
  return reply(404,{error:'مسیر پیدا نشد.'});
 }
 if(actor.role==='superadmin'){
  if(pathname==='/api/session'&&req.method==='GET')return reply(200,{user:publicAccount(actor)});
  return reply(403,{error:'این حساب فقط به مدیریت کاربران دسترسی دارد.'});
 }
 if(pathname==='/api/presence'&&req.method==='POST'){
  const now=Date.now();
  if(actor.session_seen_at===null||actor.session_seen_at<=now-25000)recordPresence(db,tokenHash,actor.user_id,now);
  return reply(200,{ok:true});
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
