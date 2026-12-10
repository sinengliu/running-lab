const test = require('node:test');
const assert = require('node:assert/strict');
const a = require('../analysis-core.js');
const approx = (actual,expected) => assert.ok(Math.abs(actual-expected)<1e-6, actual + ' ≠ ' + expected);

function fixture({speeds, pause=false, anomaly=false}) {
  const samples = [];
  let t = 0, d = 0;
  for (const [speed,length] of speeds) {
    for (let i=0; i<length; i++,t+=5) {
      const stopped = pause && t>=100 && t<120;
      samples.push({t,d,speed:stopped?0:speed,heart:anomaly&&t===150?null:140+speed*5,cadence:180,step:null,elevation:t/20});
      d += stopped?0:5*speed;
    }
  }
  samples.push({...samples.at(-1),t,d});
  return a.timeline({samples,events:pause?[{t:100,running:false},{t:120,running:true}]:[],laps:[],elapsed:t,timer:t-(pause?20:0),sport:'running'});
}

test('distance boundaries are interpolated and final remainder is retained', () => {
  const m = fixture({speeds:[[3,81]],pause:true});
  const rows = a.splits(m);
  assert.equal(rows.length,2);
  approx(rows[0].distance,1000);
  approx(rows[0].time,1000/3);
  approx(rows[0].pause,20);
  approx(rows[1].distance,155);
  approx(rows[0].time+rows[1].time,385);
  approx(rows[0].gain+rows[1].gain,a.summarize(m).gain);
  approx(rows[0].pace,1000/3);
  approx(rows[0].step,1);
});

test('non-uniform timestamp intervals weight samples, while pause and GPS jumps retain separate time', () => {
  const sample = (t,d,heart,speed=3) => ({t,d,heart,speed,step:null,elevation:null,cadence:null,power:null});
  const m = a.timeline({samples:[sample(0,0,120),sample(4,12,180),sample(20,60,150),sample(25,320,160),sample(65,350,0)],
    events:[{t:9,running:false},{t:15,running:true}],laps:[],elapsed:65,timer:59,sport:'running'});
  const summary=a.summarize(m);
  approx(summary.pause,6);
  approx(summary.outlier,5);
  approx(summary.missing,40);
  approx(summary.time,14);
  approx(summary.heart,(120*4+180*10)/14);
  assert.equal(summary.gain,null);
});

test('400 and 1000 m reps, custom range, pace boundaries and lap basis', () => {
  const m=fixture({speeds:[[4,20],[2,10],[4,50],[2,12],[4,20]],anomaly:true});
  const byDistance=a.splits(m,{mode:'distance',size:400});
  approx(byDistance[0].time,100);
  approx(a.splits(m,{mode:'distance',size:1000})[0].distance,1000);
  const range=a.splits(m,{mode:'time',size:30,axis:'time',from:18,to:97});
  assert.deepEqual(range.map(r=>r.elapsed),[30,30,19]);
  const dist=a.distribution(m,[{name:'fast',min:null,max:250},{name:'edge',min:250,max:500},{name:'slow',min:500,max:null}],'pace');
  assert.deepEqual(dist.rows.map(r=>r.time),[450,110,0]);
  approx(dist.rows.reduce((v,r)=>v+r.distance,0),m.distance);
  m.laps=[{start:0,end:100,time:100,distance:400},{start:100,end:150,time:50,distance:100}];
  assert.deepEqual(a.splits(m,{mode:'lap'}).map(r=>r.device.distance),[400,100]);
});

test('FIT cadence and single-step length mapping, filtered heart values', () => {
  const date=new Date('2025-01-01T00:00Z');
  const m=a.fromFit([{timestamp:date,cadence:89,fractional_cadence:.5,step_length:1230,heart_rate:255}],[],[],{},+date,'running');
  assert.equal(m.samples[0].cadence,179);
  assert.equal(m.samples[0].step,1.23);
  assert.equal(m.samples[0].heart,null);
});

test('threshold speed percentages invert into exact, contiguous pace boundaries and dates', () => {
  const p = require('../pace-zones.js');
  const threshold = p.generated('threshold',300);
  approx(threshold[0].min,400);
  approx(threshold[1].min,300/.85);
  assert.deepEqual(p.validate(threshold),threshold);
  const broken=structuredClone(threshold);
  broken[1].max-=1;
  assert.throws(()=>p.validate(broken),/空缺/);
  broken[1].max+=2;
  assert.throws(()=>p.validate(broken),/重叠/);
  const newer=p.generated('mas',240);
  const profile={ltPace:300,paceHistory:p.history([
    {date:'2025-07-01',mode:'mas',base:240,zones:newer},
    {date:'2025-01-01',mode:'threshold',base:300,zones:threshold}
  ])};
  assert.equal(p.selected(profile,'2025-06-30').mode,'threshold');
  assert.equal(p.selected(profile,'2025-07-01').mode,'mas');
  assert.equal(p.selected(profile,'2024-12-31').fallback,true);
  assert.equal(p.dayOK('2025-02-29'),false);
});

test('interval suggestions, terrain classes and stability gate', () => {
  global.fitAnalysis = a;
  const w = require('../specialty.js');
  const interval = fixture({speeds:[[4,20],[2,12],[4,50],[2,12],[4,20]]});
  const detected = w.detect(interval);
  assert.deepEqual(detected.groups.map(g=>g.type),['work','recover','work','recover','work']);
  assert.equal(Math.round(a.summarize(interval,detected.groups[0].start,detected.groups[0].end).distance),400);
  assert.equal(Math.round(a.summarize(interval,detected.groups[2].start,detected.groups[2].end).distance),1000);
  assert.throws(()=>w.validateGroups([{type:'work',start:0,end:50},{type:'recover',start:49,end:100}],200),/重叠/);
  const training=w.endurance(interval);
  assert.equal(training.decoupling,null);
  const stable = fixture({speeds:[[3,400]]});
  for (const point of stable.intervals) {
    point.z1 = point.z0 = 12;
    point.gain = point.loss = 0;
    if (point.a>=1000) point.heart = 160;
  }
  const fit = w.endurance(stable);
  approx(fit.first.distance,3000);
  approx(fit.second.distance,3000);
  approx(fit.decoupling,100*(1-155/160));
  approx(w.terrain(stable).rows[2].distance,6000);
});
