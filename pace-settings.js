'use strict';

(() => {
  const get = key => byId('pace-zone-'+key);
  const today = () => localDay(Date.now());
  const inputPace = value => {
    if (!/^\d{1,3}:[0-5]\d(?:\.\d{1,6})?$/.test(value)) throw new Error('配速请填写分:秒，例如 5:20。');
    const [minutes, seconds] = value.split(':').map(Number);
    return minutes*60+seconds;
  };
  const pace = value => value === null ? '' : formatPace(value).split(' ')[0];
  let draft = [];

  function rowField(type, value, label) {
    const field = document.createElement('input');
    field.type = type;
    field.value = value;
    field.setAttribute('aria-label',label);
    return field;
  }

  function renderRows(rows) {
    draft = rows;
    const controls = rows.map((row,i) => {
      const group = document.createElement('div');
      group.className = 'pace-zone-row';
      const name = rowField('text',row.name,'第 '+(i+1)+' 区名称');
      name.maxLength = 32;
      const color = rowField('color',row.color,'第 '+(i+1)+' 区颜色');
      const bound = (key,label) => {
        const field = rowField('text',pace(row[key]),label);
        field.inputMode = 'text';
        field.placeholder = '不限';
        field.dataset.original = field.value;
        field.dataset.value = row[key] ?? '';
        return field;
      };
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'secondary';
      remove.textContent = '删除';
      remove.setAttribute('aria-label','删除第 '+(i+1)+' 区');
      remove.addEventListener('click', () => {
        try { renderRows(readRows().filter((_,index)=>index!==i)); }
        catch (error) { setText('pace-zone-status',error.message); }
      });
      group.append(name,color,bound('min','快端（分钟:秒/公里）'),bound('max','慢端（分钟:秒/公里）'),remove);
      return group;
    });
    get('rows').replaceChildren(...controls);
  }

  function readRows() {
    return [...get('rows').children].map(group => {
      const [name,color,min,max] = group.querySelectorAll('input');
      const number = field => {
        if (!field.value.trim()) return null;
        return field.value===field.dataset.original ? Number(field.dataset.value) : inputPace(field.value.trim());
      };
      return {name:name.value,color:color.value,min:number(min),max:number(max)};
    });
  }

  function modeFields() {
    const mode = get('mode').value;
    get('threshold-field').hidden = mode!=='threshold';
    get('mas-field').hidden = mode!=='mas';
    get('generate').hidden = mode==='manual';
  }

  function base(mode) {
    if (mode==='manual') return null;
    if (mode==='threshold') {
      const field = get('threshold');
      return field.value===field.dataset.display && field.dataset.exact ? Number(field.dataset.exact) : inputPace(field.value.trim());
    }
    const speed = Number(get('mas').value);
    if (!(speed>0 && speed<=60)) throw new Error('请输入 0 至 60 公里/小时之间的 MAS。');
    return 3600/speed;
  }

  function load(version) {
    const threshold = version?.mode==='threshold' ? version.base : activeProfile()?.ltPace;
    const field = get('threshold');
    field.value = threshold ? pace(threshold) : '';
    field.dataset.exact = threshold ?? '';
    field.dataset.display = field.value;
    get('mas').value = version?.mode==='mas' ? String(3600/version.base) : '';
    get('mode').value = version?.mode ?? 'threshold';
    get('date').value = version?.date ?? today();
    modeFields();
    renderRows(version?.zones ?? []);
  }

  function refresh() {
    const versions = activeProfile()?.paceHistory ?? [];
    get('versions').replaceChildren(new Option('当前生效方案',''),...versions.map(version =>
      new Option(version.date+' · '+({threshold:'阈值',mas:'MAS',manual:'自定义'}[version.mode]),version.date)));
    load(paceZones.selected(activeProfile(),today()));
  }

  function handle(key,event,action) {
    get(key).addEventListener(event, async () => {
      try { await action(); }
      catch (error) { setText('pace-zone-status',error.message); }
    });
  }

  handle('mode','change',modeFields);
  handle('versions','change',() => {
    const match = activeProfile().paceHistory?.find(version=>version.date===get('versions').value);
    load(match ?? paceZones.selected(activeProfile(),today()));
  });
  handle('generate','click',() => {
    const mode = get('mode').value;
    renderRows(paceZones.generated(mode,base(mode)));
    setText('pace-zone-status','已生成建议，可编辑区间后保存。');
  });
  handle('reset','click',() => {
    const threshold = activeProfile().ltPace || base('threshold');
    get('mode').value = 'threshold';
    get('threshold').value = pace(threshold);
    modeFields();
    renderRows(paceZones.generated('threshold',threshold));
    setText('pace-zone-status','默认区间已填入，保存后生效。');
  });
  handle('add','click',() => {
    if (draft.length>=12) throw new Error('最多 12 个区间。');
    renderRows([...readRows(),{name:'自定义区间',color:'#749944',min:null,max:null}]);
  });
  handle('vdot','click',() => {
    showPanel('vdot');
    window.scrollTo(0,0);
  });
  handle('save','click',async () => {
    const id = profileStore.active;
    const date = get('date').value;
    const mode = get('mode').value;
    const version = {date,mode,base:base(mode),zones:paceZones.validate(readRows())};
    paceZones.history([version]);
    await commitProfiles(previous => {
      const profile = previous.profiles.find(item=>item.id===id);
      if (!profile) throw new Error('该档案已删除。');
      const versions = (profile.paceHistory ?? []).filter(item=>item.date!==date);
      const updated = {...profile,paceHistory:paceZones.history([...versions,version])};
      return {...previous,profiles:previous.profiles.map(item=>item.id===id?updated:item)};
    });
    setText('pace-zone-status','已保存 '+date+' 生效的配速区间。');
  });
  document.addEventListener('running-panel',event => { if (event.detail==='zones') refresh(); });
  document.addEventListener('training-profile-change',() => {
    if (!byId('panel-zones').hidden) refresh();
  });
})();
