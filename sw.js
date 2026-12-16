'use strict';

const scope = new URL(self.registration.scope);
const prefix = 'running-lab-shell:' + scope.pathname + ':';
const cacheName = prefix + '4.2.0';
const url = path => new URL(path, scope).href;
const shell = [
  'index.html', 'db.js', 'activities.js', 'backup.js', 'history-stats.js','quality.js','stats.js', 'app.js', 'pwa.js',
  'analysis-core.js','analysis-view.js','specialty.js','pace-zones.js','pace-settings.js','reported-core.js',
  'screenshot-parse.js','screenshot-ocr.js','import-view.js',
  'history-model.js','history-groups.js','history-import.js','history-export.js','history-worker.js','history-csv.js','history-tracks.js','vendor/excel/saxen.js','history-pdf.js','vendor/pdf/pdf.min.mjs','vendor/pdf/pdf.worker.min.mjs','vendor/excel/excel.js',
  'v4.css', 'manifest.json', 'icons/icon-192.png', 'icons/icon-512.png',
  'icons/maskable-512.png', 'versions/v3/index.html'
].map(url);
const ocrPrefix = 'running-lab-ocr:' + scope.pathname + ':';
const ocrCache = ocrPrefix + 'tesseract-6.0.1-core-6.0.0-best-int';
const ocrAssets = new Set([
  'tesseract.min.js','worker.min.js','tesseract-core-lstm.wasm.js','chi_sim.traineddata.gz','eng.traineddata.gz'
].map(name=>url('vendor/ocr/'+name)));
const appPages = new Set([url('./'), url('index.html')]);
const archivePages = new Set([url('versions/v3/'), url('versions/v3/index.html')]);

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(cacheName);
    await cache.addAll(shell.map(href => new Request(href, {cache:'reload'})));
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const obsolete = (await caches.keys()).filter(name => (name.startsWith(prefix) && name !== cacheName) || (name.startsWith(ocrPrefix) && name !== ocrCache));
    await Promise.all(obsolete.map(name => caches.delete(name)));
    await self.clients.claim();
  })());
});

self.addEventListener('message', event => {
  if (event.data === 'ACTIVATE_UPDATE' && event.source?.url) {
    const client = new URL(event.source.url);
    client.search = client.hash = '';
    if (appPages.has(client.href)) event.waitUntil(self.skipWaiting());
  }
});

self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET') return;
  const requestUrl = new URL(event.request.url);
  requestUrl.search = requestUrl.hash = '';
  let key = requestUrl.href;
  if (ocrAssets.has(key)) {
    event.respondWith((async () => {
      const cache = await caches.open(ocrCache);
      const cached = await cache.match(key);
      if (cached) return cached;
      const response = await fetch(event.request);
      if (response.ok && response.type === 'basic') {
        try { await cache.put(key,response.clone()); } catch {}
      }
      return response;
    })());
    return;
  }
  if (appPages.has(key)) key = url('index.html');
  else if (archivePages.has(key)) key = url('versions/v3/index.html');
  else if (!shell.includes(key)) return;

  event.respondWith((async () => {
    const cache = await caches.open(cacheName);
    return await cache.match(key) ?? fetch(event.request);
  })());
});
