import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
const read=p=>readFileSync(new URL('../web/'+p,import.meta.url),'utf8');
const html=read('index.html'), css=read('style.css'), app=read('app.mjs');
const section=html.slice(html.indexOf('<section id="order"'),html.indexOf('</main>',html.indexOf('<section id="order"')));
for(const x of ['نوآوران فناوری پیشگام سپید','۱۴۰۴/۰۲/۲۳','۶۵۱۳۷۸','۱۴۰۱۴۴۳۴۷۷۸','۰۹۳۳۷۵۲۶۰۵۵','tel:+989337526055','گلدپیامک، محصول شرکت'])assert.ok(section.includes(x),x);
assert.ok(!section.includes('چک‌بات'));
assert.match(html,/data-go="order"[^>]*>.*درباره ما و پشتیبانی/);
assert.match(app,/get\("support"\)\.addEventListener\("click", \(\) => go\("order"\)\)/);
assert.match(app,/get\("app-header"\)\.hidden = page === "order"/);
assert.match(css,/:root\[data-theme="dark"\] #order\.app-order/);
assert.ok(!css.includes(' { {'),'Malformed CSS braces');
const logo=readFileSync(new URL('../web/assets/pishgam-sepid.webp',import.meta.url));
const sha=createHash('sha1').update('blob '+logo.length+'\0').update(logo).digest('hex');
assert.equal(sha,'cc2b226d1c9c95aaf72727c35bcf277e773993a8','source logo bytes');
const {default:worker}=await import('../dist/server/index.js');
for(const [f,mime] of [['pishgam-sepid.webp','image/webp'],['Shabnam.woff2','font/woff2'],['Shabnam-Bold.woff2','font/woff2'],['sms_guide_menu.jpg','image/jpeg'],['sms_guide_allowed.jpg','image/jpeg']]){
 const r=await worker.fetch(new Request('https://example.test/assets/'+f),{});
 assert.equal(r.status,200);assert.equal(r.headers.get('content-type'),mime);
}
console.log('PASS: support company information, source logo, navigation hooks, themes and Worker assets.');
