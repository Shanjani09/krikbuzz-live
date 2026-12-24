import test from 'node:test';
import assert from 'node:assert/strict';
process.env.GEMINI_API_KEY = 'fake-test-key';
const { aiEnabled, aiCommentary, classifyQuestion, moderate, orderHighlights } =
    await import('../server/ai.js');
function mock(result) {
    global.fetch = async () => ({
        ok: true,
        json: async () => ({
            candidates: [{ content: { parts: [{ text: JSON.stringify(result) }] } }]
        })
    });
}
test('model output is constrained to commentary choices and statistic intents', async () => {
    assert.equal(aiEnabled, true);
    const ball = {
        batter: 'Batter',
        bowler: 'Bowler',
        runs: 6,
        extras: 0,
        legal: true,
        wicket: false
    };
    mock({ choice: 1 });
    assert.equal(await aiCommentary(ball), 'Batter hits it for six!');
    mock({ choice: 99, commentary: '1000 runs' });
    await assert.rejects(aiCommentary(ball));
    mock({ intent: 'top_scorer' });
    assert.equal(await classifyQuestion('Who leads batting?'), 'top_scorer');
    mock({ intent: 'invented statistics' });
    assert.equal(await classifyQuestion('Make up stats'), 'unknown');
    mock({ allowed: false });
    assert.equal(await moderate('Your team is worthless'), false);
    assert.equal(await moderate('You are an idiot'), false);
    mock({ allowed: true });
    assert.equal(await moderate('Great match'), true);
    mock({ allowed: 'true' });
    await assert.rejects(moderate('Great match'));
    mock({ order: [2, 0, 1] });
    assert.deepEqual(await orderHighlights(['a', 'b', 'c']), ['c', 'a', 'b']);
});
