// L27-01. Dev-server file conversion only. There is no database, identity,
// network client, user-chosen file path, or ability to apply an import here.
import {spawn} from 'node:child_process'
import {existsSync,readFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {join} from 'node:path'

const root=fileURLToPath(new URL('../../',import.meta.url))
const registry=JSON.parse(readFileSync(join(root,'config/local-ports.json'),'utf8'))
const host='127.0.0.1:'+registry.services['admin-web-dev'].port
const route='/__local_item_workbook'
const mime='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
const max=2*1024*1024
export async function convertWorkbook(bytes) {
  if(!Buffer.isBuffer(bytes)||!bytes.length||bytes.length>max)return {status:413}
  const executable=join(root,'.runtime','xlsx-venv',process.platform==='win32'?'Scripts/python.exe':'bin/python')
  if(!existsSync(executable))return {status:503}
  return new Promise(resolve=>{
    const child=spawn(executable,['-I','-B',join(root,'scripts','content','xlsx_to_jsonl.py'),'--stdio'],{
      cwd:root,windowsHide:true,shell:false,timeout:15000,stdio:['pipe','pipe','ignore'],
      env:Object.fromEntries(['PATH','SystemRoot','TEMP','TMP','LANG'].flatMap(k=>process.env[k]?[[k,process.env[k]]]:[]))
    })
    const out=[]
    let length=0
    child.once('error',()=>resolve({status:503}))
    child.stdin.on('error',()=>{}) // an early exit is handled by close
    child.stdout.on('data',chunk=>{
      length+=chunk.length
      if(length<=max)out.push(chunk)
      else child.kill()
    })
    child.once('close',code=>{
      if(code===0&&length>0&&length<=max)resolve({status:200,data:Buffer.concat(out)})
      else resolve({status:code===2?422:503})
    })
    child.stdin.end(bytes)
  })
}

export function workbookMiddleware(convert=convertWorkbook) {
  let busy=false
  return async (req,res,next)=>{
    if(req.url!==route)return next()
    const finish=(status,data)=>{
      res.writeHead(status,{'Content-Type':'application/x-ndjson; charset=utf-8','Cache-Control':'no-store',
        'X-Content-Type-Options':'nosniff','Cross-Origin-Resource-Policy':'same-origin'})
      res.end(data)
    }
    const h=req.headers
    if(req.method!=='POST'||req.socket.remoteAddress!=='127.0.0.1'||h.host!==host||
       h.origin!=='http://'+host||h['sec-fetch-site']!=='same-origin'||h.authorization||h.cookie||
       h['content-type']!==mime||h['content-encoding']||h['transfer-encoding'])return finish(403)
    const size=Number(h['content-length'])
    if(!Number.isSafeInteger(size)||size<=0||size>max)return finish(413)
    if(busy)return finish(429)
    busy=true
    try{
      const previous=req.socket.timeout??0
      req.setTimeout(20000)
      res.once('finish',()=>{if(req.socket&&!req.socket.destroyed)req.socket.setTimeout(previous)})
      let read=0
      const chunks=[]
      for await(const chunk of req){
        read+=chunk.length
        if(read>size)return finish(413)
        chunks.push(chunk)
      }
      if(read!==size)return finish(400)
      const {status,data}=await convert(Buffer.concat(chunks))
      finish(status,data)
    }catch{if(!res.headersSent)finish(503)}
    finally{busy=false}
  }
}
export function localItemWorkbook(){
  return {name:'local-item-workbook',apply:'serve',
    configureServer(server){server.middlewares.use(workbookMiddleware())}}
}
