// Ew Smash backend. Node 18+.  npm i ws@8.18.0 && node server.js
// Serves ew_smash.html from this folder and relays messages between players over /ws.
const http=require('http'),fs=require('fs'),path=require('path'),{WebSocketServer}=require('ws');
const PORT=Number(process.env.PORT)||3000,PAGE=path.join(__dirname,'ew_smash.html');
const MAX_BYTES=4096,MAX_CLIENTS=500,MAX_PER_SEC=400,HEARTBEAT=10000,ID=/^[\w-]{1,40}$/;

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
  ws.alive=true;ws.count=0;ws.peers=new Set();
  ws.on('pong',()=>ws.alive=true);
  ws.on('error',()=>{}); // an oversized or broken frame closes only this socket
  ws.on('message',raw=>{
    if(++ws.count>MAX_PER_SEC)return ws.terminate();
    let m;try{m=JSON.parse(raw)}catch{return}
    if(!m||typeof m!='object')return;
    if(!ws.id){
      if(m.k!='hello'||!ID.test(m.id)||wss.clients.size>MAX_CLIENTS)return ws.close();
      if(players.has(m.id))return send(ws,{k:'taken'});
      ws.id=m.id;players.set(ws.id,ws);return send(ws,{k:'ready'});
    }
    const to=players.get(m.to);
    if(!to)return send(ws,{k:'gone',c:m.c,f:m.to});
    ws.peers.add(to.id);to.peers.add(ws.id);
    send(to,{k:m.k,c:m.c,d:m.d,f:ws.id}); // sender id comes from the server, so it cannot be faked
  });
  ws.on('close',()=>{
    if(!ws.id||players.get(ws.id)!==ws)return;
    players.delete(ws.id);
    for(const id of ws.peers){const p=players.get(id);if(p){p.peers.delete(ws.id);send(p,{k:'left',f:ws.id})}}
  });
});

setInterval(()=>wss.clients.forEach(ws=>{if(!ws.alive)return ws.terminate();ws.alive=false;ws.ping()}),HEARTBEAT);
setInterval(()=>wss.clients.forEach(ws=>ws.count=0),1000);
server.listen(PORT,()=>console.log('Ew Smash on http://localhost:'+PORT));
