import React,{useState,useEffect,useRef,useCallback} from 'react';
import {createRoot} from 'react-dom/client';
import './style.css';

const API='/api',MATCH='/matches/demo';
const read=(key,fallback)=>{try{return JSON.parse(localStorage.getItem(key))??fallback}catch{return fallback}};
const save=(key,value)=>{try{localStorage.setItem(key,JSON.stringify(value))}catch{}};
const flag=code=>code==='IND'?'🇮🇳':'🇦🇺';
const time=t=>new Date(t).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'});
const initials=name=>name?.trim().split(/\s+/).slice(0,2).map(n=>n[0]).join('').toUpperCase()||'F';
const bucketLabels=[['0-5','Quiet over'],['6-10','Steady over'],['11+','Big over']];
async function api(path,{method='GET',body,token,signal}={}){
  const res=await fetch(API+path,{method,headers:{...(body?{'Content-Type':'application/json'}:{}),...(token?{Authorization:'Bearer '+token}:{})},...(body?{body:JSON.stringify(body)}:{}),signal});
  const data=await res.json();
  if(!res.ok){const err=new Error(data.error||'Something went wrong.');err.status=res.status;throw err}return data;
}
function Dot({label,large=false}){
  const kind=label==='W'?'wicket':label==='4'?'four':label==='6'?'six':label==='Wd'||label==='Nb'?'extra':label==='0'?'zero':'run';
  return <span className={'ball '+kind+(large?' large':'')} title={label==='W'?'Wicket':label==='Wd'?'Wide':label==='Nb'?'No ball':label+(label==='1'?' run':' runs')}>{label==='0'?'·':label}</span>
}
function ballLabel(b){return b.wicket?'W':b.extraType==='wide'?'Wd':b.extraType==='no-ball'?'Nb':String(b.runs)}
function Panel({title,kicker,icon,children,extra,id}){
  return <section id={id} className="panel"><div className="panelHead"><div className="panelTitle"><span className="panelIcon" aria-hidden="true">{icon}</span><div><h2>{title}</h2>{kicker&&<p>{kicker}</p>}</div></div>{extra}</div>{children}</section>
}
function AuthModal({onClose,onAuth}){
  const [mode,setMode]=useState('login'),[name,setName]=useState(''),[email,setEmail]=useState(''),[password,setPassword]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false);
  const dialog=useRef(null);
  useEffect(()=>{dialog.current.showModal();const onCancel=e=>{e.preventDefault();onClose()};const d=dialog.current;d.addEventListener('cancel',onCancel);return()=>d.removeEventListener('cancel',onCancel)},[]);
  async function submit(e){e.preventDefault();setBusy(true);setError('');try{const result=await api('/auth/'+mode,{method:'POST',body:mode==='signup'?{name,email,password}:{email,password}});onAuth(result);onClose()}catch(e){setError(e.message)}finally{setBusy(false)}}
  return <dialog ref={dialog} className="authDialog" aria-labelledby="auth-heading"><button className="close" onClick={onClose} aria-label="Close sign-in dialog">×</button><div className="authLogo"><span className="brandMark">K</span></div><h2 id="auth-heading">{mode==='login'?'Welcome back':'Join the match'}</h2><p>Predict the action, chat with fans, and climb the leaderboard.</p><div className="authSwitch"><button className={mode==='login'?'chosen':''} onClick={()=>{setMode('login');setError('')}}>Sign in</button><button className={mode==='signup'?'chosen':''} onClick={()=>{setMode('signup');setError('')}}>Create account</button></div><form onSubmit={submit} className="authForm">{mode==='signup'&&<label>Name<input value={name} onChange={e=>setName(e.target.value)} autoComplete="name" required minLength={2} maxLength={60}/></label>}<label>Email<input type="email" value={email} onChange={e=>setEmail(e.target.value)} autoComplete="email" required/></label><label>Password<input type="password" value={password} onChange={e=>setPassword(e.target.value)} autoComplete={mode==='signup'?'new-password':'current-password'} minLength={8} required/></label>{error&&<p role="alert" className="error">{error}</p>}<button className="primary" disabled={busy}>{busy?'Please wait…':mode==='login'?'Sign in':'Create account'}</button></form></dialog>
}
function App(){
  const cached=useRef(read('krikbuzz-cache',null)).current;
  const [match,setMatch]=useState(cached?.match||null),[balls,setBalls]=useState(cached?.balls||[]),[leaderboard,setLeaderboard]=useState([]),[chat,setChat]=useState([]),[summaries,setSummaries]=useState([]),[status,setStatus]=useState('connecting'),[error,setError]=useState(''),[tab,setTab]=useState('commentary'),[auth,setAuth]=useState(()=>read('krikbuzz-auth',null)),[authOpen,setAuthOpen]=useState(false),[predictions,setPredictions]=useState([]),[bucket,setBucket]=useState(''),[predictionMsg,setPredictionMsg]=useState(''),[predBusy,setPredBusy]=useState(false),[chatText,setChatText]=useState(''),[chatError,setChatError]=useState(''),[chatBusy,setChatBusy]=useState(false),[question,setQuestion]=useState(''),[answers,setAnswers]=useState([]),[askBusy,setAskBusy]=useState(false),[notify,setNotify]=useState(typeof Notification!=='undefined'&&Notification.permission==='granted');
  const seq=useRef(cached?.match?.seq||0),wsRef=useRef(null),retry=useRef(null),chatEnd=useRef(null),notifyRef=useRef(notify),authRef=useRef(auth),chatSeen=useRef(new Set()),activeRef=useRef(true);
  notifyRef.current=notify;authRef.current=auth;
  useEffect(()=>{if(match)save('krikbuzz-cache',{match,balls:balls.slice(-80)})},[match,balls]);
  const refreshPredictions=useCallback(async()=>{
    const t=authRef.current?.token;if(!t){setPredictions([]);return}
    try{const d=await api(MATCH+'/predictions',{token:t});setPredictions(d.predictions)}catch(e){if(e.status===401){setAuth(null);localStorage.removeItem('krikbuzz-auth')}} 
  },[]);
  useEffect(()=>{if(!auth)return;api('/auth/me',{token:auth.token}).then(()=>refreshPredictions()).catch(()=>{setAuth(null);localStorage.removeItem('krikbuzz-auth')})},[auth,refreshPredictions]);
  function acceptBall(b,live){
    if(b.seq<=seq.current)return;
    if(b.seq!==seq.current+1){wsRef.current?.close(4000,'Sequence gap');return}
    seq.current=b.seq;
    setBalls(prev=>[...prev,b].slice(-180));
    setMatch(prev=>prev?({...prev,seq:b.seq,score:b.score}):prev);
    if(b.overComplete||b.inningsComplete)refreshPredictions();
    if(live&&notifyRef.current&&b.wicket&&'serviceWorker' in navigator)navigator.serviceWorker.ready.then(r=>r.showNotification('Wicket! '+b.batter,{body:b.commentary+' · '+b.score.runs+'/'+b.score.wickets,tag:'wicket-'+b.seq})).catch(()=>{});
  }
  useEffect(()=>{
    activeRef.current=true;let ready=false;let failures=0;let stop=false;
    async function hydrate(){
      const data=await api('/matches');const current=data.matches[0];
      const from=Math.max(0,current.seq-120),replay=await api(MATCH+'/balls?since='+from);
      const latest=replay.balls.at(-1);
      seq.current=latest?.seq??current.seq;
      setBalls(replay.balls);setMatch({...current,seq:seq.current,score:latest?.score||current.score});
      const results=await Promise.allSettled([api(MATCH+'/leaderboard'),api(MATCH+'/chat'),api(MATCH+'/summaries')]);
      if(results[0].status==='fulfilled')setLeaderboard(results[0].value.leaderboard);
      if(results[1].status==='fulfilled'){const messages=results[1].value.messages;chatSeen.current=new Set(messages.map(x=>x.id));setChat(messages)}
      if(results[2].status==='fulfilled')setSummaries(results[2].value.summaries);
      ready=true;setError('');
    }
    function connect(){
      if(stop)return;
      setStatus(failures?'reconnecting':'connecting');let live=false;
      const ws=new WebSocket((location.protocol==='https:'?'wss:':'ws:')+'//'+location.host+'/ws?matchId=demo&since='+seq.current);
      wsRef.current=ws;
      ws.onmessage=e=>{
        try{const msg=JSON.parse(e.data);
          if(msg.type==='ball')acceptBall(msg,live);
          if(msg.type==='ready'){live=true;failures=0;setStatus('live');setError('')}
          if(msg.type==='commentary')setBalls(prev=>prev.map(b=>b.seq===msg.seq?{...b,commentary:msg.commentary,commentarySource:msg.commentarySource}:b));
          if(msg.type==='leaderboard'){setLeaderboard(msg.leaderboard);refreshPredictions()}
          if(msg.type==='summary')setSummaries(prev=>[msg,...prev.filter(s=>s.innings!==msg.innings)].slice(0,4));
          if(msg.type==='chat'&&!chatSeen.current.has(msg.id)){chatSeen.current.add(msg.id);setChat(prev=>[...prev,msg].slice(-100))}
        }catch{}
      };
      ws.onerror=()=>ws.close();
      ws.onclose=()=>{if(stop)return;setStatus(navigator.onLine?'reconnecting':'offline');failures++;retry.current=setTimeout(async()=>{
        // Re-fetch volatile state but keep the exact ball cursor for WebSocket replay.
        await Promise.allSettled([api(MATCH+'/leaderboard').then(d=>setLeaderboard(d.leaderboard)),api(MATCH+'/chat').then(d=>{chatSeen.current=new Set(d.messages.map(x=>x.id));setChat(d.messages)}),api(MATCH+'/summaries').then(d=>setSummaries(d.summaries))]);refreshPredictions();connect()
      },Math.min(8000,700*Math.pow(1.5,failures)))};
    }
    async function boot(){try{await hydrate();if(!stop)connect()}catch(e){setError('Unable to load live data. Reconnecting automatically…');setStatus(cached?'offline':'reconnecting');if(!stop)retry.current=setTimeout(boot,2500)}}
    boot();
    return()=>{stop=true;activeRef.current=false;clearTimeout(retry.current);wsRef.current?.close()};
  },[]);
  useEffect(()=>{if(chatEnd.current&&chat.length)chatEnd.current.scrollTop=chatEnd.current.scrollHeight},[chat.length]);
  const score=match?.score,t=score?.predictionTarget;
  const prevTarget=useRef('');
  useEffect(()=>{const id=t?t.innings+':'+t.over:'';if(id!==prevTarget.current){prevTarget.current=id;setBucket('');setPredictionMsg('')}},[t?.innings,t?.over]);
  const myPrediction=predictions.find(p=>p.innings===t?.innings&&p.over===t?.over),myPoints=leaderboard.find(r=>r.userId===auth?.user?.id)?.points||0;
  async function predict(){if(!auth){setAuthOpen(true);return}if(!t||!bucket)return;setPredBusy(true);setPredictionMsg('');try{const result=await api(MATCH+'/predictions',{method:'POST',token:auth.token,body:{...t,bucket}});setPredictions(p=>[result.prediction,...p]);setPredictionMsg('Prediction locked in!')}catch(e){setPredictionMsg(e.message)}finally{setPredBusy(false)}}
  async function sendChat(e){e.preventDefault();if(!auth){setAuthOpen(true);return}if(!chatText.trim())return;setChatBusy(true);setChatError('');try{await api(MATCH+'/chat',{method:'POST',body:{text:chatText},token:auth.token});setChatText('')}catch(e){setChatError(e.message)}finally{setChatBusy(false)}}
  async function ask(q){q=q.trim();if(!q||askBusy)return;setQuestion('');setAskBusy(true);setAnswers(a=>[...a,{q,a:null}]);try{const d=await api(MATCH+'/ask',{method:'POST',body:{question:q}});setAnswers(a=>a.map((x,i)=>i===a.length-1?{...x,a:d.answer,seq:d.asOfSeq}:x))}catch(e){setAnswers(a=>a.map((x,i)=>i===a.length-1?{...x,a:e.message,error:true}:x))}finally{setAskBusy(false)}}
  async function enableNotifications(){if(!('Notification'in window)){alert('Notifications are not supported in this browser.');return}setNotify(await Notification.requestPermission()==='granted')}
  async function simulate(){try{await api(MATCH+'/simulate',{method:'POST',token:auth.token})}catch(e){setError(e.message)}}
  function go(id){document.getElementById(id)?.scrollIntoView({behavior:'smooth',block:'start'})}
  const team=score?.team||'IND',opp=score?.opposition||'AUS',batters=Object.entries(score?.batters||{}).sort((a,b)=>b[1].runs-a[1].runs),overBalls=score?.currentOver?.length?score.currentOver:score?.lastOver||[];
  return <><header className="topbar"><div className="topInner"><a className="brand" href="/" aria-label="Krikbuzz Live home"><span className="brandMark">K</span><span>krikbuzz<span className="brandLive">live</span></span></a><nav aria-label="Main navigation"><button className="navActive" onClick={()=>go('match')}>Match centre</button><button onClick={()=>go('predictions')}>Predictions</button><button onClick={()=>go('leaderboard')}>Leaderboard</button></nav><div className="topActions"><span className={'connection '+status}><i></i>{status==='live'?'Connected':status==='offline'?'Offline':'Reconnecting'}</span><button className={'notification '+(notify?'enabled':'')} onClick={enableNotifications} aria-label="Enable wicket notifications" title="Wicket notifications">{notify?'🔔':'♧'}</button>{auth?<button className="account" onClick={()=>{setAuth(null);setPredictions([]);localStorage.removeItem('krikbuzz-auth')}} title="Sign out"><span className="avatar">{initials(auth.user.name)}</span><span className="accountName">{auth.user.name.split(' ')[0]}</span><span className="signOut">Sign out</span></button>:<button className="signButton" onClick={()=>setAuthOpen(true)}>Sign in</button>}</div></div></header>
  <main id="match" className="main"><div className="intro"><div><div className="eyebrow"><span className="liveTag"><i></i> LIVE DEMO</span><span className="introDivider"></span> T5 EXHIBITION SERIES</div><h1>Match centre</h1><p>India vs Australia · Simulated exhibition</p></div><div className="demoNotice"><span>◉</span> Simulated match · New ball every 2.5s</div></div>
  {error&&<div role="status" className="banner">{error}</div>}
  {status!=='live'&&match&&<div role="status" className="banner">Showing the most recently saved score. Live updates will resume automatically.</div>}
  <div className="layout"><div className="leftColumn">
    <section className="scoreCard" aria-label="Live scoreboard"><div className="scoreTop"><div><span className="matchMeta">EXHIBITION · MATCH 01</span><h2>India <span>vs</span> Australia</h2></div><span className={'matchPill '+(status==='live'?'':'notLive')}><i></i>{status==='live'?'LIVE NOW':status==='offline'?'OFFLINE':'SYNCING'}</span></div>
    {score?<><div className="scoreTeams"><div className="team batting"><div className="teamLabel"><div className="flag">{flag(team)}</div><div><strong>{score.teamName}</strong><small>{team} · BATTING</small></div></div><div className="bigScore"><span>{score.runs}</span><span className="wickets">/{score.wickets}</span></div><div className="overText">{score.overs} <span>/ {score.maxOvers} overs</span></div></div><div className="vsLine"><span>VS</span></div><div className="team bowling"><div className="teamLabel"><div className="flag">{flag(opp)}</div><div><strong>{score.oppositionName}</strong><small>{opp} · {score.finished?'NEXT UP':'FIELDING'}</small></div></div><div className="awaitScore">{score.completedInnings?.at(-1)?.team===opp?score.completedInnings.at(-1).runs+'/'+score.completedInnings.at(-1).wickets:'—'}</div><div className="overText">{score.completedInnings?.at(-1)?.team===opp?'Previous innings':'Yet to bat'}</div></div></div><div className="scoreStats"><div><span>RUN RATE</span><strong>{score.runRate.toFixed(2)}</strong></div><div><span>INNINGS</span><strong>{score.innings}</strong></div><div><span>LEGAL BALLS</span><strong>{score.legalBalls}<small> / {score.maxOvers*6}</small></strong></div><div><span>DEMO ROUND</span><strong>{score.cycle}</strong></div></div>
    <div className="progress"><div style={{width:Math.min(100,score.legalBalls/(score.maxOvers*6)*100)+'%'}}/></div><div className="scoreBottom"><span> {score.finished?'Innings complete · next innings coming up':`${score.maxOvers*6-score.legalBalls} legal balls remaining`}</span><span>Delivery #{match.seq}</span></div></>:<div className="scoreLoading">Connecting to the live scoreboard…</div>}</section>
    <section className="panel overPanel"><div className="overHeader"><div><h2>{score?.currentOver?.length?'This over':'Last completed over'}</h2><p>{score?.currentOver?.length?'Live delivery tracker':'Ball-by-ball breakdown'}</p></div><span className="overRuns">{overBalls.reduce((a,b)=>a+b.runs,0)} runs</span></div><div className="overTrack">{overBalls.length?overBalls.map(b=><Dot key={b.seq} label={b.label} large/>):<span className="muted">Waiting for the first delivery…</span> }{Array.from({length:Math.max(0,6-overBalls.filter(b=>b.legal).length)},(_,i)=><span className="ball placeholder" key={'p'+i}>·</span>)}</div><div className="legend"><span><i className="key wicket"></i> Wicket</span><span><i className="key four"></i> Four / six</span><span><i className="key extra"></i> Extra</span><span><i className="key zero"></i> Dot ball</span></div></section>
    <section className="panel feedPanel"><div className="tabs" role="tablist" aria-label="Match details" onKeyDown={e=>{const ids=['commentary','scorecard','summary'];let index=ids.indexOf(tab);if(e.key==='ArrowRight')index=(index+1)%3;else if(e.key==='ArrowLeft')index=(index+2)%3;else if(e.key==='Home')index=0;else if(e.key==='End')index=2;else return;e.preventDefault();setTab(ids[index]);document.getElementById('tab-'+ids[index])?.focus()}}>{[['commentary','Live commentary'],['scorecard','Scorecard'],['summary','Innings highlights']].map(([id,label])=><button key={id} role="tab" id={'tab-'+id} tabIndex={tab===id?0:-1} aria-selected={tab===id} aria-controls={'view-'+id} className={tab===id?'active':''} onClick={()=>setTab(id)}>{label}</button>)}</div>
    {tab==='commentary'&&<div id="view-commentary" role="tabpanel" aria-labelledby="tab-commentary"><div className="feedHeader"><div><h2>Ball-by-ball feed</h2><p>Latest deliveries first</p></div><span className="tinyLive"><i/> {status==='live'?'Updating live':'Saved feed'}</span></div>{balls.length===0?<div className="empty">Waiting for the first ball…</div>:<div className="feed">{[...balls].reverse().slice(0,35).map((b,i)=><article className={'feedItem '+(i===0?'latest':'')} key={b.seq}><div className="ballTime"><strong>{b.over-1}.{b.ballInOver}</strong><small>{b.team} · I{b.innings}</small></div><Dot label={ballLabel(b)}/><div className="feedText"><strong>{b.bowler} to {b.batter}</strong><p>{b.commentary}</p><small>{b.commentarySource==='ai'?'✦ AI-assisted · ':''}{time(b.createdAt)}</small></div><div className="ballScore"><strong>{b.score.runs}/{b.score.wickets}</strong><small>Score</small></div></article>)}</div>}</div>}
    {tab==='scorecard'&&<div id="view-scorecard" role="tabpanel" aria-labelledby="tab-scorecard" className="scorecardTab"><div className="feedHeader"><div><h2>{score?.teamName||'Current innings'} batting</h2><p>Innings {score?.innings||'—'}</p></div></div>{batters.length?<div className="tableWrap"><table><thead><tr><th>Batter</th><th>R</th><th>B</th><th>4s</th><th>6s</th><th>SR</th></tr></thead><tbody>{batters.map(([name,p])=><tr key={name}><td>{name}{name===score?.striker?' *':''}<small>{p.out?'Out':'Not out'}</small></td><td><strong>{p.runs}</strong></td><td>{p.balls}</td><td>{p.fours}</td><td>{p.sixes}</td><td>{p.balls?(p.runs*100/p.balls).toFixed(1):'—'}</td></tr>)}</tbody></table></div>:<p className="empty">No batting statistics yet.</p>}<div className="previousInnings"><h3>Previous innings</h3>{score?.completedInnings?.length?score.completedInnings.slice().reverse().map(i=><div key={i.innings}><span>{flag(i.team)} {i.team} · Innings {i.innings}</span><strong>{i.runs}/{i.wickets} ({i.overs})</strong></div>):<p className="muted">No completed innings yet.</p>}</div></div>}
    {tab==='summary'&&<div id="view-summary" role="tabpanel" aria-labelledby="tab-summary"><div className="feedHeader"><div><h2>Innings highlights</h2><p>Three grounded highlights after each innings</p></div></div>{summaries.length?summaries.map(s=><article className="summary" key={s.innings}><h3>Innings {s.innings}</h3><ul>{s.highlights.map((h,i)=><li key={i}>{h}</li>)}</ul></article>):<p className="empty">Highlights will appear when the first innings ends.</p>}</div>}</section>
  </div><aside className="rightColumn">
    <Panel id="predictions" icon="◎" title="Predict the over" kicker="Put your cricket instincts to the test" extra={<span className="pointsPill">★ {myPoints} pts</span>}><div className="panelBody"><div className="targetRow"><span>UP NEXT</span><strong>{t?'Innings '+t.innings+' · Over '+t.over:'Calculating…'}</strong></div><p className="question">How many runs will be scored?</p><div className="bucketGrid">{bucketLabels.map(([b,label])=><button key={b} disabled={!!myPrediction||!t||predBusy} aria-pressed={(myPrediction?.bucket||bucket)===b} className={'bucket '+((myPrediction?.bucket||bucket)===b?'selected':'')} onClick={()=>setBucket(b)}><strong>{b}</strong><span>{label}</span></button>)}</div><button className="primary full" disabled={!!myPrediction||(!bucket&&!!auth)||!t||predBusy} onClick={predict}>{myPrediction?'✓ Prediction locked':predBusy?'Submitting…':auth?'Lock prediction':'Sign in to predict'}</button>{predictionMsg&&<p className={predictionMsg.startsWith('Prediction locked')?'success':'error'} role="status">{predictionMsg}</p>}<div className="pointsInfo"><span><b>+10</b> Correct bucket</span><span><b>+3</b> Adjacent bucket</span></div>{predictions.some(p=>p.points!==null)&&<div className="recentPrediction">Last result: <strong>{predictions.find(p=>p.points!==null)?.points} points</strong></div>}</div></Panel>
    <Panel id="ask" icon="✦" title="Ask the match" kicker="Answers grounded in live match data" extra={<span className="aiPill">{match?.aiEnabled?'AI ON':'DATA MODE'}</span>}><div className="panelBody"><div className="askIntro"><span className="sparkle">✦</span><p>Ask anything about this simulated match. I'll only answer from recorded statistics.</p></div>{answers.length>0&&<div className="answerList" aria-live="polite">{answers.slice(-4).map((m,i)=><div key={i}><div className="asked">{m.q}</div><div className={'answer '+(m.error?'error':'')}>{m.a||'Checking the scorecard…'}{m.seq&&<small>Verified through ball #{m.seq}</small>}</div></div>)}</div>}<div className="suggestions">{['Who is the top scorer?','What is the run rate?','What happened last ball?'].map(q=><button key={q} disabled={askBusy} onClick={()=>ask(q)}>{q}</button>)}</div><form className="sendForm" onSubmit={e=>{e.preventDefault();ask(question)}}><input aria-label="Ask a match question" placeholder="Ask a match question…" value={question} onChange={e=>setQuestion(e.target.value)} maxLength={500}/><button aria-label="Send question" disabled={!question.trim()||askBusy} type="submit">↑</button></form></div></Panel>
    <Panel id="leaderboard" icon="♜" title="Leaderboard" kicker="Top prediction-ranked fans" extra={<span className="subtleBadge">LIVE</span>}><div className="leaderboard">{leaderboard.length?leaderboard.slice(0,8).map(r=><div className={'rankRow '+(r.userId===auth?.user?.id?'me':'')} key={r.userId}><span className={'rank rank'+r.rank}>{r.rank}</span><span className="avatar">{initials(r.name)}</span><div className="rankName"><strong>{r.name}{r.userId===auth?.user?.id?' (you)':''}</strong><small>{r.correct} correct · {r.predictions} predictions</small></div><strong className="rankPoints">{r.points}<small> pts</small></strong></div>):<div className="empty compact">No prediction scores yet. Be the first to predict!</div>}</div></Panel>
    <Panel id="chat" icon="◌" title="Fan chat" kicker="The stands, wherever you are" extra={<span className="subtleBadge">{match?.aiEnabled?'AI MODERATED':'MODERATED'}</span>}><div className="panelBody"><div className="chatMessages" ref={chatEnd} aria-live="polite" aria-label="Fan messages">{chat.length?chat.map(m=><div key={m.id} className="chatMessage"><span className="avatar">{initials(m.name)}</span><div><div className="messageName"><strong>{m.name}</strong><small>{time(m.createdAt)}</small></div><p>{m.text}</p></div></div>):<p className="muted">No messages yet. Start the conversation!</p>}</div>{chatError&&<p className="error" role="alert">{chatError}</p>}<form className="sendForm" onSubmit={sendChat}><input aria-label="Chat message" value={chatText} onChange={e=>setChatText(e.target.value)} placeholder={auth?'Write a message…':'Sign in to join the chat'} maxLength={300}/><button aria-label="Send chat message" type="submit" disabled={chatBusy||(!chatText.trim()&&!!auth)}>↑</button></form>{!auth&&<button className="textButton" onClick={()=>setAuthOpen(true)}>Sign in to chat</button>}</div></Panel>
    {auth?.user?.role==='admin'&&<Panel icon="⚙" title="Admin controls"><div className="panelBody"><button className="primary full" onClick={simulate}>Simulate a delivery</button></div></Panel>}
  </aside></div><footer><span className="footerBrand">krikbuzz live</span><span>Demo scores are simulated. Not an official match feed.</span></footer></main>
  <nav className="mobileNav" aria-label="Mobile navigation"><button onClick={()=>go('match')}><span>◉</span>Match</button><button onClick={()=>go('predictions')}><span>◎</span>Predict</button><button onClick={()=>go('ask')}><span>✦</span>Ask AI</button><button onClick={()=>go('chat')}><span>◌</span>Chat</button></nav>
  {authOpen&&<AuthModal onClose={()=>setAuthOpen(false)} onAuth={a=>{setAuth(a);save('krikbuzz-auth',a)}}/>}</>
}
createRoot(document.getElementById('root')).render(<App/>);
if('serviceWorker' in navigator)window.addEventListener('load',()=>navigator.serviceWorker.register('/sw.js').catch(()=>{}));
