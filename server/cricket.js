export const TEAMS = [
    {
        code: 'IND',
        name: 'India',
        color: '#5279ff',
        bowlers: [
            'Jasprit Bumrah',
            'Mohammed Siraj',
            'Hardik Pandya',
            'Kuldeep Yadav',
            'Axar Patel'
        ],
        players: [
            'Rohit Sharma',
            'Shubman Gill',
            'Virat Kohli',
            'Suryakumar Yadav',
            'Hardik Pandya',
            'Ravindra Jadeja',
            'KL Rahul',
            'Axar Patel',
            'Kuldeep Yadav',
            'Jasprit Bumrah',
            'Mohammed Siraj'
        ]
    },
    {
        code: 'AUS',
        name: 'Australia',
        color: '#eab543',
        bowlers: ['Mitchell Starc', 'Josh Hazlewood', 'Pat Cummins', 'Adam Zampa', 'Glenn Maxwell'],
        players: [
            'David Warner',
            'Travis Head',
            'Mitchell Marsh',
            'Glenn Maxwell',
            'Marcus Stoinis',
            'Tim David',
            'Matthew Wade',
            'Pat Cummins',
            'Mitchell Starc',
            'Adam Zampa',
            'Josh Hazlewood'
        ]
    }
];

export const LIMIT = 5;
export const BUCKETS = ['0-5', '6-10', '11+'];

export function bucketFor(runs) {
    if (runs <= 5) return '0-5';
    if (runs <= 10) return '6-10';
    return '11+';
}

export function predictionPoints(predicted, actual) {
    const p = BUCKETS.indexOf(predicted);
    const a = BUCKETS.indexOf(actual);
    if (p < 0 || a < 0) return 0;
    const difference = Math.abs(p - a);
    if (difference === 0) return 10;
    if (difference === 1) return 3;
    return 0;
}

export function overs(balls) {
    return Math.floor(balls / 6) + '.' + (balls % 6);
}

export function runRate(runs, balls) {
    if (balls === 0) return 0;
    return Number(((runs * 6) / balls).toFixed(2));
}

function newBatter() {
    return {
        runs: 0,
        balls: 0,
        fours: 0,
        sixes: 0,
        out: false
    };
}

export function initialState(innings = 1) {
    return {
        innings,
        cycle: Math.ceil(innings / 2),
        teamIndex: (innings - 1) % 2,
        runs: 0,
        wickets: 0,
        legalBalls: 0,
        deliveries: 0,
        overRuns: 0,
        overDeliveries: 0,
        striker: 0,
        nonStriker: 1,
        nextBatter: 2,
        batters: {},
        lastOver: [],
        currentOver: [],
        completedInnings: [],
        freeHit: false,
        finished: false
    };
}

export function advanceInnings(old) {
    const next = initialState(old.innings + 1);
    const topScorer = Object.entries(old.batters).sort((a, b) => b[1].runs - a[1].runs)[0] || null;

    const completed = {
        innings: old.innings,
        team: TEAMS[old.teamIndex].code,
        runs: old.runs,
        wickets: old.wickets,
        overs: overs(old.legalBalls),
        top: topScorer
    };

    next.completedInnings = [...old.completedInnings, completed].slice(-4);
    return next;
}

export function target(state) {
    if (state.finished) {
        return { innings: state.innings + 1, over: 1 };
    }

    const currentOver = Math.floor(state.legalBalls / 6);
    if (state.overDeliveries && currentOver + 2 > LIMIT) {
        return { innings: state.innings + 1, over: 1 };
    }

    let nextOver = currentOver + 1;
    if (state.overDeliveries) nextOver++;

    return {
        innings: state.innings,
        over: nextOver
    };
}

export function scoreboard(state) {
    const team = TEAMS[state.teamIndex];
    const opposition = TEAMS[1 - state.teamIndex];

    return {
        innings: state.innings,
        cycle: state.cycle,
        team: team.code,
        teamName: team.name,
        opposition: opposition.code,
        oppositionName: opposition.name,
        runs: state.runs,
        wickets: state.wickets,
        overs: overs(state.legalBalls),
        legalBalls: state.legalBalls,
        totalDeliveries: state.deliveries,
        runRate: runRate(state.runs, state.legalBalls),
        maxOvers: LIMIT,
        currentOver: state.currentOver,
        lastOver: state.lastOver,
        finished: state.finished,
        striker: team.players[state.striker] || null,
        nonStriker: team.players[state.nonStriker] || null,
        batters: state.batters,
        completedInnings: state.completedInnings,
        predictionTarget: target(state)
    };
}

export function randomDelivery(random = Math.random) {
    const n = random();

    if (n < 0.055) {
        return { runs: 1, extras: 1, extraType: 'wide', legal: false, wicket: false };
    }
    if (n < 0.075) {
        return { runs: 1, extras: 1, extraType: 'no-ball', legal: false, wicket: false };
    }
    if (n < 0.14) {
        return { runs: 0, extras: 0, legal: true, wicket: true };
    }

    let runs;
    if (n < 0.36) runs = 0;
    else if (n < 0.72) runs = 1;
    else if (n < 0.82) runs = 2;
    else if (n < 0.85) runs = 3;
    else if (n < 0.96) runs = 4;
    else runs = 6;

    return { runs, extras: 0, legal: true, wicket: false };
}

export function commentaryOptions(ball) {
    const name = ball.batter;

    if (ball.wicket) {
        return [
            `WICKET! ${name} is dismissed.`,
            `${name} is out! A wicket falls.`,
            `A breakthrough! ${name} has to go.`
        ];
    }

    if (ball.extraType === 'wide') {
        return [
            'Wide called. An extra run to the batting side.',
            'The umpire signals a wide.',
            'A wide delivery adds an extra.'
        ];
    }

    if (ball.extraType === 'no-ball') {
        return [
            'No-ball called. An extra run is added.',
            'The umpire signals a no-ball.',
            'An illegal delivery adds an extra run.'
        ];
    }

    if (ball.runs === 6) {
        return [
            `SIX! ${name} clears the boundary.`,
            `${name} hits it for six!`,
            `Maximum! Six runs for ${name}.`
        ];
    }

    if (ball.runs === 4) {
        return [
            `FOUR! ${name} finds the boundary.`,
            `A boundary for ${name}!`,
            `${name} scores four runs.`
        ];
    }

    if (ball.runs === 0) {
        return [
            `Dot ball. No run for ${name}.`,
            `${name} is kept scoreless on this delivery.`,
            'No run on that ball.'
        ];
    }

    const runText = ball.runs === 1 ? 'run' : 'runs';
    return [
        `${name} adds ${ball.runs} ${runText}.`,
        `${ball.runs} ${runText} taken by ${name}.`,
        `The score moves on by ${ball.runs}.`
    ];
}

export function applyBall(previous, delivery, seq, now = Date.now()) {
    let state;
    if (previous.finished) {
        state = structuredClone(advanceInnings(previous));
    } else {
        state = structuredClone(previous);
    }

    const over = Math.floor(state.legalBalls / 6) + 1;
    const team = TEAMS[state.teamIndex];
    const batter = team.players[state.striker];
    const bowlers = TEAMS[1 - state.teamIndex].bowlers;
    const bowler = bowlers[(over - 1) % bowlers.length];

    const ball = {
        type: 'ball',
        matchId: 'demo',
        seq,
        innings: state.innings,
        cycle: state.cycle,
        over,
        ballInOver: (state.legalBalls % 6) + 1,
        batter,
        bowler,
        team: team.code,
        runs: delivery.runs,
        batterRuns: delivery.runs - delivery.extras,
        extras: delivery.extras,
        extraType: delivery.extraType || null,
        legal: delivery.legal,
        wicket: Boolean(delivery.wicket && delivery.legal && !state.freeHit),
        freeHit: Boolean(state.freeHit),
        createdAt: now
    };

    if (ball.extraType === 'no-ball') state.freeHit = true;
    else if (ball.legal) state.freeHit = false;

    state.runs += ball.runs;
    if (ball.wicket) state.wickets++;
    state.deliveries++;
    state.overDeliveries++;
    state.overRuns += ball.runs;

    if (!state.batters[batter]) state.batters[batter] = newBatter();
    const nonStriker = team.players[state.nonStriker];

    if (nonStriker && !state.batters[nonStriker]) {
        state.batters[nonStriker] = newBatter();
    }

    const player = state.batters[batter];
    player.runs += ball.batterRuns;

    if (ball.legal) {
        player.balls++;
        state.legalBalls++;
    }
    if (ball.batterRuns === 4) player.fours++;
    if (ball.batterRuns === 6) player.sixes++;
    if (ball.wicket) player.out = true;

    if (ball.wicket && state.wickets < 10) {
        state.striker = state.nextBatter;
        state.nextBatter++;
    } else if (ball.batterRuns % 2 === 1) {
        [state.striker, state.nonStriker] = [state.nonStriker, state.striker];
    }

    let label;
    if (ball.wicket) label = 'W';
    else if (ball.extraType === 'wide') label = 'Wd';
    else if (ball.extraType === 'no-ball') label = 'Nb';
    else label = String(ball.runs);

    state.currentOver.push({
        seq,
        label,
        runs: ball.runs,
        legal: ball.legal,
        wicket: ball.wicket
    });

    const overComplete = ball.legal && state.legalBalls % 6 === 0;
    const inningsComplete = state.legalBalls >= LIMIT * 6 || state.wickets >= 10;

    if (overComplete) {
        ball.overComplete = true;
        ball.overRuns = state.overRuns;
        ball.actualBucket = bucketFor(state.overRuns);

        state.lastOver = state.currentOver;
        state.currentOver = [];
        state.overRuns = 0;
        state.overDeliveries = 0;

        [state.striker, state.nonStriker] = [state.nonStriker, state.striker];
    }

    if (inningsComplete) {
        state.finished = true;
        ball.inningsComplete = true;
    } else {
        const currentBatter = team.players[state.striker];
        if (currentBatter && !state.batters[currentBatter]) {
            state.batters[currentBatter] = newBatter();
        }
    }

    ball.score = scoreboard(state);
    ball.commentary = commentaryOptions(ball)[0];
    ball.commentarySource = 'verified';

    return { ball, state };
}
