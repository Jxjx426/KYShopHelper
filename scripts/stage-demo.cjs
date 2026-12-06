'use strict';

// Run from the checkout, then install dependencies and deploy from the staged
// directory. Only the public subdirectory is served as static content.
const fs = require('node:fs');
const path = require('node:path');
const {execFileSync} = require('node:child_process');

if (process.argv.length !== 3 || !process.argv[2].trim()) {
  throw Error('Usage: node scripts/stage-demo.cjs <fresh directory outside the repository>');
}
const root = fs.realpathSync.native(path.resolve(__dirname, '..'));
const out = path.resolve(process.argv[2]);
function outside(dir) {
  const relative = path.relative(root, dir);
  return path.isAbsolute(relative) || relative === '..' || relative.startsWith('..' + path.sep);
}
// Resolve existing junctions before creating anything, including nested paths.
let parent = out;
while (!fs.existsSync(parent)) {
  const next = path.dirname(parent);
  if (next === parent) throw Error('Output volume is unavailable');
  parent = next;
}
if (!outside(out) || !outside(fs.realpathSync.native(parent))) {
  throw Error('Choose a staging directory outside the repository');
}
fs.mkdirSync(out, {recursive:true});
if (!outside(fs.realpathSync.native(out)) || fs.readdirSync(out).length) {
  throw Error('Use a fresh, empty staging directory outside the repository');
}

execFileSync(process.execPath, [path.join(__dirname,'build-demo.cjs'), path.join(out,'public')],
  {cwd:root, stdio:'inherit'});
// Keep an explicit allowlist. In particular, never inherit the shop's site
// link, environment files, production functions, private data or build config.
for (const file of [
  'netlify/demo-functions/demo-scan.mjs',
  'ai-engine.cjs', 'ai-review.cjs', 'text-order.js', 'order-catalog.js',
  'package.json', 'package-lock.json'
]) {
  const target = path.join(out,file);
  fs.mkdirSync(path.dirname(target), {recursive:true});
  fs.copyFileSync(path.join(root,file), target, fs.constants.COPYFILE_EXCL);
}
fs.writeFileSync(path.join(out,'netlify.toml'), `[build]
publish = "public"

[build.environment]
NODE_VERSION = "24"

[functions]
directory = "netlify/demo-functions"
node_bundler = "esbuild"
`, {flag:'wx'});
console.log('Demo staged at ' + out);
