- source（直接用用户上传视频的画面；口播讲到原视频里的内容时首选）：
  {"mode": "clip | still", "start": 12.0, "end": 18.5, "t": 15.2, "layout": "full | panel",
   "kicker": "小标签（panel/still 时显示）", "heading": "叠加大字（panel/still 时显示，≤ 12 字）", "move": "still 的推拉方向", "speed": 1.0,
   "fallback": {"layout": "card", "heading": "取不到画面时显示的文字"}}
  clip = 剪 start–end 播放（不够长会放慢/定格补足）；still = 在 t 秒截一帧做推近（看图表、屏幕、细节）。
  layout=full 铺满画面（默认，最像实拍短视频）；panel = 放进风格面板并带标题（适合强调要点）。
