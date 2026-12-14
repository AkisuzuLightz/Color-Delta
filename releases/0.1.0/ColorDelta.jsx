/**
 * ============================================================
 *  ColorDelta 0.1.0  |  Illustrator 色差取样 / 偏移面板
 *  （稳定版，代码等同内部迭代 v1.4；不含复合形状展开 / 范围筛选 / 诊断）
 * ------------------------------------------------------------
 *  功能
 *    1) 取两个对象的颜色 A(基准) / B(目标)，算 RGB / HSB / CMYK 差值 Δ = B - A
 *    2) 把 Δ 偏移到选中对象的填充与描边，支持专色（跳过 / 转印刷色 / 改专色定义）、文本、编组
 *    3) 一键复制当前模式的差值到系统剪贴板
 *    4) 勾选通道，只偏移其中 1~3 个（CMYK 1~4 个），默认全选
 *    5) 一键交换 A / B（Δ 同时取反）
 *
 *  适用
 *    Illustrator CC 2019 ~ 2026，Windows / macOS
 *
 * 【架构：为什么必须有 BridgeTalk】
 *    Illustrator 的 ScriptUI palette 窗口不能直接访问文档 —— 在 palette 的按钮回调里
 *    读 app.activeDocument 会抛 "there is no document"。这是 AI 十多年未修的已知限制
 *    （Adobe 论坛 2010 / 2014 / 2021 均有记录），官方给的唯一解法是 BridgeTalk。
 *    所以本脚本：
 *      · 业务逻辑挂在主引擎全局对象 $.global.AIColorDelta 上；
 *      · 面板按钮只做 UI，通过 BridgeTalk 发一条短消息给主引擎执行；
 *      · 主引擎把结果编成 URI 编码的键值串回传，面板解析后刷界面。
 *
 *  安装
 *    Win : <AI安装目录>\Presets\zh_CN\脚本\ColorDelta.jsx
 *    Mac : /Applications/Adobe Illustrator 2026/Presets.localized/zh_CN/脚本/
 *    然后：文件 > 脚本 > ColorDelta
 *
 *  三步用法
 *    1) 选中参考对象  -> 点「取样 -> 设为 A」
 *    2) 选中目标对象  -> 点「取样 -> 设为 B」   (Δ 自动算出)
 *    3) 选中要改的对象 -> 点「应用偏移 Δ」
 *    快捷：一次选中 2 个对象 -> 点「自动：下层 A / 上层 B」
 *
 *  文件必须以 UTF-8 with BOM 保存，否则中文在 Windows 下乱码
 * ============================================================
 */

#target illustrator
#targetengine "main"

(function () {

    var VERSION = "0.1.0";
    var TITLE = "ColorDelta 色差偏移 v" + VERSION;

    /* =========================================================
       0. 基础工具
       ========================================================= */

    var SPACE_GRAY = 1, SPACE_RGB = 2, SPACE_CMYK = 3, SPACE_LAB = 4;
    var PURPOSE_DEFAULT = 0;
    try {
        SPACE_GRAY = ImageColorSpace.GrayScale;
        SPACE_RGB = ImageColorSpace.RGB;
        SPACE_CMYK = ImageColorSpace.CMYK;
        SPACE_LAB = ImageColorSpace.LAB;
        PURPOSE_DEFAULT = ColorConvertPurpose.defaultpurpose;
    } catch (e) { }

    function clamp(v, lo, hi) {
        return v < lo ? lo : (v > hi ? hi : v);
    }

    function fm(v, dec) {
        var p = Math.pow(10, dec);
        var n = Math.round(v * p) / p;
        if (n === 0) { n = 0; }
        return String(n);
    }

    function round1(v) { return Math.round(v * 10) / 10; }

    function parseNum(s, d) {
        var str = String(s === null || s === undefined ? "" : s);
        str = str.replace(/\s/g, "").replace(/,/g, ".");
        var v = parseFloat(str);
        return isNaN(v) ? d : v;
    }

    function parseNums(s, n) {
        var out = [];
        var parts = String(s === null || s === undefined ? "" : s).split(",");
        for (var i = 0; i < n; i++) {
            var v = parseFloat(parts[i]);
            out.push(isNaN(v) ? 0 : v);
        }
        return out;
    }

    function numsToStr(arr, dec) {
        var out = [];
        for (var i = 0; i < arr.length; i++) { out.push(fm(arr[i], dec)); }
        return out.join(",");
    }

    function wrap360(h) {
        h = h % 360;
        return h < 0 ? h + 360 : h;
    }

    // 色相取最短路径，结果落在 (-180, 180]
    function wrap180(h) {
        h = wrap360(h);
        return h > 180 ? h - 360 : h;
    }

    // 键值对象 -> URI 编码的制表符串（跨 BridgeTalk 传中文也安全）
    function pack(obj) {
        var parts = [obj.status || "ok"];
        for (var k in obj) {
            if (k === "status") { continue; }
            parts.push(k + "=" + obj[k]);
        }
        return encodeURIComponent(parts.join("\t"));
    }

    function parseParams(s) {
        var o = {};
        var parts = String(s === null || s === undefined ? "" : s).split("\t");
        for (var i = 0; i < parts.length; i++) {
            var k = parts[i].indexOf("=");
            if (k > 0) { o[parts[i].substring(0, k)] = parts[i].substring(k + 1); }
        }
        return o;
    }

    /* =========================================================
       1. 色彩换算
          HSB 无宿主 API，用标准公式；RGB<->CMYK 交给 AI 色彩引擎
       ========================================================= */

    function rgb2hsb(rgb) {
        var r = rgb[0] / 255, g = rgb[1] / 255, b = rgb[2] / 255;
        var mx = Math.max(r, Math.max(g, b));
        var mn = Math.min(r, Math.min(g, b));
        var d = mx - mn;
        var h = 0, s = 0;
        if (d > 0) {
            if (mx === r) { h = ((g - b) / d) % 6; }
            else if (mx === g) { h = (b - r) / d + 2; }
            else { h = (r - g) / d + 4; }
            h = h * 60;
            if (h < 0) { h += 360; }
            s = d / mx;
        }
        return [h, s * 100, mx * 100];
    }

    function hsb2rgb(hsb) {
        var h = wrap360(hsb[0]);
        var s = clamp(hsb[1], 0, 100) / 100;
        var v = clamp(hsb[2], 0, 100) / 100;
        var c = v * s;
        var x = c * (1 - Math.abs((h / 60) % 2 - 1));
        var m = v - c;
        var r = 0, g = 0, b = 0;
        if (h < 60) { r = c; g = x; }
        else if (h < 120) { r = x; g = c; }
        else if (h < 180) { g = c; b = x; }
        else if (h < 240) { g = x; b = c; }
        else if (h < 300) { r = x; b = c; }
        else { r = c; b = x; }
        return [
            Math.round((r + m) * 255),
            Math.round((g + m) * 255),
            Math.round((b + m) * 255)
        ];
    }

    function cmyk2rgbFallback(cmyk) {
        var c = cmyk[0] / 100, m = cmyk[1] / 100, y = cmyk[2] / 100, k = cmyk[3] / 100;
        return [(1 - c) * (1 - k) * 255, (1 - m) * (1 - k) * 255, (1 - y) * (1 - k) * 255];
    }

    function rgb2cmykFallback(rgb) {
        var r = rgb[0] / 255, g = rgb[1] / 255, b = rgb[2] / 255;
        var k = 1 - Math.max(r, Math.max(g, b));
        if (k >= 1) { return [0, 0, 0, 100]; }
        return [
            (1 - r - k) / (1 - k) * 100,
            (1 - g - k) / (1 - k) * 100,
            (1 - b - k) / (1 - k) * 100,
            k * 100
        ];
    }

    function conv(fromSpace, vals, toSpace) {
        if (fromSpace === toSpace) { return vals; }
        try {
            var out = app.convertSampleColor(fromSpace, vals, toSpace, PURPOSE_DEFAULT);
            if (out && out.length) {
                var a = [];
                for (var i = 0; i < out.length; i++) {
                    var n = parseFloat(out[i]);
                    a.push(isNaN(n) ? 0 : n);
                }
                return a;
            }
        } catch (e) { }
        return null;
    }

    function toRgbInt(rgb) {
        if (!rgb) { return null; }
        return [
            clamp(Math.round(rgb[0]), 0, 255),
            clamp(Math.round(rgb[1]), 0, 255),
            clamp(Math.round(rgb[2]), 0, 255)
        ];
    }

    function rgb2cmyk(rgb) {
        var out = conv(SPACE_RGB, [rgb[0], rgb[1], rgb[2]], SPACE_CMYK);
        if (!out) { out = rgb2cmykFallback(rgb); }
        return [
            clamp(out[0], 0, 100), clamp(out[1], 0, 100),
            clamp(out[2], 0, 100), clamp(out[3], 0, 100)
        ];
    }

    function cmyk2rgb(cmyk) {
        var out = conv(SPACE_CMYK, cmyk, SPACE_RGB);
        if (!out) { out = cmyk2rgbFallback(cmyk); }
        return toRgbInt(out);
    }

    function gray2rgb(gray) {
        var c = Math.round(255 * (1 - clamp(gray, 0, 100) / 100));
        return [c, c, c];
    }

    /* =========================================================
       2. 读取颜色（含专色 / 灰度 / LAB）
       ========================================================= */

    function docIsCMYK() {
        try {
            return app.activeDocument.documentColorSpace === DocumentColorSpace.CMYK;
        } catch (e) {
            return false;
        }
    }

    function readColor(col) {
        var info = {
            ok: false, kind: "", nativeModel: "", assign: "RGB",
            rgb: [0, 0, 0], cmyk: [0, 0, 0, 100], hsb: [0, 0, 0],
            isSpot: false, spotName: "", tint: 100
        };
        if (!col) { return info; }

        var tn = "";
        try { tn = col.typename; } catch (e) { return info; }

        if (tn === "NoColor") { info.kind = "无颜色"; return info; }
        if (tn === "GradientColor") { info.kind = "渐变"; return info; }
        if (tn === "PatternColor") { info.kind = "图案"; return info; }

        var tintF = 1;
        if (tn === "SpotColor") {
            info.isSpot = true;
            info.kind = "专色";
            try {
                info.spotName = col.spot ? col.spot.name : "";
                info.tint = parseNum(col.tint, 100);
                tintF = clamp(info.tint, 0, 100) / 100;
                col = col.spot.color;
                tn = col.typename;
            } catch (e) {
                return info;
            }
        }

        var rgb = null, cmyk = null;
        if (tn === "RGBColor") {
            rgb = [parseNum(col.red, 0), parseNum(col.green, 0), parseNum(col.blue, 0)];
            info.nativeModel = "RGB";
        } else if (tn === "CMYKColor") {
            cmyk = [parseNum(col.cyan, 0), parseNum(col.magenta, 0),
                    parseNum(col.yellow, 0), parseNum(col.black, 0)];
            info.nativeModel = "CMYK";
        } else if (tn === "GrayColor") {
            rgb = gray2rgb(clamp(parseNum(col.gray, 0), 0, 100));
            info.nativeModel = "GRAY";
        } else if (tn === "LABColor") {
            var lab = [parseNum(col.l, 0), parseNum(col.a, 0), parseNum(col.b, 0)];
            rgb = toRgbInt(conv(SPACE_LAB, lab, SPACE_RGB)) || [0, 0, 0];
            info.nativeModel = "LAB";
        } else {
            info.kind = "未知颜色类型";
            return info;
        }

        if (tintF !== 1) {
            if (rgb) { rgb = [rgb[0] * tintF, rgb[1] * tintF, rgb[2] * tintF]; }
            if (cmyk) { cmyk = [cmyk[0] * tintF, cmyk[1] * tintF, cmyk[2] * tintF, cmyk[3] * tintF]; }
        }

        if (rgb) { rgb = toRgbInt(rgb); }
        if (!rgb) { rgb = cmyk2rgb(cmyk); }
        if (!cmyk) { cmyk = rgb2cmyk(rgb); }

        info.rgb = rgb;
        info.cmyk = [clamp(cmyk[0], 0, 100), clamp(cmyk[1], 0, 100),
                     clamp(cmyk[2], 0, 100), clamp(cmyk[3], 0, 100)];
        info.hsb = rgb2hsb(rgb);
        info.ok = true;

        if (info.nativeModel === "CMYK") { info.assign = "CMYK"; }
        else if (info.nativeModel === "RGB") { info.assign = "RGB"; }
        else { info.assign = docIsCMYK() ? "CMYK" : "RGB"; }
        return info;
    }

    /* =========================================================
       3. DOM 读写
       ========================================================= */

    function isTextItem(tn) {
        return tn === "TextFrame" || tn === "TextPath";
    }

    function getColor(obj, slot) {
        try {
            if (isTextItem(obj.typename)) {
                var ca = obj.textRange.characterAttributes;
                return slot === "fill" ? ca.fillColor : ca.strokeColor;
            }
            return slot === "fill" ? obj.fillColor : obj.strokeColor;
        } catch (e) {
            return null;
        }
    }

    function setColor(obj, slot, color) {
        try {
            if (isTextItem(obj.typename)) {
                var ca = obj.textRange.characterAttributes;
                if (slot === "fill") { ca.fillColor = color; } else { ca.strokeColor = color; }
            } else {
                if (slot === "fill") { obj.fillColor = color; } else { obj.strokeColor = color; }
            }
            return true;
        } catch (e) {
            return false;
        }
    }

    function collectTargets(items, out) {
        for (var i = 0; i < items.length; i++) {
            var it = items[i];
            var tn = "";
            try { tn = it.typename; } catch (e) { continue; }
            if (tn === "GroupItem") {
                collectTargets(it.pageItems, out);
                continue;
            }
            if (tn === "PathItem" || tn === "CompoundPathItem" || isTextItem(tn)) {
                try {
                    if (it.locked || it.hidden) { continue; }
                } catch (e2) { }
                out.push(it);
            }
        }
    }

    function describeItem(it) {
        var tn = "", nm = "";
        try { tn = it.typename; } catch (e) { }
        try { nm = it.name || ""; } catch (e2) { }
        if (nm) { return nm; }
        if (tn === "PathItem") { return "路径"; }
        if (tn === "CompoundPathItem") { return "复合路径"; }
        if (tn === "TextFrame") { return "文本"; }
        if (tn === "TextPath") { return "路径文本"; }
        if (tn === "GroupItem") { return "编组"; }
        return tn;
    }

    function candidateSlots(item, mode) {
        var res = [];
        var tn = "";
        try { tn = item.typename; } catch (e) { return res; }

        if (tn === "GroupItem") {
            for (var i = 0; i < item.pageItems.length; i++) {
                var sub = candidateSlots(item.pageItems[i], mode);
                for (var j = 0; j < sub.length; j++) { res.push(sub[j]); }
            }
            return res;
        }

        var want;
        if (mode === "FILL") { want = ["fill"]; }
        else if (mode === "STROKE") { want = ["stroke"]; }
        else { want = ["fill", "stroke"]; }

        for (var k = 0; k < want.length; k++) {
            var c = getColor(item, want[k]);
            if (c) { res.push({ item: item, slot: want[k], color: c }); }
        }
        return res;
    }

    function sampleFrom(item, mode) {
        if (!item) { return null; }
        var cands = candidateSlots(item, mode);
        var firstBad = null;
        for (var i = 0; i < cands.length; i++) {
            var info = readColor(cands[i].color);
            info.slot = cands[i].slot;
            info.itemDesc = describeItem(cands[i].item);
            if (info.ok) { return info; }
            if (!firstBad) { firstBad = info; }
        }
        return firstBad;
    }

    /* =========================================================
       4. 主引擎 API（由面板经 BridgeTalk 调用）
          这些函数必须在“有文档访问权”的上下文里执行
       ========================================================= */

    var AICD = $.global.AIColorDelta;
    if (!AICD) { AICD = {}; $.global.AIColorDelta = AICD; }

    function mergeInfo(out, prefix, info) {
        out[prefix + "rgb"] = numsToStr(info.rgb, 0);
        out[prefix + "cmyk"] = numsToStr(info.cmyk, 2);
        out[prefix + "hsb"] = numsToStr(info.hsb, 1);
        out[prefix + "assign"] = info.assign;
        out[prefix + "slot"] = info.slot || "fill";
        out[prefix + "spot"] = info.isSpot ? "1" : "0";
        out[prefix + "spotName"] = info.spotName || "";
        out[prefix + "tint"] = fm(info.tint, 0);
        out[prefix + "desc"] = info.itemDesc || "";
        return out;
    }

    AICD.ping = function () {
        try {
            if (!app.documents.length) {
                return pack({ status: "err", msg: "Illustrator 里没有打开的文档" });
            }
            var doc = app.activeDocument;
            var sel = doc.selection ? doc.selection.length : 0;
            return pack({
                status: "ok",
                doc: doc.name,
                sel: sel,
                space: docIsCMYK() ? "CMYK" : "RGB"
            });
        } catch (e) {
            return pack({ status: "err", msg: "读取文档状态失败：" + e.message });
        }
    };

    AICD.sample = function (which) {
        try {
            var doc = app.activeDocument;
            var sel = doc ? doc.selection : null;
            if (!sel || sel.length === 0) {
                return pack({
                    status: "err",
                    msg: "画布上没有选中任何对象（当前文档：" + doc.name + "）"
                });
            }

            var itemA = null, itemB = null;
            if (which === "BOTH") {
                if (sel.length < 2) {
                    return pack({
                        status: "err",
                        msg: "「自动」需要同时选中 2 个对象，现在只选中了 " + sel.length + " 个"
                    });
                }
                // AI 的 selection 是「前 -> 后」排序，sel[0] 是最上层
                itemA = sel[sel.length - 1];
                itemB = sel[0];
            } else if (which === "A") {
                itemA = sel[0];
            } else {
                itemB = sel[0];
            }

            var out = { status: "ok", which: which, sel: sel.length };

            if (itemA) {
                var ia = sampleFrom(itemA, "AUTO");
                if (!ia) {
                    return pack({ status: "err", msg: "A 对象上没有可读的颜色（空路径 / 纯编组 / 位图）" });
                }
                if (!ia.ok) {
                    return pack({ status: "err", msg: "A 对象取到的是「" + ia.kind + "」，不能参与偏移" });
                }
                mergeInfo(out, "A", ia);
            }

            if (itemB) {
                var ib = sampleFrom(itemB, "AUTO");
                if (!ib) {
                    return pack({ status: "err", msg: "B 对象上没有可读的颜色（空路径 / 纯编组 / 位图）" });
                }
                if (!ib.ok) {
                    return pack({ status: "err", msg: "B 对象取到的是「" + ib.kind + "」，不能参与偏移" });
                }
                mergeInfo(out, "B", ib);
            }

            return pack(out);
        } catch (e) {
            return pack({ status: "err", msg: "取样失败：" + e.message });
        }
    };

    function buildColor(model, vals) {
        if (model === "CMYK") {
            var c = new CMYKColor();
            c.cyan = round1(clamp(vals[0], 0, 100));
            c.magenta = round1(clamp(vals[1], 0, 100));
            c.yellow = round1(clamp(vals[2], 0, 100));
            c.black = round1(clamp(vals[3], 0, 100));
            return c;
        }
        var r = new RGBColor();
        r.red = Math.round(clamp(vals[0], 0, 255));
        r.green = Math.round(clamp(vals[1], 0, 255));
        r.blue = Math.round(clamp(vals[2], 0, 255));
        return r;
    }

    function computeTarget(info, m, delta, absolute, absInfo) {
        var assign = info.assign || "RGB";

        if (absolute) {
            if (assign === "CMYK") { return { model: "CMYK", vals: absInfo.cmyk }; }
            return { model: "RGB", vals: absInfo.rgb };
        }

        if (m === "CMYK") {
            var c2 = [
                clamp(info.cmyk[0] + delta[0], 0, 100),
                clamp(info.cmyk[1] + delta[1], 0, 100),
                clamp(info.cmyk[2] + delta[2], 0, 100),
                clamp(info.cmyk[3] + delta[3], 0, 100)
            ];
            if (assign === "CMYK") { return { model: "CMYK", vals: c2 }; }
            return { model: "RGB", vals: cmyk2rgb(c2) };
        }

        var rgb2;
        if (m === "HSB") {
            rgb2 = hsb2rgb([
                wrap360(info.hsb[0] + delta[0]),
                clamp(info.hsb[1] + delta[1], 0, 100),
                clamp(info.hsb[2] + delta[2], 0, 100)
            ]);
        } else {
            rgb2 = toRgbInt([
                clamp(info.rgb[0] + delta[0], 0, 255),
                clamp(info.rgb[1] + delta[1], 0, 255),
                clamp(info.rgb[2] + delta[2], 0, 255)
            ]);
        }

        if (assign === "CMYK") { return { model: "CMYK", vals: rgb2cmyk(rgb2) }; }
        return { model: "RGB", vals: rgb2 };
    }

    // 直接改专色色板定义：文档里所有使用该专色的对象（含淡印、渐变节点）一起变化
    function offsetSpotDefinition(spot, m, delta, absolute, absInfo) {
        try {
            var info = readColor(spot.color);
            if (!info.ok) { return false; }
            var res = computeTarget(info, m, delta, absolute, absInfo);
            spot.color = buildColor(res.model, res.vals);
            return true;
        } catch (e) {
            return false;
        }
    }

    AICD.apply = function (paramStr) {
        try {
            var p = parseParams(decodeURIComponent(paramStr));
            var doc = app.activeDocument;
            var sel = doc ? doc.selection : null;
            if (!sel || sel.length === 0) {
                return pack({ status: "err", msg: "画布上没有选中要改色的对象" });
            }

            var m = p.mode || "RGB";
            var delta = parseNums(p.d, 4);
            var mask = (p.ch === undefined || p.ch === "") ? [1, 1, 1, 1] : parseNums(p.ch, 4);
            for (var mi = 0; mi < 4; mi++) { if (!mask[mi]) { delta[mi] = 0; } }
            var absolute = (p.abs === "1");
            var useFill = (p.fill === "1");
            var useStroke = (p.stroke === "1");
            var spotMode = parseNum(p.spot, 0);   // 0 跳过 / 1 转印刷色 / 2 偏移专色定义
            var absInfo = { rgb: parseNums(p.Brgb, 3), cmyk: parseNums(p.Bcmyk, 4) };

            if (!useFill && !useStroke) {
                return pack({ status: "err", msg: "填充和描边都没勾选" });
            }

            var targets = [];
            collectTargets(sel, targets);

            var st = { fill: 0, stroke: 0, spot: 0, spotConv: 0, spotRef: 0, spotDef: 0, unsupported: 0, fail: 0 };
            var spotDone = {};
            var spotNames = [];

            for (var i = 0; i < targets.length; i++) {
                var obj = targets[i];
                var slots = [];
                if (useFill) { slots.push("fill"); }
                if (useStroke) { slots.push("stroke"); }

                for (var s = 0; s < slots.length; s++) {
                    var slot = slots[s];
                    var col = getColor(obj, slot);
                    if (!col) { continue; }

                    var info = readColor(col);
                    if (!info.ok) {
                        if (info.isSpot) { st.spot++; }
                        else if (info.kind === "渐变" || info.kind === "图案") { st.unsupported++; }
                        continue;
                    }

                    if (info.isSpot) {
                        if (spotMode === 0) { st.spot++; continue; }
                        if (spotMode === 1) {
                            st.spotConv++;
                        } else {
                            st.spotRef++;
                            var sp = null;
                            try { sp = col.spot; } catch (e4) { sp = null; }
                            var key = sp ? sp.name : "";
                            if (sp && !spotDone[key]) {
                                spotDone[key] = true;
                                if (offsetSpotDefinition(sp, m, delta, absolute, absInfo)) {
                                    st.spotDef++;
                                    spotNames.push(key);
                                } else {
                                    st.fail++;
                                }
                            }
                            continue;
                        }
                    }

                    var res = computeTarget(info, m, delta, absolute, absInfo);
                    var newCol = buildColor(res.model, res.vals);
                    if (setColor(obj, slot, newCol)) {
                        if (slot === "fill") { st.fill++; } else { st.stroke++; }
                    } else {
                        st.fail++;
                    }
                }
            }

            try { app.redraw(); } catch (e2) { }

            return pack({
                status: "ok",
                fill: st.fill, stroke: st.stroke,
                spot: st.spot, spotConv: st.spotConv,
                spotRef: st.spotRef, spotDef: st.spotDef,
                spotNames: spotNames.join("|"),
                unsupported: st.unsupported, fail: st.fail
            });
        } catch (e) {
            return pack({ status: "err", msg: "应用失败：" + e.message });
        }
    };

    AICD.undo = function () {
        try {
            app.undo();
            return pack({ status: "ok" });
        } catch (e) {
            return pack({ status: "err", msg: "撤销失败：" + e.message });
        }
    };

    /* =========================================================
       5. 面板 -> 主引擎 通信
       ========================================================= */

    function sendMain(code, onDone) {
        try {
            var bt = new BridgeTalk();
            bt.target = "illustrator";
            bt.body = code;
            bt.onResult = function (res) {
                var s = "";
                try { s = res.body; } catch (e) { }
                onDone(String(s));
            };
            bt.onError = function (err) {
                var msg = "与 Illustrator 主引擎通信失败";
                try { if (err && err.body) { msg += "：" + err.body; } } catch (e2) { }
                setStatus("⚠ " + msg);
                onDone(null);
            };
            if (!bt.send()) {
                setStatus("⚠ BridgeTalk 发送失败。请确认 Illustrator 已打开文档。");
                onDone(null);
            }
        } catch (e3) {
            setStatus("⚠ BridgeTalk 异常：" + e3.message);
            onDone(null);
        }
    }

    function parseResult(raw) {
        if (raw === null || raw === undefined) { return null; }
        var s = String(raw);
        if (s.length > 1) {
            var c0 = s.charAt(0);
            if (c0 === '"' || c0 === "'") { s = s.substring(1, s.length - 1); }
        }
        try { s = decodeURIComponent(s); } catch (e) { }
        var parts = s.split("\t");
        var o = { status: parts[0] };
        for (var i = 1; i < parts.length; i++) {
            var k = parts[i].indexOf("=");
            if (k > 0) { o[parts[i].substring(0, k)] = parts[i].substring(k + 1); }
        }
        return o;
    }

    /* =========================================================
       6. 面板状态
       ========================================================= */

    var state = {
        A: null,
        B: null,
        delta: { RGB: [0, 0, 0], HSB: [0, 0, 0], CMYK: [0, 0, 0, 0] }
    };
    var busy = false;
    var busyAt = 0;
    var busyLabel = "";
    var defaultModeSet = false;

    function recomputeDelta() {
        if (!state.A || !state.B || !state.A.ok || !state.B.ok) {
            state.delta = { RGB: [0, 0, 0], HSB: [0, 0, 0], CMYK: [0, 0, 0, 0] };
            return;
        }
        var A = state.A, B = state.B;
        state.delta.RGB = [B.rgb[0] - A.rgb[0], B.rgb[1] - A.rgb[1], B.rgb[2] - A.rgb[2]];
        state.delta.HSB = [wrap180(B.hsb[0] - A.hsb[0]), B.hsb[1] - A.hsb[1], B.hsb[2] - A.hsb[2]];
        state.delta.CMYK = [B.cmyk[0] - A.cmyk[0], B.cmyk[1] - A.cmyk[1],
                            B.cmyk[2] - A.cmyk[2], B.cmyk[3] - A.cmyk[3]];
    }

    function infoFrom(r, p) {
        return {
            ok: true,
            kind: "",
            nativeModel: r[p + "assign"] || "RGB",
            assign: r[p + "assign"] || "RGB",
            rgb: parseNums(r[p + "rgb"], 3),
            cmyk: parseNums(r[p + "cmyk"], 4),
            hsb: parseNums(r[p + "hsb"], 3),
            isSpot: r[p + "spot"] === "1",
            spotName: r[p + "spotName"] || "",
            tint: parseNum(r[p + "tint"], 100),
            slot: r[p + "slot"] || "fill",
            itemDesc: r[p + "desc"] || ""
        };
    }

    /* =========================================================
       7. UI
       ========================================================= */

    var g = $.global;
    try {
        if (g.__aiColorDeltaWin) { g.__aiColorDeltaWin.close(); }
    } catch (e) { }
    g.__aiColorDeltaWin = null;

    var win, swA, swB, teA, teB, panel1;
    var rbRGB, rbHSB, rbCMYK;
    var flds = [], chk = [];
    var cbFill, cbStroke, ddSpot, teStatus;
    var btnApply, btnAbs, btnUndo;
    var lblD1, lblD2;

    function mode() {
        if (rbRGB.value) { return "RGB"; }
        if (rbHSB.value) { return "HSB"; }
        return "CMYK";
    }

    function syncRadios(m) {
        rbRGB.value = (m === "RGB");
        rbHSB.value = (m === "HSB");
        rbCMYK.value = (m === "CMYK");
    }

    function fieldLabels() {
        var m = mode();
        if (m === "RGB") { return ["R", "G", "B", ""]; }
        if (m === "HSB") { return ["H", "S", "B", ""]; }
        return ["C", "M", "Y", "K"];
    }

    function fieldDecimals() {
        return mode() === "RGB" ? 0 : 1;
    }

    function colorText(info, label) {
        if (!info) { return label + "：未取样"; }
        if (!info.ok) { return label + "：" + info.kind + "（不支持偏移）"; }
        var s = label + "：" + (info.itemDesc ? info.itemDesc + " · " : "") +
                (info.slot === "stroke" ? "描边" : "填充");
        if (info.isSpot) {
            s += "（专色 " + info.spotName;
            if (info.tint < 100) { s += " " + fm(info.tint, 0) + "%"; }
            s += "）";
        }
        s += "\n";
        s += "RGB   " + Math.round(info.rgb[0]) + ", " + Math.round(info.rgb[1]) + ", " + Math.round(info.rgb[2]) + "\n";
        s += "HSB   " + fm(info.hsb[0], 0) + ", " + fm(info.hsb[1], 0) + ", " + fm(info.hsb[2], 0) + "\n";
        s += "CMYK  " + fm(info.cmyk[0], 1) + ", " + fm(info.cmyk[1], 1) + ", " + fm(info.cmyk[2], 1) + ", " + fm(info.cmyk[3], 1);
        return s;
    }

    function setStatus(msg) {
        try {
            teStatus.text = msg;
            teStatus.layout.layout(true);
        } catch (e) { }
        try { win.update(); } catch (e2) { }
    }

    function p1Title() {
        var a = (state.A && state.A.ok) ? "●" : "○";
        var b = (state.B && state.B.ok) ? "●" : "○";
        return " 1  取样　A " + a + "　B " + b + " ";
    }

    function slotName(info) {
        return (info && info.slot === "stroke") ? "描边" : "填充";
    }

    function shortColor(info) {
        return "RGB " + Math.round(info.rgb[0]) + "," + Math.round(info.rgb[1]) + "," + Math.round(info.rgb[2]) +
               "　CMYK " + fm(info.cmyk[0], 1) + "," + fm(info.cmyk[1], 1) + "," +
               fm(info.cmyk[2], 1) + "," + fm(info.cmyk[3], 1);
    }

    // 防止 BridgeTalk 无响应时按钮被永久锁死：超过 4 秒视为超时，自动解锁
    function beginTask(label) {
        if (busy) {
            var dt = new Date().getTime() - busyAt;
            if (dt < 4000) {
                setStatus("⏳ 上一次「" + busyLabel + "」还没返回（已 " + Math.round(dt / 100) / 10 + " 秒）。\n先别急，2 秒后再点；若一直不返回，说明 BridgeTalk 被阻断。");
                return false;
            }
        }
        busy = true;
        busyAt = new Date().getTime();
        busyLabel = label || "";
        return true;
    }

    function guard(fn) {
        return function () {
            try { fn(); }
            catch (err) {
                var msg = "⚠ 内部错误：" + err.message;
                if (err.line) { msg += "（第 " + err.line + " 行）"; }
                setStatus(msg + "\n把这段文字发给我即可定位。");
            }
        };
    }

    function paintSwatch(sw) {
        try {
            var gr = sw.graphics;
            var sz = sw.size;
            if (!sz || sz[0] < 2 || sz[1] < 2) { return; }
            var c = sw.swatchRGB;
            var br = gr.newBrush(gr.BrushType.SOLID_COLOR, [c[0] / 255, c[1] / 255, c[2] / 255, 1]);
            gr.newPath();
            gr.rectPath(0, 0, sz[0], sz[1]);
            gr.fillPath(br);
            var pen = gr.newPen(gr.PenType.SOLID_COLOR, [0.55, 0.55, 0.55, 1], 1);
            gr.rectPath(0.5, 0.5, sz[0] - 1, sz[1] - 1);
            gr.strokePath(pen);
        } catch (e) { }
    }

    function makeSwatch(parent) {
        var p = parent.add("panel");
        p.preferredSize = [46, 40];
        p.minimumSize = [46, 40];
        p.maximumSize = [46, 40];
        p.swatchRGB = [255, 255, 255];
        p.onDraw = function () { paintSwatch(this); };
        return p;
    }

    function makeInfoText(parent, w, h) {
        var te = null;
        try {
            te = parent.add("edittext", undefined, "",
                { multiline: true, readonly: true, borderless: true, scrolling: false });
        } catch (e1) {
            try {
                te = parent.add("edittext", undefined, "",
                    { multiline: true, readonly: true, scrolling: false });
            } catch (e2) {
                te = parent.add("statictext", undefined, "");
            }
        }
        te.preferredSize = [w, h];
        te.minimumSize = [w, h];
        return te;
    }

    function makeColorBlock(parent) {
        var row = parent.add("group");
        row.orientation = "row";
        row.alignChildren = ["left", "top"];
        var sw = makeSwatch(row);
        var te = makeInfoText(row, 250, 58);
        return { swatch: sw, text: te };
    }

    function buildUI() {

        win = new Window("palette", TITLE, undefined, { resizeable: false });
        win.orientation = "column";
        win.alignChildren = ["fill", "top"];
        win.margins = 12;
        win.spacing = 8;

        teStatus = makeInfoText(win, 320, 56);

        var p1 = win.add("panel", undefined, p1Title());
        panel1 = p1;
        p1.orientation = "column";
        p1.alignChildren = ["fill", "top"];
        p1.margins = 10;
        p1.spacing = 6;

        p1.add("statictext", undefined, "在画布上选中对象后，再回来点下面的按钮");

        var rowBtn1 = p1.add("group");
        rowBtn1.alignment = ["left", "top"];
        var btnA = rowBtn1.add("button", undefined, "取样 → 设为 A");
        var btnB = rowBtn1.add("button", undefined, "取样 → 设为 B");
        btnA.preferredSize = [142, 26];
        btnB.preferredSize = [142, 26];
        btnA.helpTip = "把当前选中对象的颜色记为 A（基准色）";
        btnB.helpTip = "把当前选中对象的颜色记为 B（目标色）";

        var btnBoth = p1.add("button", undefined, "自动：选 2 个对象 → 下层 A / 上层 B");
        btnBoth.preferredSize = [270, 26];

        var blockA = makeColorBlock(p1);
        swA = blockA.swatch; teA = blockA.text;

        var blockB = makeColorBlock(p1);
        swB = blockB.swatch; teB = blockB.text;

        var rowSwap = p1.add("group");
        rowSwap.alignment = ["left", "top"];
        var btnSwap = rowSwap.add("button", undefined, "⇄  交换 A / B");
        btnSwap.preferredSize = [150, 24];
        btnSwap.helpTip = "A 和 B 对调，Δ 同时取反";
        rowSwap.add("statictext", undefined, "Δ 会取反");

        var p2 = win.add("panel", undefined, " 2  差值  Δ = B − A ");
        p2.orientation = "column";
        p2.alignChildren = ["fill", "top"];
        p2.margins = 10;
        p2.spacing = 6;

        var rowMode = p2.add("group");
        rbRGB = rowMode.add("radiobutton", undefined, "RGB");
        rbHSB = rowMode.add("radiobutton", undefined, "HSB");
        rbCMYK = rowMode.add("radiobutton", undefined, "CMYK");
        rbRGB.value = true;

        var grid = p2.add("group");
        grid.orientation = "column";
        grid.alignChildren = ["left", "top"];
        grid.spacing = 4;
        var rowF1 = grid.add("group");
        var rowF2 = grid.add("group");

        for (var i = 0; i < 4; i++) {
            var host = (i < 2) ? rowF1 : rowF2;
            var cell = host.add("group");
            cell.spacing = 3;
            chk[i] = cell.add("checkbox", undefined, "");
            chk[i].value = true;
            chk[i].preferredSize = [52, 20];
            chk[i].helpTip = "取消勾选则不偏移这个通道";
            chk[i].onClick = (function (idx) {
                return function () {
                    try { flds[idx].enabled = chk[idx].value; } catch (e) { }
                };
            })(i);
            flds[i] = cell.add("edittext", undefined, "0");
            flds[i].preferredSize = [62, 20];
            flds[i].justify = "center";
        }

        var rowRc = p2.add("group");
        var btnRecalc = rowRc.add("button", undefined, "重算差值");
        btnRecalc.preferredSize = [88, 22];
        var btnCopy = rowRc.add("button", undefined, "复制 Δ");
        btnCopy.preferredSize = [70, 22];
        btnCopy.helpTip = "把当前模式的差值复制到系统剪贴板";
        rowRc.add("statictext", undefined, "手改任意格");

        lblD1 = p2.add("statictext", undefined, "ΔRGB  —　　ΔHSB  —");
        lblD2 = p2.add("statictext", undefined, "ΔCMYK  —");

        var p3 = win.add("panel", undefined, " 3  应用到选中对象 ");
        p3.orientation = "column";
        p3.alignChildren = ["fill", "top"];
        p3.margins = 10;
        p3.spacing = 6;

        p3.add("statictext", undefined, "先在画布选中要改色的对象，再点下面的按钮");

        var rowSlot = p3.add("group");
        cbFill = rowSlot.add("checkbox", undefined, "填充");
        cbStroke = rowSlot.add("checkbox", undefined, "描边");
        cbFill.value = true;
        cbStroke.value = true;

        var rowSpot = p3.add("group");
        rowSpot.add("statictext", undefined, "专色：");
        ddSpot = rowSpot.add("dropdownlist", undefined, [
            "跳过（保留专色）",
            "转印刷色后偏移（仅所选对象）",
            "偏移专色本身（影响全文档）"
        ]);
        ddSpot.selection = 0;
        ddSpot.preferredSize = [214, 22];
        ddSpot.helpTip = "第三项会改专色色板，文档里所有用到它的对象一起变";

        var rowAct = p3.add("group");
        btnApply = rowAct.add("button", undefined, "应用偏移 Δ");
        btnAbs = rowAct.add("button", undefined, "改为 B 的颜色");
        btnUndo = rowAct.add("button", undefined, "撤销");
        btnApply.preferredSize = [112, 26];
        btnAbs.preferredSize = [112, 26];
        btnUndo.preferredSize = [62, 26];

        /* ---------- 事件 ---------- */

        btnA.onClick = guard(function () { doSample("A"); });
        btnB.onClick = guard(function () { doSample("B"); });
        btnBoth.onClick = guard(function () { doSample("BOTH"); });
        btnSwap.onClick = guard(function () { doSwap(); });

        rbRGB.onClick = guard(function () { syncRadios("RGB"); refreshUI(true); });
        rbHSB.onClick = guard(function () { syncRadios("HSB"); refreshUI(true); });
        rbCMYK.onClick = guard(function () { syncRadios("CMYK"); refreshUI(true); });

        btnRecalc.onClick = guard(function () {
            if (!state.A || !state.B || !state.A.ok || !state.B.ok) {
                setStatus("⚠ A 或 B 还没有有效颜色。\n先取样，或直接在面板 2 里手输差值。");
                return;
            }
            recomputeDelta();
            refreshUI(true);
            setStatus("✔ 已按当前 A / B 重算差值。");
        });

        btnCopy.onClick = guard(function () { doCopy(); });
        btnApply.onClick = guard(function () { doApply(false); });
        btnAbs.onClick = guard(function () { doApply(true); });
        btnUndo.onClick = guard(function () { doUndo(); });

        win.onShow = function () {
            try { refreshUI(false); } catch (e) { }
        };

        try { win.center(); } catch (e5) { }
        win.show();

        setStatus("正在连接 Illustrator…");
        sendMain("AIColorDelta.ping()", function (raw) {
            var r = parseResult(raw);
            if (!r || r.status !== "ok") {
                setStatus("⚠ 无法读取文档状态：" + ((r && r.msg) ? r.msg : "BridgeTalk 无响应") +
                          "\n请确认 Illustrator 里有打开的文档。");
                return;
            }
            if (!defaultModeSet) {
                syncRadios(r.space === "CMYK" ? "CMYK" : "RGB");
                defaultModeSet = true;
                refreshUI(false);
            }
            setStatus("已连接：" + r.doc + "（当前选中 " + r.sel + " 个）\n" +
                      "① 选中对象 → 「设为 A」　② 换对象 → 「设为 B」\n" +
                      "③ 选中要改的对象 → 「应用偏移 Δ」");
        });
    }

    function refreshUI(fillFields) {
        var rgbA = (state.A && state.A.ok) ? state.A.rgb : [255, 255, 255];
        var rgbB = (state.B && state.B.ok) ? state.B.rgb : [255, 255, 255];

        swA.swatchRGB = rgbA;
        swB.swatchRGB = rgbB;
        paintSwatch(swA);
        paintSwatch(swB);

        teA.text = colorText(state.A, "A");
        teB.text = colorText(state.B, "B");

        var dRGB = state.delta.RGB;
        var dHSB = state.delta.HSB;
        var dCMYK = state.delta.CMYK;
        if (state.A && state.B && state.A.ok && state.B.ok) {
            lblD1.text = "ΔRGB  " + fm(dRGB[0], 0) + ", " + fm(dRGB[1], 0) + ", " + fm(dRGB[2], 0) +
                         "　　ΔHSB  " + fm(dHSB[0], 0) + ", " + fm(dHSB[1], 0) + ", " + fm(dHSB[2], 0);
            lblD2.text = "ΔCMYK  " + fm(dCMYK[0], 1) + ", " + fm(dCMYK[1], 1) + ", " +
                         fm(dCMYK[2], 1) + ", " + fm(dCMYK[3], 1);
        } else {
            lblD1.text = "ΔRGB  —　　ΔHSB  —";
            lblD2.text = "ΔCMYK  —";
        }

        var labels = fieldLabels();
        var dec = fieldDecimals();
        var m = mode();
        var d = state.delta[m];
        var used = (m === "CMYK") ? 4 : 3;

        for (var i = 0; i < 4; i++) {
            chk[i].text = labels[i];
            flds[i].visible = (i < used);
            chk[i].visible = (i < used);
            if (i < used) { flds[i].enabled = chk[i].value; }
            if (fillFields && i < used && d) {
                flds[i].text = fm(d[i], dec);
            }
        }

        try { panel1.text = p1Title(); } catch (e6) { }
        try { win.layout.layout(true); } catch (e3) { }
        try { win.update(); } catch (e4) { }
    }

    function readDeltaFromUI() {
        var m = mode();
        var n = (m === "CMYK") ? 4 : 3;
        var out = [];
        for (var i = 0; i < n; i++) {
            out.push(parseNum(flds[i].text, 0));
        }
        return out;
    }

    function maskStr() {
        var m = mode();
        var n = (m === "CMYK") ? 4 : 3;
        var out = [];
        for (var i = 0; i < n; i++) { out.push(chk[i].value ? "1" : "0"); }
        return out.join(",");
    }

    // 写系统剪贴板：Windows 用 VBS 起 PowerShell 的 Set-Clipboard（无窗口、支持中文），
    // macOS 用 pbcopy。失败返回 false，由调用方降级显示内容。
    function setClipboard(txt) {
        var tmp = Folder.temp.fsName;
        var tf = new File(tmp + "/ColorDelta_clip.txt");
        tf.encoding = "UTF-8";
        if (!tf.open("w")) { return false; }
        tf.write(txt);
        tf.close();

        if ($.os.indexOf("Windows") >= 0) {
            var vbs = new File(tmp + "/ColorDelta_clip.vbs");
            if (!vbs.open("w")) { return false; }

            // 握手文件：PowerShell 写成功后再落这个标记，脚本据此判断到底成没成
            var okPath = tmp + "/ColorDelta_clip.ok";
            var okFile = new File(okPath);
            try { if (okFile.exists) { okFile.remove(); } } catch (e00) { }

            var psCmd = "Set-Clipboard -Value ([IO.File]::ReadAllText('" + tf.fsName + "', [Text.Encoding]::UTF8))";
            vbs.write('Set sh = CreateObject("WScript.Shell")\r\n');
            vbs.write('rc = sh.Run("powershell -NoProfile -WindowStyle Hidden -Command " & Chr(34) & "' + psCmd + '" & Chr(34), 0, True)\r\n');
            vbs.write('If rc = 0 Then\r\n');
            vbs.write('  Set fso = CreateObject("Scripting.FileSystemObject")\r\n');
            vbs.write('  Set ts = fso.CreateTextFile("' + okPath + '", True)\r\n');
            vbs.write('  ts.WriteLine "ok"\r\n');
            vbs.write('  ts.Close\r\n');
            vbs.write('End If\r\n');
            vbs.close();

            vbs.execute();
            var waited = 0;
            var okNow = false;
            while (waited < 2500) {
                try { okNow = new File(okPath).exists; } catch (e03) { okNow = false; }
                if (okNow) { break; }
                try { $.sleep(50); } catch (e02) { break; }
                waited += 50;
            }
            return okNow;
        }

        var sh = new File(tmp + "/ColorDelta_clip.sh");
        if (!sh.open("w")) { return false; }
        sh.write("#!/bin/sh\npbcopy < \"" + tf.fsName + "\"\n");
        sh.close();
        var ok2 = sh.execute();
        try { $.sleep(300); } catch (e1) { }
        return ok2;
    }

    function doCopy() {
        var m = mode();
        var labels = fieldLabels();
        var dec = fieldDecimals();
        var d = readDeltaFromUI();
        var n = (m === "CMYK") ? 4 : 3;
        var parts = [];
        var off = [];
        for (var i = 0; i < n; i++) {
            parts.push(labels[i] + " " + fm(d[i], dec));
            if (!chk[i].value) { off.push(labels[i]); }
        }
        var txt = "Δ" + m + ": " + parts.join("  ");
        if (off.length) { txt += "   (未勾选 " + off.join("/") + ")"; }

        if (setClipboard(txt)) {
            setStatus("✔ 已复制到剪贴板：\n" + txt);
        } else {
            setStatus("⚠ 复制失败（系统剪贴板不可用）。\n复制内容：" + txt);
        }
    }

    /* =========================================================
       8. 动作（全部经 BridgeTalk 交给主引擎）
       ========================================================= */

    function doSwap() {
        if ((!state.A || !state.A.ok) && (!state.B || !state.B.ok)) {
            setStatus("⚠ A、B 都还没取到颜色，没有可交换的。");
            return;
        }
        var t = state.A;
        state.A = state.B;
        state.B = t;
        recomputeDelta();
        refreshUI(true);
        setStatus("✔ 已交换 A / B，Δ 已取反。\nA = " + ((state.A && state.A.ok) ? state.A.itemDesc : "空") +
                  "　B = " + ((state.B && state.B.ok) ? state.B.itemDesc : "空"));
    }

    function doSample(which) {
        if (!beginTask("取样")) { return; }
        setStatus("读取中…");

        sendMain('AIColorDelta.sample("' + which + '")', function (raw) {
            busy = false;
            var r = parseResult(raw);
            if (!r || r.status !== "ok") {
                setStatus("⚠ " + ((r && r.msg) ? r.msg : "读取失败（BridgeTalk 无响应）") +
                          "\n确认对象已在画布上被选中，然后再点按钮。");
                return;
            }

            if (r.Argb) { state.A = infoFrom(r, "A"); }
            if (r.Brgb) { state.B = infoFrom(r, "B"); }
            recomputeDelta();
            refreshUI(true);

            if (which === "A") {
                setStatus("✔ 已取 A（基准）：" + state.A.itemDesc + " · " + slotName(state.A) + "\n" +
                          shortColor(state.A) + "\n下一步：选中 B 对象，点「取样 → 设为 B」。");
            } else if (which === "B" && (!state.A || !state.A.ok)) {
                setStatus("✔ 已取 B（目标）：" + state.B.itemDesc + " · " + slotName(state.B) + "\n" +
                          shortColor(state.B) + "\nA 还没取，Δ 暂时为 0。");
            } else if (which === "B") {
                setStatus("✔ 已取 B（目标）：" + state.B.itemDesc + " · " + slotName(state.B) + "\n" +
                          "Δ 已算出。下一步：选中要改色的对象，点「应用偏移 Δ」。");
            } else {
                setStatus("✔ 已取 A = 下层所选对象，B = 上层所选对象。\n" +
                          "Δ 已算出。下一步：选中要改色的对象，点「应用偏移 Δ」。");
            }
        });
    }

    function doApply(absolute) {
        if (!beginTask("应用")) { return; }
        if (!state.A || !state.A.ok) {
            setStatus("⚠ 还没取 A（基准色）。\n先用「取样 → 设为 A」取一个基准色。");
            return;
        }
        if (absolute && (!state.B || !state.B.ok)) {
            setStatus("⚠ 还没取 B（目标色）。");
            return;
        }
        if (!cbFill.value && !cbStroke.value) {
            setStatus("⚠ 填充和描边都没勾选，没有可改的东西。");
            return;
        }
        if (maskStr().indexOf("1") < 0) {
            setStatus("⚠ 4 个通道全被取消了，没有可偏移的分量。\n至少勾选一个通道。");
            return;
        }

        var m = mode();
        var d = readDeltaFromUI();

        var params = [
            "mode=" + m,
            "d=" + numsToStr(d, 2),
            "abs=" + (absolute ? "1" : "0"),
            "fill=" + (cbFill.value ? "1" : "0"),
            "stroke=" + (cbStroke.value ? "1" : "0"),
            "spot=" + String(ddSpot.selection ? ddSpot.selection.index : 0),
            "ch=" + maskStr(),
            "Brgb=" + (state.B && state.B.ok ? numsToStr(state.B.rgb, 0) : "0,0,0"),
            "Bcmyk=" + (state.B && state.B.ok ? numsToStr(state.B.cmyk, 2) : "0,0,0,0")
        ].join("\t");

        setStatus("应用中…");

        sendMain('AIColorDelta.apply("' + encodeURIComponent(params) + '")', function (raw) {
            busy = false;
            var r = parseResult(raw);
            if (!r || r.status !== "ok") {
                setStatus("⚠ " + ((r && r.msg) ? r.msg : "应用失败（BridgeTalk 无响应）"));
                return;
            }
            var msg = (absolute ? "✔ 已改为 B 的颜色：" : "✔ 已按 Δ 偏移：") +
                      r.fill + " 个填充 / " + r.stroke + " 个描边";
            if (+r.spotDef) {
                msg += "\n专色定义已偏移：" + String(r.spotNames || "").split("|").join("、");
            }
            var tail = [];
            if (+r.spot) { tail.push("跳过专色 " + r.spot); }
            if (+r.spotConv) { tail.push("专色转印刷色 " + r.spotConv); }
            if (+r.spotRef && !+r.spotDef) { tail.push("专色 " + r.spotRef + " 处未改动"); }
            if (+r.unsupported) { tail.push("跳过渐变/图案 " + r.unsupported); }
            if (+r.fail) { tail.push("失败 " + r.fail); }
            if (tail.length) { msg += "\n（" + tail.join("，") + "）"; }
            msg += "\n如需回退：Ctrl/Cmd+Z 或点「撤销」。";
            setStatus(msg);
        });
    }

    function doUndo() {
        if (!beginTask("撤销")) { return; }
        sendMain("AIColorDelta.undo()", function (raw) {
            busy = false;
            var r = parseResult(raw);
            if (!r || r.status !== "ok") {
                setStatus("⚠ " + ((r && r.msg) ? r.msg : "撤销失败"));
                return;
            }
            setStatus("已执行一次撤销。若没完全回退，请再按 Ctrl/Cmd+Z。");
        });
    }

    /* =========================================================
       9. 启动
       ========================================================= */
    try {
        buildUI();
        g.__aiColorDeltaWin = win;
    } catch (err) {
        alert("ColorDelta 启动失败：\n" + err.message + "\n行号：" + err.line);
    }

})();
