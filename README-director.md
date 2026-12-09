# 智能导演式竖屏短视频系统（MoneyPrinterTurbo 扩展）

输入一句话、一个链接或一段视频 → 自动判断内容类型和风格 → 规划分镜 → 每个镜头调用合适的画面工具
→ edge-tts 配音 + 逐词高亮字幕 → HyperFrames 合成 → 响度统一（-14 LUFS）与规格检查 → 出片。

> 原项目说明见 `README.md`（MoneyPrinterTurbo 原文，未修改）。本扩展所有代码在 `extensions/`、`renderers/`。

## 当前进度
| 阶段 | 内容 | 状态 |
|---|---|---|
| 1 基础 | codex exec 写稿、edge-tts、HyperFrames 合成、motion + stock 工具 | ✅ |
| 2 导演智能体 | 分类、5 个剧本、12 套风格、智能工作台、风格与剧本管理、案例库 | ✅ |
| 3 新闻能力 | 联网查证、webpage 工具、热点雷达、定时任务 | ✅ |
| 4 原理/专业 | diagram、machine、math（Manim）、chart、code 工具 | ✅ |
| 5 自检与批量 | 关键帧自检、成片质检、ai_image、批量任务 | ✅ |
| 6 图文 | 长文图文（小红书式分页）、图集轮播（抖音式）、图文发布草稿、图文转视频 | ✅ |
| 7 内容流水线 | 选题发现 → 选题池 → 创作（修改意见改稿）→ 制作 → 发布 → 数据复盘；一键全自动 | ✅ |
| 8 儿歌动画 | 上传英文儿歌音频 + 歌词 → 自动裁剪/人声分离/降噪/对歌词 → 导演按歌词设计卡通场景和角色（仿姐弟组的 Q 版手绘水彩画风，东亚面孔为主：小朋友 + 16 种人物 + 70 种动物 + 27 种有脸的物件/交通工具）→ 逐段生成 SVG 动画 → 卡拉OK字幕成片 | ✅ |

## 环境要求
- Windows 10/11，Python 3.11+（本机 3.12），Node 22.19+（本机 26），FFmpeg 7+
- Codex 桌面版（已登录）——自动使用其自带的 `codex.exe`，无需任何 API key
- 不需要 Docker

## 安装
```powershell
py -3.12 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt -r requirements-ext.txt
cd renderers\hyperframes; npm install; cd ..\..
copy .env.example .env   # 按需修改 FFMPEG_DIR / CODEX_BIN
# 可选：diagram / machine 工具用到的两个 MIT 开源项目（不装会自动降级为动态卡片）
git clone --depth 1 https://github.com/Aryanutkarsh/seecode.git vendor\seecode
git clone --depth 1 https://github.com/wheresryan22/anatomy.git vendor\anatomy
```

## 启动
双击 `start.bat`，浏览器打开 http://127.0.0.1:8510 。界面按「内容流水线」组织，每页顶部 6 个数据卡片
（今日新热点 / 选题池 / 创作中 / 制作中 / 待发布 / 已发布），点「查看 →」直达对应阶段。

**内容流水线**（作品在阶段之间用按钮交接，状态记在 job.json 的 `stage`）
- **01 选题发现**（热点雷达）：Google 新闻/趋势与各热榜 → 「⭐ 入选题池」「✍️ 直接创作」，或「写草稿」（后台到分镜为止，进「待审核」）；可编辑订阅源、管理定时任务
- **02 选题池**：手动加选题（一行一个：主题 / 链接 / 抖音小红书分享口令）、上传视频/文档、对标账号（记账号，把对方好作品链接加为选题）；
  选 1 个「✍️ 开始创作」，勾选多个「⚡ 批量全自动」（每条一路做到待发布，进度在「批量进度」）
- **03 创作**：一个选题一张作品卡。导演识别类型/风格（可改剧本、风格、语言、角色、配音、产出）→ 写分镜和/或图文稿 →
  逐镜改，或在「💬 修改意见」里用大白话说怎么改，Codex 在当前稿上改（可撤销）→ **「✅ 定稿 · 进入制作 →」**（自动开始出片）。
  新建时可点「⚡ 一键全自动」直接做到待发布。雷达草稿在这里带「待审核」标记，定稿即审核通过。
- **04 制作**：出片/出图进度、成片与质检报告、每镜关键帧和「单镜重做」、图文成图与转视频、存入案例库；完成后自动进入待发布，
  也可点「🚀 出片完成 · 去发布 →」；要大改稿子点「↩ 退回创作改稿」
- **05 发布**：待发布/已发布作品墙；各平台标题文案、封面、字幕、成片、图文图片和文案；发出去后选平台、贴链接点「标记已发布」
- **06 数据复盘**：给已发布作品记录各平台数据（播放/点赞/评论/转发/收藏/涨粉，可多次记录），按形式 / 剧本 / 风格对比平均播放和互动率

**全局工具**
- **作品库**：所有作品的封面卡片墙（含阶段），可预览、下载、一键打开到所处阶段
- **批量进度**：选题池批量和手动批量（一行一个主题或 YAML）的进度、字错率和画面分
- **系统设置**：Codex 模型 / 轻重任务推理强度（low…ultra）/ 快速模式；本机组件与各画面工具是否可用（及原因）；功能开关写入 .env（素材对题检查、质检语音模型/设备、ComfyUI 地址、LaTeX 目录、RSSHub、超时等）；各平台发布规则表单/YAML 编辑；角色组预览（合照、姿势库、音色）
- **风格与剧本**：查看/编辑/新增 YAML，渲染完整效果样片（全屏图 + 要点卡 + 金句卡，含字幕/转场/质感），管理案例库
- **MoneyPrinterTurbo 原版**：原界面和全部原功能

## 命令行
```powershell
.\.venv\Scripts\python.exe -m extensions.cli check                      # 环境自检
.\.venv\Scripts\python.exe -m extensions.cli make "为什么飞机能飞起来？"   # 自动判断类型和风格
.\.venv\Scripts\python.exe -m extensions.cli make "主题" --playbook knowledge_card --style tech_launch
.\.venv\Scripts\python.exe -m extensions.cli make "主题" --storyboard storage\ext\<任务id>\storyboard.json
.\.venv\Scripts\python.exe -m extensions.cli make "主题" --no-qa                      # 跳过自检
.\.venv\Scripts\python.exe -m extensions.cli make "主题" --no-publish                 # 不整理发布草稿
.\.venv\Scripts\python.exe -m extensions.publish <任务id>                            # 给已有成片整理/更新发布草稿
.\.venv\Scripts\python.exe -m extensions.publish <任务id> --only bilibili --force    # 只重写某个平台
.\.venv\Scripts\python.exe -m extensions.cli carousel "主题"                       # 长文图文（3:4 分页）
.\.venv\Scripts\python.exe -m extensions.cli carousel "主题" --kind gallery --size 9:16 --video   # 图集轮播 + 转视频
.\.venv\Scripts\python.exe -m extensions.batch run tasks.yaml                     # 批量（格式见 extensions/batch.py 顶部）
.\.venv\Scripts\python.exe -m extensions.batch status
```

## 热点雷达与定时任务
- 订阅源在 `extensions/radar/feeds.yaml`（界面里可直接改）：RSSHub 路由、任意 RSS、内置直连（百度/知乎）。
- 官方 `rsshub.app` 对自动化请求返回 Cloudflare 验证页，所以默认按顺序尝试几个社区实例，失败自动换下一个；
  知乎/百度失败时再用内置直连。想更稳可以自建 RSSHub，把地址填进 `.env` 的 `RSSHUB_BASE`。
- **Google 新闻 / Google 趋势**（`type: google_news` / `google_trends`）：默认订阅中英文头条、关键词 AI / 科技（中文）和 AI（英文）、
  英文科技频道、美国当天热搜。关键词订阅改 `q`、语言改 `lang: zh|en`、只要最近一天 `when: 1d`；标题末尾的“ - 媒体名”会去掉以便跨媒体去重。
  英文热点默认也写成**中文视频**（`settings.draft.lang: zh`，改 `auto` 则跟随原文语言）。需要本机能访问 Google。
- 去重：同标题 + 标题相似度 ≥0.8 视为同一事件，多榜单同时出现加分；关键词过滤在 `settings.include/exclude_keywords`。
- 定时任务只抓取并写草稿，**不会自动出片**：
```powershell
powershell -ExecutionPolicy Bypass -File scripts\radar_task.ps1 register -EveryHours 3 -Drafts 3
powershell -ExecutionPolicy Bypass -File scripts\radar_task.ps1 status
powershell -ExecutionPolicy Bypass -File scripts\radar_task.ps1 unregister
.\.venv\Scripts\python.exe -m extensions.radar.cli run -n 1      # 手动跑一次
```
- 新闻/专家剧本会先用 codex 联网查证（`research.json`：事实、出处、未能证实的点），没有带出处的事实就不写稿；
  成片末尾自动加“信息来源”卡。分镜可用 `webpage` 工具：截取网页并平移/放大/高亮指定句子。

## 画面工具一览
| 工具 | 做什么 | 实现 | 失败时 |
|---|---|---|---|
| motion | 标题卡、知识卡、金句、数据卡、来源卡 | HyperFrames | 纯色卡 |
| stock | 实拍空镜 | MPT 素材模块（需 key） | math 示意图 → motion |
| webpage | 网页截图 + 推镜 + 高亮原文 | Playwright | motion |
| chart | 柱状 / 横向排行 / 折线 / 环形，数字滚动 | HyperFrames + GSAP | motion |
| code | 代码高亮逐行出现、重点行高亮、运行结果 | Pygments + HyperFrames | motion |
| diagram | 流程、循环、时序、时间线、分层、树、韦恩、拆解图…自动逐步出现 | SeeCode CLI 导出 MP4 | motion |
| machine | 把原理做成一台会动的等距小机器并录下自动演示 | codex 按 Anatomy 技能构建 + Playwright 录屏 | diagram → motion |
| math | 公式推导、几何作图、函数图像、向量、概率等数学/物理动画 | codex 写 Manim 场景脚本 + 本机渲染 | diagram → motion |
| scene3d | 立体结构、空间关系、天体运行、绕物体转镜头等 3D 演示 | codex 写 three.js 场景 + 浏览器预检 + HyperFrames 逐帧渲染 | math → diagram → motion |
| duo | 角色双人画面：两人全身并排、各摆姿势，说话的人对口型、点头（需选角色组） | 姿势库切头部图层 + OpenCV/PIL 逐帧 | motion |
| solo | 角色单人全身出镜（惊叹、总结），对口型 | 同上 | duo → motion |

- 所有工具的画面都套同一个风格面板（顶部小标签 + 标题，底部留给字幕），配色跟随当前风格。
- **machine 很慢**：第一次构建一个概念要 10–40 分钟（codex 在 `storage/ext/_anatomy/<hash>/` 里自主写代码），
  之后同一概念直接复用；每条视频最多 1 个 machine 镜头（多余的自动改成 diagram）。
- **math（Manim）**：每镜约 3–5 分钟，每条视频最多 3 个。公式默认用 matplotlib 排版（STIX 字体），
  支持分式、根号、上下标、希腊字母、求和积分等常用写法，不支持 `\text`、矩阵环境。
  想用完整 LaTeX（矩阵、`\text`、公式变形动画 TransformMatchingTex）：`vendor/TinyTeX` 已解压，自己运行一次
  `vendor\TinyTeX\bin\windows\tlmgr.bat install standalone preview babel-english dvisvgm amsfonts doublestroke rsfs relsize ragged2e physics cm-super`，
  `cli check` 里 `latex` 显示路径后自动启用（也可在 .env 设 `LATEX_DIR` 指向别的 TeX 发行版的 bin 目录）。渲染时自动检查文字重叠和出界，
  有问题把错误发回 codex 重写（最多 3 次）。缓存在 `storage/ext/_manim/<hash>/`（含生成的 `scene.py`，可直接改了重渲）。
  也可以用 `{"example": "push-button"}` 直接录 Anatomy 自带的示例。

## 角色出演（角色组）
工作台「角色出演」选一个角色组（命令行 `--cast sisbro`），也可以只选其中一个角色单独出镜讲解（`--cast sisbro:girl` / `sisbro:boy`，此时没有双人画面）；选全员时分镜改成角色对话：每镜由一个角色说，用角色自己的童声，
- 钩子/结尾等镜头用 **duo** 双人画面（全身、各摆姿势、对口型、眨眼、点头）；强烈反应用 **solo** 单人出镜；
- 其他画面（math、diagram、chart…）右下角自动叠说话人的圆形头像，同样对口型。
- 工作台每个镜头可改「谁来说」。

角色组在 `extensions/characters/casts/<id>/`：`cast.yaml`（角色名、人设、音色、头部多边形、眼睛/嘴的位置、头像框）+ 原图。
现有 `sisbro`（姐弟，来自 anim_roles.jpg）：姐姐 `zh-CN-XiaoyiNeural`，弟弟 `zh-CN-YunxiaNeural`。
**姿势库**（`casts/sisbro/pose-library/`）：每个角色单独的透明 PNG（同一角色各姿势头部位置一致），
现有 idle（自然站立）、point-left / point-right（指向左/右）、surprised（举手惊讶）。导演按台词给每个角色选姿势；
讲解镜头的圆形头像也改用姿势库的正脸。没有姿势库的角色组自动用原合照（`{"layout": "photo"}` 也可强制合照）。
**新增姿势**：同尺寸透明 PNG 放进 `pose-library/<sister|brother>/`，在 `cast.yaml` 的 `poses.<角色>.files` 加一行
（名字 + 描述），头部位置要和其他姿势一致；导演会自动看到新姿势。
改了 cast.yaml 的坐标后删掉 `storage/ext/_cast/<id>/` 让图层重建。

## 自检回路
出片默认带两道自检（工作台可关）：
1. **关键帧自检**（合成前）：每镜抽 3 帧拼图，codex 看图检查文字截断/重叠/太小、空白页、验证码弹窗、压到字幕区、画面与口播不符。
   严重问题自动修：能改参数就改参数重渲，否则换成文字卡；再复查一次。machine 镜头只记录不自动重建（太慢）。
2. **成片质检**（合成后）：faster-whisper 回听成片算字错率（≤12% 通过，列出差异处）；抽 8 帧让 codex 检查字幕遮挡、对比度、黑屏等，给评分和建议。
结果写在 `qa/report.md`、`qa/qa.json`，并汇总进 `report.json` 的 `qa` 字段，工作台「④ 成片 → 质检报告」可看。

回听模型默认 `small`（CPU，约 460 MB，首次自动下载）。想更准可以在 `.env` 设 `QA_ASR_MODEL=large-v3`、`QA_ASR_DEVICE=cuda`
（约 3 GB，需要 CUDA 12 的 cuBLAS/cuDNN；加载失败会自动退回 CPU）。

## ai_image（AI 生图）
默认用 Codex 自带的生图（无需安装，耗 Codex 额度，约 1 分钟一张；`codex features list` 里 image_generation 为 true 即可），实拍素材找不到对题的画面时也会先改用生图。系统设置里可选 自动 / 只用 Codex / 只用 ComfyUI / 关闭（`.env` 的 `AI_IMAGE_BACKEND`）。
可选本地 ComfyUI：装好并放一个 SDXL（8 GB 显存可用）或 Flux 量化模型，启动后（默认 `http://127.0.0.1:8188`）自动优先使用。`.env` 可设 `COMFYUI_URL`、`COMFYUI_CKPT`、`COMFYUI_STEPS`、
`COMFYUI_CFG`，或用 `COMFYUI_WORKFLOW` 指向自定义的 API 格式工作流。ComfyUI 没开时不会安排这类镜头。

## 素材 key（可选）
stock 工具需要 Pexels / Pixabay / Coverr 的免费 key，填在 `config.toml` 的 `[app]`：
`pexels_api_keys = ["..."]`。没有 key 时 stock 镜头自动降级为动态卡片，不影响出片。

**素材对题检查**：每个检索词取前 3 条候选，各抽 3 帧拼图交给 Codex 看图，对照本镜文案和 `must_show`（画面里必须看得到的东西）挑最贴题的一条；
全部不对题就换备选检索词，仍没有则改用 Manim 按 `must_show` 和口播画一张示意图（约 2–5 分钟），示意图也失败才用 `fallback` 里的文字卡。判断记录在该镜目录的 `stock/stock_check.json`。
每个 stock 镜头约多花 30–70 秒；在 `.env` 里设 `STOCK_CHECK=0` 可关闭（直接用第一条结果）。

## 各平台发布草稿
出片（含质检）后自动整理到 `storage/ext/<任务id>/publish/`，**只生成草稿，不会自动上传**：
- `发布草稿.md`：抖音、小红书、哔哩哔哩（中文）和 TikTok、YouTube Shorts（英文）各自的标题 / 描述 / 话题标签 / 建议分区，复制即可用；
- `covers/`：按平台比例出封面（抖音 9:16 + 3:4，小红书 3:4，B 站 16:9 + 3:4，TikTok 9:16，YouTube 9:16 + 16:9），
  底图取视频里一帧不带字幕的画面（优先角色/实景/3D 镜头），大字由 Codex 按平台另写；
- `subtitles/zh.srt`、`en.srt`：中文字幕和逐行英译字幕（YouTube 可直接上传字幕文件）。

文案只用视频口播和资料来源里的信息，按 `extensions/publish/platforms.yaml` 的字数上限、标签数、写法要求生成，超长自动截断并提示；
改这个文件即可调整规则、关闭某个平台（`enabled: false`）或把海外平台改成中文（`lang: zh`）。
按平台缓存：口播没改就复用上次的文案（约 5 秒），只重做变化的平台。工作台「⑤ 各平台发布草稿」可查看、复制、下载和重写。
注意：海外平台拿到的是**中文配音 + 英文文案/字幕**；要英文配音版，用 `--lang en` 另出一条。

## 图文（可以代替视频，也可以都要）
工作台「① 输入」选 **产出：视频 / 图文 / 都要**，图文再选体裁：
- **长文图文**（小红书式，1080×1440）：封面左上角标“全文约 N 字 · 阅读约 M 分钟”（中文按 400 字/分钟），
  正文（小标题 / 段落 / 金句 / 列表 / 大数字 / 配图）自动排版分页、每页带页码和进度条，结尾页是要点回顾 + 互动提问 + 话题 + 资料来源。约 6~12 页。
- **图集轮播**（抖音式，9:16 或 3:4）：封面 + 4~7 张大图配一句标题和短文 + 结尾页。竖图铺满，横图/图解完整显示、模糊铺底。

配图来源：AI 生图（Codex / ComfyUI）、图库照片（Pexels / Pixabay 图片接口，Codex 看图挑对题的，都不对题改 AI 生图）、
上传视频截帧、数据图 / 图解 / 代码（用视频的画面工具渲染后裁出内容区）。需要查证的剧本（新闻 / 专业）同样先查证，只用带出处的事实。
工作台「🖼️ 图文」可逐块改文字、换配图（来源 / 描述 / 检索词）、增删块，点「出图」重排（配图有缓存，只改文字几秒出图）；
「转成视频」= 每页推拉镜头 + 左滑翻页转场 + 背景音乐（不配音）。成片库可按“图文”筛选、预览、下载 zip。批量任务也可选产出。
输出在 `storage/ext/<任务id>/carousel/`：`pages/01.png…`、`<任务id>_图文.zip`、`carousel.mp4`、`drafts.json` 和 `图文发布草稿.md`（小红书 / 抖音图文的标题、正文、话题；封面就是第 1 张）。
`.env` 的 `CAROUSEL_AUTHOR` 可在封面左下角署名（如 `@你的账号`）。音乐在发布 App 里选，图文只导出图片。

## 儿歌动画（英文儿歌 MV）
「03 创作」→ 新建 →「🎵 儿歌动画」：上传歌曲音频（可以有杂音、前后带别的内容），填歌名和歌词（强烈建议填，用来判断哪段是歌、校正拼写）。
1. **音频**：Demucs（htdemucs，CPU）分离人声 / 伴奏 → faster-whisper 按人声段分块转写（歌词作提示）→ 和歌词比对，
   自动找出歌曲所在区间（前后的讲话、别的歌会被裁掉；不对可以手动填起止秒数）→ 人声去咔哒声、降噪、高通，伴奏重新混回 →
   节拍（librosa）、人声响度包络（驱动嘴型）、逐词时间、歌词行。
2. **导演方案**（Codex）：世界观、角色表、按歌词分段。角色表可用：
   - 小朋友：肤色（含东亚 ivory/peach/warm/honey）、发型 9 种、上衣/图案/条纹袜/围兜、年龄（幼儿/默认/哥哥姐姐）、
     装扮（雨衣、睡衣、泳衣、冬装、围裙、兔耳装、眼镜、发夹、书包）、5 种表情；
   - 人物：婴儿、爸爸妈妈、爷爷奶奶、老师、农夫、厨师、医生、消防员、警察、公主、王子、海盗、宇航员、建筑工人；
   - 动物 70 种（农场、野生、海洋含 Baby Shark 一家、小虫、鸟、恐龙/独角兽/小龙）；
   - 有脸的物件：星星、月亮、太阳、云、彩虹、Humpty Dumpty 蛋和墙、校车、火车、汽车、消防车、拖拉机、飞机、火箭、热气球、帆船、茶壶、钟、蛋糕、水果、球、气球、书、床、蜘蛛网。
   
   按歌词分 5~12 秒一段，每段写画面、动作、镜头。可逐段改文字，或写「修改意见」让 Codex 改（可撤销）。
3. **制作**：每段由 Codex 用 kidkit（`renderers/hyperframes/kids_kit/kidkit.js`，SVG 卡通工具包：角色、船/树/水/云/太阳等场景、音符/星星/气泡特效、
   节拍与口型）写动画脚本 → 无头浏览器预检（报错、角色出画、太小、脸进歌词区、头重叠，最多修 3 次）→ HyperFrames 渲染；3 段并行。
   合成：处理后的歌曲 + 大号圆体卡拉OK歌词（唱到的词橙色高亮）+ 段间叠化，响度 -14 LUFS。「04 制作」可看每段、单段重做。
工作目录 `storage/ext/<任务id>/kidsong/`（song.json、plan.json、scenes/<段>/、versions/），成片 `final.mp4`。
首次使用需要 Demucs 模型（约 80 MB，自动下载）；整首 1 分钟的歌约 1–1.5 分钟处理音频、每段动画 3–6 分钟。

## 扩展
- 新剧本：`extensions/playbooks/<id>.yaml`（字段参考 knowledge_card.yaml）
- 新风格：`extensions/styles/<id>.yaml`（字段见 `extensions/styles/README.md`）
- 新画面工具：`extensions/visuals/<name>.py` 用 `@register("name")` 注册，并加 `extensions/director/prompts/tools/<name>.md` 描述 visual_spec

## 输出
每个任务落盘到 `storage/ext/<任务id>/`：`storyboard.json`、`timeline.json`、`audio/`、`segments/`、
`compose/`（可用 `npx hyperframes preview compose` 打开复查）、`final.mp4`、`cover.png`、`report.json`、`publish/`（发布草稿）、
`carousel.json` + `carousel/`（图文）、`logs/`。

## 上传视频直接做素材
工作台「上传视频」：除了转写语音（带时间），还会检测镜头切换、抽帧拼成带时间码的缩略图墙，让 Codex 看图写出场景表
（工作台「🎞️ 原视频画面」可查看）。写分镜时导演会用 source 工具直接剪原视频的片段（`start/end`）或截一帧做推近（`mode: still`）：
竖屏素材进竖屏成片直接铺满；横屏素材铺满时上下用模糊背景补满，也可放进风格面板配标题；片段比口播短时自动放慢（≥ 0.6 倍）再定格补足。
原视频声音不保留（成片用新配音）；原视频里烧录的字幕会一起出现。上传大小受 Streamlit 默认 200 MB 限制。

## 风格（12 套）
除原有 6 套外新增：实拍电影感 cinematic、纪录片 documentary、杂志编辑 editorial、动态大字 kinetic、手账笔记 notebook、赛博霓虹 neon。
新风格不只是换颜色：每套有自己的版式 CSS、字幕样式（纯字幕 / 实色底条 / 荧光笔 / 逐词弹出…）、转场（白闪 / 甩镜 / 硬边擦除 / 上推 / 柔焦…）
和覆盖整片的质感层（颗粒、遮幅、暗角、扫描线、画框、角标），风格说明也会引导导演选画面工具（如电影感以实拍/生图为主）。
「风格与剧本」页可渲染每套风格的完整效果样片；命令行 `python -m extensions.style_reel` 一次渲染全部。字段说明见 `extensions/styles/README.md`。
