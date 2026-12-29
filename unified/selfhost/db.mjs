import {DatabaseSync} from 'node:sqlite';
import {mkdirSync,chmodSync} from 'node:fs';
import {dirname} from 'node:path';
import {randomBytes,randomUUID,scrypt,timingSafeEqual,createHash} from 'node:crypto';
import {promisify} from 'node:util';
const derive=promisify(scrypt);
export const normalize=v=>String(v??'').trim().toLowerCase();
export const emailOK=v=>/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)&&v.length<=254;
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
export function openDB(path){
 if(path!==':memory:')mkdirSync(dirname(path),{recursive:true,mode:0o700});
 const db=new DatabaseSync(path);if(path!==':memory:')chmodSync(path,0o600);
 db.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON;
 CREATE TABLE IF NOT EXISTS gp_accounts(email TEXT PRIMARY KEY NOT NULL,user_id TEXT UNIQUE,label TEXT NOT NULL,names_json TEXT NOT NULL DEFAULT '[]',enabled INTEGER NOT NULL DEFAULT 1,created_at INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS gp_data(user_id TEXT NOT NULL,bucket TEXT NOT NULL,value_json TEXT NOT NULL,revision INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(user_id,bucket));
 CREATE TABLE IF NOT EXISTS gp_local_owner(singleton INTEGER PRIMARY KEY CHECK(singleton=1),email TEXT UNIQUE NOT NULL,user_id TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS gp_passwords(email TEXT PRIMARY KEY,hash TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS gp_sessions(token_hash TEXT PRIMARY KEY,email TEXT NOT NULL,user_id TEXT NOT NULL,expires INTEGER NOT NULL);
 CREATE INDEX IF NOT EXISTS gp_sessions_email ON gp_sessions(email);`);
 return db;
}
export const owner=db=>db.prepare('SELECT email,user_id FROM gp_local_owner WHERE singleton=1').get();
export function d1(db){return {prepare(sql){const stmt=db.prepare(sql);function bound(args){return {first:async()=>stmt.get(...args)??null,all:async()=>({results:stmt.all(...args)}),run:async()=>({meta:{changes:stmt.run(...args).changes}})}}return {...bound([]),bind:(...args)=>bound(args)}}}}
export function identity(db,email){
 const o=owner(db);if(o?.email===email)return o;
 const a=db.prepare('SELECT email,user_id,enabled FROM gp_accounts WHERE email=?').get(email);if(!a||a.enabled!==1)return null;
 if(!a.user_id){const id=randomUUID();db.prepare('UPDATE gp_accounts SET user_id=? WHERE email=? AND user_id IS NULL').run(id,email);a.user_id=id;}
 return a;
}
export async function setPassword(db,email,p){
 if(owner(db)?.email!==email&&!db.prepare('SELECT email FROM gp_accounts WHERE email=?').get(email))throw Error('Account not found');
 const h=await passwordHash(p);
 db.exec('BEGIN IMMEDIATE');try{
 db.prepare('INSERT INTO gp_passwords VALUES(?,?) ON CONFLICT(email) DO UPDATE SET hash=excluded.hash').run(email,h);
 db.prepare('DELETE FROM gp_sessions WHERE email=?').run(email);db.exec('COMMIT');
 }catch(e){db.exec('ROLLBACK');throw e}
}
export function importSnapshot(db,snapshot,email){
 if(!emailOK(email)||snapshot.format!=='goldpayamak-d1-v1'||!Array.isArray(snapshot.tables?.gp_data)||!Array.isArray(snapshot.tables?.gp_accounts))throw Error('Invalid backup or email');
 if(owner(db)||db.prepare('SELECT count(*) n FROM gp_data').get().n||db.prepare('SELECT count(*) n FROM gp_accounts').get().n)throw Error('Import requires empty database');
 const accounts=snapshot.tables.gp_accounts,rows=snapshot.tables.gp_data;
 const ids=new Set(accounts.map(a=>a.user_id).filter(Boolean));const orphans=[...new Set(rows.map(r=>r.user_id))].filter(id=>!ids.has(id));
 if(orphans.length>1||accounts.some(a=>normalize(a.email)===email))throw Error('Ambiguous owner identity; manual migration required');
 db.exec('BEGIN IMMEDIATE');try{
 for(const a of accounts){if(!emailOK(normalize(a.email))||!Array.isArray(JSON.parse(a.names_json))||![0,1].includes(a.enabled))throw Error('Invalid account');db.prepare('INSERT INTO gp_accounts VALUES(?,?,?,?,?,?)').run(normalize(a.email),a.user_id,a.label,a.names_json,a.enabled,a.created_at);}
 for(const r of rows){if(typeof r.user_id!=='string'||!['entries','contacts','preferences'].includes(r.bucket)||!Number.isSafeInteger(r.revision)||r.revision<0)throw Error('Invalid data');JSON.parse(r.value_json);db.prepare('INSERT INTO gp_data VALUES(?,?,?,?)').run(r.user_id,r.bucket,r.value_json,r.revision);}
 db.prepare('INSERT INTO gp_local_owner VALUES(1,?,?)').run(email,orphans[0]??randomUUID());db.exec('COMMIT');
 }catch(e){db.exec('ROLLBACK');throw e}
}
