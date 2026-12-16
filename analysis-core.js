'use strict';

const fitAnalysis = (() => {
  const finite = value => typeof value === 'number' && Number.isFinite(value);
  const checked = (value, min, max = Infinity) => finite(value) && value >= min && value <= max ? value : null;
  const seconds = date => date instanceof Date && finite(+date) ? +date / 1000 : null;
  const linear = (a, b, fraction) => a + (b - a) * fraction;
  const metricKeys = ['heart','cadence','step','vertical','verticalRatio','contact','balance','power'];

  function fromFit(records, events, laps, session, originMs, sport) {
    if (!finite(originMs)) return {samples:[], events:[], laps:[], elapsed:0, timer:null, sport};
    const origin = originMs / 1000;
    const strideCadence = sport === 'running' || sport === 'walking';
    const elapsed = checked(session.total_elapsed_time,0);
    const samples = records.flatMap(record => {
      const stamp = seconds(record.timestamp);
      if (stamp === null || stamp < origin || elapsed !== null && stamp > origin + elapsed + 1) return [];
      const cadence = checked(record.cadence,0);
      return [{
        t:stamp-origin, d:checked(record.distance,0),
        lat:checked(record.position_lat,-90,90),lon:checked(record.position_long,-180,180),
        speed:checked(record.enhanced_speed,0) ?? checked(record.speed,0),
        heart:checked(record.heart_rate,30,240),
        cadence:cadence === null ? null : checked((cadence + (checked(record.fractional_cadence,0,1) ?? 0)) * (strideCadence ? 2 : 1),1,300),
        step:finite(record.step_length) ? checked(record.step_length/1000,0.1,4) : null,
        elevation:checked(record.enhanced_altitude,-1000,12000) ?? checked(record.altitude,-1000,12000),
        vertical:checked(record.vertical_oscillation,1,400), verticalRatio:checked(record.vertical_ratio,0.1,100),
        contact:checked(record.stance_time,30,2000), balance:checked(record.stance_time_balance,0,100),
        power:checked(record.power,0,3000)
      }];
    });
    const last = samples.reduce((latest, sample) => Math.max(latest,sample.t),0);
    const end = elapsed ?? last;
    const timerEvents = events.flatMap(event => {
      const stamp = seconds(event.timestamp);
      if (event.event !== 'timer' || stamp === null || stamp < origin || stamp > origin+end) return [];
      const start = event.event_type === 'start';
      return start || ['stop','stop_all','stop_disable','stop_disable_all'].includes(event.event_type)
        ? [{t:stamp-origin, running:start}] : [];
    });
    const deviceLaps = laps.flatMap(lap => {
      const start = seconds(lap.start_time);
      const endStamp = seconds(lap.timestamp);
      const duration = checked(lap.total_elapsed_time,0);
      const finish = endStamp ?? (start !== null && duration !== null ? start+duration : null);
      if (start === null || finish === null || finish <= start || start < origin || start >= origin+end || finish > origin+end+2) return [];
      const step = checked(lap.avg_step_length,100,4000);
      return [{
        start:start-origin, end:Math.min(end,finish-origin), trigger:typeof lap.lap_trigger === 'string' ? lap.lap_trigger : '',
        distance:checked(lap.total_distance,0), time:checked(lap.total_timer_time,0), elapsed:duration,
        heart:checked(lap.avg_heart_rate,30,240), maxHeart:checked(lap.max_heart_rate,30,240),
        cadence:finite(lap.avg_cadence) ? checked((lap.avg_cadence + (checked(lap.avg_fractional_cadence,0,1) ?? 0)) * (strideCadence ? 2 : 1),1,300) : null,
        maxCadence:finite(lap.max_cadence) ? checked(lap.max_cadence * (strideCadence ? 2 : 1),1,300) : null,
        step:step === null ? null : step/1000, gain:checked(lap.total_ascent,0), loss:checked(lap.total_descent,0),
        power:checked(lap.avg_power,0,3000), maxPower:checked(lap.max_power,0,3000),
        speed:checked(lap.enhanced_max_speed ?? lap.max_speed,0),
        vertical:checked(lap.avg_vertical_oscillation,1,400), verticalRatio:checked(lap.avg_vertical_ratio,0.1,100),
        contact:checked(lap.avg_stance_time,30,2000), balance:checked(lap.avg_stance_time_balance,0,100)
      }];
    });
    return {
      samples, events:timerEvents, laps:deviceLaps.sort((a,b) => a.start-b.start),
      elapsed:end, timer:checked(session.total_timer_time,0), sport, version:1
    };
  }

  function timerSpans(events, elapsed) {
    let running = true;
    let start = 0;
    const spans = [];
    for (const event of [...events].sort((a,b) => a.t-b.t)) {
      if (event.running === running) continue;
      if (event.t > start) spans.push({a:start,b:event.t,running});
      start = event.t;
      running = event.running;
    }
    if (elapsed > start) spans.push({a:start,b:elapsed,running});
    return spans;
  }

  function timeline(raw) {
    const {elapsed, sport} = raw;
    const limit = {running:13,walking:6,cycling:40,swimming:4,hiking:8}[sport] ?? 35;
    const strideSport = ['running','walking'].includes(sport);
    const samples = [...raw.samples].sort((a,b) => a.t-b.t).filter((sample,i,list) => sample.t !== list[i+1]?.t);
    const spans = timerSpans(raw.events, elapsed);
    const intervals = [];
    let spanIndex = 0, d = 0;

    function slice(a, b, first, second) {
      if (b <= a) return;
      while (spans[spanIndex]?.b <= a) spanIndex++;
      const pieces = [];
      for (let i = spanIndex; i < spans.length && spans[i].a < b; i++) {
        const span = spans[i];
        pieces.push({a:Math.max(a,span.a), b:Math.min(b,span.b), running:span.running});
      }
      const active = pieces.reduce((sum,piece) => sum+(piece.running ? piece.b-piece.a : 0),0);
      const allowed = first && second && !second.gap && b-a <= 30 && active > 0;
      const measured = allowed && finite(first.d) && finite(second.d) ? second.d-first.d : null;
      const rawSpeed = allowed ? checked(first.speed,0,limit) ?? (first.speed === null ? checked(second.speed,0,limit) : null) : null;
      const distanceRate = measured === null ? null : measured/active;
      const bad = allowed && ((first.speed !== null && rawSpeed === null && first.speed > limit)
        || (distanceRate !== null && (distanceRate < 0 || distanceRate > limit))
        || (distanceRate !== null && rawSpeed !== null && Math.abs(distanceRate-rawSpeed) > Math.max(3, rawSpeed*0.8)));
      const speed = bad ? null : rawSpeed ?? distanceRate;
      const moving = speed !== null && speed >= .3 && (measured === null || measured > 0 || rawSpeed >= .3);
      for (const piece of pieces) {
        const duration = piece.b-piece.a;
        const kind = !piece.running ? 'pause' : bad ? 'outlier' : speed === null ? 'missing' : moving ? 'move' : 'still';
        const estimated = kind === 'move' && measured === null;
        const distance = kind === 'move' ? (estimated ? speed*duration : measured*duration/active) : 0;
        const usable = kind === 'move' || kind === 'still';
        const elevation = usable ? first.elevation : null;
        const nextElevation = usable ? second.elevation : null;
        const hasElevation = finite(elevation) && finite(nextElevation)
          && Math.abs(nextElevation-elevation) <= Math.max(8,4*duration);
        const stepEstimate = kind === 'move' && strideSport && first.step === null && first.cadence > 0
          ? checked(distance/duration * 60/first.cadence,.1,4) : null;
        const metrics = usable ? Object.fromEntries(metricKeys.map(key => [key,first[key]])) : {};
        intervals.push({
          ...metrics, a:piece.a, b:piece.b, kind, d0:d, d1:d+distance, estimated,
          speed:kind === 'move' ? speed : null,
          step:usable ? first.step ?? stepEstimate : null, stepEstimate:stepEstimate !== null,
          z0:hasElevation ? linear(elevation,nextElevation,(piece.a-a)/(b-a)) : null,
          z1:hasElevation ? linear(elevation,nextElevation,(piece.b-a)/(b-a)) : null
        });
        d += distance;
      }
    }

    slice(0,Math.min(elapsed,samples[0]?.t ?? elapsed));
    for (let i=1; i<samples.length && samples[i-1].t<elapsed; i++) {
      slice(samples[i-1].t,Math.min(elapsed,samples[i].t),samples[i-1],samples[i]);
    }
    if (samples.length) slice(samples.at(-1).t,elapsed);
    smoothSpeed(intervals);
    filterElevation(intervals);
    return {intervals, elapsed, distance:d, timer:raw.timer, laps:raw.laps, hasTimerEvents:raw.events.length>0};
  }

  function smoothSpeed(intervals) {
    // Trailing five seconds, weighted by overlap with the time window; reset at non-moving data.
    let start = 0, time = 0, sum = 0;
    for (const [i,point] of intervals.entries()) {
      if (point.kind !== 'move') {
        start = i+1;
        time = sum = 0;
        continue;
      }
      const duration = point.b-point.a;
      time += duration;
      sum += duration*point.speed;
      const bound = point.b-5;
      while (start<i && intervals[start].b <= bound) {
        const first = intervals[start++];
        time -= first.b-first.a;
        sum -= (first.b-first.a)*first.speed;
      }
      const first = intervals[start];
      const excess = Math.max(0,bound-first.a);
      point.smooth = (sum-excess*first.speed)/(time-excess);
    }
  }

  function filterElevation(intervals) {
    // Median of up to five recent endpoints, then a three metre directional hysteresis.
    let recent = [], anchor = null, previous = null, direction = 0;
    for (const point of intervals) {
      point.gain = point.loss = 0;
      if (!finite(point.z0) || !finite(point.z1)) {
        recent = [];
        anchor = previous = null;
        direction = 0;
        continue;
      }
      recent = recent.filter(sample => point.b-sample.t <= 10).slice(-4);
      recent.push({t:point.b,z:point.z1});
      const ordered = recent.map(sample => sample.z).sort((a,b) => a-b);
      const mid = (ordered.length-1)/2;
      const filtered = (ordered[Math.floor(mid)]+ordered[Math.ceil(mid)])/2;
      point.z0 = previous ?? point.z0;
      point.z1 = filtered;
      previous = filtered;
      anchor ??= point.z0;
      const delta = filtered-anchor;
      if ((direction === 1 && delta > 0) || delta >= 3) {
        point.gain = delta;
        anchor = filtered;
        direction = 1;
      } else if ((direction === -1 && delta < 0) || delta <= -3) {
        point.loss = -delta;
        anchor = filtered;
        direction = -1;
      }
    }
  }

  function lower(intervals, value, field) {
    let lo = 0, hi = intervals.length;
    while (lo < hi) {
      const mid = (lo+hi) >>> 1;
      if (intervals[mid][field] <= value) lo = mid+1;
      else hi = mid;
    }
    return lo;
  }

  function distanceAt(model, time) {
    const point = model.intervals[lower(model.intervals,time,'b')];
    if (!point) return model.distance;
    return linear(point.d0,point.d1,Math.max(0,(time-point.a)/(point.b-point.a)));
  }

  function timeAt(model, distance) {
    if (distance <= 0) return 0;
    if (distance >= model.distance) return model.elapsed;
    // The first interval reaching the boundary owns it, before any following pause.
    const point = model.intervals[lower(model.intervals,distance-1e-9,'d1')];
    return linear(point.a,point.b,Math.max(0,Math.min(1,(distance-point.d0)/(point.d1-point.d0))));
  }

  function* pieces(model, start = 0, end = model.elapsed) {
    const list = model.intervals;
    for (let i = lower(list,start,'b'); i < list.length && list[i].a < end; i++) {
      const point = list[i];
      const a = Math.max(start,point.a), b = Math.min(end,point.b);
      if (b <= a) continue;
      const dt = b-a;
      const span = point.b-point.a;
      const fraction = dt/span;
      yield {point, a, b, dt, distance:(point.d1-point.d0)*fraction, fraction,
        z0:finite(point.z0) ? linear(point.z0,point.z1,(a-point.a)/span) : null,
        z1:finite(point.z1) ? linear(point.z0,point.z1,(b-point.a)/span) : null};
    }
  }

  function accumulator() {
    return {
      elapsed:0, time:0, pause:0, still:0, missing:0, outlier:0, distance:0, estimatedDistance:0,
      estimatedStep:0, peakSpeed:0, gain:0, loss:0, elevationTime:0, elevationDistance:0,
      z0:null, z1:null, hearts:{}, minHeart:Infinity,
      maxima:{heart:0,cadence:0,power:0},
      weights:Object.fromEntries(metricKeys.map(key => [key,[0,0]]))
    };
  }

  function accumulate(total, part) {
    const {point,dt,distance,fraction,z0,z1} = part;
    total.elapsed += dt;
    if (point.kind === 'move') {
      total.time += dt;
      total.distance += distance;
      total.peakSpeed = Math.max(total.peakSpeed,point.speed);
      if (point.estimated) total.estimatedDistance += distance;
      if (point.stepEstimate) total.estimatedStep += dt;
    } else total[point.kind] += dt;
    if (finite(z0)) {
      total.z0 ??= z0;
      total.z1 = z1;
      total.elevationTime += dt;
      total.elevationDistance += distance;
      total.gain += point.gain*fraction;
      total.loss += point.loss*fraction;
    }
    for (const [key,pair] of Object.entries(total.weights)) {
      if (!finite(point[key])) continue;
      pair[0] += point[key]*dt;
      pair[1] += dt;
      if (Object.hasOwn(total.maxima,key)) total.maxima[key] = Math.max(total.maxima[key],point[key]);
    }
    if (finite(point.heart)) {
      total.hearts[point.heart] = (total.hearts[point.heart] ?? 0)+dt;
      total.minHeart = Math.min(total.minHeart,point.heart);
    }
  }

  function finish(total) {
    const result = {...total};
    delete result.weights;
    delete result.maxima;
    for (const [key,[sum,time]] of Object.entries(total.weights)) result[key] = time ? sum/time : null;
    for (const [key,value] of Object.entries(total.maxima)) {
      result['max'+key[0].toUpperCase()+key.slice(1)] = total.weights[key][1] ? value : null;
    }
    result.heartTime = total.weights.heart[1];
    result.minHeart = finite(total.minHeart) ? total.minHeart : null;
    result.pace = total.distance > 0 && total.time > 0 ? 1000*total.time/total.distance : null;
    result.speed = result.pace === null ? null : total.distance/total.time;
    result.fastest = total.peakSpeed > 0 ? 1000/total.peakSpeed : null;
    result.gain = total.elevationTime ? total.gain : null;
    result.loss = total.elevationTime ? total.loss : null;
    result.net = total.elevationTime ? total.z1-total.z0 : null;
    result.grade = total.elevationDistance > 0 && total.elevationTime >= .8*total.time
      ? 100*result.net/total.elevationDistance : null;
    return result;
  }

  function summarize(model, start, end) {
    const total = accumulator();
    for (const part of pieces(model,start,end)) accumulate(total,part);
    return finish(total);
  }

  function splits(model, {mode='distance', size=1000, from=0, to=null, axis=mode==='distance'?'distance':'time'} = {}) {
    const max = axis === 'distance' ? model.distance : model.elapsed;
    const end = to ?? max;
    if (!finite(from) || !finite(end) || from < 0 || end <= from || end > max+1e-6) return [];
    const toTime = axis === 'distance' ? value => timeAt(model,value) : value => value;
    const a = toTime(from), b = toTime(Math.min(end,max));
    if (mode === 'lap') {
      return model.laps.flatMap(lap => {
        const start = Math.max(a,lap.start), endTime = Math.min(b,lap.end);
        if (endTime <= start) return [];
        return [{...summarize(model,start,endTime), start,end:endTime, cumulative:distanceAt(model,endTime),
          device:start === lap.start && endTime === lap.end ? lap : null}];
      });
    }
    if (!finite(size) || size <= 0) return [];
    const boundary = mode === 'distance' ? distanceAt(model,a) : a;
    const finishAt = mode === 'distance' ? distanceAt(model,b) : b;
    const count = Math.ceil(Math.max(0,(finishAt-boundary)/size-1e-10));
    if (count > 3000) throw new Error('分段超出 3000 段，请增大间隔或缩小分析范围。');
    let start = a;
    return Array.from({length:count},(_,i) => {
      const next = boundary + (i+1)*size;
      const endTime = i === count-1 ? b : mode === 'distance' ? timeAt(model,next) : next;
      const item = {...summarize(model,start,endTime), start,end:endTime,cumulative:distanceAt(model,endTime)};
      start = endTime;
      return item;
    });
  }

  function distribution(model, zones, metric, smooth = false, start = 0, end = model.elapsed) {
    const totals = zones.map(accumulator);
    const all = accumulator();
    for (const part of pieces(model,start,end)) {
      accumulate(all,part);
      if (metric === 'pace' && part.point.kind !== 'move') continue;
      const datum = metric === 'pace' ? 1000/(smooth ? part.point.smooth : part.point.speed) : part.point.heart;
      if (!finite(datum)) continue;
      const index = zones.findIndex(zone => metric === 'pace'
        ? (zone.min === null || datum > zone.min) && (zone.max === null || datum <= zone.max)
        : (zone.min === null || datum >= zone.min) && (zone.max === null || datum < zone.max));
      if (index !== -1) accumulate(totals[index],part);
    }
    return {total:finish(all), rows:zones.map((zone,i) => ({...zone,...finish(totals[i])}))};
  }

  return {fromFit,timeline,distanceAt,timeAt,pieces,accumulator,accumulate,finish,summarize,splits,distribution};
})();

if (typeof module === 'object') module.exports = fitAnalysis;
