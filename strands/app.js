import {bakeShadow,cross,dot,growStrands,headEllipsoid,hideUnderScalp,locatePoints,makeCollider,makeField,nrm,parseGlb,parseReportPdf,strandLengthCm,sub} from './core.js';
const $=id=>document.getElementById(id);
const COLORS={茶:[.10,.055,.03],黒:[.018,.016,.02],金:[.52,.36,.18],桃:[.62,.22,.30],銀:[.46,.46,.52]},CSW={茶:'#5b3a26',黒:'#18161a',金:'#c9a46a',桃:'#d1787f',銀:'#b8b8c4'};
const DEF={count:60000,dia:.08,color:'黒',marks:false,heat:false,only:false,lift:.25,gravity:1,front:0,curl:.2,scale:1,volume:25,round:1};
let S={...DEF};try{Object.assign(S,JSON.parse(localStorage.getItem('strand-view')||'{}'))}catch{}
const save=()=>{try{localStorage.setItem('strand-view',JSON.stringify(S))}catch{}};
const LIGHT=nrm([-.5,.85,-.6]),FOV=32*Math.PI/180;
const fail=t=>{$('msg').textContent=t;$('msg').hidden=false};

const WGSL=`struct U_{vp:mat4x4f,cam:vec4f,light:vec4f,color:vec4f,scr:vec4f,len:vec4f,cfg:vec4u};
@group(0)@binding(0) var<uniform> U:U_;
fn ramp(x:f32)->vec3f{var c=array<vec3f,6>(vec3f(.145,.388,.922),vec3f(.024,.714,.831),vec3f(.133,.773,.369),vec3f(.918,.702,.031),vec3f(.976,.451,.086),vec3f(.863,.149,.149));
 let t=clamp(x,0.,1.)*5.;let i=min(u32(t),4u);return mix(c[i],c[i+1u],t-f32(i));}
fn norml(x:f32)->f32{return (x-U.len.x)/max(U.len.y-U.len.x,.001);}
fn hash(s:u32)->f32{return fract(sin(f32(s%65521u)*12.9898)*43758.5453);}
fn pcg(v:u32)->u32{let s=v*747796405u+2891336453u;let w=((s>>((s>>28u)+4u))^s)*277803737u;return (w>>22u)^w;}
fn gam(c:vec3f)->vec3f{return pow(max(c,vec3f(0.)),vec3f(1./2.2));}
`;
const HAIR=WGSL+`@group(0)@binding(1) var<storage,read> pts:array<vec4f>;
@group(0)@binding(2) var<storage,read> lens:array<f32>;
struct VO{@builtin(position) cp:vec4f,@location(0) wp:vec3f,@location(1) tn:vec3f,@location(2) t:f32,@location(3) sh:f32,@location(4) cov:f32,@location(5) @interpolate(flat) sid:u32};
@vertex fn vs(@builtin(vertex_index) vi:u32)->VO{
 let P=U.cfg.y;let sg=vi/6u;let k=vi%6u;let s=sg/(P-1u);let e=select(0u,1u,k==2u||k==3u||k==5u);let side=select(-1.,1.,k==1u||k==4u||k==5u);
 let i=sg%(P-1u)+e;let b=s*P;let q=pts[b+i];let pa=pts[b+select(i-1u,0u,i==0u)].xyz;let pb=pts[b+min(i+1u,P-1u)].xyz;
 var o:VO;o.wp=q.xyz;o.sh=q.w;o.t=f32(i)/f32(P-1u);o.sid=s;o.tn=normalize(pb-pa+vec3f(0.,1e-9,0.));
 o.cp=U.vp*vec4f(q.xyz,1.);let c1=U.vp*vec4f(q.xyz+o.tn*.002,1.);
 var sd=(c1.xy/c1.w-o.cp.xy/o.cp.w)*U.scr.xy;if(dot(sd,sd)<1e-10){sd=vec2f(1.,0.);}sd=normalize(sd);
 let mk=(U.cfg.z&1u)!=0u&&s<U.cfg.w;
 var w=U.color.w*U.scr.z/o.cp.w*mix(1.,.5,o.t*o.t); // px 直径
 if(mk){w=max(w*2.,3.*U.scr.w);}
 o.cov=min(w,1.);w=max(w,1.);
 o.cp=vec4f(o.cp.xy+vec2f(-sd.y,sd.x)*side*w/U.scr.xy*o.cp.w,o.cp.zw);
 return o;}
struct FO{@location(0) c:vec4f,@builtin(sample_mask) m:u32};
@fragment fn fs(i:VO)->FO{
 if((U.cfg.z&1u)!=0u&&i.sid<U.cfg.w){return FO(vec4f(1.,.82,.35,1.),15u);}
 // 1px未満の太さはMSAAサンプル単位の確率的な被覆で表す(毛ごとに別サンプルなので重なると濃くなる)
 let px=u32(i.cp.x)*1973u+u32(i.cp.y)*9277u+i.sid*26699u;let rr=pcg(px);let k=min(u32(i.cov*4.+f32(rr>>8u)/16777216.),4u);if(k==0u){discard;}
 let b=(1u<<k)-1u;let r=rr&3u;let mask=((b<<r)|(b>>(4u-r)))&15u;
 let rv=hash(i.sid);let T=normalize(i.tn);let V=normalize(U.cam.xyz-i.wp);let L=U.light.xyz;let H=normalize(L+V);
 let tl=dot(T,L);let dif=sqrt(max(0.,1.-tl*tl));let th=dot(T,H);let sn=sqrt(max(0.,1.-th*th));
 var base=U.color.rgb;if((U.cfg.z&2u)!=0u){base=pow(ramp(norml(lens[i.sid])),vec3f(2.2))*.8;}
 base*=mix(.65,1.3,rv)*mix(.55,1.,smoothstep(0.,.25,i.t));
 let sh=mix(.22,1.,i.sh);
 let lit=base*(.16+.2*(.5+.5*dot(V,normalize(i.wp-vec3f(0.,.2,0.))))+.95*dif*sh)+sh*(vec3f(.06)*pow(sn,160.)+base*1.1*pow(sn,36.));
 return FO(vec4f(gam(lit),1.),mask);}`;
const MESH=WGSL+`struct O{@builtin(position) cp:vec4f,@location(0) wp:vec3f,@location(1) n:vec3f,@location(2) col:vec4f};
@vertex fn vs(@location(0) p:vec3f,@location(1) n:vec3f,@location(2) l:f32)->O{var o:O;o.wp=p;o.n=n;o.cp=U.vp*vec4f(p,1.);
 if(l<0.){o.col=vec4f(.56,.42,.34,.12);}else if((U.cfg.z&2u)!=0u){o.col=vec4f(pow(ramp(norml(l)),vec3f(2.2)),0.);}else{o.col=vec4f(mix(vec3f(.45,.33,.27),U.color.rgb,.85),0.);}return o;}
@fragment fn fs(i:O)->@location(0) vec4f{let n=normalize(i.n);let V=normalize(U.cam.xyz-i.wp);
 let c=i.col.rgb*(.22+.2*n.y+.8*max(dot(n,U.light.xyz),0.)+.12*max(dot(n,V),0.))+vec3f(pow(max(dot(n,normalize(U.light.xyz+V)),0.),40.)*i.col.w);
 return vec4f(gam(c),1.);}`;

const mul=(a,b)=>{const o=new Float32Array(16);for(let c=0;c<4;c++)for(let r=0;r<4;r++){let s=0;for(let k=0;k<4;k++)s+=a[k*4+r]*b[c*4+k];o[c*4+r]=s}return o};
const persp=(fy,as,n,f)=>{const t=1/Math.tan(fy/2),o=new Float32Array(16);o[0]=t/as;o[5]=t;o[10]=f/(n-f);o[11]=-1;o[14]=n*f/(n-f);return o};
const look=(e,c)=>{const z=nrm(sub(e,c)),x=nrm(cross([0,1,0],z)),y=cross(z,x);return new Float32Array([x[0],y[0],z[0],0,x[1],y[1],z[1],0,x[2],y[2],z[2],0,-dot(x,e),-dot(y,e),-dot(z,e),1])};

const cv=$('c'),VIEWS={斜め:[205,12],正面:[180,5],左:[270,5],右:[90,5],後ろ:[0,8],上:[180,85],写真風:[180,-22]};
// 左=マネキンの左側(-x)。顔は-z向き
const cam={yaw:205*Math.PI/180,pitch:.2,dist:.72,tgt:[0,.185,0]};let home=[0,.185,0];
let dev,ctx,fmt,uBuf,hairP,meshP,msaa,depth,W=0,H=0,dirty=true;
let ellipsoid,model,data,srcName,points,field,collide,hair,gpu={},meshes=[],job=0,busy=false,vp,eye;
const buf=(arr,usage)=>{const b=dev.createBuffer({size:Math.max(16,Math.ceil(arr.byteLength/4)*4),usage:usage|GPUBufferUsage.COPY_DST});dev.queue.writeBuffer(b,0,arr);return b};

async function init(){
  if(!navigator.gpu)return fail('このブラウザはWebGPUに対応していません。Chrome / Edge 113以降で開いてください。');
  const ad=await navigator.gpu.requestAdapter({powerPreference:'high-performance'});if(!ad)return fail('WebGPUアダプタを取得できませんでした。');
  dev=await ad.requestDevice({requiredLimits:{maxStorageBufferBindingSize:ad.limits.maxStorageBufferBindingSize,maxBufferSize:ad.limits.maxBufferSize}});
  dev.lost.then(i=>fail('GPUデバイスが失われました。再読み込みしてください。 '+i.message));
  dev.onuncapturederror=e=>{console.error(e.error.message);$('err').textContent='GPUエラー: '+e.error.message};
  ctx=cv.getContext('webgpu');fmt=navigator.gpu.getPreferredCanvasFormat();ctx.configure({device:dev,format:fmt,alphaMode:'opaque'});
  uBuf=dev.createBuffer({size:160,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST});
  const ds={format:'depth24plus',depthWriteEnabled:true,depthCompare:'less'},hm=dev.createShaderModule({code:HAIR}),mm=dev.createShaderModule({code:MESH});
  hairP=dev.createRenderPipeline({layout:'auto',vertex:{module:hm,entryPoint:'vs'},fragment:{module:hm,entryPoint:'fs',targets:[{format:fmt}]},primitive:{topology:'triangle-list'},depthStencil:ds,multisample:{count:4}});
  const mp=bias=>dev.createRenderPipeline({layout:'auto',vertex:{module:mm,entryPoint:'vs',buffers:[[0,'float32x3',12],[1,'float32x3',12],[2,'float32',4]].map(([shaderLocation,format,arrayStride])=>({arrayStride,attributes:[{shaderLocation,offset:0,format}]}))},fragment:{module:mm,entryPoint:'fs',targets:[{format:fmt}]},primitive:{topology:'triangle-list'},depthStencil:{...ds,...bias},multisample:{count:4}});
  meshP=[mp({}),mp({depthBias:-60,depthBiasSlopeScale:-1})];
  for(const p of [hairP,...meshP])p.bg0=e=>dev.createBindGroup({layout:p.getBindGroupLayout(0),entries:[{binding:0,resource:{buffer:uBuf}},...e]});
  meshP.forEach(p=>p.bg=p.bg0([]));
  new ResizeObserver(()=>{const d=Math.min(devicePixelRatio||1,2),w=Math.max(1,Math.round(cv.clientWidth*d)),h=Math.max(1,Math.round(cv.clientHeight*d));if(w===W&&h===H)return;W=cv.width=w;H=cv.height=h;
    msaa?.destroy();depth?.destroy();const t=f=>dev.createTexture({size:[W,H],sampleCount:4,format:f,usage:GPUTextureUsage.RENDER_ATTACHMENT});msaa=t(fmt);depth=t('depth24plus');dirty=true}).observe(cv);
  const em=globalThis.STRAND_EMBED; // 単体HTML版だけが持つ
  if(em){data=em.data;srcName=em.name;setModel(Uint8Array.from(atob(em.glb),c=>c.charCodeAt(0)).buffer);await regrow()}
  else{const res=await fetch('../models/scene.glb');if(!res.ok)throw new Error(`モデルを読み込めません (${res.status})`);setModel(await res.arrayBuffer())}
  hud();$('msg').hidden=true;
  (function loop(){requestAnimationFrame(loop);if(dirty&&W){dirty=false;draw()}})();
}
function applyData(d,m){const p=d?locatePoints(d,m.scalp2):[];field=d?makeField(p):null;points=p;model=m;data=d;uploadMeshes()}
function setModel(ab){const m=parseGlb(ab);applyData(data,m);collide=makeCollider(Object.values(m));ellipsoid=headEllipsoid(Object.values(m));
  let lo=1/0,hi=-1/0;for(const q of Object.values(m))for(let i=1;i<q.pos.length;i+=3){lo=Math.min(lo,q.pos[i]);hi=Math.max(hi,q.pos[i])}
  home=[0,lo+(hi-lo)*.56,0];cam.tgt=[...home];cam.dist=(hi-lo)*2.77}
function uploadMeshes(){
  meshes.forEach(m=>m.b.forEach(b=>b.destroy()));meshes=[];
  for(const[k,m]of Object.entries(model)){const n=m.pos.length/3,l=new Float32Array(n).fill(-1),sc=k==='scalp2';
    if(sc)for(let i=0;i<n;i++)l[i]=0;if(sc&&field)for(let i=0;i<n;i++)l[i]=field.at(m.pos[i*3],m.pos[i*3+1],m.pos[i*3+2]);
    const idx=sc?m.idx:hideUnderScalp(m,model.scalp2);
    meshes.push({p:meshP[sc?1:0],n:idx.length,b:[buf(m.pos,GPUBufferUsage.VERTEX),buf(m.nor,GPUBufferUsage.VERTEX),buf(l,GPUBufferUsage.VERTEX),buf(idx,GPUBufferUsage.INDEX)]})}
}
async function regrow(){
  if(!data)return;
  const my=++job,t0=performance.now();busy=true;hud();
  const tick=async()=>{if(performance.now()-tick.t>30){await new Promise(r=>setTimeout(r));tick.t=performance.now();if(my!==job)throw'stale'}};tick.t=t0;
  try{
    const h=await growStrands({scalp:model.scalp2,ellipsoid,points,field,collide,tick,opt:{count:S.count,modelScale:S.scale,lift:S.lift,gravity:S.gravity,front:S.front,curl:S.curl,volume:S.volume,round:S.round}});
    if(my!==job)return;bakeShadow(h,LIGHT);
    gpu.p?.destroy();gpu.l?.destroy();hair=h;gpu.p=buf(h.buf,GPUBufferUsage.STORAGE);gpu.l=buf(h.len,GPUBufferUsage.STORAGE);
    gpu.bg=hairP.bg0([{binding:1,resource:{buffer:gpu.p}},{binding:2,resource:{buffer:gpu.l}}]);
    h.ms=performance.now()-t0;busy=false;dirty=true;hud();table();
  }catch(e){if(e!=='stale')throw e}
}
let rt;const later=()=>{clearTimeout(rt);rt=setTimeout(regrow,120)};
function hud(){
  if(!data){$('hud').textContent='測定PDFを開いてください（画面へのドロップでも開けます）';$('src').textContent='測定PDFが未選択です';$('legend').hidden=true;return}
  $('hud').textContent=busy?'ストランドを生成中…':`${hair.N.toLocaleString()} 本 × 太さ ${S.dia} mm\n長さ ${field.lo}〜${field.hi} cm・生成 ${(hair.ms/1000).toFixed(1)} 秒`;
  $('src').textContent=`${srcName}（測定点 ${points.at(-1).number}、左右展開 ${points.length}）`;
  $('legend').hidden=!S.heat;$('lmin').textContent=field.lo+' cm';$('lmax').textContent=field.hi+' cm'}
function table(){
  let mx=0;const seen=new Map();points.forEach((p,s)=>{const L=strandLengthCm(hair,s,S.scale);mx=Math.max(mx,Math.abs(L-p.cm));const e=seen.get(p.number);if(e)e.side='左右';else seen.set(p.number,{n:p.number,side:{left:'左',right:'右',center:'中央'}[p.side],cm:p.cm,L})});
  $('check').textContent=`測定点に生えた ${points.length} 本の毛の長さと測定値の最大誤差: ${mx.toExponential(1)} cm`;
  $('tbl').innerHTML='<tr><th>No.</th><th>左右</th><th>測定値 cm</th><th>毛の長さ cm</th></tr>'+[...seen.values()].map(r=>`<tr><td>${r.n}</td><td>${r.side}</td><td>${r.cm}</td><td>${r.L.toFixed(4)}</td></tr>`).join('');
}
function draw(){
  const cp=Math.cos(cam.pitch),as=W/H,d=cam.dist*Math.max(1,.85/as);
  eye=[cam.tgt[0]+d*cp*Math.sin(cam.yaw),cam.tgt[1]+d*Math.sin(cam.pitch),cam.tgt[2]+d*cp*Math.cos(cam.yaw)];
  vp=mul(persp(FOV,as,.02,10),look(eye,cam.tgt));
  const ub=new ArrayBuffer(160),f=new Float32Array(ub),u=new Uint32Array(ub),px=H/2/Math.tan(FOV/2);
  f.set(vp,0);f.set([...eye,0,...LIGHT,0,...COLORS[S.color]??COLORS.茶,S.dia*.001/S.scale,W,H,px,W/cv.clientWidth,field?.lo??0,field?.hi??1,0,0],16);
  u.set([hair?.N??0,hair?.P??2,(S.marks?1:0)|(S.heat&&field?2:0),points.length],36);dev.queue.writeBuffer(uBuf,0,ub);
  const enc=dev.createCommandEncoder(),rp=enc.beginRenderPass({colorAttachments:[{view:msaa.createView(),resolveTarget:ctx.getCurrentTexture().createView(),clearValue:{r:.16,g:.11,b:.19,a:1},loadOp:'clear',storeOp:'discard'}],depthStencilAttachment:{view:depth.createView(),depthClearValue:1,depthLoadOp:'clear',depthStoreOp:'discard'}});
  for(const m of meshes){rp.setPipeline(m.p);rp.setBindGroup(0,m.p.bg);for(let i=0;i<3;i++)rp.setVertexBuffer(i,m.b[i]);rp.setIndexBuffer(m.b[3],'uint32');rp.drawIndexed(m.n)}
  if(hair){rp.setPipeline(hairP);rp.setBindGroup(0,gpu.bg);rp.draw((S.only?points.length:hair.N)*(hair.P-1)*6)}rp.end();dev.queue.submit([enc.finish()]);
  labels();
}
function labels(){
  const el=$('labels');if(!S.marks||!points.length){el.textContent='';return}
  while(el.children.length<points.length)el.append(document.createElement('span'));while(el.children.length>points.length)el.lastChild.remove();
  points.forEach((p,i)=>{const e=el.children[i],q=p.pos,c=[0,1,3].map(r=>vp[r]*q[0]+vp[4+r]*q[1]+vp[8+r]*q[2]+vp[12+r]);
    e.hidden=dot(p.nor,sub(eye,q))<0;e.textContent=p.cm;e.style.transform=`translate(${(c[0]/c[2]+1)/2*cv.clientWidth}px,${(1-c[1]/c[2])/2*cv.clientHeight}px) translate(-50%,-50%)`});
}
/* 入力 */
const ptr=new Map();let pin=0;
cv.onpointerdown=e=>{cv.setPointerCapture(e.pointerId);ptr.set(e.pointerId,[e.clientX,e.clientY]);pin=0};
cv.onpointermove=e=>{const o=ptr.get(e.pointerId);if(!o)return;const n=[e.clientX,e.clientY];ptr.set(e.pointerId,n);
  if(ptr.size===1){if(e.buttons&2||e.shiftKey){const k=cam.dist*.0012;cam.tgt[1]+=(n[1]-o[1])*k;cam.tgt[0]-=Math.cos(cam.yaw)*(n[0]-o[0])*k;cam.tgt[2]+=Math.sin(cam.yaw)*(n[0]-o[0])*k}
    else{cam.yaw-=(n[0]-o[0])*.008;cam.pitch=Math.min(1.5,Math.max(-.9,cam.pitch+(n[1]-o[1])*.006))}}
  else{const[a,b]=[...ptr.values()],d=Math.hypot(a[0]-b[0],a[1]-b[1]);if(pin)zoom(pin/d);pin=d}
  dirty=true};
const zoom=k=>{cam.dist=Math.min(2.5,Math.max(.12,cam.dist*k));dirty=true};
cv.onpointerup=cv.onpointercancel=e=>{ptr.delete(e.pointerId);pin=0};cv.oncontextmenu=e=>e.preventDefault();
cv.addEventListener('wheel',e=>{e.preventDefault();zoom(Math.exp(e.deltaY*.001))},{passive:false});
/* UI */
const syncs=[];
function scaled(id,key,lo,hi,round,cb){const r=$('r-'+id),n=$('n-'+id),sy=()=>{n.value=S[key];r.value=Math.log(S[key]/lo)/Math.log(hi/lo)};
  r.oninput=()=>{S[key]=round(lo*(hi/lo)**+r.value);n.value=S[key];save();cb()};
  n.onchange=()=>{const v=+n.value;S[key]=round(Math.min(+n.max,Math.max(+n.min,v>0?v:DEF[key])));sy();save();cb()};syncs.push(sy)}
const r2=v=>Math.round(v*100)/100;
scaled('count','count',50,300000,v=>v<1000?Math.round(v):Math.round(v/10)*10,later);
// 数値入力は1本単位で効かせる
$('n-count').onchange=()=>{const v=Math.round(+$('n-count').value)||DEF.count;S.count=Math.min(300000,Math.max(50,v));syncs.forEach(f=>f());save();later()};
scaled('dia','dia',.02,1,r2,()=>{hud();dirty=true});
$('n-scale').onchange=()=>{S.scale=Math.min(10,Math.max(.1,+$('n-scale').value||1));syncs.forEach(f=>f());save();later()};syncs.push(()=>$('n-scale').value=S.scale);
for(const k of ['marks','heat','only']){$('k-'+k).onchange=e=>{S[k]=e.target.checked;save();hud();dirty=true};syncs.push(()=>$('k-'+k).checked=S[k])}
for(const[k,l,lo,hi]of[['volume','ボリューム（mm）',0,50],['round','丸み（毛先の内巻き）',0,1],['lift','立ち上がり',0,2],['gravity','重力',0,3],['front','前髪（0:下ろす／1:後ろへ）',0,1],['curl','うねり',0,1]]){
  const d=document.createElement('div');d.className='row';d.innerHTML=`<label for="s-${k}">${l}<b></b></label><input type="range" id="s-${k}" min="${lo}" max="${hi}" step="${k==='volume'?1:.05}">`;$('sliders').append(d);
  const r=d.querySelector('input'),sy=()=>{r.value=S[k];d.querySelector('b').textContent=(+S[k]).toFixed(k==='volume'?0:2)};r.oninput=()=>{S[k]=+r.value;sy();save();later()};syncs.push(sy)}
$('colors').innerHTML=Object.keys(COLORS).map(k=>`<button data-c="${k}" aria-label="${k}" style="background:${CSW[k]}"></button>`).join('');
$('colors').onclick=e=>{const b=e.target.closest('button');if(b){S.color=b.dataset.c;syncs.forEach(f=>f());save();dirty=true}};
syncs.push(()=>{for(const b of $('colors').children)b.classList.toggle('on',b.dataset.c===S.color)});
$('views').innerHTML=Object.keys(VIEWS).map(k=>`<button data-v="${k}">${k}</button>`).join('');
$('views').onclick=e=>{const v=VIEWS[e.target.dataset.v];if(!v)return;cam.yaw=v[0]*Math.PI/180;cam.pitch=v[1]*Math.PI/180;cam.tgt=[...home];dirty=true};
const PRE={'p-photo':{volume:25,round:1,lift:.25,gravity:1,front:0,curl:.2,color:'黒'},'p-flat':{volume:0,round:0,lift:.25,gravity:1,front:0,curl:.2}};
for(const k in PRE)$(k).onclick=()=>{Object.assign(S,PRE[k]);syncs.forEach(f=>f());save();later()};
$('reset').onclick=()=>{S={...DEF};save();syncs.forEach(f=>f());later()};
const opener=(id,fn)=>$(id).onchange=async e=>{const f=e.target.files[0];if(!f)return;$('err').textContent='';try{await fn(await f.arrayBuffer(),f.name)}catch(x){$('err').textContent=x.message||String(x)}e.target.value=''};
const openPdf=async(ab,name)=>{const d=parseReportPdf(new Uint8Array(ab));applyData(d,model);srcName=name;await regrow()};
opener('f-pdf',openPdf);
addEventListener('dragover',e=>e.preventDefault());
addEventListener('drop',async e=>{e.preventDefault();const f=e.dataTransfer.files[0];if(!f||!model)return;$('err').textContent='';try{await openPdf(await f.arrayBuffer(),f.name)}catch(x){$('err').textContent=x.message||String(x)}});
opener('f-glb',async ab=>{setModel(ab);await regrow();dirty=true});
$('shot').onclick=()=>{draw();cv.toBlob(b=>{const u=URL.createObjectURL(b);$('shotimg').src=$('dl').href=u;$('dlg').showModal()})};
if(top!==self)$('dl').remove(); // 埋め込み枠内ではダウンロードできない
$('dlgx').onclick=()=>$('dlg').close();
syncs.forEach(f=>f());
init().catch(e=>{console.error(e);fail('初期化に失敗しました: '+(e.message||e))});
