## kidkit（SVG 卡通动画工具包）—— K 里有什么

画布：K.W × K.H（1080×1920 竖屏），坐标原点左上角，y 向下。K.D = 本段时长（秒）。
图层：layer 参数可选 "back"（远景，视差 0.35）、"mid"（中景，默认）、"front"（近景，视差 1）；后建的盖在先建的上面。
K.capTop：底部歌词条的上沿 y。**主角的脸必须在 K.capTop 之上**（身体、水面、草地可以延伸进歌词区）。

### 角色（导演已定好角色表，必须用 K.actor 建，保证每段外观一致）
- `const mia = K.actor("mia", layer?)` → 小朋友或动物（按角色表 type）。
- 小朋友：原点在臀部；scale=1 时头顶 y≈-300、脚底 y≈+150（全高约 450px）。主角 scale 0.7~1.2。
  - `kid.set({x, y, s, rot, flip, armL, armR, legL, legR, head, lean, mouth, blink, hop, opacity, sit})`
    armL/armR：手臂角度（度，0 = 自然下垂；armL 正值向外抬起，armR 负值向外抬起；±150 = 举过头顶）；
    head：歪头角度；lean：身体左右倾；hop：往上跳的像素；mouth 0~1；blink 0~1；sit:true 坐姿（腿向前弯）；flip:true 水平翻转。
  - `kid.pose(name, phase, amt=1, mirror=false)`：预设动作，phase 0~1 循环（通常 `(K.beatIndex(t) % 2 + K.beatPhase(t)) / 2` 跟着节拍，或 `(t * 速度) % 1`）。
    name：idle sway wave wave2 clap cheer jump dance point row walk sleep think。mirror=true 左右镜像。
  - `kid.sing(t, gain=1)`：按人声响度张嘴（唱歌时每帧调用）；`kid.autoBlink(t)`：自然眨眼。
  - `kid.hold(item, "L"|"R", {x, y, s, rot})`：手里拿东西（随手臂动），item = K.paddle() / K.prop()。
  - pose / sing / autoBlink / set 都可以链式调用，pose 之后再 set 可以覆盖个别参数（比如 `.set({x, y})` 移动）。
- 动物（duck fish frog bird butterfly bunny cat dog bear sheep pig）：原点在身体中心，scale=1 约 200px 宽，默认面朝左。
  - `animal.set({x, y, s, rot, flip, flap, mouth, opacity, hop})`：flap 0~1 扇翅膀/摆尾/动耳朵；flip:true 面朝右。
  - `animal.sing(t)`。
  - 角色表之外的东西（星星、月亮已有；其他如火车、蛋糕、小车）用 K.prop() + K.el 自己画。

### 场景（建一次，返回对象可在 update 里改）
- `K.sky(top, bottom)` 渐变天空（铺满）；`K.sun(x, y, r)` → `.set({x, y, s, spin})`；`K.moon(x, y, r)` → `.set({x, y, s})`
- `K.cloud(x, y, s)` → `.set({x, y, s})`；`K.hills(y, [远色, 近色])` 两层山坡；`K.ground(y, color)` 平地
- `K.water(y, color)` → `.set({t, speed, amp})` 每帧调用让水面波动；`.surface(x, t, speed, amp)` 给出 x 处水面 y（让船/鸭子浮在水上）
- `K.tree(x, y, s)`（y 是树根）、`K.flower(x, y, s, color)`、`K.reeds(x, y, s)`（芦苇，默认 front 层）、`K.rainbow(cx, cy, r)`
- `K.star(x, y, r, color)` → `.set({x, y, s, rot, opacity})`；`K.house(x, y, s, color)`
- `K.boat(x, y, w, color)`：小船，原点在船身中间吃水线；`.set({x, y, rot, s})`；
  `boat.seat(kid, i, n, s)` 把小朋友放进第 i 个座位（共 n 个，坐着、腰以下藏在船里，之后随船一起动）。
  3 人用 w ≥ 680、s ≈ 0.8；2 人 w ≈ 560。坐进船后 kid.set 的 x/y 是**船内坐标**，一般不要再改。
- `K.paddle(len, color)`：船桨（交给 kid.hold）；`K.prop()` → `{g}`：空道具组，`K.el(tag, attrs, prop.g)` 往里画，再 hold 或 `layers.mid.appendChild(prop.g)`。
- `K.el(tag, attrs, parent)` 画任意 SVG（parent 用 K.layers.back/mid/front 或道具组）；`K.grad([颜色...])` 返回渐变 fill；`K.stroke` 统一描边属性（展开用 `...K.stroke`）；`K.shade(hex, ±0.2)` 调亮/暗。

### 特效
- `const nt = K.notes(x, y, {n, color})` 飘浮音符 → update 里调用 `nt(t)`
- `const bu = K.burst(x, y, {t0, dur, n, color, size, radius})` 星星/水花炸开 → `bu(t)`
- `const bb = K.bubbles(x, y, {n})` 气泡 → `bb(t)`
- `K.dreamy(amount)`：全屏梦幻柔光 0~1（"life is but a dream" 这类歌词可以用）

### 镜头、节拍、歌词
- `K.camera({x, y, zoom})`：镜头平移/推拉（视差自动生效）；推拉幅度 zoom 0.9~1.25，慢慢变。
- `K.beats`（本段内的节拍时间数组）、`K.tempo`、`K.beatIndex(t)`、`K.beatPhase(t)`（拍内 0~1）、`K.beatPulse(t)`（每拍开头 1→0 的脉冲，做弹跳/缩放）
- `K.sing(t)` 人声响度 0~1；`K.wordAt(t)` / `K.lineAt(t)` 当前正在唱的词/行（{text,start,end}，没有则 null）；`K.song.lines` 本段歌词行（本段时间）。
- 工具函数：`K.lerp(a,b,k)`、`K.clamp(x,a=0,b=1)`、`K.span(t, t0, t1, ease)`（时间窗内 0→1，ease: linear inOut out in back bounce）、`K.rand(seed)` → 0~1 的数（同一 seed 永远相同，seed 用整数如 i*7+3）、`K.rng(seed)` → 生成器函数（`const r = K.rng(5); r(); r();` 依次给下一个数）。
- 所有数值属性都不能是 NaN/undefined：自己画的 path 用到的变量先确认已定义。
