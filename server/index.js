import express from 'express';
import { createServer } from 'node:http';
import { WebSocketServer, WebSocket } from 'ws';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createStore } from './store.js';
import { TEAMS, randomDelivery, overs, scoreboard } from './cricket.js';
import { createBus } from './bus.js';
import { createPush, validSubscription } from './push.js';
import { answerQuestion } from './answers.js';
import {
    aiEnabled,
    aiProvider,
    aiCommentary,
    moderate,
    classifyQuestion,
    orderHighlights
} from './ai.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export async function createApp({
    dbPath = process.env.DB_PATH || resolve(root, 'data/krikbuzz.sqlite'),
    interval = +(process.env.BALL_INTERVAL_MS || 2500),
    autoplay = process.env.SIMULATOR_ENABLED !== 'false',
    seed = 12,
    redisUrl = process.env.REDIS_URL || '',
    busFactory = createBus,
    pushSender
} = {}) {
    const store = createStore(dbPath),
        db = store.db;
    const secret = process.env.JWT_SECRET || store.secret();
    const push = createPush(store, pushSender);
    if (process.env.ADMIN_EMAIL && process.env.ADMIN_PASSWORD) {
        const email = process.env.ADMIN_EMAIL.trim().toLowerCase();
        const has = db.prepare('SELECT id FROM users WHERE email=?').get(email);
        if (!has)
            db.prepare(
                'INSERT OR IGNORE INTO users(email,name,passwordHash,role) VALUES (?,?,?,?)'
            ).run(email, 'Match Admin', await bcrypt.hash(process.env.ADMIN_PASSWORD, 12), 'admin');
    }
    const userPublic = (u) => ({ id: u.id, email: u.email, name: u.name, role: u.role });
    const tokenFor = (u) =>
        jwt.sign({ sub: String(u.id) }, secret, {
            expiresIn: '7d',
            algorithm: 'HS256',
            issuer: 'krikbuzz-live'
        });
    function auth(req, res, next) {
        try {
            const token = req.headers.authorization?.match(/^Bearer (\S+)$/i)?.[1];
            if (!token) throw Error();
            const payload = jwt.verify(token, secret, {
                algorithms: ['HS256'],
                issuer: 'krikbuzz-live'
            });
            const u = db.prepare('SELECT * FROM users WHERE id=?').get(+payload.sub);
            if (!u) throw Error();
            req.user = userPublic(u);
            next();
        } catch {
            res.status(401).json({ error: 'Please sign in to continue.' });
        }
    }
    const app = express(),
        server = createServer(app),
        wss = new WebSocketServer({ noServer: true, maxPayload: 2048, perMessageDeflate: false });
    app.disable('x-powered-by');
    if (process.env.TRUST_PROXY === '1') app.set('trust proxy', 1);
    app.use(express.json({ limit: '16kb' }));
    app.use((req, res, next) => {
        res.set('X-Content-Type-Options', 'nosniff');
        res.set('Referrer-Policy', 'strict-origin-when-cross-origin');
        res.set('X-Frame-Options', 'DENY');
        res.set(
            'Content-Security-Policy',
            "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self' ws: wss:; worker-src 'self'; manifest-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'"
        );
        if (req.path.startsWith('/api')) res.set('Cache-Control', 'no-store');
        next();
    });
    const clients = new Set();
    function send(ws, message) {
        if (ws.readyState !== WebSocket.OPEN) return;
        if (ws.bufferedAmount > 1024 * 1024) {
            ws.close(1013, 'Reconnect to replay');
            return;
        }
        ws.send(typeof message === 'string' ? message : JSON.stringify(message));
    }
    let latestBroadcast = store.getMatch().seq;
    function sendBall(ws, ball) {
        if (ball.seq <= ws.lastSeq) return;
        if (ball.seq !== ws.lastSeq + 1) {
            for (const missed of store.balls(ws.lastSeq)) {
                send(ws, missed);
                ws.lastSeq = missed.seq;
            }
            return;
        }
        send(ws, ball);
        ws.lastSeq = ball.seq;
    }
    function fanout(message) {
        if (message.type === 'ball') {
            latestBroadcast = Math.max(latestBroadcast, message.seq);
            for (const ws of clients) sendBall(ws, message);
            return;
        }
        const serialized = JSON.stringify(message);
        for (const ws of clients) send(ws, serialized);
    }
    const bus = await busFactory(redisUrl, fanout);
    function broadcast(message) {
        fanout(message);
        if (bus) bus.publish(message);
    }
    function publishLeaderboard() {
        broadcast({ type: 'leaderboard', leaderboard: store.leaderboard() });
    }
    let activeAI = 0,
        closing = false;
    const queue = [];

    function pumpAI() {
        while (!closing && activeAI < 4 && queue.length) {
            const work = queue.shift();
            activeAI++;
            Promise.resolve()
                .then(work)
                .catch((e) => console.warn('AI fallback:', e.message))
                .finally(() => {
                    activeAI--;
                    pumpAI();
                });
        }
    }
    function enqueue(work) {
        if (closing || queue.length >= 512) return;
        queue.push(work);
        pumpAI();
    }
    function tick(delivery = randomDelivery(), notify = true) {
        const { ball, state } = store.addBall(delivery);
        if (notify) {
            broadcast(ball);
            if (ball.wicket)
                Promise.resolve()
                    .then(() => push.sendWicket(ball))
                    .catch((e) => console.warn('Push:', e.message));
            if (ball.overComplete || ball.inningsComplete) publishLeaderboard();
        }
        if (aiEnabled)
            enqueue(async () => {
                const line = await aiCommentary(ball);
                if (closing) return;
                store.updateCommentary(ball.seq, line);
                broadcast({
                    type: 'commentary',
                    seq: ball.seq,
                    commentary: line,
                    commentarySource: 'ai'
                });
            });
        if (ball.inningsComplete) {
            const top = Object.entries(state.batters).sort((a, b) => b[1].runs - a[1].runs)[0];
            const highlights = [
                `${ball.team} finished at ${state.runs}/${state.wickets} in ${overs(state.legalBalls)} overs.`,
                top
                    ? `${top[0]} scored ${top[1].runs} runs, the most in the innings.`
                    : 'No batter statistics recorded.',
                `The innings ended with a run rate of ${ball.score.runRate.toFixed(2)}.`
            ];
            store.saveSummary(ball.innings, highlights);
            if (notify) broadcast({ type: 'summary', innings: ball.innings, highlights });
            if (aiEnabled)
                enqueue(async () => {
                    const ordered = await orderHighlights(highlights);
                    if (closing) return;
                    store.saveSummary(ball.innings, ordered);
                    broadcast({
                        type: 'summary',
                        innings: ball.innings,
                        highlights: ordered,
                        source: 'ai'
                    });
                });
        }
        return ball;
    }
    if (autoplay && !store.getMatch().seq && seed)
        for (let i = 0; i < seed; i++) tick(randomDelivery(), false);
    const timer = autoplay
        ? setInterval(
              () => {
                  try {
                      tick();
                  } catch (e) {
                      console.error('Ball simulator error', e);
                  }
              },
              Math.min(3000, Math.max(600, interval))
          )
        : null;
    timer?.unref();
    server.on('upgrade', (req, socket, head) => {
        const url = new URL(req.url, 'http://localhost');
        if (url.pathname !== '/ws' || url.searchParams.get('matchId') !== 'demo') {
            socket.write('HTTP/1.1 404 Not Found\r\n\r\n');
            return socket.destroy();
        }
        const raw = url.searchParams.get('since') ?? '0',
            since = Number(raw);
        if (!Number.isSafeInteger(since) || since < 0) {
            socket.write('HTTP/1.1 400 Bad Request\r\n\r\n');
            return socket.destroy();
        }
        wss.handleUpgrade(req, socket, head, (ws) => {
            ws.on('error', () => clients.delete(ws));
            ws.on('close', () => clients.delete(ws));
            ws.alive = true;
            ws.on('pong', () => (ws.alive = true));
            ws.lastSeq = Math.min(since, store.getMatch().seq);
            for (const ball of store.balls(ws.lastSeq)) {
                send(ws, ball);
                ws.lastSeq = ball.seq;
            }
            clients.add(ws);
            send(ws, { type: 'chat_history', messages: store.chats() });
            send(ws, { type: 'ready', seq: ws.lastSeq });
        });
    });
    const heartbeat = setInterval(() => {
        for (const ws of clients) {
            if (!ws.alive) {
                ws.terminate();
                clients.delete(ws);
            } else {
                ws.alive = false;
                ws.ping();
            }
        }
    }, 25000);
    heartbeat.unref();
    const syncTimer = bus
        ? setInterval(() => {
              try {
                  const current = store.getMatch().seq;
                  if (current > latestBroadcast) {
                      const ball = store.getBall(current);
                      if (ball) fanout(ball);
                      fanout({ type: 'leaderboard', leaderboard: store.leaderboard() });
                  }
              } catch (e) {
                  console.warn('Replay sync:', e.message);
              }
          }, 200)
        : null;
    syncTimer?.unref();
    function match(req, res, next) {
        if (req.params.id !== 'demo') return res.status(404).json({ error: 'Match not found.' });
        next();
    }
    app.get('/api/health', (_req, res) => res.json({ status: 'ok' }));
    app.post('/api/auth/signup', async (req, res) => {
        if (!store.rateLimit('signup:' + req.ip, 20, 60000))
            return res.status(429).json({ error: 'Try again in a minute.' });
        const email =
                typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '',
            name = typeof req.body?.name === 'string' ? req.body.name.trim() : '',
            password = req.body?.password;
        if (
            !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
            email.length > 254 ||
            name.length < 2 ||
            name.length > 60 ||
            typeof password !== 'string' ||
            password.length < 8 ||
            Buffer.byteLength(password) > 72
        )
            return res.status(400).json({
                error: 'Enter a valid email, name (2–60 characters) and password (8–72 bytes).'
            });
        try {
            const hash = await bcrypt.hash(password, 12);
            const { lastInsertRowid } = db
                .prepare('INSERT INTO users(email,name,passwordHash,role) VALUES (?,?,?,?)')
                .run(email, name, hash, 'fan');
            const u = userPublic(
                db.prepare('SELECT * FROM users WHERE id=?').get(Number(lastInsertRowid))
            );
            res.status(201).json({ token: tokenFor(u), user: u });
        } catch (e) {
            if (String(e.message).includes('UNIQUE'))
                return res
                    .status(409)
                    .json({ error: 'An account with this email already exists.' });
            throw e;
        }
    });
    app.post('/api/auth/login', async (req, res) => {
        if (!store.rateLimit('login:' + req.ip, 30, 60000))
            return res.status(429).json({ error: 'Try again in a minute.' });
        const email =
                typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '',
            password = req.body?.password;
        const u = db.prepare('SELECT * FROM users WHERE email=?').get(email);
        if (
            !u ||
            typeof password !== 'string' ||
            Buffer.byteLength(password) > 72 ||
            !(await bcrypt.compare(password, u.passwordHash))
        )
            return res.status(401).json({ error: 'Invalid email or password.' });
        res.json({ token: tokenFor(u), user: userPublic(u) });
    });
    app.get('/api/auth/me', auth, (req, res) => res.json({ user: req.user }));
    app.get('/api/matches', (_req, res) => {
        const m = store.getMatch();
        res.json({
            matches: [
                {
                    id: 'demo',
                    status: 'live',
                    name: 'India vs Australia',
                    format: 'T5 exhibition',
                    simulated: true,
                    teams: TEAMS.map(({ code, name, color }) => ({ code, name, color })),
                    seq: m.seq,
                    score: scoreboard(m.state),
                    aiEnabled,
                    aiProvider,
                    connectedFans: clients.size
                }
            ]
        });
    });
    app.get('/api/matches/:id/balls', match, (req, res) => {
        const since = +(req.query.since ?? 0);
        if (!Number.isSafeInteger(since) || since < 0)
            return res.status(400).json({ error: 'since must be a non-negative integer.' });
        res.json({ balls: store.balls(since) });
    });
    app.get('/api/matches/:id/leaderboard', match, (_req, res) =>
        res.json({ leaderboard: store.leaderboard() })
    );
    app.get('/api/matches/:id/predictions', match, auth, (req, res) =>
        res.json({ predictions: store.getPredictions(req.user.id) })
    );
    app.post('/api/matches/:id/predictions', match, auth, (req, res) => {
        const { innings, over, bucket } = req.body || {};
        if (
            !Number.isInteger(innings) ||
            !Number.isInteger(over) ||
            innings < 1 ||
            over < 1 ||
            !['0-5', '6-10', '11+'].includes(bucket)
        )
            return res.status(400).json({ error: 'Invalid innings, over or bucket.' });
        const prediction = store.predict(req.user.id, innings, over, bucket);
        publishLeaderboard();
        res.status(201).json({ prediction });
    });
    app.get('/api/matches/:id/chat', match, (_req, res) => res.json({ messages: store.chats() }));
    app.post('/api/matches/:id/chat', match, auth, async (req, res) => {
        const text = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
        if (!text || text.length > 300)
            return res.status(400).json({ error: 'Message must contain 1–300 characters.' });
        if (!store.rateLimit('chat:' + req.user.id, 5, 10000))
            return res.status(429).json({ error: 'Too many messages. Wait a few seconds.' });
        let allowed;
        try {
            allowed = await moderate(text);
        } catch {
            return res
                .status(503)
                .json({ error: 'AI moderation is temporarily unavailable; please try again.' });
        }
        if (!allowed)
            return res
                .status(422)
                .json({ error: 'Message blocked by moderation. Keep the chat respectful.' });
        const message = store.chat(text, req.user);
        broadcast(message);
        res.status(201).json({ message });
    });
    app.delete('/api/matches/:id/chat/:messageId', match, auth, (req, res) => {
        const id = Number(req.params.messageId);
        if (!Number.isSafeInteger(id) || id < 1)
            return res.status(400).json({ error: 'Invalid message ID.' });
        const event = store.deleteChat(id, req.user.id);
        broadcast(event);
        res.json({ deleted: true, id });
    });
    app.get('/api/push/key', (_req, res) => res.json({ publicKey: push.publicKey }));
    app.post('/api/push/subscribe', auth, (req, res) => {
        if (!validSubscription(req.body))
            return res.status(400).json({ error: 'Unsupported or invalid push subscription.' });
        if (!store.rateLimit('push:' + req.user.id, 10, 60000))
            return res.status(429).json({ error: 'Too many subscription requests.' });
        const { endpoint, keys } = req.body;
        store.subscribe(req.user.id, { endpoint, keys });
        res.status(201).json({ subscribed: true });
    });
    app.delete('/api/push/subscribe', auth, (req, res) => {
        if (typeof req.body?.endpoint !== 'string')
            return res.status(400).json({ error: 'A subscription endpoint is required.' });
        store.unsubscribe(req.body.endpoint, req.user.id);
        res.json({ subscribed: false });
    });
    app.get('/api/matches/:id/summaries', match, (_req, res) =>
        res.json({ summaries: store.summaries() })
    );
    app.post('/api/matches/:id/ask', match, async (req, res) => {
        const question = typeof req.body?.question === 'string' ? req.body.question.trim() : '';
        if (!question || question.length > 500)
            return res.status(400).json({ error: 'Enter a question up to 500 characters.' });
        if (!store.rateLimit('ask:' + req.ip, 30, 60000))
            return res.status(429).json({ error: 'Please wait before asking another question.' });
        const intent = await classifyQuestion(question);
        const m = store.getMatch();
        const answer = answerQuestion(store, question, intent, m);
        res.json({ answer, asOfSeq: m.seq, grounded: true, aiEnabled });
    });
    app.post('/api/matches/:id/simulate', match, auth, (req, res) => {
        if (req.user.role !== 'admin')
            return res.status(403).json({ error: 'Admin access required.' });
        res.json({ ball: tick() });
    });
    app.use('/api', (_req, res) => res.status(404).json({ error: 'Endpoint not found.' }));
    app.use(express.static(resolve(root, 'public'), { extensions: ['html'], maxAge: 0 }));
    app.use((err, req, res, _next) => {
        console.error(err.status ? err.message : err.stack);
        res.status(err.status || 500).json({
            error: err.status ? err.message : 'Unexpected server error.'
        });
    });
    function close() {
        closing = true;
        clearInterval(timer);
        clearInterval(heartbeat);
        clearInterval(syncTimer);
        bus?.close();
        for (const c of clients) c.terminate();
        wss.close();
        return new Promise((resolve) =>
            server.close(() => {
                db.close();
                resolve();
            })
        );
    }
    return { app, server, store, tick, close, clients };
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    const { server, close } = await createApp();
    const port = process.env.PORT || 3000;
    server.listen(port, '0.0.0.0', () =>
        console.log('Krikbuzz Live → http://localhost:' + port + ' | AI: ' + aiProvider)
    );
    process.on('SIGTERM', () => close().then(() => process.exit(0)));
    process.on('SIGINT', () => close().then(() => process.exit(0)));
}
