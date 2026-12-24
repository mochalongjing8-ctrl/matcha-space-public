// 界面通用工具：选择器、转义、富文本（KaTeX）渲染、Toast。
// 负责人：Claude。rich() 的分段与 KaTeX 参数与 3.4.1 完全一致，不得修改其安全参数。
export const $=s=>document.querySelector(s);
export const $$=s=>[...document.querySelectorAll(s)];
export const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

/** 将文本按 ```代码```、$$独立公式$$、$行内公式$ 分段渲染到 el（textContent 写入，杜绝 HTML 注入）。 */
export function rich(el,text){
  el.replaceChildren();el.classList.add('rich');
  const chunks=String(text??'').split(/(```[\s\S]*?```|\$\$[\s\S]*?\$\$|\$[^\n$]+\$)/g);
  for(const chunk of chunks){
    if(!chunk)continue;
    if(chunk.startsWith('```')){
      const pre=document.createElement('pre'),code=document.createElement('code');
      code.textContent=chunk.slice(3,-3).replace(/^[a-zA-Z0-9_+-]*\n/,'');pre.append(code);el.append(pre);
    }else if(chunk.startsWith('$')&&chunk.endsWith('$')){
      const display=chunk.startsWith('$$'),node=document.createElement(display?'div':'span');
      try{
        if(!window.katex)throw Error();
        katex.render(chunk.slice(display?2:1,display?-2:-1),node,{displayMode:display,throwOnError:false,trust:false,strict:'warn',maxExpand:500,maxSize:20});
      }catch{node.textContent=chunk;}
      el.append(node);
    }else el.append(document.createTextNode(chunk));
  }
}
/** 渲染 root 内所有 [data-rich] 占位节点。 */
export function renderRich(root=document){
  root.querySelectorAll('[data-rich]').forEach(el=>{rich(el,el.dataset.rich);el.removeAttribute('data-rich');});
}
export const richHTML=text=>`<div data-rich="${esc(text)}"></div>`;

let toastTimer;
export function toast(message){
  const el=$('#toast');el.textContent=message;el.classList.add('show');
  clearTimeout(toastTimer);toastTimer=setTimeout(()=>el.classList.remove('show'),5000);
}
export const fail=e=>{console.error(e);toast(e.message||'操作未完成，请重试。');};

export const reducedMotion=()=>matchMedia('(prefers-reduced-motion: reduce)').matches;
/** 焦点是否在可输入元素中（键盘快捷键需要避让）。 */
export const typing=e=>{const t=e.target;return !!t&&(t.isContentEditable||/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));};
