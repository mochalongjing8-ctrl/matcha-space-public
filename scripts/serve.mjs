import {labAPI} from './lab-api.mjs';
import http from 'node:http';
import path from 'node:path';
import {readFile,stat} from 'node:fs/promises';
const args=process.argv.slice(2),project=path.resolve(import.meta.dirname,'..');
const root=path.join(project,args[0]==='dist'?'dist':'public');
const value=(flag,otherwise)=>args.includes(flag)?args[args.indexOf(flag)+1]:otherwise;
const port=Number(value('--port',process.env.PORT||4184)),host=value('--host','127.0.0.1');
const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.mjs':'text/javascript; charset=utf-8','.bcmap':'application/octet-stream','.json':'application/json; charset=utf-8','.webmanifest':'application/manifest+json','.css':'text/css; charset=utf-8','.svg':'image/svg+xml','.png':'image/png','.woff':'font/woff','.woff2':'font/woff2','.ttf':'font/ttf','.txt':'text/plain; charset=utf-8'};
const server=http.createServer(async(req,res)=>{try{
 if(req.url==='/api/lab')return await labAPI(req,res,{host,port});
 if(!['GET','HEAD'].includes(req.method)){res.writeHead(405);res.end();return;}
 const pathname=decodeURIComponent(new URL(req.url,'http://localhost').pathname);let file=path.resolve(root,'.'+pathname);if(file!==root&&!file.startsWith(root+path.sep)){res.writeHead(403);res.end();return;}
 if((await stat(file)).isDirectory())file=path.join(file,'index.html');const body=await readFile(file);
 res.writeHead(200,{'Content-Type':mime[path.extname(file)]||'application/octet-stream','Cache-Control':'no-cache','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'});res.end(req.method==='HEAD'?undefined:body);
 }catch{res.writeHead(404,{'Content-Type':'text/plain; charset=utf-8'});res.end('未找到文件。请运行 npm run build 后重试。');}});
server.on('error',e=>{console.error('无法启动：'+e.message);process.exitCode=1;});
server.listen(port,host,()=>console.log(`抹茶学习空间：http://${host==='0.0.0.0'?'localhost':host}:${port}\n按 Ctrl+C 停止。固定同一地址和端口，才能继续使用原浏览器记录。`));
export {server};
