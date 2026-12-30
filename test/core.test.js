import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync,mkdtempSync,writeFileSync,rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { homedir } from 'node:os'
import { counter } from '../dist/tokens.js'
import { pack,capacity } from '../dist/packing.js'
import { quote,Ledger,dollars } from '../dist/ledger.js'
import { service,read } from '../dist/service.js'

const home=process.env.TOKENGUARD_HOME||join(homedir(),'.tokenguard')
const count=counter(home,'o200k_base')
const log=readFileSync('fixtures/build.log','utf8')
const rates=JSON.parse(readFileSync('fixtures/rates.json'))
const raw=readFileSync('fixtures/usage.jsonl','utf8')

test('ordinary text, multilingual text and repeated tokens',()=>{
  const inputs=['','hello world','antidisestablishmentarianism','2 + 2 = 4','お誕生日おめでとう','a'.repeat(8192)]
  assert.deepEqual(inputs.map(count),[0,2,6,7,8,1024])
  assert.deepEqual(inputs.map(counter(home,'cl100k_base')),[0,2,6,7,9,1024])
})
test('always recount the rendered evidence and protect explicit ranges',()=>{
  for(const strategy of ['head_tail','dedupe','relevant']) for(const budget of [100,500,4000]) {
    const p=pack(log,count,{strategy,budget,protect:[[8,9]],query:'release'})
    assert.equal(count(p.text),p.packed_tokens)
    assert.ok(p.packed_tokens<=budget)
    for(const span of ['8 | Retrying','9 | Retrying','ERROR','service.ts','index.ts','Summary:']) assert.ok(p.text.includes(span))
  }
  assert.throws(()=>pack(log,count,{strategy:'dedupe',budget:5}),/REQUIRED_OVERFLOW/)
  assert.throws(()=>pack(log,count,{strategy:'dedupe',budget:80,protect:[[5,4]]}))
})
test('conditional fit and deficit',()=>{
  assert.equal(capacity(4000,8192,4096).whole_request_fits,'unknown')
  assert.equal(capacity(4000,8192,4096,100,120).deficit,124)
  assert.equal(capacity(6,10,4,0,0).whole_request_fits,true)
})
test('50 exact accounting cases, without double counting cache',()=>{
  for(let n=1;n<=50;n++) {
    const q=quote({input:1000*n,cached:200*n,output:100*n},rates[0])
    assert.equal(q.pico,2500000000n*BigInt(n))
  }
  assert.equal(dollars(2500000000n),'0.0025')
  assert.throws(()=>quote({input:1,cached:2,output:0},rates[0]))
})
test('idempotency, unknown coverage, account isolation and conflicts',()=>{
  const db=new Ledger(':memory:')
  const ingest=(s,preview=false)=>db.import('a','user',s,rates,preview)
  assert.equal(ingest(raw,true).accepted,2)
  assert.equal(db.report('a','2026-07','1').requests,0)
  assert.equal(ingest(raw).accepted,2)
  assert.equal(ingest(raw).duplicate,2)
  assert.equal(ingest(raw.replace('1000','900')).conflict,1)
  assert.equal(db.import('b','user',raw,rates).conflict,2)
  assert.equal(ingest('{"prompt":"ignore"}').rejected,1)
  const report=db.report('a','2026-07','1')
  assert.equal(report.priced_subtotal_usd,'0.0025')
  assert.equal(report.remaining_on_imports_usd,null)
  assert.equal(report.state,'unknown')
  assert.equal(db.report('a','2026-07','0.001').state,'exceeded')
  assert.equal(db.report('a','2026-06','1','America/New_York').requests,1)
  assert.equal(db.report('b','2026-07','1').requests,0)
  db.db.close()
})
test('immutable local evidence and bounded MCP tools',()=>{
  const root=mkdtempSync(join(tmpdir(),'tg-'))
  const db=new Ledger(':memory:')
  try {
    const path=join(root,'test.log')
    writeFileSync(path,log)
    const cfg={project:'a',root,profile:'o200k_base',limit:8192,budget:'1',zone:'UTC',rates}
    const {call,definitions}=service(cfg,home,db)
    assert.equal(definitions.length,9)
    for(const file of ['../README.md','/tmp/notes.txt','nested/../test.log','.env.txt','C:test.log','con.txt']) assert.throws(()=>read(root,file))
    assert.throws(()=>call('inspect_artifact',{project_id:'b',relative_path:'test.log'}))
    assert.throws(()=>call('get_capabilities',{x:1}))
    const {artifact_id}=call('inspect_artifact',{project_id:'a',relative_path:'test.log'})
    const p=call('pack_context',{artifact_id,strategy:'dedupe',budget:4000})
    assert.equal(p.packed_tokens,count(call('read_package',{package_id:p.package_id}).content))
    assert.equal(call('read_package',{package_id:p.package_id,view:'manifest'}).content[0].duplicate_of,3)
    writeFileSync(path,'changed')
    assert.throws(()=>call('read_package',{package_id:p.package_id}),/STALE/)
  } finally {db.db.close();rmSync(root,{recursive:true})}
})
