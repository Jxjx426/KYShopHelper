'use strict';
const fs = require('node:fs');
const path = require('node:path');

function buildDemoPDF(root) {
  const source = path.resolve(__dirname,'..');
  const out = path.resolve(root,'demo');
  fs.mkdirSync(out,{recursive:true});
  const files = {
    'pdfkit.js':'node_modules/pdfkit/js/pdfkit.standalone.js',
    'pdf-lib.js':'node_modules/pdf-lib/dist/pdf-lib.min.js',
    'pdfkit-license.txt':'node_modules/pdfkit/LICENSE',
    'pdf-lib-license.txt':'node_modules/pdf-lib/LICENSE.md',
    'NotoSansCJKsc-Regular.otf':'assets/pdf-fonts/NotoSansCJKsc-Regular.otf',
    'OFL.txt':'assets/pdf-fonts/OFL.txt'
  };
  for (const [name,file] of Object.entries(files)) {
    fs.copyFileSync(path.join(source,file),path.join(out,name));
  }
  const scripts = ['note-selection.js','note-layout.js','demo-pdf.js'];
  fs.writeFileSync(path.join(out,'demo-pdf.js'),
    scripts.map(file=>fs.readFileSync(path.join(source,file),'utf8')).join('\n'));
}

if (require.main===module) buildDemoPDF(process.argv[2]);
module.exports = buildDemoPDF;
