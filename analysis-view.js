'use strict';

(() => {
  const el = byId;
  const get = key => el('split-'+key);
  const precision = new Intl.NumberFormat('zh-CN',{maximumFractionDigits:2});
  const blank = '—';
  const n = (value, unit='') => typeof value==='number' && Number.isFinite(value) ? precision.format(value)+unit : blank;
  const duration = value => Number.isFinite(value) ? formatTime(value) : blank;
  const pace = value => Number.isFinite(value) ? formatPace(value) : blank;
  const ratio = (x,d) => d>0&&Number.isFinite(x) ? n(100*x/d,'%') : blank;
  const columns = [
    ['distance','距离',v=>n(v,' 米')],['cumulative','累计有效距离（采样）',v=>n(v,' 米')],
    ['time','运动用时',duration],['elapsed','经过时间',duration],['pause','暂停',duration],
    ['still','静止',duration],['missing','缺失 / 异常',duration],['cumulativeTime','累计有效用时（采样）',duration],
    ['pace','平均配速',pace],['fastest','最快有效配速',pace],['speed','平均速度',v=>n(v===null?null:v*3.6,' 公里/时')],
    ['heart','平均心率',v=>n(v,' 次/分')],['maxHeart','最高心率',n],['minHeart','最低有效心率',n],
    ['heartRatio','占最大心率',v=>n(v,'%')],['heartZones','心率区间（有效采样时间）',v=>v||blank],
    ['cadence','平均步频',n],['maxCadence','最高步频',n],['step','平均步幅',v=>n(v,' 米/步')],
    ['vertical','垂直振幅',v=>n(v,' 毫米')],['verticalRatio','垂直比率',v=>n(v,'%')],
    ['contact','触地时间',v=>n(v,' 毫秒')],['balance','触地平衡',v=>n(v,'%')],
    ['z0','起始海拔',v=>n(v,' 米')],['z1','结束海拔',v=>n(v,' 米')],
    ['gain','累计爬升',v=>n(v,' 米')],['loss','累计下降',v=>n(v,' 米')],['net','净海拔变化',v=>n(v,' 米')],
    ['grade','平均坡度',v=>n(v,'%')],['power','平均功率',v=>n(v,' 瓦')],['maxPower','最高功率',v=>n(v,' 瓦')],
    ['powerWeight','功率体重比',v=>n(v,' 瓦/公斤')],['paceHeart','配速与心率',v=>v||blank]
  ];
  const metrics = ['pace','heart','cadence','step','gain'];
  const sections = ['lab-splits','analysis-heart','analysis-pace','analysis-form','analysis-special'];
  const selectionModes = {heart:'time',pace:'time'};
  const pageSize = 40;
  let activity, model, rows = [], ordered = [], groups = [], hills = [], selected = null, localRange = null;
  let groupsSource = '', offset = 0, chartHits = [];
  const defaults = ['distance','time','pace','heart','cadence','step','gain'];
  let visible = defaults;
  try {
    const saved = JSON.parse(localStorage.getItem('running-lab-split-columns'));
    if (Array.isArray(saved) && saved.length) visible = saved.filter(key=>columns.some(col=>col[0]===key));
    if (!visible.length) visible = defaults;
  } catch {}

  const day = start => start===null ? localDay(Date.now()) : localDay(start);
  const workoutBounds = () => localRange ?? [0,model.elapsed];

  function table(target, headings, records) {
    const head = document.createElement('thead');
    const header = head.insertRow();
    for (const title of headings) {
      const cell = document.createElement('th');
      cell.scope = 'col';
      cell.textContent = title;
      header.append(cell);
    }
    const body = document.createElement('tbody');
    for (const cells of records) {
      const row = body.insertRow();
      for (const value of cells) {
        const cell = row.insertCell();
        if (value instanceof Node) cell.append(value);
        else cell.textContent = value;
      }
    }
    target.replaceChildren(head,body);
    return body;
  }

  function tiles(target,pairs) {
    target.replaceChildren(...pairs.map(([label,value])=>{
      const tile = document.createElement('div');
      const term = document.createElement('dt');
      const detail = document.createElement('dd');
      term.textContent = label;
      detail.textContent = value;
      tile.append(term,detail);
      return tile;
    }));
  }

  function button(label,handler) {
    const item = document.createElement('button');
    item.type = 'button';
    item.className = 'secondary';
    item.textContent = label;
    item.addEventListener('click',handler);
    return item;
  }

  function heartBreakdown(row) {
    const zones = paceZones.heart(activeProfile()?.max);
    return zones.map(zone => {
      const time = Object.entries(row.hearts ?? {}).reduce((sum,[heart,dt]) =>
        Number(heart)>=(zone.min??-Infinity)&&Number(heart)<(zone.max??Infinity)?sum+dt:sum,0);
      return time>0 ? zone.name+' '+duration(time) : '';
    }).filter(Boolean).join(' · ');
  }

  function displayRow(row) {
    const max = activeProfile()?.max;
    const weight = activeProfile()?.weight;
    const result = {...row};
    if (row.device && get('basis').value==='device') {
      for (const [key,value] of Object.entries(row.device)) {
        if (value!==null && ['distance','time','elapsed','heart','maxHeart','cadence','maxCadence','step','gain','loss',
          'power','maxPower','vertical','verticalRatio','contact','balance'].includes(key)) result[key]=value;
      }
      if (row.device.speed>0) result.fastest = 1000/row.device.speed;
      if (result.distance>0&&result.time>0) {
        result.pace = 1000*result.time/result.distance;
        result.speed = result.distance/result.time;
      }
    }
    result.missing = Number.isFinite(row.missing) ? row.missing+row.outlier : null;
    result.heartRatio = max && result.heart!==null && Number.isFinite(result.heart) ? 100*result.heart/max : null;
    result.heartZones = heartBreakdown(row);
    result.powerWeight = weight && Number.isFinite(result.power) ? result.power/weight : null;
    result.paceHeart = result.pace>0&&result.heart>0 ? pace(result.pace)+' · '+n(result.heart,' 次/分') : '';
    return result;
  }

  function parseRange() {
    const mode = get('mode').value;
    const axis = get('axis').value;
    const from = Number(get('from').value||0);
    const to = get('to').value==='' ? null : Number(get('to').value);
    const max = axis==='distance' ? model.distance : model.elapsed;
    if (from<0 || from>max || to!==null&&(to<=from||to>max+1e-6)) throw new Error('起止范围超出有效 '+n(max, axis==='time'?' 秒':' 米')+'。');
    const direct = ['distance','time','lap'].includes(mode);
    const actual = direct ? mode : 'distance';
    const size = Number(direct ? get('custom').value : mode);
    if (actual!=='lap' && !(size>=(actual==='time'?1:10))) throw new Error('分段至少为 10 米或 1 秒。');
    return {mode:actual,size,axis,from,to};
  }

  function refreshSplits() {
    if (!activity) return;
    rows = [];
    selected = null;
    get('detail').hidden = true;
    offset = 0;
    get('custom-field').hidden = !['distance','time'].includes(get('mode').value);
    try {
      if (model) {
        rows = fitAnalysis.splits(model,parseRange()).map((row,i)=>({
          ...row, number:i+1
        }));
        let elapsed = rows[0]?.start>0 ? fitAnalysis.summarize(model,0,rows[0].start).time : 0;
        let previousEnd = rows[0]?.start ?? 0;
        for (const row of rows) {
          if (row.start>previousEnd) elapsed += fitAnalysis.summarize(model,previousEnd,row.start).time;
          elapsed += row.time;
          row.cumulativeTime = elapsed;
          previousEnd = row.end;
        }
      } else if ((activity.reported?.splits??activity.splitRows)?.length) {
        let cumulative = 0, cumulativeTime = 0;
        rows = (activity.reported?.splits??activity.splitRows).map((row,i)=>({
          ...row, number:i+1, cumulative:(cumulative=Number.isFinite(row.distance)&&cumulative!==null?cumulative+row.distance:null),
          cumulativeTime:(cumulativeTime=Number.isFinite(row.time)&&cumulativeTime!==null?cumulativeTime+row.time:null),
          pace:row.time>0&&row.distance>0?1000*row.time/row.distance:null
        }));
      }
      get('status').textContent = rows.length ? rows.length+' 个分段' :
        model?.laps.length===0 && get('mode').value==='lap' ? '该 FIT 无可用的原始 Lap。' :
        '当前范围没有可分析的分段。';
    } catch (error) { get('status').textContent = error.message; }
    renderTable();
  }

  function formatColumn(row,col) {
    const value = col[2](row[col[0]]);
    if (value===blank) return value;
    if (col[0]==='step'&&row.estimatedStep>0&&!(row.device?.step>0&&get('basis').value==='device')) return value+'（含估算）';
    if (col[0]==='distance'&&row.estimatedDistance>0&&!(row.device?.distance!==null&&row.device?.distance!==undefined&&get('basis').value==='device')) return value+'（含估算）';
    return value;
  }

  function renderTable() {
    const cols = columns.filter(col=>visible.includes(col[0]));
    const adjusted = rows.map(displayRow);
    const sort = get('sort').value;
    ordered = sort ? [...adjusted].sort((a,b)=>{
      const from = a[sort], to = b[sort];
      if (!Number.isFinite(from)) return Number.isFinite(to)?1:a.number-b.number;
      if (!Number.isFinite(to)) return -1;
      return (sort==='pace'?from-to:to-from)||a.number-b.number;
    }) : adjusted;
    const current = ordered.slice(offset,offset+pageSize);
    const body = table(get('table'),['段',...cols.map(col=>col[1])],current.map(row=>[
      button(String(row.number),()=>select(row.number)),...cols.map(col=>formatColumn(row,col))
    ]));
    const paces = adjusted.filter(row=>row.pace>0).map(row=>row.pace);
    const hearts = adjusted.filter(row=>row.maxHeart>0).map(row=>row.maxHeart);
    const fast = Math.min(...paces), slow = Math.max(...paces), high = Math.max(...hearts);
    for (const [i,row] of current.entries()) {
      body.rows[i].classList.toggle('fast-split',row.pace===fast&&fast<slow);
      body.rows[i].classList.toggle('slow-split',row.pace===slow&&fast<slow);
      body.rows[i].classList.toggle('high-split',row.maxHeart===high);
      body.rows[i].classList.toggle('selected-split',selected===row.number);
      const marks = [row.pace===fast&&fast<slow?'最快':null,row.pace===slow&&fast<slow?'最慢':null,row.maxHeart===high?'最高心率':null].filter(Boolean);
      body.rows[i].cells[0].firstChild.setAttribute('aria-label','第 '+row.number+' 段'+(marks.length?' · '+marks.join(' · '):''));
    }
    el('split-pages').replaceChildren();
    if (ordered.length>pageSize) {
      const prev = button('上一页',()=>{ offset-=pageSize; renderTable(); });
      const next = button('下一页',()=>{ offset+=pageSize; renderTable(); });
      prev.disabled = offset===0;
      next.disabled = offset+pageSize>=ordered.length;
      el('split-pages').append(prev,document.createTextNode((offset+1)+'–'+Math.min(offset+pageSize,ordered.length)+' / '+ordered.length),next);
    }
    const enabled = ordered.length>0;
    get('csv').disabled = get('image').disabled = !enabled;
    drawChart();
  }

  function select(number) {
    const row = rows.find(item=>item.number===number);
    if (!row) return;
    selected = number;
    const shown = displayRow(row);
    const basis = row.device&&get('basis').value==='device' ? '优先使用设备原始 Lap（其余为复算）'
      : model?'有效采样复算':'用户确认的汇总数据';
    get('detail').hidden = false;
    get('detail-title').textContent = '第 '+number+' 段 · '+basis;
    tiles(get('detail-values'),columns.map(col=>[col[1],formatColumn(shown,col)]));
    get('curve').hidden = get('analyze').hidden = !model;
    renderTable();
  }

  function drawChart() {
    const canvas = get('chart');
    if (!canvas.clientWidth) return;
    const w = canvas.clientWidth,h = canvas.clientHeight,dpr = Math.min(devicePixelRatio||1,2);
    canvas.width = w*dpr; canvas.height = h*dpr;
    const ctx = canvas.getContext('2d');
    ctx.scale(dpr,dpr);
    ctx.font = '12px system-ui,sans-serif';
    const css = getComputedStyle(canvas);
    ctx.fillStyle = css.getPropertyValue('--muted');
    const key = get('metric').value;
    const column = columns.find(col=>col[0]===key);
    const items = ordered.slice(offset,offset+pageSize);
    const values = items.map(row=>row[key]).filter(Number.isFinite);
    chartHits = [];
    get('chart-hint').textContent = values.length ? '点击柱形查看分段。'+(key==='pace'?'更快的配速在上方。':'') : '该指标无可绘制数据。';
    if (!values.length) return;
    const fast = key==='pace';
    const min = fast ? Math.max(0,Math.min(...values)-5) : 0;
    const max = Math.max(min+1,Math.max(...values)+(fast?5:0));
    const left = 48, bottom = h-29, top = 17, step = (w-left-5)/items.length;
    ctx.textBaseline = 'middle';
    for (let i=0;i<=3;i++) {
      const v = min+(max-min)*i/3;
      const y = top+(bottom-top)*(fast?i/3:1-i/3);
      ctx.fillStyle = css.getPropertyValue('--muted');
      ctx.fillText(fast ? pace(v).split(' ')[0] : n(v),2,y);
      ctx.strokeStyle = css.getPropertyValue('--line');
      ctx.beginPath(); ctx.moveTo(left,y); ctx.lineTo(w,y); ctx.stroke();
    }
    for (const [i,row] of items.entries()) {
      const x = left+i*step;
      const value = row[key];
      if (!Number.isFinite(value)) continue;
      const y = top+(bottom-top)*(fast?(value-min)/(max-min):(max-value)/(max-min));
      ctx.fillStyle = row.number===selected ? '#b46a41' : '#749944';
      ctx.fillRect(x+step*.12,y,step*.76,Math.max(2,bottom-y));
      chartHits.push({x1:x,x2:x+step,number:row.number});
      if (items.length<=12 || i%5===0) ctx.fillText(String(row.number),x,h-12);
    }
    canvas.setAttribute('aria-label','分段'+column[1]+'柱状图');
  }

  function exportCsv() {
    const csvCell = value => '"'+String(value).replaceAll('"','""')+'"';
    const headings = ['分段','数据依据',...columns.map(col=>col[1])];
    const data = ordered.map(row=>[row.number,row.device&&get('basis').value==='device'?'设备 Lap 优先':model?'复算':'确认汇总',
      ...columns.map(col=>formatColumn(row,col))]);
    const csv = [headings,...data].map(row=>row.map(csvCell).join(',')).join('\r\n');
    saveDownload(new Blob(['\ufeff',csv],{type:'text/csv;charset=utf-8'}),'running-lab-splits.csv');
  }

  function exportImage() {
    const canvas = document.createElement('canvas');
    const snapshot = ordered.slice(offset,offset+pageSize);
    canvas.width = 960;
    canvas.height = 180+snapshot.length*40;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#182b22'; ctx.fillRect(0,0,canvas.width,canvas.height);
    ctx.fillStyle = '#d8fa75'; ctx.font = 'bold 35px system-ui'; ctx.fillText('Running Lab · 分段报告',35,55);
    ctx.fillStyle = '#f2f7e9'; ctx.font = '20px system-ui';
    ctx.fillText(day(activity.start)+' · '+activity.sport+' · 第 '+(offset+1)+'–'+(offset+snapshot.length)+' 行 / '+ordered.length,35,101);
    const xs = [35,112,270,480,650,806];
    const col = ['段','距离（米）','平均配速','运动用时','平均心率','爬升（米）'];
    col.forEach((label,i)=>ctx.fillText(label,xs[i],149));
    for (const [i,row] of snapshot.entries()) {
      const labels = [row.number,n(row.distance),pace(row.pace),duration(row.time),n(row.heart),n(row.gain)];
      labels.forEach((label,j)=>ctx.fillText(String(label),xs[j],190+i*40));
    }
    canvas.toBlob(blob=>{ if (blob) saveDownload(blob,'running-lab-splits.png'); },'image/png');
  }

  function zonePanel(metric) {
    const body = el('analysis-'+metric+'-body');
    const mode = selectionModes[metric];
    const profile = activeProfile();
    const useCurrent = el('zone-version').value==='current';
    const version = metric==='pace' ? paceZones.selected(profile,useCurrent?day(null):day(activity.start)) : null;
    const zones = metric==='pace'?version?.zones:paceZones.heart(profile.max);
    if (!zones?.length) {
      body.textContent = metric==='pace'?'请在配速区间或个人档案设置参考配速。':'请在当前档案设置最大心率。';
      return;
    }
    const [start,end] = workoutBounds();
    const {rows:bins,total} = fitAnalysis.distribution(model,zones,metric,el('zone-smoothing').value==='smooth',start,end);
    const eligible = metric==='pace' ? 'time' : 'heartTime';
    const time = bins.reduce((sum,row)=>sum+row[eligible],0);
    const meters = bins.reduce((sum,row)=>sum+row.distance,0);
    const basis = total.elapsed-total.pause;
    const hint = document.createElement('p');
    hint.className = 'hint';
    const setup = metric==='pace' ? (version.fallback?'缺少对应日期的历史设置，使用档案当前阈值默认方案。':version.date+' 生效的配速方案。') :
      '最大心率 '+profile.max+' 次/分。静止时的有效心率可计入时间。';
    hint.textContent = setup+' '+(localRange?'局部区间。':'全程。')+'有效覆盖 '+ratio(time,basis)+
      ' · 经过 '+duration(total.elapsed)+(model.timer!==null&&!localRange?' · FIT 计时 '+duration(model.timer):'')+' · 有效运动 '+duration(total.time)+' · 已识别暂停 '+duration(total.pause)+
      ' · 静止 '+duration(total.still)+' · 缺失 '+duration(total.missing)+' · 异常 '+duration(total.outlier)+
      (model.hasTimerEvents?'。':'。该文件没有显式计时器事件，采样中断列为缺失。');
    const actions = document.createElement('div');
    actions.className = 'lab-actions';
    for (const value of ['time','distance']) {
      const control = button(value==='time'?'时间分布':'距离分布',()=>{ selectionModes[metric]=value; zonePanel(metric); });
      control.setAttribute('aria-pressed',mode===value);
      actions.append(control);
    }
    if (localRange) actions.append(button('恢复全程',()=>{localRange=null;refreshAnalyses();}));
    const chart = document.createElement('div');
    chart.className = 'zone-bars';
    for (const row of bins) {
      const value = mode==='time'?row[eligible]:row.distance;
      const denominator = mode==='time'?time:meters;
      const bar = document.createElement('div');
      const title = document.createElement('span');
      const track = document.createElement('span');
      const fill = document.createElement('span');
      const label = document.createElement('span');
      title.textContent = row.name;
      track.className = 'zone-track';
      fill.style.backgroundColor = row.color;
      fill.style.width = (denominator>0?100*value/denominator:0)+'%';
      label.textContent = ratio(value,denominator);
      track.append(fill);
      bar.append(title,track,label);
      chart.append(bar);
    }
    const scroller = document.createElement('div');
    scroller.className = 'analysis-table';
    scroller.tabIndex = 0;
    const grid = document.createElement('table');
    scroller.append(grid);
    table(grid,['区间','时间','距离','时间占比','距离占比','平均心率','平均步频','平均步幅'],
      bins.map(row=>[row.name,duration(row[eligible]),n(row.distance,' 米'),ratio(row[eligible],time),ratio(row.distance,meters),
        n(row.heart),n(row.cadence),n(row.step,' 米/步')+(row.estimatedStep?'（含估算）':'')]));
    body.replaceChildren(hint,actions,chart,scroller);
  }

  function form() {
    const total = fitAnalysis.summarize(model,...workoutBounds());
    const keys = ['cadence','maxCadence','step','vertical','verticalRatio','contact','balance'];
    tiles(el('analysis-form-values'), columns.filter(col=>keys.includes(col[0])).map(col=>[col[1],formatColumn(total,col)]));
    el('analysis-form-note').textContent = '按有效采样时间加权。'+activity.cadenceUnit.trim()+'为当前记录步频单位；步幅统一使用单步长度。';
  }

  function intervals() {
    const report = workoutAnalysis.intervalReport(model,groups);
    el('interval-source-analysis').textContent = groupsSource+'。训练组的计时范围为经过用时扣除已识别暂停，运动用时仅含有效运动采样；可保存手动标记，重新打开记录后继续分析。';
    table(el('rep-table'),['起止经过时间','类型','距离','运动用时','计时范围','经过用时','暂停','配速','心率','步频','步幅','恢复心率下降','调整'],
      report.rows.map((row,i)=>{
        const type = document.createElement('select');
        type.setAttribute('aria-label','第 '+(i+1)+' 组训练类型');
        type.replaceChildren(new Option('工作','work'),new Option('恢复','recover'));
        type.value = row.type;
        type.addEventListener('change',()=>{ groups[i].type=type.value; intervals(); });
        return [duration(row.start)+'–'+duration(row.end),type,n(row.distance,' 米'),duration(row.time),
          duration(row.elapsed-row.pause),duration(row.elapsed),duration(row.pause),pace(row.pace),n(row.heart),n(row.cadence),n(row.step,' 米/步'),
          n(row.heartDrop,' 次/分'),button('移除',()=>{groups.splice(i,1); intervals();})];
      }));
    el('rep-trend').textContent = '末组相对首组 · 配速变化 '+n(report.paceChange,'%')+' · 步频变化 '+n(report.cadenceChange)
       +' · 单步变化 '+n(report.stepChange,' 米/步');
  }

  function specialty() {
    const bounds = workoutBounds();
    const summary = workoutAnalysis.endurance(model,...bounds);
    const labels = ['区间','有效距离','运动时间','平均配速','平均心率','平均步频','平均步幅'];
    const cells = (name,row) => [name,n(row.distance,' 米'),duration(row.time),pace(row.pace),n(row.heart),n(row.cadence),n(row.step,' 米/步')];
    table(el('endurance-table'),labels,summary?[cells('前半程',summary.first),cells('后半程',summary.second)]:[]);
    const status = summary ? '速度变异系数 '+n(summary.cv,'%')+' · 心率变化 '+n(summary.drift,'%')+
      ' · 有氧解耦 '+(summary.decoupling===null ? '条件不足' : n(summary.decoupling,'%')) : '无有效距离。';
    el('endurance-note').textContent = status+'。解耦基于速度/心率比，仅在运动至少 30 分钟、有效采样充分、速度与地形相对稳定时估算。';
    const terrain = workoutAnalysis.terrain(model,...bounds);
    hills = terrain.blocks.filter(block=>block.index<3);
    table(el('terrain-table'),[...labels,'累升','累降','净海拔变化'],terrain.rows.map(row=>[
      ...cells(row.name,row),n(row.gain,' 米'),n(row.loss,' 米'),n(row.net,' 米')
    ]));
    el('terrain-blocks').replaceChildren(new Option('选择坡段查看曲线',''),...hills.map((block,i)=>
      new Option(block.label+' · '+duration(block.start)+'–'+duration(block.end),String(i))));
    intervals();
  }

  function refreshAnalyses() {
    if (!model) return;
    if (el('analysis-heart').open) zonePanel('heart');
    if (el('analysis-pace').open) zonePanel('pace');
    if (el('analysis-form').open) form();
    if (el('analysis-special').open) specialty();
  }

  function detectGroups() {
    const detected = workoutAnalysis.detect(model);
    groups = detected.groups;
    groupsSource = detected.source;
  }

  const pageControls = document.createElement('div');
  pageControls.id = 'split-pages';
  pageControls.className = 'lab-actions split-pages';
  get('table').parentElement.after(pageControls);
  get('sort').replaceChildren(new Option('原始分段顺序',''),...columns.filter(col=>metrics.includes(col[0])).map(col=>new Option(col[1],col[0])));
  get('metric').replaceChildren(...columns.filter(col=>metrics.includes(col[0])).map(col=>new Option(col[1],col[0])));
  for (const [key,label] of columns) {
    const item = document.createElement('label');
    const choice = document.createElement('input');
    choice.type = 'checkbox';
    choice.checked = visible.includes(key);
    choice.addEventListener('change',()=>{
      if (!choice.checked&&visible.length===1) { choice.checked = true; return; }
      visible = choice.checked?[...visible,key]:visible.filter(col=>col!==key);
      try { localStorage.setItem('running-lab-split-columns',JSON.stringify(visible)); } catch {}
      renderTable();
    });
    item.append(choice,document.createTextNode(label));
    get('choices').append(item);
  }
  for (const key of ['mode','custom','axis','from','to']) get(key).addEventListener('change',refreshSplits);
  get('basis').addEventListener('change',()=>selected?select(selected):renderTable());
  get('sort').addEventListener('change',()=>{offset=0;renderTable();});
  get('metric').addEventListener('change',drawChart);
  get('csv').addEventListener('click',exportCsv);
  get('image').addEventListener('click',exportImage);
  get('chart').addEventListener('click',event=>{
    const x = event.clientX-get('chart').getBoundingClientRect().left;
    const hit = chartHits.find(item=>x>=item.x1&&x<item.x2);
    if (hit) select(hit.number);
  });
  const selectedRow = () => rows.find(row=>row.number===selected);
  get('curve').addEventListener('click',()=>{
    const row = selectedRow();
    if (row) {
      trainingRecords.focusCurve(row.start,row.end);
      el('lab-curves').scrollIntoView({block:'start'});
    }
  });
  get('analyze').addEventListener('click',()=>{
    const row = selectedRow();
    if (!row) return;
    localAnalysis([row.start,row.end]);
  });
  function localAnalysis(range) {
    if (!model) return;
    localRange = range;
    el('analysis-pace').open = el('analysis-heart').open = true;
    refreshAnalyses();
  }
  document.addEventListener('training-curve-range',event=>localAnalysis(event.detail));
  get('full').addEventListener('click',()=>{localRange=null;refreshAnalyses();});
  for (const id of ['zone-smoothing','zone-version']) el(id).addEventListener('change',refreshAnalyses);
  for (const id of sections.slice(1)) el(id).addEventListener('toggle',refreshAnalyses);
  el('rep-save').addEventListener('click',async () => {
    try {
      const selectedActivity = activity;
      const checked = workoutAnalysis.validateGroups(groups,model.elapsed);
      await trainingDb.annotate(selectedActivity,checked);
      if (activity!==selectedActivity) return;
      activity.workout = checked;
      el('rep-status').textContent = '已保存训练组标记。';
    } catch (error) { el('rep-status').textContent = error.message; }
  });
  el('rep-redetect').addEventListener('click',()=>{detectGroups();intervals();el('rep-status').textContent='已重置识别结果。';});
  el('rep-add').addEventListener('click',()=>{
    const start = Number(el('rep-start').value);
    const end = Number(el('rep-end').value);
    const status = el('rep-status');
    if (!el('rep-start').value||!el('rep-end').value||start<0||end<=start||end>model.elapsed||
       groups.some(row=>row.start<end&&row.end>start)) {
      status.textContent = '请输入范围内的起止秒数，且不得与现有组重叠。可先移除原有组。';
      return;
    }
    groups.push({start,end,type:el('rep-type').value});
    groups.sort((a,b)=>a.start-b.start);
    intervals();
    status.textContent = '已添加手动标记。';
  });
  el('terrain-blocks').addEventListener('change',event=>{
    if (!event.target.value) return;
    const block = hills[Number(event.target.value)];
    trainingRecords.focusCurve(block.start,block.end);
  });
  document.addEventListener('training-selected',event=>{
    activity = event.detail?.activity;
    model = event.detail?.model;
    if (!activity) return;
    localRange = null;
    for (const id of sections) el(id).hidden = !model;
    get('options').hidden = !model;
    el('lab-splits').hidden = !model&&!(activity.reported?.splits??activity.splitRows)?.length;
    if (!model&&el('lab-splits').hidden) return;
    if (model) {
      get('mode').value = model.distance>0?'1000':'time';
      get('axis').value = model.distance>0?'distance':'time';
      get('from').value = get('to').value = '';
      const label = model.hasTimerEvents ? '按 FIT 计时器事件区分暂停。' : '缺少计时器事件，暂停与未知数据不会互相推断。';
      setText('split-source','默认按有效累计距离每公里分段。计算值来自采样，速度积分与步幅推算标注为估算。'+label);
      if (activity.workout) {
        groups = structuredClone(activity.workout);
        groupsSource = '已保存的用户标记';
      } else detectGroups();
      el('rep-status').textContent = '';
    } else setText('split-source','来源文件或手动确认的分段汇总。缺少有效时间序列，曲线、区间和专项分析不可用。');
    el('lab-splits').open = true;
    refreshSplits();
    refreshAnalyses();
  });
  new ResizeObserver(drawChart).observe(get('chart'));
  new MutationObserver(drawChart).observe(document.documentElement,{attributes:true,attributeFilter:['data-theme']});
})();
