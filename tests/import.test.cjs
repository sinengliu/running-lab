const test = require('node:test');
const assert = require('node:assert/strict');
global.paceZones = require('../pace-zones.js');
global.reportedTraining = require('../reported-core.js');
global.localDay = stamp=>new Date(stamp).toISOString().slice(0,10);
const screenshot = require('../screenshot-parse.js');

test('merge supported bilingual OCR fields and mark conflicting values for review', () => {
  const draft = screenshot.parse([
    {confidence:93,text:'户外跑步\n2026年12月8日 08:30\n运动距离 5.20 公里\n运动时长 00:31:12\n平均配速 6:00\n平均心率 144\n平均步频 170'},
    {confidence:86,text:'Running\nDistance 5.22 km\nTotal Ascent 123 m\nCalories 350 kcal\nAverage step length 95 cm\nMaximum heart rate 167\nSplits (km)\n1 05:52 139\n2 06:03 144'}
  ]);
  assert.equal(draft.data.date,'2026-12-08');
  assert.equal(draft.data.clock,'08:30');
  assert.equal(draft.data.distance,5200);
  assert.deepEqual(draft.review.distance,{low:true,alternatives:[5220]});
  assert.equal(draft.data.time,1872);
  assert.equal(draft.data.pace,360);
  assert.equal(draft.data.heart,144);
  assert.equal(draft.data.cadence,170);
  assert.ok(Math.abs(draft.data.step-.95)<1e-9);
  assert.equal(draft.data.ascent,123);
  assert.equal(draft.data.calories,350);
  assert.equal(draft.data.maxHeart,167);
  assert.deepEqual(draft.data.splits,[{distance:1000,time:352,heart:139},{distance:1000,time:363,heart:144}]);
  assert.equal(draft.review.splits.low,true);
});

test('different sports and conflicting FIT candidates do not silently hide confirmed entries', () => {
  const start=Date.parse('2026-12-08T08:30:00Z');
  const fit={start,sportId:'running',distance:5201,duration:1871};
  const ocr={...fit,distance:5200,reported:{date:'2026-12-08',clock:'08:30'}};
  assert.deepEqual(reportedTraining.preferred([fit,ocr]),[fit]);
  assert.equal(reportedTraining.preferred([fit,{...fit,start:start+1000},ocr]).length,3);
  assert.equal(reportedTraining.matches(fit,{...ocr,sportId:'cycling'}),false);
  assert.equal(reportedTraining.matches(fit,{...ocr,reported:{...ocr.reported,standalone:true}}),false);
  assert.throws(()=>reportedTraining.validate({source:'manual',label:'合成测试',sport:'running',date:'2026-12-08',clock:'',
    distance:1000,time:300,elapsed:250,splits:[]}),/经过时间/);
});

test('two-column summary and split-bar text select label-aligned values', () => {
  const draft = screenshot.parse([
    {confidence:88,text:'户外跑步\n2025/05/09 08:00\n25:00:00\n平均配速\n不足 1 公里用时 209"'},
    {confidence:66,layout:'huawei-summary',column:'left',kilometers:true,text:'4.38..\n00:24:45\n运动时间\n85=x\n平均步幅\n18.5«\n累计爬升'},
    {confidence:71,layout:'huawei-summary',column:'right',text:'5 39 »=\n平均配速\n166 步/分钟\n平均步频\n141 次/分\n平均心率'},
    {confidence:90,layout:'huawei-splits',text:'1 5\'36"\n2 5\'39"\n3 5\'42"\n4 5\'39"'}
  ]);
  assert.equal(draft.data.distance,4380);
  assert.equal(draft.data.time,1485);
  assert.equal(draft.data.pace,339);
  assert.equal(draft.data.step,.85);
  assert.equal(draft.review.step.low,true);
  assert.equal(draft.data.ascent,18.5);
  assert.equal(draft.data.cadence,166);
  assert.equal(draft.data.heart,141);
  assert.equal(draft.data.splits.length,5);
  assert.equal(draft.review.splits.estimatedTail,true);
  assert.deepEqual(draft.data.splits.at(-1),{distance:380,time:129,heart:null});
  assert.equal(draft.review.splits.low,true);
});

test('misread chart number cannot silently become pace when totals contradict it', () => {
  const draft = screenshot.parse([{confidence:94,text:'运动距离 5.00 公里\n运动时间 00:25:00\n平均配速 25:00'}]);
  assert.equal(draft.data.pace,undefined);
  assert.equal(draft.review.pace.low,true);
  assert.deepEqual(draft.review.pace.alternatives,[1500]);
});
