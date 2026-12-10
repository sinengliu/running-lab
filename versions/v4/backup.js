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
    const {state, activities, files} = await trainingDb.snapshot();
    const retained = new Map();
    for (const {profileId, digest, index} of activities) {
      const key = JSON.stringify([profileId, digest]);
      if (!retained.has(key)) retained.set(key, []);
      retained.get(key).push(index);
    }
    const {active, profiles, history, legacyHistory} = state;
    const header = JSON.stringify({
      format, version:1, state:{active, profiles, history, legacyHistory}, theme:manualTheme ?? null
    });
    const parts = [header.slice(0,-1), ',"files":['];
    for (const [index, {profileId, digest, name, blob}] of files.entries()) {
      status('正在备份 FIT 文件 ' + (index+1) + ' / ' + files.length + '…');
      const saved = retained.get(JSON.stringify([profileId, digest]));
      if (!saved?.length) throw new Error('未找到原始文件对应的训练记录。');
      if (index) parts.push(',');
      parts.push(JSON.stringify({profileId, digest, name, retained:saved, bytes:await base64(blob)}));
    }
    parts.push(']}');
    saveDownload(new Blob(parts, {type:'application/json'}), 'running-lab-' + localDay(Date.now()) + '.json');
    status('已生成完整备份，包含 ' + files.length + ' 个原始 FIT 文件。');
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
    if (payload?.format !== format || payload.version !== 1 || !Array.isArray(payload.files)
        || ![null,'dark','light'].includes(payload.theme)) {
      throw new Error('请选择 V4.0 导出的完整备份。');
    }
    const state = validateState(payload.state);
    const profileIds = new Set(state.profiles.map(profile => profile.id));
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
      for (const entry of entries) {
        if (!entry.identity) continue;
        const identity = JSON.stringify([item.profileId,entry.identity]);
        if (identityKeys.has(identity)) throw new Error('备份包含重复的运动记录。');
        identityKeys.add(identity);
      }
      batches.push({file:{...batch.file, profileId:item.profileId}, entries});
    }
    if (!confirm('用此备份替换当前设备上所有 V4.0 档案、运动记录和计算历史？')) {
      status('已取消恢复。');
      return;
    }
    await trainingDb.restore(state, batches);
    manualTheme = payload.theme;
    try {
      if (manualTheme === null) localStorage.removeItem('running-pace-theme');
      else localStorage.setItem('running-pace-theme', manualTheme);
    } catch {}
    applyTheme();
    applyProfileState(state, true);
    status('已恢复 ' + state.profiles.length + ' 个档案与 ' + batches.length + ' 个原始 FIT 文件。');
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
