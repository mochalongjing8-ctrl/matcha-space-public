// 今日页问候语句子库：想增删改句子，只改这个文件即可。
// 写法：
//   {name} 是用户在「我的」里填的称呼。前面的「·」连同 {name} 会在有称呼时变成「，称呼」，没设称呼时整段去掉。
//     例：'早安·{name}' → 「早安，小林」或「早安」；'今天过得怎么样·{name}？' → 「今天过得怎么样，小林？」
//   {n} 是连续学习的天数。
//   glyph 是旁边那枚细线小图标的名字，可选：sun 太阳、bowl 茶碗、leaf 叶子、book 书本、moon 月亮、check 对勾、sprout 新芽、cloud 云。
// 时段：早上 5–11 点，中午 11–13 点，午后 13–17 点，傍晚 17–19 点，晚上 19–23 点，深夜 23–5 点。

export const GREETING_LINES={
  morning:{glyph:'sun',lines:['早安·{name}','晨光正好','新的一页','今天想先攻哪一块？','清晨，适合推导','一杯茶，一道题']},
  noon:{glyph:'bowl',lines:['午安·{name}','歇一会儿再出发','吃饱了吗？','半天过去，节奏刚好']},
  afternoon:{glyph:'bowl',lines:['下午茶时间？','午后，慢慢来','犯困就先做道简单的','阳光斜了，思路正好']},
  evening:{glyph:'leaf',lines:['今天过得怎么样·{name}？','黄昏，收个尾','把今天的错题再看一眼？','又近了一步']},
  night:{glyph:'book',lines:['晚上好·{name}','安静的夜，适合复盘','今天学会了什么？','再一题，就休息']},
  lateNight:{glyph:'moon',lines:['夜深了·{name}','剩下的交给明天','合上书，比多做一题重要','月亮都睡了']},
  weekend:{glyph:'cloud',lines:['周末愉快·{name}','难得的周末，轻松一点']},
  allClear:{glyph:'check',lines:['今天的，都做完了','今日清单，已完成','漂亮，去休息吧']},
  streak:{glyph:'sprout',lines:['第 {n} 天，继续','连续 {n} 天，稳稳的']},
  longAbsence:{glyph:'sprout',lines:['好久不见·{name}','欢迎回来，从一道简单的开始']}
};
