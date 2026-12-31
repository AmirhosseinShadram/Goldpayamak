import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=p=>readFileSync(new URL('../web/'+p,import.meta.url),'utf8');
const html=read('index.html');
const ids=[...html.matchAll(/\bid="([^"]+)"/g)].map(m=>m[1]);
// The selfhost build injects the mobile-number login form into the shared HTML.
const vpsBuild=readFileSync(new URL('../../selfhost/build.mjs',import.meta.url),'utf8');
const vpsIds=[...vpsBuild.matchAll(/\bid="([^"]+)"/g)].map(m=>m[1]);
assert.equal(ids.length,new Set(ids).size,'duplicate HTML IDs');
for(const [file,pattern] of [['account.mjs',/\$\(['"]([^'"]+)['"]\)/g],['app.mjs',/\bget\(['"]([^'"]+)['"]\)/g]]){
  for(const match of read(file).matchAll(pattern))assert.ok(ids.includes(match[1]) || (file==='account.mjs' && vpsIds.includes(match[1])),file+' references missing #'+match[1]);
}
assert.ok(ids.includes('admin'),'admin route missing');
assert.ok(/<section id="admin"[^>]*\bhidden\b/.test(html),'admin view must start hidden');
console.log('PASS: all literal frontend ID references exist, including the superadmin screen.');


const app=read('app.mjs');
assert.doesNotMatch(app,/replyAllowed|replyBadge|reply-control|ثبت دستی|مغایرت|وضعیت پاسخ/,'obsolete response controls must be absent');
assert.match(app,/if \(!native\.available && !native\.expected && !\["queued", "sending"\]\.includes\(message\.status\)\) \{\s*const link = messageLink/,'SMS opening must be unavailable during sending for both modes');
assert.match(app,/messageLink\(message, \(\) => openSavedMessage\(entry, version, index\), "باز کردن پیامک"\)/,'transfer must use the existing SMS composer');
assert.doesNotMatch(app,/recipient-message-tools/,'both modes must use inline composer rather than a separate row');
assert.match(app,/const cols = \["نام", "شماره", "وضعیت ارسال"\]/,'PDF must only include delivery status');
console.log('PASS: transfer and gold open SMS inline; obsolete response controls and PDF column removed.');

const statusDialog=app.slice(app.indexOf('function statusDialog('),app.indexOf('function personRows('));
assert.doesNotMatch(statusDialog,/گزینه‌های بیشتر|otherOptions|status-more|\["تحویل شد"/,'only the three manual statuses may be selected');
const css=read('style.css');
assert.match(css,/\.compact-recipients \.status-control\.confirmed \{ color: var\(--success\); background: var\(--success-soft\); \}/,'sent must have green status chip');
assert.match(css,/\.sheet-choice\.button\.confirmed \{ --choice-color: var\(--success\)/,'sent choice must use green');
console.log('PASS: three manual statuses only and consistent success color.');
