'use strict';

const screenshotOcr = (() => {
  const base = new URL('./vendor/ocr/',location.href);
  let scriptLoading;
  function load() {
    if (globalThis.Tesseract) return Promise.resolve();
    if (!scriptLoading) scriptLoading = new Promise((resolve,reject)=>{
      const script = document.createElement('script');
      script.src = new URL('tesseract.min.js',base).href;
      script.onload = resolve;
      script.onerror = () => {
        script.remove();
        reject(new Error('OCR 资源暂不可用。首次使用请联网加载，或手动填写。'));
      };
      document.head.append(script);
    }).catch(error=>{scriptLoading=null;throw error;});
    return scriptLoading;
  }

  async function scan(files,status) {
    if (!document.querySelector('link[rel=manifest]')) throw new Error('请在站点或 PWA 内使用截图 OCR。离线 HTML 支持手动录入。');
    if (files.length>12) throw new Error('一次最多合并 12 张截图。');
    for (const file of files) {
      if (!/\.(?:jpe?g|png|webp)$/i.test(file.name)||file.size>20*1024*1024) throw new Error('请选择 20 MB 以内的 JPG、PNG 或 WebP 截图。');
    }
    status('正在加载站内 OCR 识别资源…');
    await load();
    const asset = name => new URL(name,base).href;
    const worker = await Tesseract.createWorker(['chi_sim','eng'],1,{
      workerPath:asset('worker.min.js'),corePath:asset('tesseract-core-lstm.wasm.js'),
      langPath:base.href,workerBlobURL:false,cacheMethod:'none',
      errorHandler:()=>{}
    });
    const pages=[];
    try {
      await worker.setParameters({tessedit_pageseg_mode:'6',preserve_interword_spaces:'1'});
      for (const [i,file] of files.entries()) {
        const bitmap = await createImageBitmap(file);
        try {
          const width = Math.min(1440,Math.max(850,bitmap.width));
          const scale = width / bitmap.width;
          const step = Math.max(1,Math.floor(1400/scale));
          const overlap = Math.floor(130/scale);
          if (bitmap.height*scale>40000) throw new Error('截图过长，请裁成较短的几张后一起导入。');
          for (let start=0; start<bitmap.height; start+=Math.max(1,step-overlap)) {
            const height = Math.min(step,bitmap.height-start);
            const canvas = document.createElement('canvas');
            canvas.width=width;
            canvas.height=Math.max(1,Math.round(height*scale));
            const ctx = canvas.getContext('2d',{willReadFrequently:true});
            ctx.fillStyle = '#fff';
            ctx.fillRect(0,0,width,canvas.height);
            ctx.drawImage(bitmap,0,start,bitmap.width,height,0,0,width,canvas.height);
            const sample = ctx.getImageData(0,0,width,canvas.height);
            let dark = 0,n=0;
            for (let pixel=0;pixel<sample.data.length;pixel+=68) {
              if (sample.data[pixel]+sample.data[pixel+1]+sample.data[pixel+2]<230) dark++;
              n++;
            }
            if (dark/n>.62) {
              for (let pixel=0;pixel<sample.data.length;pixel+=4) {
                for (let color=0;color<3;color++) sample.data[pixel+color]=255-sample.data[pixel+color];
              }
              ctx.putImageData(sample,0,0);
            }
            status('正在本机识别第 '+(i+1)+' / '+files.length+' 张截图 · '+Math.round(100*start/bitmap.height)+'%');
            const response = await worker.recognize(canvas);
            pages.push({text:response.data.text,confidence:response.data.confidence});
            canvas.width=canvas.height=1;
            if (start+height>=bitmap.height) break;
          }
        } finally { bitmap.close(); }
      }
    } finally { await worker.terminate(); }
    return screenshotParse.parse(pages);
  }

  return {scan};
})();
