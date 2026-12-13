var names = [];
for (var k in ImageColorSpace) { try { names.push(k + "=" + ImageColorSpace[k]); } catch (e) {} }
alert("ImageColorSpace 常量: " + names.join(", "));

try {
    var r = app.convertSampleColor(ImageColorSpace.RGB, [200, 120, 80],
                                   ImageColorSpace.LAB, ColorConvertPurpose.defaultpurpose);
    alert("RGB->LAB = " + r);           // 能返回 3 个数即：LAB 目标空间可用
} catch (e) {
    alert("RGB->LAB 失败: " + e.message);
}