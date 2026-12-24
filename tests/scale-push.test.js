import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, createECDH } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WebSocket } from 'ws';
import { createApp } from '../server/index.js';

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function until(check, timeout = 2000) {
    const start = Date.now();
    while (!check()) {
        if (Date.now() - start > timeout) throw Error('Timed out');
        await delay(10);
    }
}

async function listen(service) {
    await new Promise((resolve) => service.server.listen(0, '127.0.0.1', resolve));
    return 'http://127.0.0.1:' + service.server.address().port;
}

function connect(base, since = 0) {
    const ws = new WebSocket(base.replace('http', 'ws') + '/ws?matchId=demo&since=' + since);
    const messages = [];
    ws.on('message', (raw) => messages.push(JSON.parse(raw)));
    return { ws, messages };
}

async function request(base, path, method = 'GET', body, token) {
    const response = await fetch(base + '/api' + path, {
        method,
        headers: {
            'Content-Type': 'application/json',
            ...(token ? { Authorization: 'Bearer ' + token } : {})
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {})
    });
    return { status: response.status, data: await response.json() };
}

function fixtureBus() {
    const listeners = new Set();
    return async (url, receive) => {
        if (!url) return null;
        listeners.add(receive);
        return {
            publish(event) {
                if (event.type === 'ball' && event.seq === 2) return;
                for (const listener of listeners) {
                    if (listener !== receive) queueMicrotask(() => listener(event));
                }
            },
            close() {
                listeners.delete(receive);
            }
        };
    };
}

async function checkTwoInstances(redisUrl, busFactory) {
    const dir = mkdtempSync(join(tmpdir(), 'krikbuzz-scale-'));
    const dbPath = join(dir, 'shared.sqlite');
    const settings = {
        dbPath,
        autoplay: false,
        seed: 0,
        redisUrl,
        ...(busFactory ? { busFactory } : {})
    };
    const a = await createApp(settings);
    const b = await createApp(settings);
    const first = await listen(a);
    const second = await listen(b);
    const clients = [connect(first), connect(second)];

    try {
        await until(() => clients.every((c) => c.messages.some((m) => m.type === 'ready')));
        const signup = await request(first, '/auth/signup', 'POST', {
            name: 'Fan Test',
            email: 'scale@example.test',
            password: 'Pass1234!'
        });
        assert.equal(signup.status, 201);
        const token = signup.data.token;
        assert.equal((await request(second, '/auth/me', 'GET', undefined, token)).status, 200);
        assert.equal(
            (
                await request(
                    second,
                    '/matches/demo/predictions',
                    'POST',
                    { innings: 1, over: 1, bucket: '6-10' },
                    token
                )
            ).status,
            201
        );
        for (let i = 0; i < 6; i++) a.tick({ runs: 1, extras: 0, legal: true, wicket: false });
        await until(
            () => clients.every((c) => c.messages.filter((m) => m.type === 'ball').length === 6),
            1000
        );
        for (const c of clients)
            assert.deepEqual(
                c.messages.filter((m) => m.type === 'ball').map((m) => m.seq),
                [1, 2, 3, 4, 5, 6]
            );
        assert.equal(
            (await request(second, '/matches/demo/leaderboard')).data.leaderboard[0].points,
            10
        );

        for (let i = 0; i < 5; i++) {
            const base = i % 2 === 0 ? first : second;
            assert.equal(
                (
                    await request(
                        base,
                        '/matches/demo/chat',
                        'POST',
                        { text: 'Great match ' + i },
                        token
                    )
                ).status,
                201
            );
        }
        assert.equal(
            (
                await request(
                    second,
                    '/matches/demo/chat',
                    'POST',
                    { text: 'Another message' },
                    token
                )
            ).status,
            429
        );
        await until(() =>
            clients.every((c) => c.messages.filter((m) => m.type === 'chat').length === 5)
        );
        const chat = (await request(second, '/matches/demo/chat')).data.messages;
        const id = chat[0].id;
        assert.equal(
            (await request(first, '/matches/demo/chat/' + id, 'DELETE', undefined, token)).status,
            200
        );
        await until(() =>
            clients.every((c) => c.messages.some((m) => m.type === 'chat_deleted' && m.id === id))
        );
    } finally {
        for (const c of clients) c.ws.terminate();
        await a.close();
        await b.close();
        rmSync(dir, { recursive: true, force: true });
    }
}

test('two instances share auth, prediction locks, rate limits, chat and ordered replay with injected pub/sub', async () => {
    await checkTwoInstances('mock-bus', fixtureBus());
});

test(
    'two instances share the live feed via Redis',
    { skip: !process.env.REDIS_TEST_URL },
    async () => {
        await checkTwoInstances(process.env.REDIS_TEST_URL);
    }
);

test('wicket push subscriptions validate endpoints and deliver a stored wicket payload', async () => {
    const sent = [];
    const sender = async (subscription, payload, options) => {
        sent.push({ subscription, payload: JSON.parse(payload), options });
    };
    const service = await createApp({
        dbPath: ':memory:',
        autoplay: false,
        seed: 0,
        redisUrl: '',
        pushSender: sender
    });
    const base = await listen(service);
    try {
        const signup = await request(base, '/auth/signup', 'POST', {
            name: 'Push Fan',
            email: 'push@example.test',
            password: 'Pass1234!'
        });
        const token = signup.data.token;
        const key = (await request(base, '/push/key')).data.publicKey;
        assert.equal(Buffer.from(key, 'base64url').length, 65);
        const ecdh = createECDH('prime256v1');
        const sub = {
            endpoint: 'https://fcm.googleapis.com/fcm/send/mock-subscription',
            keys: {
                p256dh: ecdh.generateKeys().toString('base64url'),
                auth: randomBytes(16).toString('base64url')
            }
        };
        assert.equal((await request(base, '/push/subscribe', 'POST', sub)).status, 401);
        assert.equal(
            (
                await request(
                    base,
                    '/push/subscribe',
                    'POST',
                    { ...sub, endpoint: 'https://127.0.0.1/private' },
                    token
                )
            ).status,
            400
        );
        assert.equal((await request(base, '/push/subscribe', 'POST', sub, token)).status, 201);
        const ball = service.tick({ runs: 0, extras: 0, legal: true, wicket: true });
        await until(() => sent.length === 1);
        assert.equal(sent[0].subscription.endpoint, sub.endpoint);
        assert.equal(sent[0].payload.tag, 'wicket-' + ball.seq);
        assert.match(sent[0].payload.title, /Wicket/);
        assert.equal(
            (await request(base, '/push/subscribe', 'DELETE', { endpoint: sub.endpoint }, token))
                .status,
            200
        );
        assert.equal(service.store.subscriptions().length, 0);
    } finally {
        await service.close();
    }
});
