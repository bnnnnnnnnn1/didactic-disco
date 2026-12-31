// Ew Smash backend. Node 18+.  npm i ws@8.18.0 && node server.js
// Serves ew_smash.html from this folder and relays messages between players over /ws.
const http=require('http'),fs=require('fs'),path=require('path'),{WebSocketServer}=require('ws');
const PORT=Number(process.env.PORT)||3000,PAGE=path.join(__dirname,'ew_smash.html');
const MAX_BYTES=4096,MAX_CLIENTS=500,MAX_PER_SEC=400,HEARTBEAT=10000,ID=/^[\w-]{1,40}$/;

// ---- mailbox: survives restarts only if DATA_DIR is on a persistent disk ----
const FILE=path.join(process.env.DATA_DIR||__dirname,'mail.json'),BOXED=/^ewsmash-vx4f-[A-Z2-9]{6}$/;
const MAIL_KEEP=200,MAIL_DAYS=90,MAX_BOXES=5000,POSTS_PER_10S=20,TYPES=['req','acc','inv','msg'];
let db={keys:{},box:{}},dirty=false;
try{db=JSON.parse(fs.readFileSync(FILE,'utf8'))}catch(e){if(e.code!='ENOENT'){console.error('cannot read '+FILE+': '+e.message);process.exit(1)}}
function save(){if(!dirty)return;dirty=false;try{fs.writeFileSync(FILE+'.tmp',JSON.stringify(db));fs.renameSync(FILE+'.tmp',FILE)}catch(e){dirty=true;console.error(e.message)}}
setInterval(save,2000);for(const s of['SIGINT','SIGTERM'])process.on(s,()=>{save();process.exit(0)});
const hash=k=>require('crypto').createHash('sha256').update(k).digest('hex');
const fresh=id=>(db.box[id]||[]).filter(m=>Date.now()-m.at<MAIL_DAYS*864e5);

const server=http.createServer((req,res)=>{
  const url=req.url.split('?')[0];
  if(url=='/health')return res.end('ok');
  if(url!='/'&&url!='/ew_smash.html'){res.writeHead(404);return res.end()}
  fs.createReadStream(PAGE).on('error',()=>{res.writeHead(500);res.end('ew_smash.html missing')})
    .once('open',()=>res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-cache'})).pipe(res);
});

const players=new Map(); // id -> socket
const wss=new WebSocketServer({server,path:'/ws',maxPayload:MAX_BYTES});
const send=(ws,m)=>ws.readyState===1&&ws.send(JSON.stringify(m));

wss.on('connection',ws=>{
  ws.alive=true;ws.count=0;ws.posts=0;ws.peers=new Map();
  ws.on('pong',()=>ws.alive=true);
  ws.on('error',()=>{}); // an oversized or broken frame closes only this socket
  ws.on('message',raw=>{
    if(++ws.count>MAX_PER_SEC)return ws.terminate();
    let m;try{m=JSON.parse(raw)}catch{return}
    if(!m||typeof m!='object')return;
    if(!ws.id){
      if(m.k!='hello'||!ID.test(m.id)||wss.clients.size>MAX_CLIENTS)return ws.close();
      if(players.has(m.id))return send(ws,{k:'taken'});
      if(BOXED.test(m.id)){ // the first key to claim a code owns its mail
        if(typeof m.key!='string'||m.key.length<16)return ws.close();
        if(db.keys[m.id]&&db.keys[m.id]!==hash(m.key))return send(ws,{k:'taken'});
        if(!db.keys[m.id]){if(Object.keys(db.keys).length>=MAX_BOXES)return ws.close();db.keys[m.id]=hash(m.key);dirty=true}
      }
      ws.id=m.id;ws.owner=BOXED.test(m.id);players.set(ws.id,ws);send(ws,{k:'ready'});
      if(ws.owner&&db.box[ws.id])send(ws,{k:'mail',items:fresh(ws.id)});
      return;
    }
    if(m.k=='post'){
      if(!ws.owner||!BOXED.test(m.to)||!TYPES.includes(m.t)||typeof m.text!='string'||++ws.posts>POSTS_PER_10S)return;
      if(!db.box[m.to]&&Object.keys(db.box).length>=MAX_BOXES)return;
      const ref=String(m.ref||'').slice(0,32);if(!ref)return;
      const item={i:ws.id+':'+ref, // a retried post keeps its id, so it cannot show up twice
        from:ws.id,n:String(m.n||'Player').slice(0,12),t:m.t,text:m.text.slice(0,200),at:Date.now()};
      db.box[m.to]=[...fresh(m.to).filter(x=>x.i!==item.i),item].slice(-MAIL_KEEP);dirty=true;
      const p=players.get(m.to);if(p)send(p,{k:'mail',items:[item]});send(ws,{k:'sent',ref});return;
    }
    if(m.k=='got'){
      if(ws.owner&&Array.isArray(m.ids)&&db.box[ws.id]){db.box[ws.id]=db.box[ws.id].filter(x=>!m.ids.includes(x.i));dirty=true}
      return;
    }
    if(m.k=='release'){if(players.get(ws.id)===ws)players.delete(ws.id);return}
    // keep talking to an existing opponent even after they release their matchmaking id
    const known=m.k!='open'&&ws.peers.get(m.to),to=known&&known.readyState===1?known:players.get(m.to);
    if(!to)return send(ws,{k:'gone',c:m.c,f:m.to});
    ws.peers.set(m.to,to);to.peers.set(ws.id,ws);
    send(to,{k:m.k,c:m.c,d:m.d,f:ws.id}); // sender id comes from the server, so it cannot be faked
  });
  ws.on('close',()=>{
    if(!ws.id)return;
    if(players.get(ws.id)===ws)players.delete(ws.id);
    for(const p of ws.peers.values())if(p.peers.get(ws.id)===ws){p.peers.delete(ws.id);send(p,{k:'left',f:ws.id})}
  });
});

setInterval(()=>wss.clients.forEach(ws=>{if(!ws.alive)return ws.terminate();ws.alive=false;ws.ping()}),HEARTBEAT);
setInterval(()=>wss.clients.forEach(ws=>ws.count=0),1000);
setInterval(()=>wss.clients.forEach(ws=>ws.posts=0),10000);
server.listen(PORT,()=>console.log('Ew Smash on http://localhost:'+PORT));
