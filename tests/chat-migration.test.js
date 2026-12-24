import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createStore } from '../server/store.js';

test('existing chat database migrates non-destructively and deletion preserves sequence IDs', () => {
    const dir = mkdtempSync(join(tmpdir(), 'krikbuzz-chat-upgrade-')),
        path = join(dir, 'existing.sqlite');
    const legacy = new DatabaseSync(path);
    legacy.exec(`
    CREATE TABLE users(id INTEGER PRIMARY KEY,email TEXT UNIQUE NOT NULL,name TEXT NOT NULL,passwordHash TEXT NOT NULL,role TEXT NOT NULL);
    CREATE TABLE chat(id INTEGER PRIMARY KEY,matchId TEXT NOT NULL,userId INTEGER NOT NULL REFERENCES users(id),text TEXT NOT NULL,createdAt INTEGER NOT NULL);
    INSERT INTO users VALUES(1,'owner@example.test','Owner','hash','fan'),(2,'other@example.test','Other','hash','fan');
    INSERT INTO chat VALUES(1,'demo',1,'A previously saved message',100),(2,'demo',2,'Someone else',200);
  `);
    legacy.close();
    const s = createStore(path);
    try {
        assert.equal(s.chats().length, 2);
        assert.throws(() => s.deleteChat(1, 2), { status: 403 });
        assert.throws(() => s.deleteChat(2, 1), { status: 403 });
        s.deleteChat(2, 2);
        assert.deepEqual(
            s.chats().map((m) => m.id),
            [1]
        );
        assert.throws(() => s.deleteChat(2, 2), { status: 404 });
        const next = s.chat('New', { id: 1, name: 'Owner' });
        assert.ok(next.id > 2);
        assert.equal(s.db.prepare('SELECT text FROM chat WHERE id=2').get().text, '');
        assert.equal(s.db.prepare('SELECT COUNT(*) count FROM users').get().count, 2);
    } finally {
        s.db.close();
        rmSync(dir, { recursive: true, force: true });
    }
});
