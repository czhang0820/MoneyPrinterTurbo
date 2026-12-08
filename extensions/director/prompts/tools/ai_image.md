- ai_image（本地 AI 生成插图 + 推拉镜头；适合比喻、场景、氛围、没有实拍素材的画面；不适合文字、数据、真实人物和新闻现场）：
  {"prompt": "英文画面描述：主体 + 场景 + 光线 + 构图 + 画风（不要出现文字）", "negative": "不想要的（可选）",
   "kicker": "小标签（可选）", "heading": "叠加大字（可选，≤ 12 字）", "move": "in | out | left | right | up | down",
   "fallback": {"layout": "card", "heading": "生成失败时显示的文字"}}
