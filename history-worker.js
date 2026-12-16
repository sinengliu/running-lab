'use strict';
importScripts('./history-model.js');

// Keep large source rows off the UI thread. Only send summaries and requested batches.
let datasets=[];
function flatten(object,prefix='',out=Object.create(null),depth=0) {
  if (depth>10) return out;
  for (const [key,value] of Object.entries(object)) {
    if (Array.isArray(value)) continue;
    const path=prefix+key;
    if (value&&typeof value==='object'&&!(value instanceof Date)) flatten(value,path+'.',out,depth+1);
    else out[path]=value;
  }
  return out;
}
const object=row=>row&&typeof row==='object'&&!Array.isArray(row);
function findTables(value,path='$',depth=0) {
  if (depth>10||datasets.length>=100) return;
  if (Array.isArray(value)) {
    if (value.some(object)) datasets.push({name:path,rows:value});
  } else if (object(value)) {
    for (const [key,child] of Object.entries(value)) findTables(child,path+'.'+key,depth+1);
  }
}

function table(name,rows) {
  const titles=rows[0]?.map((v,i)=>String(v??'').trim()||'列'+(i+1));
  if (!titles?.length||rows.length<2) return;
  if (new Set(titles).size!==titles.length) throw new Error('表头有重名，请先为每列设置独立名称。');
  datasets.push({name,rows:rows.slice(1).filter(row=>row.some(v=>v!=null&&v!=='')).map(row=>
    Object.fromEntries(titles.map((key,i)=>[key,row[i]??null])))});
}

async function load(file,source) {
  datasets=[];
  if (source==='gpx'||source==='tcx') {
    importScripts('./vendor/excel/saxen.js','./analysis-core.js','./history-tracks.js');
    datasets.push({name:source.toUpperCase(),rows:historyTracks.parse(await file.text(),source,file.name)});
  } else if (source==='csv') {
    importScripts('./history-csv.js');
    const bytes=await file.arrayBuffer();
    let text;
    try {text=new TextDecoder('utf-8',{fatal:true}).decode(bytes);}
    catch {text=new TextDecoder('gb18030',{fatal:true}).decode(bytes);}
    table('CSV',historyCsv.read(text));
  } else if (source==='xlsx') {
    importScripts('./vendor/excel/excel.js');
    for (const item of await Excel.read(file,{worker:false})) table(item.sheet,item.data);
  } else {
    const value=JSON.parse(await file.text());
    if (value?.format==='running-lab-full-backup') throw new Error('请到个人档案使用「恢复完整备份」。');
    findTables(value);
    if (!datasets.length&&object(value)) datasets.push({name:'$',rows:[value]});
  }
  if (!datasets.length) throw new Error('没有找到记录数组或带表头的工作表。');
  return datasets.map(({name,rows})=>{
    const columns=new Set();
    for (const row of rows) {
      if (object(row)) for (const key of Object.keys(flatten(row))) columns.add(key);
      if (columns.size>512) throw new Error('列数超过 512，请先移除无关列。');
    }
    return {name,count:rows.length,columns:[...columns]};
  });
}

self.onmessage=async ({data})=>{
  try {
    let result;
    if (data.action==='load') result=await load(data.file,data.source);
    if (data.action==='map') {
      const {table,start,count,mapping,source,name}=data;
      result=datasets[table].rows.slice(start,start+count).map(row=>{
        try {
          if (!object(row)) throw new Error('该行没有记录对象');
          if (source==='gpx'||source==='tcx') return historyTracks.build(row,source).item;
          return historyModel.normalize(flatten(row),mapping,source,name);
        } catch(error) {return {error:error.message};}
      });
    }
    if (data.action==='raw') result=data.indices.map(index=>datasets[data.table].rows[index]);
    if (data.action==='excel') {
      importScripts('./vendor/excel/excel.js');
      result=await Excel.write(data.rows).toBlob();
    }
    postMessage({result});
  } catch(error) {postMessage({error:error.message});}
};
