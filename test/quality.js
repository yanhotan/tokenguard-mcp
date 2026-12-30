import { counter } from '../dist/tokens.js'
import { pack,strategies } from '../dist/packing.js'
import { homedir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'

const count=counter(process.env.TOKENGUARD_HOME||join(homedir(),'.tokenguard'),'o200k_base')
const rows=[]
for(const kind of ['logs','code','prose','jsonl']) for(let seed=0;seed<15;seed++){
  const id=kind+'-'+seed
  const lines=Array.from({length:800},(_,i)=>{
    const marker=i===300+seed*5?'reconcile ledger quartz '+id:''
    switch(kind){
      case 'logs': return marker||'INFO processing batch '+(i%30)
      case 'code': return 'const field'+i+' = '+(i+seed)+' // '+marker
      case 'prose': return 'Entry '+i+' for report '+seed+' includes the latest statement. '+marker
      case 'jsonl': return JSON.stringify({id:i,group:seed,status:marker||'pending'})
    }
  })
  lines[88]='required '+id
  const text=lines.join('\n')
  for(const strategy of strategies) for(const budget of [1000,4000,8000]){
    const output=pack(text,count,{strategy,budget,protect:[[89,89]],query:'reconcile ledger quartz'})
    const required=output.text.includes('required '+id)
    assert.ok(required && count(output.text)<=budget)
    rows.push({id,strategy,budget,original:output.original_tokens,packed:output.packed_tokens,
      required,queryHit:output.text.includes('reconcile ledger quartz '+id)})
  }
}
console.log(JSON.stringify(rows))
