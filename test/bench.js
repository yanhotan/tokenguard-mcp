import { readFileSync } from 'node:fs'
import { homedir,cpus } from 'node:os'
import { join } from 'node:path'
import { counter } from '../dist/tokens.js'
import { pack,strategies } from '../dist/packing.js'
const input=readFileSync('fixtures/build.log','utf8')
const started=performance.now()
const count=counter(process.env.TOKENGUARD_HOME||join(homedir(),'.tokenguard'),'o200k_base')
const report={node:process.version,cpu:cpus()[0].model,encoding:'o200k_base',load_ms:performance.now()-started,
  fixture:'build.log',original_tokens:count(input),sample_size:100,timings:{}}
for(const strategy of strategies){
  const work=()=>pack(input,count,{budget:4000,strategy,query:'task release'})
  let out
  for(let i=0;i<5;i++) work()
  const times=Array.from({length:100},()=>{
    const start=performance.now()
    out=work()
    return +((performance.now()-start).toFixed(3))
  })
  const sorted=[...times].sort((a,b)=>a-b)
  report.timings[strategy]={tokens:out.packed_tokens,median_ms:(sorted[49]+sorted[50])/2,p95_ms:sorted[94],times}
}
console.log(JSON.stringify(report,null,2))
