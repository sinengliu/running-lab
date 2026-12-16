'use strict';

const historyStats=(()=>{
  const valid=v=>Number.isFinite(v)&&v>=0;
  function sum(items,key) {
    let total=null;
    for (const item of items) if (valid(item[key])) total=(total??0)+item[key];
    return total;
  }
  function weighted(items,key) {
    let total=0,weight=0;
    for (const item of items) {
      if (!(valid(item[key])&&item[key]>0&&item.duration>0)) continue;
      total+=item[key]*item.duration;
      weight+=item.duration;
    }
    return weight?total/weight:null;
  }
  function aggregate(entries) {
    const runs=entries.filter(e=>e.sportId==='running');
    const timed=runs.filter(e=>e.distance>0&&e.duration>0);
    const distance=sum(timed,'distance');
    const peak=key=>entries.reduce((v,e)=>valid(e[key])?Math.max(v??0,e[key]):v,null);
    return {count:entries.length,distance:sum(entries,'distance'),running:sum(runs,'distance'),
      duration:sum(entries,'duration'),ascent:sum(entries,'ascent'),descent:sum(entries,'descent'),
      longest:peak('distance'),highest:peak('ascent'),pace:distance?1000*sum(timed,'duration')/distance:null,
      heart:weighted(entries,'heart'),cadence:weighted(runs,'cadence'),step:weighted(runs,'step')};
  }

  // Review flags never mutate rows or suppress them from the database.
  function flags(a) {
    const problems=[];
    const run=a.sportId==='running';
    const missing=[a.start==null&&'日期',a.sportId==='unknown'&&'运动类型',
      !(a.distance>0)&&'距离',!(a.duration>0)&&'用时'].filter(Boolean);
    if (missing.length) problems.push('缺失关键数据 · '+missing.join('、'));
    if (a.warnings?.length) problems.push('待核对字段 · '+a.warnings.join('、'));
    const outside=(x,min,max)=>x!=null&&(x<min||x>max);
    if (outside(a.heart,30,240)||outside(a.maxHeart,30,240)||
        a.maxHeart!=null&&a.heart!=null&&a.heart>a.maxHeart||
        Object.keys(a.heartCounts??{}).some(h=>outside(Number(h),30,240))) problems.push('异常心率');
    const pace=a.duration>0&&a.distance>0?a.duration*1000/a.distance:null;
    if (run&&(outside(a.pace,100,1800)||outside(pace,100,1800))) problems.push('异常配速');
    if (a.pace!=null&&pace!=null&&Math.abs(a.pace-pace)>Math.max(5,pace*.05)) problems.push('距离、用时与配速不一致');
    if (a.elapsed!=null&&a.duration!=null&&a.elapsed+1<a.duration) problems.push('经过时间短于运动用时');
    if (run&&outside(a.cadence,60,260)) problems.push('异常步频');
    if (run&&outside(a.step,.2,3)) problems.push('异常步幅');
    if (a.ascent!=null&&(a.ascent<0||a.ascent>30000||a.distance>0&&a.ascent>Math.max(100,a.distance*.6))) {
      problems.push('异常累计爬升');
    }
    if (a.descent!=null&&a.descent<0) problems.push('异常累计下降');
    return problems;
  }

  function review(entries) {
    const index=historyGroups.index(entries);
    const result=[];
    for (const entry of entries) {
      const issues=flags(entry);
      const matches=index.candidates(entry);
      if (matches.length) issues.push('疑似重复'+(entry.audit?.events.some(e=>['separate','unlink'].includes(e.action))?' · 已选择独立保留':''));
      if (issues.length) result.push({entry,issues,matches});
    }
    return result;
  }
  return {aggregate,weighted,sum,flags,review};
})();
if (typeof module==='object') module.exports=historyStats;
