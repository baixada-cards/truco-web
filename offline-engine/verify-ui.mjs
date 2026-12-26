import assert from 'node:assert/strict'
import {chromium} from '@playwright/test'
const browser=await chromium.launch({channel:process.env.CHROME_CHANNEL || 'chrome'})
try{
for (const [name,width,height] of [['desktop',1300,840],['phone',390,844]]) {
 const p=await browser.newPage({viewport:{width,height},hasTouch:name==='phone',isMobile:name==='phone'})
 const errors=[]
 const id=t=>p.getByTestId(t)
 const phone=name==='phone'
 if(phone) await (await p.context().newCDPSession(p)).send('Emulation.setCPUThrottlingRate',{rate:4})
 let requests=0
 p.on('pageerror',e=>errors.push(String(e).slice(0,240)))
 p.on('request',req=>{if(req.url().includes('48921')) requests++})
 p.on('response',res=>{if(res.url().includes('48921') && !res.ok()) errors.push(res.status())})
 p.setDefaultTimeout(30000)
 await p.addInitScript(()=>{
 const send=Worker.prototype.postMessage
 Worker.prototype.postMessage=function(...args){
   if(window.trace){
     const op=args[0].request?.op
     window.trace.push([op,performance.now()-window.started])
     this.addEventListener('message',()=>window.trace.push([op+' result',performance.now()-window.started]),{once:true})
   }
   return send.apply(this,args)
 }
 localStorage.setItem('baixada-arrival-seen-v1','1')
 localStorage.setItem('truco.live.strengthGuide.discovery',JSON.stringify({opened:true}))
 localStorage.setItem('truco-study-tour-v3','1')})
 const snap=async id=>{await p.waitForTimeout(450);await p.screenshot({path:'/tmp/vega-'+name+'-'+id+'.png'})}
 await p.goto('http://127.0.0.1:3002/en',{waitUntil:'domcontentloaded',timeout:70000})
 await p.getByTestId('launcher-learn').waitFor()
 await snap('home')
 await p.getByTestId('launcher-learn').click()
 await snap('setup')
 await p.getByRole('button',{name:/Hands and history/}).click()
 const input=p.getByLabel('Plays so far')
 await input.fill('4 7 / 2 6')
 assert.ok(await id('live-game-launcher-start-button').isDisabled())
 await input.fill('4 7 / Q')
 await snap('advanced')
 assert.ok(await id('live-game-launcher-start-button').isEnabled())
 await p.getByTestId('live-game-launcher-start-button').click()
 await p.waitForTimeout(2400)
 await snap('table')
 const card=p.locator('.player-hand .card.is-playable').first()
 await card.waitFor()
 const match=p.url()
 assert.match(match,/match=local-/)
 await id('return-to-menu').click()
 await id('launcher-play').click()
 await id('live-game-launcher-bot-option-simple').click()
 await id('live-game-launcher-start-button').click()
 await id('return-to-menu').waitFor()
 const other=p.url()
 assert.match(other,/match=local-/)
 assert.notEqual(other,match)
 await id('return-to-menu').click()
 await id('launcher-learn').click()
 assert.match(await id('launcher-resume').innerText(),/Vega/)
 await id('launcher-resume').click()
 await p.waitForURL(match)
 await id('return-to-menu').click()
 await id('launcher-play').click()
 await id('launcher-resume').click()
 await p.waitForURL(other)
 await id('return-to-menu').click()
 await id('launcher-learn').click()
 await id('launcher-resume').click()
 await p.waitForURL(match)
 await card.waitFor()
 console.log(name,'both lanes restored')
 const prior=requests
 await p.evaluate(()=>{
   document.addEventListener('pointerdown',()=>{window.started=performance.now(); window.trace=[]},{once:true})
   const watch=new MutationObserver(()=>{
     if(document.querySelector('[data-testid="practice-slip"]')){
       window.trace.push(['mounted',performance.now()-window.started])
       const shown=()=>{
         const slip=document.querySelector('[data-testid="practice-slip"]')
         if(!slip) return
         if(Number(getComputedStyle(slip).opacity)<0.5) requestAnimationFrame(shown)
         else window.trace.push(['visible',performance.now()-window.started])
       }
       requestAnimationFrame(shown)
       watch.disconnect()
     }
   })
   watch.observe(document.body,{subtree:true,childList:true})
 })
 await card.click()
 await p.getByTestId('practice-slip').waitFor()
 await p.waitForFunction(()=>window.trace?.some(a=>a[0]==='visible'))
 await snap('slip')
 assert.equal(prior,requests)
 console.log(name,'warm requests',requests-prior,'ms to slip',await p.evaluate(()=>window.trace),await id('practice-slip').innerText())
 await p.waitForTimeout(2300)
 await p.getByRole('button',{name:'Hands',exact:true}).click()
 await snap('hands')
 await p.getByRole('button',{name:/Change spot/}).click()
 await snap('edit')
 assert.equal(await p.getByLabel('Plays so far').inputValue(),'4 7 / Q')
 await p.keyboard.press('Escape')
 await p.goto('http://127.0.0.1:3002/en/lab/study?s='+encodeURIComponent('10x10 v4 mao![mc 7 4]')+'&seat=1')
 await p.waitForTimeout(3200)
 await snap('lab')
 await p.getByText('Rare',{exact:true}).first().waitFor()
 await p.getByTestId('practice-here').click()
 await p.getByTestId('opponent-roster').waitFor()
 await snap('linked')
 assert.deepEqual(errors,[])
 await p.close()
}
}finally{await browser.close()}
