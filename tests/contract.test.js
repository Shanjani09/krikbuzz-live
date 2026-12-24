import test from 'node:test';
import assert from 'node:assert/strict';
import { WebSocket } from 'ws';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
process.env.ADMIN_EMAIL = 'admin@test.local';
process.env.ADMIN_PASSWORD = 'PrivateAdminTest!23';
const { createApp } = await import('../server/index.js');
const delay = (ms) => new Promise((r) => setTimeout(r, ms));
function connect(base, since) {
    const ws = new WebSocket(base.replace('http', 'ws') + '/ws?matchId=demo&since=' + since);
    const messages = [],
        received = [];
    ws.on('message', (buffer) => {
        const m = JSON.parse(buffer);
        messages.push(m);
        if (m.type === 'ball') received.push({ ...m, receivedAt: Date.now() });
    });
    const ready = new Promise((resolve, reject) => {
        const timeout = setTimeout(() => reject(Error('Ready timeout')), 5000);
        ws.on('error', reject);
        ws.on('message', (buffer) => {
            if (JSON.parse(buffer).type === 'ready') {
                clearTimeout(timeout);
                resolve();
            }
        });
    });
    return { ws, messages, received, ready };
}
async function until(f, ms = 3000) {
    const start = Date.now();
    while (!f()) {
        if (Date.now() - start > ms) throw Error('Timed out');
        await delay(10);
    }
}
test('API contract, auth, locks, replay, persistent restart and 50-client live fanout', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'krikbuzz-test-'));
    const dbPath = join(dir, 'app.sqlite');
    let service = await createApp({ dbPath, autoplay: false, seed: 0 });
    const sockets = [];
    async function listen(s) {
        await new Promise((r) => s.server.listen(0, '127.0.0.1', r));
        return 'http://127.0.0.1:' + s.server.address().port;
    }
    let base = await listen(service);
    const req = async (path, body, token, method = body === undefined ? 'GET' : 'POST') => {
        const r = await fetch(base + '/api' + path, {
            method,
            headers: {
                'Content-Type': 'application/json',
                ...(token ? { Authorization: 'Bearer ' + token } : {})
            },
            ...(body !== undefined ? { body: JSON.stringify(body) } : {})
        });
        return { status: r.status, data: await r.json() };
    };
    try {
        assert.deepEqual((await req('/health')).data, { status: 'ok' });
        const signup = await req('/auth/signup', {
            email: 'fan@test.local',
            password: 'testPass!23',
            name: 'Test Fan',
            role: 'admin'
        });
        assert.equal(signup.status, 201);
        assert.equal(signup.data.user.role, 'fan');
        const token = signup.data.token;
        const login = await req('/auth/login', {
            email: 'fan@test.local',
            password: 'testPass!23'
        });
        assert.equal(login.status, 200);
        assert.equal(login.data.user.role, 'fan');
        const admin = await req('/auth/login', {
            email: process.env.ADMIN_EMAIL,
            password: process.env.ADMIN_PASSWORD
        });
        assert.equal(admin.data.user.role, 'admin');
        assert.equal((await req('/matches/demo/simulate', {}, token)).status, 403);
        assert.equal((await req('/matches/demo/simulate', {})).status, 401);
        assert.equal((await req('/matches')).data.matches[0].id, 'demo');
        assert.equal(
            (await req('/matches/demo/predictions', { innings: 1, over: 1, bucket: '6-10' }, token))
                .status,
            201
        );
        assert.equal(
            (await req('/matches/demo/predictions', { innings: 1, over: 1, bucket: '6-10' }, token))
                .status,
            409
        );
        for (let i = 0; i < 50; i++) {
            const c = connect(base, 0);
            sockets.push(c);
        }
        await Promise.all(sockets.map((c) => c.ready));
        const start = Date.now();
        const b = service.tick({ runs: 1, legal: true, extras: 0, wicket: false });
        await until(() => sockets.every((c) => c.received.length === 1), 1000);
        const maxLatency = Math.max(...sockets.map((c) => c.received[0].receivedAt - start));
        assert.ok(maxLatency < 1000);
        console.log('50-client maximum fan-out latency (local): ' + maxLatency + ' ms');
        assert.equal(
            (await req('/matches/demo/predictions', { innings: 1, over: 1, bucket: '6-10' }, token))
                .status,
            409
        );
        const off = sockets.pop();
        off.ws.close();
        await delay(30);
        for (let i = 0; i < 5; i++)
            service.tick({ runs: 1, legal: true, extras: 0, wicket: false });
        await until(() => sockets.every((c) => c.received.length === 6), 1000);
        const missed = connect(base, b.seq);
        sockets.push(missed);
        await missed.ready;
        assert.deepEqual(
            missed.received.map((b) => b.seq),
            [2, 3, 4, 5, 6]
        );
        service.tick({ runs: 0, legal: true, extras: 0, wicket: false });
        await until(() => missed.received.length === 6, 1000);
        assert.equal(missed.received.at(-1).seq, 7);
        const replay = await req('/matches/demo/balls?since=3');
        assert.deepEqual(
            replay.data.balls.map((b) => b.seq),
            [4, 5, 6, 7]
        );
        const lb = await req('/matches/demo/leaderboard');
        assert.equal(lb.data.leaderboard[0].points, 10);
        const ask = await req('/matches/demo/ask', { question: 'Who is the top scorer?' });
        assert.match(ask.data.answer, /top scorer/i);
        assert.equal(ask.data.asOfSeq, 7);
        const unknown = await req('/matches/demo/ask', {
            question: 'What is the weather tomorrow?'
        });
        assert.match(unknown.data.answer, /can't answer/);
        assert.equal(
            (await req('/matches/demo/chat', { text: 'You are an idiot' }, token)).status,
            422
        );
        for (let i = 0; i < 4; i++)
            assert.equal(
                (await req('/matches/demo/chat', { text: 'Great match ' + i }, token)).status,
                201
            );
        assert.equal(
            (await req('/matches/demo/chat', { text: 'Another message' }, token)).status,
            429
        );
        await until(() => sockets.every((c) => c.messages.some((m) => m.type === 'chat')), 1000);
        const originalMessages = (await req('/matches/demo/chat')).data.messages;
        const deleteId = originalMessages.at(-1).id,
            deletePath = '/matches/demo/chat/' + deleteId;
        assert.equal((await req(deletePath, undefined, undefined, 'DELETE')).status, 401);
        assert.equal((await req(deletePath, undefined, admin.data.token, 'DELETE')).status, 403);
        assert.equal((await req(deletePath, undefined, token, 'DELETE')).status, 200);
        assert.equal((await req(deletePath, undefined, token, 'DELETE')).status, 404);
        await until(
            () =>
                sockets.every((c) =>
                    c.messages.some((m) => m.type === 'chat_deleted' && m.id === deleteId)
                ),
            1000
        );
        assert.ok(!(await req('/matches/demo/chat')).data.messages.some((m) => m.id === deleteId));
        const newMessage = await req(
            '/matches/demo/chat',
            { text: 'A new innings awaits' },
            admin.data.token
        );
        assert.equal(newMessage.status, 201);
        assert.ok(newMessage.data.message.id > deleteId);
        const chatReconnect = connect(base, 7);
        sockets.push(chatReconnect);
        await chatReconnect.ready;
        const snapshot = chatReconnect.messages.find((m) => m.type === 'chat_history');
        assert.ok(snapshot && !snapshot.messages.some((m) => m.id === deleteId));
        assert.ok(snapshot.messages.some((m) => m.id === newMessage.data.message.id));
        assert.equal((await req('/matches/demo/simulate', {}, admin.data.token)).status, 200);
        const last = service.store.getMatch().seq;
        for (const c of sockets) c.ws.terminate();
        await service.close();
        service = await createApp({ dbPath, autoplay: false, seed: 0 });
        base = await listen(service);
        assert.equal(service.store.getMatch().seq, last);
        const savedMessages = (await req('/matches/demo/chat')).data.messages;
        assert.equal(savedMessages.length, 4);
        assert.ok(!savedMessages.some((m) => m.id === deleteId));
        assert.equal(
            service.store.db.prepare('SELECT text FROM chat WHERE id=?').get(deleteId).text,
            ''
        );
        assert.equal((await req('/matches/demo/leaderboard')).data.leaderboard[0].points, 10);
        assert.equal(
            (await req('/auth/login', { email: 'fan@test.local', password: 'testPass!23' })).status,
            200
        );
    } finally {
        for (const c of sockets) c.ws.terminate();
        await service.close();
        rmSync(dir, { recursive: true, force: true });
    }
});
test('automatic simulator produces continuously increasing balls within 3 seconds', async () => {
    const s = await createApp({ dbPath: ':memory:', autoplay: true, interval: 800, seed: 0 });
    await new Promise((r) => s.server.listen(0, '127.0.0.1', r));
    const base = 'http://127.0.0.1:' + s.server.address().port;
    const c = connect(base, 0);
    await c.ready;
    try {
        await until(() => c.received.length >= 2, 2800);
        assert.deepEqual(
            c.received.slice(0, 2).map((x) => x.seq),
            [1, 2]
        );
        assert.ok(c.received[1].receivedAt - c.received[0].receivedAt <= 3000);
    } finally {
        c.ws.terminate();
        await s.close();
    }
});
