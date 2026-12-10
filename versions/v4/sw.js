'use strict';

const scope = new URL(self.registration.scope);
const prefix = 'running-lab-shell:' + scope.pathname + ':';
const cacheName = prefix + '4.0.0';
const url = path => new URL(path, scope).href;
const shell = [
  'index.html', 'db.js', 'activities.js', 'backup.js', 'stats.js', 'app.js', 'pwa.js',
  'v4.css', 'manifest.json', 'icons/icon-192.png', 'icons/icon-512.png',
  'icons/maskable-512.png', 'versions/v3/index.html'
].map(url);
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
    const obsolete = (await caches.keys()).filter(name => name.startsWith(prefix) && name !== cacheName);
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
  if (appPages.has(key)) key = url('index.html');
  else if (archivePages.has(key)) key = url('versions/v3/index.html');
  else if (!shell.includes(key)) return;

  event.respondWith((async () => {
    const cache = await caches.open(cacheName);
    return await cache.match(key) ?? fetch(event.request);
  })());
});
