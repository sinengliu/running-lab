'use strict';

const historyImport=(()=>{
  const get=key=>byId('archive-'+key);
  const dialog=get('dialog'), input=get('files');
  const status=message=>{get('status').textContent=message;};
  const note=message=>{get('note').textContent=message;};
  const tick=()=>new Promise(resolve=>setTimeout(resolve,0));
  const pageSize=20;
  let job,offset,revision=0;

  function workerSession() {
    const worker=new Worker('./history-worker.js');
    return {
      call:data=>new Promise((resolve,reject)=>{
        worker.onmessage=({data})=>data.error?reject(new Error(data.error)):resolve(data.result);
        worker.onerror=()=>reject(new Error('无法加载本地文件解析器，请联网更新应用。'));
        worker.postMessage(data);
      }),
      close:()=>worker.terminate()
    };
  }
  const node=(type,text)=>{const el=document.createElement(type);el.textContent=text;return el;};
  function picker(items,selected,handler) {
    const item=document.createElement('select');
    for (const [key,label] of items) item.add(new Option(label,key));
    item.value=selected;
    item.onchange=()=>handler(item.value);
    return item;
  }
  function configure() {
    const {columns}=job.tables[job.table];
    const mapping=job.mapping=historyModel.guess(columns);
    const track=job.source==='fit'||job.source==='tcx'||job.source==='gpx';
    get('map-panel').hidden=track;
    if (track) {
      get('template').textContent='优先读取设备分圈汇总。轨迹计算值可在运动详情核对，缺少运动计时不会用经过时间替代。';
      remap();
      return;
    }
    get('template').textContent=historyModel.isHuawei(columns)?
      '已匹配华为运动健康历史样本 · 公里、分钟、秒/公里、厘米。请核对预览。':
      '请核对列名与单位。未指定单位的数值默认以米和秒读取，日期可选择时间戳。';
    get('mapping').replaceChildren();
    for (const [key,[title]] of Object.entries(historyModel.fields)) {
      const box=node('label',title);
      box.className='control';
      const field=mapping[key];
      const select=picker([['','忽略'],...columns.map(c=>[c,c])],field.column,v=>{
        field.column=v;
        remap();
      });
      select.id='map-'+key;
      box.append(select);
      const units=historyModel.units[key];
      if (units) {
        const unit=picker(Object.entries(units),field.unit,v=>{field.unit=v;remap();});
        unit.setAttribute('aria-label',title+'输入单位');
        unit.id='unit-'+key;
        box.append(unit);
      }
      get('mapping').append(box);
    }
    remap();
  }
  function remap() {
    const version=++revision;
    job.rows=[];
    get('suspects').checked=false;
    get('suspects').disabled=get('prev').disabled=get('next').disabled=true;
    get('commit').disabled=true;
    get('body').replaceChildren();
    // Serialize remaps so an old response never replaces a more recent selection.
    job.queue=(job.queue??Promise.resolve()).then(async()=>{
      if (version!==revision) return;
      const {table,mapping,source,file,tables,session}=job;
      const count=tables[table].count;
      const rows=[];
      for (let start=0;start<count;start+=250) {
        note('正在解析 '+start+' / '+count+' 条…');
        const part=job.fit?job.fit.entries.slice(start,start+250):await session.call({action:'map',table,start,count:250,mapping,source,name:file.name});
        if (version!==revision) return;
        for (const info of part) rows.push({info,index:rows.length,action:info.error?'skip':'save'});
      }
      const snapshot=await trainingDb.reviewSnapshot(job.profileId);
      if (version!==revision) return;
      job.revision=snapshot.revision;
      const existingIds=new Set(snapshot.entries.map(e=>e.id));
      const index=historyGroups.index(historyGroups.preferred(snapshot.entries.map(historyModel.summary)));
      for (const row of rows) {
        if (row.info.error) continue;
        if (!job.fit) row.info.id='history:'+newProfileId();
        if (existingIds.has(row.info.id)) {
          row.exact=true;
          row.action='skip';
          row.matches=[];
          continue;
        }
        row.matches=index.candidates(row.info);
        if (row.matches.length) row.action='skip';
        else index.add(row.info);
      }
      job.rows=rows;
      get('suspects').disabled=false;
      offset=0;
      render();
    }).catch(error=>{if (version===revision) note(error.message);});
  }
  function counts() {
    const {rows}=job;
    const valid=rows.filter(r=>!r.info.error).length;
    const selected=rows.filter(r=>r.action!=='skip').length;
    note('共 '+rows.length+' 条 · 待写入 '+selected+' · 无效 '+(rows.length-valid)+' · 跳过 '+(valid-selected));
    const suspects=rows.filter(r=>r.matches?.length||r.exact).length;
    if (suspects) note(get('note').textContent+' · 疑似重复 '+suspects+' 条（默认跳过，可合并或独立保存）');
    get('commit').disabled=!valid;
  }
  function render() {
    const rows=get('suspects').checked?job.rows.filter(r=>r.matches?.length||r.exact):job.rows;
    get('body').replaceChildren();
    get('body').closest('.analysis-table').scrollTop=0;
    for (const row of rows.slice(offset,offset+pageSize)) {
      const tr=node('tr','');
      tr.append(node('td',row.index+1));
      const {info}=row;
      if (info.error) {
        const td=node('td',info.error);
        td.colSpan=20;
        tr.append(td);
      } else {
        const td=node('td','');
        const options=row.exact?[['skip','相同 FIT · 跳过']]:row.matches.length?[['skip','跳过相近记录'],['separate','独立保存'],
          ...row.matches.map(entry=>['merge:'+entry.id,'合并 · '+historyGroups.describe(entry)])]:[['save','保存'],['skip','跳过']];
        const pick=picker(options,row.action,v=>{row.action=v;counts();});
        pick.setAttribute('aria-label','第 '+(row.index+1)+' 行操作');
        td.append(pick);
        tr.append(td);
        const metrics=historyModel.metrics(info).map(m=>m[1]);
        const stamp=node('td',historyModel.day(info)||'—');
        if (info.start!=null&&!info.dateOnly) stamp.append(node('small',info.sourceTime?.slice(11,19)||new Date(info.start).toTimeString().slice(0,8)));
        stamp.append(node('small',metrics[0]+' · '+metrics[1]));
        tr.append(stamp);
        for (const value of [info.sport,historyStats.flags(info).join('、'),...metrics,info.file]) tr.append(node('td',value));
      }
      get('body').append(tr);
    }
    get('prev').disabled=!offset;
    get('next').disabled=offset+pageSize>=rows.length;
    get('page').textContent=(rows.length?offset+1:0)+'–'+Math.min(offset+pageSize,rows.length)+' / '+rows.length;
    counts();
  }
  get('suspects').onchange=()=>{offset=0;render();};
  get('prev').onclick=()=>{offset-=pageSize;render();};
  get('next').onclick=()=>{offset+=pageSize;render();};
  get('table').onchange=()=>{job.table=Number(get('table').value);configure();};
  get('cancel').onclick=()=>dialog.close();
  dialog.oncancel=event=>{if (job?.writing) event.preventDefault();};
  get('commit').onclick=async()=>{
    const {profileId,datasetId,rows,file,session,table,totals}=job;
    if (job.writing||profileStore.active!==profileId||profileStore.datasetId!==datasetId) {
      note('档案已变化，请取消后重试。');return;
    }
    const skipped=new Set(rows.filter(row=>row.action==='skip').map(row=>row.info.id));
    if (rows.some(row=>row.action.startsWith('merge:')&&skipped.has(row.action.slice(6)))) {
      note('合并目标已跳过，请重新选择操作。');return;
    }
    job.writing=true;
    get('editor').disabled=true;
    get('commit').disabled=get('cancel').disabled=true;
    const selected=rows.filter(item=>item.action!=='skip');
    totals.failed+=rows.filter(r=>r.info.error).length;
    totals.skipped+=rows.filter(r=>!r.info.error&&r.action==='skip').length;
    let written=0;
    try {
      const decision=action=>action.startsWith('merge:')?{action:'merge',target:action.slice(6)}:{action:action==='save'?'import':'separate'};
      if (job.fit) {
        if (selected.length) {
          const entries=selected.map(row=>({...row.info,decision:decision(row.action)}));
          const result=await trainingDb.addFile(profileId,datasetId,job.fit.file,entries,job.revision);
          totals.saved+=result.added;
          totals.skipped+=result.duplicates;
          totals.merged+=entries.filter(item=>item.decision.action==='merge').length;
        }
        return;
      }
      for (let i=0;i<selected.length;i+=100) {
        const batch=selected.slice(i,i+100);
        const raw=await session.call({action:'raw',table,indices:batch.map(item=>item.index)});
        const entries=batch.map(({info,index,action},n)=>{
          const item=historyModel.entry(info,{raw:raw[n],origin:file.name,table:job.tables[table].name,row:index+1},info.id);
          item.decision=decision(action);
          return item;
        });
        job.revision=await trainingDb.importBatch(profileId,datasetId,entries,job.revision);
        written+=entries.length;
        totals.saved+=entries.length;
        totals.merged+=entries.filter(e=>e.decision.action==='merge').length;
        note('正在保存 '+written+' / '+selected.length+' 条…');
        await tick();
      }
    } catch(error) {
      totals.failed+=selected.length-written;
      totals.errors.push(file.name+' · '+error.message);
    } finally {dialog.close();}
  };

  async function preview(file,owner,totals) {
    const source=file.name.split('.').at(-1).toLowerCase();
    if (!['fit','json','xlsx','csv','gpx','tcx','pdf'].includes(source)) throw new Error('不支持该格式。');
    if (file.size>64*1024*1024) throw new Error('请拆分为每个不超过 64 MB 的文件。');
    if (source==='pdf') {
      const result=await pdfReview(file,status);
      const action=await reportImport.reviewPdf(file,owner,result);
      if (action) {
        totals.saved++;
        if (action==='merge') totals.merged++;
      } else totals.cancelled++;
      return;
    }
    const fit=source==='fit'?await trainingRecords.decode(file):null;
    const session=fit?null:workerSession();
    try {
      const tables=fit?[{name:'FIT',count:fit.entries.length,columns:[]}]:await session.call({action:'load',file,source});
      job={file,session,tables,source,table:0,totals,fit,...owner};
      get('title').textContent=owner.name+' · '+file.name;
      get('table').replaceChildren(...tables.map(({name,count},i)=>new Option(name+' · '+count+' 条',i)));
      get('editor').disabled=get('cancel').disabled=false;
      get('map-panel').open=false;
      configure();
      await new Promise(resolve=>{dialog.onclose=resolve;dialog.showModal();});
      if (!job.writing) totals.cancelled++;
    } finally {revision++;job=null;session?.close();}
  }

  get('choose').onclick=()=>input.click();
  input.onchange=async()=>{
    const files=Array.from(input.files);
    input.value='';
    if (!files.length||!dataReady||get('choose').disabled) return;
    const {id:profileId,name}=activeProfile();
    const owner={profileId,name,datasetId:profileStore.datasetId};
    const totals={saved:0,merged:0,failed:0,skipped:0,cancelled:0,errors:[]};
    get('choose').disabled=true;
    try {
      for (const [index,file] of files.entries()) {
        status('读取文件 '+(index+1)+' / '+files.length+' · '+file.name);
        try {await preview(file,owner,totals);}
        catch(error) {totals.errors.push(file.name+' · '+error.message);}
      }
      await trainingRecords.reload();
      status(name+' · 写入 '+totals.saved+' · 其中合并 '+totals.merged+' · 跳过 '+totals.skipped+' · 失败 '+totals.failed+
        ' 条 · 取消 '+totals.cancelled+' 个文件'+(totals.errors.length?' · 文件错误 '+totals.errors.join(' / '):''));
    } finally {get('choose').disabled=false;}
  };
  return {workerSession};
})();
