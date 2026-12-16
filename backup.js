'use strict';

(() => {
  const status = message => setText('backup-status', message);
  const buttons = [byId('backup-export'), byId('backup-import')];
  const format = 'running-lab-full-backup';

  function base64(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result.slice(reader.result.indexOf(',') + 1));
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob);
    });
  }

  async function exportBackup() {
    const {state, activities, files, archive} = await trainingDb.snapshot();
    const retained = new Map();
    const reported = [];
    const workouts = new Map();
    for (const {profileId, digest, index, id, reported:summary, workout, archive:isHistory} of activities) {
      if (isHistory) continue;
      if (summary) { reported.push({profileId,id,summary}); continue; }
      const key = JSON.stringify([profileId, digest]);
      if (!retained.has(key)) retained.set(key, []);
      retained.get(key).push(index);
      if (workout) {
        if (!workouts.has(key)) workouts.set(key,[]);
        workouts.get(key).push({index,groups:workout});
      }
    }
    const {active, profiles, history, legacyHistory} = state;
    const decisions=activities.filter(a=>a.audit).map(({id,profileId,audit})=>({id,profileId,audit}));
    const header = JSON.stringify({
      format, version:3, decisions, archive, reported, state:{active, profiles, history, legacyHistory}, theme:manualTheme ?? null
    });
    const parts = [header.slice(0,-1), ',"files":['];
    for (const [index, {profileId, digest, name, blob}] of files.entries()) {
      status('正在备份 FIT 文件 ' + (index+1) + ' / ' + files.length + '…');
      const saved = retained.get(JSON.stringify([profileId, digest]));
      if (!saved?.length) throw new Error('未找到原始文件对应的训练记录。');
      if (index) parts.push(',');
      const groups = workouts.get(JSON.stringify([profileId,digest]));
      parts.push(JSON.stringify({profileId, digest, name, retained:saved, workouts:groups, bytes:await base64(blob)}));
    }
    parts.push(']}');
    saveDownload(new Blob(parts, {type:'application/json'}), 'running-lab-' + localDay(Date.now()) + '.json');
    status('已生成完整备份，包含 ' + files.length + ' 个原始 FIT 文件、' + reported.length + ' 条确认记录、' + archive.length + ' 条历史记录。');
  }

  function validateState(state) {
    if (!state || !Array.isArray(state.profiles) || !Array.isArray(state.history) ||
        !Array.isArray(state.legacyHistory)) throw new Error('备份的档案或计算历史格式无效。');
    const ids = new Set();
    const profiles = state.profiles.map(profile => {
      if (typeof profile?.id !== 'string' || !profile.id || ids.has(profile.id)) {
        throw new Error('备份的档案 ID 无效。');
      }
      ids.add(profile.id);
      return {id:profile.id, ...validateProfile(profile)};
    });
    if (!ids.has(state.active) || !state.history.every(entry => validHistory(entry) && ids.has(entry.profileId)) ||
        !state.legacyHistory.every(validHistory)) throw new Error('备份的当前档案或计算历史无效。');
    return {datasetId:newProfileId(), active:state.active, profiles, history:state.history, legacyHistory:state.legacyHistory};
  }

  function decodeBase64(encoded) {
    if (Uint8Array.fromBase64) return Uint8Array.fromBase64(encoded);
    const binary = atob(encoded);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
    return bytes;
  }

  async function restoreBackup(file) {
    let payload;
    try { payload = JSON.parse(await file.text()); } catch { throw new Error('无法读取完整备份 JSON。'); }
    if (payload?.format !== format || ![1,2,3].includes(payload.version) || !Array.isArray(payload.files)
        || ![null,'dark','light'].includes(payload.theme)) {
      throw new Error('请选择 Running Lab 导出的完整备份。');
    }
    const state = validateState(payload.state);
    const profileIds = new Set(state.profiles.map(profile => profile.id));
    const summaries = payload.version===1 ? [] : payload.reported;
    if (!Array.isArray(summaries)) throw new Error('备份中的手动或 OCR 记录格式无效。');
    const reportedKeys = new Set();
    const reported = summaries.map(item=>{
      if (!item||!profileIds.has(item.profileId)||typeof item.id!=='string'||!/^reported:[a-f0-9]{32}$/.test(item.id)) {
        throw new Error('备份中的确认记录 ID 无效。');
      }
      const key = JSON.stringify([item.profileId,item.id]);
      if (reportedKeys.has(key)) throw new Error('备份中的确认记录重复。');
      reportedKeys.add(key);
      return {...reportedTraining.entry(item.summary,item.id),profileId:item.profileId};
    });
    if (payload.version===3) {
      if (!Array.isArray(payload.archive)) throw new Error('备份缺少历史运动数据。');
      for (const {item,detail} of payload.archive) {
        if (!profileIds.has(item?.profileId)||!/^history:[a-f0-9]{32}$/.test(item?.id)) throw new Error('历史运动标识无效。');
        const key=JSON.stringify([item.profileId,item.id]);
        if (reportedKeys.has(key)) throw new Error('历史运动标识重复。');
        reportedKeys.add(key);
        const restored=historyModel.entry(item,detail,item.id);
        if (item.workout) restored.workout=workoutAnalysis.validateGroups(item.workout,restored.analysis.elapsed);
        reported.push({...restored,profileId:item.profileId});
      }
    }
    const fileKeys = new Set();
    const identityKeys = new Set();
    const batches = [];

    for (const [index, item] of payload.files.entries()) {
      status('正在核对 FIT 文件 ' + (index+1) + ' / ' + payload.files.length + '…');
      if (!item || !profileIds.has(item.profileId) || typeof item.name !== 'string' || !item.name ||
          typeof item.digest !== 'string' || typeof item.bytes !== 'string' ||
          item.bytes.length > Math.ceil(20 * 1024 * 1024 / 3) * 4 ||
          !Array.isArray(item.retained) || !item.retained.length) {
        throw new Error('备份中的 FIT 文件信息无效。');
      }
      const bytes = decodeBase64(item.bytes);
      const batch = await trainingRecords.decode(new File([bytes], item.name));
      // Older browsers without SubtleCrypto use the non-HTTPS fallback digest.
      if (item.digest.includes(':') === batch.file.digest.includes(':') && batch.file.digest !== item.digest) {
        throw new Error('备份中的 FIT 文件校验不匹配。');
      }
      const key = JSON.stringify([item.profileId,batch.file.digest]);
      if (fileKeys.has(key)) throw new Error('备份包含重复的原始 FIT 文件。');
      fileKeys.add(key);
      const indices = new Set(item.retained);
      const entries = batch.entries.filter(entry => indices.has(entry.index));
      if (entries.length !== indices.size || entries.length !== item.retained.length) {
        throw new Error('备份中的运动记录索引无效。');
      }
      if (item.workouts!==undefined) {
        if (!Array.isArray(item.workouts)) throw new Error('备份中的训练组标记无效。');
        const seen = new Set();
        for (const mark of item.workouts) {
          const entry = entries.find(record=>record.index===mark?.index);
          if (!entry||seen.has(mark.index)) throw new Error('备份中的训练组索引无效。');
          seen.add(mark.index);
          entry.workout = workoutAnalysis.validateGroups(mark.groups,entry.analysis.elapsed);
        }
      }
      for (const entry of entries) {
        if (!entry.identity) continue;
        const identity = JSON.stringify([item.profileId,entry.identity]);
        if (payload.version<3 && identityKeys.has(identity)) throw new Error('备份包含重复的运动记录。');
        identityKeys.add(identity);
      }
      batches.push({file:{...batch.file, profileId:item.profileId}, entries});
    }
    if (payload.version===3) {
      const index=new Map(reported.map(item=>[JSON.stringify([item.profileId,item.id]),item]));
      for (const [i,batch] of batches.entries()) for (const entry of batch.entries) {
        index.set(JSON.stringify([batch.file.profileId,payload.files[i].digest+':'+entry.index]),entry);
      }
      if (!Array.isArray(payload.decisions)) throw new Error('缺少合并记录。');
      for (const {id,profileId,audit} of payload.decisions) {
        const item=index.get(JSON.stringify([profileId,id]));
        if (!item||item.audit||!audit) throw new Error('备份中的合并记录无效。');
        item.audit=historyGroups.validate(audit);
      }
    }
    if (!confirm('用此备份替换当前设备上所有档案、运动记录和计算历史？')) {
      status('已取消恢复。');
      return;
    }
    await trainingDb.restore(state, batches, reported);
    manualTheme = payload.theme;
    try {
      if (manualTheme === null) localStorage.removeItem('running-pace-theme');
      else localStorage.setItem('running-pace-theme', manualTheme);
    } catch {}
    applyTheme();
    applyProfileState(state, true);
    status('已恢复 ' + state.profiles.length + ' 个档案与 ' + batches.length + ' 个原始 FIT 文件、' + reported.length + ' 条确认记录。');
  }

  async function run(action) {
    if (buttons.some(button => button.disabled)) return;
    for (const button of buttons) button.disabled = true;
    try { await action(); }
    catch (error) { status('完整备份操作失败：' + error.message); }
    finally { for (const button of buttons) button.disabled = false; }
  }

  buttons[0].addEventListener('click', () => run(exportBackup));
  buttons[1].addEventListener('click', () => byId('backup-file').click());
  byId('backup-file').addEventListener('change', event => {
    const file = event.target.files[0];
    event.target.value = '';
    if (file) run(() => restoreBackup(file));
  });
})();
