import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {checkMigration,configureOwner,importSnapshot,openDB,passwordHash} from './db.mjs';
import {makeServer} from './server.mjs';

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
 assert.equal(owner.data.preferences.dark,true);
 assert.equal(owner.revisions.preferences,7);

 const member=(await login('۰۹۱۲۲۲۲۲۲۲۲',memberPassword)).cookie;
 assert.ok(member);
 const session=(await call('/api/session',{token:member})).result;
 assert.equal(session.user.id,memberId);
 assert.deepEqual(session.user.names,['امیر']);
 assert.equal(session.data.contacts[0].id,'old');
 assert.equal(session.revisions.contacts,3);
 assert.equal((await call('/api/admin/users',{token:member})).status,403);
 assert.equal((await call('/api/data',{method:'PUT',token:member,data:{bucket:'contacts',value:[],revision:3},headers:{Origin:'https://example.invalid'}})).status,403);

 const created={phone:'09123333333',label:'New member',names:['علی'],enabled:true};
 assert.equal((await save(admin,created)).status,400);
 assert.equal((await save(admin,{...created,phone:ownerPhone,password:memberPassword})).status,409);
 assert.equal((await save(admin,{...created,password:memberPassword})).status,200);
 assert.equal((await save(admin,{...created,password:memberPassword})).status,409);
 const users=(await call('/api/admin/users',{token:admin})).result.users;
 assert.ok(users.every(user=>user.email===undefined&&user.password===undefined));
 const exported=(await call('/api/admin/export?phone='+memberPhone,{token:admin})).result;
 assert.equal(exported.data.contacts[0].id,'old');
 assert.equal((await call('/api/admin/export?phone='+ownerPhone,{token:admin})).result.data.contacts.length,0);

 const revised={id:memberId,phone:'09124444444',label:'Updated',names:['امیر'],enabled:true,password:'replacement-password!'};
 assert.equal((await save(admin,revised)).status,200);
 assert.equal((await call('/api/session',{token:member})).status,401);
 assert.equal((await login(memberPhone,memberPassword)).status,401);
 const updated=(await login(revised.phone,revised.password)).cookie;
 assert.ok(updated);
 assert.equal((await call('/api/session',{token:updated})).result.data.contacts[0].id,'old');
 const {password,...disabled}=revised;
 assert.equal((await save(admin,{...disabled,enabled:false})).status,200);
 assert.equal((await call('/api/session',{token:updated})).status,401);
 assert.equal((await login(revised.phone,password)).status,401);
 assert.equal((await call('/api/auth/logout',{method:'POST',token:admin,data:{}})).status,200);
 assert.equal((await call('/api/session',{token:admin})).status,401);

 const page=await (await fetch(origin+'/')).text();
 assert.match(page,/id="local-phone"/);
 assert.doesNotMatch(page,/type="email"/);
 assert.equal((await fetch(origin+'/state/goldpayamak.sqlite')).status,404);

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
 console.log('PASS: migration and rollback, preserved records and passwords, phone-only login, account CRUD, access isolation, D1 import, fresh owner');
}finally{
 if(server)await new Promise(resolve=>server.close(resolve));
 db?.close();
 rmSync(directory,{recursive:true,force:true});
}
