const CACHE = 'krikbuzz-v3';

self.addEventListener('install', (event) => {
    event.waitUntil(
        (async () => {
            const cache = await caches.open(CACHE);
            const response = await fetch('/');
            if (!response.ok) throw Error('Unable to cache the app');
            await cache.put('/', response.clone());
            const html = await response.text();
            const links = [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map(
                (item) => item[1]
            );
            await cache.addAll([
                ...links,
                '/manifest.webmanifest',
                '/icon-192.png',
                '/icon-512.png'
            ]);
            await self.skipWaiting();
        })()
    );
});

self.addEventListener('activate', (event) => {
    event.waitUntil(
        (async () => {
            for (const key of await caches.keys()) {
                if (key.startsWith('krikbuzz-') && key !== CACHE) await caches.delete(key);
            }
            await self.clients.claim();
        })()
    );
});

self.addEventListener('fetch', (event) => {
    const url = new URL(event.request.url);
    if (
        event.request.method !== 'GET' ||
        url.origin !== self.location.origin ||
        url.pathname.startsWith('/api/') ||
        url.pathname === '/ws'
    )
        return;
    event.respondWith(
        (async () => {
            const cache = await caches.open(CACHE);
            try {
                const response = await fetch(event.request);
                if (response.ok) await cache.put(event.request, response.clone());
                return response;
            } catch {
                const cached = await cache.match(event.request);
                if (cached) return cached;
                if (event.request.mode === 'navigate') return await cache.match('/');
                return new Response('', { status: 503 });
            }
        })()
    );
});

self.addEventListener('push', (event) => {
    let message;
    try {
        message = event.data.json();
    } catch {
        message = { title: 'Krikbuzz Live', body: 'New match update' };
    }
    event.waitUntil(
        self.registration.showNotification(message.title || 'Krikbuzz Live', {
            body: message.body || 'New match update',
            icon: '/icon-192.png',
            badge: '/icon-192.png',
            tag: message.tag || 'match-update',
            data: { url: '/' }
        })
    );
});

self.addEventListener('notificationclick', (event) => {
    event.notification.close();
    event.waitUntil(
        (async () => {
            const windows = await self.clients.matchAll({
                type: 'window',
                includeUncontrolled: true
            });
            if (windows.length) {
                await windows[0].focus();
            } else {
                await self.clients.openWindow('/');
            }
        })()
    );
});
