import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { mkdtempSync, rmSync, copyFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir,homedir } from 'node:os'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
const home=mkdtempSync(join(tmpdir(),'tg-integration-'))
const env={...process.env,TOKENGUARD_HOME:home}
const cli='dist/cli.js'
try {
  copyFileSync(join(process.env.TOKENGUARD_HOME||join(homedir(),'.tokenguard'),'o200k_base.tiktoken'),join(home,'o200k_base.tiktoken'))
  execFileSync(process.execPath,[cli,'init','smoke','fixtures'],{env})
  const child=spawn(process.execPath,[cli,'serve','smoke'],{env,stdio:['pipe','pipe','inherit'],timeout:15000})
  const lines=createInterface({input:child.stdout})[Symbol.asyncIterator]()
  let id=0
  async function send(method,params) {
    child.stdin.write(JSON.stringify({jsonrpc:'2.0',method,params,id:++id})+'\n')
    const response=JSON.parse((await lines.next()).value)
    assert.equal(response.id,id)
    assert.ok(!response.error&&!response.result.isError)
    return response.result
  }
  async function call(name,args){
    const r=await send('tools/call',{name,arguments:args})
    return JSON.parse(r.content[0].text)
  }
  try {
    await send('initialize',{protocolVersion:'2025-06-18',capabilities:{},clientInfo:{name:'smoke',version:'1'}})
    child.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n')
    assert.equal((await send('tools/list',{})).tools.length,9)
    const {artifact_id}=await call('inspect_artifact',{project_id:'smoke',relative_path:'build.log'})
    const result=await call('pack_context',{artifact_id,budget:4000,strategy:'dedupe'})
    const page=await call('read_package',{package_id:result.package_id})
    assert.ok(page.content.includes('ERROR Task 17'))
    console.log('9 tools, inspected, packed and retrieved evidence.')
  } finally {
    child.stdin.end()
    if(child.exitCode===null) await new Promise(resolve=>child.once('close',resolve))
  }
} finally { rmSync(home,{recursive:true,force:true}) }
