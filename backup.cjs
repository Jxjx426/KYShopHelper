'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {DatabaseSync,backup}=require('node:sqlite');
const {validateCatalog}=require('./catalog.js');

// Export only shop records. TLS keys and staff sign-in details belong to the installation.
async function copyBook(source,target) {
  const catalog=JSON.parse(fs.readFileSync(path.join(source,'catalog.json'),'utf8'));
  validateCatalog(catalog);
  const staging=fs.mkdtempSync(path.join(path.dirname(target),'.shop-copy-'));
  try {
    fs.writeFileSync(path.join(staging,'catalog.json'),JSON.stringify(catalog),{mode:0o600});
    const original=path.join(source,'orders.sqlite');
    if (fs.existsSync(original)) {
      const db=new DatabaseSync(original,{readOnly:true});
      try {
        if (db.prepare('PRAGMA integrity_check').get().integrity_check!=='ok') throw Error('Damaged order database');
        db.prepare('SELECT id,day,body FROM orders LIMIT 1').get();
        await backup(db,path.join(staging,'orders.sqlite'));
      } finally { db.close(); }
    }
    if (fs.existsSync(target)) throw Error('Choose a new directory');
    fs.renameSync(staging,target);
  } catch (error) {
    fs.rmSync(staging,{recursive:true,force:true});
    throw error;
  }
}
if (require.main===module) {
  const [action,source,target]=process.argv.slice(2);
  if (!['backup','restore'].includes(action) || !source || !target) throw Error('node backup.cjs backup|restore SOURCE NEW_DIRECTORY');
  copyBook(path.resolve(source),path.resolve(target)).then(()=>console.log('Saved',target)).catch(error=>{
    console.error(error.message);
    process.exitCode=1;
  });
}
module.exports={copyBook};
