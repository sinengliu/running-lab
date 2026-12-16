'use strict';

function localDay(time) {
  const date = new Date(time);
  return date.getFullYear() + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate());
}

const trainingRecords = (() => {
  const get = id => document.getElementById('lab-' + id);
  const input = get('file');
  const selection = get('selection');
  const chart = get('canvas');
  const filters = ['search','sport','source-filter','from','to'];
  let loadedProfile, loadedDataset, activities = [], allActivities = [], activeActivity = null;
  let listRequest = 0, curveRequest = 0, isImporting = false;
  const kmUnits = new Intl.NumberFormat('zh-CN', {maximumFractionDigits:3, useGrouping:false});
  const units = new Intl.NumberFormat('zh-CN', {maximumFractionDigits:2, useGrouping:false});
  const dates = new Intl.DateTimeFormat('zh-CN', {dateStyle:'medium',timeStyle:'short',hour12:false});
  const sportNames = {running:'跑步',walking:'步行',cycling:'骑行',swimming:'游泳',hiking:'徒步',transition:'换项'};
  const missing = '无数据';
  const maxFileSize = 20 * 1024 * 1024;
  const positive = value => Number.isFinite(value) && value > 0 ? value : null;
  const number = value => Number.isFinite(value) ? value : null;
  const nonnegative = value => Number.isFinite(value) && value >= 0 ? value : null;
  const timestamp = value => value instanceof Date ? number(value.getTime()) : null;
  const display = (value, suffix) => value === null ? missing : units.format(value) + suffix;
  const paceFromSpeed = value => positive(value) === null ? null : 1000 / value;
  const paceDisplay = value => value === null ? missing : formatPace(value);
  const durationDisplay = value => value === null ? missing : formatTime(value);
  const metricLabels = {step:'步幅', pace:'配速', heart:'心率', cadence:'步频', elevation:'海拔'};
  const metricColors = {
    step:['#3f627a','#a9dcf7'],
    pace:['#476d1a','#cef77e'], heart:['#a13242','#ff9faa'],
    cadence:['#12635f','#78dfcf'], elevation:['#655329','#eed08c']
  };

  function stats(items, key) {
    let count = 0;
    let sum = 0;
    let min = Infinity;
    let max = -Infinity;
    for (const item of items) {
      const value = item[key];
      if (!Number.isFinite(value)) continue;
      count++;
      sum += value;
      min = Math.min(min,value);
      max = Math.max(max,value);
    }
    return count ? {avg:sum/count,min,max} : {avg:null,min:null,max:null};
  }

  function getCadence(whole, fraction, multiplier) {
    return nonnegative(whole) === null ? null : (whole + (nonnegative(fraction) ?? 0)) * multiplier;
  }

  function normalize(file, session, records, allowDistanceFallback, events, laps) {
    const start = timestamp(session.start_time);
    const rawSport = session.sport ?? records.find(record => sportNames[record.activity_type])?.activity_type;
    const sport = rawSport === 'generic'
      ? records.find(record => sportNames[record.activity_type])?.activity_type ?? rawSport : rawSport;
    const multiplier = sport === 'running' || sport === 'walking' ? 2 : 1;
    const cadenceUnit = multiplier === 2 ? ' 步/分' : ' 周期/分';
    const samples = records.map(record => ({
      time:timestamp(record.timestamp),
      pace:paceFromSpeed(nonnegative(record.enhanced_speed) ?? nonnegative(record.speed)),
      heart:positive(record.heart_rate),
      cadence:getCadence(record.cadence, record.fractional_cadence, multiplier),
      elevation:number(record.enhanced_altitude) ?? number(record.altitude),
      step:positive(record.step_length) === null ? null : record.step_length / 1000
    }));
    const ordered = samples.filter(point => point.time !== null).sort((a,b) => a.time - b.time);
    const origin = start ?? ordered[0]?.time ?? null;
    const series = {};
    for (const key of Object.keys(metricLabels)) {
      series[key] = [];
      let breakBefore = true;
      for (const point of ordered) {
        if (point.time < origin) continue;
        if (!Number.isFinite(point[key])) {
          breakBefore = true;
          continue;
        }
        series[key].push({x:(point.time-origin)/1000,y:point[key],breakBefore});
        breakBefore = false;
      }
    }

    const timer = nonnegative(session.total_timer_time);
    const elapsed = nonnegative(session.total_elapsed_time);
    const distance = nonnegative(session.total_distance);
    let lastDistance = null;
    if (distance === null && allowDistanceFallback) {
      for (const record of records) lastDistance = nonnegative(record.distance) ?? lastDistance;
    }
    const avgSpeed = positive(timer) && positive(distance) ? distance / timer :
      positive(session.enhanced_avg_speed) ?? positive(session.avg_speed);
    const peakSpeed = positive(session.enhanced_max_speed) ?? positive(session.max_speed);
    const minPace = stats(samples,'pace').min;
    const hr = stats(samples,'heart');
    const altitude = stats(samples,'elevation');
    const stepLength = positive(session.avg_step_length) === null ? stats(samples,'step').avg : session.avg_step_length / 1000;
    const metrics = [
      ['距离', (distance ?? lastDistance) === null ? missing : kmUnits.format((distance ?? lastDistance)/1000) + ' 公里', lastDistance === null ? '' : '末点累计值'],
      ['运动计时',durationDisplay(timer),'FIT 计时器'],
      ['经过时间',durationDisplay(elapsed),'FIT 汇总'],
      ['平均配速',paceDisplay(paceFromSpeed(avgSpeed)), positive(timer) && positive(distance) ? '计时用时 ÷ 距离' : 'FIT 平均速度换算'],
      ['最快配速',paceDisplay(paceFromSpeed(peakSpeed) ?? minPace), peakSpeed ? 'FIT 最高速度换算' : '采样峰值'],
      ['平均心率',display(positive(session.avg_heart_rate) ?? hr.avg,' 次/分'),positive(session.avg_heart_rate) ? '' : '有效样本均值'],
      ['最大心率',display(positive(session.max_heart_rate) ?? hr.max,' 次/分'),positive(session.max_heart_rate) ? '' : '有效样本峰值'],
      ['平均步频',display(getCadence(session.avg_cadence,session.avg_fractional_cadence,multiplier) ?? stats(samples,'cadence').avg,cadenceUnit),
        nonnegative(session.avg_cadence) === null ? '有效样本均值' : ''],
      ['平均步幅',display(stepLength,' 米/步'),positive(session.avg_step_length) ? '' : '有效样本均值'],
      ['海拔范围', altitude.min === null ? missing : units.format(altitude.min) + ' ～ ' + units.format(altitude.max) + ' 米', '有效样本范围'],
      ['累计爬升',display(nonnegative(session.total_ascent),' 米'),'FIT 汇总']
    ];
    for (const [key,label,suffix] of [
      ['total_descent','累计下降',' 米'],['total_calories','消耗能量',' 千卡'],
      ['avg_power','平均功率',' 瓦'],['max_power','最大功率',' 瓦'],
      ['avg_temperature','平均温度',' °C'],['max_temperature','最高温度',' °C'],
      ['total_training_effect','有氧训练效果',''],['total_anaerobic_training_effect','无氧训练效果',''],
      ['avg_stance_time','平均触地时间',' 毫秒'],['avg_vertical_oscillation','平均垂直振幅',' 毫米'],
      ['num_laps','设备记录圈数',' 圈']
    ]) {
      const value = number(session[key]);
      if (value !== null) metrics.push([label,display(value,suffix),'FIT 汇总']);
    }
    const maxTime = Math.max(0,elapsed ?? 0,origin === null || !ordered.length ? 0 : (ordered.at(-1).time-origin)/1000);
    const identity = start !== null && distance !== null && timer !== null && (distance > 0 || timer > 0)
      ? JSON.stringify([start,distance,timer,sport ?? '']) : null;
    const heartCounts = {};
    for (const point of series.heart) heartCounts[point.y] = (heartCounts[point.y] ?? 0) + 1;
    return {
      file, start:origin, sport:sportNames[sport] ?? '运动记录', sportId:typeof sport === 'string' ? sport : 'unknown',
      distance:distance ?? lastDistance, duration:timer, ascent:nonnegative(session.total_ascent),
      schema:3,elapsed,pace:paceFromSpeed(avgSpeed),heart:positive(session.avg_heart_rate) ?? hr.avg,
      maxHeart:positive(session.max_heart_rate) ?? hr.max,
      cadence:getCadence(session.avg_cadence,session.avg_fractional_cadence,multiplier) ?? stats(samples,'cadence').avg,
      step:stepLength, descent:nonnegative(session.total_descent),calories:nonnegative(session.total_calories),
      power:number(session.avg_power),maxPower:number(session.max_power),
      metrics, series, maxTime, cadenceUnit, identity, heartCounts, source:'fit',
      analysis:fitAnalysis.fromFit(records,events,laps,session,origin,sport)
    };
  }

  function fileActivities(fit, file) {
    const records = fit.records ?? [];
    const sessions = fit.sessions ?? [];
    const events = fit.events ?? [];
    const laps = fit.laps ?? [];
    const fileType = fit.file_ids?.[0]?.type;
    if ((!sessions.length && !records.length) || (fileType && fileType !== 'activity' && !sessions.length)) {
      throw new Error('没有可显示的运动记录');
    }
    if (sessions.length <= 1) return [normalize(file,sessions[0] ?? {},records,true,events,laps)];
    const ordered = [...sessions].sort((a,b) => (timestamp(a.start_time) ?? Infinity) - (timestamp(b.start_time) ?? Infinity));
    return ordered.map((session,index) => {
      const start = timestamp(session.start_time);
      const next = timestamp(ordered[index+1]?.start_time);
      const elapsed = nonnegative(session.total_elapsed_time);
      const end = start === null || elapsed === null ? timestamp(session.timestamp) : start + elapsed*1000;
      const sessionRecords = start === null || end === null || end < start ? [] : records.filter(record => {
        const time = timestamp(record.timestamp);
        return time !== null && time >= start && time <= end && (next === null || time < next);
      });
      const beforeNext = item => next === null || (timestamp(item.start_time ?? item.timestamp) ?? Infinity) < next;
      return normalize(file,session,sessionRecords,false,events.filter(beforeNext),laps.filter(beforeNext));
    });
  }

  async function contentKey(buffer) {
    if (globalThis.crypto?.subtle) {
      const digest = await crypto.subtle.digest('SHA-256',buffer);
      return Array.from(new Uint8Array(digest),value => value.toString(16).padStart(2,'0')).join('');
    }
    const bytes = new Uint8Array(buffer);
    let a = 2166136261;
    let b = 0x9e3779b9;
    for (let i = 0; i < bytes.length; i++) {
      a = Math.imul(a ^ bytes[i],16777619);
      b = Math.imul(b ^ bytes[bytes.length-1-i],1597334677);
    }
    return bytes.length + ':' + a + ':' + b;
  }

  async function decode(file) {
    if (file.size > maxFileSize) throw new Error('文件大于 20 MB，超出当前手机导入上限');
    const buffer = await file.arrayBuffer();
    if (buffer.byteLength < 14 || new DataView(buffer).getUint32(8,false) !== 0x2e464954) {
      throw new Error('文件格式无效，请选择 FIT 文件');
    }
    // FIT parser instances can hold state; use one per file, including concurrent restores.
    let files;
    try {
      const parser = new RunningLabFit.FitParser({force:false, strict:true, mode:'list'});
      files = await parser.parseFilesAsync(buffer);
    } catch {
      throw new Error('FIT 校验或解析失败，文件可能损坏或使用了当前解码器不支持的格式');
    }
    const digest = await contentKey(buffer);
    const entries = files.flatMap(part => fileActivities(part,file.name))
      .map((entry,index) => ({...entry, digest, id:digest + ':' + index, index}));
    return {file:{digest, name:file.name, blob:file.slice()}, entries};
  }

  function renderActivity(activity) {
    get('activity').hidden = false;
    get('activity-title').textContent = activity.sport + ' · ' + activity.file;
    const date = get('date');
    date.textContent = activity.sourceTime??(activity.dateOnly||activity.reported&&!activity.reported.clock?historyModel.day(activity):activity.start === null ? '日期：' + missing : dates.format(activity.start));
    if (activity.start === null) date.removeAttribute('datetime');
    else date.dateTime = new Date(activity.start).toISOString();
    const labels={import:'导入',merge:'确认合并',separate:'独立保存',unlink:'解除合并',annotate:'标记训练组',reparse:'重新解析',deletePeer:'删除补充来源'};
    const members=activities.find(item=>item.members.includes(activity.id))?.members??[activity.id];
    const sources=allActivities.filter(item=>members.includes(item.id));
    get('changes').replaceChildren();
    for (const item of sources) {
      const p=document.createElement('p');
      p.textContent=historyModel.types[item.source]+' · '+item.file+' · '+
        (item.audit?.events.map(e=>dates.format(e.at)+' '+labels[e.action]).join(' / ')||'旧版记录');
      get('changes').append(p);
    }
    if (activity.detail) {
      const p=document.createElement('p');
      const {origin,table,row,raw}=activity.detail;
      p.textContent=[origin,table,'第 '+row+' 条',activity.trackCount?activity.trackCount+' 个采样 · '+raw.points.filter(point=>point.lat!=null&&point.lon!=null).length+' 个定位点':''].filter(Boolean).join(' · ');
      get('changes').append(p);
    }
    get('unlink').hidden=members.length<2;
    if (members.length>1) {
      const hint=document.createElement('p');
      hint.textContent='已合并 '+members.length+' 条来源，统计只计算一次。删除只影响当前来源。';
      get('changes').prepend(hint);
    }
    const metrics=activity.archive?historyModel.metrics(activity):[...activity.metrics];
    for (const [key,source] of activity.supplements??[]) {
      const [label,value]=historyModel.metrics(activity)[historyModel.numeric.indexOf(key)];
      const index=metrics.findIndex(row=>row[0]===label);
      metrics[index===-1?metrics.length:index]=[label,value,historyModel.types[source]+' 补充'];
    }
    const items = metrics.map(([label,value,source]) => {
      const tile = document.createElement('div');
      const title = document.createElement('dt');
      const data = document.createElement('dd');
      title.textContent = label;
      data.textContent = value;
      tile.append(title,data);
      if (source && value !== missing) {
        const note = document.createElement('small');
        note.textContent = source;
        tile.append(note);
      }
      return tile;
    });
    get('metrics').replaceChildren(...items);
    get('metric-note').textContent = activity.archive
      ? '来自本地历史文件。缺失项保留为空。' : activity.reported
      ? '此记录只有已确认的概要与分段。若同一次运动导入 FIT，将优先显示 FIT。'
      : '平均与峰值优先取 FIT 汇总，使用采样替代时已在指标下标注。';
    selectedMetric = 'pace';
    axis = 'time';
    get('axis').value = axis;
    analysisModel = activity.analysis ? fitAnalysis.timeline(activity.analysis) : null;
    distanceSeries = {};
    get('axis').disabled = !analysisModel?.distance;
    get('curves').hidden = !activity.analysis && activity.source && activity.source !== 'fit';
    get('original').hidden = activity.source && activity.source !== 'fit';
    get('reparse').hidden = Boolean(activity.schema===3&&activity.analysis || activity.source && activity.source !== 'fit');
    get('source').textContent = activity.archive?historyModel.types[activity.source] : ({manual:'手动录入',pdf:'PDF · 已确认',ocr:'截图 OCR · 已确认'}[activity.source] ?? 'FIT 原始文件')+
      (activity.reported&&!activities.some(entry=>entry.id===activity.id)?' · 已合并':'');
    resetWindow();
    document.dispatchEvent(new CustomEvent('training-selected', {detail:{activity, model:analysisModel}}));
  }

  function showError(error) {
    get('status').textContent = '本地记录操作失败：' + error.message;
  }

  async function selectActivity(id) {
    const request = ++curveRequest;
    const profileId = loadedProfile;
    const datasetId = loadedDataset;
    const entry = (get('include-matched').checked?allActivities:activities).find(activity => activity.id === id);
    activeActivity = null;
    get('activity').hidden = true;
    if (!entry) {
      document.dispatchEvent(new CustomEvent('training-selected', {detail:null}));
      return;
    }
    try {
      const curve = await trainingDb.curve(profileId, id);
      if (request !== curveRequest || datasetId !== profileStore.datasetId || profileId !== profileStore.active || !curve) return;
      activeActivity = {...entry, series:curve.series, analysis:curve.analysis, detail:curve.detail, datasetId};
      if (entry.source==='tcx') activeActivity.splitRows=curve.detail.raw.splits;
      renderActivity(activeActivity);
    } catch (error) {
      if (request === curveRequest) showError(error);
    }
  }

  function renderList(preferred = selection.value) {
    const keyword = get('search').value.trim().toLocaleLowerCase();
    const sport = get('sport').value;
    const source = get('source-filter').value;
    const from = get('from').value;
    const to = get('to').value;
    const list = get('include-matched').checked ? allActivities : activities;
    get('matched-filter').hidden = allActivities.length===activities.length;
    const visible = list.filter(entry => {
      const day = historyModel.day(entry);
      return (!sport || entry.sport === sport)
        && (!source || (entry.sources??[entry.source]).includes(source))
        && (!keyword || (entry.sport + ' ' + entry.file).toLocaleLowerCase().includes(keyword))
        && (!from || (day && day >= from)) && (!to || (day && day <= to));
    });
    // Bound the native Android picker and leave every record reachable by ID.
    const limit=150;
    const index=Math.max(0,visible.findIndex(item=>item.id===preferred));
    const offset=Math.floor(index/limit)*limit;
    const subset=visible.slice(offset,offset+limit);
    get('pages').hidden=visible.length<=limit;
    get('page').textContent=(offset+1)+'–'+(offset+subset.length)+' / '+visible.length;
    get('previous').disabled=!offset;
    get('next').disabled=offset+limit>=visible.length;
    get('previous').onclick=()=>renderList(visible[offset-limit]?.id);
    get('next').onclick=()=>renderList(visible[offset+limit]?.id);
    selection.replaceChildren(...subset.map(entry => new Option(
      (entry.start === null ? entry.sport : (entry.sourceTime??(entry.dateOnly?historyModel.day(entry):dates.format(entry.start))) + ' · ' + entry.sport) + ' · ' + entry.file,
      entry.id
    )));
    const label = list.length
      ? '显示 ' + visible.length + ' / ' + list.length + ' 条运动记录'
      : '当前档案暂无运动记录。';
    get('count').textContent = from && to && from > to ? '结束日期须在起始日期当天或之后。' : label;
    selection.value = visible[index]?.id ?? '';
    return selectActivity(selection.value);
  }

  function clearFilters() {
    for (const key of filters) get(key).value = '';
    get('include-matched').checked = false;
  }

  async function reload(preferred) {
    if (!dataReady) return;
    const request = ++listRequest;
    const profileId = profileStore.active;
    const datasetId = profileStore.datasetId;
    if (profileId !== loadedProfile || datasetId !== loadedDataset) {
      activities = allActivities = [];
      clearFilters();
      await renderList();
      if (request !== listRequest) return;
    }
    try {
      const entries = await trainingDb.list(profileId);
      if (request !== listRequest || datasetId !== profileStore.datasetId || profileId !== profileStore.active) return;
      allActivities = entries.map(historyModel.summary).sort((a,b) => (b.start ?? -Infinity) - (a.start ?? -Infinity));
      activities = historyGroups.preferred(allActivities);
      loadedProfile = profileId;
      loadedDataset = datasetId;
      const sport = get('sport').value;
      const sports = [...new Set(allActivities.map(entry => entry.sport))].sort();
      get('sport').replaceChildren(new Option('全部项目',''), ...sports.map(name => new Option(name,name)));
      get('sport').value = sports.includes(sport) ? sport : '';
      await renderList(preferred);
      document.dispatchEvent(new Event('training-records-change'));
    } catch (error) {
      if (request === listRequest) showError(error);
    }
  }

  get('import').addEventListener('click', () => input.click());
  selection.addEventListener('change', () => selectActivity(selection.value));
  for (const key of filters) get(key).addEventListener('input', () => renderList());
  get('include-matched').addEventListener('change', () => renderList());
  get('clear').addEventListener('click', () => {
    clearFilters();
    renderList();
  });
  document.addEventListener('training-profile-change', () => {
    get('status').textContent = '';
    get('messages').hidden = true;
    reload();
  });
  document.addEventListener('training-data-remote', () => reload());

  get('original').addEventListener('click', async () => {
    const activity = activeActivity;
    if (!activity) return;
    try {
      const raw = await trainingDb.rawFile(activity.profileId, activity.digest);
      if (raw) saveDownload(raw.blob, raw.name);
      else throw new Error('原始 FIT 文件已删除。');
    } catch (error) { showError(error); }
  });
  get('reparse').addEventListener('click', async () => {
    const activity = activeActivity;
    if (!activity) return;
    get('reparse').disabled = true;
    try {
      const raw = await trainingDb.rawFile(activity.profileId,activity.digest);
      if (!raw) throw new Error('无法读取历史 FIT。');
      const batch = await decode(new File([raw.blob],raw.name));
      const parsed = batch.entries.find(entry => entry.index === activity.index);
      if (!parsed?.analysis || activity.identity && parsed.identity !== activity.identity) {
        throw new Error('新版解析结果与历史记录无法匹配。');
      }
      await trainingDb.enrich(activity,parsed);
      if (activeActivity?.id === activity.id && profileStore.active === activity.profileId) await reload(activity.id);
      get('status').textContent = '已补充 FIT 分段和区间分析数据。';
    } catch (error) { showError(error); }
    finally { get('reparse').disabled = false; }
  });

  get('unlink').onclick=async()=>{
    if (!activeActivity||!confirm('解除合并后，该记录将独立计入统计。继续？')) return;
    try {await trainingDb.unlink(activeActivity);await reload(activeActivity.id);} catch(error) {showError(error);}
  };
  get('delete').addEventListener('click', async () => {
    const activity = activeActivity;
    if (!activity || !confirm(activity.reported||activity.archive?'删除这条运动记录？':'删除这条运动记录？若同一 FIT 文件没有其他记录，原始文件也会删除。')) return;
    try {
      await trainingDb.remove(activity.profileId, activity.datasetId, activity.id);
      await reload();
      if (activity.profileId === profileStore.active) get('status').textContent = '运动记录已删除。';
    } catch (error) { showError(error); }
  });

  input.addEventListener('change', async () => {
    const files = [...input.files];
    input.value = '';
    if (!files.length || isImporting || !dataReady) return;
    const {id:profileId, name} = activeProfile();
    const datasetId = profileStore.datasetId;
    isImporting = get('import').disabled = true;
    const errors = [];
    let added = 0, duplicates = 0;
    try {
      for (const [index, file] of files.entries()) {
        if (profileId === profileStore.active) {
          get('status').textContent = '正在处理 ' + (index+1) + ' / ' + files.length + ' 个文件…';
        }
        try {
          const batch = await decode(file);
          const {entries:previous,revision}=await trainingDb.reviewSnapshot(profileId);
          for (const entry of batch.entries) {
            entry.decision=previous.some(item=>item.id===entry.id)?{action:'skip'}:await historyGroups.choose(entry,previous);
          }
          const outcome = await trainingDb.addFile(profileId, datasetId, batch.file, batch.entries, revision);
          added += outcome.added;
          duplicates += outcome.duplicates;
        } catch (error) {
          const item = document.createElement('li');
          item.textContent = file.name + '：' + error.message;
          errors.push(item);
        }
      }
      await reload();
      if (profileId === profileStore.active) {
        const list = get('messages');
        list.replaceChildren(...errors);
        list.hidden = !errors.length;
        get('status').textContent = name + ' · 新增 ' + added + ' 条记录 · 跳过重复 ' + duplicates + ' · 失败 ' + errors.length + ' 个文件';
      }
    } finally {
      isImporting = get('import').disabled = false;
    }
  });

  let selectedMetric = 'pace';
  let rangeStart = 0;
  let rangeWidth = 0;
  let cursor = null, rangePin = null;
  let chartBox = null;
  const tabs = [...document.querySelectorAll('[data-metric]')];
  const current = () => activeActivity;
  let axis = 'time', analysisModel = null, distanceSeries = {};
  const timelineLength = () => Math.max(1,(axis === 'distance' ? analysisModel?.distance : current()?.maxTime) ?? 0);
  const axisLabel = value => axis === 'distance' ? kmUnits.format(value/1000) + ' 公里' : formatTime(value);
  function currentPoints() {
    if (!current()) return [];
    const saved = current().series[selectedMetric] ?? [];
    if (axis === 'time' || !analysisModel) return saved;
    return distanceSeries[selectedMetric] ??= saved.map(point => ({...point,x:fitAnalysis.distanceAt(analysisModel,point.x)}));
  }
  const clamp = (value,min,max) => Math.max(min,Math.min(max,value));

  function resetWindow() {
    rangeStart = 0;
    rangeWidth = timelineLength();
    cursor = rangePin = null;
    get('range-status').textContent = '';
    renderChart();
  }

  function zoom(factor) {
    const full = timelineLength();
    const middle = cursor?.x ?? (rangeStart+rangeWidth/2);
    const fraction = clamp((middle-rangeStart)/rangeWidth,0,1);
    rangeWidth = clamp(rangeWidth*factor,Math.min(10,full),full);
    rangeStart = clamp(middle-rangeWidth*fraction,0,full-rangeWidth);
    renderChart();
  }

  function bisect(points,target) {
    let lower = 0;
    let upper = points.length;
    while (lower < upper) {
      const middle = Math.floor((lower+upper)/2);
      if (points[middle].x < target) lower = middle+1;
      else upper = middle;
    }
    return lower;
  }

  function numberLabel(key,value) {
    if (key === 'pace') {
      const seconds = Math.round(value);
      return Math.floor(seconds/60)+':'+String(seconds%60).padStart(2,'0');
    }
    return units.format(value);
  }

  function detailedLabel(key,value,activity) {
    if (key === 'pace') return paceDisplay(value);
    return display(value,{heart:' 次/分',cadence:activity.cadenceUnit,elevation:' 米',step:' 米/步'}[key]);
  }

  function renderChart() {
    const activity = current();
    if (!activity) return;
    for (const tab of tabs) tab.setAttribute('aria-pressed',tab.dataset.metric === selectedMetric);
    const points = currentPoints();
    get('no-chart').hidden = points.length > 0;
    get('chart').hidden = !points.length;
    if (!points.length) {
      get('no-chart').textContent = '无数据：该指标没有带时间戳的采样值。';
      chartBox = null;
      return;
    }

    const availablePan = timelineLength()-rangeWidth;
    get('mark-start').disabled = !analysisModel || !cursor;
    get('mark-end').disabled = !analysisModel || !cursor || rangePin===null;
    get('pan-label').hidden = availablePan < 0.01;
    get('pan').value = availablePan > 0 ? Math.round(1000*rangeStart/availablePan) : 0;
    get('zoom-in').disabled = rangeWidth <= Math.min(10,timelineLength())+0.01;
    get('zoom-out').disabled = availablePan < 0.01;
    get('reset').disabled = availablePan < 0.01 && !cursor;

    const width = chart.clientWidth;
    const height = chart.clientHeight;
    if (!width || !height) return;
    const dpr = Math.min(window.devicePixelRatio || 1,3);
    chart.width = Math.round(width*dpr);
    chart.height = Math.round(height*dpr);
    const ctx = chart.getContext('2d');
    ctx.scale(dpr,dpr);
    const theme = getComputedStyle(chart);
    const muted = theme.getPropertyValue('--muted').trim();
    const grid = theme.getPropertyValue('--line').trim();
    const dark = document.documentElement.dataset.theme === 'dark';
    const color = metricColors[selectedMetric][dark ? 1 : 0];

    const start = bisect(points,rangeStart);
    const end = bisect(points,rangeStart+rangeWidth+0.000001);
    const visible = points.slice(start,end);
    const extent = stats(visible,'y');
    const smallRange = Math.max(1,((extent.max ?? 0)-(extent.min ?? 0))*0.07);
    const low = Math.max(selectedMetric === 'elevation' ? -Infinity : 0,Math.floor((extent.min ?? 0)-smallRange));
    const high = Math.ceil((extent.max ?? 0)+smallRange);
    ctx.font = '12px system-ui,sans-serif';
    const tickValues = Array.from({length:5},(_,index) => {
      const fraction = index/4;
      return selectedMetric === 'pace' ? low+(high-low)*fraction : high-(high-low)*fraction;
    });
    const labelWidth = Math.max(...tickValues.map(value => ctx.measureText(numberLabel(selectedMetric,value)).width));
    const left = Math.max(44,Math.ceil(labelWidth)+8);
    const right = width-12;
    const top = 15;
    const bottom = height-32;
    const xPixel = x => left+(x-rangeStart)/rangeWidth*(right-left);
    const yPixel = y => top+(selectedMetric === 'pace' ? y-low : high-y)/(high-low)*(bottom-top);
    chartBox = {left,right,start,end};

    ctx.strokeStyle = grid;
    ctx.fillStyle = muted;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    for (const [index,value] of tickValues.entries()) {
      const y = top+(bottom-top)*index/4;
      if (visible.length) ctx.fillText(numberLabel(selectedMetric,value),left-5,y);
      ctx.beginPath();
      ctx.moveTo(left,y);
      ctx.lineTo(right,y);
      ctx.stroke();
    }
    ctx.textBaseline = 'alphabetic';
    const tickCount = width < 420 ? 2 : 4;
    for (let i = 0; i <= tickCount; i++) {
      ctx.textAlign = i === 0 ? 'left' : i === tickCount ? 'right' : 'center';
      const time = rangeStart+rangeWidth*i/tickCount;
      ctx.fillText(axisLabel(time),xPixel(time),height-10);
    }

    if (visible.length) {
      const coordinate = rangePin===null ? null
        : axis==='distance' ? fitAnalysis.distanceAt(analysisModel,rangePin) : rangePin;
      if (coordinate!==null && coordinate>=rangeStart && coordinate<=rangeStart+rangeWidth) {
        ctx.strokeStyle = '#b46a41';
        ctx.beginPath(); ctx.moveTo(xPixel(coordinate),top); ctx.lineTo(xPixel(coordinate),bottom); ctx.stroke();
      }
      ctx.save();
      ctx.beginPath();
      ctx.rect(left-3,top-3,right-left+6,bottom-top+6);
      ctx.clip();
      ctx.lineWidth = 2;
      ctx.strokeStyle = color;
      ctx.fillStyle = color;
      let previous = null;
      ctx.beginPath();
      const stride = Math.max(1,Math.floor(visible.length / Math.max(200,width*4)));
      for (const [i,point] of visible.entries()) {
        if (stride>1 && i%stride!==0 && !point.breakBefore && i!==visible.length-1) continue;
        const x = xPixel(point.x);
        const y = yPixel(point.y);
        if (!previous || point.breakBefore || axis === 'time' && point.x-previous.x > 30) ctx.moveTo(x,y);
        else ctx.lineTo(x,y);
        previous = point;
      }
      ctx.stroke();
      for (const [index,point] of visible.entries()) {
        const before = visible[index-1];
        const after = visible[index+1];
        const isolated = (!before || point.breakBefore || axis === 'time' && point.x-before.x > 30) &&
          (!after || after.breakBefore || axis === 'time' && after.x-point.x > 30);
        if (visible.length < 180 || isolated) {
          ctx.beginPath();
          ctx.arc(xPixel(point.x),yPixel(point.y),2,0,Math.PI*2);
          ctx.fill();
        }
      }
      if (cursor && cursor.x >= rangeStart && cursor.x <= rangeStart+rangeWidth) {
        const x = xPixel(cursor.x);
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(x,top);
        ctx.lineTo(x,bottom);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(x,yPixel(cursor.y),4,0,Math.PI*2);
        ctx.fill();
      }
      ctx.restore();
    }
    get('point').textContent = !visible.length ? '当前时间范围内无数据。' :
      cursor && cursor.x >= rangeStart && cursor.x <= rangeStart+rangeWidth ?
        (axis === 'time' ? '经过 ' : '距离 ') + axisLabel(cursor.x) + ' · ' + metricLabels[selectedMetric] + ' ' +
          detailedLabel(selectedMetric,cursor.y,activity) :
        '点击曲线查看采样值。横轴为' + (axis === 'time' ? '经过时间' : '距离') + '，纵轴为' + metricLabels[selectedMetric] + '。';
  }

  function pickSample(event) {
    if (!chartBox || chartBox.start === chartBox.end) return;
    const {left,right,start,end} = chartBox;
    const points = currentPoints();
    const x = event.clientX-chart.getBoundingClientRect().left;
    const time = rangeStart+clamp((x-left)/(right-left),0,1)*rangeWidth;
    const after = clamp(bisect(points,time),start,end-1);
    const before = Math.max(start,after-1);
    cursor = time-points[before].x <= points[after].x-time ? points[before] : points[after];
    renderChart();
  }

  for (const tab of tabs) tab.addEventListener('click', () => {
    selectedMetric = tab.dataset.metric;
    cursor = null;
    renderChart();
  });
  get('axis').addEventListener('change', () => {
    axis = get('axis').value;
    resetWindow();
  });
  chart.addEventListener('click',pickSample);
  chart.addEventListener('keydown',event => {
    const steps = {ArrowLeft:-1, ArrowRight:1};
    if (!steps[event.key] || !chartBox || chartBox.start === chartBox.end) return;
    event.preventDefault();
    const {start,end} = chartBox;
    const points = currentPoints();
    const index = cursor ? points.indexOf(cursor)+steps[event.key] : start;
    cursor = points[clamp(index,start,end-1)];
    renderChart();
  });
  function cursorTime() {
    return axis==='distance'?fitAnalysis.timeAt(analysisModel,cursor.x):cursor.x;
  }
  get('mark-start').addEventListener('click',()=>{
    if (!cursor || !analysisModel) return;
    rangePin = cursorTime();
    get('range-status').textContent = '已标记起点 '+formatTime(rangePin)+'。点选另一采样值后分析。';
    renderChart();
  });
  get('mark-end').addEventListener('click',()=>{
    if (rangePin===null || !cursor || !analysisModel) return;
    const end = cursorTime();
    if (end===rangePin) {
      get('range-status').textContent = '请选择不同的起止点。';
      return;
    }
    const bounds = [Math.min(rangePin,end),Math.max(rangePin,end)];
    get('range-status').textContent = '正在查看 '+bounds.map(formatTime).join('–')+' 的局部分析。';
    document.dispatchEvent(new CustomEvent('training-curve-range',{detail:bounds}));
  });
  get('zoom-in').addEventListener('click',() => zoom(.5));
  get('zoom-out').addEventListener('click',() => zoom(2));
  get('reset').addEventListener('click',resetWindow);
  get('pan').addEventListener('input',() => {
    rangeStart = (timelineLength()-rangeWidth)*Number(get('pan').value)/1000;
    renderChart();
  });
  new ResizeObserver(() => {
    if (chart.clientWidth) renderChart();
  }).observe(chart);
  new MutationObserver(() => renderChart()).observe(document.documentElement,{
    attributes:true,attributeFilter:['data-theme']
  });

  return {
    decode, reload, contentKey,
    focusCurve: (start,end) => {
      if (!analysisModel) return;
      get('curves').open = true;
      if (axis === 'distance') {
        start = fitAnalysis.distanceAt(analysisModel,start);
        end = fitAnalysis.distanceAt(analysisModel,end);
      }
      if (end <= start) return;
      cursor = null;
      rangeStart = start;
      rangeWidth = end-start;
      renderChart();
    },
    list: () => loadedProfile === profileStore.active && loadedDataset === profileStore.datasetId ? activities : [],
    open: id => {
      clearFilters();
      showPanel('lab');
      renderList(id);
      window.scrollTo(0,0);
    }
  };
})();
