#!/usr/bin/env node
import { existsSync,mkdirSync,readFileSync,writeFileSync,realpathSync,statSync } from 'node:fs'
import { join,resolve } from 'node:path'
import { homedir } from 'node:os'
import { createInterface } from 'node:readline'
import { profiles,install,counter,ensure,type Profile } from './tokens.js'
import { service,read,type Config } from './service.js'
import { Ledger,label,money } from './ledger.js'
import { pack } from './packing.js'

const dir=resolve(process.env.TOKENGUARD_HOME??join(homedir(),'.tokenguard'))
const fixtures=resolve(import.meta.dirname,'../fixtures')
const [, , command='help', ...args]=process.argv
const json=(value:unknown)=>console.log(JSON.stringify(value,null,2))
const file=(name:string)=>readFileSync(join(fixtures,name),'utf8')
function safe(e:unknown) {
  return e instanceof Error&&/^[A-Z_0-9]+$/.test(e.message)?e.message:'CHECK_FILE_CONFIG_OR_ENCODING'
}
async function server(api:ReturnType<typeof service>) {
  const send=(value:unknown)=>console.log(JSON.stringify(value))
  for await(const line of createInterface({input:process.stdin})) {
    let id=null
    try {
      ensure(line.length<65536)
      const message=JSON.parse(line)
      id=message.id
      if(id===undefined) continue
      ensure(message.jsonrpc==='2.0')
      const {method,params}=message
      let result:unknown
      if(method==='initialize') result={
        protocolVersion:['2025-06-18','2025-03-26','2024-11-05'].includes(params?.protocolVersion)
          ?params.protocolVersion:'2025-06-18',
        serverInfo:{name:'tokenguard-mcp',version:'0.1.0'},capabilities:{tools:{}}}
      else if(method==='tools/list') result={tools:api.definitions}
      else if(method==='ping') result={}
      else if(method==='tools/call') {
        try {
          const value=api.call(params.name,params.arguments)
          result={content:[{type:'text',text:JSON.stringify(value)}]}
        } catch(e) {result={isError:true,content:[{type:'text',text:safe(e)}]}}
      } else { send({jsonrpc:'2.0',id,error:{code:-32601,message:'Unknown method'}});continue }
      send({jsonrpc:'2.0',id,result})
    } catch {send({jsonrpc:'2.0',id,error:{code:-32600,message:'Invalid message'}})}
  }
}
async function main() {
  if(command==='help') return console.log('tokenguard install ENCODING [FILE] | demo | init PROJECT ROOT | config PROJECT | serve PROJECT | check PROJECT FILE LIMIT | import PROJECT ACCOUNT JSONL [--commit] | report PROJECT YYYY-MM')
  mkdirSync(dir,{recursive:true,mode:0o700})
  if(command==='install') return json(await install(dir,args[0] as Profile,args[1]))
  if(command==='demo') {
    const log=file('build.log')
    const result=pack(log,counter(dir,'o200k_base'),{budget:4000,strategy:'dedupe'})
    const ledger=new Ledger(':memory:')
    const ingest=()=>ledger.import('demo','demo',file('usage.jsonl'),JSON.parse(file('rates.json')))
    const {omitted,...summary}=result
    json({summary,omission_ranges:omitted.length,first_import:ingest(),replay:ingest(),usage:ledger.report('demo','2026-07','1')})
    ledger.db.close()
    return
  }
  const [project,second,third,fourth]=args
  label(project)
  ensure(/^[a-zA-Z0-9_-]+$/.test(project))
  const path=join(dir,project+'.json')
  if(command==='init') {
    ensure(second&&statSync(second).isDirectory())
    const cfg:Config={project,root:realpathSync(second),profile:'o200k_base',limit:8192,budget:'10',zone:'UTC',rates:[]}
    writeFileSync(path,JSON.stringify(cfg,null,2)+'\n',{flag:'wx',mode:0o600})
    return json({config:path,root:cfg.root})
  }
  ensure(existsSync(path),'PROJECT_NOT_REGISTERED')
  const cfg:Config=JSON.parse(readFileSync(path,'utf8'))
  ensure(cfg.project===project&&Object.hasOwn(profiles,cfg.profile)&&Array.isArray(cfg.rates)&&cfg.rates.length<=50)
  for(const card of cfg.rates) {
    label(card.model)
    ensure(card.start<card.end&&[card.start,card.end].every(d=>new Date(d).toISOString()===d),'INVALID_PERIOD')
    for(const cost of [card.input,card.cached,card.output]) if(cost!==undefined) money(cost)
  }
  if(command==='config') return json({mcpServers:{tokenguard:{command:process.execPath,
    args:[import.meta.filename,'serve',project],env:{TOKENGUARD_HOME:dir}}}})
  if(command==='check') {
    const limit=Number(third)
    ensure(Number.isSafeInteger(limit)&&limit>0)
    const tokens=counter(dir,cfg.profile)(read(cfg.root,second))
    json({encoding:cfg.profile,tokens,limit,pass:tokens<=limit})
    if(tokens>limit) process.exitCode=2
    return
  }
  const ledger=new Ledger(join(dir,'usage.db'))
  try {
    if(command==='serve') return await server(service(cfg,dir,ledger))
    if(command==='report') return json(ledger.report(project,second,cfg.budget,cfg.zone))
    if(command==='import') {
      ensure(statSync(third).isFile()&&statSync(third).size<=8*1024*1024)
      const result=ledger.import(project,second,readFileSync(third,'utf8'),cfg.rates,fourth!=='--commit')
      json(result)
      if(result.rejected||result.conflict) process.exitCode=3
      return
    }
    throw Error('UNKNOWN_COMMAND')
  } finally {ledger.db.close()}
}
main().catch(e=>{console.error(safe(e));process.exitCode=3})
