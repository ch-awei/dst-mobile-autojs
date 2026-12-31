/**
 * piano.js —— AutoJs6 钢琴键位识别与自动弹奏脚本
 *
 * 功能：
 *   1. 扫描当前脚本目录下的 .js 曲谱脚本，用 select 弹窗让用户选择要弹奏的曲子
 *   2. 截屏识别游戏内钢琴界面当前使用的键位并定位每个琴键：
 *        natural   (piano1)：3 行 22 键 —— 低音1~7、中音1~7、高音1~7、倍高音1，全部自然音
 *        chromatic (piano2)：4 行 24 键 —— 中音1~7、高音1'~7'，加 #1 #2 #4 #5 #6 半音键
 *   3. 若当前键位与曲谱不匹配，自动点击键盘右侧的绿色「#」键位切换按钮，切换后重新识别
 *   4. 按曲谱节拍点击琴键弹奏，支持和弦（多个音同时按下，脚本按低音到高音快速轮指完成）
 *
 * 曲谱脚本格式（放在同目录，可参考 花海.js）：
 *   module.exports = {
 *     name: "曲名",
 *     artist: "演唱/作者",
 *     layout: "natural",   // 可选: "natural" 需要 piano1 | "chromatic" 需要 piano2 | "any"
 *     bpm: 75,
 *     notes: [ ["1", 1], ["2", 0.5], ["0", 1], ... ],  // 主旋律轨：每项为 [音符/和弦, 拍数]
 *     chords: [ ["1, 3 5", 2], ["4, 6 1", 2], ... ]     // 可选伴奏轨：与 notes 同一时间轴，从第 0 拍顺序累加拍数
 *   };
 *
 * 音符写法：
 *   1 ~ 7      中音区
 *   1, ~ 7,    低音区（简谱下加点）
 *   1' ~ 7'    高音区（简谱上加点）
 *   1''        倍高音（简谱上加两点，piano1 顶排最右一键）
 *   #1 #2 ...  升半音（仅 piano2 / 4 行键位有）
 *   "0" / "-"  休止符
 * 和弦写法（notes 轨和 chords 轨都支持，每个音高不同的键各按一次）：
 *   ["1", "3", "5"]      数组形式
 *   "1 3 5" / "1+3+5"    字符串形式（用空格、+ 或 & 分隔多个音）
 *   例：["1'", "5", "1"] 或 "1' 5 1" 表示高音 1 与中音 5、1 同时发声
 * 拍数：1=四分音符，0.5=八分音符，0.25=十六分音符，0.75=附点八分，1.5=附点四分，2=二分音符
 *
 * 和弦版曲谱约定（花海 / 七里香 / 晴天 等）：
 *   - notes 保留原主旋律；新增 chords 伴奏轨，每项 [和弦/单音, 拍数]，和弦音写在低音/中音区
 *   - 播放时把同拍的主旋律音与伴奏和弦合并成一个事件：优先用多指手势 gestures() 把整组音
 *     同时按下并按住（默认 60ms）后一起抬起，形成真正的柱式和弦；若环境不支持多指手势，
 *     则退化为从低音到高音依次快速轮指；同音高会自动去重
 *   - 落后于节拍时不连发追赶，而是整体顺延，避免后一个音把前一个音吞掉
 *   - chords 轨里的 "0" 表示该段时间不弹伴奏
 *
 * 使用步骤：
 *   1. AutoJs6 中开启无障碍服务，并允许截屏
 *   2. 打开游戏里的钢琴弹奏界面
 *   3. 运行本脚本，在 select 弹窗中选择曲目：若当前键位与曲谱不符，脚本会自动点击右侧
 *      绿色「#」按钮切换键位（piano2 ↔ piano1）并重新识别
 *   4. 确认后自动弹奏
 */

var CONFIG = {
  targetWidth: 660,       // 识别前把截图缩放到该宽度（约 660 时琴键直径约 30px）
  darkLum: 85,            // 暗色像素亮度阈值（琴键描边/半音键）
  regionX: [0.14, 0.93],  // 键盘区域占画面宽度的比例
  regionY: [0.52, 0.95],  // 键盘区域占画面高度的比例
  tapPressMs: 90,         // 单音点击琴键按下的时长(ms)
  chordPressMs: 120,      // 和弦整体按住时长(ms)（多指同时按下；退化为轮指时为每个音时长）
  chordMinPressMs: 30,    // 和弦/轮指被快速音符压缩时允许的最短按下时长(ms)
  useMultiTouch: true,    // 和弦使用多指手势同时按下（gestures()），环境不支持或想要轮指时改 false
  catchUpToleranceMs: 20, // 落后节拍超过该值(ms)时不连发追赶，整体顺延（防止连发吞音）
  startDelayMs: 250,      // 开始弹奏前的缓冲(ms)
  switchWaitMs: 900,      // 点击键位切换按钮后等待界面刷新(ms)
  switchRegion: [0.80, 0.22, 0.99, 0.64], // 键位切换按钮搜索区域（占画面比例 x0,y0,x1,y1）
  switchBtnRel: { x: 0.888, y: 0.438 }    // 未检测到按钮时的兜底位置（占画面比例，实测截图）
};

/* ============================================================
 * 一、键位识别（纯算法部分，不依赖 AutoJs 全局对象，便于测试）
 * ============================================================ */

/**
 * 把候选连通域按 y 坐标聚成行，每行内按 x 排序
 */
function clusterRows(comps, S) {
  var arr = comps.slice().sort(function (a, b) { return a.y - b.y; });
  var rows = [];
  var gapT = S * 0.55;
  for (var i = 0; i < arr.length; i++) {
    var c = arr[i];
    if (rows.length === 0) {
      rows.push([c]);
      continue;
    }
    var row = rows[rows.length - 1];
    var my = 0;
    for (var j = 0; j < row.length; j++) my += row[j].y;
    my /= row.length;
    if (Math.abs(c.y - my) <= gapT) row.push(c);
    else rows.push([c]);
  }
  for (var r = 0; r < rows.length; r++) {
    rows[r].sort(function (a, b) { return a.x - b.x; });
  }
  return rows;
}

function filterKeyRows(rows) {
  var out = [];
  for (var i = 0; i < rows.length; i++) {
    if (rows[i].length >= 3) out.push(rows[i]);
  }
  return out;
}

function meanOf(list) {
  var s = 0;
  for (var i = 0; i < list.length; i++) s += list[i];
  return s / list.length;
}

function point(x, y) {
  return { x: x, y: y };
}

/**
 * 在已缩放的图像上识别钢琴键位
 * @param sw 缩放后图像宽
 * @param sh 缩放后图像高
 * @param getPixel function(x, y) -> 0xRRGGBB 整数颜色
 * @param darkLum 暗色阈值
 * @return null 或 { layout:"natural"|"chromatic", keys:{音名:{x,y}}, keyCount:N }
 *         keys 坐标是缩放后图像坐标系
 */
function detectPiano(sw, sh, getPixel, darkLum) {
  if (!sw || !sh || typeof getPixel !== "function") return null;
  if (typeof darkLum !== "number") darkLum = CONFIG.darkLum;

  var S = sw * 0.046; // 琴键直径（缩放后约 30px）
  var rx0 = Math.max(0, Math.floor(sw * CONFIG.regionX[0]));
  var rx1 = Math.min(sw, Math.ceil(sw * CONFIG.regionX[1]));
  var ry0 = Math.max(0, Math.floor(sh * CONFIG.regionY[0]));
  var ry1 = Math.min(sh, Math.ceil(sh * CONFIG.regionY[1]));
  var rw = rx1 - rx0;
  var rh = ry1 - ry0;
  if (rw <= 0 || rh <= 0) return null;

  // 1) 在键盘区域内标记暗色像素
  var mask = new Uint8Array(rw * rh);
  for (var ly = 0; ly < rh; ly++) {
    var y = ry0 + ly;
    var off = ly * rw;
    for (var lx = 0; lx < rw; lx++) {
      var c = getPixel(rx0 + lx, y);
      var r = (c >> 16) & 0xff;
      var g = (c >> 8) & 0xff;
      var b = c & 0xff;
      var lum = (r * 299 + g * 587 + b * 114) / 1000;
      if (lum < darkLum) mask[off + lx] = 1;
    }
  }

  // 2) 连通域分析（4 邻域）
  var stack = new Int32Array(rw * rh);
  var total = rw * rh;
  var minSide = S * 0.62;
  var maxSide = S * 1.5;
  var ringKeys = [];
  var solidKeys = [];

  for (var i = 0; i < total; i++) {
    if (mask[i] !== 1) continue;
    var sp = 0;
    stack[sp++] = i;
    mask[i] = 2;
    var area = 0, sumX = 0, sumY = 0;
    var minx = rw, maxx = -1, miny = rh, maxy = -1;

    while (sp > 0) {
      var cur = stack[--sp];
      var cx = cur % rw;
      var cy = (cur / rw) | 0;
      area++;
      sumX += cx;
      sumY += cy;
      if (cx < minx) minx = cx;
      if (cx > maxx) maxx = cx;
      if (cy < miny) miny = cy;
      if (cy > maxy) maxy = cy;

      if (cx > 0 && mask[cur - 1] === 1) { mask[cur - 1] = 2; stack[sp++] = cur - 1; }
      if (cx < rw - 1 && mask[cur + 1] === 1) { mask[cur + 1] = 2; stack[sp++] = cur + 1; }
      if (cy > 0 && mask[cur - rw] === 1) { mask[cur - rw] = 2; stack[sp++] = cur - rw; }
      if (cy < rh - 1 && mask[cur + rw] === 1) { mask[cur + rw] = 2; stack[sp++] = cur + rw; }
    }

    var bw = maxx - minx + 1;
    var bh = maxy - miny + 1;
    if (bw < minSide || bw > maxSide || bh < minSide || bh > maxSide) continue;
    var aspect = bw / bh;
    if (aspect < 0.7 || aspect > 1.4) continue;
    var fill = area / (bw * bh);
    if (fill < 0.12 || fill > 0.85) continue;

    var comp = {
      x: rx0 + sumX / area,
      y: ry0 + sumY / area,
      w: bw,
      h: bh,
      area: area,
      fill: fill,
      solid: fill > 0.42 // 描边空心圆环(fill≈0.23) 为自然音键；实心圆(fill≈0.63) 为半音键
    };
    if (comp.solid) solidKeys.push(comp);
    else ringKeys.push(comp);
  }

  // 3) 分行
  var ringRows = filterKeyRows(clusterRows(ringKeys, S));
  var solidRows = filterKeyRows(clusterRows(solidKeys, S));

  // 4) 判断布局并给每个键分配音名
  var keys = {};

  // ---- piano1：3 行空心圆环，从上到下 8 / 7 / 7 键 ----
  if (ringRows.length === 3) {
    var top = ringRows[0];
    var mid = ringRows[1];
    var bot = ringRows[2];
    if (top.length === 8 && mid.length === 7 && bot.length === 7) {
      var topNames = ["1'", "2'", "3'", "4'", "5'", "6'", "7'", "1''"];
      var midNames = ["1", "2", "3", "4", "5", "6", "7"];
      var botNames = ["1,", "2,", "3,", "4,", "5,", "6,", "7,"];
      for (var a = 0; a < 8; a++) keys[topNames[a]] = point(top[a].x, top[a].y);
      for (var b = 0; b < 7; b++) keys[midNames[b]] = point(mid[b].x, mid[b].y);
      for (var d = 0; d < 7; d++) keys[botNames[d]] = point(bot[d].x, bot[d].y);
      return { layout: "natural", keys: keys, keyCount: 22 };
    }
  }

  // ---- piano2：2 行空心圆环(6 / 8 键) + 2 行实心半音键(4 / 6 键) ----
  if (ringRows.length === 2 && ringRows[0].length === 6 && ringRows[1].length === 8) {
    var r6 = ringRows[0]; // 上排自然音：1 2 3 1' 2' 3'
    var r8 = ringRows[1]; // 下排自然音：4 5 6 7 4' 5' 6' 7'
    var n6 = ["1", "2", "3", "1'", "2'", "3'"];
    var n8 = ["4", "5", "6", "7", "4'", "5'", "6'", "7'"];
    for (var e = 0; e < 6; e++) keys[n6[e]] = point(r6[e].x, r6[e].y);
    for (var f = 0; f < 8; f++) keys[n8[f]] = point(r8[f].x, r8[f].y);

    var y6 = meanOf(r6.map(function (k) { return k.y; }));
    var y8 = meanOf(r8.map(function (k) { return k.y; }));
    var gap = y8 - y6;

    // 半音键所在行的 y：优先使用检测到的实心键行
    var topSolidY = null;
    var botSolidY = null;
    for (var sr = 0; sr < solidRows.length; sr++) {
      var sy = meanOf(solidRows[sr].map(function (k) { return k.y; }));
      if (sy < y6 - gap * 0.3 && (topSolidY === null || sy > topSolidY)) topSolidY = sy;
      if (sy > y8 + gap * 0.3 && (botSolidY === null || sy < botSolidY)) botSolidY = sy;
    }
    if (topSolidY === null) topSolidY = y6 - gap;
    if (botSolidY === null) botSolidY = y8 + gap * 0.9;

    // 半音键理论上位于两个相邻自然音键的中点；优先吸附到检测到的实心键圆心
    function snapSharp(name, ex, ey) {
      var best = null;
      var bestD = 1e9;
      for (var k = 0; k < solidKeys.length; k++) {
        var sk = solidKeys[k];
        var dx = sk.x - ex;
        var dy = sk.y - ey;
        var dist = Math.sqrt(dx * dx + dy * dy);
        if (dist < bestD) {
          bestD = dist;
          best = sk;
        }
      }
      if (best && bestD <= S * 0.7) keys[name] = point(best.x, best.y);
      else keys[name] = point(ex, ey);
    }

    snapSharp("#1", (r6[0].x + r6[1].x) / 2, topSolidY);
    snapSharp("#2", (r6[1].x + r6[2].x) / 2, topSolidY);
    snapSharp("#1'", (r6[3].x + r6[4].x) / 2, topSolidY);
    snapSharp("#2'", (r6[4].x + r6[5].x) / 2, topSolidY);

    snapSharp("#4", (r8[0].x + r8[1].x) / 2, botSolidY);
    snapSharp("#5", (r8[1].x + r8[2].x) / 2, botSolidY);
    snapSharp("#6", (r8[2].x + r8[3].x) / 2, botSolidY);
    snapSharp("#4'", (r8[4].x + r8[5].x) / 2, botSolidY);
    snapSharp("#5'", (r8[5].x + r8[6].x) / 2, botSolidY);
    snapSharp("#6'", (r8[6].x + r8[7].x) / 2, botSolidY);

    return { layout: "chromatic", keys: keys, keyCount: 24 };
  }

  return null;
}

/**
 * 在已缩放的截图上定位键位切换按钮（键盘右侧的绿色六边形「#」图标）
 * 原理：按钮主体为高饱和绿色（g 明显高于 r、b），在搜索区域内提取绿色像素并做
 * 小半径膨胀连通域分析；粉色「#」图形会把绿色隔成几块，膨胀后即可合并为一个候选。
 * @param sw 缩放后图像宽
 * @param sh 缩放后图像高
 * @param getPixel function(x, y) -> 0xRRGGBB 整数颜色
 * @return null 或 { x, y, w, h, area }（x/y 为按钮中心，缩放后图像坐标系）
 */
function detectSwitchButton(sw, sh, getPixel) {
  if (!sw || !sh || typeof getPixel !== "function") return null;
  var reg = CONFIG.switchRegion;
  var rx0 = Math.max(0, Math.floor(sw * reg[0]));
  var rx1 = Math.min(sw, Math.ceil(sw * reg[2]));
  var ry0 = Math.max(0, Math.floor(sh * reg[1]));
  var ry1 = Math.min(sh, Math.ceil(sh * reg[3]));
  var rw = rx1 - rx0;
  var rh = ry1 - ry0;
  if (rw <= 0 || rh <= 0) return null;

  // 1) 标记绿色像素
  var mask = new Uint8Array(rw * rh);
  for (var ly = 0; ly < rh; ly++) {
    var y = ry0 + ly;
    for (var lx = 0; lx < rw; lx++) {
      var c = getPixel(rx0 + lx, y);
      var r = (c >> 16) & 0xff;
      var g = (c >> 8) & 0xff;
      var b = c & 0xff;
      if (g >= 55 && g >= r * 1.25 && g >= b * 1.5) mask[ly * rw + lx] = 1;
    }
  }

  // 2) 带膨胀半径的连通域分析（把被「#」图形隔开的绿色块并成一块）
  var R = Math.max(1, Math.round(sw * 0.006));
  var visited = new Uint8Array(rw * rh);
  var stack = new Int32Array(rw * rh);
  var minSide = sw * 0.022;
  var maxSide = sw * 0.075;
  var minArea = sw * sw * 0.00012;
  var ex = sw * CONFIG.switchBtnRel.x;
  var ey = sh * CONFIG.switchBtnRel.y;
  var best = null;
  var bestScore = -1;

  for (var i = 0; i < rw * rh; i++) {
    if (mask[i] !== 1 || visited[i]) continue;
    var sp = 0;
    stack[sp++] = i;
    visited[i] = 1;
    var area = 0;
    var minx = rw, maxx = -1, miny = rh, maxy = -1;

    while (sp > 0) {
      var cur = stack[--sp];
      var cx = cur % rw;
      var cy = (cur / rw) | 0;
      area++;
      if (cx < minx) minx = cx;
      if (cx > maxx) maxx = cx;
      if (cy < miny) miny = cy;
      if (cy > maxy) maxy = cy;

      for (var dy = -R; dy <= R; dy++) {
        var ny = cy + dy;
        if (ny < 0 || ny >= rh) continue;
        for (var dx = -R; dx <= R; dx++) {
          var nx = cx + dx;
          if (nx < 0 || nx >= rw) continue;
          var ni = ny * rw + nx;
          if (mask[ni] === 1 && !visited[ni]) {
            visited[ni] = 1;
            stack[sp++] = ni;
          }
        }
      }
    }

    var bw = maxx - minx + 1;
    var bh = maxy - miny + 1;
    if (bw < minSide || bw > maxSide || bh < minSide || bh > maxSide * 1.25) continue;
    if (bw / bh < 0.55 || bw / bh > 1.6) continue;
    if (area < minArea || area / (bw * bh) < 0.12) continue;

    var centerX = rx0 + (minx + maxx) / 2;
    var centerY = ry0 + (miny + maxy) / 2;
    var dist = Math.sqrt((centerX - ex) * (centerX - ex) + (centerY - ey) * (centerY - ey));
    var score = area / (1 + dist / (sw * 0.2));
    if (score > bestScore) {
      bestScore = score;
      best = { x: centerX, y: centerY, w: bw, h: bh, area: area };
    }
  }
  return best;
}

/* ============================================================
 * 二、AutoJs6 环境封装（截图、坐标换算、扫描曲谱、弹奏）
 * ============================================================ */

function imgW(img) {
  try {
    if (typeof img.getWidth === "function") return img.getWidth();
  } catch (e) {}
  return img.width;
}

function imgH(img) {
  try {
    if (typeof img.getHeight === "function") return img.getHeight();
  } catch (e) {}
  return img.height;
}

function scaleImage(img, sx, sy) {
  if (images.scale) return images.scale(img, sx, sy);
  if (images.resize) {
    var w = Math.round(imgW(img) * sx);
    var h = Math.round(imgH(img) * sy);
    return images.resize(img, [w, h]);
  }
  throw new Error("当前环境不支持图片缩放");
}

function screenDeviceSize(screenImg) {
  var W = imgW(screenImg);
  var H = imgH(screenImg);
  return {
    w: (typeof device !== "undefined" && device.width) ? device.width : W,
    h: (typeof device !== "undefined" && device.height) ? device.height : H
  };
}

/**
 * 把截图缩放到识别用尺寸，并提供取色函数
 */
function prepareScaled(screenImg) {
  var W = imgW(screenImg);
  var H = imgH(screenImg);
  if (!W || !H) return null;
  var scale = CONFIG.targetWidth / W;
  var small = scaleImage(screenImg, scale, scale);
  var sw = imgW(small);
  var sh = imgH(small);
  if (!sw || !sh) return null;
  return {
    sw: sw,
    sh: sh,
    pixel: function (x, y) { return images.pixel(small, x, y); }
  };
}

/**
 * 截屏识别键位，并把坐标换算为屏幕点击坐标
 */
function recognizeScreen(screenImg) {
  var ctx = prepareScaled(screenImg);
  if (!ctx) return null;
  var sw = ctx.sw;
  var sh = ctx.sh;

  // 阈值以 85 为主，失败时再尝试 78 / 92
  var lums = [CONFIG.darkLum, 78, 92];
  var res = null;
  for (var i = 0; i < lums.length && !res; i++) {
    res = detectPiano(sw, sh, ctx.pixel, lums[i]);
  }
  if (!res) return null;

  var dev = screenDeviceSize(screenImg);
  var keys = {};
  for (var name in res.keys) {
    if (!Object.prototype.hasOwnProperty.call(res.keys, name)) continue;
    var p = res.keys[name];
    keys[name] = {
      x: Math.round(p.x * dev.w / sw),
      y: Math.round(p.y * dev.h / sh)
    };
  }
  return { layout: res.layout, keyCount: res.keyCount, keys: keys };
}

/**
 * 定位键位切换按钮并换算为屏幕点击坐标
 * 优先用绿色像素检测按钮；检测不到时退回截图中实测的相对位置
 */
function locateSwitchButton(screenImg) {
  var dev = screenDeviceSize(screenImg);
  var nx = CONFIG.switchBtnRel.x;
  var ny = CONFIG.switchBtnRel.y;
  var found = false;
  try {
    var ctx = prepareScaled(screenImg);
    if (ctx) {
      var box = detectSwitchButton(ctx.sw, ctx.sh, ctx.pixel);
      if (box) {
        nx = box.x / ctx.sw;
        ny = box.y / ctx.sh;
        found = true;
      }
    }
  } catch (e) {}
  return {
    x: Math.round(nx * dev.w),
    y: Math.round(ny * dev.h),
    found: found
  };
}

function describeLayout(layout) {
  if (layout === "natural") return "3 行自然音键位（piano1）";
  if (layout === "chromatic") return "4 行半音键位（piano2）";
  return String(layout);
}

function getScriptDir() {
  try {
    if (typeof __dirname === "string" && __dirname) return __dirname;
  } catch (e) {}
  try { return files.cwd(); } catch (e) {}
  try { return engines.myEngine().cwd(); } catch (e) {}
  return "/sdcard/脚本";
}

function getSelfName() {
  try {
    if (typeof __filename === "string" && __filename) return files.getName(__filename);
  } catch (e) {}
  try {
    var eng = engines.myEngine();
    var src = eng.getSource ? eng.getSource() : eng.source;
    if (src) return files.getName(String(src));
  } catch (e) {}
  return "piano.js";
}

function isArray(v) {
  return Object.prototype.toString.call(v) === "[object Array]";
}

/* ============================================================
 * 三、曲谱解析：音符 / 和弦 / 多轨时间轴合并（纯函数，便于测试）
 * ============================================================ */

function isRestNote(v) {
  var s = String(v).trim();
  return s === "0" || s === "-";
}

/**
 * 把一项音符/和弦解析为音名数组（已去重）
 * 支持：
 *   "1" / "1'" / "5," / "#4"    单个音
 *   ["1", "3", "5"]             数组和弦
 *   "1 3 5" / "1+3+5" / "1&3&5" 字符串和弦
 *   "0" / "-"                   休止，返回 []
 */
function parseChord(value) {
  var out = [];
  function add(v) {
    if (v === null || v === undefined) return;
    if (isArray(v)) {
      for (var i = 0; i < v.length; i++) add(v[i]);
      return;
    }
    var s = String(v).trim();
    if (!s || isRestNote(s)) return;
    var parts = s.split(/[\s+&]+/);
    for (var j = 0; j < parts.length; j++) {
      var p = parts[j].trim();
      if (!p || isRestNote(p)) continue;
      if (out.indexOf(p) < 0) out.push(p);
    }
  }
  add(value);
  return out;
}

/**
 * 音高序号（用于和弦从低到高排序）
 * 低音区 1,~7, = -6~0；中音区 1~7 = 1~7；高音区 1'~7' = 8~14；倍高音 1'' = 15
 */
function noteRank(name) {
  var m = /^([#b]?)([1-7])('{0,2}|,{0,2})?$/.exec(String(name).trim());
  if (!m) return 0;
  var acc = m[1] === "#" ? 0.5 : (m[1] === "b" ? -0.5 : 0);
  var deg = parseInt(m[2], 10);
  var oct = 0;
  if (m[3]) oct = m[3].charAt(0) === "'" ? m[3].length : -m[3].length;
  return oct * 7 + deg + acc;
}

/**
 * 把一条顺序轨（notes 或 chords）展开成带拍位的事件列表，返回该轨总拍数
 */
function collectTrackEvents(track, source, raw) {
  var t = 0;
  if (!isArray(track)) return 0;
  for (var i = 0; i < track.length; i++) {
    var ev = track[i];
    if (!isArray(ev) || ev.length < 2) continue;
    var notes = parseChord(ev[0]);
    var beats = Number(ev[1]);
    if (!(beats > 0)) continue;
    if (notes.length > 0) raw.push({ time: t, notes: notes, source: source });
    t += beats;
  }
  return t;
}

/**
 * 合并主旋律轨 notes 与伴奏轨 chords：
 *   - 两轨均从第 0 拍开始，各自顺序累加拍数
 *   - 同一拍位（误差 1e-3 拍内）的音符合并为一个和弦事件，相同音高去重
 *   - 和弦内音按音高从低到高排序（低音 → 高音轮指）
 * @return { events: [{ time, notes }], beats: 总拍数, hasChords: 是否带伴奏轨 }
 */
function buildEvents(song) {
  var raw = [];
  var melodyBeats = collectTrackEvents(song && song.notes, "melody", raw);
  var chordBeats = collectTrackEvents(song && song.chords, "chord", raw);
  raw.sort(function (a, b) { return a.time - b.time; });

  var events = [];
  for (var i = 0; i < raw.length; i++) {
    var r = raw[i];
    var last = events.length ? events[events.length - 1] : null;
    if (last && Math.abs(r.time - last.time) < 1e-3) {
      for (var j = 0; j < r.notes.length; j++) {
        if (last.notes.indexOf(r.notes[j]) < 0) last.notes.push(r.notes[j]);
      }
    } else {
      events.push({ time: r.time, notes: r.notes.slice() });
    }
  }
  for (var k = 0; k < events.length; k++) {
    events[k].notes.sort(function (a, b) { return noteRank(a) - noteRank(b); });
  }
  return { events: events, beats: Math.max(melodyBeats, chordBeats), hasChords: chordBeats > 0 };
}

/**
 * 收集曲谱（含 notes 与 chords 两轨）中出现的所有音名（去重，按首次出现顺序）
 */
function collectSongNotes(song) {
  var list = [];
  var seen = {};
  function scan(track) {
    if (!isArray(track)) return;
    for (var i = 0; i < track.length; i++) {
      var notes = parseChord(track[i] && track[i][0]);
      for (var j = 0; j < notes.length; j++) {
        if (!seen[notes[j]]) {
          seen[notes[j]] = true;
          list.push(notes[j]);
        }
      }
    }
  }
  scan(song && song.notes);
  scan(song && song.chords);
  return list;
}

function isValidTrack(track) {
  if (!isArray(track) || track.length === 0) return false;
  for (var i = 0; i < track.length; i++) {
    var ev = track[i];
    if (!isArray(ev) || ev.length < 2) return false;
    if (typeof ev[0] !== "string" && !isArray(ev[0])) return false;
    if (typeof ev[1] !== "number" || !(ev[1] > 0)) return false;
  }
  return true;
}

function isSongModule(m) {
  if (!m || typeof m !== "object") return false;
  if (!isValidTrack(m.notes)) return false;
  if (m.chords !== undefined && m.chords !== null && !isValidTrack(m.chords)) return false;
  return true;
}

function loadModule(dir, base, full) {
  var tries = ["./" + base, full];
  var lastErr = null;
  for (var i = 0; i < tries.length; i++) {
    try {
      return require(tries[i]);
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr;
}

/**
 * 扫描目录下所有 .js 脚本，把导出了合法 notes 的模块当作曲谱
 */
function scanSongs(dir, selfName) {
  var list = [];
  try {
    list = files.listDir(dir);
  } catch (e) {
    return list;
  }
  var songs = [];
  for (var i = 0; i < list.length; i++) {
    var entry = String(list[i]);
    var base = entry.replace(/^.*[\\\/]/, "");
    if (!/\.js$/i.test(base)) continue;
    if (selfName && base === selfName) continue;

    var full = (entry.indexOf("/") >= 0 || entry.indexOf("\\") >= 0) ? entry : files.join(dir, entry);
    try {
      if (typeof files.isFile === "function" && !files.isFile(full)) continue;
    } catch (e) {}

    try {
      var mod = loadModule(dir, base, full);
      if (mod && mod.default && isSongModule(mod.default)) mod = mod.default;
      if (!isSongModule(mod)) continue;

      var title = String(mod.name || base.replace(/\.js$/i, ""));
      if (mod.artist) title += " - " + mod.artist;
      if (mod.layout === "natural") title += " [piano1·自然音]";
      else if (mod.layout === "chromatic") title += " [piano2·半音]";
      if (isArray(mod.chords) && mod.chords.length > 0) title += " [和弦版]";

      songs.push({ title: title, file: base, song: mod });
    } catch (e) {
      // 不是合法模块或加载失败，跳过
    }
  }
  songs.sort(function (a, b) { return a.title < b.title ? -1 : (a.title > b.title ? 1 : 0); });
  return songs;
}

function findMissingNotes(song, keys) {
  var names = collectSongNotes(song);
  var missing = [];
  for (var i = 0; i < names.length; i++) {
    if (!keys[names[i]]) missing.push(names[i]);
  }
  return missing;
}

function tapPoint(x, y, ms) {
  if (typeof press === "function") press(x, y, ms);
  else click(x, y);
}

/**
 * 截屏并识别键位（失败自动重试，最多 3 次）
 * @return { info, shot } 或 null
 */
function captureRecognize() {
  for (var a = 0; a < 3; a++) {
    if (a > 0) sleep(450);
    try {
      var shot = captureScreen();
      if (!shot) continue;
      var info = recognizeScreen(shot);
      if (info) return { info: info, shot: shot };
    } catch (e) {}
  }
  return null;
}

/**
 * 当前键位与曲谱要求不符时，点击键盘右侧的绿色切换按钮并重新识别
 * @return { info, shot } 或 null（切换后无法识别到钢琴键位）
 */
function switchLayout(song, info, shot) {
  var target = song.layout;
  for (var tries = 0; tries < 2 && info.layout !== target; tries++) {
    var before = info.layout;
    var btn = locateSwitchButton(shot);
    toast("键位不符，正在切换：" + describeLayout(before) + " → " + describeLayout(target));
    tapPoint(btn.x, btn.y, CONFIG.tapPressMs);
    sleep(CONFIG.switchWaitMs);
    var next = captureRecognize();
    if (!next) return null;
    // 界面可能仍在刷新，再确认一次，避免重复点击又切回原键位
    if (next.info.layout === before) {
      sleep(450);
      var check = captureRecognize();
      if (check) next = check;
    }
    info = next.info;
    shot = next.shot;
  }
  return { info: info, shot: shot };
}

/**
 * 多指手势模式下整个和弦的按住时长：默认 chordPressMs；
 * 若和弦之后紧接着快速音符，则压缩到不超过 gapMs - 30，避免压到下一个音
 */
function chordGestureDuration(gapMs) {
  var p = CONFIG.chordPressMs;
  if (typeof gapMs === "number" && isFinite(gapMs) && gapMs > 0) {
    var fit = Math.floor(gapMs - 30);
    if (fit < p) p = fit;
  }
  if (p < CONFIG.chordMinPressMs) p = CONFIG.chordMinPressMs;
  if (p > CONFIG.chordPressMs) p = CONFIG.chordPressMs;
  return p;
}

/**
 * 计算轮指模式下和弦中每个音的按下时长：默认 chordPressMs；
 * 若和弦之后紧接着快速音符（如十六分音符），则压缩按压力度/时长，避免拖拍
 */
function chordPressDuration(noteCount, gapMs) {
  var p = CONFIG.chordPressMs;
  if (typeof gapMs === "number" && isFinite(gapMs) && gapMs > 0) {
    var fit = Math.floor((gapMs - 30) / noteCount);
    if (fit < p) p = fit;
  }
  if (p < CONFIG.chordMinPressMs) p = CONFIG.chordMinPressMs;
  if (p > CONFIG.chordPressMs) p = CONFIG.chordPressMs;
  return p;
}

/**
 * 把一组琴键坐标打包成 gestures() 的多指手势参数：
 * 每个音一根手指，同时按下并原地保持 durationMs 后抬起
 * 每根手指格式：[delay, duration, [x1,y1], [x2,y2]]（两点重合 = 原地按住）
 */
function buildChordStrokes(points, durationMs) {
  var strokes = [];
  for (var i = 0; i < points.length; i++) {
    var x = Math.round(points[i].x);
    var y = Math.round(points[i].y);
    strokes.push([0, durationMs, [x, y], [x, y]]);
  }
  return strokes;
}

/**
 * 弹奏一个和弦事件：优先一次多指手势同时按下整组琴键；
 * 环境不支持多指手势或 CONFIG.useMultiTouch=false 时回退为逐音 press 轮指
 */
function pressChord(points, gestureMs, fallbackMs) {
  if (CONFIG.useMultiTouch && points.length > 1 && typeof gestures === "function") {
    try {
      var ok = gestures.apply(null, buildChordStrokes(points, gestureMs));
      if (ok !== false) return true;
    } catch (e) {}
  }
  for (var i = 0; i < points.length; i++) {
    tapPoint(points[i].x, points[i].y, fallbackMs);
  }
  return false;
}

function playSong(song, keys) {
  var bpm = song.bpm || 75;
  var beatMs = 60000 / bpm;
  var built = buildEvents(song);
  var events = [];
  for (var i = 0; i < built.events.length; i++) {
    var ev = built.events[i];
    var points = [];
    for (var j = 0; j < ev.notes.length; j++) {
      var pt = keys[ev.notes[j]];
      if (pt) points.push(pt);
    }
    if (points.length > 0) events.push({ time: ev.time, points: points });
  }
  if (events.length === 0) {
    toast("曲谱没有可弹奏的音符");
    return;
  }

  var startAt = Date.now() + CONFIG.startDelayMs;
  toast("开始弹奏：" + (song.name || ""));
  for (var k = 0; k < events.length; k++) {
    var e = events[k];
    var target = startAt + e.time * beatMs;
    var now = Date.now();
    if (target > now) {
      sleep(target - now);
    } else if (now - target > CONFIG.catchUpToleranceMs) {
      // 已经落后于节拍：不连发追赶，整体顺延，让后续音符仍保持原有间隔
      startAt += now - target;
    }
    if (e.points.length === 1) {
      tapPoint(e.points[0].x, e.points[0].y, CONFIG.tapPressMs);
    } else {
      // 和弦：points 已按音高从低到高排序；优先多指同时按下，否则逐音轮指
      var gapMs = null;
      if (k + 1 < events.length) gapMs = (events[k + 1].time - e.time) * beatMs;
      var gestureMs = chordGestureDuration(gapMs);
      var fallbackMs = chordPressDuration(e.points.length, gapMs);
      pressChord(e.points, gestureMs, fallbackMs);
    }
  }
  sleep(300);
  toast("演奏完毕：" + (song.name || ""));
}

/* ============================================================
 * 四、主流程
 * ============================================================ */

function main() {
  var dir = getScriptDir();
  var selfName = getSelfName();

  // 1. 扫描当前目录下的 js 曲谱脚本，并用 select 让用户选曲
  var songs = scanSongs(dir, selfName);
  if (songs.length === 0) {
    dialogs.alert(
      "没有找到曲谱",
      "脚本目录：" + dir + "\n" +
      "未发现可用的曲谱 .js 文件。\n" +
      "请把曲谱脚本与本脚本放在同一目录，并确认其通过 module.exports 导出了 name 和 notes。"
    );
    return;
  }
  var titles = [];
  for (var i = 0; i < songs.length; i++) titles.push(songs[i].title);
  var pick = dialogs.select("请选择要弹奏的曲子", titles);
  if (pick < 0 || pick >= songs.length) {
    toast("已取消");
    return;
  }
  var song = songs[pick].song;

  // 2. 权限检查
  if (typeof auto !== "undefined" && auto && !auto.service) {
    toast("请先开启 AutoJs6 的无障碍服务");
    auto.waitFor();
  }
  var captureOk = false;
  try {
    captureOk = requestScreenCapture();
  } catch (e) {
    captureOk = false;
  }
  if (!captureOk) {
    dialogs.alert("需要截屏权限", "未获得截屏权限，无法识别钢琴键位。\n请在弹出的系统窗口中允许 AutoJs6 截屏，然后重新运行脚本。");
    return;
  }
  sleep(400);

  // 3. 截图并识别钢琴键位（失败自动重试）
  var first = captureRecognize();
  if (!first) {
    dialogs.alert(
      "未识别到钢琴键位",
      "请确认：\n" +
      "1. 游戏停留在钢琴弹奏界面（琴键位于屏幕下半部分）\n" +
      "2. AutoJs6 已获得截屏权限\n" +
      "3. 屏幕没有被其他弹窗遮挡\n" +
      "然后重新运行脚本。"
    );
    return;
  }
  var info = first.info;
  var shot = first.shot;

  // 4. 曲谱要求的键位与当前不符时，点击右侧的键位切换按钮自动切换并重新识别
  if ((song.layout === "natural" || song.layout === "chromatic") && info.layout !== song.layout) {
    var switched = switchLayout(song, info, shot);
    if (!switched) {
      dialogs.alert(
        "未识别到钢琴键位",
        "点击键位切换按钮后未能识别到钢琴键位。\n请确认钢琴弹奏界面仍在前台且没有被其他弹窗遮挡，然后重新运行脚本。"
      );
      return;
    }
    info = switched.info;
    if (info.layout !== song.layout) {
      dialogs.alert(
        "键位切换失败",
        "已自动点击右侧的键位切换按钮，但当前仍为" + describeLayout(info.layout) + "。\n" +
        "《" + (song.name || "") + "》需要" + describeLayout(song.layout) + "。\n" +
        "请手动点击钢琴界面右侧的绿色「#」按钮切换键位后再运行脚本。"
      );
      return;
    }
  }

  // 5. 校验曲谱音符在当前键位下是否齐全
  var missing = findMissingNotes(song, info.keys);
  if (missing.length > 0) {
    var msg = "当前识别到：" + describeLayout(info.layout) + "，" + info.keyCount + " 个键。\n";
    if (info.layout === "chromatic" && song.layout === "natural") {
      msg += "《" + (song.name || "") + "》需要 3 行自然音键位（piano1），当前是 4 行半音键位（piano2）。\n" +
        "请在游戏里切换到 3 行键盘（piano1）后再运行脚本。\n";
    } else if (info.layout === "natural" && song.layout === "chromatic") {
      msg += "《" + (song.name || "") + "》需要 4 行半音键位（piano2），当前是 3 行自然音键位（piano1）。\n" +
        "请在游戏里切换到 4 行半音键盘（piano2）后再运行脚本。\n";
    }
    msg += "缺少的音符：" + missing.join(" ");
    dialogs.alert("键位不匹配，无法完整弹奏", msg);
    return;
  }

  // 6. 确认后开始弹奏
  var bpm = song.bpm || 75;
  var built = buildEvents(song);
  var chordCount = 0;
  for (var c = 0; c < built.events.length; c++) {
    if (built.events[c].notes.length > 1) chordCount++;
  }
  var sec = Math.round(built.beats * 60 / bpm);
  var summary = "识别结果：" + describeLayout(info.layout) + "，" + info.keyCount + " 个键\n" +
    "曲目：" + (song.name || "") + (song.artist ? " - " + song.artist : "") + "\n" +
    (built.hasChords ? "伴奏：和弦版（" + chordCount + " 处和弦/和声音组）\n" : "") +
    "速度：" + bpm + " BPM，时长约 " + Math.floor(sec / 60) + " 分 " + (sec % 60) + " 秒\n" +
    "点击「确定」立即开始弹奏，弹奏期间请勿切换界面。";
  if (!dialogs.confirm("准备就绪", summary)) {
    toast("已取消");
    return;
  }
  sleep(300);
  playSong(song, info.keys);
}

/* ============================================================
 * 入口：AutoJs 环境运行 main()；Node 环境导出纯函数用于测试
 * ============================================================ */
var __IS_AUTOJS__ = (typeof auto !== "undefined") && (typeof images !== "undefined") && (typeof files !== "undefined");
if (__IS_AUTOJS__) {
  main();
} else if (typeof module !== "undefined" && module.exports) {
  module.exports = {
    detectPiano: detectPiano,
    detectSwitchButton: detectSwitchButton,
    clusterRows: clusterRows,
    parseChord: parseChord,
    noteRank: noteRank,
    buildEvents: buildEvents,
    collectSongNotes: collectSongNotes,
    isSongModule: isSongModule,
    findMissingNotes: findMissingNotes,
    chordGestureDuration: chordGestureDuration,
    buildChordStrokes: buildChordStrokes,
    pressChord: pressChord,
    CONFIG: CONFIG
  };
}
