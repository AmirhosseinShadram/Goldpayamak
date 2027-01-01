import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {checkMigration,configureOwner,importSnapshot,openDB,passwordHash} from './db.mjs';
import {makeServer} from './server.mjs';
import {restoreBackup} from './backups.mjs';
import {prepare,smsUrl} from '../web-app/web/messages.mjs';

const directory=mkdtempSync(join(tmpdir(),'goldpayamak-migration-'));
const path=join(directory,'legacy.sqlite');
const mapPath=join(directory,'phone-migration.json');
const ownerPhone='09121111111';
const memberPhone='09122222222';
const ownerPassword='owner-test-password!';
const memberPassword='member-test-password!';
const ownerId='old-owner';
const memberId='old-member';
let db,server;

try{
 const legacy=new DatabaseSync(path);
 legacy.exec("CREATE TABLE gp_accounts(email TEXT PRIMARY KEY,user_id TEXT UNIQUE,label TEXT,names_json TEXT,enabled INTEGER,created_at INTEGER);"+
  "CREATE TABLE gp_local_owner(singleton INTEGER PRIMARY KEY,email TEXT,user_id TEXT);"+
  "CREATE TABLE gp_passwords(email TEXT PRIMARY KEY,hash TEXT);"+
  "CREATE TABLE gp_sessions(token_hash TEXT PRIMARY KEY,email TEXT,user_id TEXT,expires INTEGER);"+
  "CREATE TABLE gp_data(user_id TEXT,bucket TEXT,value_json TEXT,revision INTEGER,PRIMARY KEY(user_id,bucket));");
 legacy.prepare('INSERT INTO gp_local_owner VALUES(1,?,?)').run('owner@example.com',ownerId);
 legacy.prepare('INSERT INTO gp_accounts VALUES(?,?,?,?,?,?)').run('member@example.com',memberId,'Member','["امیر"]',1,123);
 legacy.prepare('INSERT INTO gp_passwords VALUES(?,?)').run('owner@example.com',await passwordHash(ownerPassword));
 legacy.prepare('INSERT INTO gp_passwords VALUES(?,?)').run('member@example.com',await passwordHash(memberPassword));
 legacy.prepare('INSERT INTO gp_sessions VALUES(?,?,?,?)').run('old-token','member@example.com',memberId,Date.now()+100000);
 legacy.prepare('INSERT INTO gp_data VALUES(?,?,?,?)').run(ownerId,'preferences','{"dark":true,"size":"normal","names":[]}',7);
 legacy.prepare('INSERT INTO gp_data VALUES(?,?,?,?)').run(memberId,'contacts','[{"id":"old","name":"Original","phone":"09120000000"}]',3);
 legacy.close();

 assert.throws(()=>checkMigration(path,mapPath),/valid mobile number/);
 writeFileSync(mapPath,JSON.stringify({owner:ownerPhone,users:{'member@example.com':'+98 912 111 1111'}}));
 assert.throws(()=>openDB(path,mapPath),/duplicate mobile/);
 const unchanged=new DatabaseSync(path,{readOnly:true});
 assert.equal(unchanged.prepare('SELECT count(*) n FROM gp_passwords').get().n,2);
 assert.equal(unchanged.prepare('SELECT count(*) n FROM gp_sessions').get().n,1);
 assert.equal(unchanged.prepare('SELECT count(*) n FROM gp_data').get().n,2);
 unchanged.close();

 writeFileSync(mapPath,JSON.stringify({owner:ownerPhone,users:{'member@example.com':memberPhone}}));
 checkMigration(path,mapPath);
 db=openDB(path,mapPath);
 assert.equal(db.prepare("SELECT count(*) n FROM sqlite_schema WHERE type='table' AND sql LIKE '%email%'").get().n,0);
 assert.equal(db.prepare('SELECT count(*) n FROM gp_sessions').get().n,0);
 db.exec("ALTER TABLE gp_identities ADD COLUMN party_names_json TEXT NOT NULL DEFAULT '[]'; ALTER TABLE gp_identities DROP COLUMN archived_at; ALTER TABLE gp_identities DROP COLUMN last_seen_at; ALTER TABLE gp_sessions DROP COLUMN last_seen_at;");
 db.prepare('UPDATE gp_identities SET party_names_json=? WHERE user_id=?').run('["فهرست قدیمی"]',memberId);
 db.close();
 db=openDB(path,mapPath);
 assert.equal(db.prepare('SELECT count(*) n FROM gp_identities').get().n,2);
 const origin='http://127.0.0.1:19373';
 server=makeServer({db,origin});await new Promise(resolve=>server.listen(19373,'127.0.0.1',resolve));
 async function call(route,{method='GET',data,token='',headers={}}={}){
  const response=await fetch(origin+route,{method,headers:{...(data===undefined?{}:{Origin:origin,'Content-Type':'application/json'}),...(token?{Cookie:token}:{}),...headers},...(data===undefined?{}:{body:JSON.stringify(data)})});
  return {status:response.status,result:await response.json(),cookie:response.headers.get('set-cookie')?.split(';')[0]};
 }
 const login=(phone,password)=>call('/api/auth/login',{method:'POST',data:{phone,password}});
 const save=(token,data)=>call('/api/admin/users',{method:'PUT',token,data});
 assert.equal((await call('/api/session',{headers:{'oai-authenticated-user-id':ownerId,'oai-authenticated-user-email':'owner@example.com'}})).status,401);
 assert.equal((await login('owner@example.com',ownerPassword)).status,401);
 const admin=(await login('+۹۸ ۹۱۲ ۱۱۱ ۱۱۱۱',ownerPassword)).cookie;
 assert.ok(admin);
 const owner=(await call('/api/session',{token:admin})).result;
 assert.equal(owner.user.id,ownerId);
 assert.equal(owner.user.phone,ownerPhone);
 assert.equal(owner.user.role,'superadmin');
 assert.equal(owner.user.email,undefined);
 assert.equal(owner.data,undefined);
 assert.equal((await call('/api/data',{method:'PUT',token:admin,data:{bucket:'contacts',value:[],revision:0}})).status,403);
 assert.equal(db.prepare("SELECT revision FROM gp_data WHERE user_id=? AND bucket='preferences'").get(ownerId).revision,7);

 const member=(await login('۰۹۱۲۲۲۲۲۲۲۲',memberPassword)).cookie;
 assert.ok(member);
 const session=(await call('/api/session',{token:member})).result;
 assert.equal(session.user.id,memberId);
 assert.deepEqual(session.user.names,['امیر']);
 assert.equal(session.user.partyNames,undefined);
 assert.equal(session.data.contacts[0].id,'old');
 assert.equal(session.revisions.contacts,3);
 assert.equal((await call('/api/admin/users',{token:member})).status,403);
 assert.equal((await call('/api/admin/backup',{method:'POST',token:member,data:{password:memberPassword}})).status,403);
 assert.equal((await call('/api/data',{method:'PUT',token:member,data:{bucket:'contacts',value:[],revision:3},headers:{Origin:'https://example.invalid'}})).status,403);

 const listUsers=async()=>(await call('/api/admin/users',{token:admin})).result.users;
 assert.equal((await listUsers()).find(user=>user.id===memberId).online,true);
 db.prepare('UPDATE gp_sessions SET last_seen_at=? WHERE user_id=?').run(Date.now()-100000,memberId);
 assert.equal((await listUsers()).find(user=>user.id===memberId).online,false);
 assert.equal((await call('/api/presence',{method:'POST',token:member,data:{}})).status,200);
 assert.equal((await listUsers()).find(user=>user.id===memberId).online,true);
 const names=['امیر'];
 assert.equal((await save(admin,{id:memberId,phone:memberPhone,label:'Member',names,enabled:true})).status,200);
 assert.deepEqual((await call('/api/session',{token:member})).result.user.names,names);
 assert.equal(db.prepare('SELECT party_names_json FROM gp_identities WHERE user_id=?').get(memberId).party_names_json,'["فهرست قدیمی"]');

 const request={mode:'transfer',sender:'امیر',note:'',unit:'toman',amount:'100',parties:[
  {name:'حسن',phone:'09125555555'},{name:'رضا',phone:'09126666666'}]};
 const version=(id,request,kind='original',previous=null)=>({id,at:1,mode:request.mode,request,kind,messages:prepare(request,kind,previous)});
 const saveEntries=(value,revision)=>call('/api/data',{method:'PUT',token:member,data:{bucket:'entries',value,revision}});
 assert.equal((await saveEntries([{...version('denied',{...request,sender:'حسن'}),revisions:[]}],0)).status,400);
 const amended={...request,parties:[{...request.parties[0],name:'طرف تازه'},request.parties[1]]};
 const gold={mode:'gold',side:'buy',sender:'امیر',note:'',name:'آزاد',phone:'09125555555',amount:'100',rate:'1000'};
 assert.equal((await saveEntries([{...version('denied-gold',{...gold,sender:'آزاد'}),revisions:[]}],0)).status,400);
 const goldEntry={...version('gold',gold),revisions:[]};
 const entry={...version('transfer',request),revisions:[]};
 assert.equal((await saveEntries([entry,goldEntry],0)).status,200);
 const correction=version('correction',amended,'correction',request);
 assert.equal((await saveEntries([{...entry,revisions:[correction]},goldEntry],1)).status,200);
 assert.equal((await save(admin,{id:memberId,phone:memberPhone,label:'Member',names:[],enabled:true})).status,200);
 const forged={...entry,revisions:[correction,version('cancel',request,'cancel',amended)]};
 assert.equal((await saveEntries([forged,goldEntry],2)).status,400);
 const cancelled={...entry,revisions:[correction,version('cancel',{...amended,note:'درخواست لغو شد'},'cancel',amended)]};
 assert.equal((await saveEntries([cancelled,goldEntry],2)).status,200);
 const openedGold={...goldEntry,messages:goldEntry.messages.map(message=>({...message,status:'opened',statusSource:'manual',nativeAttempt:null}))};
 assert.equal((await saveEntries([cancelled,openedGold],3)).status,200);
 assert.equal((await call('/api/session',{token:member})).result.data.entries[1].messages[0].status,'opened');

 const created={phone:'09123333333',label:'New member',names:['علی'],enabled:true};
 assert.equal((await save(admin,created)).status,400);
 assert.equal((await save(admin,{...created,phone:ownerPhone,password:memberPassword})).status,409);
 assert.equal((await save(admin,{...created,password:memberPassword})).status,200);
 assert.equal((await save(admin,{...created,password:memberPassword})).status,409);
 const users=await listUsers();
 assert.ok(users.every(user=>user.email===undefined&&user.password===undefined));
 assert.equal((await call('/api/admin/export?phone='+memberPhone,{token:admin})).status,404);

 const revised={id:memberId,phone:'09124444444',label:'Updated',names,enabled:true,password:'replacement-password!'};
 assert.equal((await save(admin,revised)).status,200);
 assert.equal((await call('/api/session',{token:member})).status,401);
 assert.equal((await login(memberPhone,memberPassword)).status,401);
 const updated=(await login(revised.phone,revised.password)).cookie;
 assert.ok(updated);
 assert.equal((await call('/api/session',{token:updated})).result.data.contacts[0].id,'old');
 assert.equal((await call('/api/admin/users',{method:'DELETE',token:admin,data:{id:memberId}})).status,404);
 db.prepare('UPDATE gp_identities SET archived_at=? WHERE user_id=?').run(Date.now(),memberId);
 assert.equal((await call('/api/session',{token:updated})).status,401);
 assert.equal((await login(revised.phone,revised.password)).status,401);
 const archived=(await listUsers()).find(user=>user.id===memberId);
 assert.equal(archived.enabled,false);
 assert.equal(archived.online,false);
 assert.equal((await call('/api/admin/users/restore',{method:'POST',token:admin,data:{id:memberId}})).status,404);
 assert.equal((await save(admin,revised)).status,200);
 const restored=(await login(revised.phone,revised.password)).cookie;
 assert.ok(restored);
 assert.equal((await call('/api/session',{token:restored})).result.data.entries[0].revisions[1].kind,'cancel');
 assert.equal((await call('/api/admin/backup',{method:'POST',token:admin,data:{password:'wrong-password-test'}})).status,403);
 const backup=await fetch(origin+'/api/admin/backup',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json',Cookie:admin},
  body:JSON.stringify({password:ownerPassword})});
 assert.equal(backup.status,200);
 assert.match(backup.headers.get('content-disposition'),/^attachment;/);
 assert.equal(backup.headers.get('cache-control'),'no-store');
 const snapshotPath=join(directory,'download.sqlite');
 const backupBytes=Buffer.from(await backup.arrayBuffer());
 writeFileSync(snapshotPath,backupBytes);
 const snapshot=new DatabaseSync(snapshotPath,{readOnly:true});
 try{
  assert.equal(snapshot.prepare('PRAGMA quick_check').get().quick_check,'ok');
  assert.equal(snapshot.prepare('SELECT count(*) n FROM gp_identities').get().n,3);
  assert.equal(snapshot.prepare('SELECT count(*) n FROM gp_sessions').get().n,0);
  assert.equal(snapshot.prepare("SELECT revision FROM gp_data WHERE user_id=? AND bucket='entries'").get(memberId).revision,4);
 }finally{snapshot.close();}
 assert.equal((await call('/api/session',{token:admin})).status,200);
 const {password,...disabled}=revised;
 assert.equal((await save(admin,{...disabled,enabled:false})).status,200);
 assert.equal((await call('/api/session',{token:restored})).status,401);
 assert.equal((await login(revised.phone,password)).status,401);
 const upload=(bytes,token=admin)=>fetch(origin+'/api/admin/backup/preview',{method:'POST',headers:{
  Origin:origin,'Content-Type':'application/vnd.sqlite3',Cookie:token},body:bytes});
 assert.equal((await upload(backupBytes,'')).status,401);
 assert.equal((await upload(Buffer.from('invalid backup'))).status,400);
 const previousSnapshot=new DatabaseSync(snapshotPath);
 try{
  previousSnapshot.prepare("UPDATE gp_identities SET password_hash=? WHERE role='superadmin'").run(await passwordHash('previous-owner-password!'));
  previousSnapshot.exec('ALTER TABLE gp_identities DROP COLUMN archived_at; ALTER TABLE gp_identities DROP COLUMN last_seen_at;');
 }finally{previousSnapshot.close();}
 const preview=await upload(readFileSync(snapshotPath));
 assert.equal(preview.status,200);
 const staged=await preview.json();
 assert.deepEqual(staged.summary,{users:2,records:2,contacts:1,preferences:1});
 const restore=(body,token=admin)=>call('/api/admin/backup/restore',{method:'POST',token,data:body});
 assert.equal((await restore({id:staged.id,password:ownerPassword})).status,400);
 assert.equal((await restore({id:staged.id,confirm:true,password:'invalid-password-example'})).status,403);
 assert.equal(db.prepare('SELECT enabled FROM gp_identities WHERE user_id=?').get(memberId).enabled,0);
 assert.equal((await call('/api/admin/backup/recovery',{token:admin})).result.files.length,0);
 const replaced=await restore({id:staged.id,confirm:true,password:ownerPassword});
 assert.equal(replaced.status,200);
 const safetyFile=join(directory,'recovery-backups',replaced.result.recovery);
 const safety=new DatabaseSync(safetyFile,{readOnly:true});
 try{
  assert.equal(safety.prepare('SELECT enabled FROM gp_identities WHERE user_id=?').get(memberId).enabled,0);
  assert.equal(safety.prepare('SELECT count(*) n FROM gp_sessions').get().n,0);
 }finally{safety.close();}
 assert.equal((await call('/api/session',{token:admin})).status,401);
 assert.equal(db.prepare('SELECT enabled FROM gp_identities WHERE user_id=?').get(memberId).enabled,1);
 const restoredMember=(await login(revised.phone,password)).cookie;
 assert.ok(restoredMember);
 assert.equal((await call('/api/session',{token:restoredMember})).result.data.entries[0].revisions[1].kind,'cancel');
 const newAdmin=(await login(ownerPhone,ownerPassword)).cookie;
 assert.ok(newAdmin);
 assert.equal((await restore({id:staged.id,confirm:true,password:ownerPassword},newAdmin)).status,400);
 assert.equal((await call('/api/admin/backup/recovery',{token:newAdmin})).result.files[0].id,replaced.result.recovery);
 const safetyDownload=await fetch(origin+'/api/admin/backup/recovery',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json',Cookie:newAdmin},
  body:JSON.stringify({id:replaced.result.recovery,password:ownerPassword})});
 assert.equal(safetyDownload.status,200);
 await safetyDownload.arrayBuffer();

 const page=await (await fetch(origin+'/')).text();
 assert.match(page,/id="local-phone"/);
 assert.doesNotMatch(page,/type="email"/);
 assert.doesNotMatch(page,/id="preview-next"/);
 assert.match(page,/rel="apple-touch-icon" sizes="180x180"/);
 for(const image of ['sms_guide_app_info.jpg','sms_guide_menu.jpg','sms_guide_restricted.jpg','sms_guide_permissions.jpg','sms_guide_allowed.jpg']){
  const response=await fetch(origin+'/assets/'+image);
  assert.equal(response.status,200);
  assert.equal(response.headers.get('content-type'),'image/jpeg');
 }
 const manifestResponse=await fetch(origin+'/manifest.webmanifest');
 assert.match(manifestResponse.headers.get('content-type'),/^application\/manifest\+json/);
 const manifest=await manifestResponse.json();
 assert.equal(manifest.display,'standalone');
 assert.equal(manifest.start_url,'/');
 for(const size of [180,192,512]){
  const icon=await fetch(origin+'/assets/goldpayamak-'+size+'.png');
  assert.equal(icon.headers.get('content-type'),'image/png');
  const png=Buffer.from(await icon.arrayBuffer());
  assert.equal(png.readUInt32BE(16),size);
  assert.equal(png.readUInt32BE(20),size);
 }
 assert.equal(smsUrl('09123456789','متن','iPhone'),'sms:09123456789&body='+encodeURIComponent('متن'));
 assert.equal(smsUrl('09123456789','متن',{userAgent:'Macintosh',platform:'MacIntel',maxTouchPoints:5}),'sms:09123456789&body='+encodeURIComponent('متن'));
 assert.equal(smsUrl('09123456789','متن','iPhone',{includeBody:false}),'sms:09123456789');
 assert.match(smsUrl('09123456789','متن','Android'),/^sms:09123456789\?body=/);
 assert.equal((await fetch(origin+'/state/goldpayamak.sqlite')).status,404);

 // Private registration is off by default, existing users are unlimited, and
 // an invitation is bound to a single phone, expires and is consumed once.
 assert.equal((await call('/api/session',{token:restoredMember})).result.user.subscription.kind,'unlimited');
 const config=()=>call('/api/auth/registration');
 const settings=(data,token=newAdmin)=>call('/api/admin/registration',{method:'PUT',token,data});
 const invite=(phone,token=newAdmin)=>call('/api/admin/registration/invite',{method:'POST',token,data:{phone}});
 const trialPhone='09127777777',trialPassword='trial-password-example';
 const register=(code,phone=trialPhone)=>call('/api/auth/register',{method:'POST',data:{phone,name:'  نام آزمایشی  ',password:trialPassword,code,names:['نام اضافی'],role:'superadmin',trialDays:365}});
 assert.deepEqual((await config()).result,{inviteEnabled:false,trialDays:30,publicEnabled:false});
 assert.equal((await invite(trialPhone)).status,403);
 assert.equal((await settings({inviteEnabled:true,trialDays:7},restoredMember)).status,403);
 assert.equal((await settings({inviteEnabled:true,trialDays:0})).status,400);
 assert.equal((await settings({inviteEnabled:true,trialDays:7})).status,200);
 assert.equal((await invite(revised.phone)).status,409);
 const first=(await invite(trialPhone)).result.code;
 assert.match(first,/^[a-f0-9]{32}$/);
 assert.equal((await register(first,'09129999999')).status,400);
 db.prepare('UPDATE gp_registration_invites SET expires_at=? WHERE phone=?').run(Date.now()-1,trialPhone);
 assert.equal((await register(first)).status,400);
 const code=(await invite(trialPhone)).result.code;
 assert.equal((await settings({inviteEnabled:false,trialDays:7})).status,200);
 assert.equal((await settings({inviteEnabled:true,trialDays:7})).status,200);
 assert.equal((await register(code)).status,400);
 const freshCode=(await invite(trialPhone)).result.code;
 assert.equal((await register(freshCode)).status,201);
 assert.equal((await register(freshCode)).status,400);
 const trialToken=(await login(trialPhone,trialPassword)).cookie;
 assert.ok(trialToken);
 const trial=(await call('/api/session',{token:trialToken})).result;
 assert.equal(trial.user.role,'user');
 assert.equal((await save(newAdmin,{id:trial.user.id,phone:trialPhone,label:'آزمایشی',names:['نام اول','نام دوم'],enabled:true})).status,422);
 assert.deepEqual(trial.user.names,['نام آزمایشی']);
 assert.equal(trial.user.subscription.kind,'trial');
 assert.equal(trial.user.subscription.active,true);
 assert.equal(trial.user.subscription.expiresAt-trial.user.subscription.startedAt,7*86400000);
 assert.equal((await call('/api/admin/registration',{token:trialToken})).status,403);
 const trialEntry={...version('trial-entry',{...request,sender:'نام آزمایشی'}),revisions:[]};
 const writeTrial=(bucket,value,revision=0)=>call('/api/data',{method:'PUT',token:trialToken,data:{bucket,value,revision}});
 assert.equal((await writeTrial('entries',[trialEntry])).status,200);
 assert.equal((await writeTrial('entries',[{...version('bad-name',request),revisions:[]}],1)).status,400);
 assert.equal((await settings({inviteEnabled:true,trialDays:30})).status,200);
 assert.equal((await call('/api/session',{token:trialToken})).result.user.subscription.expiresAt,trial.user.subscription.expiresAt);
 // Simulate expiry using the server's persisted timestamps, not client time.
 db.prepare('UPDATE gp_identities SET trial_started_at=?,subscription_expires_at=? WHERE user_id=?').run(Date.now()-8*86400000,Date.now()-1000,trial.user.id);
 const expired=(await call('/api/session',{token:trialToken})).result;
 assert.equal(expired.user.subscription.active,false);
 assert.equal(expired.data.entries.length,1);
 assert.equal((await writeTrial('entries',[],1)).status,402);
 assert.equal((await writeTrial('contacts',[])).status,402);
 assert.equal((await call('/api/native-sms/claim',{method:'POST',token:trialToken,data:{entryId:'trial-entry',versionId:'trial-entry',indices:[0]}})).status,402);
 assert.equal((await writeTrial('preferences',{dark:true,size:'normal',names:[]})).status,200);
 const temporaryInvite=(await invite('09128888888')).result.code;
 assert.ok(temporaryInvite);
 const trialBackup=await fetch(origin+'/api/admin/backup',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json',Cookie:newAdmin},body:JSON.stringify({password:ownerPassword})});
 assert.equal(trialBackup.status,200);
 const trialFile=join(directory,'trial.sqlite');
 writeFileSync(trialFile,Buffer.from(await trialBackup.arrayBuffer()));
 const trialSnapshot=new DatabaseSync(trialFile,{readOnly:true});
 try{
  assert.equal(trialSnapshot.prepare('SELECT count(*) n FROM gp_registration_invites').get().n,0);
  assert.equal(trialSnapshot.prepare('SELECT invite_enabled FROM gp_registration_settings').get().invite_enabled,0);
 }finally{trialSnapshot.close();}
 restoreBackup(db,trialFile,db.prepare("SELECT * FROM gp_identities WHERE role='superadmin'").get());
 assert.equal(db.prepare('SELECT subscription_expires_at FROM gp_identities WHERE user_id=?').get(trial.user.id).subscription_expires_at,expired.user.subscription.expiresAt);
 assert.equal((await config()).result.inviteEnabled,false);
 assert.equal(db.prepare('SELECT count(*) n FROM gp_registration_invites').get().n,0);
 console.log('PASS: private invites, one-name trials, server expiry, read-only histories, safe restore and unchanged existing accounts');
 // Deletion requires a confirmed current owner password, is account-scoped,
 // revokes every session and permits a new account on the very same phone.
 const deletionAdmin=(await login(ownerPhone,ownerPassword)).cookie;
 const deletedSession=(await login(trialPhone,trialPassword)).cookie;
 const secondSession=(await login(trialPhone,trialPassword)).cookie;
 assert.ok(deletionAdmin&&deletedSession&&secondSession);
 const remove=(overrides={},token=deletionAdmin)=>call('/api/admin/users/delete',{method:'POST',token,data:{id:trial.user.id,phone:trialPhone,confirm:true,password:ownerPassword,...overrides}});
 assert.equal((await remove({},deletedSession)).status,403);
 assert.equal((await remove({},'')).status,401);
 assert.equal((await remove({confirm:false})).status,400);
 assert.equal((await remove({password:'wrong-admin-password'})).status,403);
 assert.equal((await remove({id:ownerId,phone:ownerPhone})).status,404);
 assert.equal((await remove({phone:'09128888888'})).status,409);
 assert.equal(db.prepare('SELECT count(*) n FROM gp_data WHERE user_id=?').get(trial.user.id).n,2);
 // Simulate an outstanding invitation; the delete must invalidate it too.
 db.prepare('INSERT INTO gp_registration_invites VALUES(?,?,?)').run(trialPhone,'unused-test-hash',Date.now()+100000);
 assert.equal((await remove()).status,200);
 assert.equal((await remove()).status,404);
 for(const table of ['gp_identities','gp_data','gp_sessions']){
  assert.equal(db.prepare('SELECT count(*) n FROM '+table+' WHERE user_id=?').get(trial.user.id).n,0);
 }
 assert.equal(db.prepare('SELECT count(*) n FROM gp_registration_invites WHERE phone=?').get(trialPhone).n,0);
 assert.equal((await call('/api/session',{token:deletedSession})).status,401);
 assert.equal((await call('/api/session',{token:secondSession})).status,401);
 assert.equal((await call('/api/data',{method:'PUT',token:deletedSession,data:{bucket:'contacts',value:[],revision:0}})).status,401);
 assert.equal((await login(trialPhone,trialPassword)).status,401);
 assert.ok(db.prepare('SELECT 1 FROM gp_identities WHERE user_id=?').get(ownerId));
 assert.equal(db.prepare("SELECT revision FROM gp_data WHERE user_id=? AND bucket='entries'").get(memberId).revision,4);
 assert.equal((await settings({inviteEnabled:true,trialDays:30},deletionAdmin)).status,200);
 const replacementCode=(await invite(trialPhone,deletionAdmin)).result.code;
 assert.equal((await register(replacementCode)).status,201);
 const replacement=(await login(trialPhone,trialPassword)).cookie;
 assert.ok(replacement);
 const newAccount=(await call('/api/session',{token:replacement})).result;
 assert.notEqual(newAccount.user.id,trial.user.id);
 assert.deepEqual(newAccount.data.entries,[]);
 assert.deepEqual(newAccount.data.contacts,[]);
 assert.equal((await call('/api/session',{token:secondSession})).status,401);
 console.log('PASS: confirmed permanent deletion, owner protection, session revocation, other histories preserved and same-number re-registration');
 const imported=openDB(':memory:');
 try{
  importSnapshot(imported,{format:'goldpayamak-d1-v1',tables:{gp_accounts:[],gp_data:[{
   user_id:ownerId,bucket:'contacts',value_json:'[]',revision:4
  }]}},{owner:ownerPhone});
  await configureOwner(imported,ownerPhone,ownerPassword);
  assert.equal(imported.prepare('SELECT user_id FROM gp_identities WHERE phone=?').get(ownerPhone).user_id,ownerId);
  assert.equal(imported.prepare('SELECT revision FROM gp_data WHERE user_id=?').get(ownerId).revision,4);
 }finally{imported.close();}
 const fresh=openDB(':memory:');
 try{
  await configureOwner(fresh,ownerPhone,ownerPassword);
  assert.equal(fresh.prepare('SELECT phone FROM gp_identities').get().phone,ownerPhone);
 }finally{fresh.close();}
 console.log('PASS: account restrictions, mobile login, snapshot preview, confirmed restore, retained safety backup and preserved histories');
}finally{
 if(server)await new Promise(resolve=>server.close(resolve));
 db?.close();
 rmSync(directory,{recursive:true,force:true});
}
