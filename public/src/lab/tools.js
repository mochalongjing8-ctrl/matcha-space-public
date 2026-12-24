import {attachWritingPad} from '../ui/writing-pad.js';
import {esc as e,rich,richHTML,renderRich,toast} from '../ui/dom.js';
import {grade,makeQuestion,shuffled} from './quiz.js';
import {requestAI} from './input.js';
import {account,local} from './account.js';
const tabs=['公式与手写','组卷练习','教材摘录','C 语言','我的账户'];
const btn=(id,t,go=false)=>`<button type="button" data-x="${id}" class="${go?'ml-go':''}">${t}</button>`;
const read=(name,fallback)=>JSON.parse(local.getItem('ml.'+name)||'null')??fallback;
function save(name,x){
  try{local.setItem('ml.'+name,JSON.stringify(x));}
  catch{toast('本地空间不足，请先保存副本。');}
}
export function mountTools(root,back,hooks,incoming=null){
  root.classList.remove('ml-solving','ml-exam');
  root.oninput=root.onchange=root.onclick=root.onfocusin=null;
  const $=q=>root.querySelector(q);
  function open(i){
    root.innerHTML=`<div class="ml-top"><h1>学习工作台</h1>${btn('back','返回矩阵')}</div>
      <div class="ml-flex">${tabs.map((t,j)=>btn(j,t,i===j)).join('')}</div><div id="ml-tools"></div>`;
    $('[data-x=back]').onclick=back;
    tabs.forEach((_,j)=>$(`[data-x="${j}"]`).onclick=()=>open(j));
    const el=$('#ml-tools');
    [formula,quiz,book,code,account][i](el,hooks,open);
    if(i===1&&incoming){
      const chunks=incoming.text.split(/(?:^|\s+)[A-HＡ-Ｈ][、.．)）:：]\s*/u);
      $('#keys').value='';$('#fixed').checked=false;
      $('#stem').value=chunks[0];
      $('#choices').value=chunks.slice(1).join('\n');
      $('#type').value=chunks.length>=3?'单选':'填空';
      $('#type').dispatchEvent(new Event('change'));
      $('#stem').dispatchEvent(new Event('input',{bubbles:true}));incoming=null;
      toast('已预填，请核对题型、选项及参考答案。');
    }
  }
  open(incoming?1:0);
}
function formula(el,hooks){
  const $=s=>el.querySelector(s);
  const templates={
    高等数学:{分数:'\\frac{□}{□}',根号:'\\sqrt{□}',指数:'^{□}',极限:'\\lim_{□\\to □}',积分:'\\int_{□}^{□} □\\,d□',求和:'\\sum_{□}^{□} □',偏导:'\\partial '},
    线性代数:{矩阵:'\\begin{bmatrix}□&□\\\\□&□\\end{bmatrix}',行列式:'\\begin{vmatrix}□&□\\\\□&□\\end{vmatrix}',向量:'\\vec{□}',转置:'^{T}',逆:'^{-1}'},
    概率统计:{概率:'P(□)',期望:'E(□)',方差:'D(□)',条件概率:'P(□\\mid □)',正态分布:'N(□,□)'},
    离散数学:{属于:'\\in ',并集:'\\cup ',交集:'\\cap ',蕴含:'\\Rightarrow ',任意:'\\forall ',存在:'\\exists ',空集:'\\emptyset '},
    通用:{绝对值:'|□|',乘:'\\times ',除:'\\div ',不等于:'\\ne ',无穷:'\\infty ',下标:'_{□}',圆周率:'\\pi '}
  };
  el.innerHTML=`<div class="ml-layout"><section><h3>公式编辑</h3><label>学科<select id="sub">${Object.keys(templates).map(v=>`<option>${v}</option>`).join('')}</select></label>
    <label><input type="checkbox" id="lock"> 锁定当前键盘</label><div class="ml-flex" id="keys"></div>
    <textarea rows="4" id="formula" placeholder="选择模板，填写方框，Tab 跳到下一格"></textarea>
    <div class="ml-flex">${btn('prev','上一格')}${btn('next','下一格')}${btn('undo','撤销')}${btn('redo','重做')}${btn('note','存为笔记',true)}</div><div id="preview" class="ml-note"></div></section>
    <section><h3>手写草稿　<span id="page"></span></h3><canvas width="800" height="650"></canvas>
    <div class="ml-flex">${btn('left','上一页')}${btn('right','下一页 / 新建')}${btn('pen','切换橡皮')}${btn('remove','撤笔')}${btn('replay','重做')}${btn('area','框选转公式')}</div>
    <p id="status">笔迹仅存本机。框选后可校对识别结果，原笔迹保留。</p></section></div>`;
  const f=$('#formula'),select=$('#sub'),c=$('canvas'),ctx=c.getContext('2d');
  const pages=read('pages',[[]]),history=[],forward=[];
  let number=0,erasing=false,selecting=false,replay=[],stroke,origin;
  f.value=read('formula','');
  let last=f.value;
  function refresh(){
    last=f.value;save('formula',last);rich($('#preview'),'$$'+last+'$$');
  }
  function insert(t){
    history.push(last);forward.length=0;
    const pos=f.selectionStart;
    f.setRangeText(t,pos,f.selectionEnd,'end');
    const i=t.indexOf('□');
    f.focus();if(i>=0)f.setSelectionRange(pos+i,pos+i+1);
    refresh();
  }
  function keys(){
    const entries=Object.entries(templates[select.value]);
    $('#keys').innerHTML=entries.map(([a],i)=>btn('tpl'+i,a)).join('');
    entries.forEach(([,t],i)=>$('[data-x=tpl'+i+']').onclick=()=>insert(t));
  }
  function slot(dir){
    const at=dir>0?f.value.indexOf('□',f.selectionEnd):f.value.slice(0,f.selectionStart).lastIndexOf('□');
    const n=at>=0?at:dir>0?f.value.indexOf('□'):f.value.lastIndexOf('□');
    f.focus();if(n>=0)f.setSelectionRange(n,n+1);
  }
  f.oninput=()=>{history.push(last);forward.length=0;refresh();};
  f.onkeydown=v=>{if(v.key==='Tab'&&f.value.includes('□')){v.preventDefault();slot(v.shiftKey?-1:1);}};
  f.onblur=()=>{
    if($('#lock').checked)return;
    const next=/matrix|\\vec/.test(last)?'线性代数':/\\int|\\lim/.test(last)?'高等数学':null;
    if(next&&next!==select.value){select.value=next;keys();}
  };
  select.onchange=keys;keys();refresh();
  function draw(){
    $('#page').textContent=(number+1)+' / '+pages.length;
    ctx.fillStyle='#fff';ctx.fillRect(0,0,c.width,c.height);
    ctx.lineCap='round';ctx.lineJoin='round';
    for(const line of pages[number]){
      ctx.strokeStyle=line.erase?'white':'#17271e';ctx.lineWidth=line.erase?32:line.width;
      ctx.beginPath();ctx.moveTo(...line.pts[0]);for(const pt of line.pts)ctx.lineTo(...pt);ctx.stroke();
    }
  }
  function point(ev){
    const r=c.getBoundingClientRect();return [(ev.clientX-r.left)*800/r.width,(ev.clientY-r.top)*650/r.height].map(Math.round);
  }
  c.onpointerdown=ev=>{
    c.setPointerCapture(ev.pointerId);origin=point(ev);
    if(selecting)return;
    stroke={erase:erasing,width:3+(ev.pressure||.5)*4,pts:[origin,[origin[0]+1,origin[1]]]};
    replay=[];pages[number].push(stroke);draw();
  };
  c.onpointermove=ev=>{
    if(!origin)return;
    const p=point(ev);
    if(selecting){draw();ctx.strokeStyle='orange';ctx.lineWidth=3;ctx.strokeRect(...origin,p[0]-origin[0],p[1]-origin[1]);}
    else{stroke.pts.push(p);draw();}
  };
  c.onpointercancel=()=>{origin=null;draw();};
  c.onpointerup=async ev=>{
    if(!origin)return;
    const [a,b]=origin,[x,y]=point(ev);origin=null;draw();save('pages',pages);
    if(!selecting)return;
    selecting=false;$('#status').textContent='原笔迹已保留';
    const clip=document.createElement('canvas');
    clip.width=Math.abs(x-a);clip.height=Math.abs(y-b);
    if(clip.width<15||clip.height<15||!confirm('将框选区域交给本机 AI 识别为公式？'))return;
    clip.getContext('2d').drawImage(c,-Math.min(a,x),-Math.min(b,y));
    try{
      const data=await requestAI({task:'ink',image:clip.toDataURL('image/jpeg')});
      if(!el.isConnected)return;
      const text=prompt('请对照原稿核实公式，再插入光标处',data.text);if(text)insert(text);
    }catch(err){toast(err.message);}
  };
  el.onclick=ev=>{
    const a=ev.target.dataset.x;
    if(a==='next'||a==='prev')slot(a==='next'?1:-1);
    if(a==='undo'||a==='redo'){
      const src=a==='undo'?history:forward;
      if(src.length){(a==='undo'?forward:history).push(last);f.value=src.pop();refresh();}
    }
    if(a==='note'&&last.trim())hooks.openEditor(null,{lab:true,title:'公式笔记',subject:['高等数学','线性代数'].includes(select.value)?select.value:'其他',statement:'$$'+last+'$$',recordType:'pending',source:'手写与公式工作台',contentStatus:'needs_source'});
    if(a==='area'){selecting=!selecting;$('#status').textContent=selecting?'拖出要识别的范围':'已取消框选';}
    if(a==='pen'){erasing=!erasing;ev.target.textContent=erasing?'切换画笔':'切换橡皮';selecting=false;}
    if(a==='left'||a==='right'){number=Math.max(0,number+(a==='left'?-1:1));pages[number]??=[];replay=[];}
    if(a==='remove'&&pages[number].length)replay.push(pages[number].pop());
    if(a==='replay'&&replay.length)pages[number].push(replay.pop());
    draw();save('pages',pages);
  };
  draw();
}
function quiz(el,hooks){
  const $=s=>el.querySelector(s);
  const qs=read('questions',[]),log=read('attempts',[]);
  let paper=[],at=0,checked=false,missed=null;
  function rememberSetup(){
    const fields=['stem','choices','keys','type','fixed'];
    if(!$('#stem'))return;
    save('quizDraft',Object.fromEntries(fields.map(k=>[k,k==='fixed'?$('#fixed').checked:$('#'+k).value])));
  }
  el.oninput=rememberSetup;
  function setup(){
    el.innerHTML=`<div class="ml-layout"><section><h3>加入题库</h3><select id="type">${['单选','多选','判断','填空'].map(t=>'<option>'+t+'</option>').join('')}</select>
    <textarea id="stem" placeholder="题干"></textarea><textarea id="choices" rows="4" placeholder="每行一个选项，判断和填空可跳过"></textarea>
    <label>答案<input id="keys" placeholder="A 或 AC，判断 A 对 B 错，多空用 | 分隔"></label>
    <label><input id="fixed" type="checkbox"> 选项依赖顺序，禁止重排</label>${btn('add','加入题库',true)}</section>
    <section><h3>选择题目组卷</h3>${qs.map((q,i)=>`<label><input type="checkbox" data-i="${i}" checked> ${e(q.type)} · <span data-rich="${e(q.title)}"></span></label>`).join('')||'先添加题目，或从教材摘录生成填空题。'}
    ${btn('start','开始练习',true)} ${btn('delete','删除勾选题')}<details><summary>最近 50 次作答</summary>${log.map(x=>'<pre>'+e(x)+'</pre>').join('')}</details></section></div>`;
    const answer=$('#keys');
    answer.dataset.writeLabel='参考答案';
    attachWritingPad([$('#stem'),$('#choices'),answer]);
    function answerMode(){
      const toggle=answer.closest('.wp-field').querySelector('.wp-open');
      const fill=$('#type').value==='填空';
      if(!fill&&toggle.getAttribute('aria-expanded')==='true')toggle.click();
      toggle.hidden=!fill;
    }
    $('#type').addEventListener('change',answerMode);
    const draft=read('quizDraft',null);
    if(draft)for(const k of ['stem','choices','keys','type','fixed']){
      if(k==='fixed')$('#fixed').checked=draft.fixed;
      else $('#'+k).value=draft[k];
    }
    answerMode();renderRich(el);
  }
  function show(){
    const {q,list}=paper[at];checked=false;missed=null;
    el.innerHTML=`<section><small>${at+1} / ${paper.length}　${q.type}</small><h3>${richHTML(q.title)}</h3>
    ${list.length?list.map(({text,id},i)=>`<label><input name="ans" type="${q.type==='多选'?'checkbox':'radio'}" value="${id}"> ${String.fromCharCode(65+i)}. <span data-rich="${e(text)}"></span></label>`).join(''):q.keys.map((_,i)=>`<label>第 ${i+1} 空<input name="blank" data-write-label="第 ${i+1} 空"></label>`).join('')}
    <div id="result"></div>${btn('check','提交',true)} ${btn('next','下一题')} ${btn('end','结束练习')}</section>`;
    renderRich(el);
    if(!list.length)attachWritingPad(el.querySelectorAll('input[name=blank]'));
  }
  el.onclick=ev=>{
    const a=ev.target.dataset.x;
    try{
      if(a==='add'){
        qs.push(makeQuestion($('#type').value,$('#stem').value,$('#choices').value,$('#keys').value,$('#fixed').checked));
        save('questions',qs);local.removeItem('ml.quizDraft');setup();
      }
      if(a==='start'||a==='delete'){
        const ids=[...el.querySelectorAll('[data-i]:checked')].map(x=>+x.dataset.i);
        if(!ids.length)throw Error('请先勾选题目');
        if(a==='delete'){
          if(confirm('删除所选题目？历史作答仍保留。')){ids.reverse().forEach(i=>qs.splice(i,1));save('questions',qs);setup();}
          return;
        }
        paper=ids.map(i=>({q:qs[i],list:shuffled(qs[i])}));at=0;show();
      }
      if(a==='saveMistake'&&missed&&confirm('将本次错答预填至当前浏览器共享的错题卡？请在编辑器中核实解析。')){
        hooks.openEditor(null,missed);
      }
      if(a==='end')setup();
      if(a==='next'){if(++at<paper.length)show();else setup();}
      if(a==='check'&&!checked){
        const {q,list}=paper[at];
        const values=list.length?[...el.querySelectorAll('[name=ans]:checked')].map(x=>+x.value):[...el.querySelectorAll('[name=blank]')].map(x=>x.value);
        const result=grade(q,values);if(result==='未作答')throw Error('请先填写完整');
        const text=result+' · 参考答案 '+q.keys.map(x=>list.length?q.options[x]:x).join(' / ');
        rich($('#result'),text+(q.source?'\n出处 '+q.source:''));checked=true;
        el.querySelectorAll('.wp-open[aria-expanded=true]').forEach(b=>b.click());
        el.querySelectorAll('input,.wp-open').forEach(x=>x.disabled=true);
        if(['漏选','错选','错误'].includes(result)){
          missed={lab:true,subject:'其他',title:q.type+' · '+q.title.slice(0,50),recordType:'mistake',statement:[q.title,...list.map((x,i)=>String.fromCharCode(i+65)+'. '+x.text)].join('\n'),
            originalAnswer:values.map(x=>list.length?q.options[x]:x).join(' / '),errorReason:result,
            analysis:text+(q.excerpt?'\n原文 '+q.excerpt:''),source:q.source||'自编题库'};
          $('#result').insertAdjacentHTML('afterend',btn('saveMistake','收录本次错题'));
        }
        log.unshift([q.title,...list.map((x,i)=>String.fromCharCode(i+65)+'. '+x.text),'我的选择或填空 '+values.map(x=>list.length?q.options[x]:x).join(' / '),text].join('\n'));log.splice(50);save('attempts',log);
      }
    }catch(err){toast(err.message);}
  };
  setup();
}
function book(el,hooks,open){
  const $=s=>el.querySelector(s);
  el.innerHTML=`<section><h3>从教材原文出题</h3><p>PDF 仅在当前页面读取。支持带文本层的 PDF。确认后保存的摘录与题目只存在当前浏览器，不公开上传。</p>
    <input type="file" accept="application/pdf"><label>版本与章节<input id="chapter" maxlength="100"></label>
    <label>物理页码<input id="page" type="number" min="1" value="1"></label>${btn('read','读取本页',true)}
    <div class="ml-layout"><div><p id="source"></p><textarea id="original" rows="12" readonly placeholder="原文"></textarea></div>
    <div><p>AI 摘要 · 须核对</p><textarea rows="7" id="summary"></textarea>${btn('summarize','授权本机 AI 总结')}
    <label>填空答案（原文中连续的短语）<input id="word" maxlength="50"></label>${btn('create','加入组卷练习',true)}</div></div>
    <div id="questions"></div></section>`;
  let doc,file,source='',text='';
  function refresh(){
    $('#questions').innerHTML=read('questions',[]).map((q,i)=>q.source?`<p>${e(q.source)}　${btn('find'+i,'定位原文')} ${btn('remove'+i,'删除摘录与题目')}</p>`:'').join('');
  }
  async function show(n){
    source=text='';$('#source').textContent=$('#original').value=$('#summary').value='';
    if(!doc||!Number.isInteger(n)||n<1||n>doc.numPages)throw Error('请打开 PDF 并核对页码');
    const page=await doc.getPage(n);
    text=(await page.getTextContent()).items.map(x=>x.str+(x.hasEOL?'\n':'')).join('').trim();
    if(!text)throw Error('此页没有可提取文字');
    source=file.name+' · '+$('#chapter').value+' · 第 '+n+' 页';
    $('#page').value=n;$('#source').textContent=source;$('#original').value=text;
  }
  el.onchange=async ev=>{
    if(ev.target.type!=='file')return;
    doc=null;source=text='';$('#source').textContent=$('#original').value=$('#summary').value='';
    try{
      file=ev.target.files[0];if(!file||file.size>100*1024*1024)throw Error('请选择 100 MB 内的 PDF');
      const pdf=await import('../../vendor/pdfjs/pdf.min.mjs');
      pdf.GlobalWorkerOptions.workerSrc=new URL('../../vendor/pdfjs/pdf.worker.min.mjs',import.meta.url).href;
      doc=await pdf.getDocument({data:new Uint8Array(await file.arrayBuffer()),isEvalSupported:false,cMapUrl:new URL('../../vendor/pdfjs/cmaps/',import.meta.url).href,cMapPacked:true}).promise;
      await show(1);
    }catch(err){toast(err.message);}
  };
  el.onclick=async ev=>{
    const id=ev.target.dataset.x||'',qs=read('questions',[]);
    try{
      if(id==='read')await show(Number($('#page').value));
      if(id==='summarize'&&text&&confirm('允许本机模型读取本页前 1500 字？')){
        const content=text;
        const r=await requestAI({task:'summary',text:text.slice(0,1500)});
        if(content===text)$('#summary').value=r.text;
      }
      if(id==='create'){
        const word=$('#word').value.trim(),at=text.indexOf(word);
        if(!word||at<0)throw Error('请从本页复制答案短语');
        const excerpt=text.slice(Math.max(at-80,0),at+word.length+80);
        if(word.includes('|'))throw Error('答案中不能含有多空分隔符');
        const q=makeQuestion('填空',excerpt.replace(word,'______'),'',word,false);
        if(!confirm(q.title+'\n参考答案为 '+word+'。确认保留摘录和题目？'))return;
        qs.push({...q,source,excerpt,page:Number($('#source').textContent.match(/第 (\d+) 页$/)[1]),pdf:doc.fingerprints[0]});
        save('questions',qs);refresh();
      }
      if(id.startsWith('find')){
        const q=qs[Number(id.slice(4))];
        if(!doc||q.pdf!==doc.fingerprints[0])throw Error('来源待核对，请重新打开原版本 PDF');
        await show(q.page);
        const at=text.indexOf(q.excerpt);if(at<0)throw Error('来源已变化，请重新核对');
        $('#original').focus();$('#original').setSelectionRange(at,at+q.excerpt.length);
      }
      if(id.startsWith('remove')&&confirm('删除本条摘录和对应练习？历史作答仍保留。')){
        qs.splice(Number(id.slice(6)),1);save('questions',qs);refresh();
      }
    }catch(err){toast(err.message);}
  };
  refresh();
}
function code(el){
  const $=s=>el.querySelector(s);
  el.innerHTML=`<section><h3>C 语言练习</h3>
  <p>支持单行 int 声明、赋值、四则运算、余数及 printf("%d", 变量)。逐行解释有符号 32 位整数子集，不执行原生程序。</p>
  <textarea spellcheck="false" id="ml-code" rows="12" style="font-family:var(--font-mono)"></textarea>
  <div class="ml-flex">${['int ','printf("%d", );','()','{}','[]',';','    ','++','==','&&','||'].map((s,i)=>btn('token'+i,e(s.trim()?s:'缩进'))).join('')}</div>
  <label>预期输出（可选）<input id="expected"></label>${btn('run','运行并追踪变量',true)}<pre id="trace"></pre></section>`;
  const editor=$('#ml-code');
  editor.value=read('code','int main() {\n    int x = 7;\n    int y = x / 2;\n    printf("%d", y);\n    return 0;\n}');
  editor.oninput=()=>save('code',editor.value);
  function insert(t){
    editor.setRangeText(t,editor.selectionStart,editor.selectionEnd,'end');editor.focus();
    if(['()','{}','[]'].includes(t))editor.setSelectionRange(editor.selectionStart-1,editor.selectionStart-1);
    editor.oninput();
  }
  editor.onkeydown=ev=>{
    if(ev.key==='Tab'){ev.preventDefault();insert('    ');}
    if(ev.key==='Enter'){
      ev.preventDefault();const line=editor.value.slice(0,editor.selectionStart).split('\n').at(-1);
      insert('\n'+line.match(/^\s*/)[0]+(line.trim().endsWith('{')?'    ':''));
    }
  };
  el.onclick=async ev=>{
    const id=ev.target.dataset.x||'';
    if(id.startsWith('token'))insert(ev.target.textContent==='缩进'?'    ':ev.target.textContent);
    if(id==='run'){
      const worker=new Worker(new URL('./trace.js',import.meta.url),{type:'module'});
      const done=text=>{worker.terminate();$('#trace').textContent=text;};
      const timer=setTimeout(()=>done('运行超时，已停止'),2000);
      worker.onmessage=({data})=>{
        clearTimeout(timer);
        const expected=$('#expected').value;
        done(data.error||'输出　'+data.output+(expected?'　'+(expected===data.output?'符合预期':'与预期不符'):'')+'\n'+data.trace.join('\n'));
      };
      if(editor.value.length>16000){clearTimeout(timer);done('代码过长');return;}
      worker.postMessage(editor.value);
    }
  };
}
