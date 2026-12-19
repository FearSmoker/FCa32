import { createServer } from 'node:http';
import { isIP } from 'node:net';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { RequestError, fail, payload, rateLimiter, sha } from './middleware/request.mjs';
import { contentSecurityPolicy, realPath, staticFile } from './middleware/static.mjs';
import { createGameRoutes } from './routes/game.mjs';

const normalizeIp=value=>value.startsWith('::ffff:')&&isIP(value.slice(7))===4?value.slice(7):value;

export function createApp({statePath=process.env.FCA_STATE_FILE||fileURLToPath(new URL('../db/.fca-state/game.sqlite',import.meta.url)),
  dist=fileURLToPath(new URL('../../frontend/dist',import.meta.url)), origins=(process.env.FCA_ALLOWED_ORIGINS??'').split(',').map(x=>x.trim()).filter(Boolean),
  trustedProxies=(process.env.FCA_TRUST_PROXY_IPS??'').split(',').map(x=>x.trim()).filter(Boolean),clock=Date.now,
  recapOptions,communityOptions,leagueDefinitions}={}) {
  const limit=rateLimiter();
  const game=createGameRoutes({statePath,clock,limit,recapOptions,communityOptions,leagueDefinitions});
  let staticRoot=realPath(dist);
  const csp=contentSecurityPolicy(process.env.VITE_API_BASE_URL);
  const proxyIps=new Set(trustedProxies.filter(isIP).map(normalizeIp));
  const server=createServer({requestTimeout:15_000,headersTimeout:10_000,connectionsCheckingInterval:1_000,maxHeaderSize:8192},async(req,res)=>{
    const method=req.method??'GET';
    const peer=normalizeIp(req.socket.remoteAddress??'unknown');
    const forwarded=proxyIps.has(peer)?req.headers['x-forwarded-for']?.split(',').at(-1)?.trim():undefined;
    const ip=forwarded&&isIP(forwarded)?normalizeIp(forwarded):peer;
    const receivedAt=performance.now();
    const send=(status,data)=>{
      const json=JSON.stringify(data);
      if(!req.complete) res.setHeader('Connection','close');
      res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store',
        'Server-Timing':`app;dur=${(performance.now()-receivedAt).toFixed(1)}`});
      res.end(json);
    };
    try {
      res.setHeader('X-Content-Type-Options','nosniff');
      res.setHeader('Referrer-Policy','same-origin');
      res.setHeader('X-Frame-Options','DENY');
      res.setHeader('Permissions-Policy','camera=(), microphone=(), geolocation=()');
      const url=new URL(req.url??'/','http://localhost');
      const policy=req.headers.origin;
      const hosts=[`http://${req.headers.host}`,`https://${req.headers.host}`];
      if(!url.pathname.startsWith('/api/')) {
        res.setHeader('Content-Security-Policy',csp);
        if(!staticRoot) staticRoot=realPath(dist);
        if((method==='GET'||method==='HEAD')&&staticFile(decodeURIComponent(url.pathname),res,staticRoot,method)) return;
        fail(404,'NOT_FOUND','Page was not found. Build the frontend or use the Vite dev server.');
      }
      res.setHeader('Vary','Origin');
      if(policy&&origins.includes(policy)) {
        res.setHeader('Access-Control-Allow-Origin',policy);
        res.setHeader('Access-Control-Allow-Credentials','true');
        res.setHeader('Access-Control-Expose-Headers','Retry-After, Server-Timing');
      }
      if(policy&&!hosts.includes(policy)&&!origins.includes(policy)) fail(403,'INVALID_ORIGIN','This origin is not authorized.');
      limit('all:'+ip,1800,60_000);
      if(method==='OPTIONS') {
        res.writeHead(204,{'Access-Control-Allow-Methods':'GET, POST, PATCH, OPTIONS',
          'Access-Control-Allow-Headers':'Content-Type, Authorization','Access-Control-Max-Age':'600'});
        return res.end();
      }
      if(!['GET','POST','PATCH'].includes(method)) {
        res.setHeader('Allow','GET, POST, PATCH, OPTIONS');
        fail(405,'METHOD_NOT_ALLOWED','Use GET, POST, PATCH, or OPTIONS.');
      }
      const path=url.pathname.replace(/^\/api\/v1(?=\/)/,'');
      const token=/^Bearer ([a-zA-Z0-9_-]{32,128})$/.exec(req.headers.authorization??'')?.[1];
      const publicRead=method==='GET'&&(path==='/bootstrap'||path==='/health'||path==='/album'||
        path==='/account'||path==='/ratings'||path.startsWith('/archive/'));
      if(!token&&!publicRead) fail(401,'UNAUTHORIZED','A browser session token is required.');
      const owner=token?sha(token):'anonymous';
      if(!publicRead) limit('owner:'+owner,240,60_000);
      const body=method==='GET'?{}:await payload(req,path==='/ratings/squads'?65_536:undefined);
      const {status,data,cookie}=await game.handle(method,path,url.searchParams,body,owner,ip,req.headers.cookie);
      if(cookie) res.setHeader('Set-Cookie',cookie);
      send(status,data);
    } catch(error) {
      if(res.destroyed||res.headersSent) return;
      if(error.retryAfter) res.setHeader('Retry-After',String(error.retryAfter));
      if(error instanceof RequestError) send(error.status,{code:error.code,message:error.message});
      else if(error instanceof URIError||error instanceof TypeError&&error.code==='ERR_INVALID_ARG_VALUE')
        send(400,{code:'INVALID_REQUEST',message:'Invalid request URL.'});
      else {
        console.error(error);
        send(500,{code:'SERVER_ERROR',message:'The server could not complete this request.'});
      }
    }
  });
  game.attachBattle(server,origins);
  server.on('close',game.close);
  return server;
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  const port=Number(process.env.PORT??8000), host=process.env.HOST??'127.0.0.1';
  createApp({recapOptions:{logConnections:true}}).listen(port,host,()=>console.log(`FCa32 listening at http://${host}:${port}`));
}
