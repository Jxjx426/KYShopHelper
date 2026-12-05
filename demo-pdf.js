'use strict';

// The static demo uses the shop's layout and selection rules, but never issues
// an official number. Load the font and PDF libraries only on first preview.
window.DemoPDF = (() => {
  const assets = new Map();
  function load(name,read) {
    if (!assets.has(name)) {
      assets.set(name,read('/demo/'+name).catch(error=>{
        assets.delete(name);
        throw error;
      }));
    }
    return assets.get(name);
  }
  function script(url) {
    return new Promise((resolve,reject)=>{
      const tag=document.createElement('script');
      tag.src=url;
      tag.onload=resolve;
      tag.onerror=()=>reject(Error('Could not load PDF tools.'));
      document.head.append(tag);
    });
  }
  async function readFont(url) {
    const response=await fetch(url);
    if (!response.ok) throw Error('Could not load the delivery note font.');
    return response.arrayBuffer();
  }
  async function render(sources) {
    const [font]=await Promise.all([
      load('NotoSansCJKsc-Regular.otf',readFont),
      load('pdfkit.js',script),
      sources.length>1 && load('pdf-lib.js',script)
    ]);
    const output=sources.length>1 ? await PDFLib.PDFDocument.create() : null;
    for (const source of sources) {
      const chunks=await NoteLayout.renderNote(source,{PDFDocument,font,...Fulfillment});
      const blob=new Blob(chunks,{type:'application/pdf'});
      if (!output) return blob;
      const doc=await PDFLib.PDFDocument.load(await blob.arrayBuffer());
      for (const page of await output.copyPages(doc,doc.getPageIndices())) output.addPage(page);
    }
    return new Blob([await output.save()],{type:'application/pdf'});
  }
  async function respond(url,orders,catalog) {
    try {
      const {items,lang}=NoteSelection.parameters(url);
      const names=new Map(catalog.products.map(p=>[p.id,p.english_name]));
      const sources=NoteSelection.selectSources(items,()=>orders,false,lang).map(source=>({
        ...source,cloud:true,shopName:lang==='en' ? 'ShopHelper · DEMO' : '鲜配助手 · 演示样单',
        orders:source.orders.map(order=>({...order,lines:order.lines.map(line=>({
          ...line,english_name:names.get(line.productId) || line.english_name
        }))}))
      }));
      const bytes=new TextEncoder().encode(JSON.stringify(sources));
      const hash=await crypto.subtle.digest('SHA-256',bytes);
      const version=Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,'0')).join('');
      const headers={'X-Note-Version':version,'Cache-Control':'no-store'};
      if (new URL(url,location.origin).searchParams.get('check')==='1') {
        return {status:204,body:null,headers};
      }
      const first=sources[0].orders[0];
      const dates=items.length===1 ? first.date : first.date+'_'+items.at(-1).day;
      const name=(dates+'-'+first.restaurant+'-demo.pdf').replace(/[\\/:*?"<>|\x00-\x1f]/g,'-');
      return {status:200,body:await render(sources),headers:{
        ...headers,'Content-Type':'application/pdf','X-Note-Kind':'draft','X-Note-Name':encodeURIComponent(name)
      }};
    } catch (error) {
      return {status:error.statusCode || 500,body:{message:error.message},headers:{'Content-Type':'application/json'}};
    }
  }
  return {respond};
})();
