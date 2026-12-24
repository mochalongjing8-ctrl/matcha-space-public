import {spawn} from 'node:child_process';
import {mkdtemp,readFile,writeFile,mkdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {once} from 'node:events';
import {createHash} from 'node:crypto';
const root=resolve(import.meta.dirname,'..');
const out=join(root,'verification/current');
await mkdir(out,{recursive:true});
const env={...process.env,MATCHA_DATA:await mkdtemp(join(tmpdir(),'lab-test-')),LAB_URL:'http://127.0.0.1:4790'};
const live=process.argv.includes('--live');
if(live)env.LIVE='1';else delete env.LIVE;
const digest=async file=>createHash('sha256').update(await readFile(join(root,file))).digest('hex');
const files=['public/precache-manifest.js','scripts/accounts.mjs','scripts/lab-api.mjs','scripts/serve.mjs','verification/lab-smoke.cjs','verification/lab-tools.cjs','verification/lab-photo.cjs'];
const hashes=Object.fromEntries(await Promise.all(files.map(async f=>[f,await digest(f)])));
const report={live,started:new Date().toISOString(),hashes,tests:[],passed:false};
const server=spawn(process.execPath,['scripts/serve.mjs','dist','--port','4790'],{env,cwd:root,windowsHide:true});
try{
  await Promise.race([once(server.stdout,'data'),once(server,'exit').then(()=>{throw Error('测试服务器无法启动');})]);
  if(await digest('dist/precache-manifest.js')!==hashes[files[0]])throw Error('请先运行 npm run build');
  for(const name of ['lab-smoke','lab-tools',...(live?['lab-photo']:[])]){
    const child=spawn(process.execPath,['verification/'+name+'.cjs'],{env,cwd:root,windowsHide:true});
    let stdout='',stderr='';
    child.stdout.setEncoding('utf8').on('data',s=>stdout+=s);
    child.stderr.setEncoding('utf8').on('data',s=>stderr+=s);
    const [code]=await once(child,'close');
    console.log(name,code,stdout);if(stderr)console.error(stderr);
    report.tests.push({name,code,stdout,stderr});
    if(code!==0)throw Error('专项未通过 '+name);
  }
  report.passed=true;
}finally{
  server.kill();
  await writeFile(join(out,live?'lab-live.json':'lab-offline.json'),JSON.stringify({...report,ended:new Date().toISOString()},null,2));
}
