// 測定PDF -> 頭皮上の3D位置 -> 長さ場 -> ストランド。DOM/GPUに依存しない(Nodeの検証と画面で共用)。
export const sub=(a,b)=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]];
export const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
export const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
export const nrm=a=>{const l=Math.hypot(a[0],a[1],a[2])||1;return[a[0]/l,a[1]/l,a[2]/l]};
const UV_VERSION='scalp2_uv_v1';

// 測定アプリはPDFのSubjectに測定点のUVと長さを丸めずに埋め込んでいる
export function parseReportPdf(bytes){
  const m=new TextDecoder('latin1').decode(bytes).match(/\/Subject\s*\(HAIRDATA:([^)]*)\)/);
  if(!m)throw new Error('このPDFには測定データが埋め込まれていません');
  const d=JSON.parse(atob(m[1]));
  if(d.format!=='hair_length_pdf'||d.version!==1)throw new Error('未対応の測定データ形式です');
  if(d.uv_version!==UV_VERSION)throw new Error(`頭皮UVの版が違います: ${d.uv_version}`);
  if(!Array.isArray(d.points)||!d.points.length)throw new Error('測定点がありません');
  for(const p of d.points)if(!Array.isArray(p.uv)||p.uv.length!==2||!p.uv.every(Number.isFinite)||!Number.isFinite(p.length_cm)||p.length_cm<0||!['left','right','center'].includes(p.side))throw new Error('測定データの内容が正しくありません');
  return d;
}

export function parseGlb(buf){
  const dv=new DataView(buf),jl=dv.getUint32(12,true);
  const j=JSON.parse(new TextDecoder().decode(new Uint8Array(buf,20,jl))),off=20+jl+8;
  const N={SCALAR:1,VEC2:2,VEC3:3};
  const acc=i=>{const a=j.accessors[i],b=j.bufferViews[a.bufferView];if(b.byteStride)throw new Error('interleaved GLB is not supported');
    const o=off+(b.byteOffset||0)+(a.byteOffset||0),n=a.count*N[a.type];
    return a.componentType===5126?new Float32Array(buf.slice(o,o+n*4)):a.componentType===5123?Uint32Array.from(new Uint16Array(buf.slice(o,o+n*2))):new Uint32Array(buf.slice(o,o+n*4))};
  const out={};
  for(const n of j.nodes){if(n.mesh==null)continue;
    if(n.rotation||n.matrix)throw new Error('rotated GLB nodes are not supported');
    const p=j.meshes[n.mesh].primitives[0],s=n.scale||[1,1,1],t=n.translation||[0,0,0],pos=acc(p.attributes.POSITION);
    for(let i=0;i<pos.length;i++)pos[i]=pos[i]*s[i%3]+t[i%3];
    out[n.name]={pos,nor:acc(p.attributes.NORMAL),uv:acc(p.attributes.TEXCOORD_0),idx:acc(p.indices)};
  }
  if(!out.scalp2)throw new Error('scalp2 がモデルにありません');
  return out;
}

const V=(a,i)=>[a[i*3],a[i*3+1],a[i*3+2]];
export function bboxCenter(pos){const lo=[1/0,1/0,1/0],hi=[-1/0,-1/0,-1/0];for(let i=0;i<pos.length;i++){const k=i%3;lo[k]=Math.min(lo[k],pos[i]);hi[k]=Math.max(hi[k],pos[i])}return lo.map((v,k)=>(v+hi[k])/2)}

// 測定アプリと同じ規則でUVを3D位置に戻す(左右は同じUVを共有する)
export function locatePoints(data,scalp){
  const {pos,nor,uv,idx}=scalp,c=bboxCenter(pos),num=new Map();
  return data.points.map((p,k)=>{
    const key=p.mirror_group??'s'+k;if(!num.has(key))num.set(key,num.size+1);
    const hit=side=>{for(let t=0;t<idx.length;t+=3){
      const q=[idx[t],idx[t+1],idx[t+2]],xs=q.map(i=>pos[i*3]);
      const l=xs.some(x=>x<c[0]-1e-6),r=xs.some(x=>x>c[0]+1e-6),mean=(xs[0]+xs[1]+xs[2])/3<=c[0];
      if(!(l&&r)&&(side==='left')!==mean)continue;
      const [A,B,C]=q.map(i=>[uv[i*2],uv[i*2+1]]);
      const i=B[0]-A[0],a=B[1]-A[1],o=C[0]-A[0],s=C[1]-A[1],x=p.uv[0]-A[0],y=p.uv[1]-A[1],u=i*s-o*a;
      if(Math.abs(u)<1e-12)continue;
      const d=(x*s-o*y)/u,f=(i*y-x*a)/u,w=[1-d-f,d,f];
      if(w.some(v=>v<-1e-6))continue;
      const mix=arr=>[0,1,2].map(e=>q.reduce((S,vi,n)=>S+arr[vi*3+e]*w[n],0));
      return{pos:mix(pos),nor:nrm(mix(nor))}}return null};
    let h;if(p.side==='center'){const L=hit('left'),R=hit('right');h=L&&R?(Math.abs(L.pos[0]-c[0])<=Math.abs(R.pos[0]-c[0])?L:R):L||R}else h=hit(p.side);
    if(!h)throw new Error(`測定点${num.get(key)}の位置が頭皮モデル上に見つかりません`);
    return{number:num.get(key),side:p.side,cm:p.length_cm,...h};
  });
}

// 測定点を厳密に通るRBF補間(核 φ(r)=r、定数項つき)。測定値の範囲にクランプする(測定点の値は変わらない)
export function makeField(points){
  const pts=[];for(const p of points){const e=pts.find(q=>Math.hypot(...sub(q.pos,p.pos))<1e-7);if(!e)pts.push(p);else if(e.cm!==p.cm)throw new Error(`同じ位置に異なる長さがあります (No.${e.number}, No.${p.number})`)}
  const n=pts.length;
  const A=Array.from({length:n+1},(_,i)=>Float64Array.from({length:n+2},(_,j)=>i<n?(j<n?Math.hypot(...sub(pts[i].pos,pts[j].pos)):j===n?1:pts[i].cm):(j<n?1:0)));
  if(n>1)for(let i=0;i<=n;i++){let m=i;for(let r=i+1;r<=n;r++)if(Math.abs(A[r][i])>Math.abs(A[m][i]))m=r;[A[i],A[m]]=[A[m],A[i]];
    for(let r=0;r<=n;r++)if(r!==i){const f=A[r][i]/A[i][i];if(f)for(let k=i;k<=n+1;k++)A[r][k]-=f*A[i][k]}}
  const w=n>1?A.map((r,i)=>r[n+1]/r[i]):[0,pts[0].cm];
  const lo=Math.min(...pts.map(p=>p.cm)),hi=Math.max(...pts.map(p=>p.cm));
  const raw=(x,y,z)=>{let s=w[n];for(let i=0;i<n;i++){const q=pts[i].pos;s+=w[i]*Math.sqrt((x-q[0])**2+(y-q[1])**2+(z-q[2])**2)}return s};
  return{lo,hi,at:(x,y,z)=>Math.min(hi,Math.max(lo,raw(x,y,z)))};
}

// 近傍頂点の接平面による符号つき距離(髪を頭の外に保つため)
export function makeCollider(meshes){
  const CELL=.004,R=4,lo=[1/0,1/0,1/0],hi=[-1/0,-1/0,-1/0];
  for(const m of meshes)for(let i=0;i<m.pos.length;i++){const k=i%3;lo[k]=Math.min(lo[k],m.pos[i]);hi[k]=Math.max(hi[k],m.pos[i])}
  for(let k=0;k<3;k++){lo[k]-=.02;hi[k]+=.02}
  const D=lo.map((v,k)=>Math.ceil((hi[k]-v)/CELL)),id=new Int32Array(D[0]*D[1]*D[2]).fill(-1),best=new Float32Array(id.length).fill(1e9);
  const total=meshes.reduce((s,m)=>s+m.pos.length,0),pos=new Float32Array(total),nor=new Float32Array(total);let o=0;
  for(const m of meshes){pos.set(m.pos,o);nor.set(m.nor,o);o+=m.pos.length}
  for(let v=0;v<total/3;v++){const p=V(pos,v),c=p.map((x,k)=>Math.floor((x-lo[k])/CELL));
    for(let z=Math.max(0,c[2]-R);z<=Math.min(D[2]-1,c[2]+R);z++)for(let y=Math.max(0,c[1]-R);y<=Math.min(D[1]-1,c[1]+R);y++)for(let x=Math.max(0,c[0]-R);x<=Math.min(D[0]-1,c[0]+R);x++){
      const dx=lo[0]+(x+.5)*CELL-p[0],dy=lo[1]+(y+.5)*CELL-p[1],dz=lo[2]+(z+.5)*CELL-p[2],d=dx*dx+dy*dy+dz*dz,i=x+D[0]*(y+D[1]*z);
      if(d<best[i]){best[i]=d;id[i]=v}}}
  // 戻り値: [距離, 法線x,y,z]。離れていれば null
  const r=[0,0,0,0];
  return(x,y,z)=>{const a=Math.floor((x-lo[0])/CELL),b=Math.floor((y-lo[1])/CELL),c=Math.floor((z-lo[2])/CELL);
    if(a<0||b<0||c<0||a>=D[0]||b>=D[1]||c>=D[2])return null;const v=id[a+D[0]*(b+D[1]*c)];if(v<0)return null;
    r[1]=nor[v*3];r[2]=nor[v*3+1];r[3]=nor[v*3+2];r[0]=(x-pos[v*3])*r[1]+(y-pos[v*3+1])*r[2]+(z-pos[v*3+2])*r[3];return r};
}

// 頭皮の縁より上にあるマネキンの面を除いた索引(測定アプリの表示と同じ、方位ごとの縁の高さで判定)
export function hideUnderScalp(mesh,scalp){
  const c=bboxCenter(scalp.pos),key=i=>V(scalp.pos,i).map(v=>Math.round(v*1e6)).join(),E=new Map();
  for(let t=0;t<scalp.idx.length;t+=3)for(let k=0;k<3;k++){const a=scalp.idx[t+k],b=scalp.idx[t+(k+1)%3],e=[key(a),key(b)].sort().join('|');E.set(e,E.has(e)?null:[a,b])}
  const rim=[...new Set([...E.values()].filter(Boolean).flat())].map(i=>{const p=V(scalp.pos,i);return[Math.atan2(p[0]-c[0],p[2]-c[2]),p[1]]});
  const n=mesh.pos.length/3,hid=new Uint8Array(n);
  for(let i=0;i<n;i++){const p=V(mesh.pos,i),th=Math.atan2(p[0]-c[0],p[2]-c[2]);let bd=9,h=0;
    for(const r of rim){let d=Math.abs(th-r[0]);if(d>Math.PI)d=2*Math.PI-d;if(d<bd){bd=d;h=r[1]}}if(p[1]>h)hid[i]=1}
  const out=[];for(let t=0;t<mesh.idx.length;t+=3){const q=[mesh.idx[t],mesh.idx[t+1],mesh.idx[t+2]];if(!q.every(i=>hid[i]))out.push(...q)}
  return new Uint32Array(out);
}

const pcg=v=>{v=(Math.imul(v,747796405)+2891336453)>>>0;const w=Math.imul((v>>>((v>>>28)+4))^v,277803737)>>>0;return((w>>>22)^w)>>>0};
const rnd=(s,k)=>pcg((s*16+k)>>>0)/4294967296;
export const POINTS=24;

// 頭全体を近似する楕円体。ボリュームと丸みの基準面
export function headEllipsoid(meshes){
  const b=k=>{let lo=1/0,hi=-1/0;for(const m of meshes)for(let i=k;i<m.pos.length;i+=3){lo=Math.min(lo,m.pos[i]);hi=Math.max(hi,m.pos[i])}return[lo,hi]};
  const x=b(0),y=b(1),z=b(2),rx=(x[1]-x[0])/2,rz=(z[1]-z[0])/2,ry=(rx+rz)/2*1.06;
  return{c:[(x[0]+x[1])/2,y[1]-ry,(z[0]+z[1])/2],r:[rx,ry,rz]};
}

/* opt: count, modelScale(実寸/モデル), lift, gravity, front(-1下ろす..1後ろへ), clump
   先頭 points.length 本は測定点そのものから生やし、長さは測定値に等しい */
export async function growStrands({scalp,ellipsoid,points,field,collide,opt,tick}){
  const P=POINTS,N=Math.max(opt.count,points.length),buf=new Float32Array(N*P*4),len=new Float32Array(N);
  const {pos,nor,idx}=scalp,c=bboxCenter(pos),T=idx.length/3,cdf=new Float64Array(T);let acc=0;
  for(let t=0;t<T;t++){const a=V(pos,idx[t*3]),n=cross(sub(V(pos,idx[t*3+1]),a),sub(V(pos,idx[t*3+2]),a));acc+=Math.hypot(...n);cdf[t]=acc}
  // つむじ: 正中線上、頭頂やや後ろ(顔は -z 側)
  let wh=null,bw=-1/0;for(let i=0;i<pos.length/3;i++){const p=V(pos,i),s=dot(nrm(sub(p,c)),nrm([0,.85,.5]))-Math.abs(p[0]-c[0]);if(s>bw){bw=s;wh=p}}
  const toModel=.01/opt.modelScale;
  const {c:ec,r:er}=ellipsoid,vol=(opt.volume||0)*.001/opt.modelScale,wOut=Math.min(1,(opt.volume||0)/5),wIn=opt.round||0,ell=[0,0,0,0];
  const shell=(x,y,z)=>{ // 楕円体からの近似距離と外向き法線
    const a=(x-ec[0])/er[0],b=(y-ec[1])/er[1],d=(z-ec[2])/er[2],k0=Math.hypot(a,b,d)||1e-6,gx=a/er[0],gy=b/er[1],gz=d/er[2],k1=Math.hypot(gx,gy,gz)||1e-6;
    ell[0]=k0*(k0-1)/k1;ell[1]=gx/k1;ell[2]=gy/k1;ell[3]=gz/k1;return ell};
  for(let s=0;s<N;s++){
    if(tick&&s%4000===0)await tick(s/N);
    let p,n,cm;
    if(s<points.length){p=points[s].pos;n=points[s].nor;cm=points[s].cm}
    else{const u=rnd(s,0)*acc;let l=0,h=T-1;while(l<h){const m=(l+h)>>1;if(cdf[m]<u)l=m+1;else h=m}
      const r=Math.sqrt(rnd(s,1)),q=rnd(s,2),w=[1-r,r*(1-q),r*q];p=[0,0,0];n=[0,0,0];
      for(let k=0;k<3;k++)for(let e=0;e<3;e++){const vi=idx[l*3+k]*3+e;p[e]+=pos[vi]*w[k];n[e]+=nor[vi]*w[k]}
      n=nrm(n);cm=field.at(p[0],p[1],p[2])}
    len[s]=cm;
    const L=cm*toModel,seg=L/(P-1);
    // 初期方向 = 法線(立ち上がり) + つむじからの流れ + 前髪の流し
    let f=sub(p,wh);const fd=Math.hypot(...f);
    const sw=cross(n,nrm(f));f=nrm(f).map((v,k)=>v+sw[k]*.8*Math.exp(-fd/.03));
    const fr=Math.max(0,Math.min(1,(c[2]-p[2])/.07)); // 前頭部ほど1
    const sx=Math.sign(p[0]-c[0])||1;
    f[2]+=fr*4*Math.max(0,opt.front);f[0]+=fr*sx*.85*Math.max(0,opt.front)*Math.min(1,Math.abs(p[0]-c[0])/.01+.3);
    const fn=dot(f,n);f=nrm(f.map((v,k)=>v-n[k]*fn));
    let dx=n[0]*opt.lift+f[0],dy=n[1]*opt.lift+f[1],dz=n[2]*opt.lift+f[2];
    const j=.16;dx+=(rnd(s,3)-.5)*j;dy+=(rnd(s,4)-.5)*j;dz+=(rnd(s,5)-.5)*j;
    const layer=.001+.007*rnd(s,6),ph=rnd(s,7)*6.283,fq=opt.modelScale*(35+35*rnd(s,8)),am=opt.curl*60*seg;
    let x=p[0],y=p[1],z=p[2],o=s*P*4;buf[o]=x;buf[o+1]=y;buf[o+2]=z;
    const g=opt.gravity*28*opt.modelScale*seg;
    // 毛ごとに殻の深さを散らす(外側の層が輪郭を作る)
    const sd0=shell(x,y,z)[0],ride=vol*(.35+.65*Math.sqrt(rnd(s,9)));
    for(let i=1;i<P;i++){
      let m=Math.hypot(dx,dy,dz)||1;dx/=m;dy/=m;dz/=m;
      // 前髪を後ろへ流す間は、引く向きを下から後ろへ寄せる(頭の中央より後ろでは通常の重力)
      const k=opt.front*Math.max(0,Math.min(1,(c[2]+.02-z)/.05));dy-=g*(1-.85*k);dz+=g*k;const a=ph+i*seg*fq*4;dx+=Math.cos(a)*am;dz+=Math.sin(a)*am;
      m=Math.hypot(dx,dy,dz)||1;dx/=m;dy/=m;dz/=m;
      // 基準面+ボリュームの殻へ寄せる。内側なら押し出し(ボリューム)、外側なら引き込む(丸み)
      if(wOut||wIn){const h=shell(x,y,z),arc=i*seg,err=sd0+ride*(1-Math.exp(-arc/.02))-h[0],w=err>0?wOut:wIn;
        if(w){const K=2500,C=100,vn=dx*h[1]+dy*h[2]+dz*h[3];let q=w*(K*err-C*vn)*seg/(1+w*(C*seg+K*seg*seg));
          if(err<0)q=Math.min(0,q);else q=Math.max(0,q); // 抵抗だけの逆向きの力は出さない
          dx+=h[1]*q;dy+=h[2]*q;dz+=h[3]*q;m=Math.hypot(dx,dy,dz)||1;dx/=m;dy/=m;dz/=m}}
      const lim=layer*Math.min(1,i*seg/.02)+.0004;
      for(let it=0;it<3;it++){const h=collide(x+dx*seg,y+dy*seg,z+dz*seg);if(!h||h[0]>=lim)break;
        const u=lim-h[0];dx=dx*seg+h[1]*u;dy=dy*seg+h[2]*u;dz=dz*seg+h[3]*u;m=Math.hypot(dx,dy,dz)||1;dx/=m;dy/=m;dz/=m}
      x+=dx*seg;y+=dy*seg;z+=dz*seg;o+=4;buf[o]=x;buf[o+1]=y;buf[o+2]=z;
    }
  }
  return{buf,len,N,P};
}

// 髪の密度ボクセルを光源方向にたどり、自己陰影を buf の w に書く
export function bakeShadow({buf,N,P},light){
  const C=.005,lo=[1/0,1/0,1/0],hi=[-1/0,-1/0,-1/0];
  for(let i=0;i<buf.length;i+=4)for(let k=0;k<3;k++){const v=buf[i+k];if(v<lo[k])lo[k]=v;if(v>hi[k])hi[k]=v}
  const D=lo.map((v,k)=>Math.ceil((hi[k]-v)/C)+1),g=new Float32Array(D[0]*D[1]*D[2]);
  const at=(x,y,z)=>{const a=(x-lo[0])/C|0,b=(y-lo[1])/C|0,c=(z-lo[2])/C|0;return x<lo[0]||y<lo[1]||z<lo[2]||a>=D[0]||b>=D[1]||c>=D[2]?-1:a+D[0]*(b+D[1]*c)};
  for(let i=0;i<buf.length;i+=4)g[at(buf[i],buf[i+1],buf[i+2])]++;
  const k=1800/(N*P); // 本数によらず見た目の濃さを揃える
  for(let i=0;i<buf.length;i+=4){let s=0;for(let q=1.2;q<9;q++){const c=at(buf[i]+light[0]*C*q,buf[i+1]+light[1]*C*q,buf[i+2]+light[2]*C*q);if(c<0)break;s+=g[c]}buf[i+3]=Math.exp(-s*k)}
}

export function strandLengthCm({buf,P},s,modelScale){let L=0;for(let i=1;i<P;i++){const a=(s*P+i-1)*4,b=a+4;L+=Math.hypot(buf[b]-buf[a],buf[b+1]-buf[a+1],buf[b+2]-buf[a+2])}return L*100*modelScale}
