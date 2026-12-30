import {readFileSync,writeFileSync,mkdirSync,cpSync} from 'node:fs';
const path=(x)=>new URL(x,import.meta.url);
mkdirSync(path('./build'),{recursive:true});
cpSync(path('../web-app/web'),path('./build/web'),{recursive:true});
writeFileSync(path('./build/worker.mjs'),"import {prepare} from '../../web-app/web/messages.mjs';\nconst ASSETS={};\n"+readFileSync(path('../web-app/worker/index.js'),'utf8'));

const html=path('./build/web/index.html');
const source=readFileSync(html,'utf8');
const transformed=source
 .replace(/<a id="login-link"[^>]*>.*?<\/a>/,'<form id="login-link" hidden class="admin-form"><label>شماره موبایل<input id="local-phone" type="tel" dir="ltr" maxlength="40" autocomplete="username" required></label><label>رمز عبور<input id="local-password" type="password" autocomplete="current-password" required></label><button class="button primary wide" type="submit">ورود</button></form>')
 .replace(/href="\/signout-with-chatgpt[^"]*"/g,'href="/login"')
 .replace(/ورود با حساب ChatGPT/g,'ورود به گلدپیامک')
 .replace(/ایمیل/g,'شماره موبایل');
if(!transformed.includes('id="local-phone"')||!transformed.includes('id="local-password"'))throw Error('Login form replacement failed');
writeFileSync(html,transformed);
