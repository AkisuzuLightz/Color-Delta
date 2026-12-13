# ColorDelta · 技术规格与交接文档（SPEC）

> 最后更新：2026-12-12　对应版本：**v0.3.5**　稳定留档：**v0.1.0**  
> 一句话：Illustrator 里取两个对象的色差 Δ，再把这个 Δ 原样叠加到其它对象上（填充 / 描边）。



---

## 1. 交付物清单

| 文件                             | 版本        | 状态       | 说明                                                       |
| ------------------------------ | --------- | -------- | -------------------------------------------------------- |
| `ColorDelta.jsx`               | **0.3.5** | 当前版本 | 全功能：取样 / 差值 / 通道 / 复制 / 交换 / 范围筛选 / 展开复合形状 / 专色三档 / 诊断   |
| `ColorDelta_v0.1.0_stable.jsx` | **0.1.0** | **稳定留档** | 代码等同内部迭代 v1.4。只有：取样、三模型 Δ、通道勾选、复制 Δ、交换、专色三档（无展开、无范围、无诊断） |
| `使用说明.html`                    | 0.3.5     | 用户文档     | 面向使用者，含面板线框图、四场景、限制、FAQ                                  |

开发期的 `ColorDelta_v1.0~v1.18_backup.jsx` 已清理，只保留 v0.1.0 这一个快照；需要追溯 1.5~1.18 的具体改法，看 §11 与 §9 的踩坑记录（每条都写了真因与结论，不必重走）。

**版本策略**：`0.x` 阶段对外用 0.1.0 / 0.2.x；内部迭代号（1.0~1.18）只在开发期用于给自己定位回归点，不进对外文档。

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
- **反面教训**：曾试过“直连优先”（v1.6）：用 `app.documents.length >= 0` 探测到“能列文档”就认为可直连，结果真正取 `doc.selection` 时照样抛错，且错误被吞成“没有选中对象”。**“能列文档” ≠ “能读写文档”**，不要再用这个探测。

### 3.2 为什么每次操作后面板要重建

- 面板的更新代码跑在 **BridgeTalk 的回调**里，不在 AI 的 UI 事件流中。此时 `win.update()` 常被丢弃，界面要等窗口重新激活（点一下画布 / 切回 AI）才补画。
- 实测无效的手段（**别再试**）：连续 `layout+update`、窗口 `hide/show`、`win.size` 抖 1px、`win.location` 位移 1px、`$.sleep` 后再 `update`、主引擎 `app.redraw()`。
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
| 1 | 色彩换算    | `rgb2hsb` `hsb2rgb` `cmyk2rgbFallback` `rgb2cmykFallback` `conv` `rgb2cmyk` `cmyk2rgb` `gray2rgb`                                                                                                                                          |
| 2 | 读取颜色    | `readColor(col)` → `{ok,kind,nativeModel,assign,rgb,cmyk,hsb,isSpot,spotName,tint}`                                                                                                                                                        |
| 3 | DOM 读写  | `itemTypeName` `gatherPlugins` `expandPlugins` `typeSummary` `getColor` `setColor` `collectTargets` `describeItem` `candidateSlots` `sampleFrom`                                                                                           |
| 4 | 主引擎 API | `$.global.AIColorDelta.{ping,sample,apply}` + `mergeInfo` `buildColor` `computeTarget` `offsetSpotDefinition`                                                                                                                              |
| 5 | 通信      | `sendMain(code,onDone)` `parseResult(raw)`                                                                                                                                                                                                 |
| 6 | 面板状态    | `state{A,B,delta}` `recomputeDelta` `infoFrom` `busy/busyAt/busyLabel`                                                                                                                                                                     |
| 7 | UI      | `buildUI` `buildContent` `refreshUI` `setStatus` `snapshotUI` `restoreUI` `rebuildPanel` `deferRebuild` `paintSwatch` `makeSwatch` `makeColorBlock` `makeInfoText` `fieldLabels` `fieldDecimals` `colorText` `p1Title` `guard` `beginTask` |
| 8 | 动作      | `doSample` `doApply` `doSwap` `doCopy` `setClipboard` `readDeltaFromUI` `maskStr`                                                                                                                                                          |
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
| `mode`          | `RGB` / `HSB` / `CMYK` | 用哪套通道描述 Δ                          |
| `d`             | 3 或 4 个数（可负、两位小数）      | 差值 Δ；未勾选的通道已被面板置 0，引擎还会按 `ch` 再清一次 |
| `fill` `stroke` | `0` / `1`              | 是否处理填充 / 描边                        |
| `spot`          | `0` / `1` / `2`        | 跳过专色 / 转印刷色（仅所选对象）/ 改专色色板（全文档）     |
| `tp`            | 三位 `0/1`               | 范围：路径、文本、编组内                       |
| `ex`            | `0` / `1`              | 是否先展开 `PluginItem`（复合形状）           |
| `ch`            | `1,1,1,0` 等            | 通道掩码（按 `mode` 取前 3 或 4 位）          |

|              |                       |
| ------------ | --------------------- |
| \`sample("A" | "B")`、`ping()\` 不带参数。 |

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

|                                                                                    |                                          |
| ---------------------------------------------------------------------------------- | ---------------------------------------- |
| `Argb=255,204,0` `Acmyk=0,20,100,0` `Ahsb=48.0,100.0,100.0` `Aslot=fill` \`Aspot=0 | 1` `AspotName=` `Atint=100` `Adesc=矩形\`。 |

> 注意：`status` 本身**不带 `=`**，所以 `parseResult` 把它当第 0 段；其余键值必须含 `=`。

### 5.3 颜色写入模型（`assign`）

对象写回时用哪种模型，由**颜色对象自身**决定，与文档模式无关：

1. 原生 `CMYKColor` → 写 CMYK；
2. 原生 `RGBColor` → 写 RGB；
3. 灰度 / LAB / 专色定义 → 回落到文档模式（`docIsCMYK()`）。

这条规则保证 CMYK 稿里不会突然出现 RGB 色块。

---

## 6. 算法规格

### 6.1 差值与应用

```
Δ = B − A（逐通道）
新色 = 原色 + Δ（逐通道，clamp 到值域）
```

- HSB 的色相差走最短路径：`wrap180(B.h − A.h)`，范围 ±180°。
- 通道掩码在引擎里二次生效：`if (!mask[i]) delta[i] = 0;`（面板已置 0，这里是防手改参数串）。
- RGB 值域 0~~255、HSB 的 S/B 与 CMYK 0~~100。

### 6.2 换算路径（精度取舍）

| 场景                   | 路径                                      | 结果                      |
| -------------------- | --------------------------------------- | ----------------------- |
| CMYK 文档 + CMYK 差值    | 原值相加减，零换算                               | 最准                      |
| RGB ↔ HSB            | 自带公式（`rgb2hsb` / `hsb2rgb`）             | 数学无损（2 万次随机往返，最大通道误差 0） |
| RGB ↔ CMYK、LAB → RGB | `app.convertSampleColor(...)`（跟随文档 ICC） | 与拾色器一致；取不到时退回简化公式       |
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
[取样]                  取样源色彩 / 取样目标色彩 / 交换      ← 三个按钮同一行
                        源色彩色块 + RGB/HSB/CMYK 文本
                        目标色彩色块 + RGB/HSB/CMYK 文本

[差值]                  ○HSB ○RGB ○CMYK                      ← 顺序固定 HSB→RGB→CMYK
                         [√]H[ 0 ] [√]S[ 0 ] [√]B[ 0 ]        ← RGB/HSB：3 个一行
                         [√]C[ 0 ] [√]M[ 0 ]                  ← CMYK：2 + 2 两行
                         [√]Y[ 0 ] [√]K[ 0 ]
                         重算 / 复制

[应用]                  ☑填充 ☑描边
                         范围：☑路径 ☑文本 ☑编组内
                         高级：☐ 展开复合形状后处理（不可逆）
                         专色：[跳过 / 转印刷色（仅所选对象）/ 偏移专色本身（全文档）]
                         应用

（状态条，多行只读文本，位于窗口最底部）
```

默认：模式 = 文档模式（RGB 文档用 RGB，CMYK 文档用 CMYK）；通道全勾；填充+描边全勾；范围全勾；展开关闭；专色跳过。

**命名约定（0.2.1 起）**：面板标题只用「取样 / 差值 / 应用」，不带序号、不带副标题；面板内**不放提示行**，所有引导集中在状态条（打开时 ①②③，每次操作后给下一步）。对外一律称「源色彩 / 目标色彩」，内部变量仍是 `state.A` / `state.B`（A = 源，B = 目标）。

**0.2.2 起**：差值面板不再输出三行 Δ 汇总（`lblD1` / `lblD2` 已删），要看数值用「复制」；「复制」只输出**已勾选**的通道，不再附带「(未勾选 …)」说明。

### 7.2 通道区的构建方式（重要）

**不要**用「建两套控件 + `visible` 切换」，也**不要**依赖 `group.removeAll()`。两个坑都在 AI 的 ScriptUI 里踩过：

1. 隐藏的容器仍占位 → CMYK 模式下多出一行空白（0.2.2 的症状）。
2. `Group.removeAll()` 在 AI 里不可靠（`Window.removeAll()` 才可靠）—— 每次切模式追加一批新控件，行数越来越多（0.2.3 的症状）。

现在的做法：

- `chBox` 是通道容器，**每次 `buildContent()` 新建**（旧窗口已被 `win.removeAll()` 清空），`buildChannelUI()` 只负责往空容器里建：RGB/HSB → 一行 3 个；CMYK → 两行（2+2）。
- **切换模式 = 整面板重建**：`pickMode()` 只设 `pendingMode` + `forceRefillFields`，随后 `deferRebuild()`；**不在点击事件里改单选值**（ScriptUI 的单选可能在事件返回后才生效，直接读会拿到旧值）。
- `rebuildPanel()` 开头先把 `pendingMode` 应用到单选，再快照；`buildContent()` 里先定模式再建通道，避免“建完再改”。
- 重建后 `forceRefillFields` 让 `restoreUI` 用 `refreshUI(true)` 按新模式的 Δ 重填输入框（不能沿用上一个模式的输入值）。
- 读取一律走 `activeChk()` / `activeFlds()`（返回 `curChk` / `curFlds`）。
- 勾选状态按模式分开存在 `chkVal = { HSB:[3], RGB:[3], CMYK:[4] }`（RGB 的 B 与 CMYK 的 Y 不是同一个通道）。
- 防卡死：`rebuildPanel()` 末尾强制单选与 `builtChMode` 一致；`doApply` / `doCopy` 发现不一致时**自动重发一次重建**并提示，而不是把用户堵在“切换中”。
- 快照字段：`mode, chk{HSB,RGB,CMYK}, f[4], fill, stroke, spot, path, text, group, expand`。

### 7.3 状态条规范（0.3.2 起：一行 + 悬停详情）

- **一行结论**：成功 `✔ 3 填充 / 0 描边`；忙碌 `⏳ 应用中…`；失败 `⚠ E02 · 画布上没有选中对象`。
- **详情走悬停**：`setStatus(msg, detail)` 把 `detail` 写进 `teStatus.helpTip`，重建后由 `restoreUI` 用 `lastDetail` 恢复。跳过项、诊断、类型、下一步提示、原始报错全在 detail 里。
- **统一入口**：只允许 `setStatus()` / `setError()`，不要直接写 `teStatus.text`，否则重建后无法恢复。
- 错误码表 `ERR_TEXT`（E01~E15）在代码里，与 `使用说明.html` 第 8 章一一对应；**新增错误码必须两处同步**。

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
| E14 | 源色彩未取 | 应用 / 重算 / 交换前置校验 |
| E15 | 没有匹配到对象 | apply 后 fill+stroke+spotDef 全为 0 |

### 7.4 并发保护

`beginTask(label)`：4 秒内重复点击会被拒绝并提示（BridgeTalk 万一不返回，不会永久锁死按钮）；每个异步回调第一行 `busy = false`。  
所有按钮事件用 `guard(fn)` 包裹：内部异常转成 `⚠ E11`，detail 带行号，不静默消失。

### 7.5 设置持久化

- 键名固定为 **`colordelta.preferences`**（`app.preferences.getStringPreference / setStringPreference`），不要用泛化键名，避免与其他脚本冲突。
- 值是一个 `k=v&k=v` 串：`mode / hsb / rgb / cmyk / spot / fill / stroke / path / text / group / expand / a / b`。
- `a` / `b` 是源 / 目标色彩，序列化成 `r=…~c=…~h=…~s=…~p=…~n=…~t=…~d=…`（`~` 分隔、名称与描述做 URI 编码，避免和顶层 `&` 冲突）；启动时 `strToInfo()` 还原并 `recomputeDelta()`，再用 `pendingFill` 在首次 `onShow` 时把 Δ 填进输入框。
- **读**：文件级初始化时一次（`loadPrefs()`）——那时还在主引擎上下文，可以访问 `app.preferences`。
- **写**：面板回调里 **访问不到 `app.preferences`**（与读不到 `activeDocument` 同源），所以：
  1. `savePrefs()` 先尝试直接写，失败则 `sendQuiet('AIColorDelta.setPref("…")')` 交主引擎落盘；
  2. `deferRebuild()` 的消息体改成 `AIColorDelta.setPref("…");1`，每次重建顺带落盘一次，作为双保险。
- 引擎侧接口：`AICD.setPref(encodedString)`，内部 `app.preferences.setStringPreference`。
- 启动模式优先级：`prefs.mode` > 文档模式探测（`detectStartMode`）。
- **0.3.5 起也记颜色**：A/B 存入 `a` / `b`，启动还原并重算 Δ，首次显示回填输入框。没有取样、纯手输的差值不单独保存。

### 7.6 其他 UI 约定

- 所有按钮 `BTN_W = 100`、`BTN_H = 26`；应用按钮宽度 `BTN_W * 3 + 12`，与取样行三颗等宽。
- 应用按钮是 `win.defaultElement`，**回车即应用**；误触靠 Ctrl/Cmd+Z 回退（用户已确认接受）。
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
| 想只重建色块           | —              | ScriptUI 只能 `add()` 追加到末尾，没有“插到第 N 位”，最小可行单位是整块内容区                                 |
| 设置（勾选/模式）不保存      | 以为 `app.preferences` 哪里都能读写 | 面板（palette）上下文连 `app` 都访问不到，写入必须 BridgeTalk 交主引擎（0.3.4）              |
| CMYK 通道上方多一行空白     | 以为间距设大了        | 两套控件用 `visible` 切换时，被隐藏的容器仍占位（0.2.2 改单容器）              |
| 每切一次模式，通道行数就变多    | 以为 `removeAll()` 生效 | **`Group.removeAll()` 在 AI 里不可靠**（`Window.removeAll()` 才可靠），控件只增不减；改为切模式时整面板重建（0.2.3）              |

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

### 回归清单（v0.3.5 已通过 18 项）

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

| 版本        | 主要变更                                                   |
| --------- | ------------------------------------------------------ |
| 1.0       | 首版 palette，直接读 `app.activeDocument`（面板必然失败）            |
| 1.1       | 改为 BridgeTalk 架构；状态条上移；按钮文案改「取样 → 设为 A/B」              |
| 1.2       | 新增「复制 Δ」（VBS + PowerShell Set-Clipboard，带 .ok 握手）、通道勾选 |
| 1.3       | 修正上下层方向（`sel[0]` 是最上层）；新增「⇄ 交换 A/B」；勾选框移到输入框前          |
| **1.4**   | 专色第三档「偏移专色本身」；删除容差功能 → **留档为 0.1.0**                   |
| 1.5 / 1.6 | 失败实验：强制重绘、CMYK 预览用途、直连模式 → 全部回退                        |
| 1.7 ~ 1.9 | 各种重绘尝试（hide/show、位移、整窗重建）                              |
| 1.10      | 删除「自动 A/B」「改为 B 的颜色」「撤销」三个按钮                           |
| 1.11      | 崩溃修复：重建改为 `removeAll()` + `buildContent()`，不再销毁窗口      |
| 1.12      | 文本取色多路径兜底；色块布局后补绘                                      |
| 1.13      | 新增范围筛选（路径/文本/编组内）；交换改走延迟重建                             |
| 1.14      | 取消类型白名单；新增「选中类型」诊断                                     |
| 1.15      | 状态栏移回底部；新增「展开复合形状后处理」                                  |
| 1.16      | 展开改为递归查找（支持编组内的复合形状）+ uuid 去重                          |
| 1.17      | 展开同样受「编组内」约束                                           |
| 1.18      | 复合路径写子路径 + `filled`；新增逐项诊断                             |
| **0.2.0** | 代码整理（删死代码 / 绝对色残留 / 重复字段，1647 → 1609 行）；文档整份重写         |
| **0.2.1** | UI 精简：去掉面板序号与副标题（取样 / 差值 / 应用）；按钮改「取样源色彩 / 取样目标色彩 / 交换」并排一行；模式顺序 HSB→RGB→CMYK；RGB/HSB 三通道一行、CMYK 保持两行；对外文案统一为「源色彩 / 目标色彩」 |
| **0.2.2** | 通道区改为单容器按模式重建（修掉 CMYK 上方多一行空白）；「重算差值」→「重算」；删除三行 Δ 汇总与「手改任意格」；「复制 Δ」只输出已勾选通道；展开复合形状前加「高级：」 |
| **0.3.5** | 取样颜色也持久化（`a` / `b` 串 + 启动还原 + 首次显示回填 Δ）；状态条高度与数值输入框一致（20） |
| **0.3.4** | 修好设置持久化：面板写偏好改为经主引擎 `AICD.setPref` 落盘，并在重建消息里顺带写一次；状态条高度收到 26（单行） |
| **0.3.3** | 修复 `var short` 触发 ExtendScript「非法保留字」编译错误（改名 `brief`）；SPEC 补保留字扫描方法 |
| **0.3.2** | 状态条改为「一行 + 悬停详情」，引入 E01~E15 错误码（引擎回传 `code`，面板按码显示短句）；通道区固定两行高度；应用按钮设为默认（回车触发）；设置持久化到 `colordelta.preferences` |
| **0.3.1** | 按钮全部统一为 100×26（应用按钮与取样行等宽）；「应用偏移」改为「应用」；整理注释与常量（`BTN_W` / `BTN_H`） |
| **0.3.0** | **稳定版**：去掉两颗按钮里的 Δ（「复制」、「应用偏移」）；功能与 0.2.4 一致 |
| **0.2.4** | 修复切换模式卡在“⏳ 正在切换”：`pendingMode` 改为在重建回调里应用（不依赖点击瞬间的单选值）、重建末尾强制单选与布局一致、应用/复制遇到不一致自动重试一次；状态条给出「正在切换 → 已切换」反馈 |
| **0.2.3** | 修复“切模式行数递增”：不再依赖 `Group.removeAll()`，切模式走整面板重建（`pendingMode` + `forceRefillFields`）；启动时直接探测文档模式，避免开场闪一次；重建未落地时阻止应用/复制 |

---

## 12. 二次开发指引

### 12.1 新增一种筛选（例：透明度 / 混合模式）

1. `buildContent()` 里加控件；
2. `snapshotUI` / `restoreUI` 各加一个字段；
3. `doApply` 的 `params` 增加键（例如 `op=1`）；
4. 引擎 `AICD.apply` 里解析，并在 `collectTargets` 的过滤段判断（注意 `opacity` 在 `Transparency` 属性上，组对象需递归）。

### 12.2 新增一个色差模型

1. 节 1 加换算函数（ES3 写法）；
2. `readColor` 补 `info.<新模型>`；
3. `mergeInfo` 加键、`infoFrom` 读回；
4. `recomputeDelta` 加分支；
5. `fieldLabels` / `fieldDecimals` / `used` 数量（3 或 4）要跟着改；
6. `computeTarget` 加分支，并确保写回仍遵循 `assign`。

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

---

## 13. 交接 checklist

- [ ] 装到 `Presets\zh_CN\脚本\`，`文件 > 脚本` 能看到 ColorDelta
- [ ] 打开面板，状态条显示「已连接：xxx.ai（当前选中 N 个）」
- [ ] 取样 A、B 后色块与数值立即更新（不需要点画布）
- [ ] 「⇄ 交换 A/B」不崩溃，Δ 取反
- [ ] CMYK 文档 + CMYK 差值：数值精确相加
- [ ] 勾「编组内」→ 组内路径被处理；取消 → 整组跳过
- [ ] 复合形状：勾「展开」后能改色；不勾时状态条提示 PluginItem
- [ ] 「复制」粘到记事本，中文与 Δ 正常
- [ ] 连按 Ctrl+Z 能回到应用前

---

*本文档与代码同目录存放；改代码时请同步更新对应章节与 §11 版本历史。*
