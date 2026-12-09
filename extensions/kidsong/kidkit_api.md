## kidkit（SVG 卡通动画工具包）—— K 里有什么

画布：K.W × K.H（1080×1920 竖屏），坐标原点左上角，y 向下。K.D = 本段时长（秒）。
图层：layer 参数可选 "back"（远景，视差 0.35）、"mid"（中景，默认）、"front"（近景，视差 1）；后建的盖在先建的上面。
K.capTop：底部歌词条的上沿 y。**主角的脸必须在 K.capTop 之上**（身体、水面、草地可以延伸进歌词区）。

### 角色（导演已定好角色表，必须用 K.actor(id, layer?) 建，保证每段外观一致；画风：Q 版幼儿手绘水彩、东亚面孔为主）
- 小朋友（角色表 type="kid"）：原点在臀部；scale=1 时头顶 y≈-300、脚底 y≈+150（全高约 450px）。主角 scale 0.7~1.2。
  - `kid.set({x, y, s, rot, flip, armL, armR, legL, legR, elbowL, elbowR, head, lean, mouth, blink, hop, opacity, sit, expr})`
    armL/armR：手臂角度（度，0 = 自然下垂；armL 正值向外抬起，armR 负值向外抬起；±150 = 举过头顶）；elbowL/elbowR 肘部弯曲（0 = 伸直，不给时由 pose 决定）；
    head 歪头；lean 身体左右倾；hop 往上跳的像素；mouth 0~1；blink 0~1；sit:true 坐姿；flip:true 水平翻转；
    expr 表情 "happy"（默认）"surprised" "sleepy" "sad" "excited"（跟着歌词情绪换：dream → sleepy，惊喜 → surprised）。
  - `kid.pose(name, phase, amt=1, mirror=false)`：idle sway wave wave2 clap cheer jump dance point row walk sleep think；
    phase 0~1 循环（通常 `(K.beatIndex(t) % 2 + K.beatPhase(t)) / 2` 跟节拍，或 `(t * 速度) % 1`），mirror=true 左右镜像。
  - `kid.sing(t, gain=1)`：按人声张嘴（唱歌时每帧调用）；`kid.autoBlink(t)`：自然眨眼；
    `kid.hold(item, "L"|"R", {x, y, s, rot})`：手里拿东西（K.paddle() / K.prop() / 气球 friend 的 .g 或对象本身）。
  - pose / sing / autoBlink / set 都可链式调用，pose 之后再 set 可以覆盖个别参数（比如 `.set({x, y})`）。
- 人物（type="person"，role 见角色表）：baby mom dad grandma grandpa teacher farmer chef doctor firefighter police princess prince pirate astronaut builder。
  接口与小朋友相同（set / pose / sing / autoBlink / hold），原点在臀部；大人 scale=1 身高约 720px（头身比 1:3），所以和小朋友同框时大人 s≈0.8~1、小朋友 s≈0.8~1 即可显出身高差。
  baby：坐（默认）或爬（posture），pose("sit") / pose("crawl")，walk 会变成爬。
- 动物（type=动物名）：`animal.set({x, y, s, rot, flip, flap, mouth, opacity, hop})`，`animal.sing(t)`；原点在身体中心，scale=1 约 200px 宽（长颈鹿、鲨鱼爸爸等更大），
  默认面朝左（flip:true 面朝右），flap 0~1 扇翅膀/摆尾/动耳朵/摆鳍。共 70 种：
  duck fish frog bird butterfly bunny cat dog bear sheep pig cow horse chick owl monkey elephant lion spider whale
  goat rooster hen donkey turkey goose giraffe zebra tiger panda kangaroo penguin polarbear hippo crocodile snake fox deer squirrel hedgehog mouse raccoon koala sloth rhino camel
  shark（size: baby mommy daddy grandma grandpa）octopus crab turtle starfish dolphin jellyfish seahorse seal
  bee ladybug ant caterpillar snail dragonfly firefly parrot swan flamingo peacock eagle dinosaur unicorn dragon
- 有脸的物件 / 交通工具（type=名字，角色表里给出初始参数；都能 set({x, y, s, rot, flip, opacity, hop, mouth, blink, expr, t}) 和 sing(t)；
  **t 要每帧传进去**，雨滴/烟/蒸汽/烛火才会动；原点在主体中心，尺寸为 scale=1 时的像素，车辆默认车头朝左）：
  star 160（twinkle 0~1 闪烁）、moon 170×200（nightcap 睡帽）、sun 280（spin 转动光芒）、cloud 320×165（rain 0~1 下雨）、rainbow 460×250、
  egg 150×225（Humpty Dumpty：sit、fall 0~1、crack 0~1）、wall 385×170（原点在墙顶中央；蛋坐在墙上：egg.y = wall.y - 69 * egg.s）、
  bus 900×400（riders 0~6 窗口乘客、wheel 车轮转角、doors 0~1、wipers 0~1、horn 0~1）、train 车头 480×375 + 每节 296（cars 0~8、wheel、smoke 0~1）、
  car 490×238、firetruck 650×325、tractor 480×330（wheel）、airplane 620×310、rocket 190×330（flame 0~1）、hotairballoon 350×485、sailboat 550×445、
  teapot 420×260（tip 0~1 倾倒、steam 0~1）、clock 216×380（swing 钟摆角度、hour/minute）、cake 300×240（candles 0~10、flame 0~1）、
  apple banana strawberry ball、balloon 146×245（原点在绳尾，可 kid.hold）、book 330×226、
  bed 590×280（`bed.slots(n)` 给出 n 个躺着的位置 {x,y,s,rot,flip}，配合 `kid.pose("sleep", ph).set(slot)`）、spider_web 274×267。
- 角色表之外的东西（星星、月亮、车辆等如果没在角色表里也可以直接 `K.friend(名字, {参数})` / `K.animal(名字)` 建，作配角或背景）；
  完全没有的东西用 K.prop() + K.el 自己画，画风要一致：细暖棕描边 ...K.stroke、圆润、柔和渐变（K.grad）。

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
