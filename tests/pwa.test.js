import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

test('service worker caches the app, restores offline navigation and shows wicket notifications', async () => {
    const events = {};
    const cached = new Map();
    const notifications = [];
    let opened = '';
    let offline = false;
    const html = '<html><script src="/assets/app.js"></script></html>';
    const cache = {
        put: async (key, response) => cached.set(typeof key === 'string' ? key : key.url, response),
        addAll: async (keys) => {
            for (const key of keys) cached.set(key, new Response('asset'));
        },
        match: async (key) => cached.get(typeof key === 'string' ? key : key.url)
    };
    const self = {
        addEventListener: (name, handler) => (events[name] = handler),
        location: { origin: 'https://example.test' },
        skipWaiting: async () => {},
        registration: {
            showNotification: async (title, options) => notifications.push({ title, options })
        },
        clients: {
            claim: async () => {},
            matchAll: async () => [],
            openWindow: async (url) => {
                opened = url;
            }
        }
    };
    const caches = { open: async () => cache, keys: async () => [], delete: async () => true };
    const fetch = async () => {
        if (offline) throw Error('Offline');
        return new Response(html);
    };
    runInNewContext(readFileSync(new URL('../client/static/sw.js', import.meta.url), 'utf8'), {
        self,
        caches,
        fetch,
        URL,
        Response
    });

    let task;
    const waitUntil = (promise) => {
        task = promise;
    };
    events.install({ waitUntil });
    await task;
    assert.ok(cached.has('/assets/app.js'));
    assert.ok(cached.has('/manifest.webmanifest'));

    offline = true;
    events.fetch({
        request: { method: 'GET', url: 'https://example.test/', mode: 'navigate' },
        respondWith: waitUntil
    });
    assert.equal(await (await task).text(), html);

    events.push({
        data: { json: () => ({ title: 'Wicket!', body: 'Batter out', tag: 'wicket-1' }) },
        waitUntil
    });
    await task;
    assert.equal(notifications[0].title, 'Wicket!');
    assert.equal(notifications[0].options.tag, 'wicket-1');

    let closed = false;
    events.notificationclick({
        notification: {
            close: () => {
                closed = true;
            }
        },
        waitUntil
    });
    await task;
    assert.equal(closed, true);
    assert.equal(opened, '/');
});
