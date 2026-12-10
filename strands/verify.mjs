// node strands/verify.mjs <report.pdf> [scene.glb]
import fs from 'node:fs';import {parseReportPdf,parseGlb,locatePoints,makeField,makeCollider,growStrands,headEllipsoid,strandLengthCm} from './core.js';
const ab=f=>{const b=fs.readFileSync(f);return b.buffer.slice(b.byteOffset,b.byteOffset+b.length)};
const glb=process.argv[3]??new URL('../models/scene.glb',import.meta.url);
const data=parseReportPdf(new Uint8Array(ab(process.argv[2]))),m=parseGlb(ab(glb)),pts=locatePoints(data,m.scalp2),field=makeField(pts);
console.log('points',pts.length,'entries',pts.at(-1).number,'scale 1');
const collide=makeCollider(Object.values(m));let bad=0;
for(const [modelScale,volume,round] of [[1,0,0],[1,15,.5],[1,50,1],[1.25,25,.5]]){
  const t=Date.now(),r=await growStrands({scalp:m.scalp2,ellipsoid:headEllipsoid(Object.values(m)),points:pts,field,collide,opt:{count:50000,modelScale,lift:.5,gravity:1,front:0,curl:.2,volume,round}});
  let eLen=0,eRoot=0,eField=0;
  pts.forEach((p,s)=>{const o=s*r.P*4;eLen=Math.max(eLen,Math.abs(strandLengthCm(r,s,modelScale)-p.cm));eField=Math.max(eField,Math.abs(field.at(...p.pos)-p.cm));
    eRoot=Math.max(eRoot,Math.hypot(...p.pos.map((v,k)=>v-r.buf[o+k]))*100)});
  let eAll=0,nan=0,pen=0,tot=0,lo=1e9,hi=0;for(let s=0;s<r.N;s++){lo=Math.min(lo,r.len[s]);hi=Math.max(hi,r.len[s]);eAll=Math.max(eAll,Math.abs(strandLengthCm(r,s,modelScale)-r.len[s]));
    for(let i=2;i<r.P;i++){const o=(s*r.P+i)*4;if(!Number.isFinite(r.buf[o]))nan++;tot++;const h=collide(r.buf[o],r.buf[o+1],r.buf[o+2]);if(h&&h[0]<-.002)pen++}}
  console.log({modelScale,volume,round,ms:Date.now()-t,maxMeasuredLengthErrCm:eLen,maxFieldErrCm:eField,maxRootErrCm:eRoot,maxAnyStrandErrCm:eAll,range:[lo,hi],nan,penetrating2mm:(pen/tot*100).toFixed(2)+'%'});
  if(!(eLen<1e-3&&eField<1e-6&&eRoot<1e-5)||nan)bad=1;
}
process.exit(bad);
