'use strict';

const reportImport=(() => {
  const get = key => byId('record-'+key);
  const dialog = get('dialog');
  const input = get('images');
  const fields = {};
  let work, scanning = false;
  const formattedTime = (value,key) => key==='pace' ? formatPace(value).split(' ')[0] : formatTime(value);
  const status = message => setText('record-status',message);

  for (const [key,[label,,,unit]] of Object.entries(reportedTraining.fields)) {
    const box = document.createElement('label');
    box.className = 'control';
    const time = ['time','elapsed','pace'].includes(key);
    box.textContent = label+(time?'（分:秒或小时:分:秒）':'（'+unit.trim()+'）');
    const field = document.createElement('input');
    field.id = 'record-'+key;
    field.required = ['distance','time'].includes(key);
    if (time) field.placeholder = key==='pace'?'5:30':'0:25:00';
    else {
      field.type = 'number'; field.step = 'any'; field.inputMode = 'decimal';
    }
    const warning = document.createElement('small');
    warning.hidden = true;
    warning.id = 'record-'+key+'-warning';
    field.setAttribute('aria-describedby',warning.id);
    box.append(field,warning);
    get('fields').append(box);
    fields[key] = {field,warning};
  }

  function open(source,owner,data={},review={}) {
    work = {source,owner};
    get('label').value = source==='pdf'?'PDF 运动记录':source==='ocr'?'截图运动记录':'手动运动记录';
    get('date').value = data.date&&paceZones.dayOK(data.date) ? data.date : source==='manual'?localDay(Date.now()):'';
    get('clock').value = data.clock??'';
    get('sport').value = data.sport??'running';
    get('standalone').checked = false;
    get('splits').value = (data.splits??[]).map(row=>[row.distance,formattedTime(row.time),row.heart??''].join(',')).join('\n');
    for (const [key,{field,warning}] of Object.entries(fields)) {
      const value = data[key];
      const proposal = review[key];
      const timed = ['time','elapsed','pace'].includes(key);
      field.value = value===undefined?'':timed?formattedTime(value,key):String(value);
      const required = ['distance','time'].includes(key);
      warning.hidden = source==='manual'||!(proposal?.low||required&&value===undefined);
      warning.textContent = value===undefined?'未识别，请补填。':'低置信度或读数冲突，请核对。'+
        (proposal?.alternatives.length?' 其他候选 '+proposal.alternatives.map(item=>timed?formattedTime(item,key):item).join(' / ')+'。':'');
    }
    const notes = [];
    if (source!=='manual') {
      if (!data.date||review.date?.low||review.clock?.low) notes.push('日期或时间置信度不足，请核对。');
      if (!data.sport||review.sport?.low) notes.push('运动项目请核对。');
      if (review.splits) notes.push('分段为低置信度候选，请逐行核对。');
      if (review.splits?.conflict) notes.push('已留空相互冲突的分段行。');
      if (review.splits?.estimatedTail) notes.push('末段距离按截图总距离减去完整公里数估算。');
      if (review.splits?.incomplete) notes.push('部分分段可能漏识别，请按原图补全。');
      if (review.pace?.low&&data.pace===undefined) notes.push('配速候选与运动时间、距离不符，请核对或留空使用计算值。');
      notes.push('确认前不会保存。只保存下方数据，截图和识别文本会在完成后释放。');
    } else notes.push('填写概要与可选分段。录入概要不会生成运动曲线。');
    get('note').textContent = '档案：'+owner.name+'。 '+notes.join(' ');
    setText('record-review-status','');
    dialog.showModal();
  }

  function owner() {
    const {id,name} = activeProfile();
    return {id,name,datasetId:profileStore.datasetId};
  }

  get('manual').addEventListener('click',()=>{
    if (dataReady&&!dialog.open) open('manual',owner());
  });
  get('select-images').addEventListener('click',()=>{ if (dataReady&&!scanning) input.click(); });
  input.addEventListener('change',async ()=>{
    const files = [...input.files];
    input.value = '';
    if (!dataReady||scanning||!files.length) return;
    const captured = owner();
    scanning = true;
    get('select-images').disabled = get('manual').disabled = true;
    try {
      const result = await screenshotOcr.scan(files,status);
      status('');
      if (profileStore.datasetId!==captured.datasetId || !profileStore.profiles.some(item=>item.id===captured.id)) {
        throw new Error('原档案已变更，请重新选择截图。');
      }
      open('ocr',captured,result.data,result.review);
    } catch (error) {
      status('OCR 未完成：'+(error.message??String(error)));
    } finally {
      scanning = false;
      get('select-images').disabled = get('manual').disabled = false;
    }
  });
  get('cancel').addEventListener('click',()=>dialog.close());
  dialog.addEventListener('close',()=>{
    work?.done?.(work.saved);
    work = null;
    get('form').reset();
  });

  function fieldsFromForm() {
    const data = {
      source:work.source,label:get('label').value,date:get('date').value,clock:get('clock').value,sport:get('sport').value,
      standalone:get('standalone').checked
    };
    for (const [key,{field}] of Object.entries(fields)) {
      const value = field.value.trim();
      if (!value) {data[key]=null; continue;}
      const converted = ['time','elapsed','pace'].includes(key)?reportedTraining.clock(value,key!=='pace'):Number(value);
      if (converted===null) throw new Error(reportedTraining.fields[key][0]+'格式无效。');
      data[key]=converted;
    }
    data.splits = get('splits').value.split(/\n/).map(row=>row.trim()).filter(Boolean).map(row=>{
      const values = row.split(/[,，]/).map(value=>value.trim());
      if (values.length<2||values.length>3) throw new Error('每个分段填写：距离（米）, 用时（分:秒）, 平均心率（可选）。');
      return {distance:Number(values[0]),time:reportedTraining.clock(values[1]),heart:values[2]?Number(values[2]):null};
    });
    return data;
  }

  get('form').addEventListener('submit',async event=>{
    event.preventDefault();
    if (!work || get('save').disabled) return;
    get('save').disabled = true;
    try {
      const captured = work.owner;
      const entry = reportedTraining.entry(fieldsFromForm(),'reported:'+newProfileId());
      const {entries,revision}=await trainingDb.reviewSnapshot(captured.id);
      entry.decision=entry.reported.standalone?{action:'separate'}:await historyGroups.choose(entry,entries);
      const saved = await trainingDb.addReported(captured.id,captured.datasetId,entry,revision);
      if (!saved) {
        setText('record-review-status','已跳过相近记录。可继续修改或取消。');
        return;
      }
      if (profileStore.active===captured.id) await trainingRecords.reload(entry.decision.target??entry.id);
      work.saved=entry.decision.action;
      dialog.close();
      status('已保存至 '+captured.name+'。');
    } catch (error) {
      setText('record-review-status',error.message);
    } finally { get('save').disabled = false; }
  });
  return {reviewPdf(file,owner,result) {
    return new Promise(resolve=>{
      open('pdf',{...owner,id:owner.profileId},result.data,result.review);
      get('label').value=file.name.slice(0,100);
      work.done=resolve;
    });
  }};
})();
