## kidkit（SVG 卡通动画工具包）—— K 里有什么

画布：K.W × K.H（1080×1920 竖屏），坐标原点左上角，y 向下。K.D = 本段时长（秒）。
图层：layer 参数可选 "back"（远景，视差 0.35）、"mid"（中景，默认）、"front"（近景，视差 1）；后建的盖在先建的上面。
K.capTop：底部歌词条的上沿 y。**主角的脸必须在 K.capTop 之上**（身体、水面、草地可以延伸进歌词区）。

### 角色（导演已定好角色表，必须用 K.actor(id, layer?) 建，保证每段外观一致；画风：Q 版幼儿手绘水彩、东亚面孔为主）
- 小朋友（角色表 `type: "kid"`）使用水彩位图分件。臀部是原点，`s: 1` 全高约 437–484 px，主角通常用 0.7–1.2。
  - 在角色表给 `look` 可固定儿童外观。自动选角按角色名稳定分配儿童 look，先保留显式选定的 look，再优先匹配 `gender`，直到 20 个儿童 look 用完才复用。
    `K.kids()` 返回全部位图 look 的 `id`、`kind`、`role`、`gender`、`age`、`description` 和 `height`。图鉴可用 `K.kid({look: "mei", name: "Mei"})` 直接选任意位图 look。
    位图的肤色、发型和衣服随 look 固定。需要原来的 SVG 可用 `K.kidSvg(spec, layer?)`。
  - `kid.set({x,y,s,rot,flip,armL,armR,legL,legR,elbowL,elbowR,head,lean,mouth,blink,hop,opacity,sit,expr})`。
    L/R 是观众看到的左/右，角度为度。手臂 0 为下垂，L 正值、R 负值向外抬。肘角 0 为伸直；设为 `null` 恢复动作控制。
    `mouth`、`blink` 为 0–1；`hop` 为向上跳的像素；`sit:true` 坐姿；`flip:true` 水平翻转。
    `expr` 可用 `happy`、`surprised`、`sleepy`、`sad`、`excited`。
  - 坐姿：在船里一律 `boat.seat(kid, i, n, s)`（腰以下藏进船）；坐在地上、凳子、台阶上用 `set({sit: true})`（正面坐姿：膝盖在臀部下方、小腿垂下），原点仍在臀部。
  - 只能用 `s` 等比缩放人物，不要把人物放进非等比 scale / clipPath 的组里（自检会报“被拉长压扁”）。
  - `kid.pose(name, phase, amt=1, mirror=false)` 支持 idle sway wave wave2 clap cheer jump dance point row walk sleep think。
    phase 是循环进度，如 `(t * 速度) % 1` 或 `(K.beatIndex(t) % 2 + K.beatPhase(t)) / 2`。镜像只换动作左右，不需要翻转整个人。
    `pose`、`set`、`reach`、`sing`、`autoBlink` 可链式调用；每帧先设动作，再调整位置和口型。
  - `kid.reach("L"|"R", x, y)` 自动算肩、肘，让腕轴到达目标。坐标为躯干局部像素，以臀部为原点、x 向右、y 向下，随躯干倾斜，
    数值对应未缩放的位图骨架。超出臂长时取最近的可达点。`reach("R", null, null)` 清除目标，下一次 `pose` 也会清除旧目标。
  - `kid.hold(item, "L"|"R", {x,y,s,rot})` 将道具挂在握拳手上（如 `K.prop()`、`K.paddle()` 或气球）。划桨使用下文的方法。
    `kid.sing(t, gain=1)` 跟随人声响度切换五种口型，`kid.autoBlink(t)` 用闭眼位图做约 0.12 秒眨眼。
- 位图人物（角色表 `type: "person"`）支持 `baby`、`dad`、`mom`、`grandpa`、`grandma`、`teacher`、`farmer`、`chef`、`doctor`、`firefighter`、`police`、`princess`、`prince`、`pirate`、`astronaut`、`builder`、`nurse`。
  - `teacher` 默认女老师，`gender: "male"` 或 `look: "teacher_m"` 选男老师。`baby` 默认男婴，`gender: "female"` 或 `look: "baby2"` 选女婴。显式 `look` 优先，也可直接用 `teacher_m` 或 `baby2` 作角色 role。
  - `K.person(role, spec, layer?)` 用同样的分派，未登记位图的 role 由旧版 SVG 工厂创建。要显式用 SVG，可调用 `K.personSvg(role, spec, layer?)` 或 `K.kidSvg(spec, layer?)`。
  - 身体原点在臀部，沿用 `set`、`pose`、`reach`、`sing`、`autoBlink` 和 `hold`。常规成人 `s: 1` 为 720 px，老人约 680 px，礼服与冒险角色为 646–705 px。成人和孩子同用 `s: 0.8–1` 就能呈现身高差。
  - 婴儿默认正面坐姿，也可在角色表设 `posture: "crawl"`，或用 `set({posture: "sit" | "crawl"})` 改变姿势。每帧调用 `pose("crawl", t * 1.5)` 或 `pose("walk", t * 1.5)` 交替摆动手膝，调用 `pose("sit", t)` 回到坐姿。原稿朝右爬，位置由场景的 `x/y` 控制，两套姿势都支持口型、眨眼和持物。

    ```js
    // 角色表：{ lin: { type: "person", role: "baby", gender: "female", posture: "crawl" } }
    const lin = K.actor("lin");
    return (t) => lin.pose("crawl", t * 1.5).set({ x: 320 + 25 * t, y: 1280, s: 0.9 })
      .sing(t).autoBlink(t);
    ```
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

### 位图 look 一览

#### 儿童（kid）

- `anan` 短卷发、草莓图案背心裙和红雨靴。
- `bobo` 针织毛线帽，橙色绗缝羽绒马甲和蓝色长袖。
- `dudu` 绿色恐龙帽兜卫衣、深蓝短裤与绿鞋。
- `haoran` 圆框眼镜，蓝格短袖衬衫、卡其短裤。
- `jiajia` 西瓜头，白色 Polo 衫、领结和深蓝背带短裤。
- `kai` 侧分短发，浅绿色水手服和深蓝短裤。
- `leo` 混血男孩，金棕卷发、蓝色 T 恤和牛仔裤。
- `lily` 齐刘海波波头，红雨衣和白色碎花裙。
- `maya` 南亚/东南亚女孩，蜜棕肤色、黑色长卷发、亮黄上衣和绿裙。
- `mei` 双马尾，浅蓝背带裙、白色圆领衫和黄色袜子。
- `minjun` 刺猬头，红色白条运动夹克、运动短裤和运动鞋。
- `nini` 丸子头和薄荷色发卡，粉色毛衣配紫色百褶裙。
- `sakura` 双麻花辫，浅粉和服风小外套、浅粉裙与白长袜。
- `sam` 非裔男孩，深棕肤色、短卷发、橙色卫衣和灰色短裤。
- `tao` 短寸头，橙白条纹衫和背带牛仔短裤。
- `tiantian` 哪吒双髻，红色中式盘扣小棉袄和绣花布鞋。
- `xiaobao` 蘑菇头，黄色连帽卫衣和绿色短裤。
- `xinxin` 高马尾，紫色运动外套、白色百褶短裙和运动鞋。
- `yoyo` 齐耳短发，淡蓝小熊连帽衫和粉色打底裤。
- `yuna` 长直发与黄色发箍，黄色连衣裙、白色凉鞋。

#### 成人（adult）

- `astronaut` 掀起面罩的头盔、乳白色分节宇航服、小背包和蓝色肩带。
- `builder` 黄色安全帽、橙色反光背心、工装裤和工具腰带。
- `chef` 白色高帽、双排扣厨师服、红领巾和深灰长裤。
- `dad` 短棕发，浅蓝色长袖衬衫、卡其裤和棕色系带鞋。
- `doctor` 白大褂、浅蓝刷手服和听诊器。
- `farmer` 草帽、砖红格子衬衫、牛仔背带裤和苔绿雨靴。
- `firefighter` 红色消防头盔、黄黑反光消防服和黑色系带靴。
- `mom` 及肩棕发，暖黄色针织开衫、奶油色衬衫、鼠尾草绿长裙和棕鞋。
- `nurse` 浅粉护士帽、粉色短袖护士服和米白鞋。
- `pirate` 绣星三角帽、红白条纹衫、红腰带和双皮靴。
- `police` 藏蓝警帽、藏蓝制服、金色胸章和腰带。
- `prince` 金冠、蓝色金边礼服与披风，蓝长裤和浅棕靴。
- `princess` 小皇冠与棕色盘发，粉色绣花蓬蓬长裙、蝴蝶结和粉鞋。
- `teacher` 低马尾，白衬衫配深蓝背心裙，胸前别名牌，搭配黑色玛丽珍鞋。
- `teacher_m` 侧分短发和棕色圆框眼镜，酒红针织毛衣、奶油色衬衫领与深灰蓝长裤。

#### 老人（elder）

- `grandma` 灰白盘髻与老花镜，碎花上衣、紫色针织开衫、蓝灰裤和紫鞋。
- `grandpa` 白发微秃，细圆框眼镜，灰色绞花毛背心、蓝灰衬衫和炭灰长裤。

#### 婴儿（baby）

- `baby` 浅绿连体衣、星星口水巾与一撮短发，坐姿及爬姿。
- `baby2` 粉色连体衣、小花口水巾与头顶小揪揪，坐姿及爬姿。

### 场景（建一次，返回对象可在 update 里改）
- `K.sky(top, bottom)` 渐变天空（铺满）；`K.sun(x, y, r)` → `.set({x, y, s, spin})`；`K.moon(x, y, r)` → `.set({x, y, s})`
- `K.cloud(x, y, s)` → `.set({x, y, s})`；`K.hills(y, [远色, 近色])` 两层山坡；`K.ground(y, color)` 平地
- `K.water(y, color)` → `.set({t, speed, amp})` 每帧调用让水面波动；`.surface(x, t, speed, amp)` 给出 x 处水面 y（让船/鸭子浮在水上）
  - 在创建船之后调用 `const near = river.foreground(y); boat.floatOn(near, 1 / 3);`，让近侧水面遮住船壳下部和入水的桨叶。两个水面通常放在同一图层；远处水面画河岸，`y` 指船旁的前景水线。
  - 每帧先 `near.set({t, speed, amp})`，再 `boat.set({x, rot})`。省略 `y` 时船随前景波面起伏，`draft` 是船壳没入水中的比例，默认 `1/3`。`near.surface(x)` 返回当帧水线，`near.effects` 可放水花和尾迹。
  - `river.foreground(y, layer, fill)` 可传入不透明颜色或 SVG 渐变，给近侧水面单独上色。
- `K.tree(x, y, s)`（y 是树根）、`K.flower(x, y, s, color)`、`K.reeds(x, y, s)`（芦苇，默认 front 层）、`K.rainbow(cx, cy, r)`
- `K.star(x, y, r, color)` → `.set({x, y, s, rot, opacity})`；`K.house(x, y, s, color)`
- `K.boat(x, y, w, color)` 小船原点在船身中间吃水线，`.set({x,y,rot,s})`。建场时 `boat.seat(kid, i, n, s)`
  将角色放到第 i 个座位（从 0 开始），孩子随船移动，腰以下被船沿遮挡。坐下后 `kid.set` 的 x/y 是船内坐标。
  三人建议 w≈800–850、s≈0.8–0.9；两人 w≈560。
  - 建场时入座。每帧更新船之后，传入两拍一个周期的相位：

    ```js
    const river = K.water(1030, "#48b6ff");
    const boat = K.boat(510, 1290, 560, "#d79b58");
    const kid = boat.seat(K.actor("mia"), 0, 1, 0.86);
    const near = river.foreground(1360);
    boat.floatOn(near, 1 / 3);
    return (t) => {
      near.set({ t, speed: 1, amp: 4 });
      boat.set({ x: 510 + 6 * t, rot: 2 * Math.sin(t * 2) });
      const phase = (Math.max(0, K.beatIndex(t)) + K.beatPhase(t)) / 2;
      kid.paddle(phase, "R", { dir: 1, outboard: true }).sing(t).autoBlink(t);
    };
    ```
  - `"L"` / `"R"` 选择哪一侧的手握桨杆，另一只手握顶端。`dir: 1` 时船向右、桨叶向左拉水，`dir: -1` 时反向。循环依次经过入水、拉水、出水和回桨。多人用同一相位同步划桨，也可给相位加偏移。
  - `opts.amt` 缩放动作幅度。未接前景水面时，`opts.waterY` 设置桨的水线偏移，默认是船原点下方 65。旧场景仍可用 `hold(K.paddle(), ...)` 加 `pose("row", ...)`。
  - `opts.outboard: true` 启用侧身划桨，将两个握点移到 `L` 或 `R` 身侧。建议让两侧留出划桨空间，并配合 `boat.floatOn(near)` 使用。
- `K.paddle(len, color)` 可供旧式持物脚本使用。`K.prop()` 返回 `{g}`，可用 `K.el(tag, attrs, prop.g)` 画入道具后交给 `kid.hold`，
  或把 `prop.g` 放进舞台图层。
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
