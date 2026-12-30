import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'

export const digest = (value:string|Buffer) => createHash('sha256').update(value).digest('hex')
export const profiles = {
  o200k_base:'446a9538cb6c348e3516120d7c08b09f57c36495e2acfffe59a5bf8b0cfb1a2d',
  cl100k_base:'223921b76ee99bde995b7ff738513eef100fb51d18c93597a113bcffe865b2a7'
}
export type Profile = keyof typeof profiles
export type Counter = (input:string)=>number

export function ensure(condition:unknown, code='INVALID_INPUT'): asserts condition {
  if (!condition) throw Error(code)
}

export async function install(dir:string, name:Profile, source?:string) {
  ensure(Object.hasOwn(profiles,name))
  const raw = source ? readFileSync(source) : Buffer.from(await (await fetch(
    'https://openaipublic.blob.core.windows.net/encodings/'+name+'.tiktoken',
    {signal:AbortSignal.timeout(30000),redirect:'error'})).arrayBuffer())
  ensure(digest(raw)===profiles[name],'VOCABULARY_MISMATCH')
  mkdirSync(dir,{recursive:true,mode:0o700})
  writeFileSync(join(dir,name+'.tiktoken'),raw,{mode:0o600})
  return {encoding:name,sha256:profiles[name]}
}

// Ordinary text only. The vocabulary and pre-tokenization profiles track
// https://github.com/openai/tiktoken/blob/main/tiktoken_ext/openai_public.py
const suffix = /'(?:[sStdDmM]|[rR][eE]|[vV][eE]|[lL][lL])/.source
const words = [
  /[^\r\n\p{L}\p{N}]?[\p{Lu}\p{Lt}\p{Lm}\p{Lo}\p{M}]*[\p{Ll}\p{Lm}\p{Lo}\p{M}]+/u,
  /[^\r\n\p{L}\p{N}]?[\p{Lu}\p{Lt}\p{Lm}\p{Lo}\p{M}]+[\p{Ll}\p{Lm}\p{Lo}\p{M}]*/u
].map(re=>re.source+'(?:'+suffix+')?')
function pattern(name:Profile) {
  const first = name==='o200k_base' ? words : [suffix,/[^\r\n\p{L}\p{N}]?\p{L}+/u.source]
  const punctuation = name==='o200k_base' ? / ?[^\s\p{L}\p{N}]+[\r\n/]*/u : / ?[^\s\p{L}\p{N}]+[\r\n]*/u
  return new RegExp([...first,/\p{N}{1,3}/u.source,punctuation.source,
    /\s*[\r\n]+|\s+(?!\S)|\s+/.source].join('|'),'gu')
}

// Merge adjacent byte spans in rank order. A stale candidate can never
// become valid again because merged spans only grow.
function pieces(word:string, ranks:Map<string,number>) {
  if (ranks.has(word)) return 1
  const n = word.length
  const next = Int32Array.from({length:n},(_,i)=>i+1)
  const prev = Int32Array.from({length:n},(_,i)=>i-1)
  const heap:number[] = []
  function schedule(i:number) {
    if (i<0 || next[i]>=n) return
    const r = ranks.get(word.slice(i,next[next[i]]))
    if (r===undefined) return
    const key = r*n+i
    let k = heap.length
    while(k && heap[(k-1)>>1]>key) {
      heap[k] = heap[(k-1)>>1]
      k = (k-1)>>1
    }
    heap[k]=key
  }
  for(let i=0;i<n-1;i++) schedule(i)
  let size=n
  while(heap.length) {
    const key = heap[0], tail = heap.pop()!
    if (heap.length) {
      let k=0
      while(2*k+1<heap.length) {
        let c=2*k+1
        if (heap[c+1]<heap[c]) c++
        if (heap[c]>=tail) break
        heap[k]=heap[c]
        k=c
      }
      heap[k]=tail
    }
    const i=key%n, j=next[i]
    if (j>=n || ranks.get(word.slice(i,next[j]))!==Math.floor(key/n)) continue
    next[i]=next[j]
    next[j]=n
    if(next[i]<n) prev[next[i]]=i
    size--
    schedule(prev[i])
    schedule(i)
  }
  return size
}

export function counter(dir:string,name:Profile):Counter {
  ensure(Object.hasOwn(profiles,name))
  const data = readFileSync(join(dir,name+'.tiktoken'))
  ensure(digest(data)===profiles[name],'VOCABULARY_MISMATCH')
  const ranks = new Map<string,number>()
  for(const row of data.toString().trim().split('\n')) {
    const [value,rank]=row.split(' ')
    ranks.set(Buffer.from(value,'base64').toString('latin1'),Number(rank))
  }
  const splitter = pattern(name)
  return input=>{
    let count=0
    const memo=new Map<string,number>()
    for(const [part] of input.matchAll(splitter)) {
      let size=memo.get(part)
      if(size===undefined) {
        size=pieces(Buffer.from(part).toString('latin1'),ranks)
        memo.set(part,size)
      }
      count+=size
    }
    return count
  }
}
