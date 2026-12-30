import {readFileSync,existsSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {openDB,checkMigration,normalizePhone,configureOwner,importSnapshot} from './db.mjs';

const path=process.env.GP_DB??'./state/goldpayamak.sqlite';
const [command,arg,mapFile]=process.argv.slice(2);
if(command==='check-migration'){
 checkMigration(path,arg);
 console.log('Database migration preflight passed.');
}else if(command==='backup'){
 if(!arg||existsSync(arg))throw Error('Use a new backup path');
 process.umask(0o077);
 const db=new DatabaseSync(path,{readOnly:true});
 try{db.prepare('VACUUM INTO ?').run(arg);}finally{db.close();}
 console.log('Backup created.');
}else if(command==='owner'||command==='import'){
 const db=openDB(path);
 try{
  if(command==='owner'){
   const phone=normalizePhone(arg);
   if(!phone)throw Error('Enter a valid Iranian mobile number');
   const password=readFileSync(0,'utf8').replace(/\r?\n$/,'');
   await configureOwner(db,phone,password);
   console.log('Owner password configured; existing sessions revoked.');
  }else{
   if(!arg||!mapFile)throw Error('Use import SNAPSHOT PHONE_MAP');
   importSnapshot(db,JSON.parse(readFileSync(arg,'utf8')),JSON.parse(readFileSync(mapFile,'utf8')));
   console.log('Imported; set the owner password using the mapped mobile number.');
  }
 }finally{db.close();}
}else throw Error('Commands: import SNAPSHOT PHONE_MAP | owner MOBILE (password on stdin) | check-migration [PHONE_MAP] | backup NEWFILE');
