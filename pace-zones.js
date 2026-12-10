'use strict';

const paceZones = (() => {
  const names = ['恢复跑','有氧耐力跑','稳态跑','乳酸阈值跑','高强度间歇跑','速度训练'];
  const palette = ['#578bbb','#548e58','#8d982b','#bf8d28','#c96646','#b5476e'];
  const ratios = {threshold:[.75,.85,.95,1.05,1.15],mas:[.6,.7,.8,.9,1]};
  const validPace = value => Number.isFinite(value) && value > 0 && value <= 36000;

  function generated(mode, basePace) {
    if (!ratios[mode] || !validPace(basePace)) throw new Error('请输入有效的参考速度或配速。');
    const edges = [null,...ratios[mode].map(fraction => basePace/fraction),null];
    return names.map((name,i) => ({name:'Z'+(i+1)+' '+name, color:palette[i],min:edges[i+1],max:edges[i]}));
  }

  function validate(rows) {
    if (!Array.isArray(rows) || rows.length < 2 || rows.length > 12) throw new Error('请设置 2 至 12 个配速区间。');
    for (const [i,row] of rows.entries()) {
      if (!row || typeof row.name !== 'string' || !row.name.trim() || row.name.trim().length>32 ||
          !/^#[0-9a-f]{6}$/i.test(row.color)) throw new Error('区间名称或颜色无效。');
      if (i===0 ? row.max!==null : !validPace(row.max)) throw new Error('只允许最慢区间的慢端留空。');
      if (i===rows.length-1 ? row.min!==null : !validPace(row.min)) throw new Error('只允许最快区间的快端留空。');
      if (row.min!==null && row.max!==null && row.min>=row.max) throw new Error('区间快端须比慢端更快。');
      if (i && rows[i-1].min!==row.max) {
        throw new Error('第 '+i+' 与第 '+(i+1)+' 个区间'+(rows[i-1].min>row.max?'存在空缺。':'存在重叠。'));
      }
    }
    return rows.map(({name,color,min,max}) => ({name:name.trim(),color,min,max}));
  }

  function dayOK(value) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const stamp = Date.parse(value+'T00:00:00Z');
    return Number.isFinite(stamp) && new Date(stamp).toISOString().slice(0,10)===value;
  }

  function history(source = []) {
    if (!Array.isArray(source)) throw new Error('配速区间历史格式无效。');
    const dates = new Set();
    return source.map(version => {
      if (!version || !dayOK(version.date) || dates.has(version.date) ||
          !['threshold','mas','manual'].includes(version.mode) ||
          (version.mode==='manual' ? version.base!==null : !validPace(version.base))) {
        throw new Error('配速区间生效日期或参考值无效。');
      }
      dates.add(version.date);
      return {date:version.date,mode:version.mode,base:version.base,zones:validate(version.zones)};
    }).sort((a,b) => a.date.localeCompare(b.date));
  }

  function selected(profile, date) {
    const versions = profile?.paceHistory ?? [];
    const historical = versions.findLast(version => version.date<=date);
    if (historical) return {...historical,fallback:false};
    const base = profile?.ltPace;
    return validPace(base) ? {mode:'threshold',base,zones:generated('threshold',base),fallback:true} : null;
  }

  function heart(max) {
    if (!max) return [];
    const edges = [null,...[.50,.60,.70,.80,.90].map(ratio => Math.ceil(max*ratio-1e-9)),max+1,null];
    return ['低于 50%','1 区','2 区','3 区','4 区','5 区','高于最大心率'].map((name,i) => ({
      name,color:palette[Math.min(i,palette.length-1)],min:edges[i],max:edges[i+1]
    }));
  }

  return {generated,validate,history,selected,heart,dayOK};
})();

if (typeof module === 'object') module.exports = paceZones;
