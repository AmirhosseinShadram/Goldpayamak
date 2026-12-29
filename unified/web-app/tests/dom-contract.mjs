import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=p=>readFileSync(new URL('../web/'+p,import.meta.url),'utf8');
const html=read('index.html');
const ids=[...html.matchAll(/\bid="([^"]+)"/g)].map(m=>m[1]);
assert.equal(ids.length,new Set(ids).size,'duplicate HTML IDs');
for(const [file,pattern] of [['account.mjs',/\$\(['"]([^'"]+)['"]\)/g],['app.mjs',/\bget\(['"]([^'"]+)['"]\)/g]]){
  for(const match of read(file).matchAll(pattern))assert.ok(ids.includes(match[1]),file+' references missing #'+match[1]);
}
assert.ok(ids.includes('admin'),'admin route missing');
assert.ok(/<section id="admin"[^>]*\bhidden\b/.test(html),'admin view must start hidden');
console.log('PASS: all literal frontend ID references exist, including the superadmin screen.');
