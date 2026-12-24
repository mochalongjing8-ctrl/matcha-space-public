export const thumb=async(file)=>{
  if(!/^image\/(jpeg|png|webp)$/.test(file.type)||file.size>15000000)throw Error('请选择 15 MB 以内的 JPG、PNG 或 WebP');
  const img=await createImageBitmap(file);
  const scale=Math.min(1,1400/Math.max(img.width,img.height));
  const canvas=document.createElement('canvas');
  canvas.width=img.width*scale;canvas.height=img.height*scale;
  const ctx=canvas.getContext('2d');ctx.fillStyle='white';ctx.fillRect(0,0,canvas.width,canvas.height);
  ctx.drawImage(img,0,0,canvas.width,canvas.height);img.close();
  return canvas.toDataURL('image/jpeg',0.84);
};
export function cropPhoto(img,rotation,box){
  const c=document.createElement('canvas');
  c.width=img.naturalWidth;c.height=img.naturalHeight;
  if(rotation%2)[c.width,c.height]=[c.height,c.width];
  const ctx=c.getContext('2d');
  ctx.translate(c.width/2,c.height/2);ctx.rotate(rotation*Math.PI/2);
  ctx.drawImage(img,-img.naturalWidth/2,-img.naturalHeight/2);
  if(box){
    const s=document.createElement('canvas');
    s.width=c.width*box.w;s.height=c.height*box.h;
    if(Math.min(s.width,s.height)<30)throw Error('请框选大一点的区域');
    s.getContext('2d').drawImage(c,-box.x*c.width,-box.y*c.height);
    return s.toDataURL('image/jpeg',0.87);
  }
  return c.toDataURL('image/jpeg',0.87);
}
export async function requestAI(payload){
  const r=await fetch('./api/lab',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...payload,consent:true}),signal:AbortSignal.timeout(70000)});
  if(!r.ok)throw Error(r.status===422?'模型未给出可用内容，请重新裁剪或使用本地练习。':'本机 AI 未就绪或正忙。仍可手动录入、本地验算和加练。');
  const data=await r.json();if(data.error)throw Error(data.error);return data;
}
