import { Page, attachOffers, comparison, decision, eleven, handCode, type Menu } from './reader.mjs'

import { recalled, remember } from './verified-cache.ts'
import { SessionRequestError } from '../session-error.ts'

export const release = process.env.NEXT_PUBLIC_VEGA_SHA256
const base = process.env.NEXT_PUBLIC_VEGA_URL?.replace(/\/$/, '')
export const localVega = !!base && !!release && /^[a-f0-9]{64}$/.test(release)
type Part = [number,number,number,string]
type Pack = {length:number; source:string; index:[number,number,string]}
type Catalog = {
  format:number; complete:boolean
  ordinary:Record<string,Pack>
  openings:{length:number; entries:Record<string,Part>}
  eleven:{length:number; entries:Record<string,Part>}
}
type Index = { format:number; score:number[]; tc:number; strategy:string; entries:Record<string,[Part,Part]> }
export type Holding = { score:number[]; tc:number; seat:number; cards:number[] }
export type Policy = (events:string[], compare?:boolean) => Menu | null

// Bound resident pages and deduplicate concurrent reads. A failed promise must never poison a retry.
function cache<T>(capacity:number) {
  const values = new Map<string,Promise<T>>()
  return (key:string, create:()=>Promise<T>) => {
    const prior = values.get(key)
    if (prior) values.delete(key)
    const value = prior ?? create()
    values.set(key,value)
    if (values.size > capacity) values.delete(values.keys().next().value!)
    void value.catch(() => { if (values.get(key) === value) values.delete(key) })
    return value
  }
}
const catalogs = cache<Catalog>(1)
const indices = cache<Index>(4)
const pages = cache<Policy>(6)
const endgames = cache<Index>(3)
const invalid = () => new SessionRequestError('Invalid Vega asset','VEGA_DATA_UNAVAILABLE')
async function bounded(body:ReadableStream<Uint8Array> | null, limit:number) {
  if (!body || limit > 4*1024*1024 || limit < 0) throw invalid()
  const stream = body.getReader()
  const chunks: Uint8Array<ArrayBuffer>[] = []
  let n=0
  for (;;) {
    const {value,done} = await stream.read()
    if (done) break
    n+=value.length
    if (n>limit) { await stream.cancel(); throw invalid() }
    chunks.push(value.slice())
  }
  return new Blob(chunks).arrayBuffer()
}

async function read(file:string, sha:string, range?:[number,number,number]) {
  if (!localVega) throw invalid()
  const [start,n,size]=range ?? [0,1024*1024,0]
  if (![start,n,size].every(Number.isSafeInteger) || start<0 || n<=0 || n>2**21 || (range && start+n>size)) throw invalid()
  if(sha) {
    const hit=await recalled(sha,bounded,verify)
    if(hit && (!range || hit.byteLength===n)) return hit
  }
  const span=start+'-'+(start+n-1)
  // Retry one interrupted transfer, including failures while reading the
  // body. A malformed range, rejected request or digest mismatch fails closed.
  for(let attempt=0;attempt<2;attempt++) {
    try {
      const response=await fetch(base+'/'+file, {
        headers: range ? {Range:'bytes='+span} : {}, credentials:'omit', redirect:'error',
        signal:AbortSignal.timeout(15000), cache:'no-store',
      })
      if (range ? response.status!==206 || response.headers.get('Content-Range')!=='bytes '+span+'/'+size : response.status!==200) {
        await response.body?.cancel()
        if(response.status>=500) throw Error('Transfer failed')
        throw invalid()
      }
      const data=await bounded(response.body,n)
      if(range && data.byteLength!==n) throw Error('Short transfer')
      if(sha) {
        await verify(data,sha)
        await remember(sha,data,release!)
      }
      return data
    } catch(error) {
      if(error instanceof SessionRequestError) throw error
      if(attempt || (typeof navigator!=='undefined' && navigator.onLine===false)) break
      await new Promise(resolve=>setTimeout(resolve,200))
    }
  }
  throw invalid()
}
async function verify(data:ArrayBuffer,sha:string) {
  const digest=new Uint8Array(await crypto.subtle.digest('SHA-256',data))
  if(Array.from(digest,b=>b.toString(16).padStart(2,'0')).join('')!==sha) throw invalid()
}
const json = (data:ArrayBuffer) => JSON.parse(new TextDecoder().decode(data))
async function unpack(file:string,size:number,[offset,len,bytes,digest]:Part) {
  const data=await read(file,digest,[offset,len,size])
  return inflate(data,bytes)
}
async function inflate(data:ArrayBuffer,bytes:number) {
  const decoded=await bounded(new Blob([data]).stream().pipeThrough(new DecompressionStream('gzip')),bytes)
  if (bytes!==2**22 && decoded.byteLength!==bytes) throw invalid()
  return decoded
}
export function warmVega() {
  return catalogs('root',async()=>{
    const root:Catalog=json(await read('release.json',release!))
    const preview = process.env.NODE_ENV !== 'production' && ['localhost','127.0.0.1'].includes(new URL(base!).hostname)
    if (root.format!==2 || (!preview && (!root.complete || Object.keys(root.ordinary).length!==1089)) ||
        Object.keys(root.eleven.entries).length!==207 || Object.keys(root.openings.entries).length!==Object.keys(root.ordinary).length) throw invalid()
    return root
  })
}
// A fixed Practice setup identifies the index before dealing. Warming
// this public information saves one serial round trip, without a speculative
// download for any private holding.
export async function warmPosition(score:number[],tc:number) {
  const root=await warmVega()
  const key=[...score,tc].join('-')
  if(score.includes(11)) await getEleven(root,key,score,tc)
  else if(root.ordinary[key]) await getIndex(root.ordinary[key],key,score,tc)
}

function getEleven(root:Catalog,key:string,score:number[],tc:number) {
  return endgames(key,async()=>{
    const obj=json(await unpack('eleven.bin',root.eleven.length,root.eleven.entries[key]))
    if(obj.format!==2 || obj.tc!==tc || obj.score.join()!==score.join()) throw invalid()
    return obj
  })
}
export function loadPolicy({score,tc,seat,cards}:Holding) {
  const key=[...score,tc].join('-')
  const id=seat+'-'+handCode(cards)
  if (score.length!==2 || score.some(n=>!Number.isInteger(n)||n<0||n>11) ||
    !Number.isInteger(tc) || tc<0 || tc>8 || (seat!==0 && seat!==1)) throw invalid()
  return pages(key+'/'+id,async()=>{
    const root=await warmVega()
    if(score.includes(11)) {
      const doc=await getEleven(root,key,score,tc)
      return events=>eleven(doc,seat,cards,events)
    }
    const pack=root.ordinary[key]
    if(!pack) throw invalid()
    const file=key+'.bin'
    const index=await getIndex(pack,key,score,tc)
    const [main,tail]=await Promise.all(index.entries[id].map(part=>unpack(file,pack.length,part)))
    const page=attachOffers(new Page(main,seat,cards,score),tail)
    return (events,compare)=>compare?comparison(page,events):decision(page,events)
  })
}

function getIndex(pack:Pack,key:string,score:number[],tc:number) {
  const file=key+'.bin'
  return indices(key,async()=>{
      const [offset,len,digest]=pack.index
      const obj:Index=json(await unpack(file,pack.length,[offset,len,2**22,digest]))
      if(obj.format!==2 || obj.tc!==tc || obj.score.join()!==score.join() ||
        obj.strategy!==pack.source || Object.keys(obj.entries).length!==806) throw invalid()
      return obj
    })
}

// The Lab reads many holdings at one node. Group adjacent ranges, still
// authenticating each compressed member before it reaches the inflater.
// Keep only one score's main pages, never a whole class of late offers.
const ranges=cache<Map<number,Page>>(2)
export async function mainPages(score:number[],tc:number,seat:number,hands:number[][]) {
  const key=[...score,tc].join('-')
  const pack=(await warmVega()).ordinary[key]
  const index=await getIndex(pack,key,score,tc)
  return ranges(key+'/'+seat,async()=>{
    const members=hands.map(cards=>({cards,part:index.entries[seat+'-'+handCode(cards)][0]}))
      .sort((a,b)=>a.part[0]-b.part[0])
    const groups:typeof members[]=[]
    for(const member of members) {
      const group=groups.at(-1)
      const [pos,n]=member.part
      if(!group || pos+n-group[0].part[0]>2**20) groups.push([member])
      else group.push(member)
    }
    const result=new Map<number,Page>()
    async function worker() {
      for(let group=groups.shift();group;group=groups.shift()) {
        const start=group[0].part[0]
        const [last,n]=group.at(-1)!.part
        const block=await read(key+'.bin','',[start,last+n-start,pack.length])
        for(let j=0;j<group.length;j+=8) {
          await Promise.all(group.slice(j,j+8).map(async({cards,part:[pos,len,size,sha]})=>{
            const data=block.slice(pos-start,pos-start+len)
            await verify(data,sha)
            result.set(handCode(cards),new Page(await inflate(data,size),seat,cards,score))
          }))
        }
      }
    }
    await Promise.all([worker(),worker(),worker()])
    return result
  })
}

// The opening and every first response fit in one small gzip member. These
// are exact subsets of the signed position pages, with action offsets rebased.
const openings=cache<Map<number,Page>[]>(4)
export function openingPages(score:number[],tc:number) {
  const key=[...score,tc].join('-')
  return openings(key,async()=>{
    const pack=(await warmVega()).openings
    const data=await unpack('openings.bin',pack.length,pack.entries[key])
    const words=new Uint32Array(data)
    const seats=[new Map<number,Page>(),new Map<number,Page>()]
    let at=0
    while(at<words.length){
      const seat=words[at+1],h=words[at+2],rows=words[at+3]
      const base=at+5+3*rows
      const end=base+2*words[base-1]+rows
      if(!seats[seat] || seats[seat].has(h) || rows<1 || rows>15 || !Number.isSafeInteger(end) || end>words.length) throw invalid()
      seats[seat].set(h,new Page(data.slice(at*4,end*4),seat,[h&15,(h>>4)&15,h>>8],score))
      at=end
    }
    if(seats.some(m=>m.size!==403)) throw invalid()
    return seats
  })
}
