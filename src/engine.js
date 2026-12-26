export const COLORS = ['Red','Green','Yellow','Blue'];
export const COLOR_HEX = {Red:'#e74c3c',Green:'#2ecc71',Yellow:'#f1c40f',Blue:'#3498db'};
export const START = { Red:0, Green:13, Yellow:26, Blue:39 };
export const SAFE = new Set([0,8,13,21,26,34,39,47]);
export const HOME_BASE = { Red:100, Green:110, Yellow:120, Blue:130 };

export function createGame(players){
  const tokens = {};
  for(const p of players){ tokens[p.id] = Array(4).fill(-1); }
  return { players, tokens, current: players[0].id, phase:'roll', dice:[], moves:[], winner:null, extraRoll:false };
}

export function rollDie(){ return 1+Math.floor(Math.random()*6); }

// Dice state machine: returns array of rolls for the turn
export class DiceMachine {
  constructor(){ this.seq=[]; this.rolls=[]; this.voided=false; this.done=false; }
  roll(v){
    if(this.voided){
      if(v===6){ this.voided=false; this.seq=[6]; this.rolls=[6]; this.done=false; return {voided:false,done:false,rolls:[...this.rolls]}; }
      this.seq=[]; this.rolls=[v]; this.done=true; return {voided:false,done:true,rolls:[...this.rolls]};
    }
    this.seq.push(v);
    if(v===6){
      const last3 = this.seq.slice(-3);
      if(last3.length===3 && last3.every(x=>x===6)){
        this.voided=true; this.seq=[]; this.rolls=[]; return {voided:true,done:false,rolls:[]};
      }
      this.rolls.push(6); this.done=false; return {voided:false,done:false,rolls:[...this.rolls]};
    }
    this.rolls.push(v); this.done=true; return {voided:false,done:true,rolls:[...this.rolls]};
  }
  canContinue(){ return !this.done && !this.voided; }
}

export function legalMoves(game, pid, die){
  const p = game.players.find(x=>x.id===pid);
  const color = p.color;
  const start = START[color];
  const base = HOME_BASE[color];
  const toks = game.tokens[pid];
  const res = [];
  for(let i=0;i<4;i++){
    const pos = toks[i];
    if(pos===-1){
      if(die===6){
        if(!toks.includes(start)) res.push({token:i, from:-1, to:start, capture:canCapture(game,pid,start), home:false});
      }
    } else if(pos>=0 && pos<52){
      const off = (pos - start + 52)%52;
      const newOff = off + die;
      if(newOff < 52){
        const to = (start+newOff)%52;
        if(toks.includes(to)) continue;
        res.push({token:i, from:pos, to, capture: canCapture(game,pid,to) && !SAFE.has(to), home:false});
      } else if(newOff === 52){
        const to = base+1;
        if(!toks.includes(to)) res.push({token:i, from:pos, to, capture:false, home:false});
      } else if(newOff > 52 && newOff <= 57){
        const idx = newOff-51; // 2..6? adjust
        const to = base + (newOff-51);
        if(to <= base+6 && !toks.includes(to)) res.push({token:i, from:pos, to, capture:false, home: to===base+6});
      }
    } else if(pos>=base && pos<=base+6){
      const off = pos - base;
      const newOff = off + die;
      if(newOff <= 6){
        const to = base + newOff;
        if(!toks.includes(to)) res.push({token:i, from:pos, to, capture:false, home: newOff===6});
      }
    }
  }
  return res;
}
function canCapture(game,pid,to){
  for(const [oid,toks] of Object.entries(game.tokens)){
    if(oid===pid) continue;
    if(toks.includes(to)) return true;
  }
  return false;
}

export function applyMove(game, pid, move){
  const toks = game.tokens[pid];
  let captured=false, home=move.home;
  for(const [oid,toks2] of Object.entries(game.tokens)){
    if(oid===pid) continue;
    const i = toks2.indexOf(move.to);
    if(i>=0 && !SAFE.has(move.to)){ toks2[i]=-1; captured=true; }
  }
  toks[move.token] = move.to;
  // win check
  const allHome = toks.every(t=> t===HOME_BASE[game.players.find(p=>p.id===pid).color]+6);
  if(allHome) game.winner = pid;
  return {captured, home};
}

export function nextPlayer(game){
  const order = game.players.map(p=>p.id);
  const idx = order.indexOf(game.current);
  game.current = order[(idx+1)%order.length];
}
