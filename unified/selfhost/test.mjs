import assert from 'node:assert/strict';
import {openDB,importSnapshot,setPassword} from './db.mjs';
import {makeServer} from './server.mjs';
const db=openDB(':memory:');
importSnapshot(db,{format:'goldpayamak-d1-v1',tables:{gp_accounts:[],gp_data:[{user_id:'old-owner',bucket:'preferences',value_json:JSON.stringify({dark:true,size:'normal',names:[]}),revision:1}]}},'owner@example.com');
await setPassword(db,'owner@example.com','owner-test-password!');
const origin='http://127.0.0.1:19373',server=makeServer({db,origin});await new Promise(r=>server.listen(19373,'127.0.0.1',r));
let admin='',member='';
async function call(path,{method='GET',data,token='',headers={}}={}){
 const r=await fetch(origin+path,{method,headers:{...(data!==undefined?{Origin:origin,'Content-Type':'application/json'}:{}),...(token?{Cookie:token}:{}),...headers},...(data!==undefined?{body:JSON.stringify(data)}:{})});
 const result=await r.json();return {status:r.status,result,cookie:r.headers.get('set-cookie')?.split(';')[0]};
}
try{
 assert.equal((await call('/api/session',{headers:{'oai-authenticated-user-id':'old-owner','oai-authenticated-user-email':'owner@example.com'}})).status,401);
 const login=await call('/api/auth/login',{method:'POST',data:{email:'owner@example.com',password:'owner-test-password!'}});assert.equal(login.status,200);admin=login.cookie;
 const session=await call('/api/session',{token:admin});assert.equal(session.result.user.id,'old-owner');assert.equal(session.result.data.preferences.dark,true);
 assert.equal((await call('/api/admin/users',{method:'PUT',token:admin,data:{email:'member@example.com',label:'Member',names:['امیر'],enabled:true}})).status,200);
 assert.equal((await call('/api/auth/admin/password',{method:'POST',token:admin,data:{email:'member@example.com',password:'member-test-password!'}})).status,200);
 const m=await call('/api/auth/login',{method:'POST',data:{email:'member@example.com',password:'member-test-password!'}});assert.equal(m.status,200);member=m.cookie;
 const ms=await call('/api/session',{token:member});assert.equal(ms.result.user.role,'user');assert.notEqual(ms.result.user.id,'old-owner');assert.deepEqual(ms.result.user.names,['امیر']);assert.equal(ms.result.data.preferences.dark,false);
 assert.equal((await call('/api/admin/users',{token:member})).status,403);
 assert.equal((await call('/api/data',{method:'PUT',token:member,data:{bucket:'contacts',value:[{id:'one',name:'test',phone:'09120000000'}],revision:0}})).status,200);
 assert.equal((await call('/api/session',{token:admin})).result.data.contacts.length,0);
 assert.equal((await call('/api/session',{token:member})).result.data.contacts.length,1);
 assert.equal((await call('/api/data',{method:'PUT',token:member,data:{bucket:'contacts',value:[],revision:1},headers:{Origin:'https://evil.example'}})).status,403);
 assert.equal((await call('/api/admin/users',{method:'PUT',token:admin,data:{email:'member@example.com',label:'Member',names:['امیر'],enabled:false}})).status,200);
 assert.equal((await call('/api/session',{token:member})).status,401);
 assert.equal((await call('/api/auth/logout',{method:'POST',token:admin,data:{}})).status,200);
 assert.equal((await call('/api/session',{token:admin})).status,401);
 assert.match(await (await fetch(origin+'/')).text(),/local-password/);
 assert.equal((await fetch(origin+'/../../state/goldpayamak.sqlite')).status,404);
 console.log('PASS: login, migrated owner identity, isolated histories, permissions, CSRF, logout, static routes');
}finally{await new Promise(r=>server.close(r));db.close();}
