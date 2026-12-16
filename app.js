'use strict';

(async () => {
  const loading = byId('app-loading');
  document.addEventListener('training-db-blocked', () => {
    loading.textContent = '等待升级本地数据库。请关闭仍在使用旧版的标签页后继续。';
  });
  try {
    const state = await trainingDb.initialize(migrateProfileState());
    dataReady = true;
    applyProfileState(state, true);
    for (const id of ['active-athlete','lab-import','archive-choose','record-manual','record-select-images','backup-export','backup-import']) byId(id).disabled = false;
    loading.hidden = true;
  } catch (error) {
    loading.textContent = '无法打开本地数据库，请检查浏览器的存储权限。' + error.message;
  }
  document.addEventListener('training-data-remote', async () => {
    try {
      const state = await trainingDb.readState();
      if (state && dataReady) applyProfileState(state);
    } catch (error) {
      setText('app-status', '无法同步其他窗口的更改：' + error.message);
    }
  });
})();
