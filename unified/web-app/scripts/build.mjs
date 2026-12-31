import { readFile, readdir, mkdir, rm, writeFile, copyFile } from 'node:fs/promises';
import path from 'node:path';
const files = {};
const mime = {'.html':'text/html; charset=utf-8','.mjs':'text/javascript; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.svg':'image/svg+xml','.webp':'image/webp','.jpg':'image/jpeg','.png':'image/png','.webmanifest':'application/manifest+json','.woff2':'font/woff2','.woff':'font/woff','.ttf':'font/ttf','.txt':'text/plain; charset=utf-8'};
async function walk(dir) {
 for (const entry of await readdir(dir,{withFileTypes:true})) {
  const filename=path.join(dir,entry.name);
  if(entry.isDirectory()) await walk(filename);
  else { const ext=path.extname(filename); if (!mime[ext]) continue;
   files['/'+path.relative('web',filename).split(path.sep).join('/')] = [mime[ext], (await readFile(filename)).toString('base64')];
  }
 }
}
await walk('web');
const messages = await readFile('web/messages.mjs','utf8');
const worker = await readFile('worker/index.js','utf8');
await rm('dist',{recursive:true,force:true});
await mkdir('dist/server',{recursive:true});await mkdir('dist/.openai',{recursive:true});
await writeFile('dist/server/index.js', 'const ASSETS = '+JSON.stringify(files)+';\n'+messages.replace(/\bexport /g,'')+'\n'+worker);
await copyFile('.openai/hosting.json','dist/.openai/hosting.json');
