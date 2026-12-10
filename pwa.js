'use strict';

(() => {
  const status = message => setText('app-status', message);
  const install = byId('app-install');
  const update = byId('app-update');
  const download = byId('app-download');

  // The standalone download removes its manifest and inlines the shell.
  if (!document.querySelector('link[rel=manifest]')) {
    download.href = location.href;
    byId('version-history').hidden = byId('version-v4').hidden = true;
    return;
  }

  download.addEventListener('click', async event => {
    event.preventDefault();
    if (download.getAttribute('aria-busy') === 'true') return;
    download.setAttribute('aria-busy','true');
    try {
      async function read(href) {
        const response = await fetch(new URL(href, location.href));
        if (!response.ok) throw new Error('无法下载页面资源。');
        return response.text();
      }
      const source = new DOMParser().parseFromString(await read(location.href), 'text/html');
      for (const script of source.querySelectorAll('script[src]')) {
        const code = await read(script.getAttribute('src'));
        script.removeAttribute('src');
        script.textContent = code.replace(/<\/script/gi, '<\\/script');
      }
      const stylesheet = source.querySelector('link[rel=stylesheet]');
      const style = source.createElement('style');
      style.textContent = await read(stylesheet.getAttribute('href'));
      stylesheet.replaceWith(style);
      for (const link of source.querySelectorAll('link[rel=manifest],link[rel=icon]')) link.remove();
      const documentHtml = '<!doctype html>\n' + source.documentElement.outerHTML;
      saveDownload(new Blob([documentHtml], {type:'text/html;charset=utf-8'}), 'running-lab-v4.1.html');
      status('已生成离线 HTML。档案和运动数据库可通过完整备份单独迁移。');
    } catch (error) {
      status(error.message);
    } finally { download.removeAttribute('aria-busy'); }
  });

  let prompt;
  window.addEventListener('beforeinstallprompt', event => {
    event.preventDefault();
    prompt = event;
    install.hidden = false;
  });
  install.addEventListener('click', async () => {
    if (!prompt) return;
    const pending = prompt;
    prompt = null;
    install.hidden = true;
    try { await pending.prompt(); }
    catch { status('可通过浏览器菜单安装应用。'); }
  });
  window.addEventListener('appinstalled', () => {
    install.hidden = true;
    status('应用已安装。');
  });

  const serviceWorker = navigator.serviceWorker;
  if (!serviceWorker || !isSecureContext) return;
  let registration, reloadRequested = false;
  let controller = serviceWorker.controller;

  function showUpdate() {
    update.hidden = false;
    status('有新版本可用。更新后会保留本地档案和运动记录。');
  }

  serviceWorker.addEventListener('controllerchange', () => {
    const previous = controller;
    controller = serviceWorker.controller;
    if (reloadRequested) location.reload();
    else if (previous) {
      update.hidden = false;
      status('新版本已就绪，重新打开页面即可使用。');
    }
  });

  update.addEventListener('click', () => {
    if (!registration?.waiting) {
      location.reload();
      return;
    }
    reloadRequested = true;
    registration.waiting.postMessage('ACTIVATE_UPDATE');
  });

  serviceWorker.register('./sw.js', {scope:'./', updateViaCache:'none'}).then(registered => {
    registration = registered;
    if (registered.waiting && serviceWorker.controller) showUpdate();
    registered.addEventListener('updatefound', () => {
      const candidate = registered.installing;
      candidate?.addEventListener('statechange', () => {
        if (candidate.state === 'installed' && serviceWorker.controller) showUpdate();
      });
    });
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && navigator.onLine) registered.update().catch(() => {});
    });
  }).catch(() => {
    status('离线缓存暂未就绪。请联网重新打开页面。');
  });
})();
