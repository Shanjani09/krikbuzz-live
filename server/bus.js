import { createClient } from 'redis';
import { randomUUID } from 'node:crypto';

export async function createBus(url, receive) {
    if (!url) return null;

    const id = randomUUID();
    const channel = process.env.REDIS_CHANNEL || 'krikbuzz:demo:v1';
    const publisher = createClient({
        url,
        socket: {
            connectTimeout: 5000,
            reconnectStrategy: (retries) => (retries >= 4 ? false : Math.min(1000, 200 * retries))
        }
    });
    const subscriber = publisher.duplicate();
    publisher.on('error', (error) => console.warn('Redis publisher:', error.message));
    subscriber.on('error', (error) => console.warn('Redis subscriber:', error.message));
    try {
        await publisher.connect();
        await subscriber.connect();
        await subscriber.subscribe(channel, (raw) => {
            try {
                const message = JSON.parse(raw);
                if (message.source !== id && message.event) receive(message.event);
            } catch (error) {
                console.warn('Invalid Redis message:', error.message);
            }
        });
    } catch (error) {
        if (publisher.isOpen) publisher.destroy();
        if (subscriber.isOpen) subscriber.destroy();
        throw error;
    }
    return {
        publish(event) {
            if (!publisher.isReady) return;
            publisher
                .publish(channel, JSON.stringify({ source: id, event }))
                .catch((error) => console.warn('Redis publish:', error.message));
        },
        close() {
            if (publisher.isOpen) publisher.destroy();
            if (subscriber.isOpen) subscriber.destroy();
        }
    };
}
