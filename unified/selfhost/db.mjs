import {DatabaseSync} from 'node:sqlite';
import {mkdirSync,chmodSync,readFileSync} from 'node:fs';
import {dirname,join} from 'node:path';
import {randomBytes,randomUUID,scrypt,timingSafeEqual,createHash} from 'node:crypto';
import {promisify} from 'node:util';
import {phoneNumber} from '../web-app/web/messages.mjs';
const derive=promisify(scrypt);

export const passwordOK=v=>typeof v==='string'&&v.length>=12&&v.length<=128;
export const digest=v=>createHash('sha256').update(v).digest('hex');
export async function passwordHash(p,salt=randomBytes(16).toString('hex')){
 if(!passwordOK(p))throw Error('Password must contain 12–128 characters');
 return salt+':'+(await derive(p,salt,64,{N:131072,r:8,p:1,maxmem:256*1024*1024})).toString('hex');
}
export async function matches(p,hash){
 if(!passwordOK(p)||!hash)return false;
 const actual=await passwordHash(p,hash.split(':')[0]);return timingSafeEqual(Buffer.from(actual),Buffer.from(hash));
}

export function normalizePhone(value) {
 if(typeof value!=='string'||value.length>40)return null;
 return phoneNumber(value)||null;
}

function transaction(db,work){
 db.exec('BEGIN IMMEDIATE');
 try{const result=work();db.exec('COMMIT');return result;}
 catch(error){db.exec('ROLLBACK');throw error;}
}

function schema(db){
 db.exec(`
 CREATE TABLE IF NOT EXISTS gp_identities(
  user_id TEXT PRIMARY KEY NOT NULL, phone TEXT NOT NULL UNIQUE, role TEXT NOT NULL CHECK(role IN ('superadmin','user')),
  label TEXT NOT NULL, names_json TEXT NOT NULL DEFAULT '[]', enabled INTEGER NOT NULL CHECK(enabled IN (0,1)),
  created_at INTEGER NOT NULL, password_hash TEXT, registered INTEGER NOT NULL CHECK(registered IN (0,1)),
  archived_at INTEGER, last_seen_at INTEGER
 );
 CREATE UNIQUE INDEX IF NOT EXISTS gp_single_owner ON gp_identities(role) WHERE role='superadmin';
 CREATE TABLE IF NOT EXISTS gp_data(user_id TEXT NOT NULL,bucket TEXT NOT NULL,value_json TEXT NOT NULL,revision INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(user_id,bucket));
 CREATE TABLE IF NOT EXISTS gp_sessions(token_hash TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES gp_identities(user_id),expires INTEGER NOT NULL,last_seen_at INTEGER);
 CREATE INDEX IF NOT EXISTS gp_sessions_user ON gp_sessions(user_id);
 CREATE TABLE IF NOT EXISTS gp_registration_settings(id INTEGER PRIMARY KEY CHECK(id=1),invite_enabled INTEGER NOT NULL DEFAULT 0 CHECK(invite_enabled IN (0,1)),trial_days INTEGER NOT NULL DEFAULT 30 CHECK(trial_days BETWEEN 1 AND 365));
 INSERT OR IGNORE INTO gp_registration_settings(id) VALUES(1);
 CREATE TABLE IF NOT EXISTS gp_registration_invites(phone TEXT PRIMARY KEY,code_hash TEXT NOT NULL,expires_at INTEGER NOT NULL);
 `);
 const identityColumns=new Set(db.prepare('PRAGMA table_info(gp_identities)').all().map(column=>column.name));
 for(const column of ['trial_started_at','subscription_expires_at'])if(!identityColumns.has(column))db.exec('ALTER TABLE gp_identities ADD COLUMN '+column+' INTEGER');
 if(!identityColumns.has('archived_at'))db.exec('ALTER TABLE gp_identities ADD COLUMN archived_at INTEGER');
 if(!identityColumns.has('last_seen_at'))db.exec('ALTER TABLE gp_identities ADD COLUMN last_seen_at INTEGER');
 if(!db.prepare('PRAGMA table_info(gp_sessions)').all().some(column=>column.name==='last_seen_at')){
  db.exec('ALTER TABLE gp_sessions ADD COLUMN last_seen_at INTEGER');
 }
}

const tableExists=(db,name)=>!!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?").get(name);
const legacyEmail=email=>String(email??'').trim().toLowerCase();
const readMapping=path=>{
 try{return JSON.parse(readFileSync(path,'utf8'));}
 catch(error){if(error.code==='ENOENT')return {};throw Error('Invalid phone migration JSON');}
};

function migrationPlan(accounts,oldOwner,mapping){
 if(!mapping||typeof mapping!=='object'||Array.isArray(mapping)||
    (mapping.users!==undefined&&(!mapping.users||typeof mapping.users!=='object'||Array.isArray(mapping.users)))){
  throw Error('Phone migration map must contain an owner number and a users object');
 }
 const numbers=mapping.users??{};
 const userEmails=new Set(accounts.map(account=>legacyEmail(account.email)));
 if(Object.keys(numbers).some(email=>!userEmails.has(legacyEmail(email))))throw Error('Phone migration map contains unknown accounts');
 const byEmail=new Map(Object.entries(numbers).map(([email,phone])=>[legacyEmail(email),phone]));
 if(byEmail.size!==Object.keys(numbers).length)throw Error('Phone migration map repeats a legacy account');
 const phones=new Set();
 function requirePhone(value){
  const phone=normalizePhone(value);
  if(!phone)throw Error('A valid mobile number is required for each existing account');
  if(phones.has(phone))throw Error('Phone migration map contains duplicate mobile numbers');
  phones.add(phone);
  return phone;
 }
 const users=accounts.map(account=>({...account,phone:requirePhone(byEmail.get(legacyEmail(account.email)))}));
 const manager=oldOwner?{...oldOwner,phone:requirePhone(mapping.owner)}:null;
 if(!manager&&mapping.owner!==undefined)throw Error('The phone migration map supplies a number for a missing owner');
 return {users,manager};
}

function legacyPlan(db,mapping){
 const accounts=db.prepare('SELECT * FROM gp_accounts').all();
 const oldOwner=db.prepare('SELECT email,user_id FROM gp_local_owner').get();
 const knownIds=new Set(accounts.map(account=>account.user_id).filter(Boolean));
 if(oldOwner&&knownIds.has(oldOwner.user_id))throw Error('Legacy account and owner share a user ID');
 if(oldOwner)knownIds.add(oldOwner.user_id);
 if(db.prepare('SELECT DISTINCT user_id FROM gp_data').all().some(row=>!knownIds.has(row.user_id))){
  throw Error('Legacy database has history without a matching account; migration stopped');
 }
 return migrationPlan(accounts,oldOwner,mapping);
}

function insertMigrated(db,{users,manager},password=()=>null){
 const insert=db.prepare('INSERT INTO gp_identities(user_id,phone,role,label,names_json,enabled,created_at,password_hash,registered) VALUES(?,?,?,?,?,?,?,?,?)');
 for(const account of users){
  insert.run(account.user_id??randomUUID(),account.phone,'user',account.label,account.names_json,account.enabled,account.created_at,password(account.email),Number(!!account.user_id));
 }
 if(manager)insert.run(manager.user_id,manager.phone,'superadmin','مدیر کل','[]',1,Date.now(),password(manager.email),1);
}

const defaultMap=path=>process.env.GP_PHONE_MIGRATION_MAP??join(dirname(path),'phone-migration.json');

export function checkMigration(path,mapFile=defaultMap(path)){
 const db=new DatabaseSync(path,{readOnly:true});
 try{
  if(tableExists(db,'gp_accounts'))legacyPlan(db,readMapping(mapFile));
 }finally{db.close();}
}

export function openDB(path,mapFile=defaultMap(path)){
 if(path!==':memory:')mkdirSync(dirname(path),{recursive:true,mode:0o700});
 const db=new DatabaseSync(path);
 try{
  db.exec('PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON;');
  transaction(db,()=>{
   if(!tableExists(db,'gp_accounts')){schema(db);return;}
   const plan=legacyPlan(db,readMapping(mapFile));
   db.exec('DROP TABLE gp_sessions');
   schema(db);
   const hashes=db.prepare('SELECT hash FROM gp_passwords WHERE email=?');
   insertMigrated(db,plan,email=>hashes.get(email)?.hash??null);
   db.exec('DROP TABLE gp_passwords; DROP TABLE gp_local_owner; DROP TABLE gp_accounts;');
  });
  db.exec('PRAGMA journal_mode=WAL');
  if(path!==':memory:')chmodSync(path,0o600);
  return db;
 }catch(error){db.close();throw error;}
}

export const owner=db=>db.prepare("SELECT * FROM gp_identities WHERE role='superadmin'").get();
export function d1(db){return {prepare(sql){const stmt=db.prepare(sql);function bound(args){return {first:async()=>stmt.get(...args)??null,all:async()=>({results:stmt.all(...args)}),run:async()=>({meta:{changes:stmt.run(...args).changes}})}}return {...bound([]),bind:(...args)=>bound(args)}}}}

export async function configureOwner(db,phone,password){
 const hash=await passwordHash(password);
 transaction(db,()=>{
  const current=owner(db);
  if(current&&current.phone!==phone)throw Error('Existing owner mobile number differs');
  if(!current){
   db.prepare("INSERT INTO gp_identities(user_id,phone,role,label,names_json,enabled,created_at,password_hash,registered) VALUES(?,?,'superadmin','مدیر کل','[]',1,?,?,1)")
    .run(randomUUID(),phone,Date.now(),hash);
   return;
  }
  db.prepare('UPDATE gp_identities SET password_hash=? WHERE user_id=?').run(hash,current.user_id);
  db.prepare('DELETE FROM gp_sessions WHERE user_id=?').run(current.user_id);
 });
}

export async function saveMember(db,{id,phone,label,names,enabled,password}){
 const hash=password?await passwordHash(password):null;
 return transaction(db,()=>{
  const previous=id?db.prepare("SELECT * FROM gp_identities WHERE user_id=? AND role='user'").get(id):null;
  if(id&&!previous)return 404;
  if(previous?.subscription_expires_at!=null&&names.length!==1)return 422;
  const numberOwner=db.prepare('SELECT user_id FROM gp_identities WHERE phone=?').get(phone);
  if(numberOwner&&numberOwner.user_id!==previous?.user_id)return 409;
  if(!previous){
   db.prepare("INSERT INTO gp_identities(user_id,phone,role,label,names_json,enabled,created_at,password_hash,registered) VALUES(?,?,'user',?,?,?,?,?,0)")
    .run(randomUUID(),phone,label,JSON.stringify(names),Number(enabled),Date.now(),hash);
  }else{
   db.prepare('UPDATE gp_identities SET phone=?,label=?,names_json=?,enabled=?,password_hash=?,archived_at=NULL WHERE user_id=?')
    .run(phone,label,JSON.stringify(names),Number(enabled),hash??previous.password_hash,id);
   if(hash||!enabled||phone!==previous.phone)db.prepare('DELETE FROM gp_sessions WHERE user_id=?').run(id);
  }
  return 200;
 });
}

// Delete only a regular user, and remove all account-owned state atomically.
export function deleteMember(db,id,phone){
 return transaction(db,()=>{
  const member=db.prepare("SELECT phone FROM gp_identities WHERE user_id=? AND role='user'").get(id);
  if(!member)return 404;
  if(member.phone!==phone)return 409;
  db.prepare('DELETE FROM gp_sessions WHERE user_id=?').run(id);
  db.prepare('DELETE FROM gp_data WHERE user_id=?').run(id);
  db.prepare('DELETE FROM gp_registration_invites WHERE phone=?').run(phone);
  db.prepare("DELETE FROM gp_identities WHERE user_id=? AND role='user'").run(id);
  return 200;
 });
}

export function recordPresence(db,tokenHash,id,now){
 transaction(db,()=>{
  const updated=db.prepare(`UPDATE gp_sessions SET last_seen_at=?
   WHERE token_hash=? AND user_id=? AND expires>? AND (last_seen_at IS NULL OR last_seen_at<=?)`)
   .run(now,tokenHash,id,now,now-25000);
  if(updated.changes)db.prepare('UPDATE gp_identities SET last_seen_at=max(coalesce(last_seen_at,0),?) WHERE user_id=?').run(now,id);
 });
}

export function importSnapshot(db,snapshot,mapping){
 if(snapshot?.format!=='goldpayamak-d1-v1'||!Array.isArray(snapshot.tables?.gp_data)||!Array.isArray(snapshot.tables?.gp_accounts))throw Error('Invalid backup');
 const {gp_accounts:accounts,gp_data:rows}=snapshot.tables;
 const ids=new Set(accounts.map(account=>account.user_id).filter(Boolean));
 const orphans=[...new Set(rows.map(row=>row.user_id))].filter(id=>!ids.has(id));
 if(orphans.length>1)throw Error('Ambiguous owner identity; manual migration required');
 const plan=migrationPlan(accounts,{user_id:orphans[0]??randomUUID()},mapping);
 transaction(db,()=>{
  if(db.prepare('SELECT 1 FROM gp_identities LIMIT 1').get()||db.prepare('SELECT 1 FROM gp_data LIMIT 1').get())throw Error('Import requires empty database');
  for(const account of accounts){
   if(!legacyEmail(account.email)||!Array.isArray(JSON.parse(account.names_json))||![0,1].includes(account.enabled))throw Error('Invalid account');
  }
  insertMigrated(db,plan);
  const insert=db.prepare('INSERT INTO gp_data VALUES(?,?,?,?)');
  for(const row of rows){
   if(typeof row.user_id!=='string'||!['entries','contacts','preferences'].includes(row.bucket)||!Number.isSafeInteger(row.revision)||row.revision<0)throw Error('Invalid data');
   JSON.parse(row.value_json);
   insert.run(row.user_id,row.bucket,row.value_json,row.revision);
  }
 });
}


// Trial policy is server-owned. Existing and manually created accounts retain unlimited access.
export const registrationSettings=db=>{
 const row=db.prepare('SELECT * FROM gp_registration_settings WHERE id=1').get();
 return {inviteEnabled:row.invite_enabled===1,trialDays:row.trial_days,publicEnabled:false};
};
export const subscriptionInfo=(row,now=Date.now())=>row.subscription_expires_at==null?
 {kind:'unlimited',expiresAt:null,active:true}:
 {kind:'trial',startedAt:row.trial_started_at,expiresAt:row.subscription_expires_at,active:row.subscription_expires_at>now};
export function saveRegistrationSettings(db,enabled,days){
 transaction(db,()=>{
  db.prepare('UPDATE gp_registration_settings SET invite_enabled=?,trial_days=? WHERE id=1').run(Number(enabled),days);
  if(!enabled)db.exec('DELETE FROM gp_registration_invites');
 });
}
export function issueInvite(db,phone){
 return transaction(db,()=>{
  if(!registrationSettings(db).inviteEnabled)return {status:403};
  if(db.prepare('SELECT 1 FROM gp_identities WHERE phone=?').get(phone))return {status:409};
  const code=randomBytes(16).toString('hex'),expiresAt=Date.now()+86400000;
  db.prepare('DELETE FROM gp_registration_invites WHERE expires_at<=?').run(Date.now());
  db.prepare('INSERT INTO gp_registration_invites VALUES(?,?,?) ON CONFLICT(phone) DO UPDATE SET code_hash=excluded.code_hash,expires_at=excluded.expires_at').run(phone,digest(code),expiresAt);
  return {status:200,code,expiresAt};
 });
}
export function validInvite(db,phone,code){
 return registrationSettings(db).inviteEnabled&&typeof code==='string'&&/^[a-f0-9]{32}$/.test(code)&&
  !!db.prepare('SELECT 1 FROM gp_registration_invites WHERE phone=? AND code_hash=? AND expires_at>?').get(phone,digest(code),Date.now())&&
  !db.prepare('SELECT 1 FROM gp_identities WHERE phone=?').get(phone);
}
export async function registerTrial(db,{phone,name,password,code}){
 if(!validInvite(db,phone,code))return false;
 const hash=await passwordHash(password);
 return transaction(db,()=>{
  if(!validInvite(db,phone,code))return false;
  const now=Date.now(),expiry=now+registrationSettings(db).trialDays*86400000;
  db.prepare("INSERT INTO gp_identities(user_id,phone,role,label,names_json,enabled,created_at,password_hash,registered,trial_started_at,subscription_expires_at) VALUES(?,?,'user',?,?,1,?,?,0,?,?)")
   .run(randomUUID(),phone,name,JSON.stringify([name]),now,hash,now,expiry);
  db.prepare('DELETE FROM gp_registration_invites WHERE phone=?').run(phone);
  return true;
 });
}
