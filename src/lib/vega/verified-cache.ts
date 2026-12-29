// Only compressed, individually hashed members. Never cache credentials,
// match IDs or a 206 response. This cache is expendable, unlike a save.
const name='truco-vega-parts-v1'
const limit=2*1024*1024
const capacity=32
const key=(manifest:string,digest:string)=>new URL('/_vega/'+manifest+'/'+digest,location.origin).href
function enabled() {
  try { return typeof caches!=='undefined' && typeof location!=='undefined' }
  catch { return false }
}

export async function recalled(sha:string,manifest:string,read:(body:ReadableStream<Uint8Array>|null,n:number)=>Promise<ArrayBuffer>,
  verify:(data:ArrayBuffer,sha:string)=>Promise<void>,legacy=false) {
  if(!enabled()) return
  try {
    const store=await caches.open(name)
    let url=key(manifest,sha)
    let hit=await store.match(url)
    // Pre-upgrade format 2 saves can still use their original, digest-pinned parts.
    if(!hit && legacy) {
      url=new URL('/_vega/'+sha,location.origin).href
      hit=await store.match(url)
    }
    if(!hit) return
    try {
      const bytes=await read(hit.body,limit)
      await verify(bytes,sha)
      return bytes
    } catch { await store.delete(url) }
  } catch { /* Private browsing or unavailable storage. Fetch normally. */ }
}

let writing=Promise.resolve()
export function remember(sha:string,data:ArrayBuffer,manifest:string) {
  if(!enabled() || data.byteLength>limit) return
  // Serialize writes so simultaneous hand downloads cannot evade the cap.
  writing=writing.then(async()=>{
    const store=await caches.open(name)
    await store.put(key(manifest,sha),new Response(data))
    const entries=await store.keys()
    const excess=entries.length-capacity
    if(excess>0) {
      const old=entries.filter(e=>e.url!==key(manifest,manifest)).slice(0,excess)
      await Promise.all(old.map(e=>store.delete(e)))
    }
  }).catch(()=>{ /* Quota failures must never block play. */ })
  return writing
}
