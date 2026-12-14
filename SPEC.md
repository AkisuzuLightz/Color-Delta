# ColorDelta · 技术规格与交接文档（SPEC）

> 最后更新：2026-12-13　对应版本：**v0.9.6**　稳定留档：**v0.1.0**  
> 一句话：Illustrator 里取两个对象的色差 Δ，再把这个 Δ 原样叠加到其它对象上（填充 / 描边）。



---

## 1. 交付物清单

**根目录（工作副本，永远是最新）**

| 文件 | 版本 | 说明 |
| --- | --- | --- |
| `Color Delta.jsx` | **0.9.6** | 当前版本，装到 AI 的就是它 |
| `README.md` | 0.9.6 | 用户文档：概念、三步上手、区域说明、场景、限制、安装、错误码、FAQ |
| `CHANGELOG.md` | 0.9.6 | 版本历史：`dev-1.x` 开发版在前，其后 `0.1.0 → 0.9.6` 升序 |
| `SPEC.md` | 0.9.6 | 本文档（技术规格 / 交接） |

**历史版本（`versions/<版本号>/`）**

| 目录 | 内含 | 说明 |
| --- | --- | --- |
| `versions/0.1.0/` | `ColorDelta.jsx` | 早期稳定版，等同内部迭代 v1.4：取样、三模型 Δ、通道勾选、复制、交换、专色三档（无展开、无范围筛选、无诊断） |
| `versions/0.2.0/` | jsx + 说明 + SPEC | 代码整理、文档重写 |
| `versions/0.3.0/` | jsx + 说明 + SPEC | 按钮去掉 Δ，定为稳定版 |
| `versions/0.3.5/` | jsx + 说明 + SPEC | 状态条同高、取样颜色纳入持久化 |
| `versions/0.5.3/` | jsx + 说明 + SPEC | 旧三件套命名（`ColorDelta.jsx` / `使用说明.html` / `SPEC.md`） |
| `versions/0.7.0/` | jsx + README + SPEC + CHANGELOG | 取样贴合高度、色块 45、交换 ⇅、模式 RGB→HSB→CMYK |

每个版本文件夹里的文件都**与当版根目录同名**；版本号由文件夹承担，文件内部的 `VERSION` 与文件夹一致，可互相校验。早期版本（≤0.5.3）用旧三件套名（`ColorDelta.jsx` / `使用说明.html` / `SPEC.md`），0.6 起文档改为 `README.md` + `CHANGELOG.md`。
中间版本（0.2.1~0.3.4、0.3.6~0.5.2、0.6.x）未单独留档，改动内容见 `CHANGELOG.md` 与 §9 踩坑记录（每条都有真因与结论）。

开发期的 `v1.0~v1.18`（`dev-` 前缀）未单独保留，`versions/0.1.0/` 是唯一对应 v1.4 的快照；要追溯 1.5~1.18 的具体改法，看 `CHANGELOG.md` 与 §9（每条都写了真因与结论）。

**版本策略**：`0.x` 阶段对外用 0.1.0 / 0.2.x；内部迭代号（1.0~1.18）只在开发期用于给自己定位回归点，不进对外文档。

### 1.1 存档工作流（重要）

> **用户说「存档」时，一律指：把当前版本的文件复制一份到 `versions/<版本号>/`。** 这是既定工作流的一部分。

- 存档内容 = 当版的交付物（现为 `Color Delta.jsx` / `README.md` / `SPEC.md` / `CHANGELOG.md` 四件），**文件名与根目录同名**。
- 存档对象是**已定稿/已提交**的版本：若工作区还有未完成改动，必须从**已提交状态导出**（如 `git archive <commit> -- <files> | tar -x -C versions/<ver>`），**绝不能**把半成品复制进去。
- 版本号由文件夹承担；文件内部 `VERSION` 须与文件夹一致，可互相校验。
- `versions/` 已被 `.gitignore` 忽略——存档是**本地留档**，不进入 git 版本库。

---

## 2. 运行形态与技术选型

| 项    | 取值                                       | 原因                                                        |
| ---- | ---------------------------------------- | --------------------------------------------------------- |
| 脚本类型 | ExtendScript `.jsx`（**不是** UXP / CEP 插件） | 单文件即可运行；无需 manifest / 签名 / 账号；破解版同样可用                     |
| 语言基线 | **ES3**（ExtendScript 3）                  | `let`、箭头函数、`forEach`、`JSON`、`trim`、模板字符串**全部不可用**，会直接编译失败 |
| UI   | ScriptUI `palette` 浮动窗口（非模态）             | 需要“一边在画布选对象、一边点面板”，dialog 是模态的，不能用                        |
| 引擎   | `#targetengine "main"`                   | 让 `$.global.AIColorDelta` 常驻，面板关闭/重开仍复用同一套函数              |
| 编码   | **UTF-8 with BOM**                       | 否则中文在 Win 版 AI 里乱码；BOM 也在每次写入后必须校验（见 §9）                  |
| 适用   | AI CC 2019 ~ 2026（含 2026），Win / macOS    | 用到的 API 都是老 API，2026 未移除脚本菜单                              |

安装：`<AI安装目录>\Presets\zh_CN\脚本\`（Mac：`Presets.localized/zh_CN/脚本/`），或 `文件 > 脚本 > 其他脚本…`。

---

## 3. 架构（这是整个项目最关键的约束）

```
┌─────────────────────────────┐        BridgeTalk 消息（字符串）        ┌──────────────────────────────┐
│  ScriptUI palette（本文件）  │ ────────────────────────────────────▶ │  AI 主引擎（有文档权限）      │
│  · 只有 UI，没有文档访问权    │                                        │  $.global.AIColorDelta.*      │
│  · 状态：A / B / Δ / 快照    │ ◀──────────────────────────────────── │  · 读 selection、读写颜色     │
└─────────────────────────────┘   URI 编码的 key=value 串（\t 分隔）    └──────────────────────────────┘
                                                                                    │
                                                                                    ▼
                                                                          app.activeDocument DOM
```

### 3.1 为什么必须走 BridgeTalk

- ScriptUI `palette` 窗口**不能访问文档**。在任何按钮回调里读 `app.activeDocument` 会抛 `there is no document`，即使画布上明明选中了对象。
- 这是 Adobe 论坛 2010 / 2014 / 2021 反复出现、至今未修的限制；官方给的唯一解法就是 BridgeTalk（或改成 dialog，但 dialog 模态，无法边选边操作）。
- **别用「能列文档」探测可直连**：`app.documents.length >= 0` 只能证明能列文档，真正取 `doc.selection` 照样抛错（详见 §9.4-1）。

### 3.2 为什么每次操作后面板要重建

- 面板的更新代码跑在 **BridgeTalk 的回调**里，不在 AI 的 UI 事件流中。此时 `win.update()` 常被丢弃，界面要等窗口重新激活（点一下画布 / 切回 AI）才补画。
- 各种强刷手段（`layout+update`、`hide/show`、抖 1px、`$.sleep`、`app.redraw()` 等）实测**全部无效**，别再试（见 §9.4）。
- 唯一稳定有效：`win.removeAll()` → 重新 `buildContent()`（清空子控件、重建）。新控件必然被绘制。
- **安全边界**：在**按钮点击事件**里 `win.close()` 会直接崩 AI（在自己的事件里销毁宿主窗口）。所以：
  - 点击事件内 → 只做数据变更 + `refreshUI()`，随后用 `deferRebuild()` 借一次 BridgeTalk 往返，在**回调**里重建；
  - 异步回调内 → 可以 `rebuildPanel(true)`（先 `removeAll`，失败才 `close + buildUI`）。
- 代价：面板会闪一下；`snapshotUI()` / `restoreUI()` 负责还原窗口位置、模式、通道勾选、输入框数值、各开关。

---

## 4. 代码结构

单文件、IIFE 包裹，按编号分节：

| 节 | 内容      | 关键函数                                                                                                                                                                                                                                       |
| - | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 0 | 基础工具    | `clamp` `fm` `round1` `parseNum(s)` `parseNums(s,n)` `numsToStr` `wrap360` `wrap180` `pack` `parseParams`                                                                                                                                  |
| 1 | 色彩换算    | `rgb2hsb` `hsb2rgb` `rgb2hex` `rgb2lab`(→ICC/回退) `lab2rgb`(→ICC/回退) `rgb2labFallback` `lab2rgbFallback` `cmyk2rgbFallback` `rgb2cmykFallback` `conv` `rgb2cmyk` `cmyk2rgb` `gray2rgb` |
| 2 | 读取颜色    | `readColor(col)` → `{ok,kind,nativeModel,assign,rgb,cmyk,hsb,isSpot,spotName,tint}`                                                                                                                                                        |
| 3 | DOM 读写  | `itemTypeName` `gatherPlugins` `expandPlugins` `typeSummary` `getColor` `setColor` `collectTargets` `describeItem` `candidateSlots` `sampleFrom`                                                                                           |
| 4 | 主引擎 API | `$.global.AIColorDelta.{ping,sample,apply}` + `mergeInfo` `buildColor` `computeTarget` `offsetSpotDefinition`                                                                                                                              |
| 5 | 通信      | `sendMain(code,onDone)` `parseResult(raw)`                                                                                                                                                                                                 |
| 6 | 面板状态    | `state{A,B,delta}` `recomputeDelta` `infoFrom` `busy/busyAt/busyLabel`                                                                                                                                                                     |
| 7 | UI      | `buildUI` `buildContent` `refreshUI` `setStatus` `snapshotUI` `restoreUI` `rebuildPanel` `deferRebuild` `paintSwatch` `makeSwatch` `makeSampleBlock` `makeInfoText` `makeStatusRow` `fieldLabels` `fieldDecimals` `colorText` `guard` `beginTask` |
| 8 | 动作      | `doSample` `doApply` `doSwap` `doCopy` `doCopySample` `setClipboard` `readDeltaFromUI` `maskStr`                                                                                                                                                          |
| 9 | 启动      | `buildUI()`，异常时 `alert` 版本与行号                                                                                                                                                                                                              |

**分节原则**：节 0~~4 是“主引擎侧”（可以脱离 UI 单测），节 5~~9 是“面板侧”。改算法只动 0~~4，改交互只动 7~~8。

---

## 5. 数据契约（改协议必须同步两侧）

### 5.1 面板 → 主引擎

```js
sendMain('AIColorDelta.apply("' + encodeURIComponent(params) + '")', callback)
// params 是 \t 分隔的 k=v 串：
mode=CMYK  d=0,10,-10,0  fill=1  stroke=0  spot=2  tp=111  ex=0  ch=1,1,1,0
```

| key             | 取值                     | 含义                                 |
| --------------- | ---------------------- | ---------------------------------- |
| `mode`          | `RGB` / `HSB` / `CMYK` / `LAB` | 用哪套通道描述 Δ                          |
| `d`             | 3 或 4 个数（可负、两位小数）      | 差值 Δ；未勾选的通道已被面板置 0，引擎还会按 `ch` 再清一次 |
| `fill` `stroke` | `0` / `1`              | 是否处理填充 / 描边                        |
| `spot`          | `0` / `1` / `2`        | 跳过专色 / 转印刷色（仅所选对象）/ 改专色色板（全文档）     |
| `tp`            | 三位 `0/1`               | 范围：路径、文本、编组内                       |
| `ex`            | `0` / `1`              | 是否先展开 `PluginItem`（复合形状）           |
| `ch`            | `1,1,1,0` 等            | 通道掩码（按 `mode` 取前 3 或 4 位）          |

`sample("A" | "B")`、`ping()` 不带参数。

`convertDelta`（模式换算，0.3.6）：

```
from=HSB  to=RGB  d=-5.65,0,0  rr=0,102,255  rc=100,60,0,0  ra=RGB
→ status=ok  d=0,24,0
```

以参考色（`rr` / `rc` / `ra`，优先目标色）为基准：先按 `from` 的 Δ 偏移，再换算到 `to` 空间取差。用于「切模式时保持同一个色差」。`from` / `to` 支持 `RGB` / `HSB` / `CMYK` / `LAB`。

### 5.2 主引擎 → 面板

统一由 `pack()` 拼成 `status\tk=v\tk=v` 再**整串** `encodeURIComponent`，面板 `parseResult` 解码后按 `\t` 切分：

```js
// apply 成功
status=ok  fill=3  stroke=0  spot=0  spotConv=0  spotRef=0  spotDef=0
spotNames=PANTONE+123+C  types=PathItem、TextFrame×2  dbg=...  plugin=1  expFound=1  expDone=1
unsupported=0  fail=0
// 失败
status=err  msg=画布上没有选中要改色的对象
```

`sample` 成功返回 `status=ok`、`sel=N`，以及 `A` / `B` 前缀的一组：

`Argb=255,204,0` `Acmyk=0,20,100,0` `Ahsb=48.0,100.0,100.0` `Alab=53.6,0.0,-0.0` `Aslot=fill` `Aspot=0/1` `AspotName=` `Atint=100` `Adesc=矩形`。

> 注意：`status` 本身**不带 `=`**，所以 `parseResult` 把它当第 0 段；其余键值必须含 `=`。

### 5.3 颜色写入模型（`assign`）

对象写回时用哪种模型，由**颜色对象自身**决定，与文档模式无关：

1. 原生 `CMYKColor` → 写 CMYK；
2. 原生 `RGBColor` → 写 RGB；
3. 灰度 / LAB / 专色定义 → 回落到文档模式（`docIsCMYK()`）。

这条规则保证 CMYK 稿里不会突然出现 RGB 色块。**注意**：`LAB` 只是「描述 Δ 的通道空间」，不是写入模型——在 Lab 模式应用时仍换算回 rgb，再按上面 `assign` 决定写 CMYK 还是 RGB（原生 LAB 稿对象也按文档模式写，见第 3 条）。

---

## 6. 算法规格

### 6.1 差值与应用（0.3.6 起：Δ 独立于取样）

```
Δ = B − A（逐通道，只在点「计算」时产生）
新色 = 原色 + Δ（逐通道，clamp 到值域）
```

- **取样不改 Δ**：`doSample` / `doSwap` 只更新 A/B 与色块，绝不碰输入框。
- **计算**（`btnRecalc` → `deltaOf(mode)`）是唯一的自动来源；其余都靠手输。
- **切模式**按「框内数值」换算（`AICD.convertDelta`），不回头用 A/B 重算；参考色优先目标色，其次源色，都没有用中性灰。这样手改过的差值切模式后仍然保留其"物理含义"。**（0.9.0）**状态条悬停详情里的「参考色：RGB …」**只在换算涉及 CMYK 时**显示——RGB↔HSB 等是确定性公式、无需参考色，其它场景不提示。
- **每模式缓存（0.4.1 / 0.8.0）**：`deltaCache = { HSB, RGB, CMYK, LAB }` 各存一份精确差值。`计算` 时用 `deltaOf()` 把各模式一次算全并缓存；切模式时**先查缓存**，命中就直接取回，不再反算。原因：输入框按显示位数取整（RGB 0 位、其它 1 位），HSB→RGB→HSB 往返必然漂移，再点「计算」就会“变了”。手改任一输入框（`onChange` → `fieldEdited`）即清空缓存，之后切换走真实换算。换算成功时缓存两端的值（`keepCacheFor` 把其它模式置空）。
- **持久化**的是框内数值（`prefs.d`），启动原样回填。

- HSB 的色相差走最短路径：`wrap180(B.h − A.h)`，范围 ±180°。
- 通道掩码在引擎里二次生效：`if (!mask[i]) delta[i] = 0;`（面板已置 0，这里是防手改参数串）。
- 值域：RGB 0~~255、HSB 的 S/B 与 CMYK 0~~100、**Lab 的 L 0~~100、a/b −128~~127**（a/b 可为负，Δ 也按线性加减）。
- **Lab 的 ΔE（0.8.1 / 0.9.1）**：Lab 通道第二行显示 `ΔE = √(ΔL² + Δa² + Δb²)`（标量、无方向），取当前三个输入框的数值即时计算（`updateDeltaE()`，计算/手改/切换后刷新）。ΔE **不参与偏移**（`maskStr`/`apply` 只取 L/a/b 三位）。**0.9.1 起取消 ΔE 勾选框**——ΔE 仅显示，且「复制」时会自动一并输出；因此**通道勾选框从此只影响「应用」**。ΔE 值用**不可编辑文本框**显示（`makeInfoText` 同款：multiline+readonly+borderless，和「色彩说明」一致）。

### 6.2 换算路径（精度取舍）

| 场景                   | 路径                                      | 结果                      |
| -------------------- | --------------------------------------- | ----------------------- |
| CMYK 文档 + CMYK 差值    | 原值相加减，零换算                               | 最准                      |
| RGB ↔ HSB            | 自带公式（`rgb2hsb` / `hsb2rgb`）             | 数学无损（2 万次随机往返，最大通道误差 0） |
| RGB ↔ CMYK、LAB → RGB | `app.convertSampleColor(...)`（跟随文档 ICC） | 与拾色器一致；取不到时退回简化公式       |
| RGB ↔ Lab（0.8.0 / 0.9.3） | **优先 `app.convertSampleColor(...)`（LAB，跟随文档 ICC）；取不到再回退自写公式** `rgb2labFallback`/`lab2rgbFallback`（sRGB↔XYZ↔Lab、D65） | ICC 路径更准；回退路径往返误差 ≤2/255。Lab 仍受目标色域裁剪 |
| 灰度                   | `gray2rgb`：`255 × (1 − gray/100)`       | —                       |

`conv()` 返回 `null` 表示引擎不可用（未取到数组 / 抛异常），调用方自动走 fallback。

### 6.3 专色三档（`spot`）

| 值 | 行为                                                                    | 影响范围             |
| - | --------------------------------------------------------------------- | ---------------- |
| 0 | 完全不碰，计入 `spot`                                                        | —                |
| 1 | 把对象的 `SpotColor` 换成数值色（按 `assign`），计入 `spotConv`                      | 仅所选对象；色板不变       |
| 2 | 改 `spot.color`（色板定义），按 `spot.name` 去重，只改一次，计入 `spotDef` + `spotNames` | **全文档**，含淡印、渐变节点 |

淡印（tint）在 `readColor` 里按 `tint/100` 折算到 rgb / cmyk 分量。

### 6.4 对象收集与筛选（`collectTargets`）

- `GroupItem` → 仅当 `f.group` 时递归 `pageItems`；
- `TextFrame` / `TextPath` → 仅当 `f.text`；
- `PathItem` / `CompoundPathItem` → 仅当 `f.path`；
- 其它类型直接跳过（`PluginItem` 会先走展开，然后才可能变成可处理对象）；
- 跳过 `locked` / `hidden`；
- 按 `uuid` 去重（展开后“组”与“组内新对象”可能重复，去重可避免 Δ 被应用两次）。

> 设计判断：`tp` 是“处理哪些类型”，`f.group` 是“要不要钻进去”。钻进去之后组内对象**仍受类型开关约束**（关掉“路径”就等于不处理任何路径，包括组内的）。

### 6.5 复合形状（`PluginItem`）

- 复合形状在 DOM 里是 `PluginItem`，**没有 `fillColor`，子路径不可枚举**，脚本无法直接改色。
- 唯一办法：选中它们 → `app.executeMenuCommand("expandStyle")`（等价「对象 > 扩展」）→ 变成可处理的 `CompoundPathItem` / `GroupItem`。
- 实现要点：
  1. `gatherPlugins()` **递归**钻编组找 `PluginItem`（且受 `f.group` 约束：不勾“编组内”就不动组里的东西，因为展开不可逆）；
  2. 逐个 `selected = true` 后执行一次命令；
  3. `expFound` = 找到的个数，`expDone` = 展开后减少的个数；`expFound > 0 && expDone == 0` 时面板明确提示“扩展没生效”；
  4. 展开后重建选区（保留原本未展开的对象），再继续正常偏移。
- 用户须知：展开**不可逆**，会丢掉实时形状属性，所以默认关闭。

### 6.6 复合路径写入

`CompoundPathItem` 单独处理：写父对象 → 置 `filled/stroked = true` → 再逐个写 `pathItems[i]`。  
必要时读颜色也回落到 `pathItems[0]`（有些复合路径的颜色挂在子路径上、父对象是 `NoColor`）。

### 6.7 文本取色 / 写色（多路径兜底）

```
TextFrame / TextPath:
  读：textRange.characterAttributes.fillColor
    → textRange.fillColor
    → characters[0].fillColor
  写：textRange.characterAttributes（失败再退 textRange）
```

早期版本只走第一条，`fillColor` 属性一抛异常就整条失败，导致“组里只有文本时整组取不到色”。

---

## 7. UI 规格

### 7.1 结构与默认值

```
[取样]   ┌ 源色彩 ───────────────────────────────┐   ← 带边框 panel，标题=源色彩
         │ [色块]   HEX/RGB/HSB/CMYK/Lab  [复制]  │
         │ [取样]                                  │
         └─────────────────────────────────────────┘
                              ⇅ 交换        ← 单独一行居中
         ┌ 目标色彩 ─────────────────────────────┐
         │ [色块]   数值框  [复制]                │
         │ [取样]                                  │
         └─────────────────────────────────────────┘

[差值]   ┌ 模式 ──────────┐  ┌ 通道 ──────────┐   ← 两框左右并排、等宽、各四行
         │ ○ RGB           │  │ ☑ L [ 0 ]       │     CMYK：C/M/Y/K 四行
         │ ○ HSB           │  │ ☑ a [ 0 ]       │     RGB · HSB：三通道 + 空行
         │ ○ CMYK ⓘ        │  │ ☑ b [ 0 ]       │     Lab：L/a/b + ΔE（不可编辑文本框）
         │ ○ Lab ⓘ         │  │   ΔE [ 0.00 ]   │
         └─────────────────┘  └─────────────────┘   ⓘ 悬停：CMYK 色域比 RGB/Lab 窄，换算/写入会压缩超色域色
         计算(135,与交换同宽) ……… 复制(45,靠右)

[应用]                  外观：☑填充 ☑描边
                         对象：☑路径 ☑文本 ☑编组内
                         高级：☐ 展开复合形状后处理
                         专色：[跳过 / 转印刷色（仅所选对象）/ 偏移专色本身（全文档）]
                         应用(135,与交换同宽) ……… 重置(45,靠右)

（状态条：一行「ⓘ」图标 + 只读文本，位于窗口最底部、**横向撑满整窗宽**（`STATUS_W = CONTENT_W + 2*PANEL_MARGIN = 352`）；详情在悬停提示里）
```

**取样区布局（0.6.0 / 0.7.0 / 0.8.0）**：源 / 目标**上下堆叠**，每块是一个**带边框的 `panel`**（`makeSampleBlock()` 生成，`SAMPLE_MARGIN=6` 内边距，**panel 标题即「源色彩」/「目标色彩」**），内部一行：`[左列: 色块 + 「取样」按钮 | 右列: 数值框 + 复制按钮]`，`body.alignChildren=["left","center"]` 两列等高垂直居中。色块**槽位 45×45**、**可见色块缩到 30×30**（`SWATCH_VIS=30`，在槽位里居中、四周 7.5，中心点不变）；数值框宽 `INFO_TXT_W = CONTENT_W − 2*SAMPLE_MARGIN − SW_W − 8 − COPY_W − 4 = 218`、高 `COLOR_BOX_H = COLOR_LINE_H(15) × COLOR_LINES(5) = 75`（**贴合高度法**：高恰为 5 行，文字即垂直居中）；复制按钮宽 `COPY_W=SW_W=45`，在文本框右侧**垂直居中**。左列「色块槽位 45 + 间距 4 + 取样按钮 26 = 75」与数值框等高。两块之间居中一行「⇅ 交换」。引用 `swA/teA`（B 同）在 `buildContent()` 内绑定。

**状态条与模式/通道框（0.8.3 / 0.8.5 / 0.8.8）**：状态条左侧标签用 **`ⓘ`**（宽 18；`makeStatusRow`）。「模式」「通道」各是一个**带边框 `panel`**，**左右并排**（`rowTwin` 行容器，等宽各半 `BOX_W=(CONTENT_W−8)/2=162`）。两框用 `fixBoxWidth()` **只锁宽度**（`min=[w,0]`、`max=[w,10000]`）；随后 `alignModeToChannel()` 在**布局完成后测量通道框实际高度**（`chBox.size[1]`），把**模式框主动拉到与通道框等高**（通道因含文本框通常更高）——这样宽度锁死、高度以通道为准，两框**严格等高对齐**且不浪费高度。模式框 4 个单选竖排（行高 20、**CMYK 与 Lab 后各跟一个 `ⓘ`**：CMYK 提示色域比 RGB/Lab 窄、换算压缩超色域色；Lab 提示色域远大于设备、写回有裁剪且换算往返有误差）；通道框 **固定四行**（`buildChannelUI` 用 `ROWS=4`）：CMYK 为 C/M/Y/K，RGB·HSB 为三通道 + 空行占位，Lab 为 L/a/b + ΔE（ΔE 用 `makeInfoText` 不可编辑文本框，与「色彩说明」同款）。

默认：模式 = 文档模式（RGB 文档用 RGB，CMYK 文档用 CMYK；LAB 不参与默认探测）；通道全勾；外观（填充+描边）全勾；对象全勾；展开关闭；专色跳过。

**命名约定（0.2.1 起）**：面板标题只用「取样 / 差值 / 应用」，不带序号、不带副标题；面板内**不放提示行**，所有引导集中在状态条（打开时 ①②③，每次操作后给下一步）。对外一律称「源色彩 / 目标色彩」，内部变量仍是 `state.A` / `state.B`（A = 源，B = 目标）。

**0.2.2 起 / 0.9.1 改**：差值面板不再输出三行 Δ 汇总（`lblD1` / `lblD2` 已删），要看数值用「复制」。**0.9.1 起「复制」一次性输出所有模式**（RGB / HSB / CMYK / Lab）的当前差值 + ΔE（多行，类似色彩说明的复制），**与勾选无关**；勾选框从此**只影响「应用」**（`doCopy` 用 `localConvertDelta` 把当前模式差值换算到各模式，当前模式行取框内原值）。

### 7.2 通道区与“模式”的唯一真相（重要）

**三条禁令**（都是在 AI 的 ScriptUI 里踩过的坑）：

1. **不要**用「建两套控件 + `visible` 切换」——隐藏的容器仍占位，CMYK 下会多出一行空白（0.2.2）。
2. **不要**依赖 `group.removeAll()`——`Group.removeAll()` 在 AI 里不可靠（`Window.removeAll()` 才可靠），控件只增不减（0.2.3）。
3. **绝不从单选控件回读模式**——`radiobutton` 组在 AI 里可能同时把多个 `value` 留在 `true`（点一个不一定清掉别的），从控件推导模式会得到“旧模式”，表现为「切到 CMYK 毫无反应」「换算后数字不变」（0.3.6 → 0.3.7 的 bug）。

正确的结构：

- **`curMode` 是模式的唯一真相**。`mode()` 直接 `return curMode`；`syncRadios(m)` 先写 `curMode = m`，再把三个单选**全部显式赋值**（这一步顺便把脏掉的单选组清干净）。控件只用于显示，不参与判断。
- **`layoutMode()` = `builtChMode || curMode`**：当前通道控件是按哪个模式建出来的。`readDeltaFromUI()` / `fillDeltaFields()` / `fieldLabels()` / `fieldDecimals()` 一律用它，保证“读的格子”和“算的模式”是同一套。
- **能不动布局就别重建**：
  - `交换`：改数据 + `refreshUI()` + `setStatus()`，**随后 `deferRebuild()` 延迟重建一次**（0.9.2 起恢复；原因见下）。**注意**：色块是自绘 `panel`，只有触发重绘（重建/`onDraw`）才会显示新颜色；0.3.11 曾为“少闪一次”去掉这里的重建，导致**交换后预览色块不更新**（从 0.3.11 起存在的 bug），0.9.2 恢复 `deferRebuild` 修复。
  - `应用`：色块 / 数值 / 勾选都不变，只有状态条要变 → `refreshStatusOnly()`：`win.remove(teStatus)` 后重新 `add`（它本来就是最后一个子控件，位置不变），失败才退回整块重建（0.5.1）。
  - `取样`：颜色与文字都变，整块重建；切模式：控件结构变，整块重建。
- **切换模式 = 整面板重建**。`pickMode(m)`：
  1. `from = layoutMode()`（换算起点是**当前输入框所属的模式**，不是点击后的新值）；
  2. 读框内数值、取参考色（目标色优先）；
  3. 借一次 BridgeTalk 往返算 `convertDelta(from → m)`，结果存 `pendingDelta`；
  4. 回调里 `rebuildPanel(true)`，`restoreUI()` 末尾用 `pendingDelta` 覆盖输入框；
  5. 回调里再补一次 `savePrefs()`（点击瞬间存的仍是旧模式旧值）；
  6. 回调里若 `builtChMode !== m`，自动补一次重建（最多一次）。
- 换算失败**也要切过去**：`pendingDelta = 原数值`，状态条写「换算失败，保留原数值」，悬停给出原因——绝不把面板卡在旧模式。
- `chBox` 每次 `buildContent()` 新建（旧窗口已被 `win.removeAll()` 清空），`buildChannelUI()` 只往空容器里建：RGB/HSB → 一行 3 个；CMYK → 两行（2+2）。容器固定高 48px，切模式窗口不跳。
- 读取一律走 `activeChk()` / `activeFlds()`（返回 `curChk` / `curFlds`）；`maskStr()` 与 `readDeltaFromUI()` 以**控件实际个数**为准，不按模式推算。
- 勾选状态按模式分开存 `chkVal = { HSB:[3], RGB:[3], CMYK:[4] }`（RGB 的 B 与 CMYK 的 Y 不是同一个通道）。
- `win.onShow` 只在 `firstShow` 时套用 `pendingDelta`，否则 `buildUI` 兜底重建时的 show 会抢先把换算结果清掉，随后 `restoreUI` 又用旧值覆盖。
- 快照字段：`mode, chk{HSB,RGB,CMYK}, f[4], fill, stroke, spot, path, text, group, expand`。新增有状态控件两处都要加。

### 7.3 状态条规范（0.3.2 起：一行 + 悬停详情）

- **一行结论**：成功 `✔ 3 填充 / 0 描边`；忙碌 `⏳ 应用中…`；失败 `⚠ E02 · 画布上没有选中对象`。
- **详情走悬停**：`setStatus(msg, detail)` 把 `detail` 写进 `teStatus.helpTip`，重建后由 `restoreUI` 用 `lastDetail` 恢复。跳过项、诊断、类型、下一步提示、原始报错全在 detail 里。
- **统一入口**：只允许 `setStatus()` / `setError()`，不要直接写 `teStatus.text`，否则重建后无法恢复。
- 错误码表 `ERR_TEXT`（E01~E15）在代码里，与 `README.md` 的错误码章节一一对应；**新增错误码必须两处同步**。

| 代码 | 含义 | 触发点 |
| --- | --- | --- |
| E01 | 没有可用文档 | `ping` / `sample` / `apply` 取不到 doc |
| E02 | 画布上没有选中对象 | sample / apply 选区为空 |
| E03 | 该对象没有可读颜色 | `sampleFrom` 返回 null 或 !ok |
| E04 | 颜色类型不支持 | 取到渐变 / 图案 / 未知颜色 |
| E05 | 通道全被取消 | 面板 `maskStr` 全 0 |
| E06 | 填充与描边都未勾选 | 面板 / 引擎双重校验 |
| E07 | 专色处理失败 | `offsetSpotDefinition` 失败 |
| E08 | 部分对象写入失败 | `setColor` 返回 false（计数） |
| E09 | 操作未完成 | 引擎 try/catch 兜底 |
| E10 | 与 Illustrator 通信失败 | `sendMain` 的 onError / send 失败 |
| E11 | 脚本内部错误 | `guard()` 捕获，detail 带行号 |
| E12 | 系统剪贴板不可用 | `setClipboard` 返回 false |
| E13 | 模式切换未完成 | `builtChMode !== mode()` |
| E14 | 取样或差值不足 | 应用（未取源且差值全 0）/ 计算 / 交换 的前置校验 |
| E15 | 没有匹配到对象 | apply 后 fill+stroke+spotDef 全为 0 |

### 7.4 并发保护

`beginTask(label)`：4 秒内重复点击会被拒绝并提示（BridgeTalk 万一不返回，不会永久锁死按钮）；每个异步回调第一行 `busy = false`。  
所有按钮事件用 `guard(fn)` 包裹：内部异常转成 `⚠ E11`，detail 带行号，不静默消失。

### 7.5 设置持久化（单一存储：`colordelta.preferences`）

**唯一存储位置**：`app.preferences`，键名固定 **`colordelta.preferences`**（专用前缀，避免和其他脚本撞车）。
**不写磁盘副本**——不要额外生成 `*.prefs.txt`，用户明确要求只用这一个键。

**为什么写要走主引擎**：palette 上下文读不到 `app.preferences`（与读不到 `activeDocument` 同源）。所以：

- `savePrefs()`：先尝试 `app.preferences.setStringPreference(PREF_KEY, str)`（启动期等主引擎上下文可直接成功），随后**无条件**再 `sendQuiet('AIColorDelta.setPref("…")')` 让主引擎写一次同一个键。两次内容一致、幂等；面板里第一次通常不成立，第二次才是真正生效的。
- `AICD.setPref(encoded)`：主引擎侧直接 `app.preferences.setStringPreference(PREF_KEY, raw)`。
- `loadPrefs()`：启动时（主引擎上下文）`app.preferences.getStringPreference(PREF_KEY)` 读一次。

**触发写**：`计算`、通道勾选、填充/描边、范围、高级、专色下拉、差值输入框 `onChange`、快照（每次重建）、重置、模式切换回调。

**键值一览**

| 键 | 内容 | 变化来源 |
| --- | --- | --- |
| `mode` | HSB / RGB / CMYK / LAB | 切模式、重置 |
| `hsb` `rgb` `cmyk` | 各模式通道勾选位串（`101`） | 勾/取消通道 |
| `spot` | 0 跳过 / 1 转印刷色 / 2 改专色定义 | 专色下拉 |
| `fill` `stroke` | 填充、描边 | 勾选框 |
| `path` `text` `group` | 范围筛选 | 勾选框 |
| `expand` | 展开复合形状 | 勾选框 |
| `a` `b` | 源 / 目标色彩（三套数值、slot、专色标记/淡印、名称） | 取样、交换、重置 |
| `d` | 当前差值 4 个数值（计算或手输） | 计算、手输、切模式换算、重置 |

**写入时机（`savePrefs()`）**

| 触发 | 说明 |
| --- | --- |
| `计算` | 填完输入框后立即写 |
| 手改输入框 | `onChange` → `fieldEdited`（清缓存 + 写） |
| 切模式 | 换算 + 重建完成后写（此时 `mode` 与 `d` 都是新的）；缓存命中路径也在重建后写 |
| 取样 / 应用 | 回调里 `rebuildPanel()` → `snapshotUI()` 写一次 |
| 交换 | `doSwap()` 末尾写一次，并 `deferRebuild()` 延迟重建（0.9.2 起恢复，修复预览色块不刷新） |
| 勾选框 / 专色下拉 / 通道勾选 | 各自 `onClick` / `onChange` 直接写 |
| 重置 | `rebuildPanel` 末尾（`fullReset` 分支）写回默认值 |
| 重建兜底 | `deferRebuild()` 的消息体带一次 `AIColorDelta.setPref(...)` |

**读取时机**：仅启动一次（`loadPrefs()`，主引擎上下文）。之后不再读；面板重建时靠内存里的 `prefs` 与快照恢复，不回读偏好。

**键值**：`mode / hsb / rgb / cmyk / spot / fill / stroke / path / text / group / expand / a / b / d`；`a` / `b` 用 `r=…~c=…~h=…~s=…~p=…~n=…~t=…~d=…`（名称与描述 URI 编码，避免和顶层 `&` 冲突）。

**启动回填差值（0.3.9 的关键修复）**：`pendingDelta = parseNums(prefs.d, 4)` 后，在 `buildContent()` 里（`buildChannelUI()` 之后、且 `!isRebuilding`）直接 `fillDeltaFields()` 再清空。**不要依赖 `win.onShow`** —— palette 不保证派发它，那会导致“存了却没恢复”。重建路径仍由 `restoreUI()` 末尾套用 `pendingDelta`。

### 7.6 其他 UI 约定

**两列式表单（0.5.2 / 0.8.4）**：**应用**面板仍是左侧标签列 `LABEL_W=44`（「外观：」「对象：」「高级：」「专色：」）。**差值**面板的「模式」「通道」自 0.8.4 起改为两个**带边框竖排框**（不再用标签列），见本节前面的说明。

**按钮宽度（0.5.3 / 0.8.1 / 0.8.2）**：`CONTENT_W = 332`（面板内容宽，与 chBox / 状态条一致），`BTN_GAP = 10`，
`BTN_W = 135`（**中号**：交换 / 计算 / 应用），`SW_W = 45`（**小号**：取样 / 复制 / 重置）。
中号按钮固定 135（0.8.2 起），不再由 `CONTENT_W` 公式推导（原 `BTN_W2` 常量已移除）。
取样行 = 两块各 `SW_W(45) + 8 + INFO_TXT_W(218) + 4 + COPY_W(45) = 332`（含 panel 内边距），中间「⇅ 交换」居中。
差值行 = 计算(135) + 填充(`FILL_W`) + 复制(45)；应用行 = 应用(135) + 填充 + 重置(45)。
**复制 / 重置 靠最右**：行内用空 `statictext` 填充 `FILL_W = CONTENT_W − 135 − 45 − 2*BTN_GAP = 132`，把右侧小按钮顶到最右边。

**取样数值框**：固定五行，第一行 `HEX #RRGGBB`，其后 `RGB` / `HSB` / `CMYK` / `Lab`；宽 `INFO_TXT_W=218`、高 `COLOR_BOX_H = COLOR_LINE_H(15) × 5 = 75`（**贴合高度法**，文字在框内垂直居中，`makeInfoText(row, INFO_TXT_W, COLOR_BOX_H)`）。文本框用**等宽字体**（`ScriptUI.newFont("Courier New"...)`，失败忽略），`colorText()` 用 `padLeft/padRight` 把标签补到 5 列、各通道数值补到 `CW=5` 列右对齐，使各模式数值竖向对齐（类似制表符）。HEX 由 `rgb2hex()`（大写）；Lab 由 `rgb2lab()`（0.9.3 起优先走 `app.convertSampleColor` 的 LAB/ICC，取不到回退自写公式）。标题来自 panel 自身。右侧「复制」按钮（宽 = `SW_W`=45）复制**数值框全部内容**（读 `teA/teB.text` → `setClipboard`，失败回退状态条，`doCopySample`）。
**色板色不显示色名**（0.4.2）：专色只写「（专色）」或「（专色 50%）」，不再带 PANTONE 名。

- 所有按钮高 `BTN_H = 26`。取样/复制/重置 = 小号 `SW_W=45`；交换/计算/应用 = 中号 `BTN_W=135`。
- **应用不再是默认按钮**（0.3.6 起去掉 `defaultElement`），回车不会触发改色。
- 「重置」必须二次确认：优先自建 `Window("dialog")`，失败退回 `confirm()`；取消时状态条给「已取消重置」。
- 通道容器 `chBox` 固定两行高度（48px），RGB/HSB 时留白，保证切模式窗口不跳。
- 面板内不放提示行，所有引导在状态条（悬停）里。

---

## 8. 已知限制（不改代码就别承诺）

| 限制                                     | 原因                                                   |
| -------------------------------------- | ---------------------------------------------------- |
| 实时效果（投影 / 羽化 / 圆角）读不到、改不了              | ExtendScript DOM 完全不暴露效果参数，只能先「扩展外观」                 |
| 符号实例 / 实时上色组 / 描摹对象 / 网格 / 图表 / 位图 不支持 | 无纯色填充可写；部分属于 `PluginItem`，可展开但会丢实时属性                 |
| 渐变 / 图案填充跳过                            | 只处理纯色；展开渐变成本高，未做                                     |
| 面板色块偏鲜                                 | ScriptUI 窗口不参与色彩管理（AI 自带取色器的小预览块同样如此）。**数值准，色块仅供参考** |
| 每次操作闪一下                                | 见 §3.2，是重建的代价                                        |
| 取样只取选区最上层                              | `document.selection` 是「前 → 后」排序，无点选先后信息              |
| 关闭面板后 A/B/Δ 丢失                         | 只存在面板内存；重开重新取样                                       |
| HSB 对纯黑（B=0）/ 纯灰（S=0）无意义               | HSB 模型本身的退化                                          |
| 撤销可能分多步                                | AI 对脚本动作的撤销分组不保证合并，连按 Ctrl+Z                         |
| 展开复合形状不可逆                              | 丢掉实时形状参数，故默认关闭并提示存盘                                  |

### 8.1 排查：「应用后什么都没改」

状态条按顺序给线索（用户向，代码里由 `apply` 的 `types` / `dbg` / `unsupported` / 诊断字段拼成）：

- `选中类型：SymbolItem、PluginItem` —— 选区里只有脚本改不了的类型（对应 `E03`/`E15`）；
- `有 N 个复合形状（PluginItem）未处理` —— 提示去勾「展开复合形状后处理」；
- `找到 N 个 PluginItem，但「对象 > 扩展」没生效` —— `expFound>0 && expDone==0`，手动执行一次「对象 > 扩展」后不勾展开直接应用；
- `诊断：CompoundPathItem/fill:渐变` —— 逐项说明跳过原因是「读不到颜色 / 无颜色 / 渐变 / 图案 / 写入失败」中的哪一种；
- 其余常见原因：差值全 0 / 通道全取消（`E05`）、填充与描边都没勾（`E06`）、「对象」里对应类型没勾（`E15`）。

---

## 9. 开发经验 / 踩坑记录（按真因归类）


### 9.1 ExtendScript 语言层

| 现象                | 真因                                                           | 结论                                                                 |
| ----------------- | ------------------------------------------------------------ | ------------------------------------------------------------------ |
| 脚本一运行就报语法错，行号指向属性 | `native` 是 ES3 的**未来保留字**，用作属性名（`native:` / `.native`）直接编译失败 | 改名（`nativeModel`）。同类保留字：`class int char static super let yield …`  |
| 报「非法保留字」 | 写了 `var short = ERR_TEXT[code] …` | `short` 也是 ES3 未来保留字。**Node 的 `--check` 不报这个**，必须用词表扫描（见 §10） |
| 莫名报错              | 用了 ES5+ 写法                                                   | 禁用 `let/const`、箭头函数、`forEach`、`JSON`、`trim`、模板字符串；只用 `var` + `for` |
| 中文全变乱码            | 无 BOM                                                        | 以 **UTF-8 with BOM** 保存；每次自动改写后都要重新校验前 3 字节 `ef bb bf`             |

### 9.2 面板 / 架构层

| 现象               | 误判             | 真因                                                                                 |
| ---------------- | -------------- | ---------------------------------------------------------------------------------- |
| 选中了对象却提示“没有选中对象” | 以为取样逻辑错        | palette 读 `app.activeDocument` 抛 `there is no document`，异常被 `try/catch` 吞掉 → 返回空选区 |
| 取样后界面不刷新，点画布才更新  | 以为缺 `update()` | 更新发生在 BridgeTalk 回调里，AI 把重绘推迟到窗口激活                                                 |
| 点「交换」直接崩溃        | 以为数据错          | 在按钮点击事件里 `win.close()`，AI 无法在自己的事件里销毁宿主窗口                                          |
| 交换后“没闪、也没变”      | 以为重建没触发        | 该路径上 `removeAll()` 抛错被静默忽略，`ok=false` 后什么都不做                                       |
| 交换后预览色块不更新（文字变了、色块没变） | 以为交换逻辑错 | 色块是**自绘 `panel`（onDraw）**，只有重建/真实绘制流程才重绘；0.3.11 为少闪去掉交换后的重建 → 自绘色块就不刷新了。**0.9.2 恢复 `deferRebuild()`** 修复（bug 存在于 0.3.11~0.9.1） |
| 想只重建色块           | —              | ScriptUI 只能 `add()` 追加到末尾，没有“插到第 N 位”，最小可行单位是整块内容区                                 |
| 设置（勾选/模式）不保存      | 以为 `app.preferences` 哪里都能读写 | 面板（palette）上下文连 `app` 都访问不到，写入必须 BridgeTalk 交主引擎（0.3.4）              |
| CMYK 通道上方多一行空白     | 以为间距设大了        | 两套控件用 `visible` 切换时，被隐藏的容器仍占位（0.2.2 改单容器）              |
| 每切一次模式，通道行数就变多    | 以为 `removeAll()` 生效 | **`Group.removeAll()` 在 AI 里不可靠**（`Window.removeAll()` 才可靠），控件只增不减；改为切模式时整面板重建（0.2.3）              |
| 切到 CMYK 毫无反应（其他模式正常）    | 以为是重建失败        | 单选组残留旧的 `true`，`mode()` 先命中 HSB/RGB → 重建又按旧模式建，看起来“没反应”。**永不从控件回读模式**（0.3.7） |
| 切模式后数字没变（应换算却没变）      | 以为换算公式恒等      | `from = mode()` 在点击时已是**新模式** → 等价于 `from === to`，换算是恒等。起点必须取 `builtChMode`（0.3.7） |
| 「计算」后差值没存住（重开归零）      | 以为是写偏好失败      | 面板里写偏好只能走 BridgeTalk（异步），关面板时消息可能未处理；改为**同步写磁盘副本**，启动在 `buildContent()` 里回填（0.3.8） |

### 9.3 DOM 层

| 现象            | 真因                                                                                    |
| ------------- | ------------------------------------------------------------------------------------- |
| 复合形状勾了“展开”仍不动 | 展开只扫了选区第一层，而复合形状在编组里；`plugs` 为空直接返回                                                   |
| 展开成功后仍改不了     | 展开结果 `PluginItem` 变 `CompoundPathItem`，但颜色挂在子路径上、父对象是 `NoColor`                       |
| 文本对象取不到色      | 只走 `textRange.characterAttributes.fillColor` 一条路，抛异常即整条失败                             |
| 组里有文本时整组取不到   | 同上，组递归到文本后失败                                                                          |
| 结构体里塞了没人读的字段  | `infoFrom` 曾同时写 `nativeModel` / `assign` / `kind`，面板侧一个都不读（0.2.0 已删；`assign` 仅主引擎内部用） |

### 9.4 走错又回退的路线（**别重走**）

1. **“直连优先”（v1.6）**：`app.documents.length` 可读 ≠ 可读写文档。已连根删除。
2. **窗口抖动 / hide-show 强刷（v1.7~v1.8）**：无位移、无间隔时被系统合并成一次空操作；加了 sleep 也不行。
3. **“预览压暗”补偿（v1.7）**：色块偏鲜是窗口不做色彩管理，压暗只是“故意不准”，已删，文档改为“看数值”。
4. **容差筛选（≤v1.3）**：与魔棒 / 「选择 > 相同」重复，且口径不一致，已删。
5. **“改为 B 的颜色”按钮**：整色替换用吸管更快，已删（引擎侧 absolute 分支随之移除）。
6. **“自动：选 2 个对象 → 下层 A / 上层 B”**：场景太少，已删。

---

## 10. 测试方法（无 AI 环境也能回归）

做法：把文件里 **节 0~4**（从 `var SPACE_GRAY` 到 `5. 面板 -> 主引擎 通信` 之前）切出来，用 `new Function(...)` 注入假 DOM 跑。

```js
const src = fs.readFileSync('ColorDelta.jsx', 'utf8').replace(/^\uFEFF/, '');
const code = src.substring(src.indexOf('var SPACE_GRAY'),
                           src.lastIndexOf('/* ====', src.indexOf('5. 面板 -> 主引擎 通信')));
const M = new Function('app','$','ImageColorSpace','ColorConvertPurpose','DocumentColorSpace',
                       'CMYKColor','RGBColor','console',
  code + '; return {AICD:AICD};')(
  fakeApp, {global:{}}, {GrayScale:1,RGB:2,CMYK:3,LAB:4}, {defaultpurpose:0},
  {CMYK:2,RGB:1}, function CMYKColor(){this.typename='CMYKColor';},
  function RGBColor(){this.typename='RGBColor';}, console);
M.AICD.apply(encodeURIComponent('mode=CMYK\td=0,5,0,0\tfill=1\tstroke=0\tspot=0\ttp=111\tex=0\tch=1,1,1,1'));
```

假 DOM 至少要提供：`app.{documents, activeDocument, redraw, executeMenuCommand}`、`doc.{name, documentColorSpace, selection}`、item 的 `{typename, uuid, locked, hidden, fillColor, strokeColor, parent, pageItems, pathItems, selected}`。  
**注意**：`Object.assign` 会触发 getter，模拟“属性一访问就抛异常”的文本对象时要用 `Object.defineProperty` 单独定义。

### 回归清单（v0.5.3 通过 18 项；v0.6.0 为纯 UI/文案改动，引擎侧核心用例复测仍全通过）

| #  | 用例                            | 期望                              |
| -- | ----------------------------- | ------------------------------- |
| 1  | CMYK 0/20/100/0 + Δ(0,10,−10) | 0/30/90/0，fill=1                |
| 2  | HSB ΔH=−5.65 作用于 CMYK 对象      | 仍为 CMYKColor，M 上升               |
| 3  | RGB 0/102/255 + Δ(10,−24,5)   | 10/78/255                       |
| 4  | 通道掩码 `0,1,1,0`                | 只有 M、Y 变                        |
| 5  | 专色 spot=0/1/2                 | 对象不变 / 转 CMYK 且色板不变 / 色板变且对象仍专色 |
| 6  | `tp=111/100/001/010/110`      | 3 / 1 / 0 / 1 / 2 个填充           |
| 7  | 组内 PluginItem + `ex=1`        | expFound=1、expDone=1、fill=1     |
| 8  | 同上但 `tp=110`（不勾编组内）           | `executeMenuCommand` 调用 0 次     |
| 9  | 复合路径（父 NoColor）               | fill=1，子路径被写入                   |
| 10 | 取样 A/B                        | 均取选区最上层；空选区返回 err               |
| 11 | 渐变填充                          | 跳过且 `unsupported=1`             |

---

## 11. 版本历史

已拆分到 **[`CHANGELOG.md`](CHANGELOG.md)**：按时间顺序，开发版 `dev-1.0 ~ dev-1.18` 在前（`dev-` 前缀表内部迭代号），其后对外版本 `0.1.0 → 0.9.6` 升序。各版本的踩坑真因见 §9。

---

## 12. 二次开发指引

### 12.1 新增一种筛选（例：透明度 / 混合模式）

1. `buildContent()` 里加控件；
2. `snapshotUI` / `restoreUI` 各加一个字段；
3. `doApply` 的 `params` 增加键（例如 `op=1`）；
4. 引擎 `AICD.apply` 里解析，并在 `collectTargets` 的过滤段判断（注意 `opacity` 在 `Transparency` 属性上，组对象需递归）。

### 12.2 新增一个色差模型（0.8.0 的 Lab 即按此落地）

1. 节 1 加换算函数（ES3 写法；Lab 用 `rgb2lab` / `lab2rgb`）；
2. `readColor` 补 `info.<新模型>`，`infoFrom` / `strToInfo` 也要能回填；
3. `mergeInfo` 加键、`infoFrom` 读回（Lab 键为 `lab`，`numsToStr(...,1)`）；
4. `deltaOf` 加分支（Lab：`B.lab − A.lab`）；
5. `fieldLabels` / `fieldDecimals` 跟着改（Lab → `["L","a","b",""]`，1 位小数，3 通道）；
6. `computeTarget` 加分支（Lab：L/a/b 各加 Δ、clamp 后 `lab2rgb`），写回仍遵循 `assign`；
7. **缓存与持久化**：`deltaCache` 加键（`计算` 时一并缓存）、`clearDeltaCache` / `keepCacheFor` 的 keys 加新键；`chkVal` / `prefs` 加该模式掩码、`loadPrefs` / `prefsString` 增对应键（Lab 为 `lab=位串`）、`loadPrefs` 的 mode 白名单加 `LAB`；`snapshotUI` 默认 chk、`doReset` 的 `chkVal` 复位都要补；
8. 面板加单选框（`rbLAB`）、`syncRadios` 显式赋值、`buildContent` 里 `onClick=pickMode("LAB")`；`AICD.convertDelta` 的 `from/to` 与 `ref` 加该空间（`ref.lab = rgb2lab(rr)`）。

### 12.3 换掉剪贴板实现

现在：Win 写临时 `.vbs` → 隐藏启动 PowerShell `Set-Clipboard`，成功后落 `.ok` 文件，脚本最多轮询 2.5 s；mac 用 `pbcopy`。  
若失败，`doCopy` 会把内容直接打到状态条。ExtendScript 本身没有文本剪贴板 API。

### 12.4 迁移到 UXP（如果将来要做可停靠面板）

- 色彩换算、Δ 语义、专色策略可原样保留；
- DOM 换成 UXP 的 `require("illustrator").app`，`convertSampleColor` 等 API 覆盖不全，需逐项验证；
- ScriptUI 的重绘 / BridgeTalk 全部不需要了（UXP 面板能直接访问文档），§3 的两大坑自然消失；
- 成本约为当前的 3~5 倍（manifest、调试工具、签名）。

### 12.5 改完必做

```bash
sed '/^#!/d; /^#target/d' ColorDelta.jsx > /tmp/c.js && node --check /tmp/c.js   # 语法
od -An -tx1 -N 4 ColorDelta.jsx                                                  # BOM = ef bb bf
```

**保留字检查**（Node 查不出来，必须单独扫）：

```js
const kw = new Set('abstract boolean byte char class const debugger double enum export extends final float goto implements import int interface long native package private protected public short static super synchronized throws transient volatile break case catch continue default delete do else finally for function if in instanceof new return switch this throw try typeof var void while with'.split(' '));
const re = /\bvar\s+([A-Za-z_$][\w$]*)|\bfunction\s+([A-Za-z_$][\w$]*)|\{?\s*([A-Za-z_$][\w$]*)\s*:|\.([A-Za-z_$][\w$]*)/g;
// 匹配到的组里有 kw 命中的，就是不能用：变量名 / 函数名 / 对象键 / 属性访问
```

再跑一遍 §10 的回归，最后在真机上确认：**取样立刻刷新** + **交换不崩** + **一个复合形状能改色**。

### 12.6 复制一份到 AI 脚本目录（便于真机测试）

改完代码、跑完 §12.5 检查后，把工作副本复制一份到 Illustrator 的脚本菜单目录，这样不必每次 `文件 > 脚本 > 其他脚本…` 找文件，直接在 `文件 > 脚本 > Color Delta` 就能打开测试。

- **Windows（已采用）**：目标 `C:\Program Files\Adobe\Adobe Illustrator 2026\Presets\zh_CN\脚本\Color Delta.jsx`
  （英文版为 `Presets\en_US\Scripts\`；版本号随安装的 AI 版本变化）。
- **macOS**：`/Applications/Adobe Illustrator 2026/Presets.localized/zh_CN/脚本/`。
- **权限**：`Program Files` 需要**管理员权限**写入。用提权方式复制（会弹一次 UAC），并核对哈希一致：

  ```powershell
  $src = (Resolve-Path "Color Delta.jsx").Path
  $dst = "C:\Program Files\Adobe\Adobe Illustrator 2026\Presets\zh_CN\脚本\Color Delta.jsx"
  Start-Process cmd.exe -ArgumentList ('/c copy /Y "' + $src + '" "' + $dst + '"') -Verb RunAs -Wait -WindowStyle Hidden
  (Get-FileHash $src).Hash -eq (Get-FileHash $dst).Hash   # 应为 True
  ```

- **注意**：这是**测试用副本**，源头仍以仓库根目录的 `Color Delta.jsx` 为准；每次改完都要重新复制，否则 AI 里跑的还是旧版。装好后可先看 `README.md` 的「安装与卸载」核对路径。
- 复制后请在 AI 里**重启该脚本**（关闭面板 → 文件 > 脚本 > Color Delta）再验证。

---

## 13. 交接 checklist

- [ ] 装到 `Presets\zh_CN\脚本\`，`文件 > 脚本` 能看到 ColorDelta
- [ ] 打开面板，状态条显示「已连接：xxx.ai（当前选中 N 个）」
- [ ] 取样 A、B 后色块与数值立即更新（不需要点画布）
- [ ] 「⇅ 交换」不崩溃，Δ 取反
- [ ] CMYK 文档 + CMYK 差值：数值精确相加
- [ ] 勾「编组内」→ 组内路径被处理；取消 → 整组跳过
- [ ] 复合形状：勾「展开」后能改色；不勾时状态条提示 PluginItem
- [ ] 「复制」粘到记事本，中文与 Δ 正常
- [ ] 连按 Ctrl+Z 能回到应用前

---

*本文档与代码同目录存放；改代码时请同步更新对应章节与 `CHANGELOG.md`。*
