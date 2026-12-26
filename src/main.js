import { supabase } from './supabase.js';
import * as E from './engine.js';
import './style.css';

const lobby = document.getElementById('lobby');
const game = document.getElementById('game');
const canvas = document.getElementById('board');
const ctx = canvas.getContext('2d');
const controls = document.getElementById('controls');

let state = null;
let players = [];
let mode='local';
let myId = null;
let roomCode = null;
let diceMachine = null;
let pendingRolls = [];
let currentDieIndex = 0;

function renderLobby(){
  lobby.innerHTML = `<h2>Ludo</h2>
  <button id="local">Local Hot-seat (2 players)</button>
  <button id="create">Create Online Room</button>
  <input id="code" placeholder="Room code" />
  <button id="join">Join</button>
  <div id="status"></div>`;
  document.getElementById('local').onclick=startLocal;
  document.getElementById('create').onclick=createRoom;
  document.getElementById('join').onclick=joinRoom;
}

function startLocal(){
  players=[{id:'p0',name:'Red',color:'Red'},{id:'p1',name:'Green',color:'Green'}];
  state=E.createGame(players); myId='p0'; mode='local';
  lobby.classList.add('hidden'); game.classList.remove('hidden'); render();
}

async function createRoom(){
  if(!supabase){ alert('Supabase not configured'); return; }
  const code = Math.random().toString(36).slice(2,8).toUpperCase();
  const {data:room,error}=await supabase.from('rooms').insert({id:code,status:'lobby',host_id:null}).select().single();
  if(error){ alert(error.message); return; }
  roomCode=code;
  const {data:p}=await supabase.from('players').insert({room_id:code,name:'Host',color:'Red',is_ready:true}).select().single();
  myId=p.id; await supabase.from('rooms').update({host_id:myId}).eq('id',code);
  localStorage.setItem('ludo_player',myId); localStorage.setItem('ludo_room',code);
  enterRoom(code);
}

async function joinRoom(){
  if(!supabase){ alert('Supabase not configured'); return; }
  const code = document.getElementById('code').value.trim().toUpperCase();
  if(!code) return;
  const {data:room}=await supabase.from('rooms').select().eq('id',code).single();
  if(!room){ alert('Room not found'); return; }
  const {data:players}=await supabase.from('players').select().eq('room_id',code);
  const used = players.map(p=>p.color);
  const avail = E.COLORS.filter(c=>!used.includes(c));
  if(!avail.length){ alert('Full'); return; }
  const name = prompt('Name?')||'Player';
  const {data:p}=await supabase.from('players').insert({room_id:code,name,color:avail[0],is_ready:false}).select().single();
  myId=p.id; roomCode=code;
  localStorage.setItem('ludo_player',myId); localStorage.setItem('ludo_room',code);
  enterRoom(code);
}

async function enterRoom(code){
  lobby.classList.add('hidden'); game.classList.remove('hidden');
  await refreshRoom(code);
  subscribe(code);
}

async function refreshRoom(code){
  const {data:ps}=await supabase.from('players').select().eq('room_id',code);
  players=ps;
  const {data:gs}=await supabase.from('game_state').select().eq('room_id',code).maybeSingle();
  if(gs){ state={players, tokens:gs.tokens, current:gs.current_turn, phase:gs.phase, dice:gs.dice, winner:gs.winner}; }
  render();
}

function subscribe(code){
  supabase.channel('room:'+code)
    .on('postgres_changes',{event:'*',schema:'public',table:'game_state',filter:`room_id=eq.${code}`},()=>refreshRoom(code))
    .on('postgres_changes',{event:'*',schema:'public',table:'players',filter:`room_id=eq.${code}`},()=>refreshRoom(code))
    .subscribe();
}

function render(){
  ctx.clearRect(0,0,canvas.width,canvas.height);
  ctx.fillStyle='#222'; ctx.fillRect(0,0,canvas.width,canvas.height);
  ctx.fillStyle='#fff'; ctx.font='14px sans';
  if(!state){ ctx.fillText('Lobby: waiting for host to start',20,40); renderControls(); return; }
  let y=40;
  for(const p of players){
    ctx.fillStyle=E.COLOR_HEX[p.color]; ctx.fillText(`${p.name} (${p.color})`,20,y); y+=20;
    const toks=state.tokens[p.id]||[];
    ctx.fillStyle='#aaa'; ctx.fillText('tokens: '+toks.join(','),20,y); y+=20;
  }
  ctx.fillStyle='#fff'; ctx.fillText('Turn: '+(players.find(p=>p.id===state.current)?.name||'?'),20,y+10);
  ctx.fillText('Phase: '+state.phase,20,y+30);
  renderControls();
}

function renderControls(){
  if(!state){
    // lobby controls
    controls.innerHTML = `<p>Room: ${roomCode||''}</p><button id="ready">Ready</button><button id="start">Start (host)</button>`;
    document.getElementById('ready')?.addEventListener('click', async ()=>{
      await supabase.from('players').update({is_ready:true}).eq('id',myId);
    });
    document.getElementById('start')?.addEventListener('click', startGame);
    return;
  }
  controls.innerHTML = `<button id="roll">Roll</button>`;
  document.getElementById('roll').onclick = doRoll;
}

async function startGame(){
  if(!supabase) return;
  const {data:ps}=await supabase.from('players').select().eq('room_id',roomCode);
  const ready = ps.filter(p=>p.is_ready);
  if(ready.length<2){ alert('Need >=2 ready'); return; }
  const sorted = [...ready].sort((a,b)=>E.COLORS.indexOf(a.color)-E.COLORS.indexOf(b.color));
  const gamePlayers = sorted.map((p,i)=>({id:p.id,name:p.name,color:p.color}));
  const g = E.createGame(gamePlayers);
  await supabase.from('game_state').upsert({room_id:roomCode,current_turn:g.current,phase:g.phase,dice:[],tokens:g.tokens,winner:null});
  await supabase.from('rooms').update({status:'playing'}).eq('id',roomCode);
}

async function doRoll(){
  if(!state || state.current!==myId) return;
  const v=E.rollDie();
  if(!diceMachine){ diceMachine=new E.DiceMachine(); pendingRolls=[]; currentDieIndex=0; }
  const r = diceMachine.roll(v);
  if(r.voided){ diceMachine=new E.DiceMachine(); render(); return; }
  pendingRolls = r.rolls;
  // apply first die if possible
  await applyNextDie();
}

async function applyNextDie(){
  if(currentDieIndex >= pendingRolls.length){ 
    // turn end
    diceMachine=null; pendingRolls=[]; currentDieIndex=0;
    E.nextPlayer(state);
    await persist(); return;
  }
  const die = pendingRolls[currentDieIndex];
  const moves = E.legalMoves(state, state.current, die);
  if(!moves.length){ currentDieIndex++; await applyNextDie(); return; }
  // auto first legal move for simplicity
  const m = moves[0];
  const {captured,home} = E.applyMove(state, state.current, m);
  currentDieIndex++;
  // extra roll handling: if captured/home/six grants extra roll (push 6? simplified: add an extra roll die later) — skip for now
  await persist();
  render();
  // if more pending, continue
  if(currentDieIndex < pendingRolls.length) setTimeout(applyNextDie,300);
  else { diceMachine=null; pendingRolls=[]; currentDieIndex=0; E.nextPlayer(state); await persist(); render(); }
}

async function persist(){
  if(!supabase || !roomCode) return;
  await supabase.from('game_state').update({current_turn:state.current,phase:state.phase,dice:state.dice||[],tokens:state.tokens,winner:state.winner,updated_at:new Date().toISOString()}).eq('room_id',roomCode);
}

renderLobby();
