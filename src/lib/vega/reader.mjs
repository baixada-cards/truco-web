// Input to a lookup is only the acting player's observation.
// 13..25 retain our concealed strength. 26 means an opponent's concealed card.
const labels = Array.from({length:13}, (_, i) => 'up:'+i)
  .concat(Array.from({length:13}, (_, i) => 'down:'+i), ['down','raise','call','fold']);
const codes = new Map(labels.map((name, i) => [name, i]));

export function handCode(cards) {
  if (cards.length !== 3 || !cards.every(r => Number.isInteger(r) && r >= 0 && r <= 12))
    throw Error('invalid initial strengths');
  const [a,b,c] = [...cards].sort((x,y) => x-y);
  if ((a===b && b>=9) || (b===c && c>=9)) throw Error('duplicate manilha');
  return a + 16*b + 256*c;
}

const unit=100000000000000n, marker=1n<<63n
const mainMagic=0x33414756, lateMagic=0x334c4756

function header(buffer,magic,seat,cards,score,{tc,strategy}) {
  const a=new Uint32Array(buffer)
  const hash=new Uint8Array(buffer,20,32)
  if(a[0]!==magic || (seat!==0 && seat!==1) || a[1]!==seat || a[2]!==handCode(cards) ||
     a[4]!== (score[0]|score[1]<<8|tc<<16) ||
     Array.from(hash,x=>x.toString(16).padStart(2,'0')).join('')!==strategy)
    throw Error('invalid format 3 identity')
  return a
}

// Lab opening subsets concatenate self-delimiting main pages.
export function pageSize(words,format) {
  const rows=words[3]
  const base=(format===3?14:5)+3*rows
  const actions=words[base-1]
  return format===3 ? 56+20*(rows+actions) : 4*(base+2*actions+rows)
}

function value(v,reach) {
  if(v===-1) return null
  if(!(v>=0 && v<=1) || !reach) throw Error('invalid action value')
  return v
}

function menu(actions,total,ownZero,reach) {
  if(!Number.isFinite(reach) || reach<0) throw Error('invalid reach')
  return {actions,total,ownZero,opponentZero:reach===0,reach,own:ownZero?0:Number(total)/Number(unit)}
}

export class Page {
  constructor(buffer, seat, cards, score, binding) {
    this.cards = [...cards]
    this.seat = seat
    this.caps = score.map(points=>[1,3,6,9,12].findIndex(n=>points+n>=12))
    this.start = binding ? 13 : 4
    if(binding) {
      this.binding={...binding}
      this.score=[...score]
      this.words=header(buffer,mainMagic,seat,cards,score,binding)
      this.count=this.words[3]
      this.base=14+3*this.count
      this.view=new DataView(buffer)
      this.actionCount=this.words[this.base-1]
      if(!this.count || pageSize(this.words,3)!==buffer.byteLength) throw Error('invalid format 3 page')
      let offset=0,previous=0n
      for(let i=0;i<this.count;i++) {
        const at=this.start+3*i
        const key=this.view.getBigUint64(4*at,true)
        const packed=this.words[at+2], n=packed&7
        if(key<=previous || key>=1n<<61n || packed>>>3!==offset || n<2 || n>6)
          throw Error('invalid format 3 history')
        previous=key
        offset+=n
        this.read(i)
      }
      if(offset!==this.actionCount) throw Error('invalid format 3 action count')
      return
    }
    const a = new Uint32Array(buffer);
    const count = a[3];
    const base = 5 + 3*count;
    if (a[0] !== 0x32414756 || (seat!==0 && seat!==1) || a[1] !== seat ||
        a[2] !== handCode(cards) || !count || base + count + 2*a[base-1] !== a.length)
      throw Error('invalid page or mismatched observation');
    this.words = a;
    this.reach = new Float32Array(buffer,4*(a.length-count));
    this.count = count;
    this.base = base;
    this.values = new Float32Array(buffer, 4*(base + a[base-1]),a[base-1]);
  }

  // Paired uint32s preserve all 61 history bits, even after four raises.
  lookup(history) {
    if (history.length > 12) return null;
    let hi = 0, lo = 1;
    for (const event of history) {
      const code = codes.get(event);
      if (code === undefined) throw Error('invalid observed action');
      hi = ((hi << 5) | (lo >>> 27)) >>> 0;
      lo = ((lo << 5) | code) >>> 0;
    }
    const a = this.words;
    let l=0, r=this.count;
    while (l<r) {
      const mid = (l+r) >>> 1;
      const i = this.start+3*mid;
      const diff = a[i+1]-hi || a[i]-lo;
      if (diff<0) l=mid+1;
      else if (diff>0) r=mid;
      else return this.read(mid);
    }
    return null;
  }

  read(index) {
    const packed=this.words[this.start+2+3*index];
    if(this.binding) {
      const start=packed>>>3, n=packed&7
      const weights=4*(this.base+this.actionCount)
      const reach=this.view.getFloat64(weights+16*this.actionCount+8*index,true)
      const actions=[]
      let total=0n,selected=0
      for(let k=start;k<start+n;k++) {
        const move=labels[this.words[this.base+k]]
        const raw=this.view.getBigUint64(weights+8*k,true)
        if(!move || move==='down' || actions.some(a=>a.move===move) || (raw>unit && raw!==marker))
          throw Error('invalid format 3 action')
        const weight=raw===marker?1n:raw
        if(raw===marker) selected++
        total+=weight
        const win=value(this.view.getFloat64(weights+8*(this.actionCount+k),true),reach)
        actions.push({move,weight,win})
      }
      if(!total || total>unit || (selected && (total!==BigInt(selected) || (selected!==1 && selected!==n))))
        throw Error('invalid format 3 tickets')
      return menu(actions,total,!!selected,reach)
    }
    const start=packed>>>3, n=packed&7;
    if (n<2 || n>6 || start+n>this.values.length) throw Error('bad menu');
    const actions=[];
    let total=0;
    for (let k=start;k<start+n;k++) {
      const word=this.words[this.base+k];
      const weight=word & 0x7ffffff;
      total+=weight;
      const value=this.values[k];
      actions.push({move:labels[word>>>27],weight,win:value===-1?null:value});
    }
    // The reference reader completes an all-zero numbered menu uniformly.
    // Keep its origin visible so this is never interpreted as a trained mix.
    const ownZero=total===0;
    if (ownZero) {
      for (const action of actions) action.weight=1;
      total=n;
    }
    return {actions,total,ownZero,opponentZero:!this.reach[index],reach:this.reach[index],own:ownZero?0:total/1e8};
  }
}

// Exact discrete sampling even when the weights don't divide 2^32.
export function sample(menu) {
  const total=BigInt(menu.total);
  if(total<=0n) throw Error('invalid ticket count');
  const words=new Uint32Array(Math.ceil(total.toString(2).length/32));
  const range=1n<<BigInt(words.length*32), limit=range-range%total;
  let ticket;
  do {
    crypto.getRandomValues(words);
    ticket=words.reduce((a,b)=>(a<<32n)+BigInt(b),0n);
  } while(ticket>=limit);
  ticket%=total;
  for(const a of menu.actions) if((ticket-=BigInt(a.weight))<0n) return a.move;
  throw Error('invalid distribution');
}

export function attachOffers(page, buffer) {
  if(page.binding) {
    const a=header(buffer,lateMagic,page.seat,page.cards,page.score,page.binding)
    const n=a[3]
    if(52+48*n!==buffer.byteLength) throw Error('invalid format 3 offers')
    const table=a.subarray(13)
    let key=0n
    for(let i=0;i<n;i++) {
      const delta=BigInt(table[i])+(BigInt(table[n+i])<<32n)
      key+=delta
      if(!delta || key>=1n<<61n) throw Error('invalid format 3 offer history')
      table[i]=Number(key&0xffffffffn)
      table[n+i]=Number(key>>32n)
    }
    page.offers={table,n,view:new DataView(buffer,52+8*n)}
    for(let i=0;i<n;i++) readOffer(page.offers,i,0)
    return page
  }
  const table=new Uint32Array(buffer), n=table.length/7;
  if (!Number.isInteger(n)) throw Error('invalid late offers');
  let lo=0,hi=0;
  for (let i=0;i<n;i++) {
    const sum=lo+table[i];
    lo=sum>>>0;
    hi=(hi+table[n+i]+Number(sum>=2**32))>>>0;
    table[i]=lo;
    table[n+i]=hi;
  }
  page.offers={table,n,values:new Float32Array(buffer)};
  return page;
}

export function readOffer({view,n},i,rank) {
  const parent=view.getBigUint64(8*i,true)
  const raw=view.getBigUint64(8*(n+i),true)
  if(parent>unit || (raw>parent && (parent!==0n || raw!==marker))) throw Error('invalid format 3 bet')
  const total=parent||1n, bet=raw===marker?1n:raw
  const reach=view.getFloat64(8*(4*n+i),true)
  const actions=[
    {move:'raise',weight:bet,win:value(view.getFloat64(8*(2*n+i),true),reach)},
    {move:'up:'+rank,weight:total-bet,win:value(view.getFloat64(8*(3*n+i),true),reach)}
  ]
  return menu(actions,total,!parent,reach)
}

function late(page,events,remaining) {
  if (!page.offers || remaining.length!==1) return null;
  const {table,n,values}=page.offers;
  let hi=0,lo=1;
  for (const event of events) {
    hi=((hi<<5)|(lo>>>27))>>>0;
    lo=((lo<<5)|codes.get(event))>>>0;
  }
  let l=0,r=n;
  while(l<r) {
    const i=(l+r)>>>1;
    const diff=table[n+i]-hi || table[i]-lo;
    if(diff<0) l=i+1;
    else if(diff>0) r=i;
    else {
      if(page.binding) return readOffer(page.offers,i,remaining[0])
      const ownZero=!table[2*n+i],total=table[2*n+i]||1,bet=table[3*n+i];
      const opponentZero=values[4*n+i]===-1;
      const actions=[
        {move:'raise',weight:bet,win:opponentZero?null:values[4*n+i]},
        {move:'up:'+remaining[0],weight:total-bet,win:opponentZero?null:values[5*n+i]}
      ];
      return {actions,total,ownZero,opponentZero,reach:values[6*n+i],own:ownZero?0:total/1e8};
    }
  }
  return null;
}

// Replay only enough public state to select the reference reader's reductions.
// Callers still use the engine to validate the concrete action and end a hand.
class InvalidLine extends Error {}
function replay(page,events) {
  const rest=[...page.cards], tricks=[], cards=[], actors=[];
  let actor=0, pending=-1, resume=-1, last=-1, stake=0, winner=-1;
  for(const event of events) {
    if(winner>=0) throw new InvalidLine('terminal history');
    actors.push(actor);
    if(event==='raise') {
      if(stake+(pending>=0)>=4 || last===actor) throw new InvalidLine('invalid raise');
      if(pending<0) resume=actor; else stake++;
      pending=last=actor;
      actor=1-actor;
    } else if(event==='call' && pending>=0) {
      stake++;
      pending=-1;
      actor=resume;
    } else {
      const code=codes.get(event);
      if(code===undefined || pending>=0 || code>26 || (!tricks.length && code>=13))
        throw new InvalidLine('invalid play');
      if(actor===page.seat) {
        const at=rest.indexOf(code%13);
        if(code===26 || at<0) throw new InvalidLine('missing own card');
        rest.splice(at,1);
      } else if(code>=13 && code!==26) throw new InvalidLine('private opponent card');
      const rank=code>=13?-1:code;
      cards.push(rank);
      if(cards.length%2) actor=1-actor;
      else {
        const lead=cards.at(-2);
        const result=rank===lead?-1:rank>lead?actor:1-actor;
        tricks.push(result);
        if(tricks.length===2) {
          if(tricks[0]<0 || tricks[0]===result) winner=result;
          else if(result<0) winner=tricks[0];
        }
        if(tricks.length===3) winner=result>=0?result:(tricks.find(t=>t>=0)??0);
        actor=result>=0?result:1-actor;
      }
    }
  }
  actors.push(actor);
  return {actor,actors,winner,rest:rest.sort((a,b)=>a-b),cards,tricks,stake,last,pending};
}

function completion(weights) {
  const actions=Object.entries(weights).map(([move,weight])=>({move,weight,win:null}));
  return {actions,total:actions.reduce((n,a)=>n+BigInt(a.weight),0n),ownZero:null,opponentZero:null};
}
// A transported menu identifies the response policy only. Neither the
// chance of reaching the virtual history nor its EV belongs to the real one.
function transport(row,translation) {
  if(!row) return null;
  return {
    ...completion(Object.fromEntries(row.actions.map(a=>[a.move,a.weight]))),
    translation
  };
}
function reduced(page,events,state) {
  const direct=page.lookup(events);
  if(direct) return direct;
  const {rest,cards,stake,last,pending,tricks}=state;
  const offer=stake<page.caps[page.seat] && last!==page.seat;
  const shown=cards.at(-1);
  const up='up:'+rest.at(-1);
  if(pending>=0) {
    // A final concealed lead cannot beat a visible reply. The continuation
    // is already lost. Do not attribute a numerical equity to this reduction.
    if(cards.length===5 && shown===-1 && !rest.length) return completion({fold:1,call:0});
    return null;
  }
  if(cards.length===5 && offer) {
    if(shown===-1) return completion({raise:1,[up]:0});
    const row=late(page,events,rest);
    if(row) return row;
    // More expensive winning reply followed by the cheaper remaining card.
    // Restore the canonical order only once both cards have become visible.
    if(tricks[0]>=0 && cards[3]>shown && shown>cards[2]) {
      const canonical=events.slice();
      const j=canonical.lastIndexOf('up:'+cards[3]);
      canonical[j]='up:'+shown;
      canonical[canonical.length-1]='up:'+cards[3];
      return transport(late(page,canonical,rest),'cardOrder');
    }
    return null;
  }
  if(cards.length===3 && shown===-1 && tricks[0]<0)
    return completion(offer?{raise:1,[up]:0}:{[up]:1});
  if(rest.length===1 && (!offer || (cards.length===4 && tricks[0]>=0)))
    return completion({[up]:1});
  if(cards.length<=2 && !offer && rest[0]===rest.at(-1) && (cards.length<2 || tricks[0]<0))
    return completion({[up]:1});
  if(cards.length===2 && last>=0 && stake>=page.caps[1-last]) return completion({[up]:1});
  if(cards.length===3 && !offer)
    return completion({['up:'+(rest.find(r=>r>shown)??rest.at(-1))]:1});
  return null;
}

// Transport an immediate counter through the original bidder's private card
// sequence, as in play_ladder_counter. Do not attach a virtual node's equity.
function counter(page,events,index,state) {
  const prefix=events.slice(0,index).concat('call');
  if(events[index+1] && events[index+1]!=='call') return null;
  const bidder=state.actors[index-1];
  for(let i=index+2;i<=events.length;i++) {
    if(state.actors[i]!==bidder) {
      const virtual=prefix.concat(events.slice(index+2,i),'raise','call',events.slice(i));
      const row=decision(page,virtual);
      return transport(row,'counter');
    }
  }
  if(bidder!==page.seat) return null;
  const answering=index+1===events.length, played=events.slice(index+2);
  const parts=[];
  function walk(path,num,den) {
    const h=prefix.concat(path), board=replay(page,h);
    if(board.winner>=0) {
      parts.push({path,move:board.winner===bidder?'call':'fold',num,den});
      return true;
    }
    const end=board.actor!==bidder;
    const key=end?h.concat('raise'):h;
    const menu=reduced(page,key,end?replay(page,key):board);
    if(!menu) return false;
    for(const {move,weight} of menu.actions) {
      if(!Number(weight) && !end) continue;
      const top=num*BigInt(weight), bottom=den*BigInt(menu.total);
      if(end) parts.push({path,move,num:top,den:bottom});
      else if(!move.includes(':') || !walk(path.concat(move),top,bottom)) return false;
    }
    return true;
  }
  if(!walk([],1n,1n)) return null;
  const gcd=(a,b)=>b?gcd(b,a%b):a;
  const denom=parts.reduce((d,t)=>d/gcd(d,t.den)*t.den,1n);
  const masses=answering?{fold:0n,call:0n}:{};
  for(const {path,move,num,den} of parts) {
    if(!answering && (move!=='call' || path.length<=played.length || played.some((e,i)=>path[i]!==e))) continue;
    const label=answering?move:path[played.length];
    masses[label]=(masses[label]??0n)+num*(denom/den);
  }
  const factor=Object.values(masses).reduce(gcd,0n);
  if(!factor) return null;
  const menu=completion(Object.fromEntries(Object.entries(masses).map(([move,m])=>[move,m/factor])));
  return {...menu,translation:'counter'};
}

export function decision(page,events) {
  // Validate the real observation outside the catch. A legal scripted
  // counter can project to an illegal virtual raise or a finished hand.
  // That removes the virtual menu, not the physical engine action.
  const state=replay(page,events);
  if(state.actor!==page.seat || state.winner>=0) throw new InvalidLine('wrong seat or terminal hand');
  try { return projected(page,events,state); }
  catch(error) {
    if(error instanceof InvalidLine) return null;
    throw error;
  }
}

// TwelveDeferral.double_counter_score and TwelveRoot.uniformAllTiming:
// after acceptance, move each successive counter to its bidder's first
// card turn. The full reader has no policy for a third consecutive bid
// (MatchClientCounterRawAnswer.no_third_raise). Only compare *after*
// the two boards rejoin, never while a bid or a card prefix is pending.
function rejoined(page,events,state,start) {
  let end=start+1;
  while(events[end]==='raise') end++;
  if(events[end]!=='call') return null;
  const virtual=events.slice(0,start).concat('raise','call');
  let next=start+1;
  for(let i=end+1;i<=events.length;i++) {
    if(state.actors[i]===state.actors[next]) {
      virtual.push('raise','call');
      if(++next===end) {
        virtual.push(...events.slice(i));
        const board=replay(page,virtual);
        if(board.actor!==state.actor || board.stake!==state.stake ||
           board.pending!==state.pending || board.last!==state.last) return null;
        // The moved offers must actually select a supported archive row.
        // Never use the policy of a guessed hand or a uniform completion.
        const row=reduced(page,virtual,board);
        return row?.ownZero===false && row.opponentZero===false
          ?transport(row,'rejoined'):null;
      }
    }
    if(i<events.length) {
      if(codes.get(events[i])>=27) return null;
      virtual.push(events[i]);
    }
  }
  return null;
}

// Practice and Lab can compare more scripted continuations than Vega
// samples. Keep these additional lookups out of the opponent's sampler.
export function comparison(page,events) {
  const row=decision(page,events);
  if(row?.translation || row?.reach!==undefined) return row;
  const state=replay(page,events);
  const chain=events.findIndex((e,i)=>e==='raise' && events[i+1]==='raise' && events[i+2]==='raise');
  // Never extend a scripted fallback beyond a clinching offer.
  let level=0;
  if(events.some((event,i)=>event==='raise' && level++>=page.caps[state.actors[i]])) return row;
  if(chain>=0) {
    if(row) return row;
    try { return rejoined(page,events,state,chain); }
    catch(error) {
      if(error instanceof InvalidLine) return null;
      throw error;
    }
  }
  // Query::winning_reply. A concealed lead on the last trick or after
  // a tied first trick loses to any visible reply. This also covers the
  // counter to our winning offer, including a further offer after calling.
  // A concealed second lead after a strict first win is NOT this case.
  const {cards,tricks,rest}=state;
  if(events.findLast(e=>codes.get(e)<27)==='down' && (cards.length===5 || (cards.length===3 && tricks[0]<0))) {
    if(row) return transport(row,'hiddenLead');
    const up='up:'+rest.at(-1);
    const offer=state.last!==page.seat && state.stake<page.caps[page.seat];
    const weights=state.pending>=0?{fold:0,call:1}:offer?{raise:1,[up]:0}:{[up]:1};
    return {...completion(weights),translation:'hiddenLead'};
  }
  return row;
}

function projected(page,events,state) {
  // Raises past the bidder’s match-winning stake are redundant. Project
  // accepted offers to their original stake for the continuation policy.
  let level=0, pending=false;
  for(let j=0;j<events.length;j++) {
    if(events[j]==='raise') {
      if(level>=page.caps[state.actors[j]]) {
        // OneCapReplay covers an opponent offer, one acceptance and
        // subsequent cards only. Keep the bot's scripted fallback separate.
        const supported=state.actors[j]!==page.seat &&
          (j+1===events.length || (events[j+1]==='call' && events.slice(j+2).every(e=>codes.get(e)<27)));
        if(state.pending>=0) {
          const answer=completion({fold:0,call:1});
          return supported?{...answer,translation:'cap'}:answer;
        }
        const virtual=events.slice(0,j).concat(pending?['call']:[],
          events.slice(j+1).filter(e=>codes.get(e)<27));
        const row=decision(page,virtual);
        if(!row) return null;
        if(supported && row.actions.every(a=>codes.get(a.move)<26)) return transport(row,'cap');
        const cards=row.actions.filter(a=>codes.get(a.move)<26);
        if(!cards.length) return null;
        return completion(Object.fromEntries(cards.map(a=>[a.move,
          cards.some(c=>Number(c.weight)>0)?a.weight:1])));
      }
      level++;
      pending=true;
    } else pending=false;
  }
  // The opponent can delay a second-trick offer until its third lead.
  // Fold the observed winning card back behind that offer, as in Query::visit.
  if(state.tricks[0]===page.seat && state.tricks[1]===1-page.seat) {
    let played=0;
    const j=events.findIndex(e=>codes.get(e)<27 && ++played===4);
    if(events[j+1]==='raise') {
      const settlement=events[j+2]==='raise'?3:2;
      const virtual=events.slice();
      const [card]=virtual.splice(j,1);
      if(events[j+settlement]==='call') virtual.splice(j+settlement,0,card);
      const row=decision(page,virtual);
      return transport(row,'earlierOffer');
    }
  }
  const index=events.findIndex((e,i)=>e==='raise' && events[i-1]==='raise');
  return index===-1?reduced(page,events,state):counter(page,events,index,state);
}

// The eleven-point game has an optional decision before the first lead.
// Serialized masses may exceed Number.MAX_SAFE_INTEGER.
export function eleven(doc,seat,cards,events) {
  const rows=doc.values[handCode(cards)];
  const {gate}=doc;
  if(!rows) throw Error('unknown holding');
  const actingGate=gate!==null && !events.length;
  const play=gate===null?events:events.slice(1);
  if(!actingGate && gate!==null && events[0]!=='accept') throw Error('invalid gate');
  if(play.length>=2) {
    const state=replay({seat,cards},play);
    if(state.actor!==seat || state.winner>=0) throw Error('invalid closing turn');
    return closeEleven(doc,seat,cards,play,state);
  }
  if((actingGate?gate:play.length)!==seat) throw Error('wrong seat');
  const [reach,row]=actingGate?rows[2]:seat?rows[1][codes.get(play[0])]:rows[0];
  const names=actingGate?['pass','accept']:[...new Set(cards)].sort((a,b)=>a-b).map(r=>'up:'+r);
  const actions=row.map(([mass,win],i)=>({move:names[i],weight:BigInt(mass),win}));
  let total=actions.reduce((acc,a)=>acc+a.weight,0n);
  const own=Number(total)/Number(doc.denominators[seat]);
  if(!total) {
    for(const a of actions) a.weight=1n;
    total=BigInt(actions.length);
  }
  return {actions,total,ownZero:!own,opponentZero:!reach,reach,own};
}

// In an eleven hand, all choices after the two opening cards use the
// archived deterministic closing rule. Integrate over every physically
// compatible holding, conditioning only on the opposing actions observed.
function frozen(rest,shown,first) {
  return shown!==undefined && first>=0 && rest[0]>shown?rest[0]:rest.at(-1);
}

function multiplicity(cards,counts) {
  let ordered=1,divisor=1;
  for(let i=0;i<3;i++) {
    const same=i && cards[i]===cards[i-1]?i===2 && cards[0]===cards[2]?2:1:0;
    ordered*=counts[cards[i]]-same;
    divisor*=1+same;
  }
  return ordered/divisor;
}

function closeEleven(doc,seat,cards,play,state) {
  const {rest,tricks,cards:board,actors}=state;
  const chosen=frozen(rest,board.length%2?board.at(-1):undefined,tricks[0]);
  const actions=[...new Set(rest)].flatMap(r=>[
    {move:'up:'+r,weight:Number(chosen===r),win:0},
    {move:'down:'+r,weight:0,win:0},
  ]);
  const left=Array.from({length:13},(_,i)=>i>=9?1:i===doc.tc?3:4);
  const chance=multiplicity([...cards].sort((a,b)=>a-b),left)/65252460;
  for(const c of cards) left[c]--;
  // Realization weights for the first card already include acceptance.
  function mass(h,p) {
    const rank=board[p];
    const at=[...new Set(h)].indexOf(rank);
    if(at<0) return 0;
    const rows=doc.values[handCode(h)];
    const weights=p?rows[1][board[0]][1]:rows[0][1];
    return Number(weights[at][0])/Number(doc.denominators[p]);
  }
  let own=mass([...cards].sort((a,b)=>a-b),seat);
  let reach=0;
  const enemy=1-seat;
  const mine=[...cards].sort((a,b)=>a-b);
  mine.splice(mine.indexOf(board[seat]),1);
  for(let i=2;i<board.length;i++) if(actors[i]===seat) {
    const expected=frozen(mine,i%2?board[i-1]:undefined,tricks[0]);
    if(board[i]!==expected) own=0;
    const rank=codes.get(play[i])%13;
    mine.splice(mine.indexOf(rank),1);
  }
  outer: for(const key of Object.keys(doc.values)) {
    const h=[key&15,key>>4&15,key>>8];
    const copies=multiplicity(h,left);
    if(!copies) continue;
    const weight=chance*copies*mass(h,enemy);
    if(!weight) continue;
    h.splice(h.indexOf(board[enemy]),1);
    for(let i=2;i<board.length;i++) if(actors[i]===enemy) {
      const expected=frozen(h,i%2?board[i-1]:undefined,tricks[0]);
      if(board[i]!==expected) continue outer;
      h.splice(h.indexOf(expected),1);
    }
    reach+=weight;
    for(const action of actions) {
      const rank=codes.get(action.move)%13;
      const shown=action.move.startsWith('down:')?-1:rank;
      let win;
      if(board.length===5) {
        win=shown===board[4]?(tricks[0]===seat || (tricks[0]<0 && seat===0)):shown>board[4];
      } else if(board.length===4) {
        win=shown===h[0]?(tricks[0]===seat || (tricks[0]<0 && seat===0)):shown>h[0];
      } else {
        const other=board.length===3?board[2]:frozen(h,shown,tricks[0]);
        const second=shown===other?-1:shown>other?seat:enemy;
        if(second===tricks[0] && second>=0) win=second===seat;
        else if(second<0 && tricks[0]>=0) win=tricks[0]===seat;
        else if(second>=0 && tricks[0]<0) win=second===seat;
        else {
          const last=rest[0]+rest[1]-rank;
          const theirs=h.length===1?h[0]:h[0]+h[1]-other;
          win=last===theirs?(tricks[0]===seat || (tricks[0]<0 && seat===0)):last>theirs;
        }
      }
      action.win+=weight*(win?(seat===doc.gate?1:1-doc.lose):(seat===doc.gate?doc.lose:0));
    }
  }
  for(const a of actions) a.win=reach?Math.min(1,a.win/reach):null;
  return {actions,total:1,own,reach,ownZero:!own,opponentZero:!reach};
}

// Integrate the reference policy from a fresh deal. Replay keeps the two
// observations separate. A lucky deal never changes the grade of a decision.
export function dealValue(cards,score,policies,prices) {
  const eleven=score.includes(11)
  const gate=eleven && score[0]!==score[1]?score.indexOf(11):-1
  const views=cards.map((hand,seat)=>({cards:hand,seat}))
  const lines=[[],[]]
  function walk() {
    const accepting=gate>=0 && !lines[0].length
    const play=gate>=0?lines[0].slice(1):lines[0]
    const state=replay(views[0],play)
    const {stake,winner}=state
    if(winner>=0) return prices[2*stake+winner]
    const seat=accepting?gate:state.actor
    // Eleven's deterministic close has no further wagers. Use the same
    // closing rule as the reader without rebuilding the whole range.
    if(eleven && play.length>=2) {
      const {rest,cards:board,tricks}=seat?replay(views[1],gate>=0?lines[1].slice(1):lines[1]):state
      const rank=frozen(rest,board.length%2?board.at(-1):undefined,tricks[0])
      return branch(seat,'up:'+rank)
    }
    const row=policies[seat](lines[seat])
    if(!row || row.translation || row.ownZero || row.opponentZero) throw Error('Incomplete reference deal')
    let ev=0
    for(const {move,weight} of row.actions) {
      if(!Number(weight)) continue
      const value=move==='pass'?prices[2]:move==='fold'?prices[2*stake+1-seat]:branch(seat,move)
      ev+=value*(Number(weight)/Number(row.total))
    }
    return ev
  }
  function branch(seat,move) {
    lines[seat].push(move)
    lines[1-seat].push(move.startsWith('down:')?'down':move)
    const value=walk()
    lines[0].pop()
    lines[1].pop()
    return value
  }
  const value=walk()
  if(!(value>=0 && value<=1.00000001)) throw Error('Invalid reference value')
  return Math.min(value,1)
}
