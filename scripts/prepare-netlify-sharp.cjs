'use strict';

// A manual Netlify deploy bundles the host's installed modules. Keep the
// Windows/macOS binaries for local development and add Lambda's glibc build.
const fs=require('node:fs');
const path=require('node:path');
const {createHash}=require('node:crypto');
const {execFileSync}=require('node:child_process');
const lock=require('../package-lock.json');
const root=path.resolve(__dirname,'..');

async function install(name) {
  const relative='node_modules/@img/'+name;
  const dest=path.join(root,relative);
  const pkg=lock.packages[relative];
  const manifest=path.join(dest,'package.json');
  if (fs.existsSync(manifest)) {
    const installed=JSON.parse(fs.readFileSync(manifest,'utf8'));
    if (installed.version===pkg.version) return;
    throw Error('Run npm ci to refresh '+name);
  }
  if (!pkg.resolved.startsWith('https://registry.npmjs.org/@img/')) throw Error('Unexpected package registry');
  const response=await fetch(pkg.resolved,{signal:AbortSignal.timeout(120000)});
  if (!response.ok) throw Error('Download failed for '+name+' ('+response.status+')');
  const data=Buffer.from(await response.arrayBuffer());
  if ('sha512-'+createHash('sha512').update(data).digest('base64')!==pkg.integrity)
    throw Error('Package integrity mismatch for '+name);
  const parent=path.dirname(dest);
  fs.mkdirSync(parent,{recursive:true});
  const stage=fs.mkdtempSync(path.join(parent,'.netlify-sharp-'));
  execFileSync('tar',['-xf','-','--strip-components=1','-C',stage],{input:data});
  fs.renameSync(stage,dest);
  console.log('Added '+name+' '+pkg.version+' for Netlify Functions');
}

(async()=>{
  await install('sharp-libvips-linux-x64');
  await install('sharp-linux-x64');
})().catch(error=>{console.error(error.message);process.exitCode=1;});
