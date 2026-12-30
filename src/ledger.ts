import { DatabaseSync } from 'node:sqlite'
import { digest,ensure } from './tokens.js'

export type Usage={input:number; cached:number; output:number}
export type Price={model:string; start:string; end:string; input?:string; cached?:string; output?:string}
type Event=Usage&{model:string; id:string; timestamp:string; source:string; account:string}
const categories=['input','cached','output'] as const
export function label(s:unknown):asserts s is string {
  ensure(typeof s==='string'&&/^[\w.:-]{1,128}$/.test(s))
}
function checkUsage(u:Usage) {
  for(const key of categories) ensure(Number.isSafeInteger(u[key])&&u[key]>=0&&u[key]<=1e10)
  ensure(u.cached<=u.input,'CACHE_EXCEEDS_INPUT')
}
export function money(s:string) {
  ensure(typeof s==='string'&&/^\d{1,10}(\.\d{1,6})?$/.test(s),'INVALID_PRICE')
  const [d,f='']=s.split('.')
  return BigInt(d+f.padEnd(6,'0'))
}
export function dollars(pico:bigint) {
  const value=pico.toString().padStart(13,'0')
  return value.slice(0,-12)+'.'+value.slice(-12).replace(/0{1,10}$/,'')
}

export function quote(usage:Usage,card?:Price) {
  checkUsage(usage)
  const quantities={...usage,input:usage.input-usage.cached}
  let pico=0n
  const missing:string[]=[]
  for(const key of categories) {
    const price=card?.[key]
    if(!quantities[key]) continue
    if(price===undefined) missing.push(key)
    else pico+=money(price)*BigInt(quantities[key])
  }
  return {pico,missing}
}

export function rate(cards:Price[],model:string,timestamp:string) {
  const matching=cards.filter(c=>c.model===model&&c.start<=timestamp&&timestamp<c.end)
  ensure(matching.length<=1,'AMBIGUOUS_RATE')
  return matching[0]
}
function timestampOf(row:any):string {
  const api=row?.object==='response'
  if(api) ensure(Number.isSafeInteger(row.created_at))
  const timestamp=api?new Date(row.created_at*1000).toISOString():row?.timestamp
  ensure(typeof timestamp==='string'&&timestamp.length===24&&new Date(timestamp).toISOString()===timestamp)
  return timestamp
}

type Issue={kind:'rejected'|'conflict';stamp:string|null}
function event(row:any,account:string,timestamp:string):Event {
  const api=row.object==='response'
  if(api) ensure(row.status==='completed')
  const data:Event={account,id:row.id,model:row.model,timestamp,source:api?'openai':'normalized',
    input:api?row.usage.input_tokens:row.input,
    cached:api?row.usage.input_tokens_details?.cached_tokens:row.cached,
    output:api?row.usage.output_tokens:row.output}
  for(const key of [account,data.id,data.model]) label(key)
  checkUsage(data)
  return data
}
export class Ledger {
  db:DatabaseSync
  constructor(file:string) {
    this.db=new DatabaseSync(file)
    this.db.exec('PRAGMA busy_timeout=2500; CREATE TABLE IF NOT EXISTS events (id TEXT PRIMARY KEY, project TEXT, stamp TEXT, data TEXT, price TEXT, missing TEXT, version TEXT); CREATE TABLE IF NOT EXISTS batches (project TEXT, stamp TEXT, info TEXT)')
  }
  import(project:string,account:string,raw:string,cards:Price[],preview=false) {
    label(project); label(account)
    const stats={accepted:0,duplicate:0,conflict:0,rejected:0,preview,digest:digest(raw)}
    const issues:Issue[]=[]
    const lines=raw.split(/\r?\n/).filter(s=>s.trim())
    ensure(lines.length>0&&lines.length<=10000)
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const find=this.db.prepare('SELECT project,data,stamp FROM events WHERE id=?')
      const add=this.db.prepare('INSERT INTO events VALUES (?,?,?,?,?,?,?)')
      for(const line of lines) {
        let e:Event
        let stamp:string|null=null
        try {
          const row=JSON.parse(line)
          stamp=timestampOf(row)
          e=event(row,account,stamp)
        } catch {
          stats.rejected++
          issues.push({kind:'rejected',stamp})
          continue
        }
        const key=digest(JSON.stringify([e.source,account,e.id]))
        const prior=find.get(key)
        const data=JSON.stringify(e)
        if(prior) {
          if(prior.project===project&&prior.data===data) stats.duplicate++
          else {
            stats.conflict++
            issues.push({kind:'conflict',stamp:e.timestamp})
            // A timestamp conflict within this project makes both periods suspect.
            if(prior.project===project&&prior.stamp!==e.timestamp)
              issues.push({kind:'conflict',stamp:String(prior.stamp)})
          }
          continue
        }
        const card=rate(cards,e.model,e.timestamp)
        const {pico,missing}=quote(e,card)
        add.run(key,project,e.timestamp,data,pico.toString(),missing.join(','),card?digest(JSON.stringify(card)):null)
        stats.accepted++
      }
      this.db.prepare('INSERT INTO batches VALUES (?,?,?)').run(project,new Date().toISOString(),JSON.stringify({
        ...stats,issues
      }))
      this.db.exec(preview?'ROLLBACK':'COMMIT')
      return stats
    } catch(err) { this.db.exec('ROLLBACK'); throw err }
  }
  report(project:string,period:string,budget:string,zone='UTC') {
    label(project)
    ensure(/^\d{4}-(0[1-9]|1[0-2])$/.test(period))
    const fmt=new Intl.DateTimeFormat('en-CA',{year:'numeric',month:'2-digit',timeZone:zone})
    const inPeriod=(stamp:string)=>{
      const parts=fmt.formatToParts(new Date(stamp))
      return ['year','month'].map(k=>parts.find(p=>p.type===k)?.value).join('-')===period
    }
    const missing=new Set<string>()
    let pico=0n,unknown=0,requests=0
    const totals={input:0,cached:0,output:0}
    const priceVersions=new Set<string>()
    for(const row of this.db.prepare('SELECT * FROM events WHERE project=?').iterate(project)) {
      if(!inPeriod(String(row.stamp))) continue
      const e=JSON.parse(String(row.data))
      for(const key of categories) {
        totals[key]+=e[key]
        ensure(Number.isSafeInteger(totals[key]))
      }
      requests++
      if(row.missing) {
        unknown++
        for(const category of String(row.missing).split(',')) missing.add(category)
      }
      if(row.version) priceVersions.add(String(row.version))
      pico+=BigInt(String(row.price))
    }
    // Keep only a timestamp and classification for problematic rows. A malformed
    // row with no reliable date prevents claiming coverage in any project month.
    const warnings=new Set<string>()
    let latest:string|null=null
    for(const row of this.db.prepare('SELECT stamp,info FROM batches WHERE project=? ORDER BY rowid DESC').iterate(project)) {
      latest??=String(row.stamp)
      const info=JSON.parse(String(row.info))
      if(!info.conflict&&!info.rejected) continue
      if(!info.issues) {
        // Older databases only retained project-level rejection counts.
        warnings.add('legacy_import_issues')
        continue
      }
      for(const issue of info.issues as Issue[]) {
        if(issue.stamp===null) warnings.add('undated_rejection')
        else if(inPeriod(issue.stamp)) warnings.add(issue.kind)
      }
    }
    const limit=money(budget)*1000000n
    ensure(limit>0n)
    const flag=[100,95,80].find(n=>pico*100n>=limit*BigInt(n))??0
    const partial=unknown>0||requests===0||warnings.size>0
    return {project,period,zone,coverage:'accepted imports only',requests,totals,unpriced_requests:unknown,
      incomplete:partial,import_issues:[...warnings].sort(),missing_price_categories:[...missing].sort(),
      rate_versions:[...priceVersions],latest_import:latest,priced_subtotal_usd:dollars(pico),
      budget_usd:budget,threshold_percent:flag,remaining_on_imports_usd:partial?null:dollars(limit>pico?limit-pico:0n),
      state:flag===100?'exceeded':partial?'unknown':flag?'warning':'within_imported_budget'}
  }
}
