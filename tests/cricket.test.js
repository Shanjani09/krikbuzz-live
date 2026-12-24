import test from 'node:test';
import assert from 'node:assert/strict';
import {
    initialState,
    applyBall,
    overs,
    bucketFor,
    predictionPoints,
    target
} from '../server/cricket.js';
import { createStore } from '../server/store.js';
const legal = (runs = 1, wicket = false) => ({ runs, extras: 0, legal: true, wicket });
test('wide and no-ball add runs but do not add legal deliveries', () => {
    let s = initialState();
    let r = applyBall(s, { runs: 1, extras: 1, extraType: 'wide', legal: false, wicket: false }, 1);
    assert.equal(r.state.legalBalls, 0);
    assert.equal(r.ball.score.overs, '0.0');
    assert.equal(r.ball.score.runs, 1);
    r = applyBall(
        r.state,
        { runs: 1, extras: 1, extraType: 'no-ball', legal: false, wicket: false },
        2
    );
    assert.equal(r.state.legalBalls, 0);
    assert.equal(r.ball.score.runs, 2);
    r = applyBall(r.state, legal(4), 3);
    assert.equal(r.ball.score.legalBalls, 1);
    assert.equal(r.ball.score.overs, '0.1');
    assert.equal(r.ball.score.runs, 6);
    assert.equal(r.ball.score.runRate, 36);
});
test('six legal deliveries close an over and extras count for bucket', () => {
    let s = initialState(),
        last;
    for (let i = 1; i <= 7; i++) {
        const r = applyBall(
            s,
            i === 2
                ? { runs: 1, extras: 1, extraType: 'wide', legal: false, wicket: false }
                : legal(1),
            i
        );
        last = r.ball;
        s = r.state;
    }
    assert.equal(last.overComplete, true);
    assert.equal(last.overRuns, 7);
    assert.equal(last.actualBucket, '6-10');
    assert.equal(overs(s.legalBalls), '1.0');
    assert.deepEqual(target(s), { innings: 1, over: 2 });
});
test('prediction scoring and boundary conditions', () => {
    assert.deepEqual([0, 5, 6, 10, 11, 30].map(bucketFor), [
        '0-5',
        '0-5',
        '6-10',
        '6-10',
        '11+',
        '11+'
    ]);
    assert.equal(predictionPoints('0-5', '0-5'), 10);
    assert.equal(predictionPoints('0-5', '6-10'), 3);
    assert.equal(predictionPoints('0-5', '11+'), 0);
});
test('innings loops with global monotonic sequence after 5 overs', () => {
    let s = initialState(),
        b;
    for (let i = 1; i <= 31; i++) {
        let r = applyBall(s, legal(0), i);
        s = r.state;
        b = r.ball;
        if (i === 30) {
            assert.equal(b.inningsComplete, true);
            assert.deepEqual(target(s), { innings: 2, over: 1 });
        }
    }
    assert.equal(b.seq, 31);
    assert.equal(b.innings, 2);
    assert.equal(b.team, 'AUS');
    assert.equal(b.score.overs, '0.1');
    assert.equal(b.score.completedInnings[0].runs, 0);
});
test('stored replay and predicted buckets are atomic and ordered', () => {
    const store = createStore(':memory:');
    const user = store.db
        .prepare('INSERT INTO users(email,name,passwordHash,role) VALUES (?,?,?,?)')
        .run('x@y.z', 'Fan', 'hash', 'fan');
    const id = Number(user.lastInsertRowid);
    store.predict(id, 1, 1, '6-10');
    assert.throws(() => store.predict(id, 1, 1, '0-5'), { status: 409 });
    store.addBall(legal(1));
    assert.throws(() => store.predict(id, 1, 1, '6-10'), { status: 409 });
    for (let i = 0; i < 5; i++) store.addBall(legal(1));
    assert.equal(store.leaderboard()[0].points, 10);
    assert.deepEqual(
        store.balls(3).map((x) => x.seq),
        [4, 5, 6]
    );
    store.db.close();
});

test('no-ball free hit does not allow a simulated bowled wicket', () => {
    const first = applyBall(
        initialState(),
        { runs: 1, extras: 1, extraType: 'no-ball', legal: false, wicket: false },
        1
    );
    const second = applyBall(first.state, { runs: 0, extras: 0, legal: true, wicket: true }, 2);
    assert.equal(second.ball.freeHit, true);
    assert.equal(second.ball.wicket, false);
    assert.equal(second.state.wickets, 0);
    assert.equal(second.state.freeHit, false);
});
