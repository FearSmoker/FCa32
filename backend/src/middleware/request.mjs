import { createHash } from 'node:crypto';

const LIMIT=16_384;
export const sha=value=>createHash('sha256').update(value).digest('hex');
export const errors={invalid:'INVALID_REQUEST',notFound:'SESSION_NOT_FOUND',state:'INVALID_STATE'};
export class RequestError extends Error {
  constructor(status,code,message) { super(message); this.status=status;this.code=code; }
}
export const fail=(status,code,message)=>{ throw new RequestError(status,code,message); };
export const check=(test,message)=>{ if(!test) fail(400,errors.invalid,message); };

export function rateLimiter() {
  const buckets=new Map();
  let cleanup=0;
  return (key,limit,period)=>{
    const time=Date.now();
    if(time-cleanup>60_000) {
      for(const [k,b] of buckets) if(b.until<=time) buckets.delete(k);
      cleanup=time;
    }
    let bucket=buckets.get(key);
    if(!bucket||bucket.until<=time) {
      if(buckets.size>=25_000) {
        const error=new RequestError(429,'RATE_LIMITED','The server is busy. Try again shortly.');
        error.retryAfter=60;
        throw error;
      }
      bucket={count:0,until:time+period};buckets.set(key,bucket);
    }
    if(++bucket.count>limit) {
      const error=new RequestError(429,'RATE_LIMITED','Too many requests. Try again shortly.');
      error.retryAfter=Math.max(1,Math.ceil((bucket.until-time)/1000));
      throw error;
    }
  };
}
export async function payload(req,limit=LIMIT) {
  if(Number(req.headers['content-length'])>limit) fail(413,'INVALID_REQUEST','Request body is too large.');
  const json=/^application\/json(?:;|$)/i.test(req.headers['content-type']??'');
  const chunks=[];
  let bytes=0;
  for await(const chunk of req.iterator({destroyOnReturn:false})) {
    bytes+=chunk.length;
    if(bytes>limit) fail(413,'INVALID_REQUEST','Request body is too large.');
    if(!json) fail(415,'INVALID_REQUEST','Send application/json.');
    chunks.push(chunk);
  }
  if(!bytes) return {};
  const text=Buffer.concat(chunks).toString('utf8');
  let body;
  try {body=JSON.parse(text);} catch {fail(400,errors.invalid,'Invalid JSON request.');}
  check(body&&typeof body==='object'&&!Array.isArray(body),'Invalid JSON object.');
  return body;
}
