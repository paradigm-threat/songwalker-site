const cacheName = 'songwalker-editor-v1';
self.addEventListener('install', event => event.waitUntil(self.skipWaiting()));
self.addEventListener('activate', event => {
    event.waitUntil((async () => {
        for (const name of await caches.keys()) {
            if (name.startsWith('songwalker-editor-') && name !== cacheName) await caches.delete(name);
        }
        await self.clients.claim();
    })());
});

self.addEventListener('fetch', event => {
    const request = event.request;
    const url = new URL(request.url);
    const sharedPlayer = url.pathname.startsWith('/shared-music/');
    if (request.method !== 'GET' || url.origin !== location.origin ||
        !(request.mode === 'navigate' || sharedPlayer || url.pathname.startsWith('/assets/') ||
            url.pathname.startsWith('/songs/') || url.pathname.startsWith('/sound-bank/') || url.pathname === '/editor-icons.svg')) return;
    event.respondWith((async () => {
        const cache = await caches.open(cacheName);
        const hit = await cache.match(request);
        if (hit && (url.pathname.startsWith('/assets/') || url.pathname.startsWith('/sound-bank/'))) return hit;
        try {
            const response = await fetch(request);
            if (response.ok) await cache.put(request, response.clone()).catch(() => {});
            return response;
        } catch (error) {
            if (hit) return hit;
            throw error;
        }
    })());
});
