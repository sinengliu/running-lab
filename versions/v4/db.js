'use strict';

const trainingDb = (() => {
  const stateStores = ['state'];
  const activityStores = ['activities', 'curves', 'files'];
  const allStores = [...stateStores, ...activityStores];
  const channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel('running-lab-v40-archive') : null;
  channel?.addEventListener('message', () => document.dispatchEvent(new Event('training-data-remote')));
  let connection;

  function open() {
    if (!connection) connection = new Promise((resolve, reject) => {
      const request = indexedDB.open('running-lab-v40-archive', 1);
      request.onupgradeneeded = () => {
        const db = request.result;
        db.createObjectStore('state');
        const activities = db.createObjectStore('activities', {keyPath:['profileId','id']});
        activities.createIndex('profile', 'profileId');
        activities.createIndex('file', ['profileId','digest']);
        activities.createIndex('identity', ['profileId','identity'], {unique:true});
        db.createObjectStore('curves', {keyPath:['profileId','id']});
        db.createObjectStore('files', {keyPath:['profileId','digest']});
      };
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

  function checkProfile(state, profileId) {
    if (!state.profiles.some(profile => profile.id === profileId)) {
      throw new Error('档案已变更，请重新选择档案。');
    }
  }

  function saveActivity({activities, curves}, profileId, entry) {
    const {series, ...activity} = entry;
    activities.add({...activity, profileId});
    curves.add({profileId, id:entry.id, series});
  }

  async function removeActivity(stores, profileId, id) {
    const key = [profileId, id];
    const entry = await value(stores.activities.get(key));
    if (!entry) return;
    stores.activities.delete(key);
    stores.curves.delete(key);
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
        const entries = await value(stores.activities.index('profile').getAll(deleteProfileId));
        for (const entry of entries) await removeActivity(stores, deleteProfileId, entry.id);
      }
      stores.state.put(next, 'app');
      return next;
    }),
    list: profileId => run(['activities'], 'readonly', stores => value(stores.activities.index('profile').getAll(profileId))),
    curve: (profileId, id) => run(['curves'], 'readonly', stores => value(stores.curves.get([profileId,id]))),
    rawFile: (profileId, digest) => run(['files'], 'readonly', stores => value(stores.files.get([profileId,digest]))),
    addFile: (profileId, datasetId, file, entries) => run(allStores, 'readwrite', async stores => {
      const state = await value(stores.state.get('app'));
      checkDataset(state, datasetId);
      checkProfile(state, profileId);
      const {activities, files} = stores;
      let added = 0;
      for (const entry of entries) {
        const existing = await value(activities.getKey([profileId,entry.id]));
        const sameTraining = entry.identity && await value(activities.index('identity').getKey([profileId,entry.identity]));
        if (existing || sameTraining) continue;
        saveActivity(stores, profileId, entry);
        added++;
      }
      if (added && !await value(files.getKey([profileId,file.digest]))) files.add({...file, profileId});
      return {added, duplicates:entries.length-added};
    }),
    remove: (profileId, datasetId, id) => run(allStores, 'readwrite', async stores => {
      checkDataset(await value(stores.state.get('app')), datasetId);
      await removeActivity(stores, profileId, id);
    }),
    snapshot: () => run(['state','activities','files'], 'readonly', async stores => {
      const [state, activities, files] = await Promise.all([
        value(stores.state.get('app')), value(stores.activities.getAll()), value(stores.files.getAll())
      ]);
      return {state, activities, files};
    }),
    restore: (state, batches) => run(allStores, 'readwrite', stores => {
      for (const store of Object.values(stores)) store.clear();
      stores.state.add(state, 'app');
      for (const {file, entries} of batches) {
        stores.files.add(file);
        for (const entry of entries) saveActivity(stores, file.profileId, entry);
      }
    })
  };
})();
