"""Local Chromium workflow with generated strings. No athlete files needed."""
import os
from pathlib import Path
from tempfile import TemporaryDirectory
from playwright.sync_api import sync_playwright, expect

url = os.getenv('LAB_URL', 'http://localhost:3000/')
csv = '''运动日期,项目,路线,运动时长,心率,名称
2021-07-01,跑步,5,25:00,152,"=SUM(1,2)"
2021-07-01,跑步,5,25:00,152,其他来源
2021-07-03,骑行,15,42:00,140,"=SUM(1,2)"
'''
gpx = '''<gpx xmlns="http://www.topografix.com/GPX/1/1" xmlns:x="urn:x"><trk>
<name>A &amp; B</name><type>running</type><trkseg>
<trkpt lat="0" lon="0"><ele>5</ele><time>2021-07-02T00:00:00Z</time><extensions><x:hr>150</x:hr></extensions></trkpt>
<trkpt lat="0" lon="0.0003"><ele>6</ele><time>2021-07-02T00:00:10Z</time></trkpt>
</trkseg><trkseg>
<trkpt lat="0" lon="1"><time>2021-07-02T00:00:20Z</time></trkpt>
<trkpt lat="0" lon="1.0003"><time>2021-07-02T00:00:30Z</time></trkpt>
</trkseg></trk></gpx>'''
tcx = '''<TrainingCenterDatabase xmlns="http://www.garmin.com/xmlschemas/TrainingCenterDatabase/v2">
<Activities><Activity Sport="Running"><Id>2021-07-04T01:00:00Z</Id>
<Lap StartTime="2021-07-04T01:00:00Z"><TotalTimeSeconds>10</TotalTimeSeconds><DistanceMeters>30</DistanceMeters>
<AverageHeartRateBpm><Value>160</Value></AverageHeartRateBpm><Track>
<Trackpoint><Time>2021-07-04T01:00:00Z</Time><DistanceMeters>0</DistanceMeters>
<Extensions><TPX><RunCadence>85</RunCadence><Watts>230</Watts></TPX></Extensions></Trackpoint>
<Trackpoint><Time>2021-07-04T01:00:10Z</Time><DistanceMeters>30</DistanceMeters></Trackpoint>
</Track></Lap></Activity></Activities></TrainingCenterDatabase>'''

def file(name,text):
    return {'name':name,'mimeType':'application/octet-stream','buffer':text.encode()}

with sync_playwright() as pw, TemporaryDirectory() as work:
    b=pw.chromium.launch(executable_path=os.getenv('CHROMIUM','/usr/bin/chromium'))
    ctx=b.new_context(viewport={'width':360,'height':780},has_touch=True,is_mobile=True,timezone_id='Asia/Shanghai')
    p=ctx.new_page()
    errors=[]
    p.on('pageerror',lambda err:errors.append(str(err)))
    p.on('dialog',lambda dialog:dialog.accept())
    p.goto(url)
    def el(key):return p.locator('#'+key)
    def nav(key):p.locator('[data-panel="'+key+'"]').click()
    def wait(key,text):
        try:expect(el(key)).to_contain_text(text)
        except AssertionError:
            print(errors,el('archive-status').text_content(),el('lab-status').text_content())
            raise
    expect(el('archive-choose')).to_be_enabled()
    el('archive-files').set_input_files([file('test.csv',csv),file('test.gpx',gpx),file('test.tcx',tcx)])
    wait('archive-title','test.csv')
    el('archive-map-panel').locator('summary').click()
    el('map-distance').select_option('路线')
    el('unit-distance').select_option('km')
    wait('archive-note','疑似重复 1')
    el('archive-body').locator('select').nth(1).select_option(index=2)
    el('archive-commit').click()
    for name in ['gpx','tcx']:
        wait('archive-title','test.'+name)
        wait('archive-note','待写入 1')
        el('archive-commit').click()
    wait('archive-status','写入 5 · 其中合并 1')
    wait('lab-count','4 / 4')
    entries=p.evaluate('trainingRecords.list()')
    by_source={e['source']:e for e in entries}
    assert by_source['csv']['distance']==5000
    track=by_source['gpx']
    assert 66<track['distance']<67 and track['elapsed']==30 and track['duration'] is None
    assert track['file']=='A & B' and track['heart']==150
    lap=by_source['tcx']
    assert lap['heart']==160 and lap['power']==230 and lap['cadence']==170 and lap['duration']==10
    el('lab-selection').select_option(lap['id'])
    el('split-mode').select_option('lap')
    expect(el('split-table').locator('tbody tr')).to_have_count(1)
    el('lab-selection').select_option(track['id'])
    expect(el('split-table').locator('tbody tr')).to_have_count(1)
    wait('split-table','66.72')
    nav('profile')
    with p.expect_download() as dl:el('backup-export').click()
    backup=Path(work)/'backup.json'
    dl.value.save_as(backup)
    el('backup-file').set_input_files(backup)
    wait('backup-status','已恢复')
    nav('lab')
    wait('lab-count','4 / 4')
    assert p.evaluate("trainingRecords.list().find(e=>e.source==='tcx').power")==230
    el('archive-export').locator('..').locator('summary').click()
    for ext in ['json','csv','xlsx']:
        with p.expect_download() as dl:el('archive-export').locator('[data-export='+ext+']').click()
        out=Path(work)/('summary.'+ext)
        dl.value.save_as(out)
        if ext=='csv':assert "'=SUM(1,2)" in out.read_text()
        if ext=='xlsx':assert out.read_bytes().startswith(b'PK')
        el('archive-files').set_input_files(out)
        wait('archive-note','疑似重复 4')
        el('archive-cancel').click()
        expect(el('archive-dialog')).to_be_hidden()
        wait('archive-status','取消 1')
    nav('stats')
    el('stats-month').fill('2021-07')
    el('stats-period').select_option('quarter')
    wait('stats-summary','4')
    el('stats-period').select_option('custom')
    el('stats-from').fill('2021-07-01')
    el('stats-to').fill('2021-07-01')
    wait('stats-summary','5 公里')
    el('stats-review').click()
    wait('quality-count','已检查 4')
    wait('quality-filter','缺失关键数据')
    el('quality-close').click()
    el('stats-period').select_option('year')
    el('stats-source').select_option('tcx')
    wait('stats-summary','0.03 公里')
    el('stats-table').locator('summary').click()
    el('stats-trend-rows').locator('button').last.click()
    el('stats-links').locator('button').first.click()
    wait('lab-source','TCX')
    assert p.evaluate('document.documentElement.scrollWidth === innerWidth')
    assert not errors,errors
    print('PASS mapped CSV, merge, GPX segment boundaries, TCX Lap, extensions restore, exports, filters, reports, quality and drill-down')
