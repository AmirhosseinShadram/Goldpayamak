import {createServer} from 'node:http';
import {readFile,stat} from 'node:fs/promises';
import {resolve,extname,sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomBytes,randomUUID} from 'node:crypto';
import {openDB,d1,normalizePhone,passwordOK,passwordHash,matches,saveMember,deleteMember,recordPresence,digest,registrationSettings,saveRegistrationSettings,issueInvite,registerTrial,subscriptionInfo} from './db.mjs';
import {BackupError,sendBackup,receiveBackup,inspectBackup,restoreBackup,listRecoveryBackups,sendRecoveryBackup} from './backups.mjs';
import worker,{cleanNames} from './build/worker.mjs';
const root=fileURLToPath(new URL('./build/web/',import.meta.url));
const types={'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.mjs':'text/javascript; charset=utf-8','.js':'text/javascript; charset=utf-8','.woff2':'font/woff2','.woff':'font/woff','.ttf':'font/ttf','.webp':'image/webp','.jpg':'image/jpeg','.txt':'text/plain; charset=utf-8','.png':'image/png','.svg':'image/svg+xml','.ico':'image/x-icon','.json':'application/json','.webmanifest':'application/manifest+json'};
const ttl=7*86400000;
const onlineWindow=90000;
const publicAccount=row=>({id:row.user_id,phone:row.phone,label:row.label,role:row.role,names:cleanNames(JSON.parse(row.names_json)),enabled:row.enabled===1&&row.archived_at===null,registered:row.registered===1,createdAt:row.created_at,subscription:subscriptionInfo(row)});
const validUserId=id=>typeof id==='string'&&id.length>0&&id.length<=100;

export function makeServer({db,origin}){
 origin=new URL(origin).origin;
 if(!origin.startsWith('https://')&&!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin))throw Error('HTTPS origin required');
 const secure=origin.startsWith('https:'),cookie=secure?'__Host-gp_session':'gp_session';
 const limits=new Map();let hashing=false,backupRunning=false,staged=null;
 const dummyPromise=passwordHash(randomBytes(24).toString('hex'));
 function rate(key,max){const now=Date.now();if(limits.size>10000)for(const [k,v] of limits)if(v.until<now)limits.delete(k);if(limits.size>10000&&!limits.has(key))return false;let v=limits.get(key);if(!v||v.until<now)v={n:0,until:now+15*60000};v.n++;limits.set(key,v);return v.n<=max;}
 const actorFor=tokenHash=>tokenHash&&db.prepare(`SELECT i.*,s.last_seen_at AS session_seen_at FROM gp_sessions s JOIN gp_identities i ON i.user_id=s.user_id
  WHERE s.token_hash=? AND s.expires>? AND i.enabled=1 AND i.archived_at IS NULL`).get(tokenHash,Date.now());
 function clearStage(stage){
  if(staged!==stage)return;
  staged=null;clearTimeout(stage.timer);
  void stage.dispose().catch(()=>{});
 }
 const server=createServer(async(req,res)=>{
 const reply=(status,obj,extra={})=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff',...extra});res.end(JSON.stringify(obj));};
 try{
 const url=new URL(req.url,origin);if(url.origin!==origin)return reply(400,{error:'درخواست نامعتبر است.'});
 const pathname=url.pathname;
 const token=(req.headers.cookie??'').split(';').map(v=>v.trim()).find(v=>v.startsWith(cookie+'='))?.slice(cookie.length+1);
 const tokenHash=token&&/^[a-f0-9]{64}$/.test(token)?digest(token):null;
 if(pathname.startsWith('/api/')){
 const mutation=req.method!=='GET'&&req.method!=='HEAD';
 if(mutation&&req.headers.origin!==origin)return reply(403,{error:'مبدأ درخواست نامعتبر است.'});
 if(pathname==='/api/admin/backup/preview'&&req.method==='POST'){
  const admin=actorFor(tokenHash);
  if(!admin||admin.role!=='superadmin'){req.resume();return reply(admin?403:401,{error:'دسترسی مدیریت ندارید.'});}
  if(req.headers['content-type']!=='application/vnd.sqlite3'){req.resume();return reply(415,{error:'فایل SQLite بکاپ را انتخاب کنید.'});}
  if(backupRunning||!rate('preview:'+admin.user_id,10)){req.resume();return reply(429,{error:'کمی بعد دوباره تلاش کنید.'});}
  backupRunning=true;
  let upload;
  try{
   upload=await receiveBackup(req);
   if(actorFor(tokenHash)?.user_id!==admin.user_id)return reply(401,{error:'دوباره وارد حساب شوید.'});
   const summary=inspectBackup(upload.file,admin.phone);
   if(staged)clearStage(staged);
   const stage={...upload,id:randomUUID(),tokenHash,expires:Date.now()+600000};
   stage.timer=setTimeout(()=>clearStage(stage),600000).unref();staged=stage;upload=null;
   return reply(200,{id:stage.id,summary});
  }finally{
   backupRunning=false;
   if(upload)await upload.dispose();
  }
 }
 let body;
 if(mutation){if(!req.headers['content-type']?.startsWith('application/json'))return reply(415,{error:'فرمت نامعتبر است.'});let n=0;const parts=[];for await(const chunk of req){n+=chunk.length;if(n>1100000)return reply(413,{error:'حجم بیش از حد است.'});parts.push(chunk);}body=Buffer.concat(parts); }
 if(pathname==='/api/auth/registration'&&req.method==='GET')return reply(200,registrationSettings(db));
 if(pathname==='/api/auth/register'&&req.method==='POST'){
  const b=JSON.parse(body),phone=normalizePhone(b?.phone),name=typeof b?.name==='string'?b.name.trim().normalize('NFC'):'';
  if(!phone||!name||name.length>80||!passwordOK(b?.password)||typeof b?.code!=='string')return reply(400,{error:'اطلاعات ثبت‌نام معتبر نیست.'});
  if(hashing||!rate('global',150)||!rate('register:'+phone,8))return reply(429,{error:'کمی بعد دوباره تلاش کنید.'});
  hashing=true;
  try{
   if(!await registerTrial(db,{phone,name,password:b.password,code:b.code.trim().toLowerCase()}))return reply(400,{error:'دعوت‌نامه معتبر یا فعال نیست.'});
   return reply(201,{ok:true});
  }finally{hashing=false;}
 }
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
 const endSession={'Set-Cookie':cookie+'=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0'+(secure?'; Secure':'')};
 if(pathname==='/api/auth/logout'&&req.method==='POST'){
  if(tokenHash)db.prepare('DELETE FROM gp_sessions WHERE token_hash=?').run(tokenHash);
  if(staged&&staged.tokenHash===tokenHash)clearStage(staged);
  return reply(200,{ok:true},endSession);
 }
 const actor=actorFor(tokenHash);
 if(!actor)return reply(401,{error:'ابتدا وارد حساب شوید.'});
 const database={DB:d1(db)};
 if(pathname.startsWith('/api/admin/')){
  if(actor.role!=='superadmin')return reply(403,{error:'دسترسی مدیریت ندارید.'});
  if(pathname==='/api/admin/registration'&&req.method==='GET')return reply(200,registrationSettings(db));
  if(pathname==='/api/admin/registration'&&req.method==='PUT'){
   const b=JSON.parse(body);
   if(typeof b?.inviteEnabled!=='boolean'||!Number.isInteger(b.trialDays)||b.trialDays<1||b.trialDays>365)return reply(400,{error:'مدت آزمایشی باید بین ۱ و ۳۶۵ روز باشد.'});
   saveRegistrationSettings(db,b.inviteEnabled,b.trialDays);return reply(200,registrationSettings(db));
  }
  if(pathname==='/api/admin/registration/invite'&&req.method==='POST'){
   const phone=normalizePhone(JSON.parse(body)?.phone);
   if(!phone)return reply(400,{error:'شماره موبایل معتبر نیست.'});
   if(!rate('invite:'+actor.user_id,100))return reply(429,{error:'کمی بعد دوباره تلاش کنید.'});
   const result=issueInvite(db,phone);
   if(result.status!==200)return reply(result.status,{error:result.status===409?'این شماره قبلاً حساب دارد.':'ثبت‌نام آزمایشی غیرفعال است.'});
   return reply(200,{code:result.code,expiresAt:result.expiresAt});
  }
  if(pathname==='/api/admin/users'&&req.method==='GET'){
   const now=Date.now();
   const users=db.prepare(`SELECT i.*,EXISTS(SELECT 1 FROM gp_sessions s WHERE s.user_id=i.user_id
    AND s.expires>? AND s.last_seen_at>=?) AS current_session FROM gp_identities i
    WHERE i.role='user' ORDER BY i.created_at DESC`)
    .all(now,now-onlineWindow).map(row=>({...publicAccount(row),lastSeenAt:row.last_seen_at,
     online:row.archived_at===null&&row.enabled===1&&row.current_session===1}));
   return reply(200,{users});
  }
  if(pathname==='/api/admin/users'&&req.method==='PUT'){
   const b=JSON.parse(body),phone=normalizePhone(b?.phone),id=b?.id;
   const label=typeof b?.label==='string'?b.label.trim():'',names=cleanNames(b?.names);
   const password=b?.password;
   if(!phone||!label||label.length>80||typeof b.enabled!=='boolean'||(id!==undefined&&!validUserId(id))||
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
    if(status===422)return reply(422,{error:'حساب آزمایشی باید فقط یک نام مجاز داشته باشد.'});
    return reply(200,{ok:true});
   }finally{hashing=false;}
  }
  if(pathname==='/api/admin/users/delete'&&req.method==='POST'){
   const b=JSON.parse(body),phone=normalizePhone(b?.phone);
   if(!validUserId(b?.id)||!phone||b.confirm!==true||!passwordOK(b.password))
    return reply(400,{error:'تأیید حذف و رمز سوپرادمین لازم است.'});
   if(hashing||backupRunning||!rate('delete-user:'+actor.user_id,10))return reply(429,{error:'کمی بعد دوباره تلاش کنید.'});
   hashing=true;
   try{
    if(!await matches(b.password,actor.password_hash))return reply(403,{error:'رمز سوپرادمین نادرست است.'});
    const current=actorFor(tokenHash);
    if(current?.role!=='superadmin'||current.user_id!==actor.user_id||current.password_hash!==actor.password_hash)
     return reply(401,{error:'دوباره وارد حساب شوید.'});
    const status=deleteMember(db,b.id,phone);
    if(status===404)return reply(404,{error:'کاربر پیدا نشد یا قابل حذف نیست.'});
    if(status===409)return reply(409,{error:'شماره کاربر تغییر کرده است. فهرست را تازه کنید.'});
    return reply(200,{ok:true});
   }finally{hashing=false;}
  }
  if(pathname==='/api/admin/backup/recovery'&&req.method==='GET'){
   return reply(200,{files:listRecoveryBackups(db)});
  }
  if(req.method==='POST'&&['/api/admin/backup','/api/admin/backup/restore','/api/admin/backup/recovery'].includes(pathname)){
   const {password,id,confirm}=JSON.parse(body)??{};
   const restore=pathname.endsWith('/restore');
   if(restore&&(confirm!==true||!staged||staged.id!==id||staged.tokenHash!==tokenHash||staged.expires<=Date.now())){
    return reply(400,{error:'پیش‌نمایش معتبر و تأیید جداگانهٔ بازیابی لازم است.'});
   }
   if(backupRunning||hashing||!rate(pathname+':'+actor.user_id,5))return reply(429,{error:'کمی بعد دوباره تلاش کنید.'});
   const stage=staged;
   hashing=true;backupRunning=true;
   try{
    let valid;
    try{valid=await matches(password,actor.password_hash);}finally{hashing=false;}
    if(!valid)return reply(403,{error:'رمز سوپرادمین نادرست است.'});
    const current=actorFor(tokenHash);
    if(current?.role!=='superadmin'||current.password_hash!==actor.password_hash)return reply(401,{error:'دوباره وارد حساب شوید.'});
    if(restore){
     if(staged!==stage||stage.expires<=Date.now())return reply(400,{error:'پیش‌نمایش منقضی شده است. دوباره فایل را انتخاب کنید.'});
     const recovery=restoreBackup(db,stage.file,current);
     clearStage(stage);
     return reply(200,{ok:true,recovery},endSession);
    }
    if(pathname.endsWith('/recovery'))return await sendRecoveryBackup(db,res,id);
    return await sendBackup(db,res);
   }finally{backupRunning=false;}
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
 if(!subscriptionInfo(actor).active&&mutation&&
  (pathname==='/api/native-sms/claim'||(pathname==='/api/data'&&JSON.parse(body)?.bucket!=='preferences')))
  return reply(402,{error:'دوره آزمایشی پایان یافته است. سوابق و گزارش‌ها همچنان قابل مشاهده هستند.'});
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
 }catch(e){
  if(!res.headersSent){
   if(e instanceof BackupError)reply(e.status,{error:e.message});
   else if(e.code==='ENOENT'&&req.url==='/api/admin/backup/recovery')reply(404,{error:'نسخهٔ ایمنی پیدا نشد.'});
   else reply(e instanceof SyntaxError?400:500,{error:'درخواست کامل نشد.'});
  }else res.end();
 }
 });
 server.on('close',()=>{if(staged)clearStage(staged);});
 return server;
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const db=openDB(process.env.GP_DB??'./state/goldpayamak.sqlite');const origin=process.env.GP_ORIGIN;
 if(!origin)throw Error('GP_ORIGIN required');makeServer({db,origin}).listen(Number(process.env.PORT??8080),'0.0.0.0');
}
