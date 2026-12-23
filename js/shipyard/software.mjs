// Orthographic renderer for browsers without WebGL2. Reuses the same mesh and camera.
export function prepare(key,vert,idx,groups,maps) {
  const textures=maps.map(image=>{
    const canvas=document.createElement('canvas');
    const c=canvas.getContext('2d',{willReadFrequently:true});
    const levels=[];
    for(let j=0;j<7;j++){
      const w=canvas.width=Math.max(1,image.naturalWidth>>j);
      const h=canvas.height=Math.max(1,image.naturalHeight>>j);
      c.imageSmoothingQuality='high';
      c.drawImage(image,0,0,w,h);
      levels.push({w,h,data:c.getImageData(0,0,w,h).data});
      if(w===1&&h===1)break;
    }
    return levels;
  });
  return {key,vert,idx,groups,textures,normal:new Int8Array(vert.buffer),uv:new Float32Array(vert.buffer),screen:new Float32Array(vert.length)};
}
const curve=new Uint8ClampedArray(4096);
for(let i=0;i<curve.length;i++){
  const c=i/1100;
  curve[i]=255*Math.pow((c*(2.51*c+.03))/(c*(2.43*c+.59)+.14),1/2.2);
}
const power=Float32Array.from({length:256},(_,i)=>Math.pow(i/255,2.2));
const frac=x=>x-Math.floor(x);
const sample=(t,u,v)=>4*(Math.floor(frac(u)*t.w)+Math.floor(frac(-v)*t.h)*t.w);
export function paint(canvas,view,{R,px,dx,dy,w,h},clay){
  const {vert,idx,normal,groups,uv,textures,screen:S}=view;
  const ctx=canvas.getContext('2d');
  if(view.im?.width!==w || view.im?.height!==h){
    view.im=ctx.createImageData(w,h);
    view.z=new Float32Array(w*h);
  }
  const zbuf=view.z, result=view.im.data;
  zbuf.fill(-2);result.fill(0);
  for(let i=0;i<vert.length;i+=10){
    const x=vert[i+4]/32767,y=vert[i+5]/32767,z=vert[i+6]/32767;
    S[i]=((x*R[0]+y*R[3])*px+(1+dx)*w)/2;
    S[i+1]=((1-dy)*h-(x*R[1]+y*R[4]+z*R[7])*px)/2;
    S[i+2]=x*R[2]+y*R[5]+z*R[8];
    S[i+3]=uv[i/2]; S[i+4]=uv[i/2+1];
    let a=normal[2*i+16]/127,b=normal[2*i+17]/127,c=normal[2*i+18]/127;
    const d=a*R[2]+b*R[5]+c*R[8], sign=d<0?-1:1;
    const nx=sign*(a*R[0]+b*R[3]),ny=sign*(a*R[1]+b*R[4]+c*R[7]),nz=Math.abs(d);
    const key=Math.max(0,-.505*nx+.758*ny+.412*nz),rim=Math.max(0,.64*nx+.58*ny-.52*nz);
    const fill=Math.max(0,.88*nx+.126*ny+.45*nz),base=Math.max(0,-.106*nx-.985*ny+.117*nz);
    const edge=Math.pow(Math.max(0,.65*nx+.587*ny+.485*nz),25);
    const spec=Math.pow(Math.max(0,-.30*nx+.45*ny+.84*nz),27);
    const ao=(.37+.63*vert[i+7]/32767)*670;
    const sky=.85+.28*ny;
    S[i+5]=ao*(.17*sky+1.43*key+.54*rim+.26*fill+.1*base);
    S[i+6]=ao*(.24*sky+1.19*key+.91*rim+.39*fill+.14*base);
    S[i+7]=ao*(.35*sky+.89*key+1.72*rim+.61*fill+.26*base);
    S[i+8]=ao*(spec*.16+edge*.2+.065*Math.pow(1-nz,3));
  }
  for(const g of groups){
    const maps=textures[g.base],lights=textures[g.light];
    const tint=g.color.map(x=>.2+.8*x);
    for(let n=g.start;n<g.start+g.count;n+=3){
      const A=idx[n]*10,B=idx[n+1]*10,C=idx[n+2]*10;
      const ax=S[A],ay=S[A+1],bx=S[B],by=S[B+1],cx=S[C],cy=S[C+1];
      const det=(by-cy)*(ax-cx)+(cx-bx)*(ay-cy);
      if(Math.abs(det)<.001) continue;
      const uvArea=Math.abs((S[A+3]-S[C+3])*(S[B+4]-S[C+4])-(S[B+3]-S[C+3])*(S[A+4]-S[C+4]));
      const mip=Math.max(0,Math.round(.5*Math.log2(uvArea*maps[0].w*maps[0].h/Math.abs(det))+.18));
      const t=maps[Math.min(maps.length-1,mip)],l=lights?.[Math.min(lights.length-1,mip)];
      const x0=Math.max(0,Math.floor(Math.min(ax,bx,cx))), x1=Math.min(w-1,Math.ceil(Math.max(ax,bx,cx)));
      const y0=Math.max(0,Math.floor(Math.min(ay,by,cy))), y1=Math.min(h-1,Math.ceil(Math.max(ay,by,cy)));
      for(let y=y0;y<=y1;y++) for(let x=x0;x<=x1;x++){
        const a=((by-cy)*(x+.5-cx)+(cx-bx)*(y+.5-cy))/det;
        if(a<0)continue;
        const b=((cy-ay)*(x+.5-cx)+(ax-cx)*(y+.5-cy))/det;
        if(b<0)continue;
        const c=1-b-a;if(c<0)continue;
        const depth=a*S[A+2]+b*S[B+2]+c*S[C+2],i=y*w+x;
        if(depth<zbuf[i])continue;
        const u=a*S[A+3]+b*S[B+3]+c*S[C+3],v=a*S[A+4]+b*S[B+4]+c*S[C+4];
        const p=sample(t,u,v),q=l?sample(l,u,v):0;
        const alpha=!clay && g.opacity<1?g.opacity*t.data[p+3]/255:1;
        if(alpha===1)zbuf[i]=depth;
        const shine=a*S[A+8]+b*S[B+8]+c*S[C+8];
        for(let j=0;j<3;j++){
          const albedo=clay ? .27+j*.065 : power[t.data[p+j]]*tint[j];
          const illum=a*S[A+5+j]+b*S[B+5+j]+c*S[C+5+j];
          const value=albedo*illum+shine+(!clay?(l?power[l.data[q+j]]*1050:g.emission*albedo*500):0);
          const k=4*i+j;
          result[k]=curve[Math.min(4095,value|0)]*alpha+result[k]*(1-alpha);
        }
        result[i*4+3]=Math.max(result[i*4+3],alpha*255);
      }
    }
  }
  ctx.putImageData(view.im,0,0);
}
