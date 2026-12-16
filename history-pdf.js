'use strict';

// Each PDF describes one workout. Never execute PDF actions or follow document links.
async function pdfReview(file,status) {
  const pdf=await import('./vendor/pdf/pdf.min.mjs');
  pdf.GlobalWorkerOptions.workerSrc=new URL('./vendor/pdf/pdf.worker.min.mjs',location.href).href;
  const bytes=new Uint8Array(await file.arrayBuffer());
  const task=pdf.getDocument({data:bytes.slice(),isEvalSupported:false,useWasm:false,
    enableXfa:false,disableFontFace:true,maxImageSize:36000000});
  try {
    const doc=await task.promise;
    if (doc.numPages>12) throw new Error('请按一次运动拆分 PDF，最多 12 页。');
    const text=[],images=[];
    let pixels=0;
    for (let i=1;i<=doc.numPages;i++) {
      status('在本机读取 PDF 第 '+i+' / '+doc.numPages+' 页…');
      const page=await doc.getPage(i);
      const {items}=await page.getTextContent();
      const lines=items.map(item=>(item.str??'')+(item.hasEOL?'\n':' ')).join('');
      const parsed={text:lines,confidence:80};
      text.push(parsed);
      const fields=screenshotParse.parse([parsed]).data;
      if (!fields.distance||!fields.time) {
        const base=page.getViewport({scale:1});
        // A PDF made from a single JPEG can be decoded exactly like the original
        // screenshot. Avoid a second rasterization and chroma conversion for OCR.
        if (doc.numPages===1&&page.rotate===0&&base.width*base.height<=36000000) {
          const ops=await page.getOperatorList();
          const allowed=['save','restore','transform','paintImageXObject','dependency'].map(key=>pdf.OPS[key]);
          const painted=ops.fnArray.filter(op=>op===pdf.OPS.paintImageXObject);
          if (painted.length===1&&ops.fnArray.every(op=>allowed.includes(op))) {
            const start=bytes.findIndex((b,i)=>b===255&&bytes[i+1]===216&&bytes[i+2]===255);
            const end=bytes.findIndex((b,i)=>i>start&&b===255&&bytes[i+1]===217);
            if (start>=0&&end>start&&end-start<20*1024*1024) {
              const jpg=new File([bytes.subarray(start,end+2)],'page.jpg',{type:'image/jpeg'});
              const decoded=await createImageBitmap(jpg).catch(()=>null);
              if (decoded) {
                const original=decoded.width===base.width&&decoded.height===base.height;
                decoded.close();
                if (original) return screenshotOcr.scan([jpg],status);
              }
            }
          }
        }
        const scale=Math.min(1440/base.width,30000/base.height,Math.max(1,1200/base.width));
        const viewport=page.getViewport({scale});
        const canvas=document.createElement('canvas');
        canvas.width=Math.ceil(viewport.width);
        canvas.height=Math.ceil(viewport.height);
        pixels+=canvas.width*canvas.height;
        if (pixels>42000000||!canvas.width||!canvas.height) throw new Error('PDF 页面过大，请拆分后再次导入。');
        try {
          await page.render({canvasContext:canvas.getContext('2d'),viewport,annotationMode:pdf.AnnotationMode.DISABLE}).promise;
          const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));
          if (!blob) throw new Error('设备无法渲染此页，请使用截图导入。');
          images.push(new File([blob],i+'.png',{type:'image/png'}));
        } finally {canvas.width=canvas.height=1;}
      }
      page.cleanup();
    }
    return images.length?screenshotOcr.scan(images,status,text):screenshotParse.parse(text);
  } finally {await task.destroy();}
}
