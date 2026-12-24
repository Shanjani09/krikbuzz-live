import { WebSocket } from 'ws';
import assert from 'node:assert/strict';
const base = (process.argv[2] || 'http://localhost:3000').replace(/\/$/, '');
const n = Number(process.argv[3] || 50),
    count = Number(process.argv[4] || 4);
if (!Number.isInteger(n) || n < 1 || n > 500 || !Number.isInteger(count) || count < 1 || count > 30)
    throw Error('Use 1–500 clients and 1–30 live balls.');
const wsURL = base.replace(/^http/, 'ws') + '/ws?matchId=demo&since=';
const delay = (ms) => new Promise((r) => setTimeout(r, ms));
async function current() {
    const r = await fetch(base + '/api/matches');
    if (!r.ok) throw Error('Match API unavailable');
    return (await r.json()).matches.find((m) => m.id === 'demo').seq;
}
function connection(since) {
    const ws = new WebSocket(wsURL + since),
        received = new Map(),
        ordered = [];
    const c = { ws, received, ordered };
    c.ready = new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(Error('WebSocket ready timed out')), 15000);
        ws.on('error', reject);
        ws.on('message', (raw) => {
            const m = JSON.parse(raw);
            if (m.type === 'ball') {
                ordered.push(m.seq);
                received.set(m.seq, { at: Date.now(), createdAt: m.createdAt });
            }
            if (m.type === 'ready') {
                clearTimeout(timer);
                resolve();
            }
        });
    });
    return c;
}
async function until(check, ms) {
    const start = Date.now();
    while (!check()) {
        if (Date.now() - start > ms) throw Error('Timed out waiting for live deliveries');
        await delay(20);
    }
}
const sockets = [];
try {
    const initial = await current();
    for (let i = 0; i < n; i++) sockets.push(connection(initial));
    await Promise.all(sockets.map((c) => c.ready));
    const baseline = await current();
    await until(
        () =>
            Array.from({ length: count }, (_, i) => baseline + i + 1).every((seq) =>
                sockets.every((c) => c.received.has(seq))
            ),
        count * 3200 + 7000
    );
    let worstSpread = 0,
        worstObservedDelay = -Infinity;
    for (let i = 1; i <= count; i++) {
        const deliveries = sockets.map((c) => c.received.get(baseline + i)),
            arrivals = deliveries.map((x) => x.at);
        const spread = Math.max(...arrivals) - Math.min(...arrivals);
        worstSpread = Math.max(worstSpread, spread);
        worstObservedDelay = Math.max(
            worstObservedDelay,
            ...deliveries.map((x) => x.at - x.createdAt)
        );
        console.log(
            'Sequence ' +
                (baseline + i) +
                ': ' +
                n +
                '/' +
                n +
                ' clients; arrival spread ' +
                spread +
                ' ms'
        );
    }
    assert.ok(worstSpread < 1000, 'Client arrival spread exceeded 1 second');
    if (worstObservedDelay >= 1000)
        console.warn(
            'Observed server timestamp → receipt exceeded 1 second; investigate network latency and clock skew.'
        );
    const disconnected = sockets.pop(),
        cursor = disconnected.ordered.at(-1) || baseline;
    disconnected.ws.close();
    const deadline = Date.now() + 15000;
    while ((await current()) < cursor + 2) {
        if (Date.now() > deadline) throw Error('Simulator stopped');
        await delay(300);
    }
    const reconnected = connection(cursor);
    sockets.push(reconnected);
    await reconnected.ready;
    assert.ok(reconnected.ordered.length >= 2);
    assert.deepEqual(
        reconnected.ordered,
        reconnected.ordered.map((_, i) => cursor + i + 1)
    );
    console.log(
        'Reconnect: ' + reconnected.ordered.length + ' missed deliveries replayed in order.'
    );
    console.log(
        'PASS: ' +
            n +
            ' fans × ' +
            count +
            ' live balls. Worst arrival spread ' +
            worstSpread +
            ' ms; worst observed creation-to-receipt ' +
            worstObservedDelay +
            ' ms (clock skew may affect timestamp-based result).'
    );
} catch (e) {
    console.error('FAIL:', e.message);
    process.exitCode = 1;
} finally {
    for (const c of sockets) c.ws.terminate();
}
