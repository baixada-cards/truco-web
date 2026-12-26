// Real 0-0 Vega, branch navigation and a public off-path trigger.
// Fix only the worker's initial deal. Leave policy draws untouched.
import { chromium } from '@playwright/test'
import assert from 'node:assert/strict'

const browser=await chromium.launch({channel:process.env.CHROME_CHANNEL || 'chrome'})
try {
  for(const [name,width,height] of [['desktop',1300,840],['phone',390,844]]) {
    const phone=name==='phone'
    const page=await browser.newPage({viewport:{width,height},hasTouch:phone,isMobile:phone})
    page.setDefaultTimeout(20000)
    const id=t=>page.getByTestId(t)
    const requests=[], errors=[]
    page.on('pageerror',e=>errors.push(String(e)))
    page.on('request',req=>{
      if(req.url().includes('/api/game/session')) errors.push('hosted session')
      if(req.url().includes('48921')) requests.push(req.url().split('/').at(-1))
    })
    await page.addInitScript(()=>{
      localStorage.setItem('baixada-arrival-seen-v1','1')
      localStorage.setItem('truco.live.strengthGuide.discovery',JSON.stringify({opened:true}))
      const post=Worker.prototype.postMessage
      Worker.prototype.postMessage=function(message,...args){
        if(message.request?.op==='create' && !message.request.options?.openingDeal) message.request.seed=4
        return post.call(this,message,...args)
      }
    })
    await page.goto('http://127.0.0.1:3002/en',{waitUntil:'domcontentloaded',timeout:60000})
    await id('live-game-launcher-lab-link').waitFor()
    await id('launcher-play').click()
    await id('live-game-launcher-bot-option-solver').click()
    await id('live-game-launcher-start-button').click()
    await page.waitForURL(/match=local-/)
    const card=page.locator('.player-hand .card.is-playable').first()
    const answer=page.locator('button:enabled[data-response="accept_raise"]').first()
    await card.or(answer).first().waitFor()
    assert.ok(requests.includes('0-0-0.bin'))
    const n=requests.length
    if(await answer.isVisible()) await answer.click()
    else await card.click()
    await page.waitForTimeout(1400)
    assert.equal(requests.length,n)
    assert.equal(await id('practice-slip').count(),0)
    await id('return-to-menu').click()
    await id('launcher-learn').click()
    const history=page.getByRole('button',{name:/Hand history/})
    const editor=page.getByRole('dialog',{name:'Hand history'})
    const notation=editor.getByRole('button',{name:'Notation'})
    await history.click()
    await notation.click()
    await page.getByLabel('Plays so far').fill('r r6 a')
    await editor.getByRole('button',{name:'Done'}).click()
    await id('live-game-launcher-start-button').click()
    const tab=page.locator('summary').filter({hasText:'Off path'})
    await tab.waitFor()
    await page.waitForTimeout(800)
    await page.screenshot({path:'/tmp/vega-'+name+'-tab.png'})
    await tab.click()
    await page.keyboard.press('Escape')
    assert.equal(await tab.evaluate(el=>el.parentElement.open),false)
    assert.equal(await id('live-settings-drawer').count(),0)
    await tab.focus()
    await page.keyboard.press('Enter')
    const revisit=page.getByRole('button',{name:/Revisit move/})
    await revisit.waitFor()
    await page.waitForTimeout(800)
    await page.screenshot({path:'/tmp/vega-'+name+'-departure.png'})
    await revisit.click()
    await history.click()
    await notation.click()
    assert.ok(['','r'].includes(await page.getByLabel('Plays so far').inputValue()))
    await page.keyboard.press('Escape')
    await history.waitFor()
    await page.keyboard.press('Escape')
    const hands=page.getByRole('button',{name:'Hands',exact:true})
    await hands.click()
    const open=page.locator('dialog a[data-current=true]')
    const text=new URL(await open.getAttribute('href'),page.url()).searchParams.get('s')
    assert.ok(text.includes('r r6 a'))
    const unlock=page.getByRole('button',{name:/Continue as a match/})
    await unlock.click()
    await unlock.waitFor({state:'detached'})
    assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('truco-live-practice-v1')).drill),undefined)
    await page.reload({waitUntil:'domcontentloaded'})
    await hands.click()
    assert.equal(await unlock.count(),0)
    assert.deepEqual(errors,[])
    console.log(name,'0-0, warm action, off path, revisit, Lab link and unlock passed')
    await page.close()
  }
} finally { await browser.close() }
