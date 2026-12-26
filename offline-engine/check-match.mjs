// Browser integration with genuine, digest-checked policies and a fixed
// opening in each lane. Supply the pinned catalog and test pack directory.
import { chromium } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'

const dir=process.argv[2]
const browser=await chromium.launch({channel:'chrome'})
try {
  for(const practice of [true,false]) {
    const name=practice?'phone':'desktop'
    const page=await browser.newPage({viewport:practice?{width:390,height:844}:{width:1360,height:870},
      hasTouch:practice,isMobile:practice,serviceWorkers:'block'})
    page.setDefaultTimeout(16000)
    await page.context().tracing.start({screenshots:true,snapshots:true})
    const errors=[]
    page.on('pageerror',e=>errors.push(String(e)))
    const id=t=>page.getByTestId(t)
    await page.route('http://127.0.0.1:48921/**',async route=>{
      const file=new URL(route.request().url()).pathname.slice(1)
      if(!['release.json','10-10-0.bin','eleven.bin'].includes(file)) return route.abort()
      const data=await readFile(dir+'/'+file)
      const headers={'access-control-allow-origin':'*','access-control-expose-headers':'Content-Range'}
      const range=route.request().headers().range
      if(!range) return route.fulfill({headers,body:data})
      const [a,b]=range.slice(6).split('-').map(Number)
      headers['content-range']='bytes '+a+'-'+b+'/'+data.length
      return route.fulfill({status:206,headers,body:data.subarray(a,b+1)})
    })
    await page.addInitScript(()=>{
      localStorage.setItem('baixada-arrival-seen-v1','1')
      localStorage.setItem('truco.live.strengthGuide.discovery',JSON.stringify({opened:true}))
      const post=Worker.prototype.postMessage
      Worker.prototype.postMessage=function(message,...args){
        if(message.request?.op==='create') {
          const card=(rank,suit,id)=>({rank,suit,id})
          Object.assign(message.request.options,{seed:908,startingDealer:1,openingScore:{0:10,1:10},
            openingDeal:[{rank:'4',suit:'HEARTS'},{
              0:[card('J','HEARTS','p0c0'),card('3','DIAMONDS','p0c1'),card('5','CLUBS','p0c2')],
              1:[card('K','CLUBS','p1c0'),card('A','SPADES','p1c1'),card('A','CLUBS','p1c2')]}]})
        }
        return post.call(this,message,...args)
      }
      const random=crypto.getRandomValues.bind(crypto)
      crypto.getRandomValues=a=>a instanceof Uint32Array && a.length===1?a.fill(0):random(a)
    })
    try {
      await page.goto('http://127.0.0.1:3002/en',{waitUntil:'domcontentloaded',timeout:60000})
      await page.addStyleTag({content:'nextjs-portal {display:none}'})
      await id(practice?'launcher-learn':'launcher-play').click()
      if(practice) await page.locator('select:has(option[value="match"])').selectOption('match')
      else await id('live-game-launcher-bot-option-solver').click()
      await id('live-game-launcher-start-button').click()
      await page.waitForURL(/match=local-/)
      const card=page.locator('.player-hand .card.is-playable').first()
      await card.click()
      if(practice) await page.locator('button:enabled[data-response="accept_raise"]').first().click()
      else {
        await page.locator('button:enabled[data-response="decline_raise"]').first().click()
        await page.waitForTimeout(2300)
      }
      if(practice) {
        await card.click()
        await card.click()
      } else {
        const strongest=page.locator('.player-hand .card.is-playable').last()
        await strongest.click()
        await strongest.click()
      }
      const result=id('match-complete-overlay')
      const review=page.getByRole('button',{name:/Review match/})
      await result.waitFor()
      await review.waitFor()
      await page.waitForTimeout(600)
      const output=await result.ariaSnapshot()
      console.log(name,output)
      assert.ok(output.includes(practice?'+52.5 pp':'+115.8 pp') && output.includes(practice?'+0.3 pp':'−63.0 pp'))
      if(!practice) assert.ok(output.includes('−44.2 pp'))
      await page.screenshot({path:dir+'/'+name+'.png'})
      await review.click()
      const sheet=page.getByRole('dialog',{name:'Review match'})
      await sheet.waitFor()
      await page.waitForTimeout(400)
      console.log(await sheet.ariaSnapshot())
      await page.screenshot({path:dir+'/'+name+'-review.png'})
      const url=await sheet.getByRole('link').getAttribute('href')
      assert.equal(new URL(url,page.url()).searchParams.get('s'),practice?'10x10 v4 mao![5c 3 j]':'10x10 v4 mao![5c 3 j] : j r')
      if(!practice) {
        await sheet.getByRole('button',{name:'Next hand'}).click()
        const second=await sheet.innerText()
        assert.ok(second.includes('10 × 11'))
        assert.match(second,/Move 2 .5♦.*5♠/)
        assert.ok(second.includes('matched the best estimated win chance'))
        await page.screenshot({path:dir+'/explanation.png'})
      }
      await page.keyboard.press('Escape')
      await sheet.waitFor({state:'hidden'})
      await result.getByText('Scorebook',{exact:true}).click()
      await page.waitForURL(/history/)
      await page.goto('http://127.0.0.1:3002/en/history',{waitUntil:'domcontentloaded'})
      await review.click()
      await sheet.waitFor()
      assert.equal(await sheet.getByRole('link').getAttribute('href'),url)
      await sheet.getByRole('button',{name:'close'}).click()
      await page.getByRole('button',{name:'Statistics'}).click()
      await page.getByRole('combobox').selectOption(practice?'practice':'solver')
      await page.getByText(/Luck-adjusted/).waitFor()
      await page.screenshot({path:dir+'/'+name+'-stats.png'})
      assert.deepEqual(errors,[])
    } catch(error) {
      console.log(errors,(await page.locator('body').innerText()).slice(-1300))
      await page.screenshot({path:dir+'/failure.png'})
      throw error
    } finally {
      await page.context().tracing.stop({path:dir+'/'+name+'.zip'})
      await page.close()
    }
  }
} finally {await browser.close()}
