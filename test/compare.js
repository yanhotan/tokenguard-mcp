import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { counter } from '../dist/tokens.js'
const count=counter(process.env.TOKENGUARD_HOME||join(homedir(),'.tokenguard'),process.argv[2])
console.log(JSON.stringify(JSON.parse(readFileSync(0,'utf8')).map(count)))
