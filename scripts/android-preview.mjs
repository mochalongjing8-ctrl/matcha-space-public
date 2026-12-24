// Only expose the loopback preview to the single explicitly connected test phone.
import {execFileSync} from 'node:child_process';
import {once} from 'node:events';
import {readFile} from 'node:fs/promises';
const base='http://127.0.0.1:4184',port='tcp:4184';
const adb=(...args)=>execFileSync('adb',args,{encoding:'utf8',windowsHide:true,timeout:12000}).trim();
async function currentServer(){
  try{
    const response=await fetch(base+'/precache-manifest.js',{redirect:'error',signal:AbortSignal.timeout(2500)});
    return response.ok&&(await response.text())===await readFile(new URL('../public/precache-manifest.js',import.meta.url),'utf8');
  }catch{return false;}
}
let owned=null,mapped=false,device;
function close(){
  if(mapped){mapped=false;try{adb('-s',device,'reverse','--remove',port);}catch{console.log('请在手机断开后确认端口转发已关闭。');}}
  owned?.close();owned=null;
}
try{
  const connected=adb('devices','-l').split(/\r?\n/).filter(s=>/^\S+\s+device(\s|$)/.test(s)&&!s.startsWith('emulator-'));
  if(connected.length!==1)throw Error('请只连接一台已授权调试的 Android 测试手机，然后重试。');
  device=connected[0].split(/\s/)[0];
  if(!await currentServer()){
    owned=(await import('./serve.mjs')).server;
    await once(owned,'listening');
    if(!await currentServer())throw Error('4184 端口没有运行本版本，请检查占用。');
  }
  adb('-s',device,'reverse','--no-rebind',port,port);mapped=true;
  process.once('exit',close);
  adb('-s',device,'shell','am','start','-a','android.intent.action.VIEW','-d',base+'/#write');
  console.log('已请求在测试手机打开写题与错题编辑器。按回车结束 USB 转发。');
  process.stdin.resume();
  process.stdin.once('data',()=>{close();process.stdin.pause();});
  process.once('SIGINT',()=>process.exit(0));
}catch(err){
  close();console.error(err.code==='ENOENT'?'未找到 adb，请先安装 Android 平台工具。':err.message);
  process.exitCode=1;
}
