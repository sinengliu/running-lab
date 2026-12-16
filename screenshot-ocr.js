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

  function drawRegion(bitmap,x,y,width,height,scale) {
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1,Math.round(width*scale));
    canvas.height = Math.max(1,Math.round(height*scale));
    const ctx = canvas.getContext('2d',{willReadFrequently:true});
    ctx.fillStyle = '#fff';
    ctx.fillRect(0,0,canvas.width,canvas.height);
    ctx.drawImage(bitmap,x,y,width,height,0,0,canvas.width,canvas.height);
    return {canvas,ctx};
  }

  function normalizeDark(canvas,ctx) {
    const image = ctx.getImageData(0,0,canvas.width,canvas.height);
    let dark = 0, n = 0;
    for (let pixel=0;pixel<image.data.length;pixel+=68) {
      if (image.data[pixel]+image.data[pixel+1]+image.data[pixel+2]<230) dark++;
      n++;
    }
    if (dark/n<=.62) return;
    for (let pixel=0;pixel<image.data.length;pixel+=4) {
      for (let color=0;color<3;color++) image.data[pixel+color]=255-image.data[pixel+color];
    }
    ctx.putImageData(image,0,0);
  }

  function linePositions(data,start,scale) {
    return (data.blocks ?? []).flatMap(block=>block.paragraphs.flatMap(paragraph=>paragraph.lines.map(line=>({
      text:line.text.normalize('NFKC').replace(/(?<=[\u4e00-\u9fff])\s+(?=[\u4e00-\u9fff])/g,'').trim(),
      top:start+line.bbox.y0/scale,
      bottom:start+line.bbox.y1/scale
    }))));
  }

  function warmColor(data,i) {
    const r=data[i],g=data[i+1],b=data[i+2];
    return r>=170 && r-g>=22 && g-b>=8 && r-b>=36;
  }

  function splitStrip(bitmap,start,finish,scale) {
    const {canvas,ctx} = drawRegion(bitmap,0,start,bitmap.width,finish-start,scale);
    const w=canvas.width,h=canvas.height;
    const unit=w/1320;
    const {data} = ctx.getImageData(0,0,w,h);
    const bands=[];
    let begin=null;
    // Find warm-coloured horizontal bands only beneath the recognized distance table header.
    for (let y=0;y<=h;y++) {
      let colored=0;
      if (y<h) {
        for (let x=0;x<w;x+=2) if (warmColor(data,(y*w+x)*4)) colored+=2;
      }
      if (colored>=w*.17) begin ??= y;
      else if (begin!==null) {
        if (y-begin>=18*unit && y-begin<=100*unit) bands.push([begin,y]);
        begin=null;
      }
    }
    canvas.width=canvas.height=1;
    if (bands.length<2||bands.length>100) return null;
    const strip=document.createElement('canvas');
    strip.width=Math.round(560*unit);
    const rowHeight=Math.round(110*unit);
    strip.height=rowHeight*bands.length;
    const output=strip.getContext('2d');
    output.fillStyle='#fff';
    output.fillRect(0,0,strip.width,strip.height);

    function copyDigits(a,b,x0,x1,targetX,targetY) {
      if (x1-x0<8||b-a<4) return;
      const glyphs=output.createImageData(x1-x0,b-a);
      for (let y=a;y<b;y++) {
        for (let x=x0;x<x1;x++) {
          const src=(y*w+x)*4,dst=((y-a)*(x1-x0)+x-x0)*4;
          const whiteInk=data[src]>205 && data[src]-data[src+1]<16 && data[src]-data[src+2]<20;
          glyphs.data[dst]=glyphs.data[dst+1]=glyphs.data[dst+2]=whiteInk?0:255;
          glyphs.data[dst+3]=255;
        }
      }
      output.putImageData(glyphs,targetX,targetY);
    }

    for (const [i,[a,b]] of bands.entries()) {
      const inset=Math.floor((b-a)*.12);
      const y0=a+inset,y1=b-inset;
      let left=w,right=-1;
      for (let x=0;x<w;x++) {
        let count=0;
        for (let y=y0;y<y1;y++) if (warmColor(data,(y*w+x)*4)) count++;
        if (count>(b-a)*.3) {left=Math.min(left,x);right=x;}
      }
      if (right-left<220*unit) continue;
      const px=value=>Math.round(value*unit);
      const targetY=i*rowHeight+px(6);
      copyDigits(y0,y1,left+px(12),Math.min(left+px(140),right-px(18)),px(20),targetY);
      copyDigits(y0,y1,Math.max(right-px(190),left+px(145)),right-px(12),px(288),targetY);
    }
    return strip;
  }

  async function layoutPages(worker,bitmap,scale,lines,pages,description) {
    const summary = lines.find(line=>line.summary);
    if (summary) {
      const top=Math.max(0,summary.top-580/scale);
      const end=Math.min(bitmap.height,summary.bottom+1280/scale);
      const mid=Math.floor(bitmap.width*.485);
      const columns=[[0,mid,'left'],[mid,bitmap.width-mid,'right']];
      for (const [x,width,column] of columns) {
        const {canvas,ctx}=drawRegion(bitmap,x,top,width,end-top,scale);
        normalizeDark(canvas,ctx);
        description('正在核对运动摘要双列排版…');
        try {
          const {data}=await worker.recognize(canvas);
          pages.push({text:data.text,confidence:data.confidence,layout:'huawei-summary',column,kilometers:summary.kilometers});
        } finally {canvas.width=canvas.height=1;}
      }
    }
    const header=lines.find(line=>/^公里\s*配速\s*[(（]?\s*[/／]\s*公里/.test(line.text));
    if (!header) return;
    const next=lines.find(line=>line.top>header.bottom&&/^实时配速/.test(line.text));
    const finish=Math.min(bitmap.height,header.bottom+3800/scale,next?.top ?? bitmap.height);
    if (finish<=header.bottom+20) return;
    const strip=splitStrip(bitmap,header.bottom,finish,scale);
    if (!strip) return;
    description('正在核对分段条上的印刷数字…');
    try {
      const {data}=await worker.recognize(strip);
      pages.push({text:data.text,confidence:data.confidence,layout:'huawei-splits'});
    } finally {strip.width=strip.height=1;}
  }

  async function scan(files,status,initialPages=[]) {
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
    const pages=[...initialPages];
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
          const lines=[];
          for (let start=0; start<bitmap.height; start+=Math.max(1,step-overlap)) {
            const height = Math.min(step,bitmap.height-start);
            const {canvas,ctx}=drawRegion(bitmap,0,start,bitmap.width,height,scale);
            normalizeDark(canvas,ctx);
            status('正在本机识别第 '+(i+1)+' / '+files.length+' 张截图 · '+Math.round(100*start/bitmap.height)+'%');
            try {
              const response = await worker.recognize(canvas,{},{text:true,blocks:true});
              const {data}=response;
              const positions=linePositions(data,start,scale);
              const anchor=positions.find(line=>line.text.includes('运动时间')&&line.text.includes('平均配速'));
              if (anchor) {
                anchor.summary=true;
                anchor.kilometers=/公里\s*(?:$|20\d{2}[/年.-])/m.test(data.text);
              }
              lines.push(...positions);
              pages.push({text:data.text,confidence:data.confidence});
            } finally { canvas.width=canvas.height=1; }
            if (start+height>=bitmap.height) break;
          }
          await layoutPages(worker,bitmap,scale,lines,pages,status);
        } finally { bitmap.close(); }
      }
    } finally { await worker.terminate(); }
    return screenshotParse.parse(pages);
  }

  return {scan};
})();
