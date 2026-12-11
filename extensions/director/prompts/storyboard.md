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

{explain_rules}

## visual_spec 格式
{tool_specs}

{examples}
