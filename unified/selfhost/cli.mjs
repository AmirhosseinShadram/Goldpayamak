import {readFileSync,existsSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {openDB,owner,normalize,emailOK,setPassword,importSnapshot} from './db.mjs';
const db=openDB(process.env.GP_DB??'./state/goldpayamak.sqlite');
const [cmd,arg,emailArg]=process.argv.slice(2);
if(cmd==='import'){importSnapshot(db,JSON.parse(readFileSync(arg,'utf8')),normalize(emailArg));console.log('Imported; set owner password next.');}
else if(cmd==='owner'){
 const email=normalize(arg);if(!emailOK(email))throw Error('Invalid owner email');
 const old=owner(db);if(old&&old.email!==email)throw Error('Existing owner email differs');
 const password=readFileSync(0,'utf8').replace(/\r?\n$/,'');
 if(!old){if(password.length<12||password.length>128)throw Error('Password must contain 12–128 characters');db.prepare('INSERT INTO gp_local_owner VALUES(1,?,?)').run(email,randomUUID());}
 await setPassword(db,email,password);console.log('Owner password configured; existing sessions revoked.');
}else if(cmd==='backup'){
 if(!arg||existsSync(arg))throw Error('Use a new backup path');
 process.umask(0o077);db.prepare('VACUUM INTO ?').run(arg);console.log('Backup created.');
}else throw Error('Commands: import FILE EMAIL | owner EMAIL (password on stdin) | backup NEWFILE');
