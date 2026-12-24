// 自动化 UI 契约与冻结基线保护校验脚本。
// 用法：node scripts/check-ui-contract.mjs
import {createHash} from 'node:crypto';
import {readdir,readFile} from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';

const root=path.resolve(import.meta.dirname,'..');

async function sha256(filePath){
  const buf=await readFile(filePath);
  return createHash('sha256').update(buf).digest('hex');
}

async function listFiles(dir){
  const out=[];
  for(const entry of await readdir(dir,{withFileTypes:true})){
    const full=path.join(dir,entry.name);
    if(entry.isDirectory())out.push(...await listFiles(full));
    else out.push(full);
  }
  return out;
}

// 1. 校验冻结文件与基线 SHA-256 完全一致
const baselineText=(await readFile(path.join(root,process.argv.includes('--historical')?'docs/ui4/baseline-public-sha256.txt':'docs/phase4/phase3-sha256.txt'),'utf8')).replace(/^\uFEFF/,'');
const baseline=new Map();
for(const line of baselineText.split(/\r?\n/)){
  const m=line.trim().match(/^([a-fA-F0-9]{64})\s+(.+)$/);
  if(m)baseline.set(m[2].replaceAll('\\','/'),m[1].toLowerCase());
}

const frozenPrefixes=[
  'supabase.sql','supabase-knowledge-sync.sql','public/src/core.js','public/src/db.js','public/src/records.js','public/src/study.js',
  'public/src/lessons.js','public/src/micro-lessons.js','public/src/samples.js','public/src/sync.js',
  'public/sw.js','public/manifest.webmanifest','public/config.json',
  'public/data/','public/vendor/','public/icons/','public/icon.svg'
];

assert.ok(baseline.has('public/src/core.js')&&baseline.size>20,'缺少冻结基线');
let frozenChecked=0;
for(const [rel,expected] of baseline){
  if(!frozenPrefixes.some(p=>rel===p||rel.startsWith(p)))continue;
  const actual=await sha256(path.join(root,rel));
  assert.equal(actual,expected,`冻结文件被修改：${rel}`);
  frozenChecked++;
}
console.log(`PASS 冻结文件哈希校验（${frozenChecked} 项与基线一致）`);

// 2. 读取所有前端源码（index.html + public/src/** + public/styles/**）
const uiFiles=[
  path.join(root,'public/index.html'),
  path.join(root,'public/style.css'),
  ...(await listFiles(path.join(root,'public/src'))),
  ...(await listFiles(path.join(root,'public/styles')))
];
const corpus=(await Promise.all(uiFiles.map(f=>readFile(f,'utf8')))).join('\n');

// 3. 校验全部必需 ID
const requiredIds=[
  'main','add','detail','detail-body','close-detail','edit-card','review-card','delete-card',
  'reveal','recall','editor','edit-form','close-editor','finish-organization','save-state',
  'image-input','preview-edit','edit-preview','search','type-filter','status-filter','sort-filter',
  'import-file','import-preview','confirm-import','toast','nav-count','nav-due',
  'offline-state','connection','update-banner','apply-update',
  'login-form','cloud-config','cloud-error','logout','sync-now','load-real-migration','load-samples'
];
for(const id of requiredIds){
  assert.ok(corpus.includes(`id="${id}"`)||corpus.includes(`id='${id}'`),`缺少必需 DOM ID: #${id}`);
}
console.log(`PASS 必需 DOM ID 校验（${requiredIds.length} 项）`);

// 4. 校验必需 data-* 属性
const requiredData=[
  'data-open','data-review','data-rate','data-stat','data-view','data-subject',
  'data-filter-subject','data-library-type','data-home-type','data-action',
  'data-supplement','data-backup','data-restore','data-resolve','data-edit-record'
];
for(const attr of requiredData){
  assert.ok(corpus.includes(attr),`缺少必需数据属性: ${attr}`);
}
console.log(`PASS 必需 data-* 属性校验（${requiredData.length} 项）`);

// 5. 校验必需类名与表单字段 name
const requiredClasses=[
  'question-card','pending-card','welcome','course','learning-body','pending-learning',
  'analysis','practice','exercise-answer','card-meta','pill','sidebar'
];
for(const cls of requiredClasses){
  assert.ok(corpus.includes(cls),`缺少必需类名: .${cls}`);
}
const requiredFields=[
  'title','recordType','contentStatus','subject','chapter','status','nextReview',
  'statement','originalAnswer','errorReason','sourceLimitations','reviewAdvice',
  'analysis','source','prerequisites','points','pitfalls','variation'
];
for(const name of requiredFields){
  assert.ok(corpus.includes(`name="${name}"`),`缺少表单字段: [name=${name}]`);
}
console.log(`PASS 必需类名与 18 个表单字段校验`);

// 6. 校验关键按钮/状态文案、待整理计算颜色、注入签名与同步间隔
const requiredTexts=[
  '先看看示例','完成并关闭','导出完整 JSON','打开设置与数据','完成整理，转为所选正式分类',
  '原题待补全','待整理 · 不安排复习','已保存在此设备','离线资源已就绪'
];
for(const txt of requiredTexts){
  assert.ok(corpus.includes(txt),`缺少冻结业务文案: ${txt}`);
}

const appJs=await readFile(path.join(root,'public/src/app.js'),'utf8');
assert.ok(appJs.includes('function libraryHTML(){'),`app.js 缺少 repair-editor-check 注入钩子: function libraryHTML(){`);
assert.ok(appJs.includes('function cardHTML(c){'),`app.js 缺少 repair-editor-check 注入钩子: function cardHTML(c){`);

const syncUiJs=await readFile(path.join(root,'public/src/ui/sync-ui.js'),'utf8');
assert.ok(syncUiJs.includes(',60000)'),`sync-ui.js 必须保留 60000ms 定时轮询以兼容 hardening-check`);

const viewsCss=await readFile(path.join(root,'public/styles/views.css'),'utf8');
assert.ok(viewsCss.includes('rgb(244, 245, 245)'),`views.css 必须保留 .pending-card 背景色 rgb(244, 245, 245)`);
assert.ok(viewsCss.includes('rgb(199, 203, 205)'),`views.css 必须保留 .pending-card 左边框色 rgb(199, 203, 205)`);
assert.ok(viewsCss.includes('rgb(233, 234, 235)'),`views.css 必须保留 .pending-card .pill 背景色 rgb(233, 234, 235)`);

console.log('PASS 文案、RGB 色值契约、测试钩子与同步间隔校验全部通过');
