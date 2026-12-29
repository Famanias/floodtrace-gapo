// Scene for the river wall mock-up. The walls come from spike/riverWalls.ts, the module the city app will use;
// everything else here (houses, trees, ground, water) only stands in for the city.
import * as T from 'three';
import { createRiverWalls, wallFaceAt, wallSection } from '../../../spike/riverWalls.ts';

const $=i=>document.getElementById(i),cv=$('c');
let seed=7;const R=(a=1,b=0)=>{seed=(seed*16807)%2147483647;return b+(a-b)*(seed/2147483647)};
const ren=new T.WebGLRenderer({canvas:cv,antialias:true});
ren.shadowMap.enabled=true;ren.shadowMap.type=T.PCFSoftShadowMap;ren.shadowMap.autoUpdate=false;
ren.toneMapping=T.ACESFilmicToneMapping;ren.toneMappingExposure=.92;
const sc=new T.Scene(),cam=new T.PerspectiveCamera(42,1,.3,1500);
// ---------- sky and light
const SKY=(()=>{const c=document.createElement('canvas');c.width=4;c.height=256;const g=c.getContext('2d'),l=g.createLinearGradient(0,0,0,256);l.addColorStop(0,'#5f9fc9');l.addColorStop(.46,'#cfe2e8');l.addColorStop(.5,'#c3d3d2');l.addColorStop(.56,'#7d8b80');l.addColorStop(1,'#59635a');g.fillStyle=l;g.fillRect(0,0,4,256);const t=new T.CanvasTexture(c);t.colorSpace=T.SRGBColorSpace;return t})();
{const s=new T.Scene();s.add(new T.Mesh(new T.SphereGeometry(50,32,24),new T.MeshBasicMaterial({map:SKY,side:T.BackSide})));const p=new T.PMREMGenerator(ren);sc.environment=p.fromScene(s,.02).texture}
sc.background=new T.Color('#b9d3df');sc.fog=new T.Fog('#b9d3df',260,620);
sc.add(new T.HemisphereLight('#cfe6f2','#8a7a5c',.55));
const sun=new T.DirectionalLight('#fff0d6',3);sun.position.set(-70,110,95);sun.castShadow=true;sun.shadow.mapSize.set(4096,4096);
Object.assign(sun.shadow.camera,{left:-135,right:135,top:120,bottom:-120,near:10,far:330});sun.shadow.bias=-.0004;sun.shadow.normalBias=.08;sc.add(sun);
// ---------- drawn textures
function tex(w,h,f,rx=1,ry=1,col=true){const c=document.createElement('canvas');c.width=w;c.height=h;f(c.getContext('2d'),w,h);const t=new T.CanvasTexture(c);t.wrapS=t.wrapT=T.RepeatWrapping;t.repeat.set(rx,ry);t.anisotropy=8;if(col)t.colorSpace=T.SRGBColorSpace;return t}
const speck=(g,w,h,n,cols,r0,r1,a)=>{for(let i=0;i<n;i++){g.globalAlpha=R(a);g.fillStyle=cols[R(cols.length)|0];const x=R(w),y=R(h),r=R(r1,r0);for(const dx of[0,-w,w])for(const dy of[0,-h,h])if(x+dx>-r&&x+dx<w+r&&y+dy>-r&&y+dy<h+r){g.beginPath();g.ellipse(x+dx,y+dy,r,r*R(1,.5),R(3),0,7);g.fill()}}g.globalAlpha=1};
const plain=tex(256,256,(g,w,h)=>{g.fillStyle='#b9b6ac';g.fillRect(0,0,w,h);speck(g,w,h,120,['#c9c5b9','#a3a097'],5,30,.18);speck(g,w,h,1200,['#78766f','#dcd8cc'],.5,1.2,.4)});
const grass=tex(512,512,(g,w,h)=>{g.fillStyle='#74803f';g.fillRect(0,0,w,h);speck(g,w,h,240,['#8b8f4c','#5f7236','#96875a'],10,55,.28);speck(g,w,h,7000,['#4f6429','#9aa05a','#66793a'],.6,2,.5)});
const earth=tex(512,512,(g,w,h)=>{g.fillStyle='#8f7a55';g.fillRect(0,0,w,h);speck(g,w,h,260,['#7a6847','#a08c65','#6d7a3c','#7c8544'],10,48,.35);speck(g,w,h,5000,['#5d4f36','#b7a47c'],.6,2,.45)});
const yard=tex(512,512,(g,w,h)=>{g.fillStyle='#b3aa98';g.fillRect(0,0,w,h);speck(g,w,h,200,['#c2baa8','#9d9584','#8d8d62','#a8997c'],12,60,.25);speck(g,w,h,5000,['#7d776a','#d2cbbb'],.5,1.5,.4)});
const road=tex(256,256,(g,w,h)=>{g.fillStyle='#8b8a86';g.fillRect(0,0,w,h);speck(g,w,h,60,['#7b7a77','#989690'],10,40,.25);speck(g,w,h,3000,['#5e5d5a','#b5b3ad'],.5,1.2,.4)});
const iron=tex(128,64,(g,w,h)=>{for(let x=0;x<w;x++){const s=205+40*Math.sin(x/w*Math.PI*16);g.fillStyle=`rgb(${s},${s},${s})`;g.fillRect(x,0,1,h)}g.globalAlpha=.25;speck(g,w,h,14,['#7b4a2c','#8b8378'],3,16,.3)});
const wave=(()=>{const S=256,H=new Float32Array(S*S),w=[];for(let i=0;i<34;i++){const a=R(6.283),f=R(15,2);w.push([Math.round(Math.cos(a)*f),Math.round(Math.sin(a)*f),R(6.283),1/f])}
 for(let y=0;y<S;y++)for(let x=0;x<S;x++){let s=0;for(const q of w)s+=Math.sin((q[0]*x+q[1]*y)/S*6.2832+q[2])*q[3];H[y*S+x]=s}
 return tex(S,S,g=>{const d=g.createImageData(S,S);for(let y=0;y<S;y++)for(let x=0;x<S;x++){const o=(y*S+x)*4,a=H[y*S+(x+1)%S]-H[y*S+(x+S-1)%S],b=H[((y+1)%S)*S+x]-H[((y+S-1)%S)*S+x];d.data[o]=128-a*150;d.data[o+1]=128-b*150;d.data[o+2]=235;d.data[o+3]=255}g.putImageData(d,0,0)},1,1,false)})();
// ---------- river line: middle of the mapped river, in metres (east, north)
const line=new T.CatmullRomCurve3([[-96,-7.5],[-70,-6],[-40,-2],[-14,5],[10,22],[36,54],[58,88],[73,122]].map(p=>new T.Vector3(p[0]-2,0,-(p[1]-34))),false,'centripetal');
line.arcLengthDivisions=600;const L=line.getLength(),W=16.5;
const at=s=>{const u=Math.min(1,Math.max(0,s/L)),p=line.getPointAt(u),t=line.getTangentAt(u);return{p,n:new T.Vector3(t.z,0,-t.x),t}};
const P=(s,d,y=0)=>{const f=at(s);return f.p.clone().addScaledVector(f.n,d).setY(y)};
const yaw=s=>{const t=at(s).t;return Math.atan2(-t.z,t.x)};
// push a cross-section [distance from middle, height, shade] along the river
function sweep(prof,mat,{s0=0,s1=L,step=2,uv=4,fit=0,sh=true,par}={}){
 const n=Math.max(1,Math.round((s1-s0)/step)),m=prof.length,pos=[],U=[],col=[],idx=[],len=[0];
 for(let j=1;j<m;j++)len.push(len[j-1]+Math.hypot(prof[j][0]-prof[j-1][0],prof[j][1]-prof[j-1][1]));
 // each face gets its own corners, so edges stay crisp
 for(let j=0;j<m-1;j++)for(let i=0;i<=n;i++){const s=s0+(s1-s0)*i/n,f=at(s);for(const k of[j,j+1]){const q=prof[k];pos.push(f.p.x+f.n.x*q[0],q[1],f.p.z+f.n.z*q[0]);U.push(s/uv,fit?(q[1]-fit[0])/(fit[1]-fit[0]):len[k]/uv);const c=q[2]??1;col.push(c,c,c*.98)}}
 for(let j=0;j<m-1;j++)for(let i=0;i<n;i++){const a=(j*(n+1)+i)*2;idx.push(a,a+2,a+1,a+1,a+2,a+3)}
 const g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute(pos,3));g.setAttribute('uv',new T.Float32BufferAttribute(U,2));g.setAttribute('color',new T.Float32BufferAttribute(col,3));g.setIndex(idx);g.computeVertexNormals();
 const o=new T.Mesh(g,mat);o.castShadow=o.receiveShadow=sh;par.add(o);return o}
const M=(o)=>new T.MeshStandardMaterial({roughness:.95,side:T.DoubleSide,vertexColors:true,envMapIntensity:.6,...o});
const mPlain=M({map:plain}),mGrass=M({map:grass}),mEarth=M({map:earth}),mYard=M({map:yard}),mRoad=M({map:road}),mMud=M({color:'#6b6048',map:earth}),mCut=M({color:'#7b6448',vertexColors:false});
const S=(o)=>new T.MeshStandardMaterial({roughness:.85,envMapIntensity:.6,...o});
const land=new T.Group(),bare=new T.Group(),wall=new T.Group();sc.add(land,bare,wall);
const FLOOR=-4.6,OUT=64;
// ---------- ground on both sides
sweep([[-24,FLOOR],[24,FLOOR]],mMud,{par:land,uv:9});
sweep([[24,0],[36,0],[OUT,0]],mYard,{par:land,uv:14});sweep([[-OUT,0],[-24,0]],mYard,{par:land,uv:14});
sweep([[-49,.06],[-42,.06]],mRoad,{par:land,uv:7});sweep([[43,.06],[50,.06]],mRoad,{par:land,uv:7});
for(const d of[-50.6,-41.9,41.4,50.1])sweep([[d,0],[d,.2],[d+1.5,.2],[d+1.5,0]],mPlain,{par:land,uv:3});
for(const d of[-OUT,OUT])sweep([[d,0],[d,-9]],mCut,{par:land});sweep([[-OUT,-9],[OUT,-9]],mCut,{par:land});
// cut faces at the two ends of the model
function cut(s,prof,mat,par){const sh=new T.Shape(prof.map(p=>new T.Vector2(p[0],p[1])));const g=new T.ShapeGeometry(sh),q=g.attributes.position,f=at(s);for(let i=0;i<q.count;i++){const d=q.getX(i),y=q.getY(i);q.setXYZ(i,f.p.x+f.n.x*d+f.t.x*(s?.02:-.02),y,f.p.z+f.n.z*d+f.t.z*(s?.02:-.02))}g.computeVertexNormals();const o=new T.Mesh(g,mat);par.add(o);return o}
const mSoil=S({color:'#86694a',side:T.DoubleSide}),mWall=S({color:'#c9c6bc',side:T.DoubleSide});
for(const s of[0,L]){cut(s,[[-OUT,0],[-20.5,0],[-17.5,-3.2],[-15,FLOOR],[15,FLOOR],[17.5,-3.2],[22,0],[OUT,0],[OUT,-9],[-OUT,-9]],mSoil,bare);
 const A=(s?wallSection('slabs',0,-4.2):wallSection('stone',0,-4.2)).map(([d,y])=>[(s?22:20.4)+d,y]),B=wallSection('concrete',0,-4.2).map(([d,y])=>[-16.8-d,y]);
 cut(s,[[-OUT,0],[-17,0],[-17.6,-5.2],[-15.5,-5.2],[-15.5,FLOOR],[15.7,FLOOR],[15.7,-5.2],[17.3,-5.2],[21.4,-.6],[21.4,0],[OUT,0],[OUT,-9],[-OUT,-9]],mSoil,wall);
 cut(s,A,mWall,wall);cut(s,B,mWall,wall)}
// ---------- WITHOUT walls: loose earth and grass
sweep([[15,FLOOR,.6],[17.5,-3.2,.8],[19.5,-1.4,1],[22,0,1],[24,0,1]],mEarth,{par:bare,uv:9});
sweep([[-24,0,1],[-20.5,0,1],[-19,-1.4,1],[-17.5,-3.2,.8],[-15,FLOOR,.6]],mEarth,{par:bare,uv:9});
// ---------- WITH walls: the runs are handed over just as the city will hand over its own banks
const BED=-4.2,SL=22,S1=L*.36,BR=L*.76;
const run=(d,s0,s1)=>{const a=[],n=Math.ceil(Math.abs(s1-s0)/2);for(let i=0;i<=n;i++){const p=P(s0+(s1-s0)*i/n,d);a.push([p.x,p.z])}return a};
wall.add(createRiverWalls([
 {kind:'stone',line:run(20.4,0,S1),top:0,bed:BED,guard:'blocks',path:2.85},
 {kind:'slabs',line:run(SL,S1,L),top:0,bed:BED,path:1.65,steps:[L*.2],outlets:[L*.1]},
 {kind:'concrete',line:run(-16.8,L,0),top:0,bed:BED,outlets:[.12,.37,.6,.84].map(f=>f*L)},
]));
sweep([[-24,0],[-16.6,0]],mYard,{par:wall,uv:14});
const cPost=S({color:'#c5c2b7',map:plain}),cyl=(r,h,n=10)=>new T.CylinderGeometry(r,r,h,n);
function many(g,m,list,par,sh=true){const o=new T.InstancedMesh(g,m,list.length),q=new T.Object3D();list.forEach((a,i)=>{q.position.copy(a.p);q.rotation.set(a.rx||0,a.r||0,a.rz||0,'YXZ');q.scale.set(...(a.k||[1,1,1]));q.updateMatrix();o.setMatrixAt(i,q.matrix);if(a.c)o.setColorAt(i,new T.Color(a.c))});o.castShadow=sh;o.receiveShadow=true;par.add(o);return o}
// close the end of the slabs where the stone begins
{const f=y=>[SL+wallFaceAt('slabs',y,0,BED),y];cut(S1,[f(BED),f(-2.11),f(-2.09),[SL,.05],[SL+.4,.05],[SL+.4,-5],[16,-5]],mWall,wall)}
// lamp posts on the riverside path
{const a=[],h=[];for(let s=S1+8;s<L;s+=19){a.push({p:P(s,23.4,2.1)});h.push({p:P(s,23.4,4.4)})}const bl=S({color:'#20262a',roughness:.5});many(cyl(.06,4.1),bl,a,wall);many(new T.CylinderGeometry(.2,.12,.42,6),S({color:'#f7efd9',emissive:'#fff1c9',emissiveIntensity:.25}),h,wall);many(new T.ConeGeometry(.28,.24,6),bl,h.map(q=>({p:q.p.clone().setY(4.72)})),wall)}
// silt and grass at the foot of the walls
const blade=S({color:'#6d8a35',side:T.DoubleSide,roughness:1}),tuft=(()=>{const v=[];for(let i=0;i<9;i++){const a=R(6.28),r=R(.28,.05),h=R(.8,.35),w=.05,x=Math.cos(a)*r,z=Math.sin(a)*r;v.push(x-w,0,z,x+w,0,z+w,x*2.2,h,z*2.2)}const g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute(v,3));g.computeVertexNormals();return g})();
{const a=[],b=[];for(let i=0;i<420;i++){const s=R(L);if(s>S1&&Math.abs(s-BR)>4&&Math.sin(s*.17)>-.2)a.push({p:P(s,18.65+R(1.2),-2.1),r:R(6),k:[1,R(1,.5),1]})}many(tuft,blade,a,wall,false);
 for(let i=0;i<900;i++){const e=R(),sd=R()<.5?1:-1,s=R(L);b.push({p:P(s,sd*(sd>0?18+e*4.4:17.8+e*2.8),sd>0?(e<.4?-2.8+e*3.6:-1.36+(e-.4)*2.2):(e<.4?-2.9+e*3.6:-1.4+(e-.4)*2.3)),r:R(6),k:[1.5,R(1.7,.6),1.5],c:['#7d9440','#a19a55','#5d7a31'][R(3)|0]})}many(tuft,S({side:T.DoubleSide,roughness:1}),b,bare,false)}
// ---------- bridge
{const s=L*.76,g=new T.Group();g.position.copy(P(s,0));g.rotation.y=yaw(s);const bx=(w,h,d,x,y,z,m=cPost)=>{const o=new T.Mesh(new T.BoxGeometry(w,h,d),m);o.position.set(x,y,z);o.castShadow=o.receiveShadow=true;g.add(o)};
 bx(8,.7,46,0,.25,0);bx(6.4,.06,86,0,.64,0,S({map:road}));bx(6.4,.55,20,0,.36,33);bx(6.4,.55,20,0,.36,-33);for(const x of[-3.8,3.8]){bx(.25,.3,46,x,1.5,0);bx(.3,.35,46,x,.75,0);for(let z=-22.5;z<=22.5;z+=2.5)bx(.28,.9,.35,x,1.1,z)}for(const z of[-6.5,6.5]){bx(7,.7,1.2,0,-.4,z);for(const x of[-2.4,2.4])bx(.9,5,.9,x,-2.8,z)}land.add(g)}
// ---------- houses
const wallc=['#d9d3c2','#7fb0a6','#c9a24b','#b8c6cf','#d2a092','#9aa9a0','#e4ddcf','#86a7c4','#c5c1b6'],roofc=['#a5432f','#9c6a4f','#b9bcba','#4f7f9c','#8c3d33','#a7a59b','#4d7a63'];
const face=wallc.map(c=>tex(256,256,(g,w,h)=>{g.fillStyle=c;g.fillRect(0,0,w,h);speck(g,w,h,40,['#fff','#6a655a'],8,40,.08);for(let j=0;j<2;j++){for(let i=0;i<2;i++){const x=30+i*118,y=34+j*128;g.fillStyle='#efece2';g.fillRect(x-5,y-5,88,66);g.fillStyle='#34444c';g.fillRect(x,y,78,56);g.fillStyle='#5b737d';g.fillRect(x,y,78,18);g.fillStyle='#e8e4d8';g.fillRect(x+37,y,4,56);g.fillStyle='rgba(30,30,28,.8)';for(let k=8;k<78;k+=10)g.fillRect(x+k,y,1.5,56);g.fillStyle='rgba(60,55,45,.22)';g.fillRect(x,y+62,78,14)}}g.fillStyle='rgba(60,55,45,.35)';g.fillRect(0,h-8,w,8);g.fillRect(0,h/2-3,w,3)}));
const fm=face.map(t=>S({map:t})),rm=roofc.map(c=>S({color:c,map:iron,side:T.DoubleSide,roughness:.7}));
const gable=(w,d,h)=>{const a=w/2+.5,b=d/2+.5,g=new T.BufferGeometry(),v=[[-a,0,b],[a,0,b],[a,h,0],[-a,h,0],[a,0,-b],[-a,0,-b]],p=[],u=[];for(const [f,uvs] of[[[0,1,2,0,2,3],[0,0,w/3,0,w/3,1,0,0,w/3,1,0,1]],[[4,5,3,4,3,2],[0,0,w/3,0,w/3,1,0,0,w/3,1,0,1]],[[1,4,2],[0,0,0,0,0,0]],[[5,0,3],[0,0,0,0,0,0]]]){f.forEach(i=>p.push(...v[i]));u.push(...uvs)}g.setAttribute('position',new T.Float32BufferAttribute(p,3));g.setAttribute('uv',new T.Float32BufferAttribute(u,2));g.computeVertexNormals();return g};
function house(s,d,w,dp,fl){const g=new T.Group(),h=fl*2.9;g.position.copy(P(s,d));g.rotation.y=yaw(s)+(R()<.5?Math.PI:0)+R(.05,-.05);const G=new T.BoxGeometry(w,h,dp),u=G.attributes.uv;for(let i=0;i<u.count;i++){const sd=(i>>2)<2;u.setXY(i,u.getX(i)*Math.max(1,Math.round((sd?dp:w)/6)),u.getY(i)*fl/2+(fl%2?.5:0))}
 const b=new T.Mesh(G,fm[R(fm.length)|0]);b.position.y=h/2;b.castShadow=b.receiveShadow=true;g.add(b);
 if(R()<.76){const r=new T.Mesh(gable(w,dp,R(2,1.1)),rm[R(rm.length)|0]);r.position.y=h-.02;r.castShadow=r.receiveShadow=true;g.add(r)}
 else{for(const[a,c,x,z]of[[w,.2,0,dp/2],[w,.2,0,-dp/2],[.2,dp,w/2,0],[.2,dp,-w/2,0]]){const q=new T.Mesh(new T.BoxGeometry(a+.1,.8,c+.1),cPost);q.position.set(x,h+.3,z);q.castShadow=true;g.add(q)}const t=new T.Mesh(cyl(.6,1.3,14),S({color:'#2f6fa8',roughness:.5}));t.position.set(w*.2,h+.8,0);t.castShadow=true;g.add(t);const top=new T.Mesh(new T.BoxGeometry(w,.1,dp),cPost);top.position.y=h+.05;g.add(top)}
 if(R()<.5){const a=new T.Mesh(new T.BoxGeometry(w*.7,.08,1.6),rm[R(rm.length)|0]);a.position.set(0,2.6,dp/2+.7);a.rotation.x=.18;a.castShadow=true;g.add(a)}land.add(g)}
for(const[d,lo,hi]of[[-26.5,8.5,12],[-36,7,9.5],[-56.5,8,11],[30,8,11],[56.5,8,11]]){let s=5;while(s<L-5){const w=R(hi,lo);s+=w/2;if(s+w/2<L-1&&Math.abs(s-BR)>w/2+5.2&&(d!==30||s<S1*1.35||R()<.62))house(s,d+R(.5,-.5),w-1.1,d===-36?6.6:R(8.6,7),R()<.12?3:R()<.66?2:1);s+=w/2+R(1.4,.1)}}
// ---------- trees
const leaf=S({roughness:1}),bark=S({color:'#6d5a44'}),blob=(()=>{const g=new T.IcosahedronGeometry(1,3),p=g.attributes.position;for(let i=0;i<p.count;i++){const x=p.getX(i),y=p.getY(i),z=p.getZ(i),k=1+.13*Math.sin(x*7+y*5)+.12*Math.sin(z*8-y*6+1)+.07*Math.sin(x*17+z*13);p.setXYZ(i,x*k,y*k*.82,z*k)}g.deleteAttribute('normal');g.setAttribute('normal',p.clone());return g})();
const tr=[],bl=[],pt=[],fr=[],tree=(s,d,k)=>{if(Math.abs(s-BR)<7)return;const p=P(s,d);tr.push({p:p.clone().setY(1.6*k),k:[k,k,k]});for(let i=0;i<7;i++){const a=i/6*6.28+R(.6),r=i?1.7*k:0;bl.push({p:p.clone().add(new T.Vector3(Math.cos(a)*r,(i?3.7+R(.8):5)*k,Math.sin(a)*r)),r:R(6),k:[1.6*k,1.35*k,1.6*k],c:['#4c7a2c','#5c8b34','#3f6b28','#6b9440'][R(4)|0]})}};
const palm=(s,d)=>{if(Math.abs(s-BR)<7)return;const p=P(s,d),h=R(9,6.5);pt.push({p:p.clone().setY(h/2),k:[1,h,1]});for(let i=0;i<13;i++)fr.push({p:p.clone().setY(h),r:i*.483+R(.2),k:[1,1,1],c:['#5f8a35','#76993f','#4d7a2f'][i%3]})};
for(const s of[14,58,96,104,121,140,176])tree(s+R(4),36.6,R(1.15,.8));for(const s of[84,112,132,168])palm(s,26.2);for(const s of[22,70,118,190])palm(s,-31.6);for(const s of[33,88,136,172])tree(s,-52.4,R(.85,.65));for(const s of[20,64,108,150])tree(s,61.5,R(.9,.7));
const mm=(g,m,l)=>many(g,m,l,land);mm(new T.CylinderGeometry(.16,.28,3.4,8),bark,tr);mm(blob,leaf,bl);mm(new T.CylinderGeometry(.13,.2,1,8),S({color:'#8b7a62'}),pt);
{const v=[],n=7,c=t=>[Math.cos(.55)*t*3.4,1.5*t-2.7*t*t],W2=t=>.42*Math.sin(Math.PI*Math.min(1,t*.86+.1));for(let i=0;i<n;i++){const a=i/n,b=(i+1)/n,[x0,y0]=c(a),[x1,y1]=c(b);for(const z of[1,-1]){const e=W2(a)*z,f=W2(b)*z;v.push(x0,y0,0,x1,y1,0,x1,y1-.22,f,x0,y0,0,x1,y1-.22,f,x0,y0-.22,e)}}const g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute(v,3));g.computeVertexNormals();mm(g,S({side:T.DoubleSide,roughness:.9}),fr)}
// a few vehicles for scale
{const g=(s,d,c,w,h)=>{const o=new T.Group();o.position.copy(P(s,d,.1));o.rotation.y=yaw(s);const a=new T.Mesh(new T.BoxGeometry(w,h*.5,1.8),S({color:c,roughness:.4}));a.position.y=h*.45;const b=new T.Mesh(new T.BoxGeometry(w*.66,h*.45,1.6),S({color:'#26323a',roughness:.2}));b.position.set(-w*.06,h*.88,0);const t=new T.Mesh(new T.BoxGeometry(w*.62,.1,1.6),S({color:c}));t.position.set(-w*.06,h*1.12,0);for(const m of[a,b,t]){m.castShadow=true;o.add(m)}for(const x of[-w*.32,w*.32])for(const z of[-.85,.85]){const q=new T.Mesh(cyl(.33,.22,14),S({color:'#1b1b1b'}));q.rotation.x=Math.PI/2;q.position.set(x,.3,z);o.add(q)}land.add(o)};
 [[24,-44,'#c8372d',4.2],[60,-47,'#e8e6df',4.4],[97,-44,'#2f62a8',6.2],[150,-47,'#d8a62b',2.8],[178,-44,'#9ca3a6',4.3],[40,45,'#e8e6df',4.2],[92,48,'#c8372d',2.8],[130,45,'#3c7a56',6.4]].forEach(a=>g(a[0],a[1],a[2],a[3],1.5+(a[3]>6?.9:0)))}
// ---------- water
const mW=new T.MeshStandardMaterial({color:'#3f5648',roughness:.1,metalness:0,normalMap:wave,normalScale:new T.Vector2(.32,.32),transparent:true,opacity:.93,envMapIntensity:1.15,side:T.DoubleSide});
const water=new T.Group();sc.add(water);
const surf=[bare,wall].map((_,k)=>{const g=new T.Group();water.add(g);const e=k?[-16.55,21.7]:[-21.5,23];sweep([[e[1],0],[e[0],0]],mW,{par:g,uv:15,sh:false}).receiveShadow=true;return g});
const mE=new T.MeshStandardMaterial({color:'#4d6a5c',transparent:true,opacity:.85,side:T.DoubleSide,roughness:.4});let ends=[];
// ---------- labels
const tags=[[P(L*.3,-16.6,1.1),'Upright concrete wall, about 4 m',1],[P(L*.55,21,-.9),'Sloped concrete slabs with a ledge',1],[P(L*.22,18.6,-1.6),'River stones set in mortar',1],[P(S1*.3,20.65,2.3),'Hollow-block wall on top',1],[P(L*.4,-16.4,-1.2),'Street drain outlet',1],[P(L*.5,20,-1),'Bare earth bank',0],[P(L*.32,-19,-1),'Bare earth bank',0]].map(([p,t,m])=>{const e=document.createElement('div');e.className='tag';e.textContent=t;$('tags').append(e);return{p,e,m}});
// ---------- camera
const mid=P(L*.5,0),V={wide:{t:P(L*.47,0,-3),y:-1.02,x:.62,r:122},water:{t:P(L*.5,0,-1),y:-1.3,x:.075,r:58},slab:{t:P(L*.52,19.5,-1.2),y:-.2,x:.3,r:27},stone:{t:P(L*.24,18.6,-1),y:-.55,x:.25,r:25},conc:{t:P(L*.4,-16.5,-1.3),y:2.75,x:.2,r:26}};
let c={...V.wide,t:V.wide.t.clone()},goal=null;const still=matchMedia('(prefers-reduced-motion: reduce)').matches;
const view=k=>{const v=V[k],r=v.r*(innerWidth<innerHeight?(k==='wide'?1.55:1.25):1);let y=v.y;while(y-c.y>Math.PI)y-=2*Math.PI;while(y-c.y<-Math.PI)y+=2*Math.PI;goal={t:v.t.clone(),y,x:v.x,r};if(still){c=goal;goal=null}};
const place=()=>{c.x=Math.min(1.5,Math.max(.03,c.x));c.r=Math.min(260,Math.max(9,c.r));const h=Math.cos(c.x)*c.r;cam.position.set(c.t.x+Math.sin(c.y)*h,c.t.y+Math.sin(c.x)*c.r,c.t.z+Math.cos(c.y)*h);const lo=(+$('lvl').value)+.7;if(cam.position.y<lo)cam.position.y=lo;cam.lookAt(c.t)};
const pts=new Map();let pinch=0,pm;
cv.addEventListener('pointerdown',e=>{cv.setPointerCapture(e.pointerId);pts.set(e.pointerId,[e.clientX,e.clientY]);goal=null;pinch=0});
const pan=(dx,dy)=>{const k=c.r*.0012,s=Math.sin(c.y),q=Math.cos(c.y);c.t.x-=(dx*q+dy*s)*k;c.t.z-=(-dx*s+dy*q)*k;c.t.x=Math.max(-110,Math.min(110,c.t.x));c.t.z=Math.max(-110,Math.min(110,c.t.z))};
cv.addEventListener('pointermove',e=>{const o=pts.get(e.pointerId);if(!o)return;const dx=e.clientX-o[0],dy=e.clientY-o[1];pts.set(e.pointerId,[e.clientX,e.clientY]);if(pts.size===1){if(e.buttons&2||e.shiftKey)pan(dx,dy);else{c.y-=dx*.005;c.x+=dy*.004}}else if(pts.size===2){const[a,b]=[...pts.values()],d=Math.hypot(a[0]-b[0],a[1]-b[1]);if(pinch)c.r*=pinch/d;pinch=d;pan(dx/2,dy/2)}});
for(const k of['pointerup','pointercancel'])cv.addEventListener(k,e=>{pts.delete(e.pointerId);pinch=0});
cv.addEventListener('contextmenu',e=>e.preventDefault());cv.addEventListener('wheel',e=>{e.preventDefault();goal=null;c.r*=Math.exp(e.deltaY*.001)},{passive:false});
cv.addEventListener('keydown',e=>{const k={ArrowLeft:[.08,0],ArrowRight:[-.08,0],ArrowUp:[0,.05],ArrowDown:[0,-.05]}[e.key];if(k){goal=null;c.y+=k[0];c.x+=k[1];e.preventDefault()}if(e.key==='+'||e.key==='=')c.r*=.9;if(e.key==='-')c.r*=1.1});
// ---------- controls
let on=1,show=true;
const level=()=>{const y=+$('lvl').value;water.position.y=y;ends.forEach(o=>{sc.remove(o);o.geometry.dispose()});const prof=s=>on?[[-16.5,y],[-16.5,FLOOR],[W,FLOOR],[(s?SL:20.4)+wallFaceAt(s?'slabs':'stone',y,0,BED),y]]:[[y>-1.4?-19-(y+1.4)*1.07:-17.5-(y+3.2)*.83,y],[-17.5,Math.min(y,-3.2)],[-15,FLOOR],[15,FLOOR],[17.5,Math.min(y,-3.2)],[y>-1.4?19.5+(y+1.4)*1.78:17.5+(y+3.2)*1.11,y]];ends=[0,L].map(s=>cut(s,prof(s),mE,sc))};
const mode=m=>{on=m;bare.visible=!m;wall.visible=!!m;surf[0].visible=!m;surf[1].visible=!!m;for(const b of $('mode').children)b.setAttribute('aria-pressed',+b.dataset.m===m);ren.shadowMap.needsUpdate=true;level()};
$('mode').onclick=e=>{const b=e.target.closest('button');if(b)mode(+b.dataset.m)};
$('views').onclick=e=>{const b=e.target.closest('button');if(b)view(b.dataset.v)};
$('lvl').addEventListener('input',level);$('lab').onclick=()=>{show=!show;$('lab').setAttribute('aria-pressed',show)};
const size=()=>{const w=innerWidth,h=innerHeight;ren.setPixelRatio(Math.min(2,devicePixelRatio||1));ren.setSize(w,h,false);cam.aspect=w/h;cam.fov=w<h?52:42;cam.updateProjectionMatrix()};
addEventListener('resize',size);size();mode(1);view('wide');c=goal;goal=null;
const v=new T.Vector3();let last=0;
ren.setAnimationLoop(t=>{const dt=Math.min(.05,(t-last)/1000);last=t;
 if(goal){const k=1-Math.exp(-dt*5);c.t.lerp(goal.t,k);for(const q of['y','x','r'])c[q]+=(goal[q]-c[q])*k;if(Math.abs(goal.r-c.r)<.05&&Math.abs(goal.y-c.y)<.002)goal=null}
 if(!still)wave.offset.set(-t*.000012,t*.000006);place();ren.render(sc,cam);
 const w=innerWidth,h=innerHeight,used=[];for(const g of tags){v.copy(g.p).project(cam);const x=(v.x+1)/2*w,y=(1-v.y)/2*h,bw=g.e.offsetWidth||150,bh=g.e.offsetHeight||26;let ok=show&&g.m===on&&v.z<1&&x>bw/2&&x<w-bw/2&&y>120&&y<h-(w<700?190:90);const X0=x-bw/2,Y0=y-bh-16;if(ok&&used.some(q=>X0<q[2]+4&&X0+bw>q[0]-4&&Y0<q[3]+4&&Y0+bh>q[1]-4))ok=false;if(ok)used.push([X0,Y0,X0+bw,Y0+bh]);g.e.style.visibility=ok?'visible':'hidden';g.e.style.transform=`translate(${X0}px,${Y0}px)`}});
// used by the screenshot check
window.__v=k=>{view(k);if(goal){c=goal;goal=null}};
