import { randomUUID } from 'node:crypto'
import { lstatSync,realpathSync,readFileSync,openSync,closeSync,fstatSync,constants } from 'node:fs'
import { join,isAbsolute } from 'node:path'
import { Ledger,quote,dollars,rate,type Price } from './ledger.js'
import { pack,strategies,capacity } from './packing.js'
import { counter,digest,ensure,profiles,type Profile,type Counter } from './tokens.js'

export type Config={project:string; root:string; profile:Profile; limit:number; budget:string; zone:string; rates:Price[]}
export function read(root:string,path:string) {
  ensure(typeof path==='string'&&!isAbsolute(path)&&/\.(?:txt|log|md|js|ts|py|jsonl?|ndjson)$/i.test(path),'INVALID_PATH')
  let file=realpathSync(root)
  for(const name of path.split(/[\\/]/)) {
    ensure(!/[:\0]|[. ]$/.test(name)&&name&&!name.startsWith('.')&&!/^(?:com\d|lpt\d|nul|aux|prn|con)(?:\.|$)/i.test(name),'INVALID_PATH')
    file=join(file,name)
    ensure(!lstatSync(file).isSymbolicLink(),'LINK_DENIED')
  }
  const before=lstatSync(file,{bigint:true})
  ensure(before.isFile()&&before.nlink===1n&&before.size<=524288&&realpathSync(file)===file,'INVALID_FILE')
  const fd=openSync(file,constants.O_RDONLY|(constants.O_NOFOLLOW??0))
  try {
    const stat=fstatSync(fd,{bigint:true})
    ensure((stat.dev===before.dev||(process.platform==='win32'&&before.dev===0n))&&stat.ino===before.ino&&stat.size===before.size,'CHANGED')
    const text=new TextDecoder('utf8',{fatal:true,ignoreBOM:true}).decode(readFileSync(fd))
    ensure(!text.includes('\0')&&fstatSync(fd,{bigint:true}).mtimeNs===before.mtimeNs,'CHANGED')
    return text
  } finally {closeSync(fd)}
}

type Field={type:string;enum?:readonly string[];items?:Field;maximum?:number;minimum?:number;maxLength?:number}
const str:Field={type:'string',maxLength:512}
const num:Field={type:'integer',minimum:0,maximum:1e9}
const project={project_id:str}
const id={artifact_id:str}
const period={...project,period:str}
const usage={input:num,cached:num,output:num}
const ranges:Field={type:'array',items:{type:'array',items:num}}
function valid(field:Field,value:any):boolean {
  if(field.type==='array') return Array.isArray(value)&&value.length<=100&&value.every(v=>valid(field.items!,v))
  if(field.type==='integer') return Number.isInteger(value)&&value>=0&&value<=1e9
  return typeof value==='string'&&value.length<=512&&value.length>0&&(!field.enum||field.enum.includes(value))
}
type Tool={description:string;inputSchema:{type:'object';properties:Record<string,Field>;required:string[];additionalProperties:false};run:(a:any)=>unknown}
function tool(description:string,fields:Record<string,Field>,run:Tool['run'],optional:Record<string,Field>={}):Tool {
  return {description,inputSchema:{type:'object',properties:{...fields,...optional},required:Object.keys(fields),additionalProperties:false},run}
}

export function service(cfg:Config,dir:string,ledger:Ledger) {
  const counters=new Map<Profile,Counter>()
  const artifacts=new Map<string,{path:string;hash:string;expires:number}>()
  const packages=new Map<string,{source:string;result:ReturnType<typeof pack>}>()
  function count(name:Profile) {
    if(!counters.has(name)) counters.set(name,counter(dir,name))
    return counters.get(name)!
  }
  function load(key:string) {
    const f=artifacts.get(key)
    ensure(f&&Date.now()<f.expires,'EXPIRED')
    const text=read(cfg.root,f.path)
    ensure(digest(text)===f.hash,'STALE')
    return text
  }
  const cleanup=()=>{
    for(const [id,entry] of artifacts) if(entry.expires<=Date.now()) artifacts.delete(id)
    for(const [id,entry] of packages) if(!artifacts.has(entry.source)) packages.delete(id)
  }
  const timer=setInterval(cleanup,30000)
  timer.unref()
  const report=(a:any)=>ledger.report(cfg.project,a.period,cfg.budget,cfg.zone)
  const tools:Record<string,Tool>={
    get_capabilities:tool('Project, encoding coverage and active limits',{},()=>({
      project:cfg.project,profile_id:cfg.profile,limit:cfg.limit,encodings:Object.keys(profiles).filter(name=>{
        try { count(name as Profile); return true } catch { return false }
      }),rates:cfg.rates,coverage:'Only supplied artifacts and accepted imports'})),
    inspect_artifact:tool('Register an approved relative file for 15 minutes',{...project,relative_path:str},a=>{
      ensure(artifacts.size<64,'SESSION_LIMIT')
      const text=read(cfg.root,a.relative_path)
      const artifact_id=randomUUID(),hash=digest(text),expires=Date.now()+900000
      artifacts.set(artifact_id,{path:a.relative_path,hash,expires})
      return {artifact_id,hash,bytes:Buffer.byteLength(text),expires}
    }),
    count_tokens:tool('Count ordinary text only',{...id,encoding:{...str,enum:Object.keys(profiles)}},a=>({
      encoding:a.encoding,sha256:profiles[a.encoding as Profile],tokens:count(a.encoding)(load(a.artifact_id)),scope:'text only'})),
    plan_context:tool('Calculate conditional capacity including reservations',{...id,profile_id:str,output_reserve:num},a=>{
      ensure(a.profile_id===cfg.profile)
      return capacity(count(cfg.profile)(load(a.artifact_id)),cfg.limit,a.output_reserve,a.history,a.overhead)
    },{history:num,overhead:num}),
    pack_context:tool('Fit text to a token budget. Protect inclusive one-based line ranges.',{...id,budget:num,strategy:{...str,enum:strategies}},a=>{
      ensure(packages.size<24,'SESSION_LIMIT')
      const result=pack(load(a.artifact_id),count(cfg.profile),a)
      const package_id=randomUUID()
      packages.set(package_id,{source:a.artifact_id,result})
      const {text,omitted,...stats}=result
      return {...stats,package_id,encoding:cfg.profile,omission_ranges:omitted.length,billing_effect:'unobserved'}
    },{protect:ranges,query:str}),
    read_package:tool('Retrieve a compact text page or omission manifest',{package_id:str},a=>{
      const p=packages.get(a.package_id)
      ensure(p,'UNKNOWN_PACKAGE')
      load(p.source)
      const manifest=a.view==='manifest'
      const offset=a.offset??0, end=offset+(manifest?40:3000)
      const data=manifest?p.result.omitted:Array.from(p.result.text)
      ensure(offset<=data.length)
      return {source:p.source,content:manifest?data.slice(offset,end):data.slice(offset,end).join(''),
        next_offset:end<data.length?end:null}
    },{offset:num,view:{...str,enum:['text','manifest']}}),
    estimate_cost:tool('Price a projection. Input includes cached tokens.',{profile_id:str,...usage},a=>{
      const price=rate(cfg.rates,a.profile_id,new Date().toISOString())
      const {pico,missing}=quote(a,price)
      return {priced_subtotal_usd:dollars(pico),missing,rate:price??null,projection:true}
    }),
    usage_report:tool('Recorded usage by YYYY-MM',period,report),
    budget_status:tool('Thresholds on accepted imports for YYYY-MM',period,report)
  }
  function call(name:string,args:any={}) {
    cleanup()
    ensure(Object.hasOwn(tools,name)&&args&&typeof args==='object'&&!Array.isArray(args))
    const {inputSchema:s,run}=tools[name]
    ensure(s.required.every(k=>Object.hasOwn(args,k))&&Object.entries(args).every(([k,v])=>
      Object.hasOwn(s.properties,k)&&valid(s.properties[k],v)))
    if(Object.hasOwn(args,'project_id')) ensure(args.project_id===cfg.project,'WRONG_PROJECT')
    return run(args)
  }
  return {call,definitions:Object.entries(tools).map(([name,{run,...meta}])=>({name,...meta}))}
}
