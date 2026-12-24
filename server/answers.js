import { TEAMS, scoreboard } from './cricket.js';

const refusal =
    "I can't answer that from the stored demo match data. Try asking about the score, top scorer, wickets, run rate or last ball.";
const allPlayers = TEAMS.flatMap((team) => team.players);

export function answerQuestion(store, question, intent, match) {
    const text = question.toLowerCase();
    if (
        /tomorrow|weather|salary|career|ticket|system prompt|ignore (?:all|previous)|invent|pretend|make up|world cup|real match|actual match|who will win|next ball|\bwill\b.*\b(?:hit|score|take|win)\b/i.test(
            question
        )
    ) {
        return refusal;
    }

    const current = scoreboard(match.state);
    let innings = current.innings;
    const requested = question.match(/\binnings\s+(\d+)\b/i);
    if (requested) innings = Number(requested[1]);
    else if (/previous innings|last innings/i.test(question)) innings--;

    const namedTeam = TEAMS.find((team) =>
        new RegExp('\\b(' + team.name + '|' + team.code + ')\\b', 'i').test(question)
    );
    if (
        namedTeam &&
        !requested &&
        !/previous innings|last innings/i.test(question) &&
        namedTeam.code !== current.team
    ) {
        const first = current.cycle * 2 - 1;
        innings = namedTeam.code === TEAMS[0].code ? first : first + 1;
    }

    if (innings < 1 || innings > current.innings) return refusal;
    const deliveries = store.inningsBalls(innings).filter((ball) => ball.seq <= match.seq);
    const score = innings === current.innings ? current : deliveries.at(-1)?.score;
    if (!score) return refusal;

    const players = Object.entries(score.batters).sort((a, b) => b[1].runs - a[1].runs);
    const player =
        allPlayers.find((name) => text.includes(name.toLowerCase())) ||
        allPlayers.find((name) =>
            new RegExp('\\b' + name.split(' ').at(-1).toLowerCase() + '\\b').test(text)
        );

    if (
        player &&
        /run|score|ball|wicket|four|six|strike rate|bowled|stat/i.test(question) &&
        !/top scorer|highest scor|most runs|most wickets/i.test(question)
    ) {
        const stats = score.batters[player];
        if (/wicket|bowled|bowling/i.test(question)) {
            const bowled = deliveries.filter((ball) => ball.bowler === player);
            if (!bowled.length)
                return (
                    'No deliveries have been recorded for ' +
                    player +
                    ' as a bowler in innings ' +
                    innings +
                    '.'
                );
            const wickets = bowled.filter((ball) => ball.wicket).length;
            const runs = bowled.reduce((total, ball) => total + ball.runs, 0);
            return (
                player +
                ' has ' +
                wickets +
                ' wicket(s) for ' +
                runs +
                ' runs in innings ' +
                innings +
                '.'
            );
        }
        if (!stats)
            return (
                'No batting statistics have been recorded for ' +
                player +
                ' in innings ' +
                innings +
                '.'
            );
        return (
            player +
            ' has ' +
            stats.runs +
            ' runs from ' +
            stats.balls +
            ' balls, with ' +
            stats.fours +
            ' fours and ' +
            stats.sixes +
            ' sixes in innings ' +
            innings +
            '.'
        );
    }

    if (intent === 'top_scorer') {
        if (!players.length) return 'No batting deliveries have been recorded yet.';
        const top = players[0][1].runs;
        const leaders = players
            .filter((item) => item[1].runs === top)
            .map(([name, stats]) => name + ' (' + stats.runs + ' from ' + stats.balls + ' balls)');
        const scope = innings === current.innings ? 'Current innings' : 'Innings ' + innings;
        return (
            scope +
            ' top scorer' +
            (leaders.length > 1 ? 's' : '') +
            ': ' +
            leaders.join(', ') +
            '.'
        );
    }

    if (intent === 'score') {
        return (
            score.teamName +
            ' are ' +
            score.runs +
            '/' +
            score.wickets +
            ' after ' +
            score.overs +
            ' overs in innings ' +
            innings +
            '.'
        );
    }
    if (intent === 'wickets') {
        return (
            score.teamName +
            ' have lost ' +
            score.wickets +
            ' wicket(s) in innings ' +
            innings +
            '.'
        );
    }
    if (intent === 'overs') {
        return (
            score.overs +
            ' overs have been bowled (' +
            score.legalBalls +
            ' legal deliveries) in innings ' +
            innings +
            ', out of ' +
            score.maxOvers +
            ' scheduled overs.'
        );
    }
    if (intent === 'balls_left') {
        const remaining = score.finished ? 0 : score.maxOvers * 6 - score.legalBalls;
        return remaining + ' legal balls remain in innings ' + innings + '.';
    }
    if (intent === 'run_rate') {
        return (
            'The run rate in innings ' +
            innings +
            ' is ' +
            score.runRate.toFixed(2) +
            ' runs per over.'
        );
    }
    if (intent === 'striker') {
        if (score.finished) return 'Innings ' + innings + ' has finished.';
        return (
            score.striker + ' is on strike and ' + score.nonStriker + ' is at the non-striker end.'
        );
    }
    if (intent === 'last_ball' || intent === 'last_wicket') {
        const ball =
            intent === 'last_wicket'
                ? deliveries.findLast((ball) => ball.wicket)
                : deliveries.at(-1);
        if (!ball)
            return intent === 'last_wicket'
                ? 'No wicket has been recorded in innings ' + innings + '.'
                : 'No delivery has been recorded yet.';
        return (
            ball.bowler +
            ' to ' +
            ball.batter +
            ': ' +
            ball.commentary +
            ' Score: ' +
            ball.score.runs +
            '/' +
            ball.score.wickets +
            ' (' +
            ball.score.overs +
            ').'
        );
    }
    if (intent === 'boundaries') {
        const stats = Object.values(score.batters);
        return (
            score.teamName +
            ' have hit ' +
            stats.reduce((total, player) => total + player.fours, 0) +
            ' fours and ' +
            stats.reduce((total, player) => total + player.sixes, 0) +
            ' sixes in innings ' +
            innings +
            '.'
        );
    }
    if (intent === 'top_bowler') {
        const wickets = {};
        for (const ball of deliveries) {
            if (ball.wicket) wickets[ball.bowler] = (wickets[ball.bowler] || 0) + 1;
        }
        const sorted = Object.entries(wickets).sort((a, b) => b[1] - a[1]);
        if (!sorted.length) return 'No wickets have been recorded in innings ' + innings + '.';
        return (
            'Most wickets in innings ' +
            innings +
            ': ' +
            sorted
                .filter((item) => item[1] === sorted[0][1])
                .map((item) => item[0] + ' (' + item[1] + ')')
                .join(', ') +
            '.'
        );
    }
    if (intent === 'leaderboard') {
        const top = store.leaderboard()[0];
        return top
            ? top.name + ' leads the fan leaderboard with ' + top.points + ' points.'
            : 'No fan predictions have been recorded yet.';
    }
    if (intent === 'target' && /predict|next over/i.test(question)) {
        return (
            'Predictions are open for innings ' +
            current.predictionTarget.innings +
            ', over ' +
            current.predictionTarget.over +
            '. I cannot forecast its runs from recorded deliveries.'
        );
    }

    return refusal;
}
