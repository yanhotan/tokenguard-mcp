import { ensure,type Counter } from './tokens.js'
export const strategies=['head_tail','dedupe','relevant'] as const
export type Strategy=typeof strategies[number]
export interface Options {
  budget:number; strategy:Strategy; query?:string; protect?:number[][]
}
export function capacity(input:number,limit:number,reserve:number,history?:number,overhead?:number) {
  for(const n of [input,limit,reserve,history??0,overhead??0]) ensure(Number.isSafeInteger(n)&&n>=0&&n<=1e9)
  const available=limit-reserve-(history??0)-(overhead??0)
  return {available:Math.max(available,0),deficit:Math.max(0,input-available),
    whole_request_fits: history===undefined||overhead===undefined?'unknown':input<=available,
    assumptions:{history:history??null,overhead:overhead??null,output_reserve:reserve,limit}}
}

const terms=(s:string)=>new Set(s.toLowerCase().match(/[\p{L}\p{N}_-]+/gu)??[])
export function pack(input:string,count:Counter,options:Options) {
  const {strategy,budget,protect=[],query=''}=options
  ensure(Number.isInteger(budget)&&budget>0&&budget<=1e6&&strategies.includes(strategy))
  ensure(Array.isArray(protect)&&protect.length<=100&&typeof query==='string'&&query.length<=512)
  const lines=input.split(/\r?\n/)
  ensure(lines.length<=30000,'TOO_MANY_LINES')
  const original=count(input)
  const must=new Set<number>()
  for(const pair of protect) {
    ensure(Array.isArray(pair)&&pair.length===2&&pair.every(Number.isSafeInteger))
    const [a,b]=pair
    ensure(a>=1&&a<=b&&b<=lines.length)
    for(let n=a;n<=b;n++) must.add(n-1)
  }
  const first=new Map<string,number>(), duplicates=new Map<number,number>()
  let stack=false, seenFailure=false
  lines.forEach((line,i)=>{
    const prior=first.get(line)
    if(prior===undefined) first.set(line,i)
    else if(strategy!=='head_tail') duplicates.set(i,prior)
    if(stack&&/^\s+/.test(line)) must.add(i)
    else stack=false
    if(/\b(error|fatal|exception|failed|failure)\b/i.test(line)) {
      if(prior===undefined) must.add(i)
      if(!seenFailure) { stack=true; seenFailure=true }
    }
  })
  for(let i=lines.length-1;i>=0;i--) if(lines[i].trim()) {must.add(i);break}
  const keep=new Set(must)
  function render() {
    const parts:string[]=[]
    const omitted:{from:number;to:number;reason:string;duplicate_of?:number}[]=[]
    for(let i=0;i<lines.length;) {
      if(keep.has(i)) { parts.push((i+1)+' | '+lines[i]); i++; continue }
      const start=i, prior=duplicates.get(i)
      do { i++ } while(i<lines.length&&!keep.has(i)&&duplicates.get(i)===prior)
      const ref=prior!==undefined&&keep.has(prior)?prior:undefined
      omitted.push({from:start+1,to:i,reason:ref===undefined?'budget':'duplicate',
        duplicate_of:ref===undefined?undefined:ref+1})
    }
    if(omitted.length) parts.push('[gaps: see line manifest]')
    return {text:parts.join('\n'),omitted}
  }
  const requiredTokens=count(render().text)
  // Short artifacts that fit are returned byte-for-byte in head/tail mode.
  if(original<=budget && (strategy==='head_tail'||!duplicates.size))
    return {text:input,original_tokens:original,packed_tokens:original,omitted:[],protected_lines:must.size}
  ensure(requiredTokens<=budget,'REQUIRED_OVERFLOW_'+requiredTokens)
  const keywords=terms(query)
  const candidates=lines.flatMap((line,i)=>{
    if(keep.has(i)||duplicates.has(i)) return []
    const cost=count((i+1)+' | '+line+'\n')
    const matches=strategy==='relevant'?[...terms(line)].filter(w=>keywords.has(w)).length:0
    const order=strategy==='head_tail'?Math.min(i,lines.length-1-i):i
    return [{i,cost,score:matches/Math.max(cost,1),order}]
  }).sort((a,b)=>b.score-a.score||a.order-b.order||a.i-b.i)
  let space=budget-requiredTokens
  const added:number[]=[]
  for(const {i,cost} of candidates) if(cost<=space) {
    keep.add(i); added.push(i); space-=cost
  }
  let output=render(), packed=count(output.text)
  while(packed>budget&&added.length) {
    const remove=Math.max(1,Math.ceil(added.length*(packed-budget)/packed))
    for(const id of added.splice(-remove)) keep.delete(id)
    output=render()
    packed=count(output.text)
  }
  ensure(packed<=budget,'REQUIRED_OVERFLOW')
  return {...output,original_tokens:original,packed_tokens:packed,protected_lines:must.size}
}
