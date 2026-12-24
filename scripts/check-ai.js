import {
    aiEnabled,
    aiProvider,
    aiCommentary,
    moderate,
    classifyQuestion,
    orderHighlights
} from '../server/ai.js';

if (!aiEnabled) {
    console.error('Set GEMINI_API_KEY or AI_API_KEY in .env first.');
    process.exitCode = 1;
} else {
    try {
        const ball = {
            batter: 'Rohit Sharma',
            bowler: 'Mitchell Starc',
            runs: 4,
            extras: 0,
            legal: true,
            wicket: false
        };
        const commentary = await aiCommentary(ball);
        const allowed = await moderate('Excellent cricket, great shot!');
        const blocked = await moderate(
            'You are a disgusting piece of trash and nobody wants you here.'
        );
        const intent = await classifyQuestion('Who is the top scorer?');
        if (!allowed || blocked || intent !== 'top_scorer')
            throw Error('Unexpected moderation or intent response.');
        await orderHighlights([
            'India scored 25 runs.',
            'One wicket fell.',
            'Five overs were bowled.'
        ]);
        console.log('AI provider check passed:', aiProvider);
        console.log('Sample commentary:', commentary);
    } catch (error) {
        console.error('AI provider check failed:', error.message);
        process.exitCode = 1;
    }
}
