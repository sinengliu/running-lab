const test=require('node:test');
const assert=require('node:assert/strict');
const model=require('../history-model.js');

test('observed column signature uses explicit input units and preserves missing metrics',()=>{
  const row={date:'2020-06-01',type:'越野跑',startTime:'2020-06-01T01:15:00+08:00',
    distanceKm:2.5,durationMinutes:15,avgPaceSecPerKm:360,avgHeartRate:null,maxHeartRate:null,
    avgCadence:164,avgStrideLength:100,totalAscent:-1,caloriesBurned:180};
  const columns=Object.keys(row);
  assert.equal(model.isHuawei(columns),true);
  const summary=model.normalize(row,model.guess(columns),'json','test');
  assert.equal(summary.start,Date.parse(row.startTime));
  assert.equal(model.day(summary),row.date);
  assert.equal(summary.sportId,'running');
  assert.equal(summary.sport,'越野跑');
  assert.deepEqual([summary.distance,summary.duration,summary.step,summary.pace],[2500,900,1,360]);
  assert.deepEqual([summary.ascent,summary.descent,summary.heart],[-1,null,null]);
  assert.equal(model.isHuawei(['date','distanceKm','avgStrideLength']),false);
});
test('rejects calendar overflow and ambiguous numbers, maps units without changing the row',()=>{
  assert.equal(model.stamp('2025-02-29'),null);
  assert.equal(model.measure('', 'step','cm'),null);
  assert.equal(model.measure('42 km','distance','m'),null);
  assert.equal(model.measure('0:35:01','duration','s'),2101);
  assert.equal(model.measure('5:59','pace','s'),359);
  assert.equal(model.measure(90000,'duration','ms'),90);
  const raw={date:'2024-02-29','track.d':5};
  const mapping=model.guess(Object.keys(raw));
  mapping.distance={column:'track.d',unit:'km'};
  const info=model.normalize(raw,mapping,'json','demo');
  assert.equal(info.distance,5000);
  assert.equal(raw['track.d'],5);
});

global.historyModel=model;
global.localDay=t=>new Date(t).toISOString().slice(0,10);
global.reportedTraining=require('../reported-core.js');
const groups=require('../history-groups.js');
const csv=require('../history-csv.js');
test('only overlapping workout times qualify, including midnight crossings',()=>{
  const a={start:Date.parse('2020-01-01T23:59:58Z'),distance:400,duration:120,sportId:'running'};
  assert.equal(groups.matches(a,{...a,start:a.start+6000}),true);
  assert.equal(groups.matches(a,{...a,start:a.start+125000}),false);
  assert.equal(groups.matches(a,{...a,sportId:'cycling'}),false);
  assert.equal(groups.matches(a,{...a,duration:null}),false);
});
test('prefer FIT, fill only missing values, retain both inputs and allow separation',()=>{
  const a={id:'a',source:'fit',distance:5200,step:null},b={id:'b',source:'json',distance:5210,step:1};
  groups.log(b,'merge','a'.repeat(32));
  groups.log(a,'merge','a'.repeat(32));
  const [merged]=groups.preferred([b,a]);
  assert.equal(merged.id,a.id);
  assert.equal(merged.step,1);
  assert.equal(merged.distance,5200);
  assert.equal(a.step,null);
  groups.log(b,'unlink');
  assert.equal(groups.preferred([b,a]).length,2);
  assert.equal(b.audit.events.length,2);
});
test('quoted CSV preserves commas and line breaks, escapes spreadsheet formulas',()=>{
  assert.deepEqual(csv.read('a,b\r\n"1,2","x\ny""z"'),[['a','b'],['1,2','x\ny"z']]);
  assert.throws(()=>csv.read('"unfinished'));
  assert.ok(csv.write([[' +3',-1]]).includes('"\' +3","-1"'));
});

global.historyGroups=groups;
const reports=require('../history-stats.js');
test('weighted summaries use only known data, zero is distinct from absence',()=>{
  const data=reports.aggregate([{sportId:'running',distance:1000,duration:200,heart:150,step:1.2,ascent:0},
    {sportId:'running',distance:3000,duration:1200,heart:160,step:null,ascent:null},
    {sportId:'cycling',distance:5000,duration:null,heart:null}]);
  assert.equal(data.step,1.2);
  assert.equal(data.pace,350);
  assert.equal(data.distance,9000);
  assert.equal(data.running,4000);
  assert.equal(data.descent,null);
  assert.equal(data.ascent,0);
  assert.equal(data.heart,(150*200+160*1200)/1400);
});
test('quality review flags outliers and duplicate pairs without mutating inputs',()=>{
  const a=Object.freeze({id:'1',start:1,distance:2000,duration:500,pace:88,sportId:'running',
    heart:270,cadence:400,step:10,ascent:-2});
  const flagged=reports.review([a,{...a,id:'2'}]);
  assert.equal(flagged.length,2);
  assert.deepEqual(flagged[0].issues,['异常心率','异常配速','距离、用时与配速不一致','异常步频','异常步幅','异常累计爬升','疑似重复']);
  assert.match(reports.flags({})[0],/缺失关键数据/);
});
test('old auto-linked manual rows remain linked after FIT annotations',()=>{
  const start=Date.parse('2020-06-01T10:00:00Z');
  const fit={id:'fit',start,profileId:'p',source:'fit',digest:'old',distance:1000,duration:300,sportId:'running'};
  const manual={id:'manual',start,source:'manual',distance:1000,duration:300,sportId:'running',
    reported:{date:localDay(start),clock:'10:00'}};
  assert.equal(groups.preferred([fit,manual]).length,1);
  groups.log(fit,'annotate');
  assert.equal(groups.preferred([fit,manual]).length,1);
  groups.log(fit,'unlink');
  assert.equal(groups.preferred([fit,manual]).length,2);
});
