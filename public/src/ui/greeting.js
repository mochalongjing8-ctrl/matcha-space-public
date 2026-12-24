// 今日页的每日问候：完全本地、离线可用，不调用任何接口。句子在 greeting-lines.js 里改。
// 同一天、同一时段、同一状态下结果固定（按日期取签），第二天自动换一句。
// greetingFor 是纯函数，便于单元测试；不读取 DOM、不读取存储。
import {GREETING_LINES} from './greeting-lines.js';

/** 时段：早上 5–11，中午 11–13，午后 13–17，傍晚 17–19，晚上 19–23，深夜 23–5。 */
export function dayPart(hour){
  const h=Number(hour);
  if(!Number.isFinite(h))return 'morning';
  if(h>=23||h<5)return 'lateNight';
  if(h<11)return 'morning';
  if(h<13)return 'noon';
  if(h<17)return 'afternoon';
  if(h<19)return 'evening';
  return 'night';
}

/** 稳定的小整数哈希（djb2）。 */
function hash(text){
  let h=5381;
  for(const ch of String(text))h=((h<<5)+h+ch.codePointAt(0))>>>0;
  return h;
}

/** 把句子里的「·{name}」「{n}」换成实际值；没有称呼时整段去掉。 */
export function fillLine(line,{name='',n=0}={}){
  const nick=String(name||'').trim();
  return String(line)
    .replace(/·\{name\}/g,nick?'，'+nick:'')
    .replace(/\{name\}/g,nick)
    .replace(/\{n\}/g,String(n));
}

/**
 * 选出今天的问候语和配图。
 * @param {{dateKey:string,hour:number,weekday?:number,due?:number,doneToday?:number,streak?:number,daysAway?:number,name?:string}} o
 *   dateKey 本地日期 YYYY-MM-DD；hour 本地小时 0–23；weekday 0 为周日；daysAway 距上次打开的天数。
 * @returns {{kind:string,glyph:string,text:string}}
 */
export function greetingFor({dateKey,hour,weekday,due=0,doneToday=0,streak=0,daysAway=0,name='',lines=GREETING_LINES}){
  const part=dayPart(hour);
  const day=Number.isInteger(weekday)?weekday:new Date(dateKey+'T12:00:00').getDay();
  let kind=part;
  if(part==='lateNight')kind='lateNight';
  else if(!due&&doneToday>0)kind='allClear';
  else if(daysAway>=5)kind='longAbsence';
  else if(streak>=3&&hash(dateKey+'|streak?')%3===0)kind='streak';
  else if((day===0||day===6)&&hash(dateKey+'|weekend?')%2===0)kind='weekend';
  const group=lines[kind]||lines[part];
  const line=group.lines[hash(dateKey+'|'+kind)%group.lines.length];
  return {kind,glyph:group.glyph,text:fillLine(line,{name,n:Math.min(Number(streak)||0,999)})};
}

/** 原创细线小图标（24 视框，1.4 描边，随文字颜色）。 */
const GLYPHS={
  sun:'<circle cx="12" cy="12" r="4"/><path d="M12 3.5v2M12 18.5v2M3.5 12h2M18.5 12h2M6 6l1.4 1.4M16.6 16.6 18 18M6 18l1.4-1.4M16.6 7.4 18 6"/>',
  bowl:'<path d="M4 11.5h16c0 4-3.6 7-8 7s-8-3-8-7z"/><path d="M9.5 20.5h5"/><path d="M10 4.5c-1 1.4 1 2.3 0 4M14 4.5c-1 1.4 1 2.3 0 4"/>',
  leaf:'<path d="M5 19c0-8.5 5.5-14 14-14 0 8.5-5.5 14-14 14z"/><path d="M5 19 13.5 10.5"/>',
  book:'<path d="M3.5 6.5c3-1.2 6-1 8.5 1 2.5-2 5.5-2.2 8.5-1v11.5c-3-1.2-6-1-8.5 1-2.5-2-5.5-2.2-8.5-1z"/><path d="M12 7.5v11.5"/>',
  moon:'<path d="M15.5 4.5a7.5 7.5 0 1 0 4 12.5 6.5 6.5 0 0 1-4-12.5z"/>',
  check:'<path d="M4.5 12.8c1.6 1.2 3 2.6 4.3 4.2C11 12.6 14.4 8.7 19.5 6"/>',
  sprout:'<path d="M12 20v-8"/><path d="M12 12c0-3.6-2.6-5.8-6.5-5.8 0 3.6 2.6 5.8 6.5 5.8z"/><path d="M12 10c0-3 2.2-5 5.8-5 0 3-2.2 5-5.8 5z"/>',
  cloud:'<path d="M7 17.5h10a3.8 3.8 0 0 0 .4-7.6A5.3 5.3 0 0 0 7.3 9 4.3 4.3 0 0 0 7 17.5z"/>'
};
export function glyphSVG(name){
  return `<svg class="kh-glyph" viewBox="0 0 24 24" aria-hidden="true">${GLYPHS[name]||GLYPHS.leaf}</svg>`;
}
