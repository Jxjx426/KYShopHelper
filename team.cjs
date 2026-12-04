'use strict';
const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');

function teamConfig(directory) {
  const address=process.env.KYSHOP_TEAM;
  if (!address) return null;
  const origin=new URL(address);
  if (origin.protocol!=='https:' || origin.origin!==address) throw Error('KYSHOP_TEAM must be an HTTPS origin');
  const accounts=JSON.parse(fs.readFileSync(path.join(directory,'team.json'),'utf8'));
  if (!Object.values(accounts).some(a=>a.role==='owner')) throw Error('Missing owner');
  for (const account of Object.values(accounts)) {
    if (!['owner','staff'].includes(account.role) || typeof account.password!=='string' || account.password.length<12) {
      throw Error('Invalid team role or password shorter than 12 characters');
    }
  }
  const digest=value=>crypto.createHash('sha256').update(value).digest();
  function role(header='') {
    if (!header.startsWith('Basic ')) return null;
    const pair=Buffer.from(header.slice(6),'base64').toString();
    const separator=pair.indexOf(':');
    const name=pair.slice(0,separator);
    if (separator<1 || !Object.hasOwn(accounts,name)) return null;
    const account=accounts[name];
    return crypto.timingSafeEqual(digest(pair.slice(separator+1)),digest(account.password)) ? account.role : null;
  }
  return {origin,role,tls:{cert:fs.readFileSync(path.join(directory,'cert.pem')),key:fs.readFileSync(path.join(directory,'key.pem'))}};
}
module.exports={teamConfig};
