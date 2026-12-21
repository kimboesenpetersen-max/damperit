const fs=require('fs'),vm=require('vm');
const js=fs.readFileSync('katalog.js','utf8');
function renderPage(page){
 const elements={};
 const el=()=>({value:'',addEventListener(){},querySelectorAll(){return []},querySelector(){return el()}});
 const document={...el(),body:{dataset:{page}},getElementById:id=>elements[id]??=el()};
 const ctx={document,window:el(),location:{hash:''}};
 vm.runInNewContext(js.trim().slice(0,-1)+';globalThis.data={paths,P,kHtml};}',ctx);
 const {nav,view,ttl,lead}=elements;
 return {...ctx.data,nav:nav.innerHTML,view:view.innerHTML,title:ttl.textContent,lead:lead.textContent};
}
const {paths,P}=renderPage('start');
console.log(JSON.stringify({paths,P,pages:Object.fromEntries(Object.keys(paths).map(id=>{const {P,paths,...page}=renderPage(id);return [id,page]}))}));
