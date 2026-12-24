import * as webpush from 'web-push';

export function validSubscription(value) {
    if (!value || typeof value.endpoint !== 'string' || value.endpoint.length > 2048) return false;
    if (typeof value.keys?.p256dh !== 'string' || typeof value.keys?.auth !== 'string')
        return false;

    try {
        const url = new URL(value.endpoint);
        if (
            url.protocol !== 'https:' ||
            url.username ||
            url.password ||
            (url.port && url.port !== '443')
        )
            return false;
        const host = url.hostname;
        const allowed =
            [
                'fcm.googleapis.com',
                'android.googleapis.com',
                'updates.push.services.mozilla.com',
                'web.push.apple.com'
            ].includes(host) ||
            host.endsWith('.push.apple.com') ||
            host.endsWith('.notify.windows.com');
        const p256dh = Buffer.from(value.keys.p256dh, 'base64url');
        const auth = Buffer.from(value.keys.auth, 'base64url');
        return allowed && p256dh.length === 65 && p256dh[0] === 4 && auth.length === 16;
    } catch {
        return false;
    }
}

export function createPush(store, sender = webpush.sendNotification.bind(webpush)) {
    let keys = store.setting('vapidKeys');
    if (!keys) keys = store.setSetting('vapidKeys', JSON.stringify(webpush.generateVAPIDKeys()));
    keys = JSON.parse(keys);
    const options = {
        vapidDetails: {
            subject: process.env.VAPID_SUBJECT || 'mailto:admin@krikbuzz.local',
            publicKey: keys.publicKey,
            privateKey: keys.privateKey
        },
        TTL: 120,
        timeout: 5000
    };
    async function sendWicket(ball) {
        const payload = JSON.stringify({
            title: 'Wicket! ' + ball.batter,
            body: ball.commentary + ' · ' + ball.score.runs + '/' + ball.score.wickets,
            tag: 'wicket-' + ball.seq,
            url: '/'
        });
        const subscriptions = store.subscriptions();
        for (let i = 0; i < subscriptions.length; i += 10) {
            await Promise.allSettled(
                subscriptions.slice(i, i + 10).map(async (subscription) => {
                    try {
                        await sender(subscription, payload, options);
                    } catch (error) {
                        if (error.statusCode === 404 || error.statusCode === 410) {
                            try {
                                store.unsubscribe(subscription.endpoint);
                            } catch {}
                        } else {
                            console.warn(
                                'Push notification failed:',
                                error.statusCode || error.message
                            );
                        }
                    }
                })
            );
        }
    }
    return { publicKey: keys.publicKey, sendWicket };
}
