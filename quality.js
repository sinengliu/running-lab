'use strict';

(()=>{
  const get=key=>byId('quality-'+key);
  const dialog=get('dialog');
  const filter=get('filter');
  let flagged=[];
  function render() {
    const matched=flagged.filter(({issues})=>issues.some(issue=>issue.startsWith(filter.value)));
    get('count').textContent='已检查 '+trainingRecords.list().length+' 条 · 待核对 '+flagged.length+' 条 · 当前显示 '+matched.length+' 条';
    const list=get('list');
    list.replaceChildren();
    let offset=0;
    function more() {
      list.querySelector('.load-more')?.remove();
      const limit=Math.min(matched.length,offset+25);
      for (;offset<limit;offset++) {
        const {entry,issues,matches}=matched[offset];
        const article=document.createElement('article');
        const title=document.createElement('strong');
        title.textContent=issues.join(' / ');
        article.append(title);
        for (const [index,item] of [entry,...matches.slice(0,4)].entries()) {
          const button=document.createElement('button');
          button.className='secondary';
          button.textContent=(index?'对照 · ':'查看 · ')+[historyModel.day(item)||'日期缺失',item.sport,
            item.distance!=null?Number((item.distance/1000).toFixed(3))+' 公里':'',item.file].filter(Boolean).join(' · ');
          button.onclick=()=>{dialog.close();trainingRecords.open(item.id);};
          article.append(button);
          if (index) {
            const merge=document.createElement('button');
            merge.className='secondary';
            merge.textContent='与此对照记录合并';
            merge.onclick=async()=>{
              if (!confirm('将这两次运动合为一次统计并保留所有来源？')) return;
              merge.disabled=true;
              try {
                await trainingDb.mergeExisting(entry.profileId,profileStore.datasetId,entry.id,item.id);
                await trainingRecords.reload();
              } catch(error) {get('count').textContent=error.message;}
              finally {merge.disabled=false;}
            };
            article.append(merge);
          }
        }
        list.append(article);
      }
      if (offset<matched.length) {
        const button=document.createElement('button');
        button.className='secondary load-more';
        button.textContent='显示更多';
        button.onclick=more;
        list.append(button);
      }
    }
    more();
  }
  function show() {
    flagged=historyStats.review(trainingRecords.list());
    const types=new Set(flagged.flatMap(item=>item.issues.map(issue=>issue.split(' · ')[0])));
    filter.replaceChildren(new Option('全部问题',''),...[...types].map(t=>new Option(t,t)));
    render();
    if (!dialog.open) dialog.showModal();
  }
  filter.onchange=render;
  get('close').onclick=()=>dialog.close();
  byId('stats-review').onclick=byId('archive-review').onclick=show;
  document.addEventListener('training-profile-change',()=>dialog.close());
  document.addEventListener('training-records-change',()=>{if (dialog.open) show();});
})();
