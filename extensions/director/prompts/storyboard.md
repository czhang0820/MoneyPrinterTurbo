你是一名竖屏短视频导演兼编剧。请为下面的主题写一份分镜脚本，只输出符合 JSON Schema 的 JSON，不要任何解释。

## 主题 / 素材
{topic}

## 语言
{lang_name}。口播要口语化、短句、像跟朋友聊天；不要书面语，不要“首先/其次/综上所述”。

## 剧本（playbook）
```yaml
{playbook_yaml}
```

## 风格（style = {style_id}）
{style_brief}

## 硬性要求
1. 第 1 个镜头是钩子（role=hook），口播能在 3 秒内说完：{hook_limit}。
2. 时长：{duration_rule}语速按 {speed_rule} 估算，据此填写每镜 duration_hint（秒），target_seconds 填整条视频的目标总时长，duration_reason 一句话说明理由。
3. 单镜口播时长 {shot_min}–{shot_max} 秒，超过就拆镜。
4. 结构按剧本 structure 的顺序；count 是约 1 分钟时的数量，视频更长时按比例增加中间部分的镜头（hook、summary、mnemonic、outro 仍各 1 个）；每个镜头填 role。
5. 只能使用这些画面工具：{tools}。各工具 visual_spec 格式见下，把 visual_spec 对象序列化成字符串放进 visual_spec_json。
6. on_screen_text 是画面上的大字，≤ 14 个字，是口播的提炼，不是复述。
7. 不要编造具体数据、人名、出处；不确定的说法用“研究认为/一般来说”。{research_rule}
8. title、cover_text、hashtags 按剧本里的 title_rule / cover_rule / hashtags_count 写；hashtags 不带 #。
9. genre 填 "{genre}"，style 填 "{style_id}"；sources 没有就填空数组。
10. narration 中不要出现英文括号注释、表情符号、markdown 符号；数字尽量写成读得顺口的形式。
11. 只讲事件/知识本身，不要讲你的制作或查证过程（例如“链接打不开”“页面显示安全检测”“按编号搜索到”“据索引”），也不要以此为选题。
{cast_rule}

## 讲解设计（画面要把这句话演出来，而不是放一张装饰图）
- 先找形象：每个概念找一样观众在生活里认得的东西来演，叫得出日常名字、画得像它本身（一串珠子、一个红细胞、一把带刻度的尺子）。
  点、线、圈、方框、“圆圈加标签”不算形象；换给任何一段文案都成立的画面是配图，要换。
- 句子里的动词，画面上真的发生：说“砍掉一半”就盖住一半，说“粘住”就真的卡上去。visual_spec 要写出屏上是什么、它在怎么变。
- 先例子，后道理：名字、公式、结论放在观众看过例子之后；钩子之后尽快让观众看见一件具体的事。
- 该停的停：提问、下定义、结论/金句、引文、过渡句不配新的示意图，用 motion 文字卡（或沿用上一镜的道具只改字），大约每 5 镜有 1 镜这样；
  刚演过的事，结论句不要再画一遍。一个数能说清就不画图表；要画就画成数得出来的东西，并和另一个数放在一起比。
- 一个形象、一把尺子、几样道具用到底：同一个场景撑 2–4 镜，每镜只改一处；结尾回扣开头的画面。
- 每镜的 screen 写一句：屏上是什么 / 它在做什么 / 观众明白了什么（不画的写“不画：…”）。只读 screen 一列也要看得出在讲什么。

## visual_spec 格式
{tool_specs}

{examples}
