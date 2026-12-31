import {readFileSync,writeFileSync,mkdirSync,cpSync} from 'node:fs';
const path=(x)=>new URL(x,import.meta.url);
mkdirSync(path('./build'),{recursive:true});
cpSync(path('../web-app/web'),path('./build/web'),{recursive:true});
writeFileSync(path('./build/worker.mjs'),"import {prepare,isSmsRecipient} from '../../web-app/web/messages.mjs';\nconst ASSETS={};\n"+readFileSync(path('../web-app/worker/index.js'),'utf8'));

const html=path('./build/web/index.html');
const source=readFileSync(html,'utf8');
const transformed=source
 .replace('class="login-page"','class="login-page vps-login"')
 .replace('id="login-title">گلدپیامک','id="login-title">ورود به گلدپیامک')
 .replace(/<a id="login-link"[^>]*>.*?<\/a>/,`<form id="login-link" hidden class="vps-login-form">
   <label for="local-phone">شماره موبایل</label>
   <input id="local-phone" type="tel" inputmode="numeric" dir="ltr" maxlength="40" autocomplete="username" placeholder="09123456789" required>
   <label for="local-password">رمز عبور</label>
   <div class="vps-login-password">
    <input id="local-password" type="password" autocomplete="current-password" autocapitalize="off" spellcheck="false" required>
    <button id="local-password-toggle" class="button outline" type="button" aria-controls="local-password">نمایش رمز</button>
   </div>
   <button id="local-login-submit" class="button primary wide" type="submit">ورود</button>
  </form>`)
 .replace(/href="\/signout-with-chatgpt[^"]*"/g,'href="/login"')
 .replace(/ورود با حساب ChatGPT/g,'ورود به گلدپیامک')
 .replace(/ایمیل/g,'شماره موبایل');
if(!transformed.includes('id="local-phone"')||!transformed.includes('id="local-password"'))throw Error('Login form replacement failed');
writeFileSync(html,transformed);

