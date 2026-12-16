'use strict';

const trainingDb = (() => {
  const stateStores = ['state'];
  const activityStores = ['activities', 'curves', 'files'];
  const allStores = [...stateStores, ...activityStores];
  const channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel('running-lab-v4') : null;
  channel?.addEventListener('message', () => document.dispatchEvent(new Event('training-data-remote')));
  let connection;

  function open() {
    if (!connection) connection = new Promise((resolve, reject) => {
      const request = indexedDB.open('running-lab', 3);
      request.onupgradeneeded = event => {
        // Version 3 adds history details to curves and numeric activity fields without rewriting older rows.
        // Older app tabs must reopen after upgrading before they can write again.
        if (event.oldVersion !== 0) {
          // Distinct files with equal rounded metrics can represent separate sessions.
          const store=request.transaction.objectStore('activities');
          store.deleteIndex('identity');
          store.createIndex('identity',['profileId','identity']);
          return;
        }
        const db = request.result;
        db.createObjectStore('state');
        const activities = db.createObjectStore('activities', {keyPath:['profileId','id']});
        activities.createIndex('profile', 'profileId');
        activities.createIndex('file', ['profileId','digest']);
        activities.createIndex('identity', ['profileId','identity']);
        db.createObjectStore('curves', {keyPath:['profileId','id']});
        db.createObjectStore('files', {keyPath:['profileId','digest']});
      };
      request.onblocked = () => document.dispatchEvent(new Event('training-db-blocked'));
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => {
          db.close();
          connection = null;
        };
        resolve(db);
      };
    }).catch(error => {
      connection = null;
      throw error;
    });
    return connection;
  }

  const value = request => new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

  async function run(names, mode, callback) {
    const db = await open();
    const tx = db.transaction(names, mode);
    const stores = Object.fromEntries(names.map(name => [name, tx.objectStore(name)]));
    const done = new Promise((resolve, reject) => {
      tx.oncomplete = resolve;
      tx.onabort = () => reject(tx.error ?? new Error('数据库操作已取消。'));
    });
    // Observe early aborts even when a request in the callback is still pending.
    done.catch(() => {});
    try {
      const result = await callback(stores);
      await done;
      if (mode === 'readwrite') channel?.postMessage('changed');
      return result;
    } catch (error) {
      try { tx.abort(); } catch {}
      throw error;
    }
  }

  function checkDataset(state, datasetId) {
    if (state?.datasetId !== datasetId) throw new Error('完整备份已恢复，请重新发起操作。');
  }

  // The preview and its commit may be minutes apart. Reject stale duplicate
  // decisions rather than silently adding a second copy from another tab.
  const revisionKey=id=>['revision',id];
  async function bump(stores,profileId,expected) {
    const key=revisionKey(profileId);
    const current=await value(stores.state.get(key))??0;
    if (expected!==undefined&&expected!==current) throw new Error('预览后记录已变化，请重新选择文件核对。');
    stores.state.put(current+1,key);
    return current+1;
  }

  function checkProfile(state, profileId) {
    if (!state.profiles.some(profile => profile.id === profileId)) {
      throw new Error('档案已变更，请重新选择档案。');
    }
  }

  function saveActivity({activities, curves}, profileId, entry) {
    const {series, analysis, detail, ...activity} = entry;
    activities.add({...activity, profileId});
    curves.add({profileId, id:entry.id, series, analysis, detail});
  }

  async function importOne(stores,profileId,entry) {
    const {decision={action:'import'},...saved}=entry;
    if (decision.action==='merge') {
      const target=await value(stores.activities.get([profileId,decision.target]));
      if (!target||!historyGroups.matches(entry,target)) throw new Error('合并对象已变化，请重新预览。');
      const group=target.audit?.group??newProfileId();
      historyGroups.log(target,'merge',group,saved.id);
      historyGroups.log(saved,'merge',group,target.id);
      stores.activities.put(target);
    } else historyGroups.log(saved,decision.action);
    saveActivity(stores,profileId,saved);
  }

  async function removeActivity(stores, profileId, id) {
    const key = [profileId, id];
    const entry = await value(stores.activities.get(key));
    if (!entry) return;
    stores.activities.delete(key);
    stores.curves.delete(key);
    if (!entry.digest) return;
    const fileKey = [profileId, entry.digest];
    if (!await value(stores.activities.index('file').count(fileKey))) stores.files.delete(fileKey);
  }

  return {
    initialize: fallback => run(stateStores, 'readwrite', async ({state}) => {
      const stored = await value(state.get('app'));
      if (stored) return stored;
      state.add(fallback, 'app');
      return fallback;
    }),
    readState: () => run(stateStores, 'readonly', stores => value(stores.state.get('app'))),
    changeState: (datasetId, change, deleteProfileId) => run(allStores, 'readwrite', async stores => {
      const previous = await value(stores.state.get('app'));
      checkDataset(previous, datasetId);
      const next = change(previous);
      if (deleteProfileId) {
        stores.state.delete(revisionKey(deleteProfileId));
        const entries = await value(stores.activities.index('profile').getAll(deleteProfileId));
        for (const entry of entries) await removeActivity(stores, deleteProfileId, entry.id);
      }
      stores.state.put(next, 'app');
      return next;
    }),
    list: profileId => run(['activities'], 'readonly', stores => value(stores.activities.index('profile').getAll(profileId))),
    curve: (profileId, id) => run(['curves'], 'readonly', stores => value(stores.curves.get([profileId,id]))),
    rawFile: (profileId, digest) => run(['files'], 'readonly', stores => value(stores.files.get([profileId,digest]))),
    reviewSnapshot: profileId=>run(['state','activities'],'readonly',async stores=>{
      const [entries,revision]=await Promise.all([value(stores.activities.index('profile').getAll(profileId)),
        value(stores.state.get(revisionKey(profileId)))]);
      return {entries,revision:revision??0};
    }),
    importBatch: (profileId,datasetId,entries,revision) => run(allStores,'readwrite',async stores=>{
      const state=await value(stores.state.get('app'));
      checkDataset(state,datasetId);
      checkProfile(state,profileId);
      const next=await bump(stores,profileId,revision);
      for (const entry of entries) await importOne(stores,profileId,entry);
      return next;
    }),
    unlink: (activity) => run(allStores,'readwrite',async stores=>{
      checkDataset(await value(stores.state.get('app')),activity.datasetId);
      const item=await value(stores.activities.get([activity.profileId,activity.id]));
      if (!item) throw new Error('记录已变更，请重新选择。');
      await bump(stores,activity.profileId);
      historyGroups.log(item,'unlink');
      stores.activities.put(item);
    }),
    mergeExisting: (profileId,datasetId,first,second)=>run(allStores,'readwrite',async stores=>{
      checkDataset(await value(stores.state.get('app')),datasetId);
      const a=await value(stores.activities.get([profileId,first]));
      const b=await value(stores.activities.get([profileId,second]));
      if (!a||!b||first===second||!historyGroups.matches(a,b)) throw new Error('记录已变化，请刷新后核对。');
      const group=a.audit?.group??b.audit?.group??newProfileId();
      const prior=b.audit?.group;
      if (prior&&prior!==group) {
        const siblings=await value(stores.activities.index('profile').getAll(profileId));
        for (const peer of siblings) if (peer.id!==second&&peer.audit?.group===prior) {
          historyGroups.log(peer,'merge',group,first);
          stores.activities.put(peer);
        }
      }
      historyGroups.log(a,'merge',group,second);
      historyGroups.log(b,'merge',group,first);
      stores.activities.put(a);
      stores.activities.put(b);
      await bump(stores,profileId);
    }),
    addFile: (profileId, datasetId, file, entries, revision) => run(allStores, 'readwrite', async stores => {
      const state = await value(stores.state.get('app'));
      checkDataset(state, datasetId);
      checkProfile(state, profileId);
      await bump(stores,profileId,revision);
      const {activities, files} = stores;
      let added = 0;
      for (const entry of entries) {
        const existing = await value(activities.getKey([profileId,entry.id]));
        const sameTraining = entry.identity && await value(activities.index('identity').getKey([profileId,entry.identity]));
        if (existing || entry.decision?.action==='skip' || sameTraining&&(!entry.decision||entry.decision.action==='import')) continue;
        await importOne(stores, profileId, entry);
        added++;
      }
      if (added && !await value(files.getKey([profileId,file.digest]))) files.add({...file, profileId});
      return {added, duplicates:entries.length-added};
    }),
    addReported: (profileId, datasetId, entry, revision) => run(allStores, 'readwrite', async stores => {
      const state = await value(stores.state.get('app'));
      checkDataset(state,datasetId);
      checkProfile(state,profileId);
      if (entry.decision?.action==='skip') return false;
      await bump(stores,profileId,revision);
      await importOne(stores,profileId,entry);
      return true;
    }),
    annotate: (activity, workout) => run(['state','activities'], 'readwrite', async stores => {
      checkDataset(await value(stores.state.get('app')),activity.datasetId);
      const key = [activity.profileId,activity.id];
      const stored = await value(stores.activities.get(key));
      if (!stored || stored.reported) throw new Error('该 FIT 记录已不可用。');
      historyGroups.log(stored,'annotate',stored.audit?.group);
      stores.activities.put({...stored,workout});
    }),
    enrich: (activity, parsed) => run(['state','activities','curves'], 'readwrite', async stores => {
      checkDataset(await value(stores.state.get('app')), activity.datasetId);
      const key = [activity.profileId,activity.id];
      const original=await value(stores.activities.get(key));
      if (!original) throw new Error('运动记录已删除。');
      await bump(stores,activity.profileId);
      historyGroups.log(original,'reparse',original.audit?.group);
      stores.activities.put({...original,...Object.fromEntries(historyModel.numeric.map(k=>[k,parsed[k]])),schema:3});
      stores.curves.put({profileId:activity.profileId,id:activity.id,series:parsed.series,analysis:parsed.analysis});
    }),
    remove: (profileId, datasetId, id) => run(allStores, 'readwrite', async stores => {
      checkDataset(await value(stores.state.get('app')), datasetId);
      await bump(stores,profileId);
      await removeActivity(stores, profileId, id);
    }),
    snapshot: () => run(allStores, 'readonly', async stores => {
      const [state, activities, files] = await Promise.all([
        value(stores.state.get('app')), value(stores.activities.getAll()), value(stores.files.getAll())
      ]);
      // FIT curves can be regenerated from original bytes. Load only non-FIT detail.
      const archive=await Promise.all(activities.filter(item=>item.archive).map(async item=>{
        const curve=await value(stores.curves.get([item.profileId,item.id]));
        if (!curve?.detail) throw new Error('找不到历史运动明细。');
        return {item,detail:curve.detail};
      }));
      return {state, activities, files, archive};
    }),
    restore: (state, batches, reported) => run(allStores, 'readwrite', stores => {
      for (const store of Object.values(stores)) store.clear();
      stores.state.add(state, 'app');
      for (const entry of reported) saveActivity(stores,entry.profileId,entry);
      for (const {file, entries} of batches) {
        stores.files.add(file);
        for (const entry of entries) saveActivity(stores, file.profileId, entry);
      }
    })
  };
})();
