'use strict';

(() => {
  const get = name => byId('stats-' + name);
  const panel = byId('panel-stats');
  const monthOf = date => new Date(date.getFullYear(), date.getMonth(), 1);
  const shift = (date, count) => new Date(date.getFullYear(), date.getMonth() + count, 1);
  const decimal = new Intl.NumberFormat('zh-CN', {maximumFractionDigits:2});
  const distanceText = meters => decimal.format(meters / 1000) + ' 公里';
  const months = new Intl.DateTimeFormat('zh-CN', {year:'numeric', month:'long'});
  const timeLabel = new Intl.DateTimeFormat('zh-CN', {hour:'2-digit', minute:'2-digit', hour12:false});
  let month = monthOf(new Date());
  let day = localDay(Date.now());
  let dated = [];
  let trend = [];

  const sum=historyStats.sum;

  function between(start, end, entries = dated) {
    return entries.filter(entry => entry.day >= start && entry.day < end);
  }

  function tiles(target, pairs) {
    target.replaceChildren(...pairs.map(([label, value]) => {
      const tile = document.createElement('div');
      const term = document.createElement('dt');
      const detail = document.createElement('dd');
      term.textContent = label;
      detail.textContent = value;
      tile.append(term, detail);
      return tile;
    }));
  }

  function renderTotals(monthEntries, running) {
    const today = new Date();
    const monday = new Date(today.getFullYear(),today.getMonth(),today.getDate() - (today.getDay()+6)%7);
    const nextMonday = new Date(monday.getFullYear(),monday.getMonth(),monday.getDate()+7);
    const yearStart = new Date(today.getFullYear(),0,1);
    const nextYear = new Date(today.getFullYear()+1,0,1);
    const currentMonth = monthOf(today);
    const mileage = (start, end) => sum(between(localDay(start),localDay(end),running), 'distance') ?? 0;
    const week = mileage(monday,nextMonday);
    const duration = sum(monthEntries, 'duration');
    const ascent = sum(monthEntries, 'ascent');
    const weeklyGoal = activeProfile().weeklyKm;
    const pairs = [
      ['本周跑量',distanceText(week)],
      ['本月跑量',distanceText(mileage(currentMonth,shift(currentMonth,1)))],
      ['本季跑量',distanceText(mileage(new Date(today.getFullYear(),Math.floor(today.getMonth()/3)*3,1),
        new Date(today.getFullYear(),Math.floor(today.getMonth()/3)*3+3,1)))],
      ['本年跑量',distanceText(mileage(yearStart,nextYear))],
      ['所选月运动次数',String(monthEntries.length)],
      ['所选月训练计时',duration === null ? '无数据' : formatTime(duration)],
      ['所选月累计爬升',ascent === null ? '无数据' : decimal.format(ascent) + ' 米']
    ];
    if (weeklyGoal) pairs.push(['本周跑量目标',decimal.format(100 * week / (weeklyGoal * 1000)) + '% · ' + weeklyGoal + ' 公里']);
    tiles(get('totals'), pairs);
  }

  function renderDay(entries) {
    const list = get('day-list');
    const matches = entries.filter(entry => entry.day === day);
    get('day-label').textContent = day + ' · ' + (matches.length ? matches.length + ' 条运动记录' : '无运动记录');
    list.replaceChildren(...matches.map(entry => {
      const item = document.createElement('li');
      const button = document.createElement('button');
      button.type = 'button';
      const when=entry.dateOnly||entry.reported&&!entry.reported.clock?'':entry.sourceTime?.slice(11,16)||timeLabel.format(entry.start);
      button.textContent = [when,entry.sport,entry.file].filter(Boolean).join(' · ');
      button.addEventListener('click', () => trainingRecords.open(entry.id));
      item.append(button);
      return item;
    }));
  }

  function renderCalendar(entries) {
    const calendar = get('calendar');
    const count = new Map();
    for (const {day} of entries) count.set(day, (count.get(day) ?? 0) + 1);
    const fragment = document.createDocumentFragment();
    for (const label of ['一','二','三','四','五','六','日']) {
      const weekday = document.createElement('span');
      weekday.textContent = label;
      fragment.append(weekday);
    }
    const offset = (month.getDay() + 6) % 7;
    for (let i = 0; i < offset; i++) {
      const space = document.createElement('span');
      space.setAttribute('aria-hidden','true');
      fragment.append(space);
    }
    const end = new Date(month.getFullYear(),month.getMonth()+1,0).getDate();
    const today = localDay(Date.now());
    for (let date = 1; date <= end; date++) {
      const key = localDay(new Date(month.getFullYear(),month.getMonth(),date));
      const workouts = count.get(key) ?? 0;
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = date;
      button.classList.toggle('has-workout', workouts > 0);
      button.setAttribute('aria-pressed', key === day);
      button.setAttribute('aria-label', key + '，' + workouts + ' 条记录');
      if (key === today) button.setAttribute('aria-current','date');
      if (workouts) {
        const detail = document.createElement('small');
        detail.textContent = workouts + ' 次';
        button.append(detail);
      }
      button.addEventListener('click', () => {
        calendar.querySelector('[aria-pressed=true]')?.setAttribute('aria-pressed','false');
        button.setAttribute('aria-pressed','true');
        day = key;
        renderReport();
        renderDay(entries);
      });
      fragment.append(button);
    }
    get('month-label').textContent = months.format(month);
    get('month').value = localDay(month).slice(0,7);
    calendar.replaceChildren(fragment);
    renderDay(entries);
  }

  function renderHeart(entries) {
    const max = activeProfile().max;
    const hint = get('heart-hint');
    const zones = get('zones');
    zones.replaceChildren();
    if (!max) {
      hint.textContent = '在当前档案设置最大心率后显示区间分布。';
      return;
    }
    const bounds = [...heartSettings.max.bounds.slice(0,-1).map(ratio => Math.ceil(max * ratio - 1e-9)), max + 1];
    const labels = ['低于 50%', '1 区 50–60%', '2 区 60–70%', '3 区 70–80%', '4 区 80–90%', '5 区 90–100%', '高于 100%'];
    const counts = Array(labels.length).fill(0);
    let total = 0;
    for (const entry of entries) {
      for (const [heart, count] of Object.entries(entry.heartCounts)) {
        const next = bounds.findIndex(edge => Number(heart) < edge);
        counts[next === -1 ? labels.length-1 : next] += count;
        total += count;
      }
    }
    hint.textContent = total
      ? '按最大心率 ' + max + ' 次/分归类。本月共 ' + total + ' 个采样，百分比按样本数计算。'
      : '本月无可用于统计的心率采样。';
    if (!total) return;
    zones.replaceChildren(...counts.map((count,i) => {
      const zone = document.createElement('label');
      const label = document.createElement('span');
      const meter = document.createElement('meter');
      const value = document.createElement('span');
      label.textContent = labels[i];
      meter.max = total;
      meter.value = count;
      value.textContent = decimal.format(100 * count / total) + '% · ' + count;
      zone.append(label, meter, value);
      return zone;
    }));
  }

  let reportRows=[];
  const monthEnd=start=>localDay(new Date(start.getFullYear(),start.getMonth()+1,0));
  const present=(value,fn)=>value==null?'—':fn(value);
  const quantity=(value,suffix)=>present(value,n=>decimal.format(n)+suffix);
  const dataButton=(text,handler)=>{
    const button=document.createElement('button');
    button.textContent=text;
    button.onclick=handler;
    return button;
  };
  function recordLinks(list,entries) {
    list.replaceChildren();
    let offset=0;
    function next() {
      list.querySelector('.more')?.remove();
      const limit=Math.min(entries.length,offset+25);
      for (;offset<limit;offset++) {
        const item=entries[offset];
        const text=[item.day,item.sport,present(item.distance,distanceText),item.file].join(' · ');
        const button=dataButton(text,()=>trainingRecords.open(item.id));
        button.className='secondary report-link';
        list.append(button);
      }
      if (offset<entries.length) {
        const button=dataButton('更多记录',next);
        button.className='secondary more';
        list.append(button);
      }
    }
    next();
  }
  function compare(current,previous) {
    if (current==null||!(previous>0)) return '—';
    const percent=(current/previous-1)*100;
    return (percent>0?'+':'')+decimal.format(percent)+'%';
  }
  function renderReport() {
    const period=get('period').value;
    const year=month.getFullYear();
    const yearStart=new Date(year,0,1);
    const quarter=new Date(year,Math.floor(month.getMonth()/3)*3,1);
    const selected=new Date(day+'T12:00:00');
    const monday=new Date(year,selected.getMonth(),selected.getDate()-(selected.getDay()+6)%7);
    const ranges={
      month:[localDay(month),monthEnd(month)],
      quarter:[localDay(quarter),monthEnd(shift(quarter,2))],
      year:[localDay(yearStart),monthEnd(shift(yearStart,11))],
      week:[localDay(monday),localDay(new Date(monday.getFullYear(),monday.getMonth(),monday.getDate()+6))],
      all:[dated.at(-1)?.day,dated[0]?.day],
      custom:[get('from').value,get('to').value]
    };
    const [from,to]=ranges[period];
    const valid=from&&to&&from<=to;
    get('range').hidden=period!=='custom';
    get('report-title').textContent=get('period').selectedOptions[0].textContent;
    reportRows=valid?dated.filter(row=>row.day>=from&&row.day<=to):[];
    const r=historyStats.aggregate(reportRows);
    get('span').textContent=valid?from+' 至 '+to+' · '+activeProfile().name:
      period==='custom'?'请选择有效的起止日期。':'没有带日期的记录。';
    tiles(get('summary'),[
      ['运动次数',String(r.count)],['跑量',present(r.running,distanceText)],['总距离',present(r.distance,distanceText)],
      ['累计运动时间',present(r.duration,formatTime)],['累计爬升',quantity(r.ascent,' 米')],['累计下降',quantity(r.descent,' 米')],
      ['单次最长距离',present(r.longest,distanceText)],['单次最大爬升',quantity(r.highest,' 米')],
      ['平均训练配速',present(r.pace,formatPace)],['平均心率',quantity(r.heart,' 次/分')],
      ['跑步步频',quantity(r.cadence,' 步/分')],['跑步步幅',quantity(r.step,' 米/步')]
    ]);
    const mileage=(start,count)=>historyStats.sum(between(localDay(start),localDay(shift(start,count)))
      .filter(e=>e.sportId==='running'),'distance');
    const annual=compare(mileage(yearStart,12),mileage(shift(yearStart,-12),12));
    const monthly=compare(mileage(month,1),mileage(shift(month,-1),1));
    get('compare').textContent=year+' 年跑量同比 '+annual+' · '+months.format(month)+'跑量环比 '+monthly+
      '。按日历所选自然年和自然月已记录的跑量比较，缺数据或基期为零时显示 —。';
    recordLinks(get('records'),reportRows);
  }
  function drill(index,metric) {
    const monthData=trend[index];
    if (!monthData) return;
    const rows=monthData.entries.filter(e=>metric==='distance'||metric==='pace'?e.sportId==='running'&&
      e.distance>0&&(metric==='distance'||e.duration>0):e.duration>0&&e[metric]>0&&(metric==='heart'||e.sportId==='running'));
    get('drill').hidden=false;
    get('drill-title').textContent=months.format(monthData.start)+' · '+rows.length+' 条记录';
    recordLinks(get('links'),rows);
    get('drill').scrollIntoView({block:'nearest'});
  }
  function filters(items) {
    const sports=[...new Set(items.map(a=>a.sport))].sort();
    const sources=[...new Set(items.flatMap(a=>a.sources))].sort();
    const sport=get('sport').value,source=get('source').value;
    get('sport').replaceChildren(new Option('全部项目',''),...sports.map(s=>new Option(s,s)));
    get('source').replaceChildren(new Option('全部来源',''),...sources.map(s=>new Option(historyModel.types[s],s)));
    get('sport').value=sports.includes(sport)?sport:'';
    get('source').value=sources.includes(source)?source:'';
    return items.filter(item=>(!get('sport').value||item.sport===get('sport').value)&&
      (!get('source').value||item.sources.includes(get('source').value)));
  }
  historyExport.bind(get('export'),()=>reportRows);
  for (const key of ['sport','source']) get(key).onchange=()=>refresh();
  for (const key of ['period','from','to']) get(key).onchange=renderReport;
  get('indicator').onchange=()=>{get('drill').hidden=true;drawTrends();};

  function renderTrend() {
    trend=Array.from({length:12},(_,index)=>{
      const start=shift(month,index-11);
      const entries=between(localDay(start),localDay(shift(start,1)));
      const data=historyStats.aggregate(entries);
      return {...data,start,entries,distance:data.running};
    });
    buildRows(get('trend-rows'),trend.map(row=>[
      months.format(row.start),present(row.distance,distanceText),present(row.pace,formatPace)
    ]));
    buildRows(get('sensor-rows'),trend.map(row=>[
      months.format(row.start),quantity(row.heart,' 次/分'),quantity(row.cadence,' 步/分'),quantity(row.step,' 米')
    ]));
    for (const key of ['trend-rows','sensor-rows']) {
      [...get(key).rows].forEach((row,i)=>{
        const cell=row.cells[0];
        cell.replaceChildren(dataButton(cell.textContent,()=>drill(i,key==='trend-rows'?'distance':get('indicator').value)));
      });
    }
    drawTrends();
  }

  function drawTrend(canvas, mode) {
    if (panel.hidden || !canvas.clientWidth) return;
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    const dpr = Math.min(devicePixelRatio || 1, 3);
    canvas.width = width*dpr;
    canvas.height = height*dpr;
    const ctx = canvas.getContext('2d');
    const theme = getComputedStyle(canvas);
    const muted = theme.getPropertyValue('--muted').trim();
    const line = theme.getPropertyValue('--line').trim();
    const accent = document.documentElement.dataset.theme === 'dark' ? '#d8fa75' : '#476d1a';
    const bars = mode === 'distance';
    const values = trend.map(point => point[mode]);
    const known = values.filter(Number.isFinite);
    ctx.scale(dpr,dpr);
    ctx.font = '12px system-ui';
    ctx.fillStyle = muted;
    const title={distance:'跑量（公里）',pace:'平均配速（分:秒 / 公里）',heart:'平均心率（次/分）',cadence:'平均步频（步/分）',step:'平均步幅（米/步）'};
    ctx.fillText(title[mode],0,15);
    canvas.onclick=null;
    if (!known.length) {
      ctx.textAlign = 'center';
      ctx.fillText('所选时间范围暂无数据',width/2,height/2);
      return;
    }
    const padding=mode==='step'?.05:10;
    const min = bars ? 0 : Math.max(0,Math.min(...known)-padding);
    const max = bars ? Math.max(1000,Math.ceil(Math.max(...known)/1000)*1000) : Math.max(...known)+padding;
    const left = 47, right = width-8, top = 29, bottom = height-27;
    const step = (right-left) / values.length;
    canvas.onclick=event=>{
      const x=event.clientX-canvas.getBoundingClientRect().left;
      if (x>=left&&x<right) drill(Math.floor((x-left)/step),mode);
    };
    const x = index => left + (index+.5)*step;
    const y = value => top + (bottom-top)*(mode==='pace' ? (value-min) : (max-value))/(max-min);
    for (let i = 0; i <= 4; i++) {
      const tick = min + (max-min)*i/4;
      const height = y(tick);
      ctx.strokeStyle = line;
      ctx.beginPath();
      ctx.moveTo(left,height);
      ctx.lineTo(right,height);
      ctx.stroke();
      ctx.fillStyle = muted;
      ctx.textAlign = 'right';
      ctx.fillText(bars ? decimal.format(tick/1000) : mode==='pace'?formatPace(tick).split(' ')[0]:decimal.format(tick), left-5, height+4);
    }
    ctx.textAlign = 'center';
    for (const [index, value] of values.entries()) {
      if (index % 2 === 0 || index === values.length-1 && width >= 480) {
        ctx.fillStyle = muted;
        ctx.fillText(trend[index].start.getMonth()+1 + '月',x(index),bottom+19);
      }
      if (value === null) continue;
      ctx.fillStyle = ctx.strokeStyle = accent;
      if (bars) {
        const barWidth = Math.min(22, step*.67);
        ctx.fillRect(x(index)-barWidth/2,y(value),barWidth,bottom-y(value));
      } else {
        if (index && values[index-1] !== null) {
          ctx.beginPath();
          ctx.lineWidth = 2;
          ctx.moveTo(x(index-1),y(values[index-1]));
          ctx.lineTo(x(index),y(value));
          ctx.stroke();
        }
        ctx.beginPath();
        ctx.arc(x(index),y(value),3.5,0,Math.PI*2);
        ctx.fill();
      }
    }
  }

  function drawTrends() {
    drawTrend(get('distance-chart'),'distance');
    drawTrend(get('pace-chart'),'pace');
    drawTrend(get('sensor-chart'),get('indicator').value);
  }

  function refresh() {
    if (panel.hidden) return;
    get('drill').hidden=true;
    dated = filters(trainingRecords.list()).filter(entry => entry.start !== null)
      .map(entry => ({...entry,day:historyModel.day(entry)})).sort((a,b)=>b.day.localeCompare(a.day));
    const monthEntries = between(localDay(month),localDay(shift(month,1)));
    const running = dated.filter(entry => entry.sportId === 'running');
    renderTotals(monthEntries,running);
    renderCalendar(monthEntries);
    renderHeart(monthEntries);
    renderTrend();
    renderReport();
  }

  function changeMonth(next, selected = localDay(next)) {
    month = next;
    day = selected;
    refresh();
  }

  get('prev').addEventListener('click', () => changeMonth(shift(month,-1)));
  get('next').addEventListener('click', () => changeMonth(shift(month,1)));
  get('month').addEventListener('change', event => {
    const {value} = event.target;
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(value) || !event.target.checkValidity()) return;
    const [year, monthNumber] = value.split('-').map(Number);
    changeMonth(new Date(year,monthNumber-1,1));
  });
  get('today').addEventListener('click', () => changeMonth(monthOf(new Date()),localDay(Date.now())));
  document.addEventListener('running-panel', event => {
    if (event.detail === 'stats') refresh();
  });
  document.addEventListener('training-profile-change', refresh);
  document.addEventListener('training-records-change', refresh);
  new ResizeObserver(drawTrends).observe(get('distance-chart'));
  new MutationObserver(drawTrends).observe(document.documentElement, {
    attributes:true, attributeFilter:['data-theme']
  });
})();
