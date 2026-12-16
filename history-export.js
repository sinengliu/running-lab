'use strict';

const historyExport=(()=>{
  function wallTime(item) {
    if (item.start==null) return '';
    if (item.dateOnly||item.reported&&!item.reported.clock) return historyModel.day(item);
    if (item.sourceTime) return item.sourceTime;
    const d=new Date(item.start);
    const offset=-d.getTimezoneOffset();
    const hhmm=pad(Math.floor(Math.abs(offset)/60))+':'+pad(Math.abs(offset)%60);
    return new Date(+d+offset*60000).toISOString().slice(0,-1)+(offset<0?'-':'+')+hhmm;
  }
  async function save(items,kind) {
    if (!items.length) throw new Error('当前范围没有可导出的记录。');
    const columns=Object.keys(historyModel.fields);
    const rows=items.map(item=>[wallTime(item),item.sport,item.file,...historyModel.numeric.map(k=>item[k]),
      item.sources.map(source=>historyModel.types[source]).join(' + ')]);
    const headers=[...columns.map(key=>historyModel.fields[key][0]),'数据来源'];
    const data=[headers,...rows];
    let blob;
    if (kind==='xlsx') {
      const worker=historyImport.workerSession();
      try {blob=await worker.call({action:'excel',rows:data});} finally {worker.close();}
    } else if (kind==='json') {
      const summaries=rows.map(row=>Object.fromEntries(headers.map((key,i)=>[key,row[i]])));
      blob=new Blob([JSON.stringify(summaries)],{type:'application/json'});
    } else blob=new Blob([historyCsv.write(data)],{type:'text/csv;charset=utf-8'});
    saveDownload(blob,'running-lab-summary-'+localDay(Date.now())+'.'+kind);
  }
  function bind(target,entries) {
    target.addEventListener('click',async event=>{
      const button=event.target.closest('[data-export]');
      if (!button) return;
      const status=target.querySelector('[role=status]');
      button.disabled=true;
      const items=entries();
      try {
        await save(items,button.dataset.export);
        status.textContent='已导出 '+items.length+' 条汇总。';
      } catch(error) {status.textContent=error.message;}
      finally {button.disabled=false;}
    });
  }
  bind(byId('archive-export'),()=>trainingRecords.list());
  return {bind};
})();
