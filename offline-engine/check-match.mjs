// Browser integration with genuine, digest-checked policies and a fixed
// opening in each lane. Supply the pinned catalog and test pack directory.
import { chromium } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'

const dir=process.argv[2]
const packs=new Map(await Promise.all(['release.json','10-10-0.bin','eleven.bin'].map(async file=>[file,await readFile(dir+'/'+file)])))
const {openings,format}=JSON.parse(packs.get('release.json'))
const [offset,size]=openings.entries['10-10-0']
const opening=await readFile(dir+'/10-10-0.opening')
// The numerical snapshots below belong to the original format 2 fixture.
assert.equal(format,2)
const browser=await chromium.launch({channel:'chrome'})
try {
  for(const name of ['desktop','phone','conditional','costly']) {
    const practice=name!=='desktop'
    const accept=name==='phone'
    const page=await browser.newPage({viewport:practice?{width:390,height:844}:{width:1360,height:870},
      hasTouch:practice,isMobile:practice,serviceWorkers:'block'})
    page.setDefaultTimeout(16000)
    await page.context().tracing.start({screenshots:true,snapshots:true})
    const errors=[]
    page.on('pageerror',e=>errors.push(String(e)))
    const id=t=>page.getByTestId(t)
    await page.route('https://fonts.googleapis.com/**',route=>route.abort())
    await page.context().route('http://127.0.0.1:48921/**',async route=>{
      const file=new URL(route.request().url()).pathname.slice(1)
      const data=packs.get(file)
      const headers={'access-control-allow-origin':'*','access-control-expose-headers':'Content-Range'}
      const range=route.request().headers().range
      if(file==='openings.bin' && range==='bytes='+offset+'-'+(offset+size-1)) {
        headers['content-range']='bytes '+offset+'-'+(offset+size-1)+'/'+openings.length
        return route.fulfill({status:206,headers,body:opening})
      }
      if(!data) return route.abort()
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
      if(name==='costly') {
        await page.locator('.player-hand .card.is-playable').last().click()
        const call=page.locator('button:enabled[data-response="accept_raise"]').first()
        await call.waitFor()
        assert.doesNotMatch(await page.locator('body').innerText(),/8\.74\s+pp/)
        await call.click()
        const slip=id('practice-slip')
        await slip.filter({hasText:'Conditional −8.74 pp'}).waitFor({state:'attached'})
        await page.waitForTimeout(320)
        await page.screenshot({path:dir+'/slip.png'})
        await id('learn-feedback').getByRole('button').click()
        assert.match(await id('learn-feedback').innerText(),/Conditional\s+−8\.74\s+pp/)
        await page.screenshot({path:dir+'/paper.png'})
        assert.deepEqual(errors,[])
        continue
      }
      await card.click()
      if(accept) await page.locator('button:enabled[data-response="accept_raise"]').first().click()
      else {
        await page.locator('button:enabled[data-response="decline_raise"]').first().click()
        if(practice) await page.getByRole('button',{name:/^Next hand/}).click()
      }
      if(accept) {
        await card.click()
        await card.click()
      } else {
        await page.getByRole('button',{name:'Play 5♠'}).waitFor()
        const strongest=page.locator('.player-hand .card.is-playable').last()
        await strongest.click()
        await strongest.click()
      }
      const result=id('match-complete-overlay')
      const review=result.getByRole('link',{name:'Review match'})
      await result.waitFor()
      await review.waitFor()
      await result.getByRole('button',{name:/^Card luck Top/}).waitFor()
      await page.mouse.move(1,1)
      await page.waitForTimeout(600)
      const output=await result.ariaSnapshot()
      console.log(name,output)
      assert.doesNotMatch(output,/Study|Scorebook|100%\*/)
      assert.match(output,accept?/Top 3%/:/Top 1%/)
      assert.ok(output.includes(accept?'Moves graded 2 of 4':'Play quality 87%'))
      assert.doesNotMatch(output,/Adjusted result| pp/)
      assert.doesNotMatch(output,/decision cost|−44.2 pp/i)
      if(practice) assert.equal(await result.getByRole('button',{name:'Review hand',exact:true}).count(),1)
      await page.screenshot({path:dir+'/'+name+'.png'})
      const luck=result.getByRole('button',{name:/^Card luck/})
      const quality=result.getByRole('button',{name:accept?/^Moves graded/:/^Play quality/})
      const color=locator=>locator.evaluate(el=>getComputedStyle(el).color)
      assert.ok((await quality.boundingBox()).x < (await luck.boundingBox()).x)
      assert.equal(await color(luck.locator('strong')),await color(luck))
      assert.equal(await quality.locator('strong').getAttribute('data-tone'),accept?null:'loss')
      if(!accept) assert.notEqual(await color(quality.locator('strong')),await color(luck.locator('strong')))
      assert.doesNotMatch(output,/lost ground|gained ground|cards were kind/i)
      await luck.click()
      const note=result.getByRole('status')
      assert.match(await note.innerText(),/same scores and positions/)
      assert.match(await note.innerText(),accept?/best 3%/:/best 1%/)
      await page.waitForTimeout(220)
      await page.screenshot({path:dir+'/'+name+'-luck.png'})
      await quality.click()
      assert.match(await note.innerText(),accept?/couldn’t grade 2 moves/:/4 of 4 moves graded/)
      assert.equal(await luck.getAttribute('aria-expanded'),'false')
      await page.waitForTimeout(240)
      await page.screenshot({path:dir+'/'+name+'-note.png'})
      await quality.click()
      assert.equal(await quality.getAttribute('aria-expanded'),'false')
      await quality.press('Enter')
      assert.equal(await quality.getAttribute('aria-expanded'),'true')
      await page.keyboard.press('Escape')
      assert.equal(await quality.getAttribute('aria-expanded'),'false')
      if(name==='conditional') {
        await result.getByRole('button',{name:/Review hand/}).click()
        const hand=page.getByRole('dialog',{name:'Review hand'})
        await hand.getByRole('button',{name:/5♦.*Conditional/}).click()
        assert.equal(await hand.getByRole('columnheader',{name:'Frequency'}).count(),0)
        assert.match(await hand.innerText(),/91.34%/)
        await page.screenshot({path:dir+'/practice.png'})
        await page.keyboard.press('Escape')
        await hand.waitFor({state:'hidden'})
      }
      await review.click()
      await page.waitForURL(/history#match=local-/)
      const lab=page.getByRole('link',{name:/^Lab/})
      const drill=page.getByRole('link',{name:/^Practice/})
      const narrow=page.getByRole('button',{name:/Match record/})
      if(practice) await narrow.click()
      const text=async()=>new URL(await lab.getAttribute('href'),page.url()).searchParams.get('s')
      assert.equal(await text(),'10x10 v4 mao![5c 3 j]')
      if(practice) await page.keyboard.press('Escape')
      await page.getByRole('slider').press('ArrowRight')
      await page.getByRole('slider').press('ArrowRight')
      if(practice) await narrow.click()
      assert.equal(await text(),'10x10 v4 mao![5c 3 j] : j r')
      const hash=new URLSearchParams((await drill.getAttribute('href')).split('#')[1])
      assert.equal(hash.get('practice'),await text())
      assert.equal(hash.get('role'),'mao')
      if(name==='desktop') {
        // Open the actual destinations, preserving the match review cursor.
        const openTab=async link=>{
          const [tab]=await Promise.all([page.waitForEvent('popup'),link.click()])
          tab.setDefaultTimeout(10000)
          return tab
        }
        const setup=await openTab(drill)
        await setup.locator('.drill-range').filter({hasText:'2 moves'}).waitFor()
        assert.match(await setup.locator('.drill-range').first().innerText(),/5c 3 j/i)
        await setup.close()
        const study=await openTab(lab)
        await study.getByTestId('practice-here').waitFor().catch(async e=>{
          console.log('Lab',study.url(),(await study.locator('body').innerText()).slice(0,500))
          throw e
        })
        const field=study.getByRole('textbox',{name:'Hand string'})
        assert.equal((await field.inputValue()).toLowerCase(),await text())
        await study.close()
        assert.equal(await page.getByRole('slider').inputValue(),'2')
      }
      if(practice) await page.keyboard.press('Escape')
      await page.getByRole('button',{name:'Match stats'}).click()
      const sheet=page.getByRole('dialog',{name:'Match stats'})
      await sheet.waitFor()
      const heading=accept?'Match win chance':'Win chance after each hand'
      await sheet.getByText(heading,{exact:true}).click()
      await page.waitForTimeout(400)
      const chart=sheet.getByRole('region',{name:accept?'Match win chance':'Win chance after each hand'})
      assert.equal(await chart.locator('polyline').evaluate(line=>line.points.numberOfItems),3)
      assert.equal(await chart.getByRole('button').count(),accept?0:2)
      assert.match(await chart.innerText(),accept?/After deal/:/Hand 1/)
      if(!accept) assert.equal(await chart.getByRole('button',{name:'Hand 1'}).getAttribute('aria-pressed'),'true')
      assert.doesNotMatch(await sheet.innerText(),/decision cost|lost ground|cards were kind/i)
      assert.equal(await sheet.locator('b[data-tone]:visible').count(),0)
      console.log(await sheet.ariaSnapshot())
      await page.screenshot({path:dir+'/'+name+'-review.png'})
      if(!accept) {
        await chart.getByRole('button',{name:'Hand 2'}).click()
        assert.equal(await chart.getByRole('button',{name:'Hand 2'}).getAttribute('aria-pressed'),'true')
        await sheet.getByRole('button',{name:'Previous hand'}).click()
        await sheet.getByRole('button',{name:'Next hand'}).click()
        await sheet.getByText('Decision details',{exact:true}).click()
        assert.match(await sheet.locator('div:has(> b[data-tone])').innerText(),/^Adjusted result/)
        const second=await sheet.innerText()
        assert.ok(second.includes('−44.2 pp'))
        assert.ok(second.includes('4 of 4 moves graded'))
        assert.ok(second.includes('10 × 11'))
        assert.match(second,/Move 2 .5♦.*5♠/)
        assert.ok(second.includes('2 of 2 moves graded'))
        assert.ok(second.includes('Estimated cost 0.0 pp'))
        assert.ok(second.includes('matched the best estimated win chance'))
        await page.screenshot({path:dir+'/'+name+'-explanation.png'})
      }
      await page.keyboard.press('Escape')
      await sheet.waitFor({state:'hidden'})
      await page.goto('http://127.0.0.1:3002/en/history',{waitUntil:'domcontentloaded'})
      await page.getByRole('button',{name:'Statistics'}).click()
      if(practice) await page.getByRole('combobox').selectOption('practice')
      const stats=page.getByRole('region',{name:'Card luck',exact:true})
      await stats.waitFor()
      assert.match(await stats.innerText(),/1 of 1 analyzed/)
      assert.match(await stats.innerText(),/Luck-adjusted win rate/)
      assert.ok((await stats.innerText()).includes(accept?'+52.5 pp':'+115.8 pp'))
      assert.doesNotMatch(await stats.innerText(),/moves graded/)
      await page.screenshot({path:dir+'/'+name+'-stats.png'})
      await stats.locator('summary').click()
      assert.ok((await stats.innerText()).includes(accept?'2 of 4 moves graded':'4 of 4 moves graded'))
      if(!accept) assert.match(await stats.innerText(),/Cost per graded move −11.1 pp/)
      if(!practice) {
        await page.getByRole('combobox').selectOption('solver')
        await page.getByText('Luck-adjusted win rate').waitFor()
      }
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
