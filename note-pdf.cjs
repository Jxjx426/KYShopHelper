'use strict';

const path = require('node:path');
const PDFDocument = require('pdfkit');
const {total, finalTotals} = require('./fulfillment.js');

const layout = require('./note-layout.js');
const font = path.join(process.env.LAMBDA_TASK_ROOT || __dirname, 'assets', 'pdf-fonts', 'NotoSansCJKsc-Regular.otf');

async function renderNote(source) {
  return Buffer.concat(await layout.renderNote(source,{PDFDocument,font,total,finalTotals}));
}

module.exports = {renderNote};
