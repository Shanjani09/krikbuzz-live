export const TEAMS=[{code:'IND',name:'India',color:'#5279ff',bowlers:['Jasprit Bumrah','Mohammed Siraj','Hardik Pandya','Kuldeep Yadav','Axar Patel'],players:['Rohit Sharma','Shubman Gill','Virat Kohli','Suryakumar Yadav','Hardik Pandya','Ravindra Jadeja','KL Rahul','Axar Patel','Kuldeep Yadav','Jasprit Bumrah','Mohammed Siraj']},{code:'AUS',name:'Australia',color:'#eab543',bowlers:['Mitchell Starc','Josh Hazlewood','Pat Cummins','Adam Zampa','Glenn Maxwell'],players:['David Warner','Travis Head','Mitchell Marsh','Glenn Maxwell','Marcus Stoinis','Tim David','Matthew Wade','Pat Cummins','Mitchell Starc','Adam Zampa','Josh Hazlewood']}];
export const LIMIT=5;
export const BUCKETS=['0-5','6-10','11+'];
export const bucketFor=n=>n<=5?'0-5':n<=10?'6-10':'11+';
export const predictionPoints=(predicted,actual)=>{const d=Math.abs(BUCKETS.indexOf(predicted)-BUCKETS.indexOf(actual));return d===0?10:d===1?3:0};
export const overs=n=>Math.floor(n/6)+'.'+n%6;
export const runRate=(r,b)=>b?+(r*6/b).toFixed(2):0;
export const initialState=(innings=1)=>({innings,cycle:Math.ceil(innings/2),teamIndex:(innings-1)%2,runs:0,wickets:0,legalBalls:0,deliveries:0,overRuns:0,overDeliveries:0,striker:0,nonStriker:1,nextBatter:2,batters:{},lastOver:[],currentOver:[],completedInnings:[],finished:false});
export function advanceInnings(old){
  const next=initialState(old.innings+1);
  next.completedInnings=[...old.completedInnings,{innings:old.innings,team:TEAMS[old.teamIndex].code,runs:old.runs,wickets:old.wickets,overs:overs(old.legalBalls),top:Object.entries(old.batters).sort((a,b)=>b[1].runs-a[1].runs)[0]||null}].slice(-4);
  return next;
}
export function target(s){
  if(s.finished)return {innings:s.innings+1,over:1};
  if(s.overDeliveries&&Math.floor(s.legalBalls/6)+2>LIMIT)return {innings:s.innings+1,over:1};
  return {innings:s.innings,over:Math.floor(s.legalBalls/6)+(s.overDeliveries?2:1)};
}
export function scoreboard(s) {
  const team=TEAMS[s.teamIndex]; const opposition=TEAMS[1-s.teamIndex];
  return {innings:s.innings,cycle:s.cycle,team:team.code,teamName:team.name,opposition:opposition.code,oppositionName:opposition.name,runs:s.runs,wickets:s.wickets,overs:overs(s.legalBalls),legalBalls:s.legalBalls,totalDeliveries:s.deliveries,runRate:runRate(s.runs,s.legalBalls),maxOvers:LIMIT,currentOver:s.currentOver,lastOver:s.lastOver,finished:s.finished,striker:team.players[s.striker]||null,nonStriker:team.players[s.nonStriker]||null,batters:s.batters,completedInnings:s.completedInnings,predictionTarget:target(s)};
}
export function randomDelivery(random=Math.random) {
  const n=random();
  if(n<.055)return {runs:1,extras:1,extraType:'wide',legal:false,wicket:false};
  if(n<.075)return {runs:1,extras:1,extraType:'no-ball',legal:false,wicket:false};
  if(n<.14)return {runs:0,extras:0,legal:true,wicket:true};
  const r=n<.36?0:n<.72?1:n<.82?2:n<.85?3:n<.96?4:6;
  return {runs:r,extras:0,legal:true,wicket:false};
}
export function commentaryOptions(b) {
  const name=b.batter;
  if(b.wicket)return [`WICKET! ${name} is dismissed.`,`${name} is out! A wicket falls.`,`A breakthrough! ${name} has to go.`];
  if(b.extraType==='wide')return ['Wide called. An extra run to the batting side.','The umpire signals a wide.','A wide delivery adds an extra.'];
  if(b.extraType==='no-ball')return ['No-ball called. An extra run is added.','The umpire signals a no-ball.','An illegal delivery adds an extra run.'];
  if(b.runs===6)return [`SIX! ${name} clears the boundary.`,`${name} hits it for six!`,`Maximum! Six runs for ${name}.`];
  if(b.runs===4)return [`FOUR! ${name} finds the boundary.`,`A boundary for ${name}!`,`${name} scores four runs.`];
  if(b.runs===0)return [`Dot ball. No run for ${name}.`,`${name} is kept scoreless on this delivery.`,'No run on that ball.'];
  return [`${name} adds ${b.runs} run${b.runs===1?'':'s'}.`,`${b.runs} run${b.runs===1?'':'s'} taken by ${name}.`,`The score moves on by ${b.runs}.`];
}
export function applyBall(previous,delivery,seq,now=Date.now()){
  let s=structuredClone(previous.finished?advanceInnings(previous):previous);
  const over=Math.floor(s.legalBalls/6)+1;
  const team=TEAMS[s.teamIndex], batter=team.players[s.striker], bowler=TEAMS[1-s.teamIndex].bowlers[(over-1)%5];
  const ball={type:'ball',matchId:'demo',seq,innings:s.innings,cycle:s.cycle,over,ballInOver:s.legalBalls%6+1,batter,bowler,team:team.code,runs:delivery.runs,batterRuns:delivery.runs-delivery.extras,extras:delivery.extras,extraType:delivery.extraType||null,legal:delivery.legal,wicket:delivery.wicket,createdAt:now};
  s.runs+=ball.runs;s.wickets+=Number(ball.wicket);s.deliveries++;s.overDeliveries++;s.overRuns+=ball.runs;
  s.batters[batter]??={runs:0,balls:0,fours:0,sixes:0,out:false};
  const nonStrikerName=team.players[s.nonStriker];
  if(nonStrikerName)s.batters[nonStrikerName]??={runs:0,balls:0,fours:0,sixes:0,out:false};
  const p=s.batters[batter];p.runs+=ball.batterRuns;p.balls+=Number(ball.legal);p.fours+=Number(ball.batterRuns===4);p.sixes+=Number(ball.batterRuns===6);p.out=ball.wicket||p.out;
  if(ball.legal)s.legalBalls++;
  if(ball.wicket&&s.wickets<10)s.striker=s.nextBatter++;
  else if(ball.batterRuns%2===1)[s.striker,s.nonStriker]=[s.nonStriker,s.striker];
  const label=ball.wicket?'W':ball.extraType==='wide'?'Wd':ball.extraType==='no-ball'?'Nb':String(ball.runs);
  s.currentOver.push({seq,label,runs:ball.runs,legal:ball.legal,wicket:ball.wicket});
  const overComplete=ball.legal&&s.legalBalls%6===0;
  const inningsComplete=s.legalBalls>=LIMIT*6||s.wickets>=10;
  if(overComplete){
    ball.overComplete=true;ball.overRuns=s.overRuns;ball.actualBucket=bucketFor(s.overRuns);
    s.lastOver=s.currentOver;s.currentOver=[];s.overRuns=0;s.overDeliveries=0;
    [s.striker,s.nonStriker]=[s.nonStriker,s.striker];
  }
  if(inningsComplete){s.finished=true;ball.inningsComplete=true;}
  else if(team.players[s.striker])s.batters[team.players[s.striker]]??={runs:0,balls:0,fours:0,sixes:0,out:false};
  ball.score=scoreboard(s);ball.commentary=commentaryOptions(ball)[0];ball.commentarySource='verified';
  return {ball,state:s};
}
