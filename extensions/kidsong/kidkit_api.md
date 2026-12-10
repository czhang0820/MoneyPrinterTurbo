## 首选编排方式

先用 `K.actor("mei")` 创建位图角色，再在 `build(K)` 中登记动作和走位。引擎在每次调用 `update(t)` 之前按时间求值。返回函数适用于任意跳帧，里面可继续调用 `sing(t)`、`autoBlink(t)` 或 `set({opacity})`。小幅表情和镜头运动也放在返回函数中。旧的 `pose()`、关节角度 `set({armL, ...})`、`reach()` 和 `paddle()` 留给既有镜头与确有特定关节要求的镜头。

```js
export default function build(K) {
  K.sky();
  K.terrain([[0, 1430], [260, 1430], [750, 1350], [1080, 1350]]);
  const mei = K.actor("mei").set({ x: 235, s: 1.2 });
  mei.walkTo(755, null, 0.85, 4.55, { gait: "auto" });
  mei.act("wave", 4.98, 7.83);
  return (t) => mei.sing(t).autoBlink(t);
}
```

- `kid.act(name, t0, t1, opts)` 播放动作。时间为场景局部秒数。循环动作可指定 `rate`、`phase`，一次性动作随区间时间执行。默认混合约 0.24 秒，`mix` 可覆盖。用 `{layer:"upper"}` 把挥手或舞蹈上半身叠在步态上，用 `mirror:true` 换手。坐、躺、睡的结束姿势会保留到下一个动作。
- `kid.walkTo(x, y, t0, t1, opts)` 到达指定脚底位置。首段从构建期的角色位置起步，后段从上一站起步，也可用 `from:[x,y]` 指定。 `kid.path([[t,x,y], …], opts)` 通过多点。 `y:null` 取该 x 处的地面高度，显式 y 可指定屏幕纵深。 `gait` 支持 `auto`、`walk`、`run`、`skip`、`tiptoe`、`march`、`hold_hands_walk`。从当时朝向转向路线上，停下默认回正面，可用 `faceOnStop:false` 保持方向，或设置目标朝向。
- `kid.turn(face,t)` 在约 0.34 秒内转身。朝向可用 `front`、`three_quarter`、`three_quarter_left`、`right`、`left`、`back` 或角度（正值朝右）。相邻绘制角度的中点切换位图，并以轻微横向压缩表现转身。`kid.lookAt(x|actor,t0,t1)` 注视一个点或角色，移动中保留身体的步行朝向。
- `K.ground(y,color,layer)` 设置平地，`K.setGround(x => y)` 只设置高度，`K.terrain([[x,y], …], color, layer)` 同时绘制并设置地形。x 从小到大，重复 x 表示台阶。尺寸和地面在登记路径前设置。
- `kid.sitOn(chair|"ground",t0)`、`kid.standUp(t)`、`kid.lieDown(t0)`、`kid.wake(t)`。椅子用 `K.chair(x, seatY, scale)`，`seatY` 是座面高度。坐垫处先走到目标脚底高度，再用 `sitOn("ground", …)` 落座。`lieDown` 从髋部带动躯干，手先撑垫。`act("sleep",t0,t1)` 保持侧卧，`wake` 先抬上身，`standUp` 再收腿、屈膝和站起。四个方法都可以指定 `duration`。`lieDown` 可指定 `face`，默认 `right`。
- `K.holdHands(a,b,t0,t1)` 让双方转向并握手，同行牵手用 `{walk:true}` 保持各自步态。 `K.talk(a,b,t0,t1)` 登记互相注视的对话，嘴形仍由 `sing(t)` 驱动。牵手和递物前把两人摆在可够到的距离内。
- `K.place(prop,{x,y,s,layer})` 把道具放到指定坐标，气球等本来就悬浮的道具可以设置 `floating:true`。 `kid.pickUp(prop,t)` 在 t 时刻接管道具，`kid.give(prop,other,t)` 在该时刻交给另一个角色。画在 `K.prop().g` 上的道具原点应设在握点。
- `K.formation(kids,"line"|"circle",opts)` 登记队形。直线可用 `{path:[[t,x,y], …], spacing, gait}`，圆圈可用 `{x,y,radius,t0,t1,dir,gait,dance:"dance1"}`。可用 `phase`（周数）调整队形起始位置，`depthRatio` 控制纵向半径与横向半径的比值，默认 0.43。
- `boat.seat(kid,i,{at,count,scale,duration})` 从当前站位上船坐下，i 从 0 开始计数。两人同船时各指定一个座位。用 `boat.row(t0,t1,{sync:true,dir:1,period:1.46,speed:80})` 统一控制船头和双手划桨。错开回桨可指定 `sync:false,offset:0.16`，或给每个座位一个相位数组。水面用 `river.foreground(level,...)` 叠在船和桨的上方，再调用 `boat.floatOn(near)`，在返回函数里按 t 更新水面。数字第三参的旧写法 `boat.seat(kid,i,n,s)` 仍用于旧场景。`K.vehicle(x,y,{s,dir,color})` 创建小车，`vehicle.seat` 接受相同的乘车时间和座位参数，`vehicle.set({x,y})` 可按场景时间移动。
- 码头上船可在 `boat.seat` 里传 `stepDown:true`，让两脚先后从码头迈入船内，然后下降入座。`raise` 以船本地像素调高这个角色的座位。与 `boat.row(...,{canoe:true})` 一起使用时，`paddleSide:"near"` 把桨放在近舷外，`paddleSide:"far"` 把桨放在远舷后。两侧可以错半拍，保持同一前进方向。
- `K.checkFraming({minHeight:0.35})` 将位图角色构图预检提高到画面高度的 35%。确实需要按姿态豁免时可传 `ignore(t,actor)`，例如躺下或船舷遮住下身。计划出画的时段用 `allowExit(t,actor)`。

### 多人排演

`K.ring`、`K.row` 和 `K.seats` 的站位都用画布像素，`y` 表示脚下的舞台深度。每人沿用自己在 `set({s})` 中登记的倍率，深度只影响同一图层内的遮挡顺序。成人与儿童可用相同倍率保留身高差。

```js
const cast = [K.actor("mei"), K.actor("kai"), K.actor("nini"), K.actor("dad")];
const ring = K.ring(cast, { cx: K.W / 2, cy: K.H * .74, r: K.W * .19, holdHands: true });
ring.dance(.4, 3.6, { style: "circle_walk" })
    .dance(3.6, 4.8, { style: "sway" })
    .release(5);
const chairs = K.seats(2, { x: K.W * .72, y: K.H * .70 });
cast[3].walkTo(chairs[0].floorPoint.x, chairs[0].floorPoint.y, 5, 6.25, { stage: true });
cast[3].sitOn(chairs[0], 6.45);
cast[1].sitOn("ground", 5.6, { face: "three_quarter" });
```

- `K.ring(cast,{cx,cy,r,depthRatio,phase,start,holdHands})` 按输入顺序围圈，使用朝向圆心的斜侧和背面。需要走进场时，给 `start` 留出时间，入场路径走到 `ring.point(i)`，`faceOnStop` 用 `ring.face(i)`。`phase` 按周计，`depthRatio` 默认 0.56。`ring.point(i,t)` 和 `ring.face(i,t)` 可查询任意时刻；松手后角色留在最后站位，后续 `walkTo` 可直接从这里起步。
- `ring.dance(t0,t1,{style,turns,rate})` 可登记互不重叠的舞段。`circle_walk` 用侧步绕圆心走，默认转过一个人的位置，可用 `turns` 改变转角与方向。`sway` 原地左右摆动，`jump` 原地同步跳，`rate` 是每秒的循环数。三种舞步都保留相邻两只手的接触目标。`r` 是最小申请半径，编排会根据肩宽扩大太小的圈。圈太大时，预检会指出哪一对没有牵上。
- `K.row(cast,{x,y,spacing,layout,dir,face,start})` 以 `(x,y)` 为中心排开。`layout:"side_by_side"` 按输入顺序从左到右排；`layout:"line"` 让第一位处于 `dir` 指示的队伍前端，`dir` 用 `1` 或 `-1`。间距会给相邻角色的肩留余量，`row.walkTo(cx,cy,t0,t1)` 同时移动整队并保留相对站位。并排走可以沿深度移动，横向走可选单列队形。
- `K.chair(x,seatY,s,color,layer,face)` 画单把椅子，`K.seats(n,{x,y,spacing,s,color,layer,face})` 生成等高、朝向一致的一排椅子。单把默认朝右侧，成排默认朝右斜侧。可以传 `"left"`、`"right"`、`"three_quarter"` 或 `"three_quarter_left"`。
- `seat.floorPoint` 给出走近椅子的脚底目标，`seat.seatPoint` 是椅面内侧的座位中心。`kid.sitOn(seat,t)` 采用椅子的朝向，将臀部移到椅背附近，并根据椅面与地面的间距求出左右膝和鞋底的位置。布置椅子时按演员腿长调整 `s`，使椅面高度接近角色的膝高。
- `kid.sitOn("ground",t,{face,duration,pose})` 在脚底的地面高度落座。`pose` 默认是 `"sit"`，用双手撑坐。`"kneel"` 屈膝跪坐，可从站姿开始，也可以接在撑坐之后。两种都用 `kid.standUp(t,{duration})` 起身。旧调用 `kid.sitOn(null,t)` 和 `kid.sitOn()` 仍使用默认坐地动作。
- 婴儿用 `baby.playAt(x,y,t0,t1,{style:"crawl",to:[x2,y2]})` 爬到新位置，再用 `baby.playAt(x2,y2,t1,t2,{style:"clap"})` 坐地拍手。`style:"sit"` 可安排坐地休息。三个动作的 y 都是接地位置。返回函数中还能眨眼或对口型。
- 检查成圈、走位和落座时调用 `window.__kk.selfCheck(times)`。它会报告头部遮挡、过近的队形站位、脱开的相邻手、重复占椅和髋部离开椅面。角色走到圈外再坐下时，先调用 `ring.release(t)`。

### 动作名

| 用途 | 动作 |
| --- | --- |
| 站立与反应 | `idle`、`nod`、`shake`、`think`、`bow` |
| 步态与跳转 | `walk`、`run`、`skip`、`tiptoe`、`march`、`jump`、`spin` |
| 手势与舞蹈 | `wave`、`clap`、`point`、`cheer`、`dance1`、`dance2`、`dance3` |
| Head, Shoulders, Knees and Toes | `touch_head`、`touch_shoulders`、`touch_knees`、`touch_toes` |
| 坐躺 | `sit_ground`、`sit_chair`、`stand_up`、`lie_down`、`sleep`、`wake_up` |
| 日常 | `eat`、`drink`、`brush_teeth`、`wash_hands` |
| 运动与互动 | `swim`、`climb`、`ride`、`row`、`hug`、`hold_hands_walk`、`pick_up`、`give` |

实际走位用 `walkTo/path`，坐具与道具用上面的编排方法。有步态比例配置时按腿长计算步长、离地幅度和原地循环频率，指定路径时按路程推进。单独使用 `act("walk",…)` 会做原地步态，`act("row",…)` 演示划船姿态，船和桨由 `boat.row` 驱动。

### 多角度与专用部件

- 正面、右 3/4、右侧面、背面使用各自的位图。左 3/4 和左侧面使用镜像。按角色资产，3/4 和侧面可有独立发尾、站姿和坐姿裙片、膝部过渡、小腿袜筒或裤脚，以及可绕踝转动的鞋。运行时用 `footNear/footFar` 的踝点和 `soleAxis` 校准踩地与滚动，配合可选的 `shinOnly*`、`thighFlex*`。长裙用隐藏腿轴和露鞋做同一套足部求解，裙摆随步态小幅摆动。
- 正面大幅抬臂会选用 `upperL/R_raised`，摸头会选用 `handL/R_flat` 并用部件标定的接触点反解手腕。摸肩用展开的手掌覆盖袖肩，摸膝和脚趾在 3/4 视角下更清晰。
- `views.lie` 和 `views.sit_up` 来自专用侧卧和撑坐原画。运行时读取 `poseOnly`、头和上臂轴点、图层顺序和足跟标记。侧视撑坐稳定后用整图，斜侧撑坐合成撑坐身体和对应方向的头、发辫及表情图层。切换前按头、足跟和撑地手标记拟合骨架，切换期间每帧绘一层连续轮廓，内部颜色由当前主图层提供。屈膝和起身时，侧视与斜侧的腿片分别从接合点两端取不透明截面的颜色和轮廓。
- 缺视角时使用正面位图和正面投影的动作，同一动作名仍可用。缺专用睡姿、袖片、掌形或独立鞋时，使用原骨架分段俯仰、原上臂和手片或原鞋袜分件。无侧面资产的角色适合正面动作或以镜头切换表现转向。

预检会提示运动朝向、支撑脚打滑、悬空或陷地、跳跃弧线、队形和划桨方向、乘客站姿、道具悬空、互动朝向，以及拉伸与构图问题。四拍手势在保持区间需要双手各有一个接触测量，掌心或指尖到目标最多 15 个画布像素。侧面步态检查接触帧 5° 和经过帧 8° 的膝弯上限，并检查膝盖反折及两脚重叠。视角、裙摆、马尾、鞋等位图部件的可见副本数和透明度一并检测。编排中的全身旋转超过 25° 会触发检查，显式的游泳动作使用水平姿势。独木舟模式按整段划行检查吃水、桨的层级、桨叶入水及船的位移。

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
  - 用时间轴编排上船和划行时，可传 `boat.floatOn(near, draft, {speed, amp})`。编排在算座位、踏步和桨尖前按同一时刻更新水线，顺播和直接跳帧读到同样的水位。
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

### 位图批量收尾的兼容性

左侧仍以镜像为默认。有方向专用头片的角色会自动使用对应资产，例如 Nini 的薄荷发卡。启用了接触拟合的资产会读取臂长、腿长、鞋底和座面求解动作。场景继续使用 `act("touch_knees", …)`、`act("touch_toes", …)`、`sitOn(chair, …)` 以及原有步态调用。婴儿继续通过 `pose("sit" | "crawl" | "walk", …)` 选用正面坐姿与侧爬姿势；可用 `set({x,y})` 控制爬行位置。

### 位图角色步态与腿部渲染（M5）

`actor.path` 和 `actor.walkTo` 的 `gait` 支持 `walk`、`run`、`hold_hands_walk`、`tiptoe`、`march` 和 `skip`。`actor.act` 可在原地预演同一相位曲线。`walk` 的标称步幅为每周期 157/150 L、支撑占 62%、鞋底局部俯仰为 −9° 到 +20°。路径按距离计算相位，速度越快步频越高。按体型缩放后的抬脚高度还受角色的 `motion.gait.lift` 影响。用 `K.holdHands` 给两人登记牵手，再用 `gait: "hold_hands_walk"` 编排短步幅行走。

已标定的侧面或 3/4 位图保留鞋底锚点，依次从后跟切到全脚掌和鞋尖。比较同一步的滑移时使用同一支撑基准；正面和背面将矢状面屈膝投影为纵向缩短。无引导的旧调用仍可使用 `pose`、`paddle` 和原有的关节分件。

位图角色的 `actor.legFrame()` 返回当前场景坐标的腿部诊断。每只脚包含 `hip`、`joint`、`anklePoint`、`x/y`、`anchorX`、`stance`、`rollPoint` 及可用的步态角度和离地目标。应在 `renderAt(t)` 后读；专用姿势图完整接管时 `feet` 为空。

## 位图角色的肩肘与腿部

`actor.act("wave", start, end, { face, mirror, rate })` 在整个动作区间内计算抬手、挥动和放手。常规长度下，抬手和放手各约 0.30 秒，较短动作按区间缩放。肘先抬起，前臂稍后屈曲，`rate` 调整中段摆动频率。可使用正面、两侧 3/4、两侧侧面及背面，`mirror` 切换挥手侧。短动作建议留出约 1 秒。

`actor.act("reach", start, end, { face })` 单手伸向前方。`actor.act("raise", start, end, { face })` 双手抬过肩后放下。`clap`、`think`、牵手、握桨和撑坐仍使用各自的手部接触点。调试时可用 `actor.armFrame()` 读取当前画面的视角和左右肩、肘、腕 SVG 坐标。

位图上、下臂使用连续的二维画料网格。肩山、腋下和衣身侧缘按抬臂角更新，手掌和道具跟随腕部。腿部采用同一网格，在膝附近弯折，靴口和鞋底接触仍由 A2 标定控制。浏览器不可用 WebGL 时用 Canvas 逐三角采样同一网格。

### 场景路径的落脚深度

`actor.path(..., { footDepth })` 和 `actor.walkTo(..., { footDepth })` 可给两脚设置前后落脚差，单位是骨架像素，默认值为 0。左右脚各取一半，按角色缩放投影到画面，在步态进出时逐渐收放。`clearance` 继续用于摆动脚的抬脚高度。走跑、公园、家庭和全员合集按各自的冲突地点设置这个差值。

位图角色从修过所有权的分件读入布料和肤色。连续网格的接合区单独计算颜色和边缘覆盖，鞋口的补偿跟随踝角，鞋底接触点仍由步态解算。斜侧远臂平时位于衣身之后，摸头接触时可以前置。

### M8 动作贴图与验收

位图角色的袖山、腋下和衣身接缝继续跟随肩角，肘膝继续使用连续网格。抬臂使用按衣身、袖和头发归属修过的分件。大转踝时靴口补偿收向鞋帮内侧，鞋底接触、走跑速度、挥手节奏和坐姿调用沿用原接口。

`actor.armFrame()`、`actor.legFrame()` 可在 `renderAt(t)` 后定位肩肘、髋膝和鞋口。肩肘和腿部检查从透明轮廓检测离体小块和细颈悬片。红框是逐帧复核线索，最终结果由总表、逐人报告和场景预检共同记录。
