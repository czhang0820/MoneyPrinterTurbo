# AGENTS.md — 智能导演式短视频系统（基于 MoneyPrinterTurbo fork）

> 随阶段更新。当前进度：**阶段 5 完成** + 图文（长文分页 / 图集轮播）+ 内容流水线界面（01–06）。用户文档见 `README-director.md`。

## 1. 目录结构
```
AI_Videos/                         MoneyPrinterTurbo fork（app/ webui/ resource/ 等原样保留）
├─ start.bat                       一键启动（ffmpeg 只加到进程 PATH；端口 8510，仅 127.0.0.1）
├─ .env.example                    CODEX_BIN / FFMPEG_DIR / RSSHUB_BASE
├─ extensions/
│  ├─ settings.py                  路径、.env、ffmpeg/codex/hyperframes 定位
│  ├─ adapter.py                   ★ 唯一调用原项目 app.* 的地方（素材搜索/下载、BGM、字体）
│  ├─ catalog.py                   剧本/风格 YAML 读取（目录内新增文件即生效）
│  ├─ job.py                       可续跑任务（状态落盘、缓存、后台线程执行）
│  ├─ pipeline.py                  一键出片（CLI 用，内部走 Job；默认带自检）
│  ├─ publish/                    __init__.py（各平台文案 + 封面 + 中英字幕 → publish/）platforms.yaml（平台规则）
│  ├─ carousel/                  writer.py（Codex 写图文稿）images.py（配图）render.py（分页出图）publish.py video.py（图文转视频）
│  ├─ batch.py                     批量任务（YAML/逐行 → 逐条 Job.run_steps，状态在 storage/ext/_batch/B*.json）
│  ├─ qa/                          keyframes.py（codex -i 看关键帧 + 自动修）final.py（ASR 字错率 + 成片抽帧 + report.md）
│  ├─ pipeline_checks.py           成片规格检查
│  ├─ ingest.py                    输入解析：文本 / 链接 / 视频（faster-whisper 转写）/ 文档
│  ├─ library.py                   案例库：保存满意分镜、挑参考示例
│  ├─ style_preview.py             风格预览样片
│  ├─ llm/codex.py                 codex exec 封装
│  ├─ tts/edge.py                  edge-tts + 词级时间戳
│  ├─ director/                    classify.py research.py storyboard.py prompts/ (classify.md storyboard.md tools/*.md) schemas/
│  ├─ playbooks/*.yaml             5 个剧本：news_flash principle knowledge_card expert multi_style
│  ├─ styles/*.yaml                12 套风格：news_flash science_whiteboard tech_launch minimal_data retro_doc quote_card cinematic documentary editorial kinetic notebook neon
│  ├─ library/<genre>/*.json       满意案例
│  ├─ characters/                  rig.py（单张合照→头部图层、眨眼、逐字对口型；render_duo / overlay_avatar）casts/<id>/cast.yaml
│  ├─ visuals/                     base.py（注册+降级链）motion.py stock.py ai_image.py（ComfyUI，可选）webpage.py（Playwright 截图）chart.py code.py diagram.py（SeeCode）machine.py（Anatomy）manim_anim.py + manim_kit.py（Manim，math 工具）scene3d.py（three.js）recorder.py（CDP 录屏、autocrop）
│  ├─ radar/                       feeds.yaml fetch.py store.py(SQLite) draft.py cli.py
│  ├─ kidsong/                     audio.py（Demucs 分离、分块转写、对歌词、裁剪降噪、节拍/包络 → song.json）director.py（方案/分段动画/合成）
│  │                               sprite.py（★默认：序列帧方案/素材/分段）sprite_img.py（切格抠像锚点）sprite_render.py（分段合成子进程）refs/（39 个人物参考图）
│  │                               scene.py（kidkit 工程 + 预检）jobrun.py（Job 步骤）kidkit_api.md example_scene.js style.yaml galleries/
│  ├─ studio/                      stages.py（流水线阶段、各阶段步骤、发布记录、数据）pool.py（选题池 SQLite）revise.py（按修改意见改稿 + 版本撤销）
│  └─ ui/                          app.py（st.navigation：内容流水线 / 全局工具）common.py（导航、KPI 卡片、任务选择、CSS）storyboard_panel.py carousel_panel.py
│                                  pages/{radar=01,pool=02,workbench=03 创作,produce=04,release=05,review=06,gallery,batch,styles_admin,system}.py
├─ scripts/                       radar_run.bat radar_task.ps1（计划任务 register/unregister/status/run）
├─ renderers/hyperframes/          HyperFrames 0.10.22 + GSAP 3.15 + three 0.187（npm 锁定）、hf.py、three_kit/kit3d.js、kids_kit/（kidkit people animals_more friends）、templates/{motion_card,master,webpage,panel,chart,code,clip,scene3d,carousel}.html.j2
├─ vendor/                        hyperframes（参考）、seecode、anatomy（运行时用；git 忽略）
└─ storage/ext/<任务id>/           job.json storyboard.json timeline.json audio/ segments/ compose/ final.mp4 cover.png report.json logs/
```

## 2. 对原项目的改动清单
- **未修改任何原有文件**（`git status` 只有新增）。原版界面通过 `st.navigation` 以 `webui/Main.py` 原文件挂载。
- 中文 README 写在 `README-director.md`（原 `README.md` 未动）。
- 忽略规则写在 `.git/info/exclude`（vendor/、renderers/hyperframes/node_modules/），未改 `.gitignore`。
- `config.toml` 由原项目首次运行时自动生成（原 .gitignore 已忽略）。

## 3. 模块接口
| 模块 | 接口 |
|---|---|
| `llm.codex` | `run_json(prompt, schema, images=None, web_search=False, effort="low", retries=1, log_dir=None, tag="") -> dict`；`run_text(...)` |
| `tts.edge` | `synthesize(text, out_mp3, lang, voice=None, rate="+0%") -> {audio, duration, words[{text,start,end}], voice}` |
| `director.classify` | `classify(content, source_kind, log_dir) -> {genre, genre_confidence, candidates[], style, style_confidence, lang, topic, key_points[], reason}` |
| `director.storyboard` | `generate(topic, playbook_id, style_id, lang, log_dir, examples, research) -> storyboard`；`usable_tools(playbook)` |
| `director.research` | `research(topic, material, lang, log_dir) -> {summary, facts[{claim,source_ids}], sources[{id,title,url,published}], unknowns[]}`；`ensure_source_card(sb, res, lang)` |
| `radar` | `fetch.run_fetch()`、`draft.draft_item(item_id, genre)`、`draft.auto_draft(n)`、`draft.approve/reject(task_id)`；SQLite `storage/ext/_radar/radar.db` |
| `qa.keyframes` | `check(job, indexes)`、`run(job, rounds=1)` → `qa/keyframes.json` |
| `qa.final` | `run(job)` → `qa/qa.json`、`qa/report.md`，并写 `report.json.qa`；`char_error_rate(ref, hyp)` |
| `publish` | `make(job, platforms=None, force=False)` → publish/drafts.json、发布草稿.md、covers/、subtitles/；`cover_image(job, out)`、`caption_lines(job)` |
| `studio.stages` | `stage_of(state)`、`jobs()`、`counts()`、`set_stage`、`produce_steps(state)`、`start_produce(job)`、`start_full_auto(job)`、`mark_published`、`add_metrics`、`latest_metrics` |
| `studio.pool` | `add/items/get/update/count`、`guess(line)`、`add_radar(item)`、`to_job(tid, output…, auto)`、`batch_task(t)`、`add_benchmark/benchmarks` |
| `studio.revise` | `storyboard(job, feedback)`、`carousel(job, feedback)`、`versions(job, kind)`、`undo(job, kind)`（步骤 `revise_storyboard` / `revise_carousel`，kw feedback） |
| `kidsong` | `audio.process(src, work, lyrics, trim)`→song.json；`director.plan(song, title, work)`、`revise/undo/save_plan`、`render_section(song, plan, i, work)`、`render_all`、`compose`；`jobrun.run(job, step)` |
| `batch` | `parse(text)`、`create(spec)`、`run(bid)`、`start(bid)`、`list_batches()` |
| `carousel` | `writer.generate(topic, kind, style_id, lang, genre, log_dir, research, source)`；`images.fetch_all(c, style, out_dir, ratio, ctx)`；`render.render(c, style, out_dir, size)`；`publish.make(job)`；`video.make(job)` |
| `visuals.base.tool_ready(name)` | 工具在本机是否可用（storyboard 只提供可用工具给大模型） |
| `ingest` | `load(inp{kind: text/url/video/file,...}, work_dir, log_dir) -> {kind, title, text, meta}` |
| `library` | `save(task_id, storyboard, note, rating)`、`items(genre)`、`pick_examples(genre, k=2)` |
| `job.Job` | `create(inp)`、`run_ingest/run_classify/run_storyboard/build_audio/render_segment(i, force)/render_all/compose`、`start(steps)` 后台执行；步骤名 `ingest classify research storyboard audio visuals segment:<i> qa_keyframes compose qa_final publish carousel_write carousel carousel_video carousel_publish` |
| `visuals` | `render_visual(seg, duration, style, out_dir, ctx) -> {video, first_frame, tool, requested_tool, fallback_chain, errors}` |
| 画面工具 | `@register("name") def render(spec, duration, style, out_dir, ctx) -> Path(mp4)`；不可用抛 `SkipTool`；降级链见 `visuals/base.py:FALLBACKS` |
| `renderers.hyperframes.hf` | `render_card`、`panel_layout`、`render_panel(template, spec, style, …, files, **ctx)`、`compose`、`caption_groups`、`mix_audio`、`fix_final_loudness`、`first_frame` |

分镜 JSON（Codex 输出时 visual_spec 以字符串 `visual_spec_json` 传递，`normalize()` 转回对象）：
```
{title, genre, style, hook, lang, segments:[{id, role, narration, visual_tool, visual_spec, on_screen_text, duration_hint}],
 sources:[{title,url,published}], cover_text, hashtags}
```

缓存：配音按 (文案, 音色, 语速, 语言)；画面按 (工具, spec, 大字, 时长, 风格, 尺寸, 画质)。换风格只重渲画面；改一镜文案只重做该镜配音，时长变化会重渲该镜画面。

## 4. 运行与测试
```powershell
start.bat                                                            # 界面 http://127.0.0.1:8510
.\.venv\Scripts\python.exe -m extensions.cli check
.\.venv\Scripts\python.exe -m extensions.cli make "主题"               # 自动分类
.\.venv\Scripts\python.exe -m extensions.cli make "主题" --playbook principle --style tech_launch
# 页面冒烟（无浏览器）：
.\.venv\Scripts\python.exe -c "from streamlit.testing.v1 import AppTest as A; [print(p, A.from_file(f'extensions/ui/pages/{p}.py').run().exception) for p in ['radar','pool','workbench','produce','release','review','gallery','styles_admin','batch','system']]"
.\.venv\Scripts\python.exe -m extensions.radar.cli fetch      # 雷达抓取
```

## 5. 验收标准
- 阶段 1：一句话 → 30–60 秒 1080×1920 成片，`report.json` 中 `spec.pass = true`，响度 -14±1 LUFS；素材无 key 自动降级。
- 阶段 5：出片带关键帧自检与成片质检（report.json.qa.pass）；批量 2 条以上全部出片；ai_image 无 ComfyUI 时自动降级；所有页面 AppTest 无异常。
- 阶段 2：分类对“原理/新闻/技巧”三类输入判断正确；工作台可完成 输入→分类（可改）→分镜（可改/单镜重做）→出片→存案例；
  换风格重出时配音文件数不增加；6 套风格预览均可渲染；所有页面 AppTest 无异常。

## 6. 已知事项
- Codex：自动用桌面版自带 codex.exe（经 Get-AppxPackage 定位）；旧版 `AppData\Local\OpenAI\Codex\bin\codex.exe` 不兼容。联网用 `-c web_search="live"`。
- edge-tts：`en-US-AndrewNeural` 当前无音频，英文默认 `en-US-AndrewMultilingualNeural`。
- HyperFrames 对系统中文字体给出“无确定性字体映射”警告，本机渲染正常。
- Windows 上 job.json 读写需串行（`job._IO_LOCK` + 重试），否则 os.replace 报 PermissionError。
- 视频输入和成片质检首次会下载 faster-whisper small（约 460 MB）；large-v3（约 3 GB）+ CUDA 需用户确认后在 .env 打开。
- GSAP 不能插值 `var(--x)` 颜色：模板里先用 getComputedStyle 解析成真实颜色再做动画（字幕高亮曾因此“吞字”）。
- storyboard 只给大模型提供本机可用的工具（tool_ready）：无素材 key 不提供 stock，ComfyUI 未运行不提供 ai_image。
- needs_research 剧本（news_flash/expert）在写分镜前自动联网查证；无带出处事实则报错停止。
- 官方 rsshub.app 被 Cloudflare 拦截（403），feeds.yaml 用社区实例列表故障转移 + 百度/知乎直连兜底。
- 雷达草稿任务：job.json 带 `source=radar`、`review=pending|approved|rejected`、`radar_item`；status=`review` 表示停在分镜等待审核。
- chart/code/clip 模板继承 `panel.html.j2`（风格背景 + kicker/标题 + 内容区，内容区底部避开字幕区）。
- diagram：SeeCode 用 `SEECODE_HOME=storage/ext/_seecode`（不碰用户主目录），每个风格写一个品牌 profile；导出后按内容自动裁边。
- machine：`codex.run_agent` 以 `-s workspace-write` 在 `storage/ext/_anatomy/<hash>/` 构建；失败写 `FAILED` 不再重试（删掉该目录可重建）。
  录屏用 CDP screencast（帧按 CSS 像素输出，所以用放大视口 + CSS zoom 取高清帧）。storyboard.normalize 限制每条视频 1 个 machine。
- 角色出演：job.json `cast`；storyboard schema 每镜必填 `speaker`（无角色组填 ""），normalize 修正；build_audio 按 speaker 用角色音色（缓存键含音色）；
  render_segment 把本镜逐字时间（相对镜头开始）放进 ctx.words，duo 工具画双人，其他工具出片后 `overlay_avatar` 叠头像（ffmpeg overlay + RGBA 管道）。
  姿势库：cast.yaml `poses.<角色>`（dir/files/poly/pivot/eyes/mouth/avatar，姿势图坐标）；PoseRig 切 head/body/nomouth 缓存到 storage/ext/_cast/<id>/<key>/pose_<角色>/；
  render_stage 画全身（单人/并排，stage_order 决定左右）；duo 有姿势库时走 render_stage，solo 只在有姿势库时提供；头像优先用姿势库 idle。
  旋转用 cv2.warpAffine（PIL rotate 慢 20 倍）；头部背景用 cv2.inpaint，下巴渐隐带保留原图避免露补色。依赖 opencv-python-headless。
- math（Manim 0.22）：codex.run_json 写 `class Shot(Scene)` 脚本，子进程 `python -m manim render`，失败把错误发回修复（共 3 次）。
  本机无 LaTeX（运行 TinyTeX/tlmgr 被权限拦截），manim_kit 用 matplotlib mathtext（STIX）替换 MathTex/Tex，多段可分组上色。
  manim_kit.Scene 每次 play 后检查文字重叠（重叠面积 >4%）/上下两行贴在一起（行距 <10px）/出界，结尾检查主体太小（宽高都 <60%），tear_down 时抛 LAYOUT_CHECK；
  检查变严时 manim_anim.CHECK_V +1（进缓存键）；最后一次只剩布局问题时关检查出片并写 layout_warning.txt。
  PAL 键不区分大小写。manim_kit 兼容两种常见小错（路径点写成 Python 列表、interpolate_color 传十六进制字符串），不再白白失败一轮。
  首次失败大多是 LAYOUT_CHECK（布局），不是报错。每条视频最多 3 个 math。`settings.latex_dir()`（vendor/TinyTeX 有 latex+dvisvgm+standalone 或 .env LATEX_DIR）存在时自动改用原生 MathTex，提示词换 RULE_LATEX，缓存键含 latex 开关。
  Manim 默认白色：manim_kit 用 set_default 把 VMobject/MathTex/Text 等默认色改为 PAL ink（否则原生 MathTex 在浅色卡片上不可见）。
- webpage 工具用 HyperFrames 缓存的 chrome-headless-shell（`settings.chrome_bin()`），不需要 `playwright install`。
- stock 对题检查：每个检索词取前 3 条候选，`keyframes.shot_sheet` 抽 3 帧，`codex.run_json` 带图对照 narration/on_screen_text/must_show 选 best；
  全不对题抛错走降级链（→ math 示意图，spec 由 `base._illustrate_spec` 按 must_show+口播生成，math 未就绪则跳过 → motion）；检查本身失败则用第一条。记录 `stock/stock_check.json`；`STOCK_CHECK=0` 关闭。render ctx 含 narration、on_screen_text。
- scene3d（three.js r187）：codex.run_json 写 scene.js（`export default function build(K){...; return (t)=>{...}}`，纯函数按 t 摆放），
  kit3d.js 提供灯光/阴影/圆角体/管线/箭头/相机环绕/HTML 标签（中文清晰）并挂到面板 GSAP 时间线 + hf-seek 逐帧渲染。
  预检：Playwright 打开项目（page.route 伪造 http://k3.test 以加载 ES module），收集脚本错误 + `__k3.selfCheck` 布局问题（标签出界/重叠/过小、物体过小或出画），
  发回修复共 3 次；只剩布局问题照常出片（layout_warning.txt）。缓存 storage/ext/_three/<hash>/；每条视频最多 2 个，超出改 math。
- 字幕断行：`hf.caption_groups(..., hard_max)` 按字号算一行物理可容字数（(W-140)/(font_size+2)），一句放不下时按需要的行数均分，避免浏览器折行出孤字。
- 关键帧自检要重做的镜头并行渲染（最多 4 个）。合成提速试过：去掉没用到的 mix-blend-mode 能开启快速截帧，
  但 HyperFrames 随之把 workers 降到 3，本机实测反而更慢/波动大（73–188 s），没有采用。
- codex.run_json：进程失败（非超时）等 10 秒重试一次；Job.render_all / pipeline 默认 4 个镜头并行。
- publish：两次 Codex 调用并行（各平台文案 effort=low；英文字幕逐行翻译，行数不符重试一次），文案按平台缓存（口播/标题/来源/时长 + 该平台规则）。
  封面：pick_frame 按 COVER_TOOLS 优先级选镜头抽帧 → 裁掉面板标题区（panel_layout）→ `_salient_box` 按深色/高饱和像素裁到内容（注意 int32，int16 会溢出）→
  cover.html.j2（Playwright 截图，字号自适应 + text-wrap: balance，中文里的数字/英文串 nowrap，弯引号转直引号）。
  publish 步骤失败只写 job.json.publish_error，不影响成片；pipeline / batch / 雷达审核 / 工作台出片都在最后自动跑。
- 界面：成片库 gallery.py（扫 Job.list，封面优先 publish/covers/*_9x16.png）；系统设置 system.py（`settings.set_env` 写 .env 并改 os.environ，
  路径类 lru_cache 设置需重启；platforms.yaml 表单保存会保留文件头注释但 guide 变成普通字符串，YAML 原文模式原样保存）。
  工作台：job.json `voice` / `rate` / `bgm`（"none" = 不要背景音乐）、出片 `quality`；画面工具下拉用 `common.tool_status()`（缓存 60 秒）。
  批量 task 支持 `cast`、`publish`、`lang`、`bgm`。AppTest 打印中文需 `PYTHONIOENCODING=utf-8`。
- 单人出演：cast 值可带成员后缀 `sisbro:girl`（`rig.split` / `rig.cast_options` / `rig.is_solo`）；`rig.load` 只保留这些成员，缓存目录用 `c["base"]`；
  单人时不提供 duo，cast_rule 换成单人讲解规则。
- `import app` 会被 streamlit 插到 sys.path 最前的 extensions/ui/app.py 抢走（页面渲染两遍、DuplicateElementKey）：
  入口和 adapter._config 用 `adapter.ensure_app_package()` 按文件路径把原项目 app 包注册进 sys.modules。
  **不要在运行中删除/重排 sys.path**（只许追加）：后台出片线程同时在 import，列表移位会跳过 site-packages，报 No module named 'toml'/'pygments'。
  （原版页 webui/Main.py 自己会 remove+insert，只在打开原版页时发生。）AppTest 从 pages/ 运行，测不出这些问题。
- Codex 开关（.env / 系统设置）：CODEX_MODEL、CODEX_EFFORT_LIGHT（代码里 effort="low" 的调用）、CODEX_EFFORT_HEAVY（medium 及以上）、
  CODEX_FAST=1 → `-c service_tier="priority"`。强度调高时 `_timeout` 按 high×1.5 / xhigh×2 / max·ultra×3 放宽超时。
  模型列表读 ~/.codex/models_cache.json（`codex.models()`）。
- ai_image 后端：`AI_IMAGE_BACKEND` auto|codex|comfyui|off；Codex 生图 = `codex.run_agent`（workspace-write）让它用 image_generation 把图存成 img.png，
  `codex_ready()` 读 `codex features list`。stock 降级链改为 stock → ai_image（`base._image_spec`）→ math → motion。每条视频 ai_image ≤ 4。
  推拉渲染抽成 `ai_image.kenburns()`（source 截图共用），模板 kenburns.html.j2 支持风格 `css_image`。
- 上传视频：`ingest.transcribe` 返回带时间的 segments；`source_video.analyze` → input/source.json（ffmpeg scene 检测、>10s 按 8s 切、≤36 个场景、
  4×3 缩略图墙 + Codex 看图描述）。`job.run_storyboard` 有 source 时把 `for_prompt()` 作为提示词第 13 条并提供 source 工具；
  render ctx 带 `source_video`。`visuals/source.py`：clip（trim + 放慢 ≥0.6 + tpad 定格、比例不同用模糊背景）、still（截帧 → kenburns）、
  panel（frame_clip；比例相同时强制 full）。
- 风格系统：master.html.j2 新增 `skin` 质感层、字幕 mode box/underline/pop、转场 flash/whip/wipe/push/blur/cut（`hf.compose` 传 `skin=_D(...)`）。
  Jinja 数字字面量要写 0.12 不能写 .12；`is number` 对布尔也为真，判断时加 `is not boolean`。
  `extensions/style_reel.py` 渲染完整效果样片（静音、假词级时间），缓存 `_previews/<id>/reel_<hash>`；样图 `_previews/_sample.png`。
- 图文：job.json `output`（video|carousel|both）、`carousel_kind`（article|gallery）、`carousel_size`（3:4|9:16，长文固定 3:4）、`carousel`（出图结果）；
  稿子在 carousel.json（image = {source: none|ai|stock|frame|chart|diagram|code, prompt, query, t, spec, caption, file}）。
  carousel.html.j2 一份 HTML 放全部页：JS 按溢出二分逐字填满一页（在标点处断开、不切开 [[强调]]），小标题不落页尾，
  图片剩余空间够就压低高度（图解需 ≥ 560px）；Playwright 逐个 `.page` 截图。hf._env 不自动转义：render.py 先整体 html.escape 再传模板。
  图集页 JS 必须 `await img.decode()` 后再读 naturalWidth（否则全部当横图）。配图缓存键含来源/描述/比例（图解类再含风格）。
  `ai_image.image_png(prompt, style, cache_dir, ratio)` 是生图公共入口（9:16/16:9 的 Codex 缓存键与旧版一致）。
  图库照片走 `adapter.search_photos`（同一组 Pexels/Pixabay key 直接调图片接口），Codex 看候选挑对题的，都不对题改 AI 生图。
- 雷达 Google 源：fetch.py `google_news`（q/topic/lang/when → news.google.com RSS，按 entry.source 去掉标题后缀）、`google_trends`（geo；热词 + ht_news_item 原文链接）。
  Google 新闻链接是跳转页，draft._SEARCH_LINK 把它当搜索页处理（只给标题+来源，查证智能体自己找原文）。settings.draft.lang 决定草稿视频语言。
- 内容流水线：job.json `stage` ∈ create/produce/publish/published/archived（旧任务无 stage 时按产物推断，`stages.stage_of`）。
  `run_steps(..., stage_on={step: stage}, stage_after=stage)`：某步开始时切阶段、全部成功后切阶段（失败不切）。
  定稿 = `stages.start_produce`（雷达待审核视频走 `draft.approve`），完成后自动 publish；`published` = {平台: {url, at}}，`metrics` = 记录列表。
  选题池 `storage/ext/_pool/pool.db`（topics / benchmarks）；雷达条目新状态 pooled（已入池）/ used（已创作）。
  修改意见：原写稿提示词 + 当前稿（visual_spec/spec 转回 *_json）+ 意见 → 完整新稿，旧稿存 versions/ 可撤销。
  页面间跳转用 `common.go(page, task_id)` / `open_task(tid)`（按阶段）；`st.session_state["task_id"]` 在各页共用；`common.kpis()` 缓存 2 秒。
- 讲解设计（借鉴 vibe-knowledge-film / mg-styles-15）：storyboard.md 有“讲解设计”一节（先找认得的形象、动词真的发生、先例子后道理、
  提问/定义/结论不硬配图、一个道具撑几镜）；每镜必填 `screen`（屏上是什么/在做什么/观众懂了什么，不画写“不画：…”），分镜页显示。
  关键帧自检每镜给 `explain` 讲解分 1–5（遮住字能否看懂），讲解问题一般记 minor，只有画面与 screen 完全对不上且可 respec 才 major；
  keyframes.json / report.md 有 explain_avg、explain_low。
  讲解方式按剧本 `explain` 字段：evidence（news_flash / expert：证据画面——原文截图高亮对应原句、对得上的真实画面、用事实数字画对比图，
  不用比喻道具；背景/方法镜头可示意并注明）；不写 = knowledge。提示词片段 prompts/explain_{knowledge,evidence}.md 填进 storyboard.md 的
  {explain_rules}；自检 qa/keyframes.EXPLAIN_CHECK 同样分两套（evidence 下网页截图/来源卡按证据给 4–5，泛泛空镜给 2）。
  evidence 下关键帧自检不把有瑕疵的 webpage 换成文字卡（只接受 respec）。
- 没有口播的镜头（来源卡等 narration 为空）：build_audio 按 duration_hint（≥2s）生成静音，不调 TTS。
- 成片质检字错率：_norm 把数字串（2027 / 二零二七 / 十二月）统一成占位符，避免日期写法不同被算成错字。
- webpage 原句定位（FIND_TEXT）：按段落（p/li/blockquote/h1–4/td/figcaption/dd）找，原句和页面文字都去空白、转小写、弯引号/破折号转直，
  再按位置表映射回原文范围（可跨 <a>/<em> 等标签）；整句找不到时按 80/60/45/30% 长度缩短再找，命中范围扩到整词（不框半个英文单词）。
  旧版把原句空格全删却在带空格的页面文字里找，英文句子永远找不到、只能命中单词碎片。返回高亮框 + 所在段落左右范围（px/pw），
  模板按整段宽度限制放大倍数（≤ 94% 画宽），不再固定最少 1.15 倍把行首行尾切掉。截图缓存键版本 3。
- 来源卡（layout sources）：日期用 U+2060 词连接符夹住连字符、“·”后用不断行空格，日期不会在连字符处折开；
  motion 卡片文字会被转义，不能往 items 里插 HTML 标签。
- 时长：没有上限。job.json `duration_target`（秒，None = AI 判断）；AI 判断时提示词只给剧本 duration 作参考，分镜输出 target_seconds +
  duration_reason；用户设定时口播估算（estimate_seconds，按剧本语速）偏差 > 25% 自动重写一次。sb 记 duration_auto / estimated_seconds。
  剧本 structure 的 count 按约 1 分钟计，长视频按比例加中间镜头；normalize 里 math/scene3d/ai_image 上限按每分钟 3/2/4 放大（machine 仍 1 个）；
  分镜超时按时长放宽（storyboard._timeout）。工作台“AI 判断时长”开关 + 秒数；CLI `--duration`；批量 `duration`（auto 或秒）。
- 儿歌动画（output="kidsong"，input={kind:kidsong, path, lyrics, title, trim}）：步骤 kid_audio → kid_plan（kid_revise）→ kid_scenes / kid_section:<i> → kid_compose。
  音频：Demucs CPU 版（torch CPU，CUDA 版 >2GB 未装）；整段转写会漏掉轮唱/重叠人声，所以按人声段 ≤12s 分块 + 歌词作 initial_prompt；
  零散常见词（the/a）不算歌词（连续 ≥3 个歌词词才算）；歌词区间允许纯伴奏间奏 ≤20s；歌词行在“上一行末词 → 下一行首词”处切开。
  kidkit.js：SVG 卡通（kid/animal/场景/特效、节拍、K.sing 口型），`window.__kk.{renderAt,selfCheck}`；预检复用 scene3d.preflight(api="__kk")。
  头重叠检查只量 headNode（整个角色的框会把手里的桨算进去）。每段多渲 TAIL=0.45s 给叠化；字幕 words 的 seg = 歌词行号。
  段落缓存键含世界观/角色表/该段描述/歌词/时长/kidkit.js mtime：改方案只重做改到的段。
  角色由 Codex 画（storage/ext/_kidchar/：brief*.md、common.md、各分工 prompt.md；shot.py 图鉴截图自查）。画风仿 sisbro 姐弟组：
  Q 版幼儿手绘水彩、东亚面孔为主（skin ivory/peach/warm/honey，默认 peach）、细暖棕描边（OUT #6b4a3a，SW 3）、柔和渐变。
  kids_kit/ 拆成插件：kidkit.js（kid、20 种动物、场景、自检）import people.js（K.person，16 种人物）、animals_more.js（再 50 种动物，K.animal 自动分派）、
  friends.js（K.friend，27 种有脸物件/交通工具）；每个 install(kit, registry)，kit 是内部画法工具。scene.project 会复制 kids_kit/*.js。
  K.actor 按角色表 type 分派：kid / person(role) / friends 名 / 动物名。导演角色表字段：role age outfit accessories options_json（特有参数）。
  kid 有 bodyNode，自检出画/太小只量头+躯干（不含手里的桨）。图鉴在 extensions/kidsong/galleries/（9 页）。
  位图角色（rigkid.js + kids_kit/rig/<id>/ 分件 PNG + rig.json，index.json 列出 39 个 look：20 个小朋友、17 个大人/职业/童话、2 个婴儿）：
  画风照姐弟组（Codex image_generation 生成装配姿势原画 → storage/ext/_kidchar/rig/pipeline/make_kid.py 按 landmarks 切件、补关节）。
  K.actor：kid 用 look（导演在 options_json 给 {"look":id}，否则按名字稳定挑选）；person 按 role 找位图（teacher/teacher_m、baby/baby2 按 look/gender），没有才回落 SVG。
  图片在第 0 帧前预加载解码（registry.ready）。划船：`boat.seat` + `river.foreground()` + `boat.floatOn(near)` + `kid.paddle(phase, side, {dir, outboard:true})`（两骨 IK 握桨）。
  scene.project 复制 kids_kit/rig/；kit_hash 含 rig 文件。角色制作工作区与自查记录在 storage/ext/_kidchar/rig/（旧 SVG 工具包备份在 _kidchar/kit_backup）。
  每段目录存 scene_ok.js + kit.txt（kids_kit/*.js 内容哈希 scene.kit_hash()）：工具包改了只用旧脚本重渲，旧脚本报错才重新让 Codex 写。
  第 8 轮人物包（2026-12 同步）：多视角位图 + 动作库 + 编排 API（walkTo/path/turn/act/sitOn/lieDown/holdHands/K.row/K.seats/boat.seat({..})/boat.row），
  kids_kit 新增 directing/motion/knee/leg_skin/paint_mesh/physics/rest_blend/shoulder.js，rig/ 约 200 MB（四千多张图）。kidkit_api.md 高层编排在前、逐帧摆关节放附录。
  镜头模板 extensions/kidsong/recipes/*.js（walk_wave row_boat action_song sit_sleep line_dance，均过预检）整段放进写稿提示词，替代 example_scene.js；
  写稿提示词去掉“位图 look 一览”（`_kit_doc`）。4 人以上 K.ring 在竖屏容易前后叠头，模板改用两人牵手 + 并排跳舞。
  scene.project 的 rig/ 用逐文件硬链接（HyperFrames 文件服务不跟随目录联接；跨盘退回复制）；kit_hash 按 (路径, 大小, mtime) 缓存内容哈希。
  render_all 默认所有段同时写稿，渲染由 `KIDSONG_RENDERS`（默认 3）限流。新人物包渲染约为旧包 1.6 倍（7.7 秒一段 107 s vs 68 s）。
  **序列帧模式（2026-12 起默认，sprite.py）**：代码给卡通小孩做身体表演（坐船、划桨）返工多、效果差（v5 每段平均写 3.9 次），
  改成“人物表演交给生图，代码只管场景/镜头/节拍/合成”。plan.json `mode="sprite"`；旧方案无 mode 走 code（director.py，代码保留）；
  新方案模式 = job.json `kid_mode` / .env `KIDSONG_MODE`（默认 sprite）。方案：cast（kid/person 用 look → refs/<look>.jpg，other/prop 靠文字 + 定妆图）、
  sets（背景，surface water|ground，fg 前景）、sheets（动作图：同一组角色同一构图 4 个姿势，contact water|ground|air）、
  sections.beats（逐行：sheet、mode cycle|alternate|hold|hit、poses、effect bubble|notes|hearts|sparkles|stars|splash）。
  素材（work/sprite/）：先出定妆图（全体角色+道具一字排开、绿幕），所有动作图/背景都以它为参考——不给参考时两张图里的船会不是同一条；
  动作图 2×2 绿幕 → sprite_img.check_sheet（每格不空、不碰格边）+ Codex 看图自查硬伤，不过关带问题重画一次；生图并发 `KIDSONG_IMAGE_PAR`（默认 6）；方案推理强度 `KIDSONG_PLAN_EFFORT`（默认 medium）。
  抠像按 CbCr 到幕布色距离（kai 的浅绿衣服不会被抠掉），品红幕（前景芦苇）全图去溢色；锚点 = 实心行（>最宽行 8%，排除桨杆）底边带的中心。
  分段合成是子进程（python -m extensions.kidsong.sprite_render spec.json out.mp4，PIL 逐帧 → ffmpeg），并发 `KIDSONG_SPRITE_RENDERS`；
  背景首尾羽化拼接（重叠 25%，不用镜像，避免对称接缝）可无限平移，同一场景各段镜头位置接续、整场行程居中；水上：用同位置不含角色的背景水面按角色轮廓盖住水线以下（吃水、桨入水）；
  景别按 pose0 实心框定比例（SHOT_H/SHOT_W）。总合成仍用 director.compose（字幕/叠化/响度）。界面：方案页显示动作图和逐行演法，
  制作页「素材」可看自查结果、单张重画（步骤 kid_sheet:<id>）。改合成代码影响已出段时 sprite.VERSION +1。
  坑：幕布色只取上面两个角（前景植物长在下角，取四角会把整张前景抠成黑块）；Codex 自查只挑硬伤（挑细节会让 6/7 张重画、素材时间翻倍）；
  分段 mp4 必须 `-bf 0 -g 30`（HyperFrames 合成先逐帧抽取，带 B 帧慢约 3 倍）。实测同一首 51 秒儿歌：方案 95 s + 素材 250 s + 分段 135 s + 合成 116 s ≈ 10 分钟，无返工。
  素材和分段是流水线（sprite.render_all）：素材按段落顺序排队，某段要的动作图/背景/前景一齐就开始合成这一段；某张失败只影响用到它的段。
  分段缓存键里动作图按 id 排序（曾按 set 顺序，每个新进程键都变，分段全部白白重渲）。
  导演规则：具体动作词（row/clap/jump）每次同一张图；泛泛的词（merrily/dream）重复时轮换动作图；≥30 秒的歌至少 5 张动作图（实测 8 张，约 11 分钟）。梦泡泡按头顶剩余空间缩放，离上沿 ≥110px。
