'use strict';

const historyGroups=(()=>{
  function matches(a,b) {
    if (a.start==null||b.start==null||a.sportId!==b.sportId||
        !(a.distance>0&&b.distance>0)) return false;
    const durationA=a.duration??a.elapsed, durationB=b.duration??b.elapsed;
    if (!(durationA>0&&durationB>0)) return false;
    const shorter=Math.min(durationA,durationB);
    const dateOnly=r=>r.dateOnly||r.reported&&!r.reported.clock;
    if (dateOnly(a)||dateOnly(b)) {
      if (historyModel.day(a)!==historyModel.day(b)) return false;
    } else if (Math.abs(a.start-b.start)>1000*Math.min(900,shorter*.5)) return false;
    return Math.abs(a.distance-b.distance)<=Math.max(35,.012*Math.min(a.distance,b.distance))
      && Math.abs(durationA-durationB)<=Math.max(30,.02*shorter);
  }

  // Nearby timestamp and calendar day indexes include date-only and midnight crossings.
  function index(items=[]) {
    const days=new Map(), buckets=new Map();
    function put(map,key,item) {
      if (!map.has(key)) map.set(key,[]);
      map.get(key).push(item);
    }
    function add(item) {
      if (item.start==null) return;
      put(days,historyModel.day(item),item);
      put(buckets,Math.floor(item.start/900000),item);
    }
    function candidates(item) {
      const k=Math.floor(item.start/900000);
      const nearby=new Set([...(days.get(historyModel.day(item))??[]),
        ...[k-1,k,k+1].flatMap(key=>buckets.get(key)??[])]);
      return [...nearby].filter(other=>other.id!==item.id && matches(item,other));
    }
    items.forEach(add);
    return {add,candidates};
  }
  const priority=item=>item.source==='fit'?4:item.trackCount?3:item.archive?2:1;
  function combined(items) {
    const [best,...rest]=[...items].sort((a,b)=>priority(b)-priority(a));
    const info={...best,members:items.map(item=>item.id),sources:[...new Set(items.map(item=>item.source))]};
    const subtype=rest.find(item=>item.sportId==='running'&&item.sport!=='跑步');
    if (best.sport==='跑步'&&subtype) info.sport=subtype.sport;
    const sourceDate=rest.find(item=>item.sourceDay&&item.start===best.start);
    if (sourceDate&&!info.sourceDay) {
      info.sourceDay=sourceDate.sourceDay;
      info.sourceTime=sourceDate.sourceTime;
    }
    const extra=[];
    for (const key of historyModel.numeric) {
      if (info[key]!=null) continue;
      const donor=rest.find(item=>item[key]!=null);
      if (!donor) continue;
      info[key]=donor[key];
      extra.push([key,donor.source]);
    }
    if (extra.length) info.supplements=extra;
    return info;
  }
  function preferred(entries) {
    const groups=new Map();
    // Preserve V4.1's existing implicit FIT preference for old, undecided rows only.
    const legacy=reportedTraining.preferred(entries.filter(e=>(!e.audit||e.audit.legacyFit)&&!e.archive));
    const visible=new Set(legacy.map(e=>e.id));
    const fits=new Map();
    for (const fit of legacy.filter(e=>!e.reported&&e.start!=null)) {
      const day=localDay(fit.start);
      if (!fits.has(day)) fits.set(day,[]);
      fits.get(day).push(fit);
    }
    for (const item of entries) {
      let group=item.audit?.group??item.id;
      if (!item.audit&&!item.archive&&!visible.has(item.id)) {
        const fit=fits.get(item.reported.date)?.find(other=>reportedTraining.matches(item,other));
        if (fit) group=fit.audit?.group??fit.id;
      }
      if (!groups.has(group)) groups.set(group,[]);
      groups.get(group).push(item);
    }
    return [...groups.values()].map(combined);
  }

  function log(item,action,group=null,peer=null) {
    const legacyFit=action!=='unlink'&&(item.audit?.legacyFit??Boolean(!item.audit&&item.profileId&&item.digest));
    item.audit={group,legacyFit,events:[...(item.audit?.events??[]),{action,at:Date.now(),peer}]};
  }
  function validate(audit) {
    if (!audit) return;
    if (audit.group!==null&&(typeof audit.group!=='string'||!/^[a-f0-9]{32}$/.test(audit.group)) ||
        !Array.isArray(audit.events)||!audit.events.length||
        audit.events.some(e=>!['import','separate','merge','unlink','annotate','reparse','deletePeer'].includes(e?.action)
        ||!Number.isFinite(e.at)||!Number.isFinite(+new Date(e.at))||e.peer!=null&&typeof e.peer!=='string')) throw new Error('合并历史格式无效。');
    return audit;
  }
  function describe(item) {
    return [historyModel.day(item),item.dateOnly||item.reported&&!item.reported.clock?'':new Date(item.start).toTimeString().slice(0,8),
      item.sport,historyModel.types[item.source??'fit'],Number((item.distance/1000).toFixed(3))+' 公里',
      formatTime(item.duration??item.elapsed),item.file].filter(Boolean).join(' · ');
  }
  async function choose(item,previous) {
    const candidates=index(preferred(previous.map(historyModel.summary))).candidates(item);
    if (!candidates.length) return {action:'import'};
    const dialog=byId('duplicate-dialog'), target=byId('duplicate-target');
    byId('duplicate-title').textContent=describe(item);
    target.replaceChildren(...candidates.map(entry=>new Option(describe(entry),entry.id)));
    const update=()=>{byId('duplicate-description').textContent=target.selectedOptions[0].textContent;};
    target.onchange=update;
    update();
    return new Promise(resolve=>{
      dialog.returnValue='skip';
      dialog.onclose=()=>resolve({action:dialog.returnValue,target:target.value});
      dialog.showModal();
    });
  }
  return {index,matches,preferred,log,validate,describe,choose};
})();
if (typeof module==='object') module.exports=historyGroups;
