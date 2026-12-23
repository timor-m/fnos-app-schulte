import { readFileSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'
process.chdir(fileURLToPath(new URL('.',import.meta.url)))
const {assets}=JSON.parse(readFileSync('manifest.json'))
const digest=data=>createHash('sha256').update(data).digest('hex')
const dims={pc:[1920,1080],mobile:[750,1624],tablet:[1600,1200]}
assert.equal(new Set(assets.map(x=>x.sha256)).size,24)
for(const [selected,name,count] of [[true,'main',5],[false,'extras',3]]){
 const files=assets.filter(a=>a.selected===selected)
 const prefix=selected?'':'extras/'
 const archive='schulte-1.1.1-'+name+'.zip'
 for(const [format,dim] of Object.entries(dims)){
  const group=files.filter(f=>f.format===format)
  assert.equal(group.length,count)
  for(const f of group){
   const buf=readFileSync(f.file)
   assert.equal(buf.toString('ascii',1,4),'PNG')
   assert.deepEqual([buf.readUInt32BE(16),buf.readUInt32BE(20)],dim)
   assert(buf.length<5000000 && buf.length===f.bytes)
   assert.equal(digest(buf),f.sha256)
  }
 }
 const zip=execFileSync('zip',['-Xq','-',...files.map(x=>x.file.slice(prefix.length))],{cwd:prefix||'.',maxBuffer:24e6})
 writeFileSync(archive,zip)
 execFileSync('unzip',['-tq',archive])
 assert.equal(execFileSync('unzip',['-Z1',archive]).toString().trim().split('\n').length,files.length)
 for(const f of files)assert.equal(digest(execFileSync('unzip',['-p',archive,f.file.slice(prefix.length)],{maxBuffer:5e6})),f.sha256)
 console.log(archive,zip.length,files.length,digest(zip))
}
