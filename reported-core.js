'use strict';

const reportedTraining = (() => {
  const fields = {
    distance:['距离',1,1000000,' 米'], time:['运动用时',1,604800,''], elapsed:['经过时间',1,604800,''],
    pace:['平均配速',30,36000,''], heart:['平均心率',30,240,' 次/分'], maxHeart:['最大心率',30,240,' 次/分'],
    cadence:['平均步频',1,300,' 步/分'], step:['平均步幅',.1,4,' 米/步'],
    ascent:['累计爬升',0,30000,' 米'], calories:['热量',0,50000,' 千卡']
  };
  const number = (value,min,max) => typeof value==='number' && Number.isFinite(value) && value>=min && value<=max;
  const clock = (value,allowHours=true) => {
    const input = String(value??'').trim().replace(/[：]/g,':').replace(/[′'’分]/g,':').replace(/[″"”秒]/g,'')
      .replace(/(?:小时|时)/g,':');
    if (!(allowHours?/^\d{1,4}(?::[0-5]?\d){1,2}$/:/^\d{1,4}:[0-5]?\d$/).test(input)) return null;
    return input.split(':').map(Number).reduce((sum,item)=>60*sum+item,0);
  };
  function validate(record) {
    if (!record || !['ocr','manual','pdf'].includes(record.source) ||
        !['running','walking','cycling','swimming','hiking','unknown'].includes(record.sport) ||
        typeof record.label!=='string' || !record.label.trim() || record.label.trim().length>100 ||
        !paceZones.dayOK(record.date) || typeof record.clock!=='string' ||
        (record.clock&&!/^([01]\d|2[0-3]):[0-5]\d$/.test(record.clock))) throw new Error('请确认运动名称、项目和日期。');
    const out = {source:record.source,sport:record.sport,label:record.label.trim(),date:record.date,clock:record.clock,
      standalone:record.standalone===true};
    for (const [key,[label,min,max]] of Object.entries(fields)) {
      const value = record[key] ?? null;
      if (value!==null&&!number(value,min,max)) throw new Error(label+'数值超出允许范围。');
      out[key] = value;
    }
    if (!out.distance || !out.time) throw new Error('需填写正数的运动距离和运动用时。');
    if (out.elapsed!==null && out.elapsed<out.time) throw new Error('经过时间不得短于运动用时。');
    if (out.heart!==null&&out.maxHeart!==null&&out.heart>out.maxHeart) throw new Error('最大心率不得低于平均心率。');
    if (!Array.isArray(record.splits)||record.splits.length>3000) throw new Error('分段条数无效。');
    out.splits = record.splits.map(row => {
      if (!row||!number(row.distance,1,1000000)||!number(row.time,1,604800)
          || row.heart!==null&&!number(row.heart,30,240)) throw new Error('分段距离、用时或心率无效。');
      return {distance:row.distance,time:row.time,heart:row.heart};
    });
    return out;
  }

  function matches(a,b) {
    if (a.reported?.standalone || b.reported?.standalone ||
        a.start===null||b.start===null||a.sportId!==b.sportId||
        !(a.distance>0&&b.distance>0&&a.duration>0&&b.duration>0)) return false;
    const day = row => row.reported?.date ?? localDay(row.start);
    if (day(a)!==day(b)) return false;
    const exact = row => !row.reported || Boolean(row.reported.clock);
    if (exact(a)&&exact(b)&&Math.abs(a.start-b.start)>15*60*1000) return false;
    return Math.abs(a.distance-b.distance)<=Math.max(35,.012*Math.min(a.distance,b.distance))
      && Math.abs(a.duration-b.duration)<=Math.max(30,.02*Math.min(a.duration,b.duration));
  }

  function preferred(entries) {
    const fits = new Map();
    for (const entry of entries) {
      if (entry.reported || entry.archive || entry.start===null) continue;
      const date = localDay(entry.start);
      if (!fits.has(date)) fits.set(date,[]);
      fits.get(date).push(entry);
    }
    return entries.filter(entry=>!entry.reported ||
      (fits.get(entry.reported.date)??[]).filter(fit=>matches(entry,fit)).length!==1);
  }

  function entry(raw,id) {
    const reported = validate(raw);
    const start = +new Date(reported.date+'T'+(reported.clock||'00:00'));
    if (!Number.isFinite(start)) throw new Error('无法读取运动日期。');
    const sports = {running:'跑步',walking:'步行',cycling:'骑行',swimming:'游泳',hiking:'徒步',unknown:'运动记录'};
    const source = reported.source==='pdf'?'PDF · 用户确认':reported.source==='ocr'?'截图 OCR · 用户确认':'手动录入';
    const metrics = Object.entries(fields).map(([key,[name,,,unit]])=>{
      const value = reported[key] ?? (key==='pace'?1000*reported.time/reported.distance:null);
      const shown = value===null?'无数据':key==='pace'?formatPace(value):
        key==='time'||key==='elapsed'?formatTime(value):
        key==='distance'?(value/1000).toLocaleString('zh-CN',{maximumFractionDigits:3})+' 公里':value+unit;
      return [name,shown,key==='pace'&&reported.pace===null?'运动用时 ÷ 距离':source];
    });
    return {
      id, file:reported.label, start, sport:sports[reported.sport],sportId:reported.sport,
      distance:reported.distance,duration:reported.time,ascent:reported.ascent,
      source:reported.source,metrics,reported,series:{},maxTime:0,heartCounts:{}
    };
  }

  return {fields,clock,validate,matches,preferred,entry};
})();

if (typeof module === 'object') module.exports = reportedTraining;
