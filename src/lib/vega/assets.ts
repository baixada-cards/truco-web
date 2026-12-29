import { Page, attachOffers, comparison, decision, eleven, handCode, pageSize, type Menu } from './reader.mjs'

import { holdings } from '../practice-drill.ts'
import { recalled, remember } from './verified-cache.ts'
import { SessionRequestError } from '../session-error.ts'

export const release = process.env.NEXT_PUBLIC_VEGA_SHA256
const base = process.env.NEXT_PUBLIC_VEGA_URL?.replace(/\/$/, '')
export const localVega = !!base && !!release && /^[a-f0-9]{64}$/.test(release)
type Part = [number,number,number,string]
type Pack = {format?:number; length:number; source:string; index:[number,number,string]}
type Subset = {format?:number; source?:string; length:number; entries:Record<string,Part>}
type Member = Part | Part[]
type Catalog = {
  format:number; complete:boolean
  ordinary:Record<string,Pack>
  match?:string; index?:string
  openings:Subset
  eleven:Subset
}
type Index = { format:number; score:number[]; tc:number; strategy:string; entries:Record<string,[Member,Member]> }
export type Holding = { score:number[]; tc:number; seat:number; cards:number[] }
export type Policy = (events:string[], compare?:boolean) => Menu | null

// Bound resident pages and deduplicate concurrent reads. A failed promise must never poison a retry.
function cache<T>(capacity:number) {
  const values = new Map<string,Promise<T>>()
  return (key:string, create:()=>Promise<T>) => {
    const prior = values.get(key)
    if (prior) values.delete(key)
    const value = prior ?? create().catch(error=>{
      if(error instanceof SessionRequestError) throw error
      throw invalid()
    })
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
let legacyCache=false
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
    const hit=await recalled(sha,release!,bounded,verify,legacyCache || !range)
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
const json = (data:ArrayBuffer) => JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(data))
const digest = (x:unknown) => typeof x==='string' && /^[a-f0-9]{64}$/.test(x)
const positive = (x:number) => Number.isSafeInteger(x) && x>0

function checkPart(part:Part) {
  if(!Array.isArray(part) || part.length!==4) throw invalid()
  const [offset,n,size,sha]=part
  if(!Number.isSafeInteger(offset) || offset<0 || !positive(n) || n>2**21 ||
      !Number.isSafeInteger(size) || size<0 || size>2**22 || !digest(sha)) throw invalid()
}

function checkRanges(parts:Part[],length:number) {
  let end=0
  for(const part of parts.sort((a,b)=>a[0]-b[0])) {
    checkPart(part)
    if(part[0]!==end) throw invalid()
    end+=part[1]
  }
  if(!positive(length) || end!==length) throw invalid()
}

function checkCatalog(root:Catalog,preview:boolean) {
  if(![2,3].includes(root.format) || typeof root.complete!=='boolean' ||
     (!root.complete && !preview) || (root.format===3 &&
     (!digest(root.match) || !digest(root.index) || !digest(root.eleven.source) ||
      root.openings.format!==3 || root.eleven.format!==3))) throw invalid()
  let ordinary=0
  for(let a=0;a<=11;a++) for(let b=0;b<=11;b++) for(let tc=0;tc<9;tc++) {
    const key=[a,b,tc].join('-')
    if(a===11 || b===11) {
      if(!Object.hasOwn(root.eleven.entries,key)) throw invalid()
      continue
    }
    const pack=root.ordinary[key]
    if(!pack && !root.complete) continue
    if(!pack || !Object.hasOwn(root.openings.entries,key) || !digest(pack.source) ||
       (root.format===3 && pack.format!==3) || !Array.isArray(pack.index) || pack.index.length!==3)
      throw invalid()
    const [offset,n,sha]=pack.index
    if(!positive(offset) || !positive(n) || n>2**21 || !digest(sha) || !positive(pack.length) ||
       offset+n!==pack.length) throw invalid()
    ordinary++
  }
  if(Object.keys(root.eleven.entries).length!==207 ||
     Object.keys(root.ordinary).length!==ordinary || Object.keys(root.openings.entries).length!==ordinary)
    throw invalid()
  checkRanges(Object.values(root.openings.entries),root.openings.length)
  checkRanges(Object.values(root.eleven.entries),root.eleven.length)
}

function parts(member:Member,format:number):Part[] {
  const list=format===3 ? member as Part[] : [member as Part]
  if(!Array.isArray(list) || !list.length || list.length>16) throw invalid()
  let size=0, end=list[0][0]
  for(const part of list) {
    checkPart(part)
    // Format 2 encodes a holding with no late offers as an empty gzip member.
    if(part[0]!==end || (format===3 && part[2]===0)) throw invalid()
    end+=part[1]
    size+=part[2]
  }
  if(size>2**23) throw invalid()
  return list
}

function checkIndex(obj:Index,pack:Pack,score:number[],tc:number,format:number) {
  if(obj.format!==format || obj.tc!==tc || !Array.isArray(obj.score) || obj.score.length!==2 ||
     obj.score[0]!==score[0] || obj.score[1]!==score[1] ||
     obj.strategy!==pack.source || Object.keys(obj.entries).length!==806) throw invalid()
  const ranges:Part[]=[]
  for(const {hand} of holdings(tc)) for(const seat of [0,1]) {
    const pair=obj.entries[seat+'-'+handCode(hand)]
    if(!Array.isArray(pair) || pair.length!==2) throw invalid()
    for(const member of pair) ranges.push(...parts(member,format))
  }
  checkRanges(ranges,pack.index[0])
}

function makePage(buffer:ArrayBuffer,seat:number,cards:number[],score:number[],index:Index) {
  const binding=index.format===3?{tc:index.tc,strategy:index.strategy}:undefined
  return new Page(buffer,seat,cards,score,binding)
}

async function unpackMember(file:string,size:number,list:Part[],block?:ArrayBuffer,start=0) {
  const data=await Promise.all(list.map(async part=>{
    if(!block) return unpack(file,size,part)
    const [pos,len,bytes,sha]=part
    const compressed=block.slice(pos-start,pos-start+len)
    await verify(compressed,sha)
    return inflate(compressed,bytes)
  }))
  return data.length===1 ? data[0] : new Blob(data).arrayBuffer()
}

async function unpack(file:string,size:number,[offset,len,bytes,digest]:Part) {
  const data=await read(file,digest,[offset,len,size])
  return inflate(data,bytes)
}
async function inflate(data:ArrayBuffer,bytes:number,exact=true) {
  const decoded=await bounded(new Blob([data]).stream().pipeThrough(new DecompressionStream('gzip')),bytes)
  if (exact && decoded.byteLength!==bytes) throw invalid()
  return decoded
}
export function warmVega() {
  return catalogs('root',async()=>{
    const root:Catalog=json(await read('release.json',release!))
    const preview = process.env.NODE_ENV !== 'production' && ['localhost','127.0.0.1'].includes(new URL(base!).hostname)
    checkCatalog(root,preview)
    legacyCache=root.format===2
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
  else if(root.ordinary[key]) await getIndex(root.ordinary[key],key,score,tc,root.format)
}

function getEleven(root:Catalog,key:string,score:number[],tc:number) {
  return endgames(key,async()=>{
    const obj=json(await unpack('eleven.bin',root.eleven.length,root.eleven.entries[key]))
    if(obj.format!==root.format || obj.tc!==tc || obj.score.length!==2 || obj.score[0]!==score[0] || obj.score[1]!==score[1]) throw invalid()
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
    const index=await getIndex(pack,key,score,tc,root.format)
    const [main,tail]=await Promise.all(index.entries[id].map(part=>unpackMember(file,pack.length,parts(part,index.format))))
    const page=attachOffers(makePage(main,seat,cards,score,index),tail)
    return (events,compare)=>compare?comparison(page,events):decision(page,events)
  })
}

function getIndex(pack:Pack,key:string,score:number[],tc:number,format:number) {
  const file=key+'.bin'
  return indices(key,async()=>{
    const [offset,len,digest]=pack.index
    const data=await read(file,digest,[offset,len,pack.length])
    const obj:Index=json(await inflate(data,2**22,false))
    checkIndex(obj,pack,score,tc,format)
    return obj
    })
}

// The Lab reads many holdings at one node. Group adjacent ranges, still
// authenticating each compressed member before it reaches the inflater.
// Keep only one score's main pages, never a whole class of late offers.
const ranges=cache<Map<number,Page>>(2)
export async function mainPages(score:number[],tc:number,seat:number,hands:number[][]) {
  const key=[...score,tc].join('-')
  const root=await warmVega()
  const pack=root.ordinary[key]
  if(!pack) throw invalid()
  const index=await getIndex(pack,key,score,tc,root.format)
  const ids=hands.map(handCode)
  return ranges(key+'/'+seat+'/'+ids.join(),async()=>{
    const members=hands.map(cards=>({cards,list:parts(index.entries[seat+'-'+handCode(cards)][0],index.format)}))
      .sort((a,b)=>a.list[0][0]-b.list[0][0])
    const groups:typeof members[]=[]
    for(const member of members) {
      const group=groups.at(-1)
      const [pos,n]=member.list.at(-1)!
      if(!group || pos+n-group[0].list[0][0]>2**20) groups.push([member])
      else group.push(member)
    }
    const result=new Map<number,Page>()
    async function worker() {
      for(let group=groups.shift();group;group=groups.shift()) {
        const start=group[0].list[0][0]
        const [last,n]=group.at(-1)!.list.at(-1)!
        const file=key+'.bin'
        const block=group.length===1 ? undefined : await read(file,'',[start,last+n-start,pack.length])
        for(let j=0;j<group.length;j+=8) {
          await Promise.all(group.slice(j,j+8).map(async({cards,list})=>{
            const buffer=await unpackMember(file,pack.length,list,block,start)
            result.set(handCode(cards),makePage(buffer,seat,cards,score,index))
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
    const root=await warmVega()
    const pack=root.openings
    if(!root.ordinary[key]) throw invalid()
    const binding=root.format===3?{tc,strategy:root.ordinary[key].source}:undefined
    const data=await unpack('openings.bin',pack.length,pack.entries[key])
    const words=new Uint32Array(data)
    const seats=[new Map<number,Page>(),new Map<number,Page>()]
    let at=0
    while(at<words.length){
      const seat=words[at+1],h=words[at+2],rows=words[at+3]
      const end=at+pageSize(words.subarray(at),root.format)/4
      if(!seats[seat] || seats[seat].has(h) || rows<1 || rows>15 || !Number.isSafeInteger(end) || end>words.length) throw invalid()
      seats[seat].set(h,new Page(data.slice(at*4,end*4),seat,[h&15,(h>>4)&15,h>>8],score,binding))
      at=end
    }
    if(seats.some(m=>m.size!==403 || holdings(tc).some(({hand})=>!m.has(handCode(hand))))) throw invalid()
    return seats
  })
}
