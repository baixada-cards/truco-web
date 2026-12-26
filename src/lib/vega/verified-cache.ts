// Only compressed, individually hashed members. Never cache credentials,
// match IDs or a 206 response. This cache is expendable, unlike a save.
const name='truco-vega-parts-v1'
const limit=512*1024
const capacity=32
const key=(digest:string)=>new URL('/_vega/'+digest,location.origin).href
function enabled() {
  try { return typeof caches!=='undefined' && typeof location!=='undefined' }
  catch { return false }
}

export async function recalled(sha:string,read:(body:ReadableStream<Uint8Array>|null,n:number)=>Promise<ArrayBuffer>,
  verify:(data:ArrayBuffer,sha:string)=>Promise<void>) {
  if(!enabled()) return
  try {
    const store=await caches.open(name)
    const hit=await store.match(key(sha))
    if(!hit) return
    try {
      const bytes=await read(hit.body,limit)
      await verify(bytes,sha)
      return bytes
    } catch { await store.delete(key(sha)) }
  } catch { /* Private browsing or unavailable storage. Fetch normally. */ }
}

let writing=Promise.resolve()
export function remember(sha:string,data:ArrayBuffer,manifest:string) {
  if(!enabled() || data.byteLength>limit) return
  // Serialize writes so simultaneous hand downloads cannot evade the cap.
  writing=writing.then(async()=>{
    const store=await caches.open(name)
    await store.put(key(sha),new Response(data))
    const entries=await store.keys()
    const excess=entries.length-capacity
    if(excess>0) {
      const old=entries.filter(e=>e.url!==key(manifest)).slice(0,excess)
      await Promise.all(old.map(e=>store.delete(e)))
    }
  }).catch(()=>{ /* Quota failures must never block play. */ })
  return writing
}
