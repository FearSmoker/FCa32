import { createReadStream, statSync, realpathSync } from 'node:fs';
import { extname, resolve, sep } from 'node:path';

const formats={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8',
  '.json':'application/json','.svg':'image/svg+xml','.png':'image/png','.webp':'image/webp','.ico':'image/x-icon','.woff2':'font/woff2'};
export function realPath(path) {
  try {return realpathSync(path);}
  catch(error) {
    if(['ENOENT','ENOTDIR','ELOOP'].includes(error.code)) return null;
    throw error;
  }
}
export function staticFile(path,res,dist,method) {
  if(!dist||path.includes('\0')||path.split('/').some(part=>part.startsWith('.'))) return false;
  const extension=extname(path)||'.html', contentType=formats[extension];
  if(!contentType) return false;
  const file=resolve(dist,'.'+path);
  if(file!==dist&&!file.startsWith(dist+sep)) return false;
  const target=realPath(extname(path)?file:resolve(dist,'index.html'));
  if(!target?.startsWith(dist+sep)) return false;
  const stats=statSync(target);
  if(!stats.isFile()) return false;
  res.writeHead(200,{'Content-Type':contentType,'Content-Length':stats.size,
    'Cache-Control':path.startsWith('/assets/')?'public, max-age=31536000, immutable':'no-cache'});
  if(method==='HEAD') res.end();else createReadStream(target).on('error',()=>res.destroy()).pipe(res);
  return true;
}
export function contentSecurityPolicy(apiBase) {
  const connections=["'self'"];
  if(apiBase) {
    const api=URL.parse(apiBase);
    if(api&&['https:','http:'].includes(api.protocol)) connections.push(api.origin);
  }
  return [
    "default-src 'self'", "script-src 'self'", "object-src 'none'", "base-uri 'none'",
    "frame-ancestors 'none'", "form-action 'self'", "img-src 'self' data: blob:",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com", 'connect-src '+connections.join(' '),
  ].join('; ');
}
