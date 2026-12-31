import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import worker from '../dist/server/index.js';
import {prepare} from '../web/messages.mjs';
const sql=new DatabaseSync(':memory:');
sql.exec(readFileSync(new URL('../drizzle/0000_accounts.sql',import.meta.url),'utf8'));
const DB={prepare(query){const stmt=sql.prepare(query);let params=[];const wrapper={bind(...values){params=values;return wrapper},async first(){return stmt.get(...params)??null},async all(){return {results:stmt.all(...params)}},async run(){return {meta:{changes:Number(stmt.run(...params).changes)}}}};return wrapper}};
const env={DB,GP_OWNER_EMAIL:'owner@example.test'};
const owner={email:'owner@example.test',id:'owner-123'};
const alice={email:'alice@example.test',id:'alice-123'};
const bob={email:'bob@example.test',id:'bob-123'};
async function call(actor,path,method='GET',data,origin='https://example.test'){
 const headers={};if(actor){headers['oai-authenticated-user-id']=actor.id;headers['oai-authenticated-user-email']=actor.email;}
 if(data!==undefined){headers['Origin']=origin;headers['Content-Type']='application/json';}
 const res=await worker.fetch(new Request('https://example.test'+path,{method,headers,body:data===undefined?undefined:JSON.stringify(data)}),env);
 return [res.status,await res.json()];
}
assert.equal((await call(null,'/api/session'))[0],401);
assert.equal((await call(alice,'/api/session'))[0],403);
assert.equal((await call(owner,'/api/session'))[1].user.role,'superadmin');
for(const u of [alice,bob]) assert.equal((await call(owner,'/api/admin/users','PUT',{email:u.email,label:u.id,names:['امیر'],enabled:true}))[0],200);
assert.equal((await call(alice,'/api/admin/users'))[0],403);
assert.deepEqual((await call(alice,'/api/session'))[1].user.names,['امیر']);
assert.equal((await call({...alice,id:'spoof'},'/api/session'))[0],403);
const mk=(id,sender='امیر')=>{
 const request={mode:'transfer',sender,note:'آزمایش',amount:'100',unit:'toman',parties:[{name:'یک',phone:'09120000000'},{name:'دو',phone:'09120000001'}]};
 return {id,at:1000,mode:'transfer',kind:'original',request,messages:prepare(request),revisions:[]}
};
const entries=(a,items,r=0)=>call(a,'/api/data','PUT',{bucket:'entries',value:items,revision:r});
assert.equal((await entries(alice,[mk('bad','غیرمجاز')]))[0],400);
assert.equal((await entries(alice,[mk('alice-entry')]))[0],200);
assert.equal((await entries(bob,[mk('bob-entry')]))[0],200);
assert.deepEqual((await call(alice,'/api/session'))[1].data.entries.map(x=>x.id),['alice-entry']);
assert.deepEqual((await call(bob,'/api/session'))[1].data.entries.map(x=>x.id),['bob-entry']);
assert.equal((await entries(alice,[mk('alice-entry')],0))[0],409);
const changed=mk('alice-entry');changed.messages[0].status='delivered';changed.messages[0].reply='confirmed';
assert.equal((await entries(alice,[changed],1))[0],200);
const savedMessage=(await call(alice,'/api/session'))[1].data.entries[0].messages[0];
assert.equal(savedMessage.status,'delivered');
assert.equal(Object.hasOwn(savedMessage,'reply'),false,'obsolete response must not be persisted');
// Simulate history written by an older release without a database migration.
const legacyEntry=(await call(alice,'/api/session'))[1].data.entries[0];
legacyEntry.messages[0].reply='disputed';
sql.prepare("UPDATE gp_data SET value_json=? WHERE user_id=? AND bucket='entries'").run(JSON.stringify([legacyEntry]),alice.id);

const forged=mk('alice-entry');forged.messages[0].body='forged';
assert.equal((await entries(alice,[forged],2))[0],400);
assert.equal((await call(alice,'/api/data','PUT',{bucket:'contacts',value:[],revision:0},'https://evil.test'))[0],403);
assert.equal((await call(alice,'/api/admin/export?email='+encodeURIComponent(bob.email)))[0],403);
assert.equal((await call(owner,'/api/admin/export?email='+encodeURIComponent(bob.email)))[1].data.entries[0].id,'bob-entry');
assert.equal((await call(owner,'/api/admin/users','PUT',{email:alice.email,label:'Alice',names:['علی'],enabled:true}))[0],200);
assert.equal((await entries(alice,[changed,mk('forbidden')],2))[0],400);
changed.messages[0].status='sent';
assert.equal((await entries(alice,[changed],2))[0],200);
const legacySaved=(await call(alice,'/api/session'))[1].data.entries[0].messages[0];
assert.equal(legacySaved.status,'sent');
assert.equal(legacySaved.reply,'disputed','new writes cannot change obsolete legacy history');

assert.equal((await call(owner,'/api/admin/users','PUT',{email:alice.email,label:'Alice',names:['علی'],enabled:false}))[0],200);
assert.equal((await call(alice,'/api/session'))[0],403);
assert.equal((await entries(alice,[],3))[0],403);
assert.equal((await call(owner,'/api/admin/users'))[1].users.length,2);
assert.equal((await worker.fetch(new Request('https://example.test/'),env)).status,200);
console.log('PASS: auth, owner role, user isolation, identity binding, allowed names, immutable history, individual statuses, stale revisions, origin checks, admin-only export, revocation.');
const claim=(a,entryId,versionId,indices)=>call(a,'/api/native-sms/claim','POST',{entryId,versionId,indices});
const events=(a,entryId,versionId,events)=>call(a,'/api/native-sms/events','POST',{entryId,versionId,events});
assert.equal((await claim(bob,'alice-entry','alice-entry',[0]))[0],404);
assert.equal((await claim(alice,'alice-entry','alice-entry',[0]))[0],403);
assert.equal((await claim(bob,'bob-entry','bob-entry',[99]))[0],409);
assert.equal((await claim(bob,'bob-entry','bob-entry',[1]))[0],409); // our own party is never a recipient
const original=mk('bob-entry');
const indices=original.messages.flatMap((m,i)=>m.phone?[i]:[]);
const [claimCode,claimed]=await claim(bob,'bob-entry','bob-entry',indices);
assert.equal(claimCode,200);assert.equal(claimed.jobs.length,indices.length);
assert.equal((await claim(bob,'bob-entry','bob-entry',indices))[0],409);
let j=claimed.jobs[0];
assert.equal((await events(bob,'bob-entry','bob-entry',[{index:j.index,attempt:'fake',status:'delivered'}]))[1].entries[0].messages[j.index].status,'queued');
assert.equal((await events(bob,'bob-entry','bob-entry',[{index:j.index,attempt:j.attempt,status:'sending'}]))[1].entries[0].messages[j.index].status,'sending');
assert.equal((await events(bob,'bob-entry','bob-entry',[{index:j.index,attempt:j.attempt,status:'sent'}]))[1].entries[0].messages[j.index].status,'sent');
assert.equal((await events(bob,'bob-entry','bob-entry',[{index:j.index,attempt:j.attempt,status:'delivered'}]))[1].entries[0].messages[j.index].status,'delivered');
assert.equal((await events(bob,'bob-entry','bob-entry',[{index:j.index,attempt:j.attempt,status:'sending'}]))[1].entries[0].messages[j.index].status,'delivered');
const sess=(await call(bob,'/api/session'))[1];
const revised=sess.data.entries;revised[0].messages[j.index].status='opened';revised[0].messages[j.index].statusSource='manual';revised[0].messages[j.index].nativeAttempt=null;
assert.equal((await entries(bob,revised,sess.revisions.entries))[0],200);
assert.equal((await events(bob,'bob-entry','bob-entry',[{index:j.index,attempt:j.attempt,status:'delivered'}]))[1].entries[0].messages[j.index].status,'opened');
console.log('PASS: shared native SMS claim, account isolation, duplicate claim rejection, monotonic delivery, forged attempt ignored, manual overrides protected.');

