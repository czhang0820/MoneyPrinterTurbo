- diagram（SeeCode 动画图解：流程、因果、结构、循环、时序；画面会自动逐步出现）：
  {"kicker": "小标签", "heading": "画面标题（≤ 14 字）", "highlight": ["标题里要强调的词"],
   "diagram": SeeCode spec}
  diagram 常用类型（标签一律简短中文，2~8 字；节点 3~7 个，越少越清楚；竖屏优先上下排布）：
  · flowchart 因果/流程（可分支）：{"type":"flowchart","nodes":[{"id":"a","label":"…","shape":"terminal|decision|box","row":0,"col":1,"focal":true}],"edges":[["a","b","标签可空","primary"]]}
    主线放同一 col 往下排（row 递增），分支 col 左右偏一格；primary 标出主路径，focal 标最关键的一个节点。
  · process 线性步骤 2~7 步：{"type":"process","steps":["…",{"label":"…","sub":"补充","focal":true}]}
  · loop 循环/飞轮 3~8 步：{"type":"loop","center":"中心词","steps":["…",{"label":"…","focal":true}]}
  · sequence 谁和谁交互：{"type":"sequence","participants":[{"id":"u","label":"…"}],"messages":[["u","s","…"],["s","u","…","reply"]]}
  · timeline 时间线：{"type":"timeline","events":[{"date":"1903","label":"…","focal":true}]}
  · layers 分层结构（从上到下）：{"type":"layers","layers":[{"label":"…","items":["…"],"focal":true}]}
  · tree 层级/分类：{"type":"tree","root":{"label":"…","children":[{"label":"…"}]}}
  · venn 2~3 个集合：{"type":"venn","sets":[{"id":"a","label":"…"},{"id":"b","label":"…"}],"overlaps":[{"sets":["a","b"],"label":"…"}]}
  · pyramid 层级/漏斗：{"type":"pyramid","levels":[{"label":"…"}]}（漏斗加 "variant":"funnel" 和 value）
  · exploded 一个物体拆成几层零件（2~6 个，自下而上）：{"type":"exploded","parts":[{"label":"…","kind":"housing|battery|board|display"}]}
  · state 状态变化：{"type":"state","nodes":[{"id":"s","shape":"start","row":0,"col":0},{"id":"a","label":"…","row":0,"col":1}],"edges":[["s","a"],["a","b","条件"]]}
  竖屏时 process / layers 会自动改画成自上而下的流程图；timeline 偏横向，竖屏少用。
  建议：讲“为什么/怎么发生”的镜头用 diagram；同一条视频不同 diagram 镜头尽量换类型。不要用 diagram 画数据图表（数据用 chart）。
