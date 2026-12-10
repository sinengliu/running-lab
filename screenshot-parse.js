'use strict';

const screenshotParse = (() => {
  const number = '(\\d{1,6}(?:[.,]\\d{1,4})?)';
  const clock = String.raw`(\d{1,3}(?:[:：′'’分时]\s*[0-5]?\d){1,2}[″"”秒]?)`;
  const unitNumber = (unit='') => new RegExp(number+'\\s*(?:'+unit+')','i');
  const digits = raw => Number(raw.replace(',','.').replace(/\s/g,''));
  const time = raw => reportedTraining.clock(raw.replace(/\s/g,''));
  const paceClock = /(?<![\d:：])(\d{1,2}\s*[:：′'’分]\s*[0-5]\d)(?![\d:：])/;
  const paceTime = raw => reportedTraining.clock(raw.replace(/\s/g,''),false);
  const readPace = text => {
    const explicit = paceClock.exec(text);
    if (explicit) return paceTime(explicit[1]);
    const separated = /^\s*(\d{1,2})\s+([0-5]\d)(?:\s*[^\da-zA-Z]{0,6})$/u.exec(text);
    return separated ? paceTime(separated[1]+':'+separated[2]) : null;
  };
  const labels = {
    distance:/运动距离|总距离|\b(?:total\s+)?distance\b|距离/i,
    time:/运动时长|运动时间|训练时长|运动用时|运动耗时|总用时|净用时|\b(?:moving time|workout time|duration)\b|^用时(?=\s|[:：]|$)/i,
    elapsed:/经过时间|总耗时|\belapsed(?: time)?\b/i,
    pace:/平均配速|\b(?:average|avg\.?)\s*pace\b|^配速(?=\s|[:：]|$)/i,
    heart:/平均心率|\b(?:average|avg\.?)\s*(?:heart rate|hr)\b/i,
    maxHeart:/最大心率|最高心率|\b(?:maximum|max\.?)\s*(?:heart rate|hr)\b/i,
    cadence:/平均步频|\b(?:average|avg\.?)\s*cadence\b/i,
    step:/平均步幅|平均步长|\b(?:average|avg\.?)\s*step length\b/i,
    ascent:/累计爬升|累计上升|总爬升|\b(?:total ascent|elevation gain)\b/i,
    calories:/消耗热量|消耗能量|卡路里|\bcalories\b|热量/i
  };
  const formats = {
    distance:[unitNumber('公里|km\\b|千米|m\\b|米'),(value,text)=>/公里|km|千米/i.test(text)?digits(value)*1000:digits(value)],
    time:[new RegExp(clock),time],elapsed:[new RegExp(clock),time],pace:[paceClock,paceTime],
    heart:[new RegExp(number),digits],maxHeart:[new RegExp(number),digits],cadence:[new RegExp(number),digits],
    step:[unitNumber('厘米|cm\\b|毫米|mm\\b|米|m\\b'),(value,text)=>digits(value)/(/毫米|mm/i.test(text)?1000:/厘米|cm/i.test(text)?100:1)],
    ascent:[new RegExp(number),digits],calories:[new RegExp(number),digits]
  };
  const dateRe = /(20\d{2})\s*[年.\/\-]\s*(\d{1,2})\s*[月.\/\-]\s*(\d{1,2})(?:日)?(?:\s+([01]?\d|2[0-3])[:：]([0-5]\d))?/;
  function trim(text) {
    return text.normalize('NFKC').replace(/(?<=[\u4e00-\u9fff])\s+(?=[\u4e00-\u9fff])/g,'').trim();
  }
  function parse(pages) {
    const picks = {};
    const splits = new Map();
    const remainders = new Set();
    let sawDistanceSplits = false;
    const add = (key,value,confidence) => {
      if (value===null||value===undefined||typeof value==='number'&&!Number.isFinite(value)) return;
      const limits = reportedTraining.fields[key];
      if (limits&&!(value>=limits[1]&&value<=limits[2])) return;
      const options = picks[key] ??= new Map();
      options.set(value,Math.max(confidence,options.get(value)??0));
    };
    for (const page of pages) {
      const confidence = Number.isFinite(page.confidence)?page.confidence:50;
      const lines = page.text.split(/\r?\n/).map(trim).filter(Boolean);
      const summaryColumn = page.layout==='huawei-summary';
      const kilometerHeader = page.layout==='huawei-splits' || lines.some(line=>/每公里|公里分段|公里\s*配速|\bkm\s+(?:split|pace)|\bsplits?\s*\(km\)/i.test(line));
      let splitBlock = page.layout==='huawei-splits';
      if (summaryColumn && page.column==='left') {
        const summaryTime = lines.findIndex(line=>/运动时间|运动时长/.test(line));
        if (summaryTime>=0) {
          const distance = lines.slice(0,summaryTime).map(line=>/^\s*(\d{1,3}[.,]\d{2})(?:\s*(?:公里|千米|km))?[\s.。、]*$/i.exec(line)).find(Boolean);
          if (distance && page.kilometers) add('distance',digits(distance[1])*1000,confidence+18);
        }
      }
      for (const [i,line] of lines.entries()) {
        const date = dateRe.exec(line);
        if (date) {
          add('date',date[1]+'-'+date[2].padStart(2,'0')+'-'+date[3].padStart(2,'0'),confidence);
          if (date[4]) add('clock',date[4].padStart(2,'0')+':'+date[5],confidence-5);
        }
        if (/(?:户外|室内|自由)跑步|^跑步$|\b(?:outdoor run|running)\b/i.test(line)) add('sport','running',confidence);
        if (/^(?:户外)?步行$|\bwalking\b/i.test(line)) add('sport','walking',confidence);
        if (/^(?:户外)?骑行$|\bcycling\b/i.test(line)) add('sport','cycling',confidence);
        if (/分段|公里\s+配速|\bsplits?\b/i.test(line)) splitBlock = true;
        const remainder = /不足\s*1\s*公里用时\s*(.*)/.exec(line);
        if (remainder) {
          // On Huawei's small tail label the minute separator can disappear during OCR.
          // The final seconds mark and whole-activity reconciliation are both required.
          const compact = /^\s*(\d{1,2})([0-5]\d)\s*["″”]\s*$/.exec(remainder[1]);
          const seconds = readPace(remainder[1]) ?? (compact ? paceTime(compact[1]+':'+compact[2]) : null);
          if (seconds>0) remainders.add(seconds);
        }
        const row = new RegExp('^\\s*(\\d{1,3})\\s+(?:(\\d+(?:[.,]\\d+)?)\\s*(km|公里|米|m)\\s+)?'+clock+'(?:\\s+(\\d{2,3}))?\\s*$','i').exec(line);
        if (splitBlock&&row&&(row[2]||kilometerHeader)) {
          const distance = row[2]?digits(row[2])*(/km|公里/i.test(row[3])?1000:1):1000;
          const seconds = time(row[4]);
          if (distance>0&&seconds>0) {
            const key = Number(row[1]);
            if (page.layout==='huawei-splits') sawDistanceSplits = true;
            const segment = {distance,time:seconds,heart:row[5]?Number(row[5]):null};
            if (!splits.has(key)) splits.set(key,segment);
            else if (JSON.stringify(splits.get(key))!==JSON.stringify(segment)) splits.set(key,null);
          }
          continue;
        }
        for (const [key,pattern] of Object.entries(labels)) {
          const match = pattern.exec(line);
          const [format,convert] = formats[key];
          if (match) {
            const after = line.slice(match.index+match[0].length).split(/\s{2,}/)[0];
            const before = line.slice(0,match.index);
            const same = format.exec(after);
            const leading = /^\s*[\d.,:'′"’″]+\s*(?:公里|米|km|cm|m)?\s*$/i.test(before) ? format.exec(before) : null;
            const nextText = lines[i+1] ?? '';
            const previousText = lines[i-1] ?? '';
            if (summaryColumn && ['time','pace','heart','cadence','step','ascent','calories'].includes(key)) {
              const unitMeasurement = format.exec(previousText);
              const plain = /^\s*(\d+(?:[.,]\d+)?)(?:\s*[^\d.:,].*)?$/.exec(previousText);
              let summaryValue = key==='pace' ? readPace(previousText)
                : unitMeasurement ? convert(unitMeasurement[1],unitMeasurement[0]) : null;
              let score = confidence+25;
              if (key==='step' && summaryValue===null && plain&&digits(plain[1])>=10&&digits(plain[1])<=400) {
                // Huawei uses centimetres for this summary card. Review the inferred unit.
                summaryValue = digits(plain[1])/100;
                score = 72;
              }
              if (key==='calories'&&/总/.test(match[0])) score+=8;
              add(key,summaryValue,score);
              continue;
            }
            const nearby = [nextText,previousText].filter(value=>/^\s*\d/.test(value)&&!dateRe.test(value))
              .map(value=>format.exec(value)).find(Boolean);
            const value = same??leading??nearby;
            if (value) add(key,convert(value[1],value[0]),confidence-(same||leading?0:18));
            else if (key==='distance'||key==='step') {
              const unit = /公里|千米|\bkm\b|厘米|\bcm\b|毫米|\bmm\b|米/i.exec(line);
              const amount = new RegExp('^'+number+'$').exec(nextText) ?? new RegExp(number).exec(after);
              if (unit&&amount) add(key,convert(amount[1],unit[0]),confidence-20);
            }
          } else if (key==='distance'&&!splitBlock&&/^\d+(?:[.,]\d+)?\s*(?:公里|km|千米)\s*$/i.test(line)) {
            const value = format.exec(line);
            if (value) add(key,convert(value[1],value[0]),confidence-12);
          }
        }
      }
    }
    const data = {}, review = {};
    const keys = ['distance','time',...Object.keys(picks).filter(key=>key!=='distance'&&key!=='time')];
    for (const key of keys) {
      const options = picks[key];
      if (!options) continue;
      const [first,...alternatives] = [...options.entries()].sort((a,b)=>b[1]-a[1]);
      if (key==='pace' && data.time && data.distance) {
        const average = 1000*data.time/data.distance;
        if (Math.abs(first[0]-average)>Math.max(8,average*.07)) {
          const consistent = alternatives.findIndex(item=>Math.abs(item[0]-average)<=Math.max(8,average*.07));
          if (consistent>=0) {
            const [replacement] = alternatives.splice(consistent,1);
            alternatives.unshift(first);
            data[key] = replacement[0];
          } else {
            review[key] = {low:true,alternatives:[first[0],...alternatives.map(item=>item[0])]};
            continue;
          }
        }
      }
      data[key] ??= first[0];
      review[key] = {low:first[1]<75||alternatives.length>0,alternatives:alternatives.map(item=>item[0])};
    }
    const fragments = [...splits].sort((a,b)=>a[0]-b[0]).filter(item=>item[1]);
    data.splits = fragments.map(item=>item[1]);
    const splitKm = data.distance ? Math.floor(data.distance/1000) : null;
    const left = splitKm ? Math.round(data.distance - splitKm*1000) : 0;
    const contiguous = fragments.every(([index,record],i)=>index===i+1&&record.distance===1000);
    let estimatedTail = false;
    if (sawDistanceSplits && contiguous && fragments.length===splitKm && left>0 && remainders.size===1) {
      const [seconds] = remainders;
      const summed = fragments.reduce((sum,[,row])=>sum+row.time,seconds);
      if (data.time && Math.abs(data.time-summed)<=Math.max(4,Math.ceil((splitKm+1)/2))) {
        data.splits.push({distance:left,time:seconds,heart:null});
        estimatedTail = true;
      }
    }
    if (splits.size) review.splits = {low:true,alternatives:[],conflict:fragments.length!==splits.size,
      incomplete:sawDistanceSplits&&(!contiguous||fragments.length!==splitKm||left>0&&!estimatedTail),estimatedTail};
    return {data,review};
  }
  return {parse};
})();

if (typeof module === 'object') module.exports = screenshotParse;
