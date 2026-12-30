import test from 'node:test'
import assert from 'node:assert/strict'
import {Ledger} from '../dist/ledger.js'

const rates=[{model:'example',start:'2026-01-01T00:00:00.000Z',end:'2027-01-01T00:00:00.000Z',
  input:'2',cached:'0.5',output:'8'}]
const row=(id,overrides={})=>JSON.stringify({id,model:'example',timestamp:'2026-07-01T01:00:00.000Z',
  input:1000,cached:200,output:100,...overrides})
const harness=t=>{
  const db=new Ledger(':memory:')
  t.after(()=>db.db.close())
  const ingest=(data,preview=false)=>db.import('project','account',data,rates,preview)
  const report=(period='2026-07',zone='UTC',limit='1')=>db.report('project',period,limit,zone)
  return {db,ingest,report}
}

test('a mixed import preserves the subtotal while withholding headroom',t=>{
  const {db,ingest,report}=harness(t)
  const result=ingest([row('first'),row('sensitive_id',{cached:2000,prompt:'PRIVATE_TEXT'}),row('first',{input:1200})].join('\n'))
  assert.equal(result.accepted,1)
  assert.equal(result.conflict,1)
  assert.equal(result.rejected,1)
  assert.doesNotMatch(db.db.prepare('SELECT info FROM batches').get().info,/PRIVATE_TEXT|sensitive_id|2000/)
  const summary=report()
  assert.equal(summary.requests,1)
  assert.deepEqual(summary.import_issues,['conflict','rejected'])
  assert.equal(summary.state,'unknown')
  assert.equal(summary.incomplete,true)
  assert.equal(summary.priced_subtotal_usd,'0.0025')
  assert.equal(summary.remaining_on_imports_usd,null)
  const over=report('2026-07','UTC','0.002')
  assert.equal(over.state,'exceeded')
  assert.equal(over.remaining_on_imports_usd,null)
})

test('dated issues follow project time zone and skip unrelated months',t=>{
  const {ingest,report}=harness(t)
  ingest([row('boundary',{input:-1}),row('later',{timestamp:'2026-07-15T12:00:00.000Z'})].join('\n'))
  assert.deepEqual(report('2026-06','America/New_York').import_issues,['rejected'])
  assert.equal(report('2026-07','America/New_York').incomplete,false)
  assert.equal(report().incomplete,true)
})

test('bad lines stay private, preview rolls back and clean replays do not erase warnings',t=>{
  const {ingest,report,db}=harness(t)
  ingest(row('valid'))
  ingest('SECRET_INVALID_JSON',true)
  assert.equal(report().state,'within_imported_budget')
  ingest('SECRET_INVALID_JSON')
  ingest(row('valid'))
  assert.deepEqual(report().import_issues,['undated_rejection'])
  assert.equal(report().remaining_on_imports_usd,null)
  assert.doesNotMatch(JSON.stringify(db.db.prepare('SELECT * FROM batches').all()),/SECRET_INVALID_JSON/)
  assert.deepEqual(db.report('another','2026-07','1').import_issues,[])
})

test('price omissions are explicit and ambiguous pricing rolls back the entire batch',t=>{
  const {db,report}=harness(t)
  const card={...rates[0],cached:undefined}
  db.import('project','account',row('valid'),[card])
  assert.deepEqual(report().missing_price_categories,['cached'])
  assert.equal(report().priced_subtotal_usd,'0.0024')
  assert.equal(report().incomplete,true)
  assert.throws(()=>db.import('project','account',[row('a',{model:'free'}),row('b')].join('\n'),[card,card]),/AMBIGUOUS_RATE/)
  assert.equal(report().requests,1)
})

test('conflicting timestamps affect both months without counting a request twice',t=>{
  const {ingest,report}=harness(t)
  ingest(row('shared'))
  ingest(row('shared',{timestamp:'2026-08-01T00:00:00.000Z'}))
  assert.equal(report().requests,1)
  assert.equal(report('2026-08').requests,0)
  for(const period of ['2026-07','2026-08']) assert.deepEqual(report(period).import_issues,['conflict'])
})
