'use strict';

// One numeric summary per activity. Detailed rows live in the curves store only.
const historyModel = (() => {
  const fields = {
    start:['开始时间','运动日期','日期时间','日期','startTime','date','datetime','timestamp'],
    sport:['运动类型','运动项目','类型','项目','sportId','sportType','type'],
    file:['名称','运动名称','标题','label','name','title'],
    distance:['距离(米)','运动距离','距离','里程','distanceM','距离(km)','距离(公里)','公里','distanceKm'],
    duration:['运动用时(秒)','运动时长','运动时间','运动用时','用时','时长','durationSec','durationSeconds','movingTime','time'],
    elapsed:['经过时间(秒)','经过时间','总用时','elapsedTime','elapsedSec'],
    pace:['平均配速(秒/公里)','平均配速','配速','avgPace','paceSecPerKm'],
    heart:['平均心率','心率','avgHeartRate','avgHr','heartRate'],
    maxHeart:['最大心率','maxHeartRate','maxHr'],
    cadence:['平均步频','步频','avgCadence'],
    step:['平均步幅(米)','平均步幅','步幅','stepLength','avgStepLength','步幅(cm)'],
    ascent:['累计爬升(米)','累计爬升','爬升','elevationGain','gain'],
    descent:['累计下降(米)','累计下降','下降','elevationLoss','loss'],
    calories:['热量(千卡)','消耗能量','热量','热量消耗','kcal'],
    power:['平均功率(瓦)','功率','平均功率','avgPower'],
    maxPower:['最大功率(瓦)','最大功率']
  };
  const numeric = Object.keys(fields).slice(3);
  const sports = {running:'跑步',cycling:'骑行',walking:'步行',hiking:'徒步',swimming:'游泳',unknown:'未分类'};
  const types = {fit:'FIT',manual:'手动录入',ocr:'截图 OCR',pdf:'PDF',json:'JSON',xlsx:'Excel',csv:'CSV',gpx:'GPX',tcx:'TCX'};
  const units = {
    start:{date:'日期 / ISO',s:'Unix 秒',ms:'Unix 毫秒',excel:'Excel 序号'},
    distance:{m:'米',km:'公里',mi:'英里'},step:{m:'米',cm:'厘米',mm:'毫米'},
    duration:{s:'秒 / 时分秒',ms:'毫秒',min:'分钟',day:'Excel 天'},
    pace:{s:'秒 / 分:秒',min:'分钟',ms:'毫秒',day:'Excel 天'}
  };
  units.elapsed=units.duration;

  function sportOf(input) {
    const name=String(input??'').trim();
    const key=({run:'running',bike:'cycling',biking:'cycling',walk:'walking',swim:'swimming',hike:'hiking',
      '户外跑步':'running','室内跑步':'running','户外跑':'running','室内跑':'running','越野跑':'running',
      '户外骑行':'cycling','行走':'walking','户外步行':'walking'})[name.toLowerCase()] ??
      Object.keys(sports).find(id=>id===name.toLowerCase()||sports[id]===name);
    return Object.hasOwn(sports,key) ? {sportId:key,sport:sports[key]} :
      {sportId:name?'other:'+name.toLowerCase():'unknown',sport:name||sports.unknown};
  }

  function header(value) {return value.normalize('NFKC').toLowerCase().replace(/[\s_()/-]/g,'');}
  // Only select this template for the observed export shape. Do not infer
  // Huawei units from unrelated files that happen to use a similar name.
  const huawei={start:'startTime',sport:'type',distance:'distanceKm',duration:'durationMinutes',
    pace:'avgPaceSecPerKm',heart:'avgHeartRate',maxHeart:'maxHeartRate',cadence:'avgCadence',
    step:'avgStrideLength',ascent:'totalAscent',calories:'caloriesBurned'};
  const isHuawei=columns=>['date',...Object.values(huawei)].every(key=>columns.includes(key));
  const day=entry=>entry.sourceDay??entry.reported?.date??(entry.start==null?'':localDay(entry.start));
  function guess(columns) {
    const mapping={};
    for (const [key,aliases] of Object.entries(fields)) {
      const matches=columns.filter(col=>[key,...aliases].some(alias=>header(alias)===header(col.split('.').at(-1))));
      const column=matches.length===1?matches[0]:'';
      let unit=Object.keys(units[key]??{})[0];
      const label=header(column);
      if (key==='distance'&&/(km|公里)$/.test(label)) unit='km';
      if (key==='step'&&/(cm|厘米)$/.test(label)) unit='cm';
      mapping[key]={column,unit};
    }
    if (isHuawei(columns)) {
      for (const [key,column] of Object.entries(huawei)) mapping[key].column=column;
      Object.assign(mapping.distance,{unit:'km'});
      mapping.duration.unit='min';
      mapping.step.unit='cm';
    }
    return mapping;
  }

  function stamp(input,unit='date') {
    if (input instanceof Date) input=input.toISOString().slice(0,-1); // Spreadsheet dates are wall time.
    let value=String(input??'').trim();
    if (!value) return null;
    if (unit==='excel' && !(value.includes('T'))) {
      value=new Date(Math.round((Number(value)-25569)*86400000)).toISOString().slice(0,-1);
    } else if (['s','ms'].includes(unit)) {
      const n=Number(value)*(unit==='s'?1000:1);
      return Number.isFinite(n)&&Number.isFinite(+new Date(n))?n:null;
    }
    value=value.replace(/年|月|\//g,'-').replace(/日/,'');
    const match=/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T]([01]?\d|2[0-3]):([0-5]\d)(?::([0-5]\d)(\.\d+)?)?(Z|[+-]\d\d:?\d\d)?)?$/.exec(value);
    if (!match) return null;
    const [,year,m,d,h,min,s,frac,zone]=match;
    const date=year+'-'+m.padStart(2,'0')+'-'+d.padStart(2,'0');
    const check=Date.parse(date);
    if (!Number.isFinite(check)||new Date(check).toISOString().slice(0,10)!==date) return null;
    const n=Date.parse(date+'T'+(h||'0').padStart(2,'0')+':'+(min||'00')+':'+(s||'00')+(frac||'')+(zone||''));
    return Number.isFinite(n)?n:null;
  }

  function measure(input,key,unit) {
    if (input instanceof Date && ['duration','elapsed','pace'].includes(key)) {
      return input.getUTCHours()*3600+input.getUTCMinutes()*60+input.getUTCSeconds()+input.getUTCMilliseconds()/1000;
    }
    const text=String(input??'').trim().replace(/：/g,':');
    if (['pace','duration','elapsed'].includes(key)&&/^\d+(?::[0-5]\d){1,2}(?:\.\d+)?$/.test(text)) {
      return text.split(':').reduce((t,x)=>t*60+Number(x),0);
    }
    if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(text)) return null;
    const value=Number(text)*({km:1000,mi:1609.344,ms:.001,min:60,day:86400,cm:.01,mm:.001}[unit]??1);
    return Number.isFinite(value)?value:null;
  }

  function normalize(row,mapping,source,name) {
    const get=key=>mapping[key]?.column?row[mapping[key].column]:null;
    const start=stamp(get('start'),mapping.start.unit);
    const info={start,...sportOf(get('sport')),file:String(get('file')||name).slice(0,512),source,archive:true,
      dateOnly:typeof get('start')==='string'&&!get('start').includes(':')&&mapping.start.unit==='date'};
    const warnings=[];
    if (info.sportId==='running'&&['户外跑步','室内跑步','越野跑'].includes(get('sport'))) info.sport=get('sport');
    if (start!==null && typeof get('start')==='string' && mapping.start.unit==='date') {
      const dated=/^(\d{4}-\d{2}-\d{2})/.exec(get('start'));
      if (dated) {
        info.sourceDay=dated[1];
        info.sourceTime=get('start').trim();
      }
      if (mapping.start.column==='startTime'&&isHuawei(Object.keys(row))&&info.sourceDay!==row.date) warnings.push('日期与开始时间不一致');
    }
    for (const key of numeric) {
      info[key]=measure(get(key),key,mapping[key]?.unit);
      if (info[key]===null && String(get(key)??'').trim()) warnings.push(fields[key][0]);
    }
    if (start===null&&String(get('start')??'').trim()) throw new Error('日期格式无效，请核对日期和单位');
    if (!numeric.some(k=>info[k]!==null)) throw new Error('没有映射到有效运动指标');
    if (start===null&&!mapping.start.column) throw new Error('请指定开始时间列');
    if (warnings.length) info.warnings=warnings;
    return info;
  }

  // Read-only compatibility adapter for V4.0/V4.1. The original summaries are never rewritten.
  function summary(entry) {
    const info={...entry,source:entry.source??'fit'};
    const old=new Map(entry.metrics?.map(([key,value])=>[key,value])??[]);
    for (const key of numeric) {
      let value=entry[key]??entry.reported?.[key];
      if (value==null && !entry.archive && !entry.reported && !entry.schema && key!=='duration'&&key!=='distance') {
        const text=old.get(fields[key][0].split('(')[0])??(key==='calories'?old.get('消耗能量'):null);
        if (text) value=measure(text.split(' ')[0],key);
      }
      info[key]=Number.isFinite(value)?value:null;
    }
    return info;
  }

  function validate(info) {
    if (!info||!['json','xlsx','csv','gpx','tcx'].includes(info.source)||
        ![info.sport,info.sportId,info.file].every(x=>typeof x==='string'&&x.length>0&&x.length<=1024)||
        info.start!==null&&(!Number.isFinite(info.start)||!Number.isFinite(+new Date(info.start)))||
        numeric.some(key=>info[key]!=null&&!Number.isFinite(info[key]))) throw new Error('历史运动记录格式无效。');
    const item={archive:true,source:info.source,start:info.start,sport:info.sport,sportId:info.sportId,
      dateOnly:info.dateOnly===true,file:info.file,heartCounts:{},maxTime:0};
    for (const key of numeric) item[key]=info[key]??null;
    if (info.sourceDay && stamp(info.sourceDay)!==null && /^\d{4}-\d{2}-\d{2}$/.test(info.sourceDay)) item.sourceDay=info.sourceDay;
    if (typeof info.sourceTime==='string'&&info.start!==null&&stamp(info.sourceTime)===info.start) item.sourceTime=info.sourceTime;
    if (Array.isArray(info.warnings)) item.warnings=info.warnings.filter(x=>typeof x==='string');
    if (Array.isArray(info.computed)) item.computed=info.computed.filter(x=>numeric.includes(x));
    return item;
  }

  function entry(info,detail,id) {
    if (!detail||typeof detail!=='object'||!detail.raw||typeof detail.raw!=='object'||
        typeof detail.origin!=='string') throw new Error('缺少来源记录。');
    if (info.source==='tcx'||info.source==='gpx') {
      const {item,series,analysis}=historyTracks.build(detail.raw,info.source);
      return {...item,series,analysis,detail,id};
    }
    return {...validate(info),detail,id,series:{}};
  }
  function metrics(info) {
    return numeric.map(key=>{
      let value=info[key];
      let source=info.computed?.includes(key)?'根据轨迹计算':types[info.source];
      if (key==='pace'&&value===null&&info.distance>0&&info.duration>0) {
        value=info.duration*1000/info.distance;
        source='运动用时 ÷ 距离';
      }
      const label=fields[key][0].split('(')[0];
      const unit={heart:' 次/分',maxHeart:' 次/分',cadence:' 次/分',step:' 米/步',ascent:' 米',descent:' 米',
        power:' 瓦',maxPower:' 瓦',calories:' 千卡'}[key]??'';
      const display=value==null?'无数据':key==='distance'?Number((value/1000).toFixed(4))+' 公里':
        value>=0&&key==='pace'?formatPace(value):value>=0&&['duration','elapsed'].includes(key)?formatTime(value):
        Number(value.toFixed(3))+unit;
      return [label,display,source];
    });
  }
  return {entry,fields,isHuawei,day,numeric,types,units,guess,stamp,measure,normalize,summary,validate,metrics,sportOf};
})();
if (typeof module==='object') module.exports=historyModel;
