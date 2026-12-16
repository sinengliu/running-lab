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

  function sum(entries, field) {
    const values = entries.map(entry => entry[field]).filter(Number.isFinite);
    return values.length ? values.reduce((total, value) => total + value, 0) : null;
  }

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
      button.textContent = [timeLabel.format(entry.start), entry.sport, entry.file].join(' · ');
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

  function renderTrend(running) {
    trend = Array.from({length:12}, (_, index) => {
      const start = shift(month,index-11);
      const entries = between(localDay(start),localDay(shift(start,1)),running);
      const timed = entries.filter(entry => entry.distance > 0 && entry.duration > 0);
      const timedDistance = sum(timed,'distance');
      const pace = timedDistance ? 1000 * sum(timed,'duration') / timedDistance : null;
      return {start, distance:sum(entries,'distance'), pace};
    });
    buildRows(get('trend-rows'), trend.map(({start, distance, pace}) => [
      months.format(start), distance === null ? '—' : distanceText(distance), pace === null ? '—' : formatPace(pace)
    ]));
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
    ctx.fillText(bars ? '跑量（公里）' : '平均配速（分:秒 / 公里）', 0, 15);
    if (!known.length) {
      ctx.textAlign = 'center';
      ctx.fillText('所选时间范围暂无数据',width/2,height/2);
      return;
    }
    const min = bars ? 0 : Math.max(0,Math.floor(Math.min(...known))-10);
    const max = bars ? Math.max(1000,Math.ceil(Math.max(...known)/1000)*1000) : Math.ceil(Math.max(...known))+10;
    const left = 47, right = width-8, top = 29, bottom = height-27;
    const step = (right-left) / values.length;
    const x = index => left + (index+.5)*step;
    const y = value => top + (bottom-top)*(bars ? (max-value) : (value-min))/(max-min);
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
      ctx.fillText(bars ? decimal.format(tick/1000) : formatPace(tick).split(' ')[0], left-5, height+4);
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
  }

  function refresh() {
    if (panel.hidden) return;
    dated = trainingRecords.list().filter(entry => entry.start !== null)
      .map(entry => ({...entry,day:historyModel.day(entry)}));
    const monthEntries = between(localDay(month),localDay(shift(month,1)));
    const running = dated.filter(entry => entry.sportId === 'running');
    renderTotals(monthEntries,running);
    renderCalendar(monthEntries);
    renderHeart(monthEntries);
    renderTrend(running);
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
