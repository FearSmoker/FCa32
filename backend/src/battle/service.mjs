import { randomUUID } from 'node:crypto';
import { Worker } from 'node:worker_threads';
import { Server } from 'socket.io';
import { battleStore } from './store.mjs';
import { allowedSlots, catalogPools, draftOffers, formations, matchMs, minCostXI, pickMs, queueMs, reconnectMs,
  remainingDraft, rolesFor, tiers, utcDay } from './draft.mjs';
import { isNationalCup } from '../../../frontend/src/config/brand.ts';
import { allBattleCatalogs, canChooseBattleCatalog } from '../../../frontend/src/config/battle.ts';

const phases = new Set(['draft','preparing','match']);
const aiNames = ['Atlas XI','Violet Athletic','Northstar FC','Halftime Heroes','Touchline Rovers'];

export function createBattle({store,community,archives,leagues,clock}) {
  const db=battleStore(store.db);
  const catalogs=catalogPools(archives,leagues);
  const rooms=new Map(db.rooms.map(room=>[room.id,room]));
  const tickets=new Map();
  const sockets=new Map();
  const offers=new Map();
  const formationAvailability=new WeakMap();
  const pending=new Set();
  let io,worker,timer,closing=false,grantDay=utcDay(clock());
  const poolFor=room=>catalogs.poolFor(room.mode,room.normal);
  function playableFormations(pool,budget) {
    if (!formationAvailability.has(pool)) formationAvailability.set(pool,new Map());
    const cached=formationAvailability.get(pool);
    if (!cached.has(budget)) {
      cached.set(budget,formations.filter(formation=>{
        const minimum=minCostXI(pool,rolesFor(formation));
        return Number.isFinite(minimum)&&(budget===null||minimum<=budget);
      }));
    }
    return cached.get(budget);
  }
  const online=id=>Boolean(sockets.get(id)?.size);
  const findRoom=user=>{
    const stored=db.roomFor(user);
    return stored&&(rooms.get(stored.id)??stored);
  };
  function grant(user) {
    const today=utcDay(clock());
    const last=db.grantDay(user);
    if (last&&last>=today) return;
    const days=last?(Date.parse(today)-Date.parse(last))/86_400_000:1;
    db.post('daily:'+today+':'+user,user,100*days);
    db.markGrant(user,today);
  }
  function ticketRefund(ticket) {
    db.dequeue(ticket.id);
    db.post('refund:'+ticket.key,ticket.id,ticket.fee);
  }
  store.transaction(()=>{
    for (const ticket of db.queue) ticketRefund(ticket);
    for (const room of db.rooms) {
      for (const player of room.players) {
        if (!player.bot) player.reconnectUntil=clock()+reconnectMs;
        if (room.mode==='fantasy'&&!canChooseBattleCatalog(room.mode,room.tier)) player.catalog=allBattleCatalogs;
      }
      room.pausedAt??=clock();
      db.save(room);
    }
  });

  function getOffers(room,player) {
    const key=[room.id,player.id,player.turn,player.catalog,player.rollIndex??0].join('|');
    if (!offers.has(key)) {
      if (offers.size>=350) offers.delete(offers.keys().next().value);
      offers.set(key,draftOffers(poolFor(room),room,player));
    }
    return offers.get(key);
  }
  function cardView(entry,hidden) {
    const {card}=entry;
    return {id:entry.id,person:entry.person,catalog:entry.catalog,player_name:card.player_name,team_name:card.team_name,
      team_code:card.team_code,country_code:card.country_code,edition:card.edition,shirt_numbers:card.shirt_numbers,
      ...(hidden?{}:{ovr:card.ovr}),roles:entry.roles};
  }
  function roomView(room,id) {
    const player=room.players.find(participant=>participant.id===id);
    const other=room.players.find(participant=>participant.id!==id);
    const pool=room.phase==='draft'?poolFor(room):null;
    const memory=room.difficulty==='from_memory'&&room.phase==='draft';
    const round=room.phase==='draft'&&player.turn<11;
    return {
      id:room.id,phase:room.phase,mode:room.mode,difficulty:room.difficulty,tier:room.tier,
      catalog:player.catalog,normal:room.normal,budget:room.budget,fee:room.fee,pausedAt:room.pausedAt,
      matchEndsAt:room.matchEndsAt,matchDurationMs:matchMs,winnerId:room.winnerId,reason:room.reason,hasReplay:room.hasReplay,
      competition:isNationalCup(room.normal)?room.normal:'ucl',
      you:{id:player.id,name:player.name,formation:player.formation,turn:player.turn,rollIndex:player.rollIndex??0,pickDeadline:player.pickDeadline,
        reconnectUntil:player.reconnectUntil,
        ...(room.phase==='draft'?{formations:room.formations??playableFormations(pool,room.budget),
          picked:player.picks.map(card=>card?cardView(pool.byId.get(card),memory):null),
          roles:rolesFor(player.formation),balance:remainingDraft(pool,player,room.budget).balance}:{}),
      },
      opponent:{id:other.id,name:other.name,bot:other.bot,turn:other.turn,reconnectUntil:other.reconnectUntil},
      ...(round?{offers:getOffers(room,player).map(({entry,slots,taken})=>({
        ...cardView(entry,memory),...(room.budget===null?{}:{cost:entry.cost}),slots,taken}))}:{}),
    };
  }
  function state(id) {
    const ticket=tickets.get(id);
    const room=ticket?null:findRoom(id);
    const day=utcDay(clock());
    return {serverTime:clock(),balance:db.balance(id),normal:catalogs.normalCatalog(day),catalogs:catalogs.available,
      tiers,queue:ticket?{endsAt:ticket.endsAt,mode:ticket.mode,tier:ticket.tier}:null,
      room:room?roomView(room,id):null};
  }
  function send(id) {
    const listeners=sockets.get(id);
    if (!listeners?.size) return;
    const snapshot=state(id);
    for (const socket of listeners) socket.emit('battle:state',snapshot);
  }
  function publish(room) {
    for (const player of room.players) if (!player.bot) send(player.id);
  }
  function save(room) {
    try {
      db.save(room);
    } catch (error) {
      const committed=db.room(room.id);
      if (committed) rooms.set(room.id,committed);
      throw error;
    }
    publish(room);
  }
  function settle(room,winner,reason) {
    if (room.phase==='complete') return;
    const finished={...room,phase:'complete',winnerId:winner?.id??null,reason,pausedAt:null,
      hasReplay:room.hasReplay&&reason==='full-time'};
    store.transaction(()=>{
      db.save(finished);
      for (const player of room.players) {
        if (player.bot) continue;
        const delta=winner?winner.id===player.id?room.fee*2:0:room.fee;
        if (delta) db.post('settle:'+room.id+':'+player.id,player.id,delta);
      }
    });
    rooms.delete(room.id);
    publish(finished);
  }

  function removeTicket(ticket,notify=true) {
    store.transaction(()=>ticketRefund(ticket));
    tickets.delete(ticket.id);
    if (notify) send(ticket.id);
  }
  function createRoom(first,second) {
    const id=randomUUID();
    const participant=ticket=>({id:ticket.id,name:ticket.name,formation:first.formations[0],picks:Array(11).fill(null),
      turn:0,catalog:first.mode==='fantasy'?allBattleCatalogs:first.normal,
      pickDeadline:clock()+pickMs,bot:Boolean(ticket.bot),botAt:clock()+1800});
    const room={id,day:first.day,normal:first.normal,mode:first.mode,tier:first.tier,difficulty:first.difficulty,
      fee:first.fee,budget:first.budget,formations:first.formations,phase:'draft',players:[participant(first),participant(second)]};
    store.transaction(()=>{
      for (const player of room.players) if (!player.bot) db.dequeue(player.id);
      db.save(room);
      db.members(room);
    });
    tickets.delete(first.id);
    tickets.delete(second.id);
    rooms.set(id,room);
    publish(room);
  }
  function matchTickets() {
    const day=utcDay(clock());
    const compatible=new Map();
    for (const ticket of tickets.values()) {
      if (!online(ticket.id)) {
        if (clock()>=Math.min(ticket.endsAt,(ticket.offlineAt??clock())+reconnectMs)) removeTicket(ticket);
        continue;
      }
      if (ticket.mode==='normal'&&ticket.day!==day) {
        const updated={...ticket,day,normal:catalogs.normalCatalog(day)};
        updated.formations=playableFormations(poolFor(updated),updated.budget);
        if (!updated.formations.length) { removeTicket(ticket); continue; }
        db.enqueue(updated);
        Object.assign(ticket,updated);
      }
      if (clock()>=ticket.endsAt) {
        createRoom(ticket,{id:'bot:'+randomUUID(),name:aiNames[Math.floor(Math.random()*aiNames.length)],bot:true});
        continue;
      }
      const key=[ticket.mode,ticket.tier,ticket.difficulty,ticket.mode==='normal'?ticket.normal:'all'].join('|');
      const first=compatible.get(key);
      if (first) {
        compatible.delete(key);
        createRoom(first,ticket);
      } else compatible.set(key,ticket);
    }
  }
  function join(id,name,options) {
    if (tickets.has(id)||phases.has(findRoom(id)?.phase)) return;
    const {mode,tier,difficulty}=options;
    const level=tiers.find(item=>item.id===tier);
    if (!['normal','fantasy'].includes(mode)||!['classic','from_memory'].includes(difficulty)||
        !level) throw new Error('Choose an available mode, tier, and draft style.');
    const day=utcDay(clock()), normal=catalogs.normalCatalog(day);
    const ticket={id,name,key:randomUUID(),day,normal,mode,tier,difficulty,fee:level[mode],
      budget:level.budget,endsAt:clock()+queueMs};
    if (db.balance(id)<ticket.fee) throw new Error('You don’t have enough Dcoins to enter this tier.');
    ticket.formations=playableFormations(poolFor(ticket),ticket.budget);
    if (!ticket.formations.length) throw new Error('This tier is unavailable for the current draft pool.');
    store.transaction(()=>{
      db.post('entry:'+ticket.key,id,-ticket.fee);
      db.enqueue(ticket);
    });
    tickets.set(id,ticket);
    matchTickets();
    if (tickets.has(id)) send(id);
  }

  function issueMatch(room) {
    const pool=poolFor(room);
    const teams=room.players.map(player=>catalogs.matchTeam(pool,player));
    if (!worker) {
      worker=new Worker(new URL('./match-worker.mjs',import.meta.url));
      worker.on('message',({id,replay,error})=>{
        pending.delete(id);
        const current=rooms.get(id);
        if (!current||current.phase!=='preparing') return;
        if (error) {
          console.error('VS Battle simulation failed',error);
          settle(current,null,'simulation-unavailable');
          return;
        }
        const live={...current,phase:'match',hasReplay:true,matchEndsAt:clock()+matchMs,
          pausedAt:current.pausedAt?clock():null};
        try {
          store.transaction(()=>{db.save(live);db.saveReplay(id,replay);});
        } catch(error) {
          console.error('VS Battle could not save its match result',error);
          return;
        }
        rooms.set(id,live);
        publish(live);
      });
      worker.on('error',error=>{
        console.error('VS Battle worker failed',error);
      });
      worker.on('exit',()=>{
        worker=null;
        for (const id of pending) {
          const room=rooms.get(id);
          if (room&&!closing) settle(room,null,'simulation-unavailable');
        }
        pending.clear();
      });
    }
    worker.postMessage({id:room.id,teams,competition:pool.competition});
    pending.add(room.id);
  }
  function select(room,player,card,slot) {
    player.picks[slot]=card.id;
    player.turn++;
    player.rollIndex=0;
    player.pickDeadline=clock()+pickMs;
    player.botAt=clock()+1900;
    if (room.players.every(participant=>participant.turn===11)) room.phase='preparing';
    save(room);
  }
  function autopick(room,player) {
    let options=getOffers(room,player).filter(item=>item.slots.length);
    if (!options.length&&room.mode==='fantasy'&&player.catalog!==allBattleCatalogs) {
      options=getOffers(room,{...player,catalog:allBattleCatalogs}).filter(item=>item.slots.length);
    }
    const choice=options.reduce((best,item)=>!best||item.entry.card.ovr>best.entry.card.ovr?item:best,null);
    if (!choice) { settle(room,null,'draft-unavailable'); return; }
    select(room,player,choice.entry,choice.slots[0]);
  }

  function tick() {
    const day=utcDay(clock());
    if (day!==grantDay) {
      grantDay=day;
      store.transaction(()=>{ for (const id of sockets.keys()) grant(id); });
      for (const id of sockets.keys()) send(id);
    }
    matchTickets();
    for (const room of rooms.values()) {
      const humans=room.players.filter(player=>!player.bot);
      const disconnected=humans.filter(player=>player.reconnectUntil);
      const expired=disconnected.filter(player=>clock()>=player.reconnectUntil);
      if (expired.length) {
        const winner=room.players.find(player=>!player.reconnectUntil);
        // An overlapping outage gives the second player their own full reconnect window.
        if (winner||disconnected.length===expired.length) settle(room,winner,'disconnect');
        continue;
      }
      if (room.pausedAt) continue;
      if (room.phase==='draft') {
        for (const player of room.players) if (room.phase==='draft'&&player.turn<11&&
          clock()>=(player.bot?player.botAt:player.pickDeadline)) autopick(room,player);
      }
      if (room.phase==='preparing'&&!pending.has(room.id)) {
        try { issueMatch(room); } catch(error) {
          console.error('VS Battle lineup failed',error);
          settle(room,null,'simulation-unavailable');
        }
      }
      if (room.phase==='match'&&clock()>=room.matchEndsAt) {
        const replay=db.replay(room.id);
        settle(room,room.players.find(player=>player.id===replay?.winnerId),'full-time');
      }
    }
  }

  function reconnect(id) {
    // Settle an overdue forfeit before clearing any connection deadline.
    tick();
    const ticket=tickets.get(id);
    if (ticket) ticket.offlineAt=null;
    const room=findRoom(id);
    const player=room&&rooms.has(room.id)&&room.players.find(item=>item.id===id);
    if (player?.reconnectUntil) {
      if (clock()>=player.reconnectUntil) return;
      player.reconnectUntil=null;
      if (!room.players.some(item=>item.reconnectUntil)) {
        const pause=clock()-room.pausedAt;
        room.pausedAt=null;
        for (const item of room.players) { item.pickDeadline+=pause; item.botAt+=pause; }
        if (room.matchEndsAt) room.matchEndsAt+=pause;
      }
      save(room);
    }
  }
  function disconnected(id) {
    const ticket=tickets.get(id);
    if (ticket) ticket.offlineAt=clock();
    const room=findRoom(id);
    const player=room&&rooms.has(room.id)&&room.players.find(item=>item.id===id);
    if (!player||player.reconnectUntil) return;
    if (room.phase==='match'&&!room.pausedAt&&clock()>=room.matchEndsAt) { tick(); return; }
    player.reconnectUntil=clock()+reconnectMs;
    room.pausedAt??=clock();
    save(room);
  }

  function attach(server,origins) {
    if (!community.enabled) return;
    io=new Server(server,{path:'/api/v1/battle/socket',serveClient:false,maxHttpBufferSize:4096,
      pingInterval:4000,pingTimeout:4000,cors:{origin:origins,credentials:true},allowRequest:(req,callback)=>{
        const origin=req.headers.origin;
        const ownHost=req.headers.host;
        callback(null,!origin||origin==='https://'+ownHost||origin==='http://'+ownHost||origins.includes(origin));
      }});
    io.use(async(socket,next)=>{
      try {
        const user=await community.userFor(socket.request.headers.cookie);
        if (!user) { next(new Error('Sign in to play VS Battle.')); return; }
        socket.data.user={id:user._id,name:user.handle?'@'+user.handle:'Manager'};
        next();
      } catch { next(new Error('VS Battle could not verify your account.')); }
    });
    io.on('connection',socket=>{
      const {id,name}=socket.data.user;
      if (!sockets.has(id)) sockets.set(id,new Set());
      sockets.get(id).add(socket);
      store.transaction(()=>grant(id));
      reconnect(id);
      send(id);
      let requestWindow=Date.now(), requests=0;
      socket.on('battle:command',(body,ack)=>{
        if (typeof ack!=='function') return;
        if (Date.now()-requestWindow>=5000) {requestWindow=Date.now();requests=0;}
        if (++requests>30) {ack({ok:false,message:'Too many battle actions. Try again shortly.'});return;}
        try {
          if (!body||typeof body!=='object') throw new Error('Invalid battle action.');
          const room=findRoom(id);
          if (body.action==='join') { store.transaction(()=>grant(id)); join(id,name,body); }
          else if (body.action==='cancel') { const ticket=tickets.get(id); if (ticket) removeTicket(ticket); }
          else if (body.action==='sync') { store.transaction(()=>grant(id)); send(id); }
          else if (body.action==='replay') {
            if (!room||room.id!==body.roomId||!room.hasReplay) throw new Error('The replay is unavailable.');
            ack({ok:true,replay:db.replay(room.id)});
            return;
          } else {
            const player=room&&rooms.has(room.id)&&room.players.find(item=>item.id===id);
            if (!player||room.id!==body.roomId||room.phase!=='draft'||room.pausedAt||player.turn>=11||
                player.turn!==body.turn||clock()>=player.pickDeadline) throw new Error('The draft has moved on. Try the current pick.');
            if (body.action==='formation') {
              if (player.turn!==0) throw new Error('Formation locks after the first pick.');
              const shapes=room.formations??playableFormations(poolFor(room),room.budget);
              if (!shapes.includes(body.formation)) throw new Error('Choose a formation available for this draft.');
              if (player.formation!==body.formation) {
                player.formation=body.formation;
                player.rollIndex=(player.rollIndex??0)+1;
                save(room);
              }
            } else if (body.action==='catalog') {
              if (!canChooseBattleCatalog(room.mode,room.tier)) throw new Error('Competition selection is available from Derby Day in Fantasy.');
              if (body.catalog!==allBattleCatalogs&&!poolFor(room).byCatalog.has(body.catalog)) {
                throw new Error('Choose a draft catalog.');
              }
              player.catalog=body.catalog;
              save(room);
            } else if (body.action==='roll') {
              if (player.catalog!==body.catalog||(player.rollIndex??0)!==body.rollIndex) throw new Error('The squad offer has changed.');
              player.rollIndex=(player.rollIndex??0)+1;
              save(room);
            } else if (body.action==='pick') {
              if (player.catalog!==body.catalog||(player.rollIndex??0)!==(body.rollIndex??0)) throw new Error('The squad offer has changed.');
              const offer=getOffers(room,player).find(item=>item.entry.id===body.cardId);
              if (!offer?.slots.includes(body.slot)) throw new Error('Choose a player and position available for this pick.');
              select(room,player,offer.entry,body.slot);
            } else throw new Error('Invalid battle action.');
          }
          ack({ok:true});
        } catch(error) {
          ack({ok:false,message:error instanceof Error&&error.message
            ? error.message : 'VS Battle could not complete this action.'});
        }
      });
      socket.on('disconnect',()=>{
        const listeners=sockets.get(id);
        listeners?.delete(socket);
        if (listeners?.size||closing) return;
        sockets.delete(id);
        disconnected(id);
      });
    });
    timer=setInterval(()=>{
      try { tick(); } catch(error) { console.error('VS Battle update failed',error); }
    },250).unref();
  }
  function close() {
    closing=true;
    clearInterval(timer);
    io?.disconnectSockets(true);
    io?.engine.close();
    void worker?.terminate();
  }
  return {attach,close};
}
