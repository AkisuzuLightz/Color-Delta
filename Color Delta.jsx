/**
 * ============================================================
 *  Color Delta 0.9.4  |  Illustrator 色差取样 / 偏移面板
 * ------------------------------------------------------------
 *  做什么
 *    两个对象的色差 Δ = 目标 − 源，原样叠加到其它对象上。
 *    搬的是「色差」而不是「颜色」：各对象保留自身明暗关系，整体平移一格。
 *
 *  功能
 *    1) 取样源色彩（基准）/ 目标色彩，同时给出 RGB / HSB / CMYK 三套数值
 *    2) 差值由「计算」得出（取样不会自动算），可手改、可按通道勾选（RGB/HSB 3 个，CMYK 4 个）、可一键复制；
 *       切换 HSB/RGB/CMYK 时按框内数值换算
 *    3) 应用：填充 / 描边，范围筛选（路径 / 文本 / 编组），专色三档（跳过 / 转印刷色 / 改色板），
 *       并对跳过项给出诊断（类型 / 渐变 / 写入失败）
 *    4) 交换源 / 目标（交换后点「计算」即得反方向差值）；复合形状可选先展开再处理
 *
 *  适用
 *    Illustrator CC 2019 ~ 2026，Windows / macOS
 *
 *  安装
 *    Win : <AI安装目录>\Presets\zh_CN\脚本\Color Delta.jsx
 *          (英文版放 Presets\en_US\Scripts\)
 *    Mac : /Applications/Adobe Illustrator 2026/Presets.localized/zh_CN/脚本/
 *    然后：文件 > 脚本 > Color Delta
 *    (未放进上面目录时用 文件 > 脚本 > 其他脚本… 选择本文件)
 *
 *  变更
 *    0.9.4  Lab 模式也加「ⓘ」悬停警告（说明色域裁剪与往返误差，与 CMYK 一致）。
 *    0.9.3  Lab 换算改走 app.convertSampleColor（ICC），取不到回退自写公式。
 *    0.6.5  取样块改为带边框 panel；复制按钮垂直居中；通道数值等宽对齐（类似制表符）。
 *    0.6.0  取样区改为上下堆叠：每块 = 色块左边 + 数值区右边（分组更清晰），
 *           「取样」按钮置于色块下方，两块的「交换」按钮单独居中一行；
 *           面板内所有显示名统一为「Color Delta」（带空格，与文件名一致）。
 *           另：把本脚本复制一份到 AI 脚本目录便于测试（见 SPEC §12.6）。
 *
 *  三步
 *    1) 画布选中参考对象   -> 「取样源色彩」
 *    2) 画布选中目标对象   -> 「取样目标色彩」   (差值不自动算，需要时点「计算」)
 *    3) 点「计算」得到差值（或手输） -> 画布选中要改的对象 -> 「应用」
 *    关键：先在画布选，再点按钮。点画布本身不会触发脚本。
 *
 *  代码结构
 *    0 基础工具   1 色彩换算   2 读取颜色   3 DOM 读写
 *    4 主引擎 API 5 通信       6 面板状态   7 UI
 *    8 动作       9 启动
 *
 * 【为什么必须有 BridgeTalk】
 *    ScriptUI palette 不能直接访问文档：在面板按钮回调里读 app.activeDocument
 *    会抛 "there is no document"（AI 十多年未修的已知限制）。
 *    所以业务逻辑挂在主引擎的 $.global.AIColorDelta 上，面板只负责发消息、收结果。
 *
 * 【为什么取样 / 应用后面板要重建】
 *    面板接收 BridgeTalk 回调时，AI 会把重绘推迟到窗口重新激活，update() 无效。
 *    重建控件是唯一稳定的触发方式（只清空子控件，不销毁窗口，否则会崩）。
 *    交换、计算、勾选都发生在点击事件里（同步），直接刷新即可，不重建。
 *
 *  文件必须以 UTF-8 with BOM 保存，否则中文在 Windows 下乱码。
 * ============================================================
 */

#target illustrator
#targetengine "main"

(function () {

    var VERSION = "0.9.4";
    var TITLE = "Color Delta v" + VERSION;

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

    // RGB(0~255) -> HEX：#RRGGBB（大写）
    function rgb2hex(rgb) {
        var out = "#";
        for (var i = 0; i < 3; i++) {
            var v = Math.round(clamp(rgb[i], 0, 255));
            var h = v.toString(16).toUpperCase();
            if (h.length < 2) { h = "0" + h; }
            out += h;
        }
        return out;
    }

    // RGB(0~255) -> CIE Lab。优先用 AI 的 app.convertSampleColor（跟随文档 ICC，更准）；
    // 面板上下文/引擎不可用时退回自写近似公式（sRGB、D65）。
    function rgb2lab(rgb) {
        if (!rgb) { return [0, 0, 0]; }
        var out = conv(SPACE_RGB, [rgb[0], rgb[1], rgb[2]], SPACE_LAB);
        if (out && out.length >= 3) { return [out[0], out[1], out[2]]; }
        return rgb2labFallback(rgb);
    }

    // 自写近似：RGB(0~255) -> CIE Lab（sRGB、D65）。仅作回退/面板显示。
    function rgb2labFallback(rgb) {
        var r = rgb[0] / 255, g = rgb[1] / 255, b = rgb[2] / 255;
        r = (r > 0.04045) ? Math.pow((r + 0.055) / 1.055, 2.4) : (r / 12.92);
        g = (g > 0.04045) ? Math.pow((g + 0.055) / 1.055, 2.4) : (g / 12.92);
        b = (b > 0.04045) ? Math.pow((b + 0.055) / 1.055, 2.4) : (b / 12.92);
        // sRGB -> XYZ（D65）
        var X = (r * 0.4124 + g * 0.3576 + b * 0.1805) / 0.95047;
        var Y = (r * 0.2126 + g * 0.7152 + b * 0.0722) / 1.00000;
        var Z = (r * 0.0193 + g * 0.1192 + b * 0.9505) / 1.08883;
        function f(t) { return (t > 0.008856) ? Math.pow(t, 1 / 3) : (7.787 * t + 16 / 116); }
        var fx = f(X), fy = f(Y), fz = f(Z);
        var L = 116 * fy - 16;
        var a = 500 * (fx - fy);
        var bb = 200 * (fy - fz);
        return [L, a, bb];
    }

    // CIE Lab -> RGB(0~255)。优先 app.convertSampleColor（ICC）；不可用则回退自写近似公式。
    function lab2rgb(lab) {
        var out = conv(SPACE_LAB, [lab[0], lab[1], lab[2]], SPACE_RGB);
        if (out && out.length >= 3) { return toRgbInt([out[0], out[1], out[2]]); }
        return lab2rgbFallback(lab);
    }

    // 自写近似：CIE Lab -> RGB（rgb2labFallback 的逆运算；sRGB、D65）。返回 0~255 整数数组。
    function lab2rgbFallback(lab) {
        var L = lab[0], A = lab[1], B = lab[2];
        var fy = (L + 16) / 116;
        var fx = fy + A / 500;
        var fz = fy - B / 200;
        function finv(t) { var t3 = t * t * t; return (t3 > 0.008856) ? t3 : (t - 16 / 116) / 7.787; }
        var X = finv(fx) * 0.95047;
        var Y = finv(fy) * 1.00000;
        var Z = finv(fz) * 1.08883;
        // XYZ(D65) -> 线性 sRGB
        var rl = X * 3.2406 + Y * (-1.5372) + Z * (-0.4986);
        var gl = X * (-0.9689) + Y * 1.8758 + Z * 0.0415;
        var bl = X * 0.0557 + Y * (-0.2040) + Z * 1.0570;
        function gam(v) { return (v > 0.0031308) ? (1.055 * Math.pow(v, 1 / 2.4) - 0.055) : (12.92 * v); }
        return [
            clamp(Math.round(gam(rl) * 255), 0, 255),
            clamp(Math.round(gam(gl) * 255), 0, 255),
            clamp(Math.round(gam(bl) * 255), 0, 255)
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
            rgb: [0, 0, 0], cmyk: [0, 0, 0, 100], hsb: [0, 0, 0], lab: [0, 0, 0],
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
        info.lab = rgb2lab(rgb);
        info.ok = true;

        if (info.nativeModel === "CMYK") { info.assign = "CMYK"; }
        else if (info.nativeModel === "RGB") { info.assign = "RGB"; }
        else { info.assign = docIsCMYK() ? "CMYK" : "RGB"; }
        return info;
    }

    /* =========================================================
       3. DOM 读写
       ========================================================= */

    function itemTypeName(obj) {
        try { return obj.typename; } catch (e) { return ""; }
    }

    // 复合形状在脚本里是 PluginItem，子路径不暴露，只能先展开成复合路径
    // 递归找出选区里的所有 PluginItem（复合形状、描摹、封套等）
    function gatherPlugins(items, out) {
        for (var i = 0; i < items.length; i++) {
            var it = items[i];
            var tn = itemTypeName(it);
            if (tn === "PluginItem") { out.push(it); continue; }
            if (tn === "GroupItem") {
                try { gatherPlugins(it.pageItems, out); } catch (e0) { }
            }
        }
    }

    // 复合形状在脚本里是 PluginItem，子路径不暴露，只能先展开成复合路径
    function expandPlugins(doc, sel, f) {
        var res = { sel: sel, count: 0, found: 0 };
        try {
            var plugs = [], keep = [], topCount = 0;
            for (var i = 0; i < sel.length; i++) {
                var it = sel[i];
                var tn = itemTypeName(it);
                if (tn === "PluginItem") { plugs.push(it); topCount++; }
                else {
                    keep.push(it);
                    if (tn === "GroupItem" && f.group) { try { gatherPlugins(it.pageItems, plugs); } catch (e0) { } }
                }
            }
            res.found = plugs.length;
            if (plugs.length === 0) { return res; }

            try { doc.selection = null; } catch (e1) { }
            var okSel = 0;
            for (var j = 0; j < plugs.length; j++) {
                try { plugs[j].selected = true; okSel++; } catch (e2) { }
            }
            if (okSel === 0) { return res; }

            app.executeMenuCommand("expandStyle");

            var result = [];
            for (var k = 0; k < keep.length; k++) { result.push(keep[k]); }
            if (topCount > 0) {
                var after = doc.selection;
                if (after) { for (var m = 0; m < after.length; m++) { result.push(after[m]); } }
            }

            var left = [];
            try { gatherPlugins(result, left); } catch (e3) { }
            res.count = (plugs.length > left.length) ? (plugs.length - left.length) : 0;

            try {
                doc.selection = null;
                for (var n = 0; n < result.length; n++) { try { result[n].selected = true; } catch (e4) { } }
            } catch (e5) { }
            res.sel = result;
            return res;
        } catch (e6) {
            res.sel = sel;
            return res;
        }
    }

    function typeSummary(m) {
        var out = [];
        for (var k in m) {
            if (m.hasOwnProperty(k)) { out.push(k + ((m[k] > 1) ? ("×" + m[k]) : "")); }
        }
        return out.join("、");
    }

    // 取色：文本的填充挂在不同层级，逐层兜底；其它对象直接读属性
    function getColor(obj, slot) {
        if (!obj) { return null; }
        var c = null;
        var tn = itemTypeName(obj);

        if (tn === "TextFrame" || tn === "TextPath") {
            try {
                var ca = obj.textRange.characterAttributes;
                c = (slot === "fill") ? ca.fillColor : ca.strokeColor;
                if (c) { return c; }
            } catch (e1) { }
            try {
                var tr = obj.textRange;
                c = (slot === "fill") ? tr.fillColor : tr.strokeColor;
                if (c) { return c; }
            } catch (e2) { }
            try {
                var ch = obj.characters[0];
                c = (slot === "fill") ? ch.fillColor : ch.strokeColor;
                if (c) { return c; }
            } catch (e3) { }
            return null;
        }

        try { c = (slot === "fill") ? obj.fillColor : obj.strokeColor; } catch (e4) { c = null; }
        if (c && c.typename !== "NoColor") { return c; }

        // 复合路径：主对象的颜色读不到时，退到子路径
        if (tn === "CompoundPathItem") {
            try {
                var kids = obj.pathItems;
                if (kids && kids.length) {
                    var ck = (slot === "fill") ? kids[0].fillColor : kids[0].strokeColor;
                    if (ck) { return ck; }
                }
            } catch (e5) { }
        }
        return c;
    }

    function setColor(obj, slot, color) {
        var tn = itemTypeName(obj);
        if (tn === "TextFrame" || tn === "TextPath") {
            try {
                var ca = obj.textRange.characterAttributes;
                if (slot === "fill") { ca.fillColor = color; } else { ca.strokeColor = color; }
                return true;
            } catch (e1) { }
            try {
                var tr = obj.textRange;
                if (slot === "fill") { tr.fillColor = color; } else { tr.strokeColor = color; }
                return true;
            } catch (e2) { }
            return false;
        }
        if (tn === "CompoundPathItem") {
            var okd = false;
            try { if (slot === "fill") { obj.fillColor = color; } else { obj.strokeColor = color; } okd = true; } catch (eA) { }
            try { if (slot === "fill") { obj.filled = true; } else { obj.stroked = true; } } catch (eB) { }
            try {
                var ks = obj.pathItems;
                if (ks) {
                    for (var ki = 0; ki < ks.length; ki++) {
                        try {
                            if (slot === "fill") { ks[ki].fillColor = color; ks[ki].filled = true; }
                            else { ks[ki].strokeColor = color; ks[ki].stroked = true; }
                        } catch (eC) { }
                    }
                }
            } catch (eD) { }
            return okd;
        }

        try {
            if (slot === "fill") { obj.fillColor = color; } else { obj.strokeColor = color; }
            return true;
        } catch (e3) {
            return false;
        }
    }

    function collectTargets(items, out, f, seen) {
        for (var i = 0; i < items.length; i++) {
            var it = items[i];
            var tn = "";
            try { tn = it.typename; } catch (e) { continue; }
            if (tn === "GroupItem") {
                if (f.group) { collectTargets(it.pageItems, out, f, seen); }
                continue;
            }
            if (tn === "TextFrame" || tn === "TextPath") {
                if (!f.text) { continue; }
            } else if (tn === "PathItem" || tn === "CompoundPathItem") {
                if (!f.path) { continue; }
            }
            try { if (it.locked || it.hidden) { continue; } } catch (e2) { }
            // 同一个对象只处理一次：（展开复合形状后，组与展开结果可能重叠）
            // 用对象同一性比较，不依赖 uuid（旧版本没有这个属性）
            var dup = false;
            for (var si = 0; si < seen.arr.length; si++) {
                if (seen.arr[si] === it) { dup = true; break; }
            }
            if (dup) { continue; }
            seen.arr.push(it);
            out.push(it);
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
        out[prefix + "lab"] = numsToStr(info.lab, 1);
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
                return pack({ status: "err", code: "E01", msg: "Illustrator 里没有打开的文档" });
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
            return pack({ status: "err", code: "E01", msg: "读取文档状态失败：" + e.message });
        }
    };

    // 面板引擎访问不到 app.preferences（与读不到 activeDocument 同源），
    // 所以设置一律由主引擎落盘，面板只把串发过来
    AICD.setPref = function (paramStr) {
        try {
            var raw = decodeURIComponent(paramStr);
            app.preferences.setStringPreference(PREF_KEY, raw);
            return pack({ status: "ok" });
        } catch (e) {
            return pack({ status: "err", code: "E09", msg: "保存设置失败：" + e.message });
        }
    };

    // 把一种模式下的 Δ 换算成另一种：以参考色为基准，先按 Δ 偏移，再取新空间的差
    AICD.convertDelta = function (paramStr) {
        try {
            var p = parseParams(decodeURIComponent(paramStr));
            var from = p.from || "RGB";
            var to = p.to || "RGB";
            var d = parseNums(p.d, 4);
            var refRgb = parseNums(p.rr, 3);
            var ref = {
                rgb: refRgb,
                cmyk: parseNums(p.rc, 4),
                hsb: rgb2hsb(refRgb),
                lab: rgb2lab(refRgb),
                assign: (p.ra === "CMYK") ? "CMYK" : "RGB"
            };

            var res = computeTarget(ref, from, d);
            var rgb2 = (res.model === "CMYK") ? cmyk2rgb(res.vals) : toRgbInt(res.vals);
            var out;
            if (to === "CMYK") {
                var c2 = (res.model === "CMYK") ? res.vals : rgb2cmyk(rgb2);
                out = [c2[0] - ref.cmyk[0], c2[1] - ref.cmyk[1], c2[2] - ref.cmyk[2], c2[3] - ref.cmyk[3]];
            } else if (to === "HSB") {
                var h2 = rgb2hsb(rgb2);
                out = [wrap180(h2[0] - ref.hsb[0]), h2[1] - ref.hsb[1], h2[2] - ref.hsb[2]];
            } else if (to === "LAB") {
                var l2 = rgb2lab(rgb2);
                out = [l2[0] - ref.lab[0], l2[1] - ref.lab[1], l2[2] - ref.lab[2]];
            } else {
                out = [rgb2[0] - ref.rgb[0], rgb2[1] - ref.rgb[1], rgb2[2] - ref.rgb[2]];
            }
            return pack({ status: "ok", d: numsToStr(out, 2) });
        } catch (e) {
            return pack({ status: "err", code: "E09", msg: "差值换算失败：" + e.message });
        }
    };

    AICD.sample = function (which) {
        try {
            var doc = app.activeDocument;
            if (!doc) { return pack({ status: "err", code: "E01", msg: "没有可用的文档" }); }
            var sel = doc.selection;
            if (!sel || sel.length === 0) {
                return pack({
                    status: "err",
                    code: "E02",
                    msg: "画布上没有选中任何对象（当前文档：" + doc.name + "）"
                });
            }

            // 取样只取选区最上层的那一个对象（AI 的 selection 是「前 -> 后」排序）
            var itemA = null, itemB = null;
            if (which === "A") { itemA = sel[0]; } else { itemB = sel[0]; }

            var out = { status: "ok", sel: sel.length };

            if (itemA) {
                var ia = sampleFrom(itemA, "AUTO");
                if (!ia) {
                    return pack({ status: "err", code: "E03", msg: "源色彩对象上没有可读的颜色（类型：" + itemTypeName(itemA) + "）" });
                }
                if (!ia.ok) {
                    return pack({ status: "err", code: "E04", msg: "源色彩对象取到的是「" + ia.kind + "」，不能参与偏移" });
                }
                mergeInfo(out, "A", ia);
            }

            if (itemB) {
                var ib = sampleFrom(itemB, "AUTO");
                if (!ib) {
                    return pack({ status: "err", code: "E03", msg: "目标色彩对象上没有可读的颜色（类型：" + itemTypeName(itemB) + "）" });
                }
                if (!ib.ok) {
                    return pack({ status: "err", code: "E04", msg: "目标色彩对象取到的是「" + ib.kind + "」，不能参与偏移" });
                }
                mergeInfo(out, "B", ib);
            }

            return pack(out);
        } catch (e) {
            return pack({ status: "err", code: "E09", msg: "取样失败：" + e.message });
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

    // 把 Δ 叠加到某个颜色上，按对象原本的色彩模式写回
    function computeTarget(info, m, delta) {
        var assign = info.assign || "RGB";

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
        } else if (m === "LAB") {
            rgb2 = lab2rgb([
                clamp(info.lab[0] + delta[0], 0, 100),
                clamp(info.lab[1] + delta[1], -128, 127),
                clamp(info.lab[2] + delta[2], -128, 127)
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
    function offsetSpotDefinition(spot, m, delta) {
        try {
            var info = readColor(spot.color);
            if (!info.ok) { return false; }
            var res = computeTarget(info, m, delta);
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
            if (!doc) { return pack({ status: "err", code: "E01", msg: "没有可用的文档" }); }
            var sel = doc.selection;
            if (!sel || sel.length === 0) {
                return pack({ status: "err", code: "E02", msg: "画布上没有选中要改色的对象" });
            }

            var m = p.mode || "RGB";
            var delta = parseNums(p.d, 4);
            var mask = (p.ch === undefined || p.ch === "") ? [1, 1, 1, 1] : parseNums(p.ch, 4);
            for (var mi = 0; mi < 4; mi++) { if (!mask[mi]) { delta[mi] = 0; } }
            var useFill = (p.fill === "1");
            var useStroke = (p.stroke === "1");
            var spotMode = parseNum(p.spot, 0);   // 0 跳过 / 1 转印刷色 / 2 偏移专色定义
            var tp = p.tp || "111";
            var filt = { path: tp.charAt(0) === "1", text: tp.charAt(1) === "1", group: tp.charAt(2) === "1" };
            if (!useFill && !useStroke) {
                return pack({ status: "err", code: "E06", msg: "填充和描边都没勾选" });
            }

            var expFound = 0, expDone = 0;
            if (p.ex === "1") {
                var ex = expandPlugins(doc, sel, filt);
                sel = ex.sel;
                expFound = ex.found;
                expDone = ex.count;
                if (!sel || sel.length === 0) {
                    return pack({ status: "err", code: "E09", msg: "展开后选区为空" });
                }
            }

            var targets = [];
            collectTargets(sel, targets, filt, { arr: [] });

            var st = { fill: 0, stroke: 0, spot: 0, spotConv: 0, spotRef: 0, spotDef: 0, unsupported: 0, fail: 0 };
            var seenTypes = {};
            var pluginCount = 0;
            var dbg = [];
            for (var ti = 0; ti < targets.length; ti++) {
                var ttn = itemTypeName(targets[ti]);
                seenTypes[ttn] = (seenTypes[ttn] || 0) + 1;
                if (ttn === "PluginItem") { pluginCount++; }
            }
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
                    if (!col) {
                        if (dbg.length < 4) { dbg.push(itemTypeName(obj) + "/" + slot + ":读不到颜色"); }
                        continue;
                    }

                    var info = readColor(col);
                    if (!info.ok) {
                        if (info.isSpot) { st.spot++; }
                        else if (info.kind === "渐变" || info.kind === "图案") { st.unsupported++; if (dbg.length < 4) { dbg.push(itemTypeName(obj) + "/" + slot + ":" + info.kind); } }
                        else { if (dbg.length < 4) { dbg.push(itemTypeName(obj) + "/" + slot + ":" + info.kind); } }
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
                                if (offsetSpotDefinition(sp, m, delta)) {
                                    st.spotDef++;
                                    spotNames.push(key);
                                } else {
                                    st.fail++;
                                }
                            }
                            continue;
                        }
                    }

                    var res = computeTarget(info, m, delta);
                    var newCol = buildColor(res.model, res.vals);
                    if (setColor(obj, slot, newCol)) {
                        if (slot === "fill") { st.fill++; } else { st.stroke++; }
                    } else {
                        st.fail++;
                        if (dbg.length < 4) { dbg.push(itemTypeName(obj) + "/" + slot + ":写入失败"); }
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
                types: typeSummary(seenTypes),
                dbg: dbg.join("；"),
                plugin: pluginCount,
                expFound: expFound, expDone: expDone,
                unsupported: st.unsupported, fail: st.fail
            });
        } catch (e) {
            return pack({ status: "err", code: "E09", msg: "应用失败：" + e.message });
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
                setError("E10", msg);
                onDone(null);
            };
            if (!bt.send()) {
                setError("E10", "BridgeTalk 发送失败，请确认 Illustrator 已打开文档。");
                onDone(null);
            }
        } catch (e3) {
            setError("E10", "BridgeTalk 异常：" + e3.message);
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
        B: null
    };
    var busy = false;
    var busyAt = 0;
    var busyLabel = "";
    var defaultModeSet = false;

    // 只由「计算」调用：按当前模式给出 目标 − 源
    function deltaOf(m) {
        if (!state.A || !state.B || !state.A.ok || !state.B.ok) { return null; }
        var A = state.A, B = state.B;
        if (m === "RGB") {
            return [B.rgb[0] - A.rgb[0], B.rgb[1] - A.rgb[1], B.rgb[2] - A.rgb[2]];
        }
        if (m === "HSB") {
            return [wrap180(B.hsb[0] - A.hsb[0]), B.hsb[1] - A.hsb[1], B.hsb[2] - A.hsb[2]];
        }
        if (m === "LAB") {
            return [B.lab[0] - A.lab[0], B.lab[1] - A.lab[1], B.lab[2] - A.lab[2]];
        }
        return [B.cmyk[0] - A.cmyk[0], B.cmyk[1] - A.cmyk[1],
                B.cmyk[2] - A.cmyk[2], B.cmyk[3] - A.cmyk[3]];
    }

    // 面板侧（同步）把 from 模式的 Δ 换算到 to 模式：以参考色为基准，先偏移再取新空间之差。
    // 与主引擎的 AICD.convertDelta 同算法，但纯本地计算，供「复制」一次性输出所有模式用。
    function localConvertDelta(from, to, d, refRgb, refCmyk, refAssign) {
        var ref = {
            rgb: refRgb, cmyk: refCmyk,
            hsb: rgb2hsb(refRgb), lab: rgb2lab(refRgb),
            assign: refAssign
        };
        var res = computeTarget(ref, from, d);
        var rgb2 = (res.model === "CMYK") ? cmyk2rgb(res.vals) : toRgbInt(res.vals);
        if (to === "CMYK") {
            var c2 = (res.model === "CMYK") ? res.vals : rgb2cmyk(rgb2);
            return [c2[0] - ref.cmyk[0], c2[1] - ref.cmyk[1], c2[2] - ref.cmyk[2], c2[3] - ref.cmyk[3]];
        }
        if (to === "HSB") {
            var h2 = rgb2hsb(rgb2);
            return [wrap180(h2[0] - ref.hsb[0]), h2[1] - ref.hsb[1], h2[2] - ref.hsb[2]];
        }
        if (to === "LAB") {
            var l2 = rgb2lab(rgb2);
            return [l2[0] - ref.lab[0], l2[1] - ref.lab[1], l2[2] - ref.lab[2]];
        }
        return [rgb2[0] - ref.rgb[0], rgb2[1] - ref.rgb[1], rgb2[2] - ref.rgb[2]];
    }

    // 把主引擎回传的键值对还原成面板里的源 / 目标信息对象
    function infoFrom(r, p) {
        var rgb = parseNums(r[p + "rgb"], 3);
        return {
            ok: true,
            rgb: rgb,
            cmyk: parseNums(r[p + "cmyk"], 4),
            hsb: parseNums(r[p + "hsb"], 3),
            lab: (r[p + "lab"] ? parseNums(r[p + "lab"], 3) : rgb2lab(rgb)),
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

    var win, swA, swB, teA, teB, lbA, lbB;
    var rbRGB, rbHSB, rbCMYK, rbLAB;
    var chBox = null, pModeBox = null, curChk = [], curFlds = [], pendingMode = "", builtChMode = "";
    var teDE = null;   // Lab 模式的 ΔE 显示值（无方向、仅显示/复制，无勾选框）
    // 模式的唯一真相。AI 里的单选组不可靠（点一个不一定清掉别的），
    // 所以绝不从控件回读模式，只认这个变量；控件仅用于显示。
    var curMode = "RGB";
    var firstShow = true;
    var pendingDelta = null;   // 待回填的差值（模式换算结果 / 启动恢复 / 重置后的全零）
    // 每个模式缓存一份“算过 / 换过”的精确差值：HSB→RGB→HSB 时直接取回，
    // 不再反算一遍（输入框按显示位数取整，来回换算必然漂移）。手改数值即失效。
    var deltaCache = { HSB: null, RGB: null, CMYK: null, LAB: null };
    var fullReset = false;     // 重置进行中：重建时跳过旧快照与偏好写入

    /* ---- 设置持久化：key 用 colordelta.preferences，避免和别的脚本抢 app.preferences ---- */
    var PREF_KEY = "colordelta.preferences";
    var prefs = {
        mode: "", spot: 0,
        fill: true, stroke: true, path: true, text: true, group: true, expand: false,
        hsb: [true, true, true], rgb: [true, true, true], cmyk: [true, true, true, true], lab: [true, true, true],
        a: "", b: "",   // 源 / 目标色彩（含 RGB/CMYK/HSB、填充/描边、专色名、对象描述）
        d: ""           // 当前差值（4 个数值，含手改的）
    };

    function bitsToMask(str, n, def) {
        var out = [];
        for (var i = 0; i < n; i++) {
            out.push((str && str.length > i) ? (str.charAt(i) === "1") : def);
        }
        return out;
    }

    function maskToBits(arr) {
        var out = "";
        for (var i = 0; i < arr.length; i++) { out += arr[i] ? "1" : "0"; }
        return out;
    }

    // 把 A / B 信息压成一个串（字段间用 ~ 与 =，名称/描述做 URI 编码，避免和顶层 & 冲突）
    function infoToStr(info) {
        if (!info || !info.ok) { return ""; }
        return [
            "r=" + numsToStr(info.rgb, 0),
            "c=" + numsToStr(info.cmyk, 1),
            "h=" + numsToStr(info.hsb, 1),
            "s=" + (info.slot === "stroke" ? "stroke" : "fill"),
            "p=" + (info.isSpot ? "1" : "0"),
            "n=" + encodeURIComponent(info.spotName || ""),
            "t=" + fm(info.tint, 0),
            "d=" + encodeURIComponent(info.itemDesc || "")
        ].join("~");
    }

    function strToInfo(str) {
        if (!str) { return null; }
        var o = {
            ok: true, rgb: [0, 0, 0], cmyk: [0, 0, 0, 0], hsb: [0, 0, 0], lab: [0, 0, 0],
            slot: "fill", isSpot: false, spotName: "", tint: 100, itemDesc: ""
        };
        try {
            var parts = String(str).split("~");
            for (var i = 0; i < parts.length; i++) {
                var eq = parts[i].indexOf("=");
                if (eq <= 0) { continue; }
                var k = parts[i].substring(0, eq);
                var v = parts[i].substring(eq + 1);
                if (k === "r") { o.rgb = parseNums(v, 3); }
                else if (k === "c") { o.cmyk = parseNums(v, 4); }
                else if (k === "h") { o.hsb = parseNums(v, 3); }
                else if (k === "s") { o.slot = (v === "stroke") ? "stroke" : "fill"; }
                else if (k === "p") { o.isSpot = (v === "1"); }
                else if (k === "n") { o.spotName = decodeURIComponent(v); }
                else if (k === "t") { o.tint = parseNum(v, 100); }
                else if (k === "d") { o.itemDesc = decodeURIComponent(v); }
            }
        } catch (e) { return null; }
        if (o.rgb.length !== 3 || o.hsb.length !== 3 || o.cmyk.length !== 4) { return null; }
        o.lab = rgb2lab(o.rgb);
        return o;
    }

    // 唯一的存储是 app.preferences 的 colordelta.preferences 键（专用前缀，避免撞车）。
    // 面板上下文读不到 app.preferences，写由主引擎完成（见 savePrefs / AICD.setPref）。
    function loadPrefs() {
        try {
            var raw = app.preferences.getStringPreference(PREF_KEY);
            if (!raw) { return; }
            var parts = String(raw).split("&");
            for (var i = 0; i < parts.length; i++) {
                var eq = parts[i].indexOf("=");
                if (eq <= 0) { continue; }
                var k = parts[i].substring(0, eq);
                var v = parts[i].substring(eq + 1);
                if (k === "mode" && (v === "HSB" || v === "RGB" || v === "CMYK" || v === "LAB")) { prefs.mode = v; }
                else if (k === "hsb") { prefs.hsb = bitsToMask(v, 3, true); }
                else if (k === "rgb") { prefs.rgb = bitsToMask(v, 3, true); }
                else if (k === "cmyk") { prefs.cmyk = bitsToMask(v, 4, true); }
                else if (k === "lab") { prefs.lab = bitsToMask(v, 3, true); }
                else if (k === "spot") { prefs.spot = clamp(parseInt(v, 10) || 0, 0, 2); }
                else if (k === "fill") { prefs.fill = (v !== "0"); }
                else if (k === "stroke") { prefs.stroke = (v !== "0"); }
                else if (k === "path") { prefs.path = (v !== "0"); }
                else if (k === "text") { prefs.text = (v !== "0"); }
                else if (k === "group") { prefs.group = (v !== "0"); }
                else if (k === "expand") { prefs.expand = (v === "1"); }
                else if (k === "a") { prefs.a = v; }
                else if (k === "b") { prefs.b = v; }
                else if (k === "d") { prefs.d = v; }
            }
        } catch (e) { }
    }

    // 静默发送：不更新状态条、不参与 busy，仅用于落盘设置
    function sendQuiet(code) {
        try {
            var bt = new BridgeTalk();
            bt.target = "illustrator";
            bt.body = code;
            bt.send();
        } catch (e) { }
    }

    // 安全读取当前差值（面板还没建好时返回全 0）
    function uiDelta() {
        try {
            var v = readDeltaFromUI();
            while (v.length < 4) { v.push(0); }
            return v;
        } catch (e) { return [0, 0, 0, 0]; }
    }

    function prefsString() {
        var spotIdx = 0, fillOn = true, strokeOn = true, pOn = true, tOn = true, gOn = true, exOn = false;
        try { spotIdx = ddSpot.selection ? ddSpot.selection.index : 0; } catch (e0) { }
        try { fillOn = cbFill.value; strokeOn = cbStroke.value; } catch (e1) { }
        try { pOn = cbPath.value; tOn = cbText.value; gOn = cbGroup.value; } catch (e2) { }
        try { exOn = cbExpand.value; } catch (e3) { }
        var m = "";
        try { m = mode(); } catch (e4) { }

        return [
            "mode=" + (m || ""),
            "hsb=" + maskToBits(chkVal.HSB),
            "rgb=" + maskToBits(chkVal.RGB),
            "cmyk=" + maskToBits(chkVal.CMYK),
            "lab=" + maskToBits(chkVal.LAB),
            "spot=" + spotIdx,
            "fill=" + (fillOn ? "1" : "0"),
            "stroke=" + (strokeOn ? "1" : "0"),
            "path=" + (pOn ? "1" : "0"),
            "text=" + (tOn ? "1" : "0"),
            "group=" + (gOn ? "1" : "0"),
            "expand=" + (exOn ? "1" : "0"),
            "a=" + infoToStr(state.A),
            "b=" + infoToStr(state.B),
            "d=" + numsToStr(uiDelta(), 2)
        ].join("&");
    }

    function savePrefs() {
        try {
            var str = prefsString();
            // 能直接写就写（启动等主引擎上下文）；面板上下文会抛异常，忽略
            try { app.preferences.setStringPreference(PREF_KEY, str); } catch (e5) { }
            // 再让主引擎写一次同一个键：面板里那次通常不成立，这次才是真正生效的。
            // 幂等，内容相同，多写一次没有副作用。
            sendQuiet('AIColorDelta.setPref("' + encodeURIComponent(str) + '")');
        } catch (e) { }
    }

    loadPrefs();
    // 每个模式各自记住勾选状态（RGB 的 B ≠ CMYK 的 Y，不能共用一份）
    var chkVal = { HSB: prefs.hsb, RGB: prefs.rgb, CMYK: prefs.cmyk, LAB: prefs.lab };

    // 上次取样的颜色也恢复，Δ 随之算出（对象描述只是标签，对象不在了也不影响数值）
    if (prefs.a) { state.A = strToInfo(prefs.a); }
    if (prefs.b) { state.B = strToInfo(prefs.b); }
    // 差值不自动计算：只在启动时恢复上次存下的数值（没有就留 0）
    var cbFill, cbStroke, ddSpot, teStatus, teStatusRow, cbPath, cbText, cbGroup, cbExpand;
    var btnApply;
    // 按钮按角色分两档：小号 SW_W=45（取样/复制/重置），中号 BTN_W=135（交换/计算/应用，0.8.2）。
    var CONTENT_W = 332;                 // 面板内容宽（chBox 等）
    var PANEL_MARGIN = 10;               // 各 panel 的内边距（p1/p2/p3）
    var STATUS_W = CONTENT_W + 2 * PANEL_MARGIN;   // 状态条总宽 = 各面板外沿宽（=352），横向撑满
    var BTN_GAP = 10;                    // 按钮间距
    var BTN_W = 135;                     // 中号按钮宽（交换 / 计算 / 应用）
    var BTN_H = 26;
    var BTN_W2 = BTN_W * 2 + BTN_GAP;    // 旧常量（不再用于按钮）
    var FILL_W = CONTENT_W - BTN_W - 45 - 2 * BTN_GAP;   // 「计算/应用」行里把右侧按钮推到最右边用的填充宽（135+45+2*10=332 → 132）
    var LABEL_W = 44;             // 左侧标签列宽（模式 / 通道 / 外观 / 对象 / 高级 / 专色）

    // 取样区尺寸（0.7.0）：色块左、数值框右；块间居中放「交换」。
    // 数值框用「贴合高度法」：高度恰为 5 行文字，文字即垂直居中；
    // 色块预览相应缩小，令左侧「色块 + 取样按钮」与右侧数值框等高、整体协调。
    var COLOR_LINE_H = 15;        // 数值框每行高度
    var COLOR_LINES = 5;          // HEX / RGB / HSB / CMYK / Lab
    var COLOR_BOX_H = COLOR_LINE_H * COLOR_LINES;   // = 75（贴合 5 行）
    var SW_W = 45;                // 色块槽位宽（「取样」按钮同宽，位于色块下方）
    var SW_H = 45;                // 色块槽位高（方形）
    var SWATCH_VIS = 30;          // 可见色块边长（在槽位里居中，四周留 (45-30)/2=7.5）
    var SAMPLE_MARGIN = 6;        // 取样块外框（panel）内边距
    var COPY_W = SW_W;            // 复制按钮宽 = 取样按钮宽（0.8.1）
    // 数值框宽：整块（含 panel 边框内边距）铺满 CONTENT_W
    var INFO_TXT_W = CONTENT_W - 2 * SAMPLE_MARGIN - SW_W - 8 - COPY_W - 4;   // = 218

    function mode() { return curMode; }

    // 布局模式：当前通道控件是按哪个模式建的。读取/回填输入框都必须用它。
    function layoutMode() { return builtChMode || curMode; }

    function syncRadios(m) {
        curMode = m;
        // 全部显式赋值：即使单选组残留了多个 true，这一步也会清干净
        rbRGB.value = (m === "RGB");
        rbHSB.value = (m === "HSB");
        rbCMYK.value = (m === "CMYK");
        rbLAB.value = (m === "LAB");
    }

    function fieldLabels() {
        var m = layoutMode();
        if (m === "RGB") { return ["R", "G", "B", ""]; }
        if (m === "HSB") { return ["H", "S", "B", ""]; }
        if (m === "LAB") { return ["L", "a", "b", ""]; }
        return ["C", "M", "Y", "K"];
    }

    function fieldDecimals() {
        return layoutMode() === "RGB" ? 0 : 1;
    }

    // 通道控件随模式重建，读取一律走这两个入口
    function activeChk() { return curChk; }
    function activeFlds() { return curFlds; }

    // 名称只作标签，太长就截断：说明框一行放不下会折行，把 CMYK 那行挤出框外
    function clipText(str, n) {
        var t = String(str === null || str === undefined ? "" : str);
        if (t.length <= n) { return t; }
        return t.substring(0, n) + "…";
    }

    // 左/右补空格（用于文本框里像制表符那样对齐各通道列）
    function padLeft(s, n) {
        s = String(s);
        while (s.length < n) { s = " " + s; }
        return s;
    }
    function padRight(s, n) {
        s = String(s);
        while (s.length < n) { s = s + " "; }
        return s;
    }

    // 取样块的标题：只保留「源色彩」/「目标色彩」，不带对象类型、填充/描边、专色等后缀
    function colorLabel(info, label) {
        return label;
    }

    // 取样块文本框内容：第一行 HEX，其后 RGB / HSB / CMYK / Lab。
    // 通道按固定列宽右对齐（类似制表符），配合等宽字体可让各模式数值竖向对齐。
    function colorText(info, label) {
        if (!info || !info.ok) { return "HEX   —"; }
        var CW = 5;                 // 每个通道数值列宽
        var lab = rgb2lab(info.rgb);
        var L1 = padRight("HEX", 5) + " " + rgb2hex(info.rgb);
        var L2 = padRight("RGB", 5) + " " +
                 padLeft(Math.round(info.rgb[0]), CW) + " " +
                 padLeft(Math.round(info.rgb[1]), CW) + " " +
                 padLeft(Math.round(info.rgb[2]), CW);
        var L3 = padRight("HSB", 5) + " " +
                 padLeft(fm(info.hsb[0], 0), CW) + " " +
                 padLeft(fm(info.hsb[1], 0), CW) + " " +
                 padLeft(fm(info.hsb[2], 0), CW);
        var L4 = padRight("CMYK", 5) + " " +
                 padLeft(fm(info.cmyk[0], 1), CW) + " " +
                 padLeft(fm(info.cmyk[1], 1), CW) + " " +
                 padLeft(fm(info.cmyk[2], 1), CW) + " " +
                 padLeft(fm(info.cmyk[3], 1), CW);
        var L5 = padRight("Lab", 5) + " " +
                 padLeft(fm(lab[0], 1), CW) + " " +
                 padLeft(fm(lab[1], 1), CW) + " " +
                 padLeft(fm(lab[2], 1), CW);
        return L1 + "\n" + L2 + "\n" + L3 + "\n" + L4 + "\n" + L5;
    }

    // 取某色的 HEX 字符串（复制按钮用），无有效颜色返回 ""
    function hexOf(info) {
        if (!info || !info.ok) { return ""; }
        return rgb2hex(info.rgb);
    }

    // BridgeTalk 回调里更新界面时，Illustrator 会把重绘推迟到窗口重新激活。
    // 这里不再抖动窗口，而是把整个面板的内容销毁重建 —— 重建必然触发一次完整绘制。
    var isRebuilding = false;
    var lastStatus = "";
    var lastDetail = "";

    function snapshotUI() {
        // 重置：不读旧控件值，直接给默认快照（同时避免把旧值又写回偏好）
        if (fullReset) {
            return {
                mode: pendingMode || "RGB",
                chk: { HSB: [true, true, true], RGB: [true, true, true], CMYK: [true, true, true, true], LAB: [true, true, true] },
                f: ["0", "0", "0", "0"],
                fill: true, stroke: true, spot: 0,
                path: true, text: true, group: true, expand: false
            };
        }
        var s = {
            mode: "RGB",
            chk: { HSB: [true, true, true], RGB: [true, true, true], CMYK: [true, true, true, true], LAB: [true, true, true] },
            f: ["0", "0", "0", "0"],
            fill: true, stroke: true, spot: 0
        };
        try { s.mode = mode(); } catch (e0) { }
        try {
            for (var mk in chkVal) {
                if (chkVal.hasOwnProperty(mk)) { s.chk[mk] = chkVal[mk].slice(); }
            }
        } catch (e1) { }
        try { for (var j = 0; j < curFlds.length; j++) { s.f[j] = curFlds[j].text; } } catch (e2) { }
        try { s.fill = cbFill.value; s.stroke = cbStroke.value; } catch (e3) { }
        try { s.spot = ddSpot.selection ? ddSpot.selection.index : 0; } catch (e4) { }
        try { s.path = cbPath.value; s.text = cbText.value; s.group = cbGroup.value; } catch (e5) { }
        try { s.expand = cbExpand.value; } catch (e6) { }
        savePrefs();
        return s;
    }

    function restoreUI(s) {
        if (!s) { return; }
        try { syncRadios(s.mode); } catch (e0) { }
        try {
            for (var mk2 in s.chk) {
                if (s.chk.hasOwnProperty(mk2)) { chkVal[mk2] = s.chk[mk2].slice(); }
            }
        } catch (e1) { }
        try { cbFill.value = s.fill; cbStroke.value = s.stroke; } catch (e2) { }
        try { ddSpot.selection = s.spot; } catch (e3) { }
        try { if (s.path !== undefined) { cbPath.value = s.path; cbText.value = s.text; cbGroup.value = s.group; } } catch (e3b) { }
        try { if (s.expand !== undefined) { cbExpand.value = s.expand; } } catch (e3c) { }
        // 通道控件已在 buildContent 里按快照模式建好，这里只回写勾选/禁用状态
        try {
            var mv = chkVal[s.mode] || [];
            for (var ci = 0; ci < curChk.length; ci++) {
                curChk[ci].value = (mv[ci] !== false);
                curFlds[ci].enabled = curChk[ci].value;
            }
        } catch (e3d) { }
        try { refreshUI(); } catch (e4) { }
        try { for (var j = 0; j < curFlds.length; j++) { curFlds[j].text = s.f[j]; } } catch (e5) { }
        updateDeltaE();
        // 切模式时带过来的换算结果（或重置后的全零）
        if (pendingDelta) {
            try { fillDeltaFields(pendingDelta); } catch (e5b) { }
            pendingDelta = null;
        }
        try { teStatus.text = lastStatus; } catch (e6) { }
        try { teStatus.helpTip = lastDetail; } catch (e6b) { }
        try { win.layout.layout(true); } catch (e7) { }
        try { win.update(); } catch (e8) { }
    }

    // 换算用的参考色：优先目标色，其次源色，都没有就用中性灰
    function refColorFor(m) {
        var info = (state.B && state.B.ok) ? state.B : ((state.A && state.A.ok) ? state.A : null);
        if (info) {
            return { rgb: info.rgb, cmyk: info.cmyk, assign: (m === "CMYK") ? "CMYK" : "RGB" };
        }
        return { rgb: [128, 128, 128], cmyk: [0, 0, 0, 50], assign: (m === "CMYK") ? "CMYK" : "RGB" };
    }

    // 切模式必须换通道布局，而 ScriptUI 的 group 无法可靠清空 → 走整面板重建这条已验证的路。
    // 差值按「框内数值」换算到新模式，而不是回头用 A/B 重算。
    function pickMode(m) {
        // 换算的起点必须是“当前输入框属于哪个模式”，也就是布局模式；
        // 不能读单选控件——点击时它可能已经变成新值，也可能残留旧的 true。
        var from = layoutMode();

        if (from === m && builtChMode === m) {
            try { syncRadios(m); } catch (eS) { }   // 顺手把脏掉的单选组清干净
            try { refreshUI(); } catch (e0) { }
            try { savePrefs(); } catch (e1) { }
            return;
        }

        var d1 = readDeltaFromUI();

        // 这个模式此前算过 / 换过去过：直接取回同一组数值。
        // 少了这一步，HSB→RGB→HSB 会因为 RGB 只显示整数而漂移，再点「计算」就“变了”。
        var hitVals = deltaCache[m];
        if (hitVals) {
            pendingMode = m;
            pendingDelta = hitVals.slice(0);
            lastStatus = "✔ 已切换到 " + m + "（取回上次的数值）";
            lastDetail = "这一组差值之前算过，直接还原，不重复换算。\nΔ" + m + " = " +
                         numsToStr(hitVals, (m === "RGB") ? 0 : 1);
            deferRebuild(function () { try { savePrefs(); } catch (eH) { } });
            return;
        }

        var ref = refColorFor(from);
        pendingMode = m;
        pendingDelta = null;
        setStatus("⏳ 切换到 " + m);

        // 已是同名模式（布局没建成）：不用换算，直接重建
        if (from === m) {
            lastStatus = "✔ 已切换到 " + m;
            lastDetail = "通道布局已按模式重建。";
            deferRebuild();
            return;
        }

        var params = [
            "from=" + from,
            "to=" + m,
            "d=" + numsToStr(d1, 2),
            "rr=" + numsToStr(ref.rgb, 0),
            "rc=" + numsToStr(ref.cmyk, 2),
            "ra=" + ref.assign
        ].join("\t");

        var body = 'AIColorDelta.convertDelta("' + encodeURIComponent(params) + '") ';
        try { body = 'AIColorDelta.setPref("' + encodeURIComponent(prefsString()) + '");' + body; } catch (eP) { }
        sendMain(body, function (raw) {
            var r = parseResult(raw);
            if (r && r.status === "ok") {
                pendingDelta = parseNums(r.d, 4);
                deltaCache[from] = d1.slice(0);
                deltaCache[m] = pendingDelta.slice(0);
                keepCacheFor(from, m);
                lastStatus = "✔ 已切换到 " + m + "（差值已换算）";
                lastDetail = "Δ" + from + " → Δ" + m + " = " + numsToStr(pendingDelta, (m === "RGB") ? 0 : 1);
                // 参考色只在与 CMYK 相关的换算里才有意义（RGB↔HSB 是确定性公式，无需参考色）；其它场景不提示
                if (from === "CMYK" || m === "CMYK") {
                    lastDetail += "\n参考色：RGB " + Math.round(ref.rgb[0]) + "," + Math.round(ref.rgb[1]) + "," + Math.round(ref.rgb[2]);
                }
            } else {
                // 换算失败也要切过去，并把原数值带过去，不能让面板卡在旧模式
                pendingDelta = d1.slice(0);
                lastStatus = "✔ 已切换到 " + m + "（换算失败，保留原数值）";
                lastDetail = (r && r.msg) ? r.msg : "与 Illustrator 通信失败";
            }
            var want = pendingDelta;
            try { rebuildPanel(true); } catch (e2) { }
            try { savePrefs(); } catch (e4) { }   // 落盘的是“新模式 + 换算后的差值”
            // 核对：换算结果必须真的出现在输入框里（防止重建后回填被覆盖）
            try {
                if (want) {
                    var got = readDeltaFromUI();
                    var tol = (fieldDecimals() === 0) ? 0.51 : 0.11;   // 显示位数决定容差
                    var diff = false;
                    for (var vi = 0; vi < got.length && vi < want.length; vi++) {
                        if (Math.abs(got[vi] - want[vi]) > tol) { diff = true; break; }
                    }
                    if (diff) {
                        lastDetail += "\n注意：输入框显示为 " + numsToStr(got, 1) +
                                      "，与换算结果 " + numsToStr(want, 1) + " 不一致。";
                        try { teStatus.helpTip = lastDetail; } catch (eh) { }
                    }
                }
            } catch (ev) { }
            // 布局没跟上就再补一次重建（最多一次，避免死循环）
            try {
                if (builtChMode !== m) {
                    pendingMode = m;
                    deferRebuild();
                }
            } catch (e3) { }
        });
    }

    // 不能在点击事件里直接销毁/重建窗口（会崩）。借一次 BridgeTalk 往返，把重建挪到回调里执行。
    // after：重建完成后的收尾（例如按新模式重新落盘）
    function deferRebuild(after) {
        var body = "1";
        if (!fullReset) {
            try { body = 'AIColorDelta.setPref("' + encodeURIComponent(prefsString()) + '");1'; } catch (eP) { body = "1"; }
        }
        sendMain(body, function () {
            try { rebuildPanel(true); } catch (e) { }
            if (after) { try { after(); } catch (e2) { } }
        });
    }

    // 只刷新状态条：应用之后面板其余部分没变，没必要整块重建（那会闪一下）。
    // 状态条是窗口的最后一个子控件，remove + add 之后位置不变。
    function refreshStatusOnly() {
        var txt = lastStatus, det = lastDetail;
        var removed = false;
        try { win.remove(teStatusRow); removed = true; } catch (e0) { removed = false; }
        if (!removed) {
            // remove 不可用（个别版本没有这个方法）→ 整块重建，避免出现两条状态条
            try { rebuildPanel(true); } catch (e0b) { }
            return;
        }
        try {
            var stRow = makeStatusRow(win, STATUS_W, 20);
            teStatusRow = stRow.row;
            teStatus = stRow.text;
            teStatus.text = txt;
            teStatus.helpTip = det;
            try { win.layout.layout(true); } catch (e1) { }
            try { win.update(); } catch (e2) { }
        } catch (e3) {
            // 新控件建失败：旧状态条已删掉，只能整块重建补回来
            try { rebuildPanel(true); } catch (e4) { }
        }
    }

    // 重建面板：清空子控件后按 pendingMode 重新构建，再还原快照
    function rebuildPanel(allowRecreate) {
        // pickMode 指定的模式优先于当前单选状态（单选可能在事件结束后才真正生效）
        if (pendingMode) { try { syncRadios(pendingMode); } catch (e00) { } }
        var snap = snapshotUI();
        pendingMode = snap.mode || "";
        var loc = null;
        try { loc = win.location; } catch (e0) { }
        isRebuilding = true;
        var ok = false;
        try { win.removeAll(); ok = true; } catch (e1) { ok = false; }
        if (ok) {
            try { buildContent(); } catch (e2) { ok = false; }
        }
        if (!ok && allowRecreate) {
            try { win.close(); } catch (e3) { }
            win = null;
            try { buildUI(); ok = true; } catch (e4) { ok = false; }
        }
        isRebuilding = false;
        if (ok) {
            try { restoreUI(snap); } catch (e5) { }
            if (loc) { try { win.location = loc; } catch (e6) { } }
            try { win.layout.layout(true); } catch (e7) { }
            try { win.update(); } catch (e8) { }
            try { alignModeToChannel(); } catch (eAM) { }
        }
        // 不变量：单选状态必须与刚建好的通道布局一致，否则会卡在“切换中”
        try { if (builtChMode && mode() !== builtChMode) { syncRadios(builtChMode); } } catch (e10) { }
        if (fullReset) { fullReset = false; try { savePrefs(); } catch (eR) { } }
        try { g.__aiColorDeltaWin = win; } catch (e9) { }
    }

    // 错误码：状态条只显示「⚠ 代码 · 短说明」，完整原因放悬停提示，避免两行写不下
    var ERR_TEXT = {
        E01: "没有可用文档",
        E02: "画布上没有选中对象",
        E03: "该对象没有可读颜色",
        E04: "颜色类型不支持",
        E05: "通道全被取消",
        E06: "填充与描边都未勾选",
        E07: "专色处理失败",
        E08: "部分对象写入失败",
        E09: "操作未完成",
        E10: "与 Illustrator 通信失败",
        E11: "脚本内部错误",
        E12: "系统剪贴板不可用",
        E13: "模式切换未完成",
        E14: "取样或差值不足",
        E15: "没有匹配到对象"
    };

    function setStatus(msg, detail) {
        lastStatus = msg;
        lastDetail = detail || "";
        try { teStatus.text = msg; } catch (e3) { }
        try { teStatus.helpTip = lastDetail; } catch (e3b) { }
        try { win.layout.layout(true); } catch (e4) { }
        try { win.update(); } catch (e5) { }
    }

    function setError(code, detail) {
        var brief = ERR_TEXT[code] || "操作失败";
        setStatus("⚠ " + code + " · " + brief, detail || brief);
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
                setStatus("⏳ 上一次操作还没返回", "「" + busyLabel + "」已等待 " + Math.round(dt / 100) / 10 + " 秒。\n稍等片刻再点；若一直不返回，说明 BridgeTalk 被阻断。");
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
                var det = err.message + (err.line ? ("（第 " + err.line + " 行）") : "");
                setError("E11", det + "\n请复制这段信息以便排查。");
            }
        };
    }

    function paintSwatch(sw) {
        try {
            var gr = sw.graphics;
            var sz = sw.size;
            if (!sz || sz[0] < 2 || sz[1] < 2) { return; }
            // 色块预览缩小：在 45×45 的槽位里居中画 30×30（四周留 7.5，类似 HTML margin），中心点不变
            var inset = sw.swatchInset || 0;
            var w = sz[0] - 2 * inset, h = sz[1] - 2 * inset;
            if (w < 2 || h < 2) { return; }
            var c = sw.swatchRGB;
            var br = gr.newBrush(gr.BrushType.SOLID_COLOR, [c[0] / 255, c[1] / 255, c[2] / 255, 1]);
            gr.newPath();
            gr.rectPath(inset, inset, w, h);
            gr.fillPath(br);
            var pen = gr.newPen(gr.PenType.SOLID_COLOR, [0.55, 0.55, 0.55, 1], 1);
            gr.rectPath(inset + 0.5, inset + 0.5, w - 1, h - 1);
            gr.strokePath(pen);
        } catch (e) { }
    }

    function makeSwatch(parent) {
        var p = parent.add("panel");
        p.preferredSize = [SW_W, SW_H];
        p.minimumSize = [SW_W, SW_H];
        p.maximumSize = [SW_W, SW_H];
        p.swatchRGB = [255, 255, 255];
        p.swatchInset = (SW_W - SWATCH_VIS) / 2;   // 可见色块缩到 SWATCH_VIS，中心点不动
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

    // 状态条：一行「ⓘ」图标 + 只读文本（横向撑满整窗宽）。返回 { row, text }。
    // 用 row 包住标签，重建状态条时整行替换，保证「ⓘ」始终在。
    function makeStatusRow(parent, totalW, h) {
        var row = parent.add("group");
        row.orientation = "row";
        row.alignment = ["fill", "top"];
        row.alignChildren = ["left", "center"];
        row.spacing = 4;
        var ICON_W = 18;   // 「ⓘ」占位
        var lb = row.add("statictext", undefined, "ⓘ");
        lb.preferredSize = [ICON_W, h];
        lb.helpTip = "状态 / 详情";
        var te = makeInfoText(row, totalW - ICON_W - 4, h);
        return { row: row, text: te };
    }

    // 只锁 panel 的宽度（min=max=w），高度交给内容自适应 → 高度贴合内容、两框因行结构一致而等高
    function fixBoxWidth(p, w) {
        try { p.minimumSize = [w, 0]; } catch (e1) { }
        try { p.maximumSize = [w, 10000]; } catch (e2) { }
    }

    // 让「通道」框自适应高度，「模式」框主动拉高到与通道框等高（通道通常因文本框更高）。
    // 只有在布局完成、能读到实际尺寸时才有意义；测不到就跳过。
    function alignModeToChannel() {
        if (!pModeBox || !chBox) { return; }
        try {
            var ch = 0, cw = 0;
            try { ch = chBox.size[1]; cw = chBox.size[0]; } catch (e0) { }
            if (!ch || ch < 20 || !cw) { return; }
            // 把模式框高度锁成与通道框相同（宽度保持等宽）
            try { pModeBox.minimumSize = [cw, ch]; } catch (e1) { }
            try { pModeBox.maximumSize = [cw, ch]; } catch (e2) { }
            try { win.layout.layout(true); } catch (e3) { }
        } catch (e) { }
    }

    // 取样区块（源 / 目标各一块）：用带边框的 panel 包裹整块，panel 标题即「源色彩」/「目标色彩」。
    //   ┌ 源色彩 ─────────────────────────────────
    //   │ [色块]   数值框(HEX/RGB/HSB/CMYK/Lab) [复制]
    //   │ [取样]
    //   └─────────────────────────────────────────
    // 两块上下堆叠，块与块之间居中放一颗「交换」。
    // 数值框「贴合高度」：高恰为 5 行，文字在框内即垂直居中；左列「色块+取样按钮」与框等高。
    function makeSampleBlock(parent, btnLabel, btnTip, labelText, onSample, onCopy) {
        var wrap = parent.add("panel", undefined, labelText);   // 带线框的块，标题=源/目标色彩
        wrap.orientation = "column";
        wrap.alignChildren = ["left", "top"];
        wrap.margins = SAMPLE_MARGIN;
        wrap.spacing = 4;

        var body = wrap.add("group");
        body.orientation = "row";
        body.alignChildren = ["left", "center"];   // 两列等高、整体垂直居中对齐
        body.spacing = 8;

        // 左侧竖列：色块在上，「取样」按钮在下（与色块左对齐、同宽）
        var col = body.add("group");
        col.orientation = "column";
        col.alignChildren = ["left", "top"];
        col.spacing = 4;

        var sw = makeSwatch(col);
        var btn = col.add("button", undefined, btnLabel);
        btn.preferredSize = [SW_W, BTN_H];
        btn.helpTip = btnTip;
        btn.onClick = guard(onSample);

        // 右侧：数值框 + 复制按钮（复制按钮在文本框右侧、垂直居中对齐）
        var row = body.add("group");
        row.orientation = "row";
        row.alignChildren = ["left", "center"];   // 复制按钮相对文本框垂直居中
        row.spacing = 4;

        // 数值框高 = 5 行（贴合），文字在框内垂直居中；右侧留出复制按钮
        var te = makeInfoText(row, INFO_TXT_W, COLOR_BOX_H);
        // 等宽字体：让补空格后的各通道列能真正竖向对齐（类似制表符）；失败也不影响功能
        try { te.graphics.font = ScriptUI.newFont("Courier New", "REGULAR", 12); } catch (eFN) { }
        var cbtn = row.add("button", undefined, "复制");
        cbtn.preferredSize = [COPY_W, BTN_H];
        cbtn.helpTip = "复制该取样框的全部内容";
        cbtn.onClick = guard(onCopy);

        // 标题来自 panel 自身，返回值里保留 label 字段以兼容旧引用（指向 panel，无 .text 写入）
        return { wrap: wrap, swatch: sw, text: te, label: wrap, button: btn, copyBtn: cbtn };
    }


    // 通道框内容（竖排，固定四行）：每行一个「勾选框 + 数值」。
    //   CMYK：C/M/Y/K 四行；RGB / HSB：R/G/B（或 H/S/B）+ 一个空行；Lab：L/a/b + ΔE。
    // 只在容器为空时调用（每次 buildContent 都会新建 chBox）。Group.removeAll 不可靠，靠整面板重建。
    function buildChannelUI() {
        if (!chBox) { return; }
        var m = mode();
        builtChMode = m;
        curChk = [];
        curFlds = [];
        teDE = null;

        var isCMYK = (m === "CMYK");
        var isLAB = (m === "LAB");
        var mask = chkVal[m] || [true, true, true, true];
        var labels = fieldLabels();
        var n = isCMYK ? 4 : 3;
        var ROWS = 4;   // 固定四行，切模式高度不跳

        for (var i = 0; i < ROWS; i++) {
            var row = chBox.add("group");
            row.orientation = "row";
            row.alignChildren = ["left", "center"];
            row.spacing = 6;

            if (i < n) {
                var cb = row.add("checkbox", undefined, labels[i]);
                cb.value = mask[i];
                cb.preferredSize = [54, 20];
                cb.helpTip = "取消勾选则不偏移这个通道";

                var tf = row.add("edittext", undefined, "0");
                tf.preferredSize = [64, 20];
                tf.justify = "center";
                tf.enabled = cb.value;
                tf.onChange = fieldEdited;   // 手输：缓存失效 + 记住数值

                cb.onClick = (function (idx, c2, t2, ma) {
                    return function () {
                        ma[idx] = c2.value;
                        try { t2.enabled = c2.value; } catch (e) { }
                        savePrefs();
                    };
                })(i, cb, tf, mask);

                curChk.push(cb);
                curFlds.push(tf);
            } else if (isLAB && i === 3) {
                // Lab 第四行：ΔE（标量，无方向）。不再有勾选框——它不参与偏移，复制时自动一并输出。
                var deLbl = row.add("statictext", undefined, "ΔE");
                deLbl.preferredSize = [54, 20];
                deLbl.helpTip = "ΔE 是色差总量（无方向），不参与偏移；仅供参考，复制时会一并输出。";
                var tde = makeInfoText(row, 64, 20);   // 不可编辑文本框（同「色彩说明」）
                tde.text = "0.00";
                teDE = tde;
                updateDeltaE();
            } else {
                // 空行占位，保证固定四行高度
                var sp = row.add("statictext", undefined, "");
                sp.preferredSize = [1, 20];
            }
        }
    }

    // 计算并刷新 Lab 的 ΔE 显示：ΔE = √(ΔL² + Δa² + Δb²)，取自当前三个输入框的值
    function updateDeltaE() {
        if (!teDE) { return; }
        try {
            if (!curFlds || curFlds.length < 3) { teDE.text = "-"; return; }
            var dL = parseNum(curFlds[0].text, 0);
            var da = parseNum(curFlds[1].text, 0);
            var db = parseNum(curFlds[2].text, 0);
            teDE.text = fm(Math.sqrt(dL * dL + da * da + db * db), 2);
        } catch (e) { }
    }

    // 面板内容（可反复重建：不销毁窗口，只清空子控件）
    function buildContent() {

        /* ---- 取样面板：源块（上）/ 交换（中）/ 目标块（下） ---- */
        var p1 = win.add("panel", undefined, "取样");
        p1.orientation = "column";
        p1.alignChildren = ["left", "top"];
        p1.margins = 10;
        p1.spacing = 6;

        // 源：标题「源色彩」+ 色块 + 取样按钮 + 数值框 + 复制按钮，整块包在一起
        var blockA = makeSampleBlock(p1, "取样",
            "把当前选中对象的颜色记为源色彩（基准色）",
            "源色彩",
            function () { doSample("A"); },
            function () { doCopySample("A"); });
        swA = blockA.swatch; teA = blockA.text; lbA = blockA.label;

        // 交换：单独一行、水平居中（两颗取样按钮已移到各自色块下方）
        var rowSwap = p1.add("group");
        rowSwap.alignment = ["center", "top"];
        var btnSwap = rowSwap.add("button", undefined, "⇅ 交换");
        btnSwap.preferredSize = [BTN_W, BTN_H];
        btnSwap.helpTip = "源色彩与目标色彩对调；差值不变，需要反方向请再点「计算」";
        btnSwap.onClick = guard(function () { doSwap(); });

        // 目标：结构同源
        var blockB = makeSampleBlock(p1, "取样",
            "把当前选中对象的颜色记为目标色彩",
            "目标色彩",
            function () { doSample("B"); },
            function () { doCopySample("B"); });
        swB = blockB.swatch; teB = blockB.text; lbB = blockB.label;

        var p2 = win.add("panel", undefined, "差值");
        p2.orientation = "column";
        p2.alignChildren = ["fill", "top"];
        p2.margins = 10;
        p2.spacing = 6;

        // 「模式」与「通道」两个框并排（左右），宽度锁死同宽，高度随内容自适应（贴合四行、对齐）
        var BOX_W = (CONTENT_W - 8) / 2;   // 两个框等宽并排（间距 8）
        var rowTwin = p2.add("group");
        rowTwin.alignment = ["fill", "top"];
        rowTwin.orientation = "row";
        rowTwin.alignChildren = ["left", "top"];
        rowTwin.spacing = 8;

        // 模式框：带边框，四个模式竖排（占四行）
        var pMode = rowTwin.add("panel", undefined, "模式");
        pModeBox = pMode;
        pMode.orientation = "column";
        pMode.alignChildren = ["left", "top"];
        pMode.margins = 6;
        pMode.spacing = 2;
        fixBoxWidth(pMode, BOX_W);
        rbRGB = pMode.add("radiobutton", undefined, "RGB");
        rbRGB.preferredSize = [BOX_W - 14, 20];
        rbHSB = pMode.add("radiobutton", undefined, "HSB");
        rbHSB.preferredSize = [BOX_W - 14, 20];
        var cmykRow = pMode.add("group");
        cmykRow.orientation = "row";
        cmykRow.alignChildren = ["left", "center"];
        cmykRow.spacing = 4;
        cmykRow.preferredSize = [BOX_W - 14, 20];
        rbCMYK = cmykRow.add("radiobutton", undefined, "CMYK");
        rbCMYK.helpTip = "CMYK 是印刷色域，比屏幕 RGB / Lab 窄；把差值换算到 CMYK 或写入 CMYK 对象时，超色域颜色会被压缩。";
        var cmykInfo = cmykRow.add("statictext", undefined, "ⓘ");
        cmykInfo.helpTip = "转换风险：CMYK 色域比 RGB / Lab 窄，LAB/HSB/RGB → CMYK 换算时，超出 CMYK 色域的颜色会被压缩，结果可能与原意有偏差。";
        var labRow = pMode.add("group");
        labRow.orientation = "row";
        labRow.alignChildren = ["left", "center"];
        labRow.spacing = 4;
        labRow.preferredSize = [BOX_W - 14, 20];
        var cellLAB = labRow.add("radiobutton", undefined, "Lab");
        cellLAB.preferredSize = [BOX_W - 14 - 18, 20];
        rbLAB = cellLAB;
        var labInfo = labRow.add("statictext", undefined, "ⓘ");
        labInfo.helpTip = "转换风险：Lab 色域远大于屏幕 RGB 与 CMYK，Lab → RGB/CMYK 写回时超出目标色域的颜色会被压缩；且 Lab 换算优先用文档 ICC、取不到时用内置近似公式，往返会存在误差。";
        // 建通道前先把模式定下来（来自快照 / 启动探测），避免建完再改
        syncRadios(pendingMode || "RGB");

        // 通道框：带边框，通道竖排（固定四行：CMYK 四通道 / RGB·HSB 三通道+空行 / Lab 三通道+ΔE）
        chBox = rowTwin.add("panel", undefined, "通道");
        chBox.orientation = "column";
        chBox.alignChildren = ["left", "top"];
        chBox.margins = 6;
        chBox.spacing = 2;
        fixBoxWidth(chBox, BOX_W);
        buildChannelUI();
        pendingMode = "";

        // 启动时按存下的差值回填。不依赖 win.onShow —— palette 不保证派发 onShow，
        // 那样会让“存了却没恢复”。重建时 pendingDelta 交给 restoreUI 处理，这里跳过。
        if (!isRebuilding && pendingDelta) {
            try { fillDeltaFields(pendingDelta); } catch (ePD) { }
            pendingDelta = null;
            firstShow = false;
        }

        /* ---- 差值面板：模式单选 → 通道行 → 计算 / 复制 ---- */
        var rowRc = p2.add("group");
        rowRc.alignment = ["fill", "top"];
        rowRc.spacing = BTN_GAP;
        var btnRecalc = rowRc.add("button", undefined, "计算");
        btnRecalc.preferredSize = [BTN_W, BTN_H];   // 与「交换」同宽
        btnRecalc.helpTip = "按当前源色彩 / 目标色彩计算差值，填进下面的输入框";
        var rcFill = rowRc.add("statictext", undefined, "");
        rcFill.preferredSize = [FILL_W, 1];          // 把「复制」推到最右
        var btnCopy = rowRc.add("button", undefined, "复制");
        btnCopy.preferredSize = [SW_W, BTN_H];       // 与「取样」同宽
        btnCopy.helpTip = "把当前模式下已勾选通道的差值复制到剪贴板";

        /* ---- 应用面板：填充/描边 → 范围 → 高级 → 专色 → 应用/重置 ---- */
        var p3 = win.add("panel", undefined, "应用");
        p3.orientation = "column";
        p3.alignChildren = ["fill", "top"];
        p3.margins = 10;
        p3.spacing = 6;

        var rowSlot = p3.add("group");
        rowSlot.spacing = 6;
        var lblSlot = rowSlot.add("statictext", undefined, "外观：");
        lblSlot.preferredSize = [LABEL_W, 20];
        cbFill = rowSlot.add("checkbox", undefined, "填充");
        cbStroke = rowSlot.add("checkbox", undefined, "描边");
        cbFill.value = prefs.fill;
        cbStroke.value = prefs.stroke;

        var rowType = p3.add("group");
        rowType.spacing = 6;
        var lblType = rowType.add("statictext", undefined, "对象：");
        lblType.preferredSize = [LABEL_W, 20];
        cbPath = rowType.add("checkbox", undefined, "路径");
        cbText = rowType.add("checkbox", undefined, "文本");
        cbGroup = rowType.add("checkbox", undefined, "编组内");
        cbPath.value = prefs.path;
        cbText.value = prefs.text;
        cbGroup.value = prefs.group;

        var rowExp = p3.add("group");
        rowExp.spacing = 6;
        var lblExp = rowExp.add("statictext", undefined, "高级：");
        lblExp.preferredSize = [LABEL_W, 20];
        cbExpand = rowExp.add("checkbox", undefined, "展开复合形状后处理");
        cbExpand.value = prefs.expand;
        cbExpand.helpTip = "复合形状在脚本里是 PluginItem，子路径不暴露，必须先展开成复合路径（展开不可逆，建议先存盘）";

        var rowSpot = p3.add("group");
        rowSpot.spacing = 6;
        var lblSpot = rowSpot.add("statictext", undefined, "专色：");
        lblSpot.preferredSize = [LABEL_W, 20];
        ddSpot = rowSpot.add("dropdownlist", undefined, [
            "跳过（保留专色）",
            "转印刷色后偏移（仅所选对象）",
            "偏移专色本身（影响全文档）"
        ]);
        ddSpot.selection = prefs.spot;
        ddSpot.preferredSize = [214, 24];
        ddSpot.helpTip = "第三项会改专色色板，文档里所有用到它的对象一起变";

        var rowAct = p3.add("group");
        rowAct.alignment = ["fill", "top"];
        rowAct.spacing = BTN_GAP;
        btnApply = rowAct.add("button", undefined, "应用");
        btnApply.preferredSize = [BTN_W, BTN_H];   // 与「交换」同宽
        btnApply.helpTip = "把差值应用到当前选中的对象";
        var actFill = rowAct.add("statictext", undefined, "");
        actFill.preferredSize = [FILL_W, 1];        // 把「重置」推到最右
        var btnReset = rowAct.add("button", undefined, "重置");
        btnReset.preferredSize = [SW_W, BTN_H];     // 与「取样」同宽
        btnReset.helpTip = "清空取样、差值与全部设置，回到默认值（需二次确认）";

        // 状态栏放最下面：一行「状态」+ 只读文本（详情在悬停提示里）
        var stRow = makeStatusRow(win, STATUS_W, 20);
        teStatusRow = stRow.row;
        teStatus = stRow.text;

        /* ---------- 事件 ---------- */

        rbRGB.onClick = guard(function () { pickMode("RGB"); });
        rbHSB.onClick = guard(function () { pickMode("HSB"); });
        rbCMYK.onClick = guard(function () { pickMode("CMYK"); });
        rbLAB.onClick = guard(function () { pickMode("LAB"); });

        btnRecalc.onClick = guard(function () {
            if (!layoutReady()) { return; }
            if (!state.A || !state.B || !state.A.ok || !state.B.ok) {
                setError("E14", "「计算」需要源色彩与目标色彩都已取样。\n只想手输差值时，直接改输入框即可。");
                return;
            }
            var dm = layoutMode();
            var dv = deltaOf(dm);
            fillDeltaFields(dv);
            // 各模式的精确差值一起缓存：切来切去都取同一组，点「计算」不会再变
            deltaCache.HSB = deltaOf("HSB");
            deltaCache.RGB = deltaOf("RGB");
            deltaCache.CMYK = deltaOf("CMYK");
            deltaCache.LAB = deltaOf("LAB");
            refreshUI();
            savePrefs();
            setStatus("✔ 已计算", "Δ" + dm + " = " + numsToStr(dv, fieldDecimals()));
        });

        btnCopy.onClick = guard(function () { doCopy(); });
        btnApply.onClick = guard(function () { doApply(); });
        btnReset.onClick = guard(function () { doReset(); });

        // 这几个开关一改就落盘，下次打开面板照旧
        cbFill.onClick = savePrefs;
        cbStroke.onClick = savePrefs;
        cbPath.onClick = savePrefs;
        cbText.onClick = savePrefs;
        cbGroup.onClick = savePrefs;
        cbExpand.onClick = savePrefs;
        ddSpot.onChange = savePrefs;

        win.onShow = function () {
            // 只有第一次显示（启动）才在这里套用待回填值；
            // 之后的显示交给 restoreUI，否则会把换算结果提前清掉
            if (firstShow) {
                firstShow = false;
                if (pendingDelta) {
                    try { fillDeltaFields(pendingDelta); } catch (eD) { }
                    pendingDelta = null;
                }
            }
            try { refreshUI(); } catch (e) { }
        };
    }

    function buildUI() {

        if (!win) {
            win = new Window("palette", TITLE, undefined, { resizeable: false });
            win.orientation = "column";
            win.alignChildren = ["fill", "top"];
            win.margins = 12;
            win.spacing = 8;
        }

        buildContent();


        if (!isRebuilding) { try { win.center(); } catch (e5) { } }
        win.show();

        if (isRebuilding) {
            try { teStatus.text = lastStatus; } catch (e6) { }
            return;
        }

        setStatus("正在连接 Illustrator…");
        sendMain("AIColorDelta.ping()", function (raw) {
            var r = parseResult(raw);
            if (!r || r.status !== "ok") {
                setError((r && r.code) ? r.code : "E01", ((r && r.msg) ? r.msg : "BridgeTalk 无响应") +
                         "\n请确认 Illustrator 里有打开的文档。");
                return;
            }
            if (!defaultModeSet) {
                defaultModeSet = true;
                // 有存过的模式就以存的为准；只有从没存过才跟文档走
                if (!prefs.mode) {
                    var want = (r.space === "CMYK") ? "CMYK" : "RGB";
                    if (mode() !== want) { pickMode(want); } else { refreshUI(); }
                } else {
                    refreshUI();
                }
            }
            var dn = String(r.doc || "");
            if (dn.length > 16) { dn = dn.substring(0, 16) + "…"; }
            setStatus("✔ 已连接 · " + dn,
                      "当前选中 " + r.sel + " 个对象。\n" +
                      "① 选中对象 → 「取样源色彩」　② 换对象 → 「取样目标色彩」\n" +
                      "③ 选中要改的对象 → 「应用」");
        });
    }

    function refreshUI() {
        var rgbA = (state.A && state.A.ok) ? state.A.rgb : [255, 255, 255];
        var rgbB = (state.B && state.B.ok) ? state.B.rgb : [255, 255, 255];

        swA.swatchRGB = rgbA;
        swB.swatchRGB = rgbB;
        paintSwatch(swA);
        paintSwatch(swB);

        teA.text = colorText(state.A, "源色彩");
        teB.text = colorText(state.B, "目标色彩");
        updateDeltaE();
        try { win.layout.layout(true); } catch (e7) { }
        try { win.update(); } catch (e8) { }
        // 重建后第一次布局时色块尺寸可能还是 0，布局完成后再画一次
        paintSwatch(swA);
        paintSwatch(swB);
        // 布局完成后：让模式框主动对齐到通道框高度（通道通常更高）
        alignModeToChannel();
    }

    // 把数值写进当前模式的输入框（计算 / 模式换算 / 启动恢复都走这里）
    function clearDeltaCache() {
        deltaCache.HSB = null;
        deltaCache.RGB = null;
        deltaCache.CMYK = null;
        deltaCache.LAB = null;
    }

    // 只留下这次换算两端的模式，其余模式的值已不再可靠
    function keepCacheFor(a, b) {
        var keys = ["HSB", "RGB", "CMYK", "LAB"];
        for (var i = 0; i < keys.length; i++) {
            if (keys[i] !== a && keys[i] !== b) { deltaCache[keys[i]] = null; }
        }
    }

    // 手输后缓存失效：框里的数值已经不等于任何一次“计算结果”
    function fieldEdited() {
        clearDeltaCache();
        updateDeltaE();
        savePrefs();
    }

    function fillDeltaFields(vals) {
        var n = (layoutMode() === "CMYK") ? 4 : 3;
        var dec = fieldDecimals();
        var f = activeFlds();
        var wrote = 0;
        for (var i = 0; i < n && i < f.length; i++) {
            f[i].text = fm((vals && vals.length > i) ? vals[i] : 0, dec);
            wrote++;
        }
        updateDeltaE();
        return wrote;
    }

    function readDeltaFromUI() {
        var fset = activeFlds();
        var out = [];
        // 以“实际存在的输入框”为准，不按模式推算通道数（两者可能短暂不一致）
        for (var i = 0; i < fset.length; i++) {
            out.push(parseNum(fset[i].text, 0));
        }
        return out;
    }

    function maskStr() {
        var cset = activeChk();
        var out = [];
        for (var i = 0; i < cset.length; i++) { out.push(cset[i].value ? "1" : "0"); }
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
        if (!layoutReady()) { return; }
        // 一次性输出「所有模式」的当前变化量（与勾选无关，勾选只影响「应用」）
        var cm = layoutMode();
        var d = readDeltaFromUI();
        var ref = refColorFor(cm);
        var order = ["RGB", "HSB", "CMYK", "LAB"];
        var disp = { RGB: "ΔRGB", HSB: "ΔHSB", CMYK: "ΔCMYK", LAB: "ΔLab" };
        var lines = [];
        for (var i = 0; i < order.length; i++) {
            var to = order[i];
            var dv = (to === cm) ? d.slice(0)
                                 : localConvertDelta(cm, to, d, ref.rgb, ref.cmyk, ref.assign);
            var dec = (to === "RGB") ? 0 : 1;
            lines.push(padRight(disp[to], 6) + numsToStr(dv, dec));
        }
        // ΔE：Lab 色差总量（无方向），随复制一并输出
        var labD = (cm === "LAB") ? d : localConvertDelta(cm, "LAB", d, ref.rgb, ref.cmyk, ref.assign);
        var de = Math.sqrt(labD[0] * labD[0] + labD[1] * labD[1] + labD[2] * labD[2]);
        lines.push(padRight("ΔE", 6) + fm(de, 2));

        var txt = lines.join("\n");
        if (setClipboard(txt)) {
            setStatus("✔ 已复制全部模式差值", txt);
        } else {
            setError("E12", "系统剪贴板不可用。\n复制内容：" + txt);
        }
    }

    // 复制某侧（"A" / "B"）取样文本框的全部内容到剪贴板
    function doCopySample(which) {
        var info = (which === "A") ? state.A : state.B;
        if (!info || !info.ok) {
            setError("E03", "还没取到可用的颜色，无法复制。");
            return;
        }
        var te = (which === "A") ? teA : teB;
        var txt = "";
        try { txt = te.text; } catch (e) { txt = ""; }
        if (!txt) {
            setError("E03", "取样框内容为空，无法复制。");
            return;
        }
        if (setClipboard(txt)) {
            setStatus("✔ 已复制取样内容", txt);
        } else {
            setError("E12", "系统剪贴板不可用。\n复制内容：" + txt);
        }
    }

    /* =========================================================
       8. 动作（全部经 BridgeTalk 交给主引擎）
       ========================================================= */

    function doSwap() {
        if ((!state.A || !state.A.ok) && (!state.B || !state.B.ok)) {
            setError("E14", "源色彩与目标色彩都还没取到，没有可交换的。");
            return;
        }
        var t = state.A;
        state.A = state.B;
        state.B = t;
        // 交换只改数据；但色块是自绘 panel、需一次重绘才会显示新颜色，
        // 所以借一次 BridgeTalk 往返做延迟重建（与 0.3.x 一致），否则预览图不交换。
        refreshUI();
        savePrefs();
        setStatus("✔ 已交换",
                  "源 = " + ((state.A && state.A.ok) ? state.A.itemDesc : "空") + "\n" +
                  "目标 = " + ((state.B && state.B.ok) ? state.B.itemDesc : "空"));
        deferRebuild();
    }

    function doSample(which) {
        if (!beginTask("取样")) { return; }
        setStatus("⏳ 读取中…");

        sendMain('AIColorDelta.sample("' + which + '")', function (raw) {
            busy = false;
            var r = parseResult(raw);
            if (!r || r.status !== "ok") {
                setError((r && r.code) ? r.code : "E09",
                         ((r && r.msg) ? r.msg : "BridgeTalk 无响应") +
                         "\n确认对象已在画布上被选中，然后再点按钮。");
                rebuildPanel(true);
                return;
            }

            if (r.Argb) { state.A = infoFrom(r, "A"); }
            if (r.Brgb) { state.B = infoFrom(r, "B"); }
            refreshUI();

            if (which === "A") {
                if (state.A) {
                    setStatus("✔ 已取源色彩",
                              state.A.itemDesc + " · " + slotName(state.A) + "\n" + shortColor(state.A) +
                              "\n下一步：选中目标色对象 → 「取样目标色彩」");
                }
            } else if (state.B) {
                if (!state.A || !state.A.ok) {
                    setStatus("✔ 已取目标色彩",
                              state.B.itemDesc + " · " + slotName(state.B) + "\n" + shortColor(state.B) +
                              "\n源色彩还没取；可先「取样源色彩」，或直接手输差值");
                } else {
                    setStatus("✔ 已取目标色彩",
                              state.B.itemDesc + " · " + slotName(state.B) + "\n" + shortColor(state.B) +
                              "\n需要差值请点「计算」；不需要就直接「应用」");
                }
            }
            rebuildPanel(true);
        });
    }

    // 重置确认：优先自建对话框；不可用时退回 confirm()
    function askReset() {
        try {
            var dlg = new Window("dialog", "重置 Color Delta");
            dlg.orientation = "column";
            dlg.alignChildren = ["fill", "top"];
            dlg.margins = 16;
            dlg.spacing = 12;

            var tip = dlg.add("statictext", undefined,
                "将清空：源 / 目标色彩、差值、模式与全部勾选设置。\n此操作不可撤销。", { multiline: true });
            tip.preferredSize = [300, 52];

            var row = dlg.add("group");
            row.alignment = ["right", "center"];
            row.spacing = 8;
            var okBtn = row.add("button", undefined, "重置");
            okBtn.preferredSize = [84, 26];
            var cancelBtn = row.add("button", undefined, "取消");
            cancelBtn.preferredSize = [84, 26];

            var ans = false;
            okBtn.onClick = function () { ans = true; dlg.close(); };
            cancelBtn.onClick = function () { ans = false; dlg.close(); };
            dlg.show();
            return ans;
        } catch (e) {
            try { return confirm("重置 Color Delta？\n将清空取样、差值与全部设置，不可撤销。"); } catch (e2) { return false; }
        }
    }

    function doReset() {
        if (!askReset()) { setStatus("已取消重置"); return; }

        state.A = null;
        state.B = null;
        chkVal.HSB = [true, true, true];
        chkVal.RGB = [true, true, true];
        chkVal.CMYK = [true, true, true, true];
        chkVal.LAB = [true, true, true];

        prefs.fill = true; prefs.stroke = true;
        prefs.path = true; prefs.text = true; prefs.group = true;
        prefs.expand = false; prefs.spot = 0;
        prefs.a = ""; prefs.b = ""; prefs.d = "";
        clearDeltaCache();

        fullReset = true;
        pendingMode = detectStartMode();
        pendingDelta = [0, 0, 0, 0];

        setStatus("✔ 已重置");
        lastDetail = "取样、差值与全部设置已回到默认值。";
        deferRebuild();
    }

    // 布局与模式不一致（正在切换）：补一次重建并提示，而不是把用户堵死
    function layoutReady() {
        if (builtChMode === mode()) { return true; }
        pendingMode = mode();
        deferRebuild();
        setError("E13", "通道布局正在切换（当前：" + (builtChMode || "?") +
                 "，目标：" + mode() + "），已自动重建一次，请稍后再操作。");
        return false;
    }

    function doApply() {
        if (!layoutReady()) { return; }
        if (!beginTask("应用")) { return; }
        // 差值早已独立于取样：只要框里有非 0 数值，就不该拦着不让应用
        if (!state.A || !state.A.ok) {
            var pre = readDeltaFromUI();
            var hasVal = false;
            for (var pi = 0; pi < pre.length; pi++) {
                if (Math.abs(pre[pi]) > 0.0001) { hasVal = true; break; }
            }
            if (!hasVal) {
                setError("E14", "差值全为 0：先在差值面板点「计算」，或直接手输数值，再「应用」。");
                return;
            }
        }
        if (!cbFill.value && !cbStroke.value) {
            setError("E06", "至少勾选「填充」或「描边」其中之一。");
            return;
        }
        if (maskStr().indexOf("1") < 0) {
            setError("E05", "至少勾选一个通道。");
            return;
        }

        var m = layoutMode();
        var d = readDeltaFromUI();

        var params = [
            "mode=" + m,
            "d=" + numsToStr(d, 2),
            "fill=" + (cbFill.value ? "1" : "0"),
            "stroke=" + (cbStroke.value ? "1" : "0"),
            "spot=" + String(ddSpot.selection ? ddSpot.selection.index : 0),
            "tp=" + (cbPath.value ? "1" : "0") + (cbText.value ? "1" : "0") + (cbGroup.value ? "1" : "0"),
            "ex=" + (cbExpand.value ? "1" : "0"),
            "ch=" + maskStr()
        ].join("\t");

        setStatus("⏳ 应用中…");

        sendMain('AIColorDelta.apply("' + encodeURIComponent(params) + '")', function (raw) {
            busy = false;
            var r = parseResult(raw);
            if (!r || r.status !== "ok") {
                setError((r && r.code) ? r.code : "E09", (r && r.msg) ? r.msg : "BridgeTalk 无响应");
                refreshStatusOnly();
                return;
            }

            var det = [];
            if (+r.spotDef) { det.push("专色定义已偏移：" + String(r.spotNames || "").split("|").join("、")); }
            var tail = [];
            if (+r.spot) { tail.push("跳过专色 " + r.spot); }
            if (+r.spotConv) { tail.push("专色转印刷色 " + r.spotConv); }
            if (+r.spotRef && !+r.spotDef) { tail.push("专色 " + r.spotRef + " 处未改动"); }
            if (+r.unsupported) { tail.push("跳过渐变/图案 " + r.unsupported); }
            if (+r.fail) { tail.push("写入失败 " + r.fail); }
            if (tail.length) { det.push("（" + tail.join("，") + "）"); }
            if (+r.plugin) { det.push("有 " + r.plugin + " 个复合形状未处理：勾选「展开复合形状后处理」"); }
            if (+r.expFound && !+r.expDone) { det.push("找到 " + r.expFound + " 个 PluginItem，但「对象 > 扩展」没生效"); }
            if (r.types) { det.push("选中类型：" + r.types); }
            if (r.dbg) { det.push("诊断：" + r.dbg); }
            det.push("如需回退：Ctrl/Cmd+Z");

            if (!(+r.fill) && !(+r.stroke) && !(+r.spotDef)) {
                setError("E15", det.join("\n"));
            } else {
                setStatus("✔ " + r.fill + " 填充 / " + r.stroke + " 描边", det.join("\n"));
            }
            // 面板内容（色块、数值、勾选）都没变，只换状态条，避免整块重建的闪烁
            refreshStatusOnly();
        });
    }

    /* =========================================================
       9. 启动
       ========================================================= */
    // 启动时（仍在主引擎里）能读到文档，先定好初始模式，省掉一次“先 RGB 再切 CMYK”的闪动
    function detectStartMode() {
        try { return docIsCMYK() ? "CMYK" : "RGB"; } catch (e) { return "RGB"; }
    }

    try {
        pendingMode = prefs.mode || detectStartMode();
        pendingDelta = prefs.d ? parseNums(prefs.d, 4) : null;
        buildUI();
        g.__aiColorDeltaWin = win;
    } catch (err) {
        alert("Color Delta 启动失败：\n" + err.message + "\n行号：" + err.line);
    }

})();
