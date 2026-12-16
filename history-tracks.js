'use strict';

const historyTracks=(()=>{
  const num=x=>historyModel.measure(x);
  const within=(v,a,b)=>Number.isFinite(v)&&v>=a&&v<=b?v:null;
  // Parse locally, retaining track segment boundaries. Do not resolve XML entities or linked resources.
  function parse(xml,source,name) {
    if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw new Error('不支持 XML 外部实体或 DTD。');
    const gpx=source==='gpx',root=gpx?'gpx':'TrainingCenterDatabase';
    const rows=[],path=[];
    const parser=new Saxen.Parser();
    let text='',record,lap,point,segment=0,valid=false;
    const invalid=()=>{throw new Error('轨迹 XML 格式无效。');};
    parser.on('error',invalid);
    parser.on('openTag',(full,attrs,decode)=>{
      const key=full.split(':').at(-1);
      if (!path.length) {if (key!==root||valid) invalid();valid=true;}
      path.push(key);
      if (path.length>80) invalid();
      text='';
      if (key===(gpx?'trk':'Activity')) {
        record={name,sport:gpx?'':decode(attrs().Sport??''),points:[],splits:[]};
        segment=0;
      }
      if (!record) return;
      if (key===(gpx?'trkseg':'Track')) segment++;
      if (!gpx&&key==='Lap') lap={stamp:historyModel.stamp(attrs().StartTime)};
      if (key===(gpx?'trkpt':'Trackpoint')) {
        point={segment};
        if (gpx) {
          point.lat=num(attrs().lat);
          point.lon=num(attrs().lon);
        }
      }
    });
    parser.on('text',(value,decode)=>{text+=decode(value);});
    parser.on('cdata',value=>{text+=value;});
    parser.on('closeTag',()=>{
      const key=path.pop(),parent=path.at(-1),value=text.trim();
      text='';
      if (!record) return;
      if (point) {
        if (key===(gpx?'trkpt':'Trackpoint')) {record.points.push(point);point=null;return;}
        if (key===(gpx?'time':'Time')) point.stamp=historyModel.stamp(value);
        const fields=gpx?{hr:'heart',cad:'cadence',power:'power',watts:'power',speed:'speed',ele:'elevation'}:
          {LatitudeDegrees:'lat',LongitudeDegrees:'lon',AltitudeMeters:'elevation',DistanceMeters:'d',
            Cadence:'cadence',Watts:'power',Speed:'speed',RunCadence:'runCadence'};
        if (Object.hasOwn(fields,key)) point[fields[key]]=num(value);
        if (key==='Value'&&parent==='HeartRateBpm') point.heart=num(value);
      } else if (lap) {
        const fields={TotalTimeSeconds:'time',DistanceMeters:'distance',Calories:'calories',
          Cadence:'cadence',AvgWatts:'power',MaxWatts:'maxPower',AvgRunCadence:'runCadence'};
        if (Object.hasOwn(fields,key)) lap[fields[key]]=num(value);
        if (key==='Value'&&parent==='AverageHeartRateBpm') lap.heart=num(value);
        if (key==='Value'&&parent==='MaximumHeartRateBpm') lap.maxHeart=num(value);
        if (key==='Lap') {record.splits.push(lap);lap=null;}
      } else if (key===(gpx?'trk':'Activity')) {
        if (record.points.length||record.splits.length) rows.push(record);
        record=null;
      } else if (gpx&&parent==='trk'&&key==='type') record.sport=value;
      else if (gpx&&parent==='trk'&&key==='name'&&value) record.name=value;
      else if (!gpx&&key==='Id') record.start=historyModel.stamp(value);
    });
    parser.parse(xml);
    if (!valid||path.length||!rows.length) throw new Error('未找到可读取的轨迹或运动 Lap。');
    return rows;
  }
  function haversine(a,b) {
    const rad=Math.PI/180;
    const h=Math.sin((b.lat-a.lat)*rad/2)**2+
      Math.cos(a.lat*rad)*Math.cos(b.lat*rad)*Math.sin((b.lon-a.lon)*rad/2)**2;
    return 12742000*Math.asin(Math.min(1,Math.sqrt(h)));
  }
  const coord=p=>p&&within(p.lat,-90,90)!=null&&within(p.lon,-180,180)!=null;
  const steps=p=>Number.isFinite(p.runCadence)?p.runCadence*2:p.cadence??null;
  function build(raw,source) {
    if (!Array.isArray(raw?.points)||!Array.isArray(raw?.splits)||!raw.points.concat(raw.splits).every(p=>p&&
        typeof p==='object'&&Object.values(p).every(n=>n===null||Number.isFinite(n)))) throw new Error('轨迹记录格式无效。');
    const {points,splits}=raw;
    const info={...historyModel.sportOf(raw.sport),source,file:raw.name,computed:[],
      start:raw.start??splits[0]?.stamp??points.find(p=>p.stamp!=null)?.stamp??null};
    const computed=(key,value)=>{
      if (value==null||info[key]!=null) return;
      info[key]=value;
      info.computed.push(key);
    };
    const all=key=>splits.length&&splits.every(s=>Number.isFinite(s[key]));
    const sum=key=>all(key)?splits.reduce((s,p)=>s+p[key],0):null;
    const weighted=key=>all(key)&&sum('time')>0?splits.reduce((s,p)=>s+p[key]*p.time,0)/sum('time'):null;
    info.distance=sum('distance');
    info.duration=sum('time');
    info.calories=sum('calories');
    for (const key of ['heart','cadence','power']) info[key]=weighted(key);
    if (weighted('runCadence')!=null) info.cadence=2*weighted('runCadence');
    for (const key of ['maxHeart','maxPower']) if (all(key)) info[key]=splits.reduce((m,p)=>Math.max(m,p[key]),0);
    const samples=[],series={pace:[],heart:[],cadence:[],step:[],elevation:[]},heartCounts={};
    let distance=0,connected=0,previous,previousTimed;
    for (const p of points) {
      const same=previous&&previous.segment===p.segment;
      if (same&&coord(previous)&&coord(p)) {distance+=haversine(previous,p);connected++;}
      previous=p;
      if (p.stamp==null||info.start==null||p.stamp<info.start||p.stamp<=previousTimed?.stamp) continue;
      const gap=previousTimed?.segment!==p.segment;
      const t=(p.stamp-info.start)/1000;
      const sample={t,d:p.d??(coord(p)?distance:null),lat:p.lat??null,lon:p.lon??null,speed:p.speed??null,
        heart:within(p.heart,30,240),cadence:within(steps(p),1,300),step:null,power:within(p.power,0,3000),
        elevation:within(p.elevation,-1000,12000),gap};
      if (sample.heart!=null) heartCounts[sample.heart]=(heartCounts[sample.heart]??0)+1;
      const last=samples.at(-1);
      const rate=p.speed??(!gap&&last?.d!=null&&sample.d!=null?(sample.d-last.d)/(t-last.t):null);
      for (const [key,list] of Object.entries(series)) {
        const y=key==='pace'?(rate>0?1000/rate:null):sample[key];
        if (Number.isFinite(y)) list.push({x:t,y,breakBefore:gap||list.at(-1)?.x!==last?.t});
      }
      samples.push(sample);
      previousTimed=p;
    }
    const elapsed=samples.at(-1)?.t??null;
    if (elapsed>0) computed('elapsed',elapsed);
    if (connected) computed('distance',distance);
    else if (points.at(-1)?.d>0) computed('distance',points.at(-1).d);
    const laps=splits.flatMap((p,i)=>{
      if (p.stamp==null||info.start==null) return [];
      const start=(p.stamp-info.start)/1000,end=splits[i+1]?.stamp!=null?(splits[i+1].stamp-info.start)/1000:elapsed;
      return end>start&&start>=0&&end<=elapsed?[{...p,start,end,elapsed:end-start,cadence:steps(p),trigger:''}]:[];
    });
    const analysis=samples.length>1&&elapsed>0?{samples,events:[],laps,elapsed,timer:info.duration,sport:info.sportId}:null;
    if (analysis) {
      const summary=fitAnalysis.summarize(fitAnalysis.timeline(analysis));
      for (const key of ['heart','maxHeart','power','maxPower','cadence','step']) computed(key,summary[key]);
      computed('ascent',summary.gain);
      computed('descent',summary.loss);
    }
    if (info.start==null&&info.distance==null&&info.duration==null&&!points.some(coord)) throw new Error('缺少有效轨迹和运动汇总。');
    const item={...historyModel.validate(info),trackCount:points.length,heartCounts,maxTime:elapsed??0,
      cadenceUnit:info.sportId==='running'?' 步/分':' 次/分'};
    return {item,series,analysis};
  }
  return {parse,build};
})();
