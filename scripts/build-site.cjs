'use strict';
const fs=require('node:fs');
const path=require('node:path');
const pages=require('../public-files.cjs');
const root=path.resolve(__dirname,'..');
const out=path.join(root,'dist');
// Only ship the same public assets served by the local UI. Never publish the repository.
const allowed=new Map([...pages.keys()].map(file=>[file.replace('node_modules/pdfjs-dist/legacy/build/','pdfjs/'),file]));
fs.mkdirSync(out,{recursive:true});
for (const entry of fs.readdirSync(out,{recursive:true,withFileTypes:true})) {
  const relative=path.relative(out,path.join(entry.parentPath,entry.name)).split(path.sep).join('/');
  if (entry.isSymbolicLink() || (!entry.isDirectory() && !allowed.has(relative))) throw Error('Unexpected publish file: '+relative);
}
for (const [name,file] of allowed) {
  const dest=path.join(out,name);
  fs.mkdirSync(path.dirname(dest),{recursive:true});
  fs.copyFileSync(path.join(root,file),dest);
}
