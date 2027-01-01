import {chmodSync,createReadStream,mkdirSync,readdirSync,rmSync,statSync} from 'node:fs';
import {mkdtemp,open,rm,stat} from 'node:fs/promises';
import {dirname,join} from 'node:path';
import {tmpdir} from 'node:os';
import {randomUUID} from 'node:crypto';
import {DatabaseSync,backup} from 'node:sqlite';
import {pipeline} from 'node:stream/promises';
import {normalizePhone} from './db.mjs';

export const maxBackupBytes=128*1024*1024;
export class BackupError extends Error{
 constructor(message,status=400){super(message);this.status=status;}
}
const invalid=()=>new BackupError('فایل سالم یا از نوع بکاپ کامل SQLite گلدپیامک نیست.');
const recoveryName=/^before-restore-\d{8}T\d{6}Z-[0-9a-f-]{36}\.sqlite$/;
const dateStamp=()=>new Date().toISOString().replace(/[-:]/g,'').replace(/\.\d{3}Z$/,'Z');

function scrubSessions(file){
 const copy=new DatabaseSync(file);
 try{
  copy.exec('PRAGMA journal_mode=DELETE; PRAGMA secure_delete=ON; DELETE FROM gp_sessions;');
  if(copy.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='gp_registration_invites'").get())copy.exec('DELETE FROM gp_registration_invites; UPDATE gp_registration_settings SET invite_enabled=0;');
 }finally{copy.close();}
 chmodSync(file,0o600);
}

async function sendFile(res,file,filename){
 const {size}=await stat(file);
 res.writeHead(200,{'Content-Type':'application/vnd.sqlite3','Content-Length':size,
  'Content-Disposition':'attachment; filename="'+filename+'"',
  'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
 await pipeline(createReadStream(file),res);
}

export async function sendBackup(db,res){
 const directory=await mkdtemp(join(tmpdir(),'goldpayamak-backup-'));
 const file=join(directory,'goldpayamak.sqlite');
 try{
  await backup(db,file,{rate:64});
  scrubSessions(file);
  await sendFile(res,file,'goldpayamak-'+dateStamp()+'.sqlite');
 }finally{await rm(directory,{recursive:true,force:true});}
}

export async function receiveBackup(req){
 const length=Number(req.headers['content-length']);
 const tooLarge=()=>new BackupError('حجم فایل بکاپ باید حداکثر ۱۲۸ مگابایت باشد.',413);
 if(length>maxBackupBytes){req.resume();throw tooLarge();}
 const directory=await mkdtemp(join(tmpdir(),'goldpayamak-restore-'));
 const file=join(directory,'upload.sqlite');
 const dispose=()=>rm(directory,{recursive:true,force:true});
 try{
  const handle=await open(file,'wx',0o600);
  try{
   let bytes=0;
   for await(const chunk of req.iterator({destroyOnReturn:false})){
    bytes+=chunk.length;
    if(bytes>maxBackupBytes){req.resume();throw tooLarge();}
    await handle.writeFile(chunk);
   }
   if(!bytes)throw invalid();
  }finally{await handle.close();}
  return {file,dispose};
 }catch(error){await dispose();throw error;}
}

function openSnapshot(file){
 const db=new DatabaseSync(file,{readOnly:true,allowExtension:false});
 try{
  db.exec('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON;');
  const tables=db.prepare('PRAGMA main.table_list').all();
  if(!['gp_identities','gp_data'].every(name=>tables.some(table=>table.name===name&&table.type==='table')))throw invalid();
  if(db.prepare('PRAGMA quick_check(1)').get()?.quick_check!=='ok')throw invalid();
  const columns=new Set(db.prepare('PRAGMA table_info(gp_identities)').all().map(column=>column.name));
  const extra=field=>columns.has(field)?field:'NULL AS '+field;
  const accounts=db.prepare('SELECT user_id,phone,role,label,names_json,enabled,created_at,password_hash,registered,'+
   ['archived_at','last_seen_at','trial_started_at','subscription_expires_at'].map(extra).join(',')+' FROM gp_identities');
  const data=db.prepare('SELECT user_id,bucket,value_json,revision FROM gp_data');
  const trialDays=tables.some(t=>t.name==='gp_registration_settings'&&t.type==='table')?db.prepare('SELECT trial_days FROM gp_registration_settings WHERE id=1').get()?.trial_days:30;
  if(!Number.isInteger(trialDays)||trialDays<1||trialDays>365)throw invalid();
  return {db,accounts,data,trialDays};
 }catch(error){db.close();throw error;}
}

function validateSnapshot(snapshot,ownerPhone){
 const ids=new Set(),phones=new Set(),buckets=new Set();
 const summary={users:0,records:0,contacts:0,preferences:0};
 let ownerFound=false;
 const timestamp=value=>value===null||(Number.isSafeInteger(value)&&value>=0&&value<=8640000000000000);
 for(const row of snapshot.accounts.iterate()){
  if(typeof row.names_json!=='string')throw invalid();
  const id=row.user_id,phone=row.phone,names=JSON.parse(row.names_json);
  if(typeof id!=='string'||!id||id.length>100||ids.has(id)||!phone||normalizePhone(phone)!==phone||phones.has(phone)||
     !['superadmin','user'].includes(row.role)||typeof row.label!=='string'||!row.label.trim()||row.label.length>80||
     !Array.isArray(names)||names.length>100||names.some(name=>typeof name!=='string'||name.length>80)||
     ![0,1].includes(row.enabled)||![0,1].includes(row.registered)||row.created_at===null||!timestamp(row.created_at)||
     !timestamp(row.last_seen_at)||!timestamp(row.archived_at)||
     !timestamp(row.trial_started_at)||!timestamp(row.subscription_expires_at)||
     ((row.trial_started_at===null)!==(row.subscription_expires_at===null))||
     (row.trial_started_at!==null&&(row.role!=='user'||row.subscription_expires_at<=row.trial_started_at))||
     (row.password_hash!==null&&(typeof row.password_hash!=='string'||!/^[a-f0-9]{32}:[a-f0-9]{128}$/.test(row.password_hash))))throw invalid();
  ids.add(id);phones.add(phone);
  if(row.role==='superadmin'){
   if(ownerFound||phone!==ownerPhone)throw new BackupError('شماره سوپرادمین داخل بکاپ با حساب فعلی مطابقت ندارد.');
   ownerFound=true;
  }else summary.users++;
 }
 if(!ownerFound)throw new BackupError('بکاپ حساب سوپرادمین قابل بازیابی ندارد.');
 for(const row of snapshot.data.iterate()){
  if(typeof row.value_json!=='string')throw invalid();
  const key=JSON.stringify([row.user_id,row.bucket]),value=JSON.parse(row.value_json);
  if(!ids.has(row.user_id)||buckets.has(key)||!Number.isSafeInteger(row.revision)||row.revision<0)throw invalid();
  buckets.add(key);
  if(row.bucket==='entries'&&Array.isArray(value))summary.records+=value.length;
  else if(row.bucket==='contacts'&&Array.isArray(value))summary.contacts+=value.length;
  else if(row.bucket==='preferences'&&value&&typeof value==='object'&&!Array.isArray(value))summary.preferences++;
  else throw invalid();
 }
 return summary;
}

function readSnapshot(file,phone){
 let snapshot;
 try{
  snapshot=openSnapshot(file);
  return {...snapshot,summary:validateSnapshot(snapshot,phone)};
 }catch(error){
  snapshot?.db.close();
  throw error instanceof BackupError?error:invalid();
 }
}

export function inspectBackup(file,ownerPhone){
 const snapshot=readSnapshot(file,ownerPhone);
 try{return snapshot.summary;}finally{snapshot.db.close();}
}

function recoveryDirectory(db){
 const location=db.location();
 if(!location)throw new BackupError('مسیر پایدار دیتابیس برای ذخیره نسخهٔ ایمنی در دسترس نیست.',503);
 return join(dirname(location),'recovery-backups');
}

export function listRecoveryBackups(db){
 try{
  const directory=recoveryDirectory(db);
  return readdirSync(directory,{withFileTypes:true})
   .filter(entry=>entry.isFile()&&recoveryName.test(entry.name)).map(entry=>entry.name)
   .sort().reverse().slice(0,10)
   .map(id=>{const info=statSync(join(directory,id));return {id,bytes:info.size,at:info.mtime.toISOString()};});
 }catch(error){if(error.code==='ENOENT')return [];throw error;}
}

export function sendRecoveryBackup(db,res,id){
 if(typeof id!=='string'||!recoveryName.test(id))throw new BackupError('نسخهٔ ایمنی پیدا نشد.',404);
 return sendFile(res,join(recoveryDirectory(db),id),id);
}

export function restoreBackup(db,file,actor){
 const snapshot=readSnapshot(file,actor.phone);
 try{
  const directory=recoveryDirectory(db);
  mkdirSync(directory,{recursive:true,mode:0o700});
  const recovery='before-restore-'+dateStamp()+'-'+randomUUID()+'.sqlite';
  const recoveryFile=join(directory,recovery);
  // Keep the safety snapshot and replacement in the same synchronous turn.
  // data_version rejects any writer outside this process during the snapshot.
  const version=db.prepare('PRAGMA data_version').get().data_version;
  try{
   db.prepare('VACUUM INTO ?').run(recoveryFile);
   scrubSessions(recoveryFile);
  }catch(error){
   rmSync(recoveryFile,{force:true});
   throw error;
  }
  db.exec('BEGIN IMMEDIATE');
  try{
   if(db.prepare('PRAGMA data_version').get().data_version!==version)
    throw new BackupError('داده‌ها هم‌زمان تغییر کردند. بازیابی را دوباره تأیید کنید.',409);
   const current=db.prepare("SELECT 1 FROM gp_identities WHERE role='superadmin' AND user_id=? AND phone=? AND password_hash=?")
    .get(actor.user_id,actor.phone,actor.password_hash);
   if(!current)throw new BackupError('حساب سوپرادمین تغییر کرده است. دوباره وارد حساب شوید.',401);
   db.exec('DELETE FROM gp_sessions; DELETE FROM gp_data; DELETE FROM gp_identities; DELETE FROM gp_registration_invites;');
   db.prepare('UPDATE gp_registration_settings SET invite_enabled=0,trial_days=? WHERE id=1').run(snapshot.trialDays);
   const insertAccount=db.prepare('INSERT INTO gp_identities(user_id,phone,role,label,names_json,enabled,created_at,password_hash,registered,last_seen_at,trial_started_at,subscription_expires_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)');
   for(const row of snapshot.accounts.iterate()){
    const owner=row.role==='superadmin';
    insertAccount.run(row.user_id,row.phone,row.role,row.label,row.names_json,owner?1:row.archived_at?0:row.enabled,
     row.created_at,owner?actor.password_hash:row.password_hash,row.registered,row.last_seen_at,row.trial_started_at,row.subscription_expires_at);
   }
   const insertData=db.prepare('INSERT INTO gp_data(user_id,bucket,value_json,revision) VALUES(?,?,?,?)');
   for(const row of snapshot.data.iterate())insertData.run(row.user_id,row.bucket,row.value_json,row.revision);
   db.exec('COMMIT');
  }catch(error){db.exec('ROLLBACK');throw error;}
  return recovery;
 }finally{snapshot.db.close();}
}

