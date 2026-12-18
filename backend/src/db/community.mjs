import { createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { MongoClient } from 'mongodb';
import { check, fail, RequestError, sha } from '../middleware/request.mjs';

const LINK_MS=15*60_000;
const SESSION_MS=30*24*60*60_000;
const GUEST_LIMIT=5;
const TOKEN=/^[a-f0-9]{64}$/;
const ID=/^[a-f0-9-]{36}$/;
const emailAddress=value=>typeof value==='string'&&value.length<=254&&/^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/.test(value);
const randomToken=()=>randomBytes(32).toString('hex');
const tokenId=(kind,token)=>kind+':'+sha(token);
const duplicate=error=>error?.code===11000;
const statuses=['queued','under_review','approved','declined'];
const reasons=['ovr_too_high','ovr_too_low','wrong_position','missing_chemistry','other'];
const roles=['GK','LB','CB','RB','LWB','RWB','DM','CM','AM','LM','RM','LW','RW','CF','ST'];

function visibleAccount(user,admins) {
  return user ? {id:user._id,handle:user.handle??null,email:user.email,admin:admins.has(user.email)} : null;
}

function cleanText(value,label,max,required=true) {
  if(!required&&(value==null||value==='')) return undefined;
  check(typeof value==='string'&&value.trim().length>0&&value.trim().length<=max,'Enter a valid '+label+'.');
  return value.trim();
}

function number(value,label,min,max,required=false) {
  if(!required&&(value===undefined||value==='')) return undefined;
  check(Number.isInteger(value)&&value>=min&&value<=max,label+' must be between '+min+' and '+max+'.');
  return value;
}

function evidence(value) {
  const raw=cleanText(value,'evidence link',500,false);
  if(!raw) return undefined;
  const url=URL.parse(raw);
  check(url&&['https:','http:'].includes(url.protocol)&&!url.username&&!url.password,'Use a public HTTP or HTTPS evidence link.');
  return url.href;
}

function originFor(value) {
  const url=URL.parse(value??'');
  if(!url||url.username||url.password||url.pathname!=='/'||url.search||url.hash) return null;
  if(url.protocol==='https:'||(url.protocol==='http:'&&['localhost','127.0.0.1','[::1]'].includes(url.hostname))) return url;
  return null;
}

function safeRegex(value) {
  return new RegExp(value.replace(/[.*+?^${}()|[\]\\]/g,'\\$&'),'i');
}

function suggestionView(doc,actor,withDetails) {
  const { _id,kind,catalogId,title,teamName,edition,reasonCategory,currentOvr,suggestedOvr,status,createdAt,supportCount }=doc;
  return {id:_id,kind,catalogId,title,teamName,edition,reasonCategory,currentOvr,suggestedOvr,status,createdAt,
    supportCount,supported:!!actor&&doc.supporters.includes(actor._id),
    ...(withDetails?{cardId:doc.cardId,squadId:doc.squadId,author:doc.authorHandle,comment:doc.comment,
      evidenceUrl:doc.evidenceUrl,players:doc.players,reviewNote:doc.reviewNote,reviewedAt:doc.reviewedAt}:{})};
}

export function createCommunity(sqlite,{
  mongoUri=process.env.FCA_MONGODB_URI,mongoDatabase=process.env.FCA_MONGODB_DB||'fca32',database,
  publicOrigin=process.env.FCA_PUBLIC_ORIGIN,resendKey=process.env.FCA_RESEND_API_KEY,
  sender=process.env.FCA_RESEND_FROM,alertEmail=process.env.FCA_RATINGS_ALERT_EMAIL,
  adminEmails=process.env.FCA_ADMIN_EMAILS??'',fetcher=fetch,clock=Date.now,limit,
}={}) {
  const enabled=Boolean(database||mongoUri);
  const origin=originFor(publicOrigin);
  const canSend=Boolean(origin&&resendKey&&sender);
  const alerts=canSend&&emailAddress(alertEmail);
  const admins=new Set(adminEmails.split(',').map(value=>value.trim().toLowerCase()).filter(Boolean));
  const secure=origin?.protocol==='https:'||process.env.NODE_ENV==='production';
  const prefix=secure?'__Host-fca32-':'fca32-';
  const readCookie=(header,kind='account')=>{
    const name=prefix+kind+'=';
    return header?.split(';').map(item=>item.trim()).find(item=>item.startsWith(name))?.slice(name.length);
  };
  const cookie=(token='',age=0,kind='account')=>`${prefix+kind}=${token}; Path=/; Max-Age=${age}; HttpOnly; SameSite=Lax${secure?'; Secure':''}`;

  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS account_sticker_outbox (
      session TEXT PRIMARY KEY, user_id TEXT NOT NULL, catalog TEXT NOT NULL, team TEXT NOT NULL, data TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS account_sticker_pending ON account_sticker_outbox(user_id);
    CREATE TABLE IF NOT EXISTS community_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  `);
  let deviceSecret;
  if(enabled) {
    sqlite.prepare("INSERT OR IGNORE INTO community_settings VALUES ('guest-device',?)").run(randomToken());
    deviceSecret=sqlite.prepare("SELECT value FROM community_settings WHERE key='guest-device'").get().value;
  }
  function guestDevice(header,owner) {
    const [id,signature]=readCookie(header,'device')?.split('.')??[];
    const sign=value=>createHmac('sha256',deviceSecret).update(value).digest('hex');
    if(TOKEN.test(id??'')&&TOKEN.test(signature??'')&&timingSafeEqual(Buffer.from(sign(id),'hex'),Buffer.from(signature,'hex')))
      return {key:id};
    const key=TOKEN.test(owner)?owner:randomToken();
    return {key,cookie:cookie(key+'.'+sign(key),365*24*60*60,'device')};
  }
  const outboxInsert=sqlite.prepare('INSERT OR IGNORE INTO account_sticker_outbox VALUES(?,?,?,?,?)');
  const pending=sqlite.prepare('SELECT * FROM account_sticker_outbox ORDER BY rowid LIMIT 30');
  const pendingFor=sqlite.prepare('SELECT * FROM account_sticker_outbox WHERE user_id=?');
  const remove=sqlite.prepare('DELETE FROM account_sticker_outbox WHERE session=?');
  let client, ready, closed=false, working=false;
  const date=()=>new Date(clock());
  async function collections() {
    if(!enabled) fail(503,'COMMUNITY_DISABLED','Account and community services are unavailable.');
    if(!ready) ready=(async()=>{
      if(!database) client??=new MongoClient(mongoUri,{maxPoolSize:3,serverSelectionTimeoutMS:4500,
        connectTimeoutMS:4500,socketTimeoutMS:6500,waitQueueTimeoutMS:4500});
      const db=database??client.db(mongoDatabase);
      const users=db.collection('users'), tokens=db.collection('accountTokens');
      const stickers=db.collection('stickers'), suggestions=db.collection('ratingSuggestions');
      await Promise.all([
        users.createIndex({email:1},{unique:true}),
        users.createIndex({handle:1},{unique:true,partialFilterExpression:{handle:{$type:'string'}}}),
        tokens.createIndex({expiresAt:1},{expireAfterSeconds:0}),
        tokens.createIndex({linkId:1},{unique:true,sparse:true}),
        stickers.createIndex({userId:1,catalogId:1,createdAt:-1}),
        suggestions.createIndex({guestKey:1,guestSlot:1},{unique:true,partialFilterExpression:{guestKey:{$type:'string'}}}),
        suggestions.createIndex({status:1,catalogId:1,supportCount:-1,createdAt:-1}),
        suggestions.createIndex({userId:1,createdAt:-1}),suggestions.createIndex({supporters:1}),
        suggestions.createIndex({'alert.nextAt':1},{sparse:true}),
      ]);
      return {users,tokens,stickers,suggestions};
    })().catch(error=>{ready=undefined;throw error;});
    return ready;
  }

  async function withMongo(fn) {
    try {return await fn(await collections());}
    catch(error) {
      if(error instanceof RequestError) throw error;
      if(error?.name?.startsWith('Mongo')) fail(503,'COMMUNITY_UNAVAILABLE','The community database is temporarily unavailable. Try again shortly.');
      throw error;
    }
  }

  async function userFor(header) {
    const token=readCookie(header);
    if(!enabled||!TOKEN.test(token??'')) return null;
    return withMongo(async ({tokens,users})=>{
      const entry=await tokens.findOne({_id:tokenId('session',token),expiresAt:{$gt:date()}});
      return entry?users.findOne({_id:entry.userId}):null;
    });
  }
  function requireUser(user) {
    if(!user) fail(401,'SIGN_IN_REQUIRED','Sign in to continue.');
    return user;
  }
  function requireAdmin(user) {
    if(!admins.has(requireUser(user).email)) fail(403,'REVIEW_FORBIDDEN','This review queue is private.');
  }

  async function sendEmail({to,subject,text,key}) {
    const result=await fetcher('https://api.resend.com/emails',{
      method:'POST',signal:AbortSignal.timeout(4500),
      headers:{Authorization:'Bearer '+resendKey,'Content-Type':'application/json','Idempotency-Key':key},
      body:JSON.stringify({from:sender,to:[to],subject,text}),
    });
    if(!result.ok) throw new Error('Resend returned '+result.status);
  }

  async function requestLink(body,ip) {
    const email=typeof body.email==='string'?body.email.trim().toLowerCase():'';
    check(emailAddress(email),'Enter a valid email address.');
    if(!canSend) fail(503,'SIGN_IN_UNAVAILABLE','Email sign-in is not configured.');
    limit('sign-in-ip:'+ip,10,60*60_000);
    limit('sign-in-address:'+sha(email),3,LINK_MS);
    const token=randomToken(), id=tokenId('link',token);
    const url=new URL('/?community=profile',origin);
    url.hash='sign-in='+token;
    return withMongo(async ({tokens})=>{
      try {
        await sendEmail({to:email,subject:'Sign in to FCa32',
          text:'Open this link to sign in to FCa32. It expires in 15 minutes and works once.\n\n'+url.href,key:id});
      } catch {
        fail(503,'MAIL_UNAVAILABLE','The sign-in email could not be sent. Try again shortly.');
      }
      // Replace the pending link only after delivery has been accepted.
      const current={_id:'pending-link:'+sha(email)};
      await tokens.updateOne(current,{$set:{linkId:id,email,expiresAt:new Date(clock()+LINK_MS)}},{upsert:true});
      // Invalidate outstanding links sent before the pending-link slot was introduced.
      await tokens.deleteMany({email,_id:/^link:/});
      return {sent:true};
    });
  }

  function invalidLink() {
    fail(400,'LINK_EXPIRED','This sign-in link is invalid, expired, or already used. Request a new one.');
  }

  function pendingLink(token) {
    if(typeof token!=='string'||!TOKEN.test(token)) invalidLink();
    const id=tokenId('link',token);
    return {$or:[{linkId:id},{_id:id}],expiresAt:{$gt:date()}};
  }

  async function checkLink(body,ip) {
    limit('check-sign-in:'+ip,24,60_000);
    const query=pendingLink(body.token);
    if(!await withMongo(({tokens})=>tokens.findOne(query,{projection:{_id:1}}))) invalidLink();
    return {valid:true};
  }

  async function confirmLink(body,ip,header) {
    limit('confirm-sign-in:'+ip,24,60_000);
    const query=pendingLink(body.token);
    return withMongo(async ({tokens,users})=>{
      const link=await tokens.findOneAndDelete(query);
      if(!link) invalidLink();
      const key={email:link.email};
      let user;
      try {user=await users.findOneAndUpdate(key,{$setOnInsert:{_id:randomUUID(),email:link.email,createdAt:date()}},
        {upsert:true,returnDocument:'after'});}
      catch(error) {if(!duplicate(error)) throw error;user=await users.findOne(key);}
      const token=randomToken();
      await tokens.insertOne({_id:tokenId('session',token),userId:user._id,expiresAt:new Date(clock()+SESSION_MS)});
      const previous=readCookie(header);
      if(TOKEN.test(previous??'')) await tokens.deleteOne({_id:tokenId('session',previous)});
      return {data:{user:visibleAccount(user,admins)},cookie:cookie(token,SESSION_MS/1000)};
    });
  }

  async function chooseHandle(body,user) {
    requireUser(user);
    const handle=cleanText(body.handle,'handle',24).toLowerCase();
    check(/^[a-z0-9_]{3,24}$/.test(handle),'Use 3–24 letters, numbers or underscores.');
    return withMongo(async ({users})=>{
      let updated;
      try {updated=await users.findOneAndUpdate({_id:user._id,handle:{$exists:false}},{$set:{handle}},{returnDocument:'after'});}
      catch(error) {if(!duplicate(error)) throw error;fail(409,'HANDLE_TAKEN','This handle is already in use.');}
      if(!updated) fail(409,'HANDLE_SET','Your handle is already set.');
      return {user:visibleAccount(updated,admins)};
    });
  }

  async function submit(body,user,owner,ip,lookup,kind) {
    if(kind==='squad') requireUser(user);
    limit('rating-ip:'+ip,12,60_000);
    limit('rating-author:'+(user?user._id:owner),8,60_000);
    const comment=cleanText(body.comment,'reason',1000);
    const evidenceUrl=evidence(body.evidenceUrl);
    let target;
    if(kind==='card') {
      const cardId=cleanText(body.cardId,'card ID',220);
      const card=lookup.card(cardId);
      check(card,'Choose an existing player card.');
      const category=body.reasonCategory;
      check(reasons.includes(category),'Choose a valid reason.');
      const suggestedOvr=number(body.suggestedOvr,'Rating',1,99);
      if(suggestedOvr!==undefined&&category==='ovr_too_low') check(suggestedOvr>card.ovr,'Suggest a rating above the current OVR.');
      if(suggestedOvr!==undefined&&category==='ovr_too_high') check(suggestedOvr<card.ovr,'Suggest a rating below the current OVR.');
      target={cardId,catalogId:card.competition,title:card.player_name,teamName:card.team_name,edition:card.edition,
        reasonCategory:category,currentOvr:card.ovr,suggestedOvr};
    } else {
      const squadId=cleanText(body.squadId,'squad ID',200);
      const squad=lookup.squad(squadId);
      check(squad,'Choose an archived club or national team and season.');
      check(Array.isArray(body.players)&&body.players.length>0&&body.players.length<=35,'Provide 1–35 players.');
      const players=body.players.map(player=>{
        check(player&&typeof player==='object'&&!Array.isArray(player)&&roles.includes(player.position),'Choose a valid player position.');
        return {name:cleanText(player.name,'player name',100),position:player.position,
          games:number(player.games,'Games',0,100),goals:number(player.goals,'Goals',0,300),
          suggestedOvr:number(player.suggestedOvr,'Rating',1,99),reason:cleanText(player.reason,'player reason',240,false)};
      });
      target={squadId,catalogId:squadId.split('/')[0],title:squad.team_name,teamName:squad.team_name,edition:squad.edition,players};
    }
    const doc={_id:randomUUID(),kind,...target,comment,evidenceUrl,status:'queued',createdAt:date(),supporters:[],supportCount:0,
      ...(user?{userId:user._id,authorHandle:user.handle}:{guestKey:owner}),
      ...(alerts?{alert:{nextAt:date(),attempts:0}}:{})};
    return withMongo(async ({suggestions})=>{
      if(user) await suggestions.insertOne(doc,{ignoreUndefined:true});
      else {
        const used=new Set((await suggestions.find({guestKey:owner},{projection:{guestSlot:1}}).toArray()).map(row=>row.guestSlot));
        let inserted=false;
        for(let slot=1;slot<=GUEST_LIMIT;slot++) {
          if(used.has(slot)) continue;
          try {await suggestions.insertOne({...doc,guestSlot:slot},{ignoreUndefined:true});inserted=true;break;}
          catch(error) {if(!duplicate(error)) throw error;}
        }
        if(!inserted) fail(429,'GUEST_LIMIT','This browser has used all 5 guest rating suggestions. Sign in to send another.');
      }
      return {id:doc._id,disputeId:doc._id,submittedAt:doc.createdAt,status:doc.status};
    });
  }

  async function list(params,user,kind,lookup) {
    if(kind==='mine') requireUser(user);
    if(kind==='review') requireAdmin(user);
    const catalogId=params.get('catalogId');
    if(catalogId) check(lookup.catalog(catalogId),'Choose a valid competition.');
    const tab=params.get('tab')??'queue';
    check(['queue','under_review','reviewed','all'].includes(tab),'Choose a valid queue.');
    const filter={...(catalogId?{catalogId}:{}),
      ...(tab==='all'?{}:{status:tab==='queue'?'queued':tab==='reviewed'?{$in:['approved','declined']}:tab})};
    const clauses=[];
    if(kind==='mine') clauses.push({$or:[{userId:user._id},{supporters:user._id}]});
    const query=params.get('search')?.trim().slice(0,80);
    if(query) {
      const pattern=safeRegex(query);
      clauses.push({$or:[{title:pattern},{teamName:pattern},{edition:pattern}]});
    }
    if(clauses.length) filter.$and=clauses;
    const page=Number(params.get('page')??1);
    check(Number.isInteger(page)&&page>=1&&page<=1000,'Choose a valid page.');
    return withMongo(async ({suggestions})=>{
      const rows=await suggestions.find(filter).sort({supportCount:-1,createdAt:-1,_id:1}).skip((page-1)*25).limit(26).toArray();
      return {items:rows.slice(0,25).map(row=>suggestionView(row,user,kind!=='public')),more:rows.length>25};
    });
  }

  async function support(id,user) {
    requireUser(user);
    return withMongo(async ({suggestions})=>{
      const item=await suggestions.findOneAndUpdate({_id:id,status:{$in:statuses.slice(0,2)},supporters:{$ne:user._id}},
        {$addToSet:{supporters:user._id},$inc:{supportCount:1}},{returnDocument:'after'})
        ??await suggestions.findOne({_id:id});
      if(!item) fail(404,'SUGGESTION_NOT_FOUND','This suggestion was not found.');
      if(!item.supporters.includes(user._id)) fail(409,'SUGGESTION_REVIEWED','This suggestion has already been reviewed.');
      return suggestionView(item,user,false);
    });
  }

  async function review(id,body,user) {
    requireAdmin(user);
    check(statuses.slice(1).includes(body.status),'Choose a valid review outcome.');
    const note=cleanText(body.note,'review note',1000,body.status!=='under_review');
    const current=body.status==='under_review'?['queued']:statuses.slice(0,2);
    return withMongo(async ({suggestions})=>{
      const updated=await suggestions.findOneAndUpdate({_id:id,status:{$in:current}},
        {$set:{status:body.status,reviewNote:note??null,reviewedAt:date(),reviewedBy:user._id}},{returnDocument:'after'});
      if(!updated) fail(409,'REVIEW_CHANGED','This suggestion is unavailable or has already been reviewed. Refresh the queue.');
      return suggestionView(updated,user,true);
    });
  }

  async function handle(method,path,params,body,owner,ip,header,lookup) {
    if(path==='/account'&&method==='GET') {
      const user=await userFor(header);
      return {data:{enabled,canSend,user:visibleAccount(user,admins)},
        cookie:enabled&&!user?guestDevice(header,owner).cookie:undefined};
    }
    if(path==='/account/sign-in'&&method==='POST') return {status:202,data:await requestLink(body,ip)};
    if(path==='/account/sign-in/check'&&method==='POST') return {data:await checkLink(body,ip)};
    if(path==='/account/sign-in/confirm'&&method==='POST') return confirmLink(body,ip,header);
    if(path==='/account/sign-out'&&method==='POST') {
      const token=readCookie(header);
      if(enabled&&TOKEN.test(token??'')) await withMongo(({tokens})=>tokens.deleteOne({_id:tokenId('session',token)}));
      return {data:{user:null},cookie:cookie()};
    }
    const user=await userFor(header);
    if(path==='/account/handle'&&method==='POST') return {data:await chooseHandle(body,user)};
    if(path==='/ratings'&&method==='GET') return {data:await list(params,user,'public',lookup)};
    if(path==='/ratings/mine'&&method==='GET') return {data:await list(params,user,'mine',lookup)};
    if(path==='/ratings/review'&&method==='GET') return {data:await list(params,user,'review',lookup)};
    if(method==='POST'&&(path==='/disputes'||path==='/ratings/squads')) {
      const device=!user&&enabled?guestDevice(header,owner):null;
      return {status:202,data:await submit(body,user,device?.key??owner,ip,lookup,path==='/disputes'?'card':'squad'),
        cookie:device?.cookie};
    }
    const action=/^\/ratings\/([a-f0-9-]{36})\/(support|review)$/.exec(path);
    if(action&&method==='POST') return {data:await (action[2]==='support'?support(action[1],user):review(action[1],body,user))};
    const stickerId=path.slice('/account/stickers/'.length);
    if(path.startsWith('/account/stickers/')&&method==='GET'&&ID.test(stickerId)) {
      requireUser(user);
      const data=await withMongo(async ({stickers})=>{
        const found=await stickers.findOne({_id:stickerId,userId:user._id});
        return found?.data;
      })??JSON.parse(sqlite.prepare('SELECT data FROM account_sticker_outbox WHERE session=? AND user_id=?')
        .get(stickerId,user._id)?.data??'null');
      if(!data) fail(404,'STICKER_NOT_FOUND','This sticker is not in your album.');
      return {data:{...data,seed:data.seedNumber?'Seed #'+data.seedNumber:undefined}};
    }
    fail(404,'NOT_FOUND','Endpoint was not found.');
  }

  function saveSticker(userId,catalogId,teamId,result) {
    if(enabled&&userId) outboxInsert.run(result.stickerId,userId,catalogId,teamId,JSON.stringify(result));
  }

  async function copyStickers(stickers,rows) {
    if(!rows.length) return;
    await stickers.bulkWrite(rows.map(row=>{
      const data=JSON.parse(row.data);
      return {updateOne:{filter:{_id:row.session},update:{$setOnInsert:{userId:row.user_id,catalogId:row.catalog,
        teamId:row.team,createdAt:new Date(data.createdAt),data}},upsert:true}};
    }),{ordered:false});
    if(!closed) for(const row of rows) remove.run(row.session);
  }

  async function stickerRows(user,catalogId,summary=false) {
    if(!user) return [];
    const filter={userId:user._id,...(catalogId?{catalogId}:{})};
    return withMongo(async ({stickers})=>{
      const local=pendingFor.all(user._id);
      const projection=summary?{_id:1,catalogId:1,teamId:1,'data.stickerId':1,'data.seedNumber':1,'data.isChampion':1,
        'data.outcomeHeadline':1,'data.finalLeaguePosition':1,'data.wins':1,'data.draws':1,'data.losses':1,'data.featuredEdition':1,'data.createdAt':1}
        :{_id:1,catalogId:1,teamId:1,'data.createdAt':1,'data.lineup.card.player_id':1,'data.lineup.card.player_name':1,
          'data.lineup.card.date_of_birth':1,'data.lineup.tournamentGoals':1,'data.lineup.tournamentAssists':1};
      const saved=await stickers.find(filter,{projection}).sort({createdAt:-1,_id:1}).toArray();
      const rows=new Map(saved.map(row=>[row._id,{comp:row.catalogId,team:row.teamId,data:row.data}]));
      for(const row of local) if(!rows.has(row.session)&&(!catalogId||catalogId===row.catalog))
        rows.set(row.session,{comp:row.catalog,team:row.team,data:JSON.parse(row.data)});
      return [...rows.values()].sort((a,b)=>b.data.createdAt.localeCompare(a.data.createdAt));
    });
  }

  async function deliverAlert(suggestions) {
    const item=await suggestions.findOneAndUpdate({'alert.nextAt':{$lte:date()}},
      {$inc:{'alert.attempts':1},$set:{'alert.nextAt':new Date(clock()+2*60_000)}},
      {sort:{'alert.nextAt':1},returnDocument:'after'});
    if(!item) return;
    const url=new URL('/?community=review',origin);
    try {
      await sendEmail({to:alertEmail,subject:'New FCa32 ratings suggestion',
        text:`${item.title} · ${item.teamName} · ${item.edition}\n\nOpen the private review queue\n${url.href}`,
        key:'rating:'+item._id});
      await suggestions.updateOne({_id:item._id},{$unset:{'alert.nextAt':''},$set:{'alert.sentAt':date()}});
    } catch {
      const nextAt=new Date(clock()+Math.min(6*60*60_000,60_000*2**Math.min(item.alert.attempts,9)));
      await suggestions.updateOne({_id:item._id},{$set:{'alert.nextAt':nextAt}});
    }
  }

  async function sync() {
    if(!enabled||closed||working) return;
    working=true;
    try {
      const rows=pending.all();
      if(!rows.length&&!alerts) return;
      const {stickers,suggestions}=await collections();
      if(closed) return;
      await copyStickers(stickers,rows);
      if(alerts&&!closed) await deliverAlert(suggestions);
    } catch { /* Keep pending writes available for the next pass. */ }
    finally {working=false;}
  }
  const timer=setInterval(()=>void sync(),5000).unref();
  function close() {
    closed=true;
    clearInterval(timer);
    void client?.close().catch(()=>{});
  }
  return {enabled,handle,userFor,stickerRows,saveSticker,sync,close};
}
