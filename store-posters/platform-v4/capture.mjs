/** Capture 1.1.1 using an isolated, disposable fnOS test instance. Run from the repository root. */
import { createRequire } from 'node:module'
import { createServer } from 'node:http'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createJiti } from 'jiti'
import assert from 'node:assert/strict'

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright')
const jiti = createJiti(import.meta.url)
const load = path => jiti.import(resolve('packages', path+'.ts'))
const dest = resolve('dist/poster-source-1.1.1')
const bundle = resolve('dist/fnos-app-schulte-1.1.1.fpk')
const fp = createHash('sha256').update(readFileSync(bundle)).digest('hex')
assert.equal(fp,'b70261492ce3bdfb3a4843bf56cbad781ff26c692f70245817e1021189f60ff8')
const root = mkdtempSync(join(tmpdir(),'schulte-poster-'))
process.env.STORAGE_DIR = join(root,'db')
process.env.FNOS_SOCKET_PATH = join(root,'test.sock')
process.env.GATEWAY_PREFIX = '/app/fnos-app-schulte'
process.on('exit',()=>rmSync(root,{recursive:true,force:true}))
for (const args of [[bundle,'app.tgz'],['app.tgz']]) execFileSync('tar',['-xf',...args],{cwd:root})
const { getDb, upsertUser } = await load('server/services/db')
const { recordCompletion, recordCustomCompletion, recordTrackingCompletion } = await load('server/services/scores')
const { levelProfileForLevel, LAYOUT_UNLOCKS, customId, sharedConfigJson, validateCustomConfig } = await load('shared/levels')
const { trackingProfile, trackingParMs } = await load('shared/tracking')
const { rateTime } = await load('ui/src/game/format')
const { evaluate } = await load('shared/evaluation')
const db = getDb()
const heart = Array.from({length:97},(_,i)=>{
  const t = Math.PI*2*i/96
  return {x:Math.round(500+410*Math.sin(t)**3),y:Math.round(445-26*(13*Math.cos(t)-5*Math.cos(2*t)-2*Math.cos(3*t)-Math.cos(4*t)))}
})
const designs = [
  ['春日蜂巢','hex', 13,0, 20], ['心形接力','drawn',18,0,30],
  ['花间拾数','petal',24,2,40,8], ['星轨漫游','orbit',22,3,45,6],
  ['山谷回声','triangle',15,2,30], ['海浪节拍','wave',18,3,35,7]
].map(([name,shape,targetCount,distractorCount,seconds,swap])=>{
  const config={shape,targetCount,distractorCount,timeLimitMs:seconds*1000,path:shape==='drawn'?heart:null,...(swap?{dynamicSwapMs:swap*1000}:{})}
  assert.equal(validateCustomConfig(config),null)
  return {name,config,id:customId(config)}
})
const names = ['Mia','小满','海风','阿木','夏禾','朵朵']
const uid = 'demo-0'
let seed = 618
const rand = ()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296)
const now = Date.now()
const hour = 3600000
for (const [i,count] of [268,324,238,186,128,76].entries()) {
  const user = 'demo-'+i
  upsertUser(user,names[i])
  const play=(ms,age,errors=0)=>({ms:Math.round(ms),playedAt:Math.floor(now-age*hour),errors,seed:1+Math.floor(rand()*999999),submissionId:null})
  for(let level=1;level<=count;level++){
    const {targetCount,timeLimitMs} = levelProfileForLevel(level)
    const ms = (timeLimitMs || targetCount*1580)*(.395+rand()*.35+i*.016)
    const age = (count-level)*5.5+.4+i*2.15
    if(rand()<.41) recordCompletion(db,user,{...play(Math.min(ms*1.23,timeLimitMs||Infinity),age+.21,1),level},'v3')
    recordCompletion(db,user,{...play(ms,age),level},'v3')
  }
  const end=120-i*17
  for(let level=1;level<=end;level++){
    const {targetCount}=trackingProfile(level)
    const ms=trackingParMs(level,targetCount)*(.68+rand()*.37)
    recordTrackingCompletion(db,user,{...play(ms,(end-level)*10+.9+i*3),level})
  }
  for(const [k,{config,id}] of designs.entries()){
    if((i===0 && k===5) || (i>0 && (i+k)%4===0)) continue
    const ms=config.timeLimitMs*(.41+rand()*.15)
    recordCustomCompletion(db,user,{...play(ms,1.5+i*13+k*3.75),customId:id},{configJson:sharedConfigJson(config)})
  }
}
db.close()
process.chdir(root)
const {middleware}=await import(pathToFileURL(join(root,'server/server/index.mjs')))
const server = createServer((req,res)=>{
  // The fixture runs only on loopback. No live NAS, real identity or feedback service.
  if(req.url.includes('/api/feedback')){res.writeHead(200,{'Content-Type':'application/json'});res.end('{"ok":true,"data":{"items":[],"total":0}}');return}
  req.headers['x-trim-userid']=uid
  req.headers['x-trim-username']=names[0]
  middleware(req,res)
})
await new Promise(done=>server.listen(0,'127.0.0.1',done))
const base='http://127.0.0.1:'+server.address().port+process.env.GATEWAY_PREFIX+'/'
const { data:me } = await (await fetch(base+'api/me')).json()
const stars=me.records.reduce((sum,r)=>{
  const l=levelProfileForLevel(r.level)
  return sum+rateTime(r.bestMs,l.targetCount,l.timeLimitMs).stars
},0)
const evaluation=evaluate({classicCompleted:me.summary.completed,classicStars:stars,...me.summary})
const stats={...me.summary,stars,evaluation,players:names.length}
assert.equal(stats.completed,268)
assert.equal(stats.customCompleted,5)
assert.equal(stats.trackingCompleted,120)
console.log(stats)
mkdirSync(dest,{recursive:true})
writeFileSync(join(dest,'data.json'),JSON.stringify(stats,null,2))
const library=Object.fromEntries(designs.slice(0,3).map(({id,name,config},i)=>[id,{name,config,addedAt:now-(4-i)*86400000}]))
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH})
const sizes={pc:[1140,764],tablet:[1024,808],mobile:[390,732]}
const errors=[]
async function capture(format,[width,height]){
 const dir=join(dest,format)
 mkdirSync(dir,{recursive:true})
 const page=await browser.newPage({viewport:{width,height},deviceScaleFactor:2,hasTouch:format!=='pc',locale:'zh-CN',timezoneId:'Asia/Shanghai'})
 await page.route('**/*',route=>route.request().url().startsWith(base)?route.continue():route.abort())
 page.on('pageerror',error=>errors.push(String(error)))
 const prefix='schulte:user:'+uid+':'
 await page.addInitScript(settings=>{for(const [key,value] of Object.entries(settings))localStorage.setItem(key,JSON.stringify(value))},{
  [prefix+'layout-unlocks:v3']:LAYOUT_UNLOCKS.map(l=>l.level),[prefix+'custom-levels:v1']:library
 })
 page.setDefaultTimeout(6500)
 const el=s=>page.locator(s).first()
 const open=async (suffix,selector,h=height)=>{
   await page.setViewportSize({width,height:h})
   await page.goto(base+suffix)
   await el(selector).waitFor()
   await page.evaluate(()=>document.fonts.ready)
 }
 const shot=async (name,delay=240)=>{
   await page.waitForTimeout(delay)
   assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
   await page.screenshot({path:join(dir,name+'.png')})
 }
 const mobile=format==='mobile'
 const fit=async(name,selector,n=0,margin=18)=>{
   const bottom=await page.locator(selector).nth(n).evaluate(node=>node.getBoundingClientRect().bottom)
   const h=Math.ceil(bottom)+margin
   console.log(format,name,width,h)
   await page.setViewportSize({width,height:h})
   await shot(name)
 }
 try {
 await open('','.level-cell.done')
 assert((await el('.hero-stats').innerText()).includes(String(stars)))
 assert((await el('.hero-stats').innerText()).includes('600'))
 await fit('home','.band-section',mobile?0:1,16)
 await page.getByRole('tab',{name:'自定义关卡'}).click()
 await el('.family-save').waitFor()
 await fit('library',mobile?'.family-custom .rank-row':'.family-custom',0,mobile?5:16)
 await page.getByRole('button',{name:'设置',exact:true}).click()
 await el('.audio-options').waitFor()
 await page.setViewportSize({width,height})
 await shot('sound',420)
 await open('?view=leaderboard','.overall-person')
 assert.equal(await page.locator('.overall-person').count(),names.length)
 await fit('rank','.overall-card',mobile?2:5,mobile?6:18)
 await open('?view=me','.eval-score')
 assert((await el('.eval-score').innerText()).includes(String(evaluation.score)))
 await fit('profile','.me-panel',0,12)
 await open('?view=custom-editor&id='+designs[2].id,'.editor-preview')
 await fit('editor','.editor-form fieldset',1,10)
 await open('?view=custom-editor&id='+designs[1].id,'.draw-canvas')
 await fit('heart','.draw-meta',0,14)
 await open('?view=tracking&level=85','.tracking-svg', mobile?646:962)
 const tiles=page.locator('.tracking-cell')
 const order=await tiles.allTextContents()
 const stageShot=async name=>el('.tracking-svg').screenshot({path:join(dir,name+'.png')})
 await shot('track',2240)
 await page.waitForTimeout(2250)
 await stageShot('observe-board')
 await el('.tracking-cell[role="button"]').waitFor({timeout:8000})
 await page.waitForTimeout(1600)
 for(const digit of ['1','2','3','4']){
   await tiles.nth(order.indexOf(digit)).press('Enter')
   await page.waitForTimeout(145)
 }
 await page.mouse.click(4,4)
 assert.equal(await page.locator('.progress-track').getAttribute('aria-valuenow'),'4')
 await shot('seek',450)
 await stageShot('seek-board')
 await open('?level=3&s=127','.start-btn',mobile?646:height)
 await el('.start-btn').click()
 for(let i=1;i<=4;i++){
   await page.getByRole('button',{name:'数字 '+i,exact:true}).press('Enter')
   await page.waitForTimeout(305)
 }
 await page.mouse.click(4,4)
 await shot('classic',730)
 console.log('captured',format)
 }catch(err){console.error(format,(await el('body').innerText()).slice(0,300));throw err}
 finally {await page.close()}
}
try {
 const results=await Promise.allSettled(Object.entries(sizes).map(([format,size])=>capture(format,size)))
 for(const r of results)if(r.status==='rejected')throw r.reason
 assert.deepEqual(errors,[])
}finally{await browser.close();server.close()}
