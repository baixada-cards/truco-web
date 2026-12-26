// Local test build and digest-pinned loopback fixture only. Use a disposable
// context for each locale so offline restores cannot reuse an in-memory row.
import {chromium} from '@playwright/test'
import assert from 'node:assert/strict'
const browser=await chromium.launch({channel:process.env.CHROME_CHANNEL || 'chrome'})
try {
  for(const locale of ['en','pt-BR','es']) {
    const ctx=await browser.newContext({viewport:locale==='en'?{width:1300,height:840}:{width:390,height:844}})
    const page=await ctx.newPage()
    await ctx.tracing.start({screenshots:true,snapshots:true})
    page.setDefaultTimeout(15000)
    const id=t=>page.getByTestId(t)
    const card=page.locator('.player-hand .card.is-playable').first()
    const failure=id('live-session-failure')
    const errors=[]
    page.on('pageerror',e=>errors.push(String(e)))
    let offline=false,drop=true,parts=0,block=false
    page.on('request',req=>{if(req.url().includes('/api/game/session')) errors.push('hosted game')})
    await page.addInitScript(()=>{
      localStorage.setItem('baixada-arrival-seen-v1','1')
      localStorage.setItem('truco.live.strengthGuide.discovery',JSON.stringify({opened:true}))
    })
    await ctx.route('http://127.0.0.1:48921/**',route=>{
      parts++
      if(drop && route.request().url().endsWith('0-0-0.bin')){
        drop=false
        return route.abort('connectionreset')
      }
      return offline || block ? route.abort('internetdisconnected') : route.continue()
    })
    try {
      await page.goto('http://127.0.0.1:3002/'+locale+'/#practice='+encodeURIComponent('0x0 v4 mao![mh md 6]')+'&role=mao',{waitUntil:'domcontentloaded'})
      await id('live-game-launcher-start-button').waitFor()
      await page.waitForFunction(()=>!!navigator.serviceWorker.controller,undefined,{timeout:60000})
      await id('live-game-launcher-start-button').click()
      await card.waitFor()
      assert.equal(drop,false)
      const match=new URL(page.url()).searchParams.get('match')
      assert.ok(match.startsWith('local-'))
      const save=(stale=false)=>page.evaluate(async({match,stale})=>{
        const db=await new Promise((ok,fail)=>{
          const r=indexedDB.open('truco-local')
          r.onsuccess=()=>ok(r.result)
          r.onerror=()=>fail(r.error)
        })
        return new Promise((ok,fail)=>{
          const tx=db.transaction('matches',stale?'readwrite':'readonly'),store=tx.objectStore('matches')
          const r=store.get(match)
          r.onsuccess=()=>{
            if(stale){r.result.record.vega.version='0'.repeat(64);store.put(r.result,match)}
          }
          tx.oncomplete=()=>{db.close();ok(r.result)}
          tx.onabort=()=>fail(tx.error)
        })
      },{match,stale})
      const first=await save(),n=parts
      offline=true
      await ctx.setOffline(true)
      await page.reload({waitUntil:'domcontentloaded'})
      await card.waitFor()
      assert.equal(parts,n)
      assert.deepEqual(await save(),first)
      await card.click()
      await id('practice-slip').waitFor()
      assert.equal(parts,n)
      const after=await save()
      assert.ok(after.revision>first.revision)
      assert.ok(after.record.session.publicView.hand_in_progress)
      await ctx.setOffline(false)
      offline=false
      // Damage a cached part, then force both network attempts to fail.
      await page.evaluate(async()=>{
        const store=await caches.open('truco-vega-parts-v1')
        const keys=await store.keys()
        if(keys.length<6) throw Error('missing cached parts')
        await store.put(keys.at(-1),new Response('bad digest'))
      })
      block=true
      await page.reload({waitUntil:'domcontentloaded'})
      await failure.waitFor()
      assert.match(await failure.textContent(),/VEGA_DATA_UNAVAILABLE/)
      assert.deepEqual(await save(),after)
      block=false
      await failure.locator('button').first().click()
      await card.waitFor()
      assert.deepEqual(await save(),after)
      const changed=await save(true), before=parts
      await page.reload({waitUntil:'domcontentloaded'})
      await failure.waitFor()
      assert.match(await failure.textContent(),/VEGA_VERSION_CHANGED/)
      assert.equal(await failure.locator('button').count(),1)
      assert.equal(await failure.locator('.fsfn-note__stamp').count(),0)
      assert.equal(parts,before)
      assert.deepEqual(await save(),changed)
      assert.deepEqual(errors,[])
      console.log(locale,'offline reload, retry, corruption and stale version',parts,'reads')
    } finally {
      await page.screenshot({path:'/tmp/vega-recovery-'+locale+'.png'})
      await ctx.tracing.stop({path:'/tmp/vega-recovery-'+locale+'.zip'})
      await ctx.close()
    }
  }
} finally {await browser.close()}
