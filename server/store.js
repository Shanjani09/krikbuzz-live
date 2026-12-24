import {DatabaseSync} from 'node:sqlite';
import {mkdirSync} from 'node:fs';
import {dirname} from 'node:path';
import {randomBytes} from 'node:crypto';
import {initialState,applyBall,predictionPoints,scoreboard,target} from './cricket.js';
export function createStore(path){
  if(path!==':memory:')mkdirSync(dirname(path),{recursive:true});
  const db=new DatabaseSync(path);
  db.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;
  CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY,value TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY,email TEXT UNIQUE NOT NULL,name TEXT NOT NULL,passwordHash TEXT NOT NULL,role TEXT NOT NULL CHECK(role IN ('fan','admin')));
  CREATE TABLE IF NOT EXISTS matches(id TEXT PRIMARY KEY,seq INTEGER NOT NULL,state TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS balls(matchId TEXT NOT NULL,seq INTEGER NOT NULL,innings INTEGER NOT NULL,overNo INTEGER NOT NULL,data TEXT NOT NULL,PRIMARY KEY(matchId,seq));
  CREATE INDEX IF NOT EXISTS balls_innings ON balls(matchId,innings,overNo);
  CREATE TABLE IF NOT EXISTS predictions(id INTEGER PRIMARY KEY,matchId TEXT NOT NULL,userId INTEGER NOT NULL REFERENCES users(id),innings INTEGER NOT NULL,overNo INTEGER NOT NULL,bucket TEXT NOT NULL,points INTEGER,actualBucket TEXT,createdAt INTEGER,UNIQUE(matchId,userId,innings,overNo));
  CREATE TABLE IF NOT EXISTS chat(id INTEGER PRIMARY KEY,matchId TEXT NOT NULL,userId INTEGER NOT NULL REFERENCES users(id),text TEXT NOT NULL,createdAt INTEGER NOT NULL,deletedAt INTEGER);
  CREATE INDEX IF NOT EXISTS chat_match ON chat(matchId,id);
  CREATE TABLE IF NOT EXISTS summaries(matchId TEXT NOT NULL,innings INTEGER NOT NULL,highlights TEXT NOT NULL,PRIMARY KEY(matchId,innings));`);
  // Upgrade existing databases without touching accounts, scores or predictions.
  if(!db.prepare('PRAGMA table_info(chat)').all().some(c=>c.name==='deletedAt')){
    db.exec('ALTER TABLE chat ADD COLUMN deletedAt INTEGER');
  }
  db.prepare('INSERT OR IGNORE INTO matches VALUES (?,?,?)').run('demo',0,JSON.stringify(initialState()));
  db.prepare('INSERT OR IGNORE INTO settings VALUES (?,?)').run('jwtSecret',randomBytes(48).toString('hex'));
  const getMatch=()=>{const row=db.prepare('SELECT * FROM matches WHERE id=?').get('demo');return {id:row.id,seq:row.seq,state:JSON.parse(row.state)}};
  const balls=(since=0)=>db.prepare('SELECT data FROM balls WHERE matchId=? AND seq>? ORDER BY seq').all('demo',since).map(x=>JSON.parse(x.data));
  const getBall=seq=>{const row=db.prepare('SELECT data FROM balls WHERE matchId=? AND seq=?').get('demo',seq);return row&&JSON.parse(row.data)};
  function addBall(delivery){
    db.exec('BEGIN IMMEDIATE');
    try{
      const m=getMatch(), result=applyBall(m.state,delivery,m.seq+1);
      const {ball,state}=result;
      db.prepare('INSERT INTO balls VALUES (?,?,?,?,?)').run('demo',ball.seq,ball.innings,ball.over,JSON.stringify(ball));
      db.prepare('UPDATE matches SET seq=?,state=? WHERE id=?').run(ball.seq,JSON.stringify(state),'demo');
      if(ball.overComplete){
        const ps=db.prepare('SELECT id,bucket FROM predictions WHERE matchId=? AND innings=? AND overNo=? AND points IS NULL').all('demo',ball.innings,ball.over);
        const update=db.prepare('UPDATE predictions SET points=?,actualBucket=? WHERE id=?');
        for(const p of ps)update.run(predictionPoints(p.bucket,ball.actualBucket),ball.actualBucket,p.id);
      }
      if(ball.inningsComplete)db.prepare('UPDATE predictions SET points=0,actualBucket=? WHERE matchId=? AND innings=? AND points IS NULL').run('void','demo',ball.innings);
      db.exec('COMMIT');return result;
    }catch(e){db.exec('ROLLBACK');throw e}
  }
  function updateCommentary(seq,line){const ball=getBall(seq);if(!ball)return;ball.commentary=line;ball.commentarySource='ai';db.prepare('UPDATE balls SET data=? WHERE matchId=? AND seq=?').run(JSON.stringify(ball),'demo',seq);return ball}
  function leaderboard(){
    return db.prepare(`SELECT u.id userId,u.name,COALESCE(SUM(p.points),0) points, SUM(CASE WHEN p.points=10 THEN 1 ELSE 0 END) correct, COUNT(p.id) predictions FROM users u JOIN predictions p ON p.userId=u.id AND p.matchId='demo' GROUP BY u.id,u.name ORDER BY points DESC,correct DESC,u.id ASC LIMIT 100`).all().map((x,i)=>({...x,rank:i+1}));
  }
  function predict(userId,innings,over,bucket){
    const t=target(getMatch().state);
    if(t.innings!==innings||t.over!==over){const e=new Error('Prediction locked or not the next over.');e.status=409;throw e}
    try{const r=db.prepare('INSERT INTO predictions(matchId,userId,innings,overNo,bucket,createdAt) VALUES (?,?,?,?,?,?)').run('demo',userId,innings,over,bucket,Date.now());return {id:Number(r.lastInsertRowid),innings,over,bucket,points:null};}
    catch(e){if(String(e.message).includes('UNIQUE')){const ex=new Error('You already predicted this over.');ex.status=409;throw ex}throw e}
  }
  function getPredictions(userId){return db.prepare('SELECT id,innings,overNo AS over,bucket,points,actualBucket FROM predictions WHERE matchId=? AND userId=? ORDER BY innings DESC,overNo DESC LIMIT 100').all('demo',userId)}
  function chat(text,user){const now=Date.now();const r=db.prepare('INSERT INTO chat(matchId,userId,text,createdAt) VALUES (?,?,?,?)').run('demo',user.id,text,now);return {id:Number(r.lastInsertRowid),text,name:user.name,userId:user.id,createdAt:now,type:'chat',matchId:'demo'}}
  const chats=()=>db.prepare('SELECT c.id,c.text,c.userId,c.createdAt,u.name FROM chat c JOIN users u ON c.userId=u.id WHERE c.matchId=? AND c.deletedAt IS NULL ORDER BY c.id DESC LIMIT 60').all('demo').reverse().map(c=>({...c,type:'chat',matchId:'demo'}));
  function deleteChat(id,userId){
    const row=db.prepare('SELECT userId FROM chat WHERE matchId=? AND id=? AND deletedAt IS NULL').get('demo',id);
    if(!row){const e=new Error('Message not found.');e.status=404;throw e}
    if(row.userId!==userId){const e=new Error('You can only delete your own messages.');e.status=403;throw e}
    // Erase the text but keep the ID reserved so a new message cannot reuse it.
    db.prepare("UPDATE chat SET text='',deletedAt=? WHERE matchId=? AND id=? AND userId=?").run(Date.now(),'demo',id,userId);
    return {id,type:'chat_deleted',matchId:'demo'};
  }
  return {db,getMatch,balls,getBall,addBall,updateCommentary,leaderboard,predict,getPredictions,chat,chats,deleteChat,score:()=>scoreboard(getMatch().state),secret:()=>db.prepare('SELECT value FROM settings WHERE key=?').get('jwtSecret').value,
  summaries:()=>db.prepare('SELECT innings,highlights FROM summaries WHERE matchId=? ORDER BY innings DESC LIMIT 4').all('demo').map(x=>({innings:x.innings,highlights:JSON.parse(x.highlights)})),
  saveSummary:(innings,highlights)=>db.prepare('INSERT OR REPLACE INTO summaries VALUES (?,?,?)').run('demo',innings,JSON.stringify(highlights))};
}
