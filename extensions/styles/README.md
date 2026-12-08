# 风格预设字段说明

新增风格：在「风格与剧本」页面点“新增风格”（复制现有风格），或直接在本目录放一个 `<id>.yaml`。

| 字段 | 说明 |
|---|---|
| `id` / `name` / `description` | id 必须与文件名一致；description 给分类智能体看 |
| `palette` | `bg` `bg2`（背景渐变）`ink`（主文字）`muted`（次要文字）`accent` `accent2`（强调色）`card`（卡片底） |
| `fonts` | `display` 标题字体栈、`body` 正文、`kicker` 小标题（可选）、`display_weight` `body_weight` |
| `motion` | `tempo`（calm/brisk/punchy，供导演参考）、`enter`（rise/blur/scale/slide 入场方式）、`ease`（GSAP 缓动）、`stagger`（列表间隔秒）、`ambient`（grain/grid/dots/none 背景纹理） |
| `decor` | 装饰件列表：`ticker`（顶部快讯条）`corners`（角标）`vignette`（暗角）`scan`（扫描线） |
| `ticker_tag` / `ticker_text` | 快讯条文字 |
| `transition` | `type`（fade/slide/zoom）、`duration`（秒，同时是镜头重叠时长） |
| `captions` | `mode`（highlight 当前词底色 / karaoke 逐词变色并保持 / plain）、`font_size`、`font`（可选）、`weight`、`color`、`active_color`、`active_bg`、`stroke`（阴影色）、`position_pct`（字幕中心距顶部百分比）、`max_chars`（每行最多字数）、`css`（可选，额外字幕 CSS） |
| `bgm` | `mood`（预留，用于以后按情绪选曲）、`volume_db`（混音前 BGM 音量） |
| `css` | 追加到卡片模板的自定义 CSS（可覆盖任何元素：`.heading` `.item` `.num` `.quote` `.stat` `.cta` `.orb` 等） |
| `hyperframes_brief` | 给导演/HyperFrames 的自然语言风格说明，会写进分镜提示词 |
