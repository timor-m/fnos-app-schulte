/** Typeset the three store formats from unmodified captures. No network resources. */
import { createRequire } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { join,resolve } from 'node:path'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright')
const dir=fileURLToPath(new URL('.',import.meta.url))
const source=resolve('dist/poster-source-1.1.1')
const url=p=>pathToFileURL(p).href
const logo=resolve('packages/ui/src/assets/app-icon.png')
const sha=p=>createHash('sha256').update(readFileSync(p)).digest('hex')
const pages=[
 ['home','经典训练','六百关卡','循序挑战','从九宫格出发，解锁 13 种布局'],
 ['track','追踪挑战','追踪数字','翻面找回','500 关追踪挑战，先记位置，再按顺序点选'],
 ['heart','自定义关卡','画一颗心','出一道题','沿手绘路径排布数字，分享给家人挑战'],
 ['rank','家庭排行榜','全家上榜','各显身手','看经典总榜，也能逐关比成绩'],
 ['profile','个人评价','每次练习','都有记录','三种玩法累计积分，查看称号和段位进度'],
 ['classic','数字方格','从一开始','按序点选','按数字从小到大点选，实时查看用时与失误'],
 ['library','关卡分享','家人出题','随时接招','点开就能挑战，保存后还可以编辑'],
 ['sound','音效设置','三种音色','随心切换','试听清脆、木质和极简，调节提示音量']
]
const formats={pc:[1920,1080],mobile:[750,1624],tablet:[1600,1200]}
const manifest={app:'舒尔特训练',package:'fnos-app-schulte',version:'1.1.1',date:'2026-12-12',commit:'32fdecf',demo:JSON.parse(readFileSync(join(source,'data.json'))),logoSha256:sha(logo),assets:[]}
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH})
const render=await browser.newPage()
const css=`
*{box-sizing:border-box}
:root{--pine:#123e35;--green:#218058;--teal:#38695a;--copper:#ad5728;--soft:#657669;--serif:"Songti SC","STSongti-SC-Bold",serif;--sans:"PingFang SC",sans-serif}
body{margin:0;color:var(--pine);font-family:var(--sans);overflow:hidden;-webkit-font-smoothing:antialiased;background:#fbf9f2}
main{width:100vw;height:100vh;position:relative;overflow:hidden;isolation:isolate;background:radial-gradient(ellipse 72% 100% at 93% 23%,#d8ecdb 0%,#d8ecdb00 95%),radial-gradient(ellipse 54% 64% at 1% 106%,#f7e9d5 0%,#fbf9f200 94%)}
.halo{position:absolute;z-index:-1;width:88vw;height:88vw;border-radius:50%;right:-13vw;top:0;background:linear-gradient(135deg,#e4efdf44,#b7ddcbb3);box-shadow:0 0 0 32px #fff4,0 0 0 34px #8fb8a429}
.dots{position:absolute;z-index:-1;right:0;bottom:0;width:55%;height:51%;background-image:radial-gradient(#618a7640 1.6px,transparent 1.7px);background-size:26px 26px;mask-image:linear-gradient(145deg,transparent 44%,#000)}
header,footer,.copy,.visual,.trail{position:absolute}
header{top:6.2%;left:4.45%;display:flex;align-items:center;gap:20px;font:700 42px var(--serif);letter-spacing:2px}
header img{display:block;width:74px}
.copy{left:4.45%;top:26%;width:485px}
.topic{display:flex;align-items:center;gap:16px;color:var(--teal);font-size:24px;font-weight:600;letter-spacing:4px}
.topic i{display:block;width:50px;height:3px;background:#d88646}
h1{font:900 93px/1.27 var(--serif);letter-spacing:.015em;margin:26px 0 30px -.035em}
h1 span{display:block;white-space:nowrap}
h1 span+span{color:var(--green)}
.desc{font:400 30px/1.64 var(--sans);color:#485f55;letter-spacing:.02em}
.desc span{white-space:nowrap;display:block}
.visual{left:29.8%;right:3.75%;top:6.7%;bottom:10%;display:flex;align-items:center;justify-content:center}
.frame{display:block;max-width:100%;max-height:100%;height:auto;width:auto;border:10px solid #fff;border-radius:28px;box-shadow:0 0 0 1.4px #234b3e15,0 20px 65px -15px #244e3a3b,0 4px 15px #244e3a0b}
footer{left:4.45%;right:4.45%;bottom:3.7%;display:flex;align-items:center;gap:25px;font-size:20px;letter-spacing:2px;color:#566b61}
footer strong{font:600 23px "Avenir Next",sans-serif;letter-spacing:3px;color:var(--pine)}
footer .line{height:1.5px;background:#365a4233;flex:1}
.trail{left:4.25%;bottom:12.8%;width:345px}
.pair{display:flex;align-items:center;justify-content:space-between;width:100%;gap:4%}
.half{width:48%;display:flex;flex-direction:column;gap:28px}
.half .frame{width:100%}
.caption{display:flex;align-items:center;gap:16px;font-size:28px;font-weight:600;letter-spacing:2px}
.caption b{font:600 20px/45px "Avenir Next",sans-serif;letter-spacing:0;width:45px;border-radius:50%;background:var(--green);color:white;text-align:center}
.half+div .caption b{background:var(--copper)}
.tablet .copy{left:4%;top:28%;width:390px}
.tablet header,.tablet footer{left:4%}
.tablet header{font-size:38px}
.tablet header img{width:66px}
.tablet .topic{font-size:22px}
.tablet h1{font-size:79px;line-height:1.34}
.tablet .desc{font-size:26px}
.tablet .visual{left:29%;top:8%;bottom:11%;right:4%}
.tablet .trail{left:4%;width:300px;bottom:17%}
.tablet .halo{top:10%}
.mobile .halo{width:164vw;height:164vw;top:24%;right:-70vw}
.mobile header{top:2.75%;left:6.3%;font-size:33px;letter-spacing:1px;gap:13px}
.mobile header img{width:54px}
.mobile .topic{position:absolute;top:3.4%;right:6.3%;gap:12px;font-size:22px;letter-spacing:2px}
.mobile .topic i{width:32px}
.mobile .copy{position:static;width:auto}
.mobile h1{display:flex;align-items:center;justify-content:center;gap:26px;position:absolute;top:8.9%;width:100%;margin:0;font-size:74px;line-height:1.35}
.mobile .desc{position:absolute;top:16.2%;width:100%;text-align:center;font-size:27px;letter-spacing:.01em;white-space:nowrap}
.mobile .desc span{display:inline}
.mobile .trail{display:none}
.mobile .visual{left:6.2%;right:6.2%;top:20.8%;bottom:7.4%}
.mobile .frame{border-radius:38px;border-width:9px}
.mobile footer{left:6.3%;right:6.3%;bottom:2.5%;font-size:17px;gap:18px}
.mobile footer strong{font-size:20px}
.mobile .dots{background-size:22px 22px}
`
const trail=`<svg class="trail" viewBox="0 0 340 92" fill="none" aria-hidden="true">
<path d="M26 57C75 57 102 25 157 25S241 61 306 61" stroke="#537763" opacity=".58" stroke-width="2" stroke-dasharray="4 6"/>
${[[26,57,'#247954'],[157,25,'#276948'],[306,61,'#a9582c']].map(([x,y,c],k)=>`<circle cx="${x}" cy="${y}" r="23" fill="${k==0?c:'#fffbf1'}" stroke="${c}" stroke-width="2"/><text x="${x}" y="${y+8}" text-anchor="middle" fill="${k==0?'white':c}" style="font:600 24px 'Avenir Next',sans-serif">${k+1}</text>`).join('')}</svg>`
try{
for(const [format,[width,height]] of Object.entries(formats)){
 await render.setViewportSize({width,height})
 const mobile=format==='mobile'
 for(const [idx,[slug,label,a,b,description]] of pages.entries()){
  const number=String(idx+1).padStart(2,'0')
  const file=(idx<5?'':'extras/')+format+'/'+number+'-'+slug+'.png'
  const sources=[]
  const shot=name=>{
    const p=join(source,format,name+'.png')
    sources.push({name,sha256:sha(p)})
    return '<img class="frame" src="'+url(p)+'">'
  }
  const visual=slug==='track'&&!mobile ? '<div class="pair">'+['observe-board','seek-board'].map((s,i)=>
   '<div class="half"><div class="caption"><b>0'+(i+1)+'</b>'+(i?'翻面后依次找回':'观察移动的数字')+'</div>'+shot(s)+'</div>').join('')+'</div>' : shot(slug)
  const desc=mobile?description:description.replace('，','，</span><span>')
  const html=`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><style>${css}</style><main class="${format}"><div class="halo"></div><div class="dots"></div>
  <header><img src="${url(logo)}">舒尔特训练</header>
  <div class="copy"><div class="topic"><i></i>${label}</div><h1><span>${a}</span><span>${b}</span></h1><div class="desc"><span>${desc}</span></div></div>
  ${trail}<div class="visual">${visual}</div><footer><strong>${number}</strong><div class="line"></div>演示数据 · 仅作功能展示</footer></main></html>`
  const temp=join(source,'page.html')
  writeFileSync(temp,html)
  await render.goto(url(temp))
  const check=await render.evaluate(async()=>{
   await document.fonts.ready
   const box=sel=>document.querySelector(sel).getBoundingClientRect()
   const mobile=document.querySelector('.mobile')
   const imgs=[...document.images]
   return {images:imgs.every(i=>i.naturalWidth>0),inside:imgs.every(i=>{const r=i.getBoundingClientRect();return r.x>=0&&r.y>=0&&r.right<=innerWidth&&r.bottom<box('footer').top}),
    gap:mobile ? box('.frame').top-box('.desc').bottom : Math.min(...[...document.querySelectorAll('.desc span')].map(s=>box('.frame').left-s.getBoundingClientRect().left-s.scrollWidth)),safe:!mobile||box('.desc').width>=document.querySelector('.desc').scrollWidth}
  })
  assert(check.images && check.inside && check.safe, file+JSON.stringify(check))
  if(check.gap<0)console.log('Check text spacing:',file,check.gap)
  const path=join(dir,file)
  mkdirSync(join(path,'..'),{recursive:true})
  const png=await render.screenshot({path})
  assert.equal(png.readUInt32BE(16),width)
  assert.equal(png.readUInt32BE(20),height)
  assert(png.length<5000000)
  manifest.assets.push({file,format,number,label,headline:[a,b],description,selected:idx<5,pixels:[width,height],bytes:png.length,sha256:sha(path),sources})
 }
}
writeFileSync(join(dir,'manifest.json'),JSON.stringify(manifest,null,2)+'\n')
await render.setViewportSize({width:1440,height:860})
await render.goto(url(join(dir,'index.html')))
await render.locator('[data-format=mobile]').click()
await render.evaluate(()=>Promise.all([...document.querySelectorAll('figure img')].map(i=>i.decode())))
const clip=await render.locator('#main').boundingBox()
clip.height=(await render.locator('#main .art').first().boundingBox()).height
await render.screenshot({clip,path:join(dir,'overview.jpg'),quality:95})
console.log(manifest.assets.length,'posters rendered')
}finally{await browser.close()}
