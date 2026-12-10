'use strict';

const workoutAnalysis = (() => {
  function speedVariation(model, start, end) {
    let time = 0, sum = 0, squares = 0;
    for (const {point,dt} of fitAnalysis.pieces(model,start,end)) {
      if (point.kind !== 'move') continue;
      time += dt;
      sum += dt*point.speed;
      squares += dt*point.speed**2;
    }
    if (!time || !sum) return null;
    const average = sum/time;
    return 100*Math.sqrt(Math.max(0,squares/time-average**2))/average;
  }

  function endurance(model, start=0, end=model.elapsed) {
    const a = fitAnalysis.distanceAt(model,start);
    const b = fitAnalysis.distanceAt(model,end);
    if (b<=a) return null;
    const half = fitAnalysis.timeAt(model,(a+b)/2);
    const first = fitAnalysis.summarize(model,start,half);
    const second = fitAnalysis.summarize(model,half,end);
    const total = fitAnalysis.summarize(model,start,end);
    const cv = speedVariation(model,start,end);
    const drift = first.heart > 0 && second.heart > 0 ? 100*(second.heart/first.heart-1) : null;
    let decoupling = null;
    const sufficient = total.time>=1800 && first.time>=600 && second.time>=600 && total.time>=.85*total.elapsed
      && cv!==null && cv<=10 && [first,second].every(row => row.heartTime>=.8*row.time
        && row.heart>0 && row.speed>0 && row.elevationDistance>=.8*row.distance
        && (row.gain+row.loss)/row.distance<=.012)
      && Math.abs(second.speed/first.speed-1)<=.1;
    if (sufficient) decoupling = 100*(1-(second.speed/second.heart)/(first.speed/first.heart));
    return {first,second,cv,drift,decoupling};
  }

  function terrain(model,start=0,end=model.elapsed) {
    const names = ['上坡','下坡','平路','地形未知'];
    const bins = names.map(() => fitAnalysis.accumulator());
    const blocks = [];
    for (const part of fitAnalysis.pieces(model,start,end)) {
      if (part.point.kind!=='move') continue;
      const slope = part.distance>=1 && part.z0!==null ? (part.z1-part.z0)/part.distance : null;
      const i = slope===null ? 3 : slope>=.02 ? 0 : slope<=-.02 ? 1 : 2;
      fitAnalysis.accumulate(bins[i],part);
      const prev = blocks.at(-1);
      if (prev?.index===i && prev.end===part.a) prev.end = part.b;
      else blocks.push({index:i,start:part.a,end:part.b,label:names[i]});
    }
    return {rows:bins.map((bin,i)=>({name:names[i],...fitAnalysis.finish(bin)})),blocks};
  }

  function speedCutoff(parts) {
    const ordered = parts.filter(row=>row.speed>0&&row.time>0).sort((a,b)=>a.speed-b.speed);
    const total = ordered.reduce((sum,row)=>sum+row.time,0);
    if (!total) return null;
    let time = 0, low = null, high = null;
    for (const row of ordered) {
      time += row.time;
      if (time>=total*.15) low ??= row.speed;
      if (time>=total*.75) { high = row.speed; break; }
    }
    return low!==null && high!==null && high-low>=.55 && high>=low*1.18 ? (low+high)/2 : null;
  }

  function detect(model) {
    const laps = fitAnalysis.splits(model,{mode:'lap'});
    const timed = model.intervals.filter(point=>point.kind==='move').map(point=>({time:point.b-point.a,speed:point.smooth}));
    const candidates = [
      {source:'FIT 原始 Lap', cutoff:speedCutoff(laps), rows:laps},
      {source:'连续运动及速度差', cutoff:speedCutoff(timed),rows:model.intervals.map(point=>({
        start:point.a,end:point.b,speed:point.smooth,paused:point.kind==='pause',missing:point.kind==='missing'||point.kind==='outlier'
      }))}
    ];
    for (const {source,cutoff,rows} of candidates) {
      if (cutoff===null) continue;
      const merged = [];
      for (const row of rows) {
        const type = row.paused || row.missing ? 'unknown' : row.speed>=cutoff ? 'work' : 'recover';
        const last = merged.at(-1);
        if (last?.type===type && Math.abs(last.end-row.start)<1e-6) last.end=row.end;
        else merged.push({type,start:row.start,end:row.end});
      }
      const groups = merged.filter(row => row.type!=='unknown' && row.end-row.start >= (row.type==='work'?20:10));
      if (groups.filter(row=>row.type==='work').length>=2 &&
          groups.some((row,i)=>row.type==='recover'&&groups[i-1]?.type==='work'&&groups[i+1]?.type==='work')) {
        return {source,groups};
      }
    }
    return {source:'数据不足，未判断为间歇训练',groups:[]};
  }

  function intervalReport(model,groups) {
    const rows = groups.map(group=>({...group,...fitAnalysis.summarize(model,group.start,group.end)}));
    for (const [i,row] of rows.entries()) {
      if (row.type!=='recover' || rows[i-1]?.type!=='work') continue;
      const preceding = rows[i-1];
      // A comparable recovery endpoint requires heart samples near both exact boundaries.
      const at = time => {
        for (const {point} of fitAnalysis.pieces(model,Math.max(0,time-5),time)) {
          if (point.b>=time-1 && Number.isFinite(point.heart)) return point.heart;
        }
        return null;
      };
      const peak = at(preceding.end), finish = at(row.end);
      row.heartDrop = peak!==null && finish!==null ? peak-finish : null;
    }
    const efforts = rows.filter(row=>row.type==='work'&&row.pace!==null);
    const first = efforts[0], last = efforts.at(-1);
    const change = (key,percent=false) => efforts.length>1 && first[key]>0 && last[key]>0
      ? (last[key]-first[key])*(percent?100/first[key]:1) : null;
    return {rows,paceChange:change('pace',true),cadenceChange:change('cadence'),stepChange:change('step')};
  }

  function validateGroups(raw, elapsed) {
    if (!Array.isArray(raw) || raw.length>3000) throw new Error('训练组数无效。');
    const groups = raw.map(item => {
      if (!item || !Number.isFinite(item.start) || !Number.isFinite(item.end)
          || item.start<0 || item.end<=item.start || item.end>elapsed ||
          !['work','recover'].includes(item.type)) throw new Error('训练组时间或类型无效。');
      return {type:item.type,start:item.start,end:item.end};
    }).sort((a,b)=>a.start-b.start);
    if (groups.some((group,i)=>i>0 && groups[i-1].end>group.start)) throw new Error('训练组时间不得重叠。');
    return groups;
  }

  return {endurance,terrain,detect,intervalReport,validateGroups};
})();

if (typeof module === 'object') module.exports = workoutAnalysis;
