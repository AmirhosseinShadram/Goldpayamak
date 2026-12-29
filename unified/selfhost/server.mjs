import {createServer} from 'node:http';
import {readFile,stat} from 'node:fs/promises';
import {resolve,extname,sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomBytes} from 'node:crypto';
import {openDB,d1,owner,normalize,emailOK,passwordOK,passwordHash,matches,identity,setPassword,digest} from './db.mjs';
import worker from './build/worker.mjs';
const root=fileURLToPath(new URL('./build/web/',import.meta.url));
const types={'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.mjs':'text/javascript; charset=utf-8','.js':'text/javascript; charset=utf-8','.woff2':'font/woff2','.woff':'font/woff','.ttf':'font/ttf','.webp':'image/webp','.txt':'text/plain; charset=utf-8','.png':'image/png','.svg':'image/svg+xml','.ico':'image/x-icon','.json':'application/json'};
const ttl=7*86400000;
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
 if(token&&/^[0-9a-f]{64}$/.test(token)){const session=db.prepare('SELECT * FROM gp_sessions WHERE token_hash=? AND expires>?').get(digest(token),Date.now());if(session){const a=identity(db,session.email);if(a?.user_id===session.user_id)actor=a;else db.prepare('DELETE FROM gp_sessions WHERE token_hash=?').run(digest(token));}}
 if(pathname.startsWith('/api/')){
 const mutation=req.method!=='GET'&&req.method!=='HEAD';
 let body;
 if(mutation){if(req.headers.origin!==origin)return reply(403,{error:'مبدأ درخواست نامعتبر است.'});if(!req.headers['content-type']?.startsWith('application/json'))return reply(415,{error:'فرمت نامعتبر است.'});let n=0;const parts=[];for await(const chunk of req){n+=chunk.length;if(n>1100000)return reply(413,{error:'حجم بیش از حد است.'});parts.push(chunk);}body=Buffer.concat(parts); }
 if(pathname==='/api/auth/login'&&req.method==='POST'){
 const b=JSON.parse(body),email=normalize(b.email);
 if(!emailOK(email)||!passwordOK(b.password))return reply(401,{error:'ایمیل یا رمز عبور نادرست است.'});
 if(hashing||!rate('global',150)||!rate('email:'+email,5))return reply(429,{error:'کمی بعد دوباره تلاش کنید.'});
 hashing=true;try{
 const h=db.prepare('SELECT hash FROM gp_passwords WHERE email=?').get(email)?.hash;
 const valid=await matches(b.password,h??await dummyPromise);const a=h&&valid?identity(db,email):null;
 if(!a)return reply(401,{error:'ایمیل یا رمز عبور نادرست است.'});
 const t=randomBytes(32).toString('hex');db.prepare('DELETE FROM gp_sessions WHERE expires<=?').run(Date.now());if(token)db.prepare('DELETE FROM gp_sessions WHERE token_hash=?').run(digest(token));
 db.prepare('INSERT INTO gp_sessions VALUES(?,?,?,?)').run(digest(t),a.email,a.user_id,Date.now()+ttl);
 return reply(200,{ok:true},{'Set-Cookie':cookie+'='+t+'; Path=/; HttpOnly; SameSite=Strict; Max-Age='+ttl/1000+(secure?'; Secure':'')});
 }finally{hashing=false;}
 }
 if(pathname==='/api/auth/logout'&&req.method==='POST'){if(token)db.prepare('DELETE FROM gp_sessions WHERE token_hash=?').run(digest(token));return reply(200,{ok:true},{'Set-Cookie':cookie+'=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0'+(secure?'; Secure':'')});}
 if(!actor)return reply(401,{error:'ابتدا وارد حساب شوید.'});
 if(pathname==='/api/auth/admin/password'&&req.method==='POST'){
 if(actor.email!==owner(db)?.email)return reply(403,{error:'دسترسی مدیریت ندارید.'});
 const b=JSON.parse(body),email=normalize(b.email);
 if(email===actor.email||!passwordOK(b.password)||!emailOK(email)||!db.prepare('SELECT email FROM gp_accounts WHERE email=?').get(email))return reply(400,{error:'حساب یا رمز نامعتبر است.'});
 if(hashing)return reply(429,{error:'کمی بعد دوباره تلاش کنید.'});hashing=true;try{await setPassword(db,email,b.password);return reply(200,{ok:true});}finally{hashing=false;}
 }
 const headers=new Headers();headers.set('oai-authenticated-user-id',actor.user_id);headers.set('oai-authenticated-user-email',actor.email);
 if(mutation){headers.set('Origin',origin);headers.set('Content-Type','application/json');}
 const response=await worker.fetch(new Request(url,{method:req.method,headers,...(body?{body}: {})}),{DB:d1(db),GP_OWNER_EMAIL:owner(db)?.email});
 if(response.ok&&pathname==='/api/admin/users'&&req.method==='PUT'){const b=JSON.parse(body);if(b.enabled===false)db.prepare('DELETE FROM gp_sessions WHERE email=?').run(normalize(b.email));}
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
