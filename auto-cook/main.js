/**
 * 饥困荒野 · 自动烹饪（AutoJs6，远程主脚本）
 * ====================================================================
 * 本文件为远程主脚本，由同仓库的 index.js 启动器下载到本地缓存目录后执行；
 * 也可与 4 张模板图片放在同一目录直接运行。
 * ====================================================================
 * 环境要求:
 *   - AutoJs6 6.8.x（插件中心确认已启用 OpenCV 插件）
 *   - 已授予无障碍服务（点击操作依赖）
 *   - 首次运行会申请截屏权限，请点击“立即开始/允许”
 *
 * 运行步骤:
 *   1. 将本脚本与 4 张模板图片放在同一目录，例如 /sdcard/脚本/auto-cook/；
 *      路径解析已适配常见真机 / 模拟器 / 虚拟机（含 /storage/emulated/0、/mnt/sdcard、
 *      /data/media/0、多用户分身与外置 SD 卡等），并按中文/英文脚本目录自动搜索
 *   2. 用 AutoJs6 打开本脚本点击运行 → 按提示切回游戏（默认 3 秒倒计时后开始识别）
 *   3. 运行中可按 音量上键 停止脚本（可选方式，不影响正常流程）
 *
 * 流程（每轮）:
 *   1. 依次探测当前处于哪个阶段（兼容中途启动/续跑）:
 *        - 识别到 open_cooking_pot.png（打开烹饪锅）→ 点击 → 休眠 500ms，继续步骤 2
 *        - 否则识别到 harvest_dish.png（收获料理）→ 直接从步骤 4 开始执行
 *        - 否则识别到 select_recipe.png（选取烹饪配方）→ 直接从步骤 2 开始执行
 *        - 三者都识别不到 → 停止整个脚本
 *   2. 选取烹饪配方（多配方识别与标记只在第一轮执行一次，第二轮起直接复用第一轮标记的按钮坐标）：
 *        - 只有 1 个 → 直接点击并记录
 *        - 有多个且右侧「烹饪」按钮上方材料已填 → 与左侧烹饪记录逐行比对（一行 = 一个配方，
 *          整行 4 格材料全部一致、忽略顺序才算命中）：
 *            · 命中 → 点击并记录该行的填充按钮，再执行步骤 3
 *            · 未命中 → 不点填充，记录最下面一行为本次配方（后续循环点击其填充按钮），继续执行步骤 3
 *        - 有多个且右侧配方完全为空 → 弹出单选菜单选择要点击的配方（选项按屏幕从上到下排列，
 *          行号仍从下往上计：最下面=1 … 最上面=n），记录后后续循环复用，直到脚本结束/停止时清除
 *        点击后休眠 500ms；首轮连续 10 次没有识别到 → 停止整个脚本
 *   3. 每 300ms 识别 click_cook.png（点击烹饪）→ 出现则点击 → 休眠 500ms；连续 10 次没有 → 停止整个脚本
 *   4. 先识别 harvest_dish.png（收获料理），间隔 500ms 后再识别 open_cooking_pot.png（打开烹饪锅），
 *      如此交替循环（每次只识别一张模板），最多识别 120 次：
 *        - 识别到 harvest_dish.png → 点击 → 休眠 2000ms → 结束本轮
 *        - 识别到 open_cooking_pot.png → 直接结束本轮，进入下一轮
 *        - 120 次都没有 → 停止整个脚本
 *
 * 模板说明:
 *   open_cooking_pot.png / select_recipe.png / click_cook.png / harvest_dish.png
 *   是从 2622×1206 的横屏截图中 1:1 裁剪的，运行时从下方 CONFIG.templateUrls
 *   指定的 Git 仓库地址通过 images.load(url) 直接加载到内存（不落盘），
 *   镜像间自动回退；若远程均失败且本地同目录存在模板则回退本地读取。
 *   若运行设备屏幕宽度不是 2622，脚本会自动按比例缩放模板（见 CONFIG.refScreenWidth）。
 * ====================================================================
 */

var CONFIG = {
  // 模板相似度阈值（0~1），越大越严格。
  threshold: 0.92,
  // 识别轮询间隔（毫秒）
  pollInterval: 300,
  // 步骤 4 专属轮询间隔（毫秒）
  step4PollInterval: 500,
  // 可选：限定识别区域 [x, y, width, height]（屏幕像素），如 [0, 0, 1311, 603]；null 表示全屏
  region: null,
  // 各步骤最多识别次数（超过次数仍未识别到则按对应规则处理）
  attempts: {
    START_DETECT: 10,     // 步骤 1 依次探测三种状态时，每种状态的最大识别次数
    OPEN_COOKING_POT: 10, // 步骤 1（打开烹饪锅）允许等待重试的次数（界面切换可能有延迟）
    SELECT_RECIPE: 10,    // 步骤 2（选取烹饪配方）超过 10 次 → 停止脚本
    CLICK_COOK: 10,       // 步骤 3（点击烹饪）超过 10 次 → 停止脚本
    STEP4: 120            // 步骤 4 单模板交替识别总次数（每 500ms 一次，约 60 秒）→ 仍未命中则停止脚本
  },
  // 找到并点击后的休眠时间（毫秒）
  sleepAfter: {
    OPEN_COOKING_POT: 500,
    SELECT_RECIPE: 500,
    CLICK_COOK: 500,
    HARVEST_DISH: 2000
  },
  // 启动倒计时（毫秒）：留出时间从 AutoJs6 切回游戏
  startDelay: 3000,
  // 模板远程地址（仓库 main 分支 auto-cook 目录），运行时直接加载到内存；前一个失败自动尝试下一个
  // 留空数组则仅从本地同目录读取模板
  templateUrls: [
    "https://raw.githubusercontent.com/ch-awei/dst-mobile-autojs/main/auto-cook/",
    "https://cdn.jsdelivr.net/gh/ch-awei/dst-mobile-autojs@main/auto-cook/"
  ],
  // 远程模板全部加载失败时，是否回退读取本地同目录的模板图片
  templateLocalFallback: true,
  // 模板基准屏幕宽度（裁剪模板时的截屏宽度），用于分辨率不一致时自动缩放模板
  refScreenWidth: 2622,
  // SELECT_RECIPE 多目标识别时最多收集的候选数量
  SELECT_RECIPE_maxMatches: 10,
  // 因识别失败而停止脚本时，自动保存一张截图到脚本目录的 debug/ 下方便排查
  saveDebugShot: true,
  // 提示气泡距屏幕顶部的高度比例（0~1），0.3 即距顶部 30% 当前屏幕高度（自动区分横竖屏）
  toastTopRatio: 0.3,
  // 横屏提示兜底：一加/ColorOS 等机型若 Toast 定位仍异常，改为 true 使用悬浮窗（需开启 AutoJs6 悬浮窗权限，不拦截触摸）
  toastUseFloating: false,
  // 步骤 2 多配方自动匹配（右侧 4 格材料 ↔ 左侧烹饪记录，忽略顺序；以下几何参数以 2622 宽屏幕为基准）
  recipeMatch: {
    enabled: true,
    minSimilarity: 0.5,  // 单格材料相似度下限
    avgSimilarity: 0.6,  // 4 格平均相似度下限
    sampleSize: 14,      // 图标采样网格边长
    // 右侧材料格相对「烹饪」按钮中心的位置
    slotOffsetX: -280,
    slotOffsetY: -203,
    slotStrideX: 148,
    slotWidth: 117,
    slotHeight: 114,
    // 材料图标裁剪区域（相对格子左上角，避开减号与数量角标）
    iconOffsetX: 19,
    iconOffsetY: 32,
    iconWidth: 78,
    iconHeight: 66,
    // 左侧记录材料图标相对「选取配方」按钮中心的位置（第 c 列）
    recordOffsetX: -716,
    recordOffsetY: 11,
    recordStrideX: 119,
    recordIconSize: 73
  }
};

var TEMPLATE_FILES = {
  OPEN_COOKING_POT: "open_cooking_pot.png",
  SELECT_RECIPE: "select_recipe.png",
  CLICK_COOK: "click_cook.png",
  HARVEST_DISH: "harvest_dish.png"
};

var scriptDir = null;           // 脚本所在目录
var templates = {};             // 原始模板图片
var scaledTemplates = null;     // 屏幕宽度与基准不同时的等比缩放模板
var scaledForWidth = 0;         // 已按哪个屏幕宽度生成过缩放模板
var stopRequested = false;      // 用户按音量键请求停止
var chosenRecipeIndex = null;   // 第一轮标记的配方序号（从下往上，1 开始），后续循环沿用
var chosenRecipePoint = null;   // 第一轮标记的配方按钮坐标，后续循环直接复用
var chosenRecipeDesc = "";      // 第一轮标记的配方来源说明（用于启动时打印）
var recipeLocked = false;       // 步骤 2 是否已完成首轮配方标记（之后不再识别多个配方）
var tipWindow = null;           // 悬浮窗提示（横屏兜底）
var tipView = null;             // 悬浮窗内的 TextView
var tipWindowFailed = false;    // 悬浮窗不可用时不再重复尝试

/* ======================== 基础工具 ======================== */

/** 可被“音量键停止”打断的休眠 */
function nap(ms) {
  var end = Date.now() + ms;
  while (Date.now() < end) {
    if (stopRequested) return;
    var left = end - Date.now();
    sleep(left > 100 ? 100 : left);
  }
}

/** 抛出“停止脚本”信号，由 main() 捕获并提示原因 */
function stopScript(reason) {
  var err = new Error("STOP");
  err.stopReason = reason;
  throw err;
}

/**
 * 获取当前屏幕真实宽高与横竖屏方向
 * 不直接使用 device.height：无障碍服务上下文下它在一加等机型横屏时可能仍为竖屏高度，
 * 导致 Toast 的 yOffset 过大而被推到屏幕下方；Display.getRealMetrics() + getRotation() 反映当前实际旋转
 */
function getRealDisplaySize() {
  try {
    var wm = context.getSystemService(context.WINDOW_SERVICE);
    var display = wm.getDefaultDisplay();
    var metrics = new android.util.DisplayMetrics();
    if (display.getRealMetrics) {
      display.getRealMetrics(metrics);
    } else {
      display.getMetrics(metrics);
    }
    var rot = display.getRotation();
    // Surface.ROTATION_90 = 1, Surface.ROTATION_270 = 3
    var landscape = (rot === 1 || rot === 3);
    return { width: metrics.widthPixels, height: metrics.heightPixels, landscape: landscape };
  } catch (e) {
    return { width: device.width, height: device.height, landscape: device.width > device.height };
  }
}

/** 悬浮窗提示（横屏兜底，不拦截触摸） */
function showFloatingTip(text, size, y) {
  if (tipWindowFailed) return false;
  try {
    if (!tipWindow) {
      var density = context.getResources().getDisplayMetrics().density;
      tipView = new android.widget.TextView(context);
      tipView.setTextColor(android.graphics.Color.WHITE);
      tipView.setTextSize(android.util.TypedValue.COMPLEX_UNIT_DIP, 14);
      tipView.setBackgroundColor(android.graphics.Color.parseColor("#CC000000"));
      tipView.setPadding(Math.round(16 * density), Math.round(8 * density),
                         Math.round(16 * density), Math.round(8 * density));
      tipWindow = floaty.rawWindow(tipView);
      tipWindow.setTouchable(false);
    }
    tipView.setText(text);
    var x = Math.max(0, Math.round((size.width - tipWindow.getWidth()) / 2));
    tipWindow.setPosition(x, y);
    return true;
  } catch (e) {
    tipWindowFailed = true;
    return false;
  }
}

/** 在距屏幕顶部 toastTopRatio 比例处显示提示（兼容横屏与竖屏） */
function showToast(text) {
  var msg = String(text);
  try {
    var size = getRealDisplaySize();
    // 横屏时可视高度为短边；竖屏时沿用 height，保持原 30% 位置
    var viewHeight = size.landscape ? Math.min(size.width, size.height) : size.height;
    var y = Math.round(viewHeight * CONFIG.toastTopRatio);

    if (CONFIG.toastUseFloating && showFloatingTip(msg, size, y)) return;

    var t = android.widget.Toast.makeText(context, msg, android.widget.Toast.LENGTH_SHORT);
    t.setGravity(android.view.Gravity.TOP | android.view.Gravity.CENTER_HORIZONTAL, 0, y);
    t.show();
  } catch (e) {
    toast(msg);
  }
}

/** 脚本结束时显示汇总模态弹窗（循环次数、结束原因、使用配方）；弹窗不可用时回退 Toast */
function showEndDialog(round, reason, recipe) {
  var text = "共循环次数：" + round + " 次\n" +
             "结束原因：" + reason + "\n" +
             "使用配方：" + (recipe || "未选择");
  try {
    dialogs.alert("自动烹饪已结束", text);
  } catch (e) {
    showToast(text);
  }
}

// 常见真机、模拟器、虚拟机的外置存储挂载点
var STORAGE_ROOTS = [
  "/sdcard",
  "/storage/emulated/0",
  "/mnt/sdcard",
  "/mnt/sdcard0",
  "/storage/sdcard0",
  "/sdcard0",
  "/data/media/0",
  "/mnt/user/0/emulated/0",
  "/storage/emulated/10", // 应用分身 / 多用户空间
  "/storage/emulated/11",
  "/storage/external_sd", // 外置 SD 卡
  "/mnt/extsd",
  "/storage/sdcard1"
];

// 常见的脚本存放目录名（中文 / 英文系统、AutoJs6 默认目录等）
var COMMON_SCRIPT_DIRS = [
  "脚本", "Scripts", "scripts", "AutoJs6", "autojs6",
  "AutoJs", "Auto.js", "auto-cook", "Download", "Documents"
];

/** 统一路径格式：去掉 file:// 前缀、解码 URI 中文、转换反斜杠 */
function normalizePath(p) {
  if (!p) return null;
  var s = String(p).trim();
  if (/^file:\/\//i.test(s)) s = s.substring(7);
  if (s.indexOf("%") >= 0) {
    try { s = decodeURIComponent(s); } catch (e) { /* ignore */ }
  }
  return s.replace(/\\/g, "/");
}

/** 动态获取 + 静态兜底的存储根目录，只保留实际存在的 */
function getStorageRoots() {
  var list = [];
  function add(p) {
    p = normalizePath(p);
    if (p && list.indexOf(p) < 0) list.push(p);
  }
  try { add(files.getSdcardPath()); } catch (e) { /* ignore */ }
  try { add(android.os.Environment.getExternalStorageDirectory().getAbsolutePath()); } catch (e) { /* ignore */ }
  for (var i = 0; i < STORAGE_ROOTS.length; i++) add(STORAGE_ROOTS[i]);

  var existing = [];
  for (var j = 0; j < list.length; j++) {
    try {
      if (files.exists(list[j])) existing.push(list[j]);
    } catch (e) { /* ignore */ }
  }
  return existing;
}

/** 判断目录内是否齐全全部模板图片 */
function hasAllTemplates(dir) {
  if (!dir) return false;
  try {
    for (var key in TEMPLATE_FILES) {
      if (!files.isFile(files.join(dir, TEMPLATE_FILES[key]))) return false;
    }
  } catch (e) { return false; }
  return true;
}

/**
 * 查找模板图片所在目录（优先脚本自身路径，再适配真机/模拟器/虚拟机的常见路径）
 */
function findScriptDir() {
  var checked = {};
  function check(dir) {
    dir = normalizePath(dir);
    if (!dir || checked[dir]) return null;
    checked[dir] = true;
    return hasAllTemplates(dir) ? dir : null;
  }

  // 1) 运行时路径：无论手机、模拟器还是虚拟机，只要能拿到脚本路径就最准确
  var runtimeDirs = [];
  try { runtimeDirs.push(files.cwd()); } catch (e) { /* ignore */ }
  try {
    var src = engines.myEngine().source;
    if (src) {
      var p = normalizePath(src);
      var i = Math.max(p.lastIndexOf("/"), p.lastIndexOf("\\"));
      if (i > 0) runtimeDirs.push(p.substring(0, i));
    }
  } catch (e) { /* ignore */ }
  for (var r = 0; r < runtimeDirs.length; r++) {
    var runDir = normalizePath(runtimeDirs[r]);
    var hit = check(runDir);
    if (hit) return hit;
    if (runDir) {
      hit = check(files.join(runDir, "auto-cook"));
      if (hit) return hit;
      // 远程启动器缓存目录（与启动器脚本同级）
      hit = check(files.join(runDir, ".remote-auto-cook"));
      if (hit) return hit;
      // 以 cacheDir 作为 source 兜底（execScript 执行时 source 为脚本代码）
      hit = check(files.join(files.cwd(), ".remote-auto-cook"));
      if (hit) return hit;
    }
  }

  // 2) 各存储根目录 + 常见脚本目录组合
  var roots = getStorageRoots();
  for (var i = 0; i < roots.length; i++) {
    var root = roots[i];
    hit = check(root);
    if (hit) return hit;
    for (var j = 0; j < COMMON_SCRIPT_DIRS.length; j++) {
      var sub = COMMON_SCRIPT_DIRS[j];
      hit = check(files.join(root, sub));
      if (hit) return hit;
      hit = check(files.join(root, sub, "auto-cook"));
      if (hit) return hit;
    }
    hit = check(files.join(root, "auto-cook"));
    if (hit) return hit;
  }

  // 3) 兜底：在存储根目录下有限深度搜索（适配自定义目录名）
  var maxDepth = 3;
  var maxScan = 400;
  var scanned = 0;
  for (var k = 0; k < roots.length; k++) {
    var queue = [{ path: roots[k], depth: 0 }];
    while (queue.length > 0 && scanned < maxScan) {
      var cur = queue.shift();
      scanned++;
      if (cur.depth >= maxDepth) continue;
      var names = null;
      try { names = files.listDir(cur.path); } catch (e) { names = null; }
      if (!names) continue;
      for (var n = 0; n < names.length; n++) {
        var name = names[n];
        if (!name || name.charAt(0) === "." || name === "Android") continue;
        var child = files.join(cur.path, name);
        if (!files.isDir(child)) continue;
        // 先用单张特征模板快速筛选，减少无谓的 4 次检查
        try {
          if (!files.exists(files.join(child, TEMPLATE_FILES.OPEN_COOKING_POT))) {
            if (cur.depth + 1 < maxDepth) queue.push({ path: child, depth: cur.depth + 1 });
            continue;
          }
        } catch (e) { continue; }
        hit = check(child);
        if (hit) return hit;
      }
    }
  }
  return null;
}

/** 获取当前脚本所在（或缓存）目录，用于保存调试截图，不要求目录中存在模板 */
function findRuntimeDir() {
  var candidates = [];
  try { candidates.push(files.cwd()); } catch (e) { /* ignore */ }
  try {
    var src = engines.myEngine().source;
    if (src && typeof src === "string" && src.indexOf("\n") < 0 && src.length < 512) {
      var p = normalizePath(src);
      var i = Math.max(p.lastIndexOf("/"), p.lastIndexOf("\\"));
      if (i > 0) candidates.push(p.substring(0, i));
    }
  } catch (e) { /* ignore */ }
  for (var j = 0; j < candidates.length; j++) {
    var dir = normalizePath(candidates[j]);
    if (dir) {
      try { if (files.exists(dir)) return dir; } catch (e) { /* ignore */ }
    }
  }
  try { return normalizePath(files.getSdcardPath()); } catch (e) { /* ignore */ }
  return "/sdcard";
}

/** 从远程 URL 加载单张模板（多个镜像依次尝试），失败返回 null */
function loadRemoteTemplate(key, fileName) {
  var urls = CONFIG.templateUrls || [];
  var errors = [];
  for (var i = 0; i < urls.length; i++) {
    var base = String(urls[i]);
    if (base.charAt(base.length - 1) !== "/") base += "/";
    var url = base + fileName;
    try {
      console.log("加载远程模板 " + key + ": " + url);
      var img = images.load(url);
      if (img) return img;
      errors.push(url + " 返回空");
    } catch (e) {
      errors.push(url + " " + (e && e.message ? e.message : e));
    }
  }
  if (errors.length > 0) {
    console.warn("远程模板加载失败 " + key + ": " + errors.join("; "));
  }
  return null;
}

/** 读取并缓存全部模板图片：优先远程加载到内存，失败时可回退本地同目录 */
function loadTemplates() {
  var failed = [];
  var localDir = null;
  var localDirChecked = false;

  for (var key in TEMPLATE_FILES) {
    var fileName = TEMPLATE_FILES[key];
    var img = null;

    if (CONFIG.templateUrls && CONFIG.templateUrls.length > 0) {
      img = loadRemoteTemplate(key, fileName);
    }

    if (!img && CONFIG.templateLocalFallback) {
      if (!localDirChecked) {
        localDirChecked = true;
        localDir = findScriptDir();
      }
      if (localDir) {
        var path = files.join(localDir, fileName);
        if (files.exists(path)) {
          try { img = images.read(path); } catch (e) { img = null; }
        }
      }
    }

    if (!img) {
      failed.push(fileName);
      continue;
    }
    templates[key] = img;
  }

  if (failed.length > 0) {
    throw new Error("模板图片加载失败: " + failed.join(", ") +
      "（已尝试远程地址与本地目录，请检查网络或模板文件是否存在）");
  }
}

/** 释放模板图片占用的原生内存 */
function recycleImage(img) {
  if (!img) return;
  try {
    img.recycle();
  } catch (e) {
    try { images.recycle(img); } catch (e2) { /* ignore */ }
  }
}

/** 释放全部资源 */
function cleanup() {
  for (var key in templates) {
    recycleImage(templates[key]);
  }
  templates = {};
  if (scaledTemplates) {
    for (var k in scaledTemplates) {
      recycleImage(scaledTemplates[k]);
    }
    scaledTemplates = null;
  }
  chosenRecipeIndex = null; // 脚本结束：清除已记住的 SELECT_RECIPE 选择
  chosenRecipePoint = null;
  chosenRecipeDesc = "";
  recipeLocked = false;
  try { if (tipWindow) tipWindow.exit(); } catch (e) { /* ignore */ }
  tipWindow = null;
  tipView = null;
  tipWindowFailed = false;
  try { images.stopScreenCapture(); } catch (e) { /* ignore */ }
}

/** 屏幕宽度与模板基准不同时，按比例生成缩放模板；一致则直接用原模板 */
function prepareTemplatesForWidth(screenWidth) {
  if (scaledForWidth === screenWidth) return;
  scaledForWidth = screenWidth;

  var sf = screenWidth / CONFIG.refScreenWidth;
  if (Math.abs(sf - 1) < 0.02) return;

  var scaled = {};
  try {
    for (var key in templates) {
      var img = images.scale(templates[key], sf, sf);
      if (!img) throw new Error(key + " 缩放返回空");
      scaled[key] = img;
    }
    scaledTemplates = scaled;
  } catch (e) {
    for (var k in scaled) {
      recycleImage(scaled[k]);
    }
    scaledTemplates = null;
  }
}

/** 获取当前屏幕应使用的模板（分辨率不一致时取缩放版） */
function getTemplate(key) {
  return (scaledTemplates && scaledTemplates[key]) ? scaledTemplates[key] : templates[key];
}

/** 失败时保存一张当前屏幕截图，便于排查识别不到的原因 */
function saveDebugShot(tag) {
  if (!CONFIG.saveDebugShot || !scriptDir) return;
  try {
    var dir = files.join(scriptDir, "debug");
    // ensureDir 语义是确保 path 的父目录存在，需以 / 结尾才会创建 debug 目录本身
    files.ensureDir(dir + "/");
    var path = files.join(dir, tag + "_" + Date.now() + ".png");
    var screen = images.captureScreen();
    if (screen) {
      screen.saveTo(path);
    }
  } catch (e) { /* ignore */ }
}

/* ======================== 识别与点击 ======================== */

/** 在已截取的屏幕图片中查找单个模板，返回中心点 */
function findInScreen(screen, key, threshold) {
  prepareTemplatesForWidth(screen.getWidth());
  var tpl = getTemplate(key);
  var option = { threshold: threshold || CONFIG.threshold };
  if (CONFIG.region) option.region = CONFIG.region;
  var p = images.findImage(screen, tpl, option);
  if (!p) return null;
  // findImage 返回的是匹配区域左上角，转换为模板中心点更利于点击
  return {
    x: Math.round(p.x + tpl.getWidth() / 2),
    y: Math.round(p.y + tpl.getHeight() / 2)
  };
}

/**
 * 截屏并在其中查找指定模板（单个结果）
 * @param {string} key 模板键名，如 "OPEN_COOKING_POT"
 * @returns {{x:number, y:number}|null} 命中时返回模板中心点（屏幕坐标），否则 null
 */
function findOnScreen(key) {
  try {
    var screen = images.captureScreen();
    if (!screen) {
      return null;
    }
    return findInScreen(screen, key, CONFIG.threshold);
  } catch (e) {
    return null;
  }
}

/**
 * 截屏并查找指定模板的全部匹配位置（用于屏幕上同时出现多个按钮的情况）
 * @param {string} key 模板键名
 * @param {number} maxMatches 最多收集多少个候选
 * @returns {Array<{x:number, y:number, similarity:number}>} 已去重，按“从下往上”排序（索引 0 = 最下面）
 */
function findAllOnScreen(key, maxMatches) {
  try {
    var screen = images.captureScreen();
    if (!screen) {
      return [];
    }

    prepareTemplatesForWidth(screen.getWidth());
    var tpl = getTemplate(key);

    var option = { threshold: CONFIG.threshold, max: maxMatches };
    if (CONFIG.region) option.region = CONFIG.region;

    var result = images.matchTemplate(screen, tpl, option);
    var matches = (result && result.matches) ? result.matches : [];
    if (matches.length === 0) return [];

    // 统一转换为模板中心点
    var list = [];
    for (var i = 0; i < matches.length; i++) {
      var m = matches[i];
      if (!m || !m.point) continue;
      list.push({
        x: Math.round(m.point.x + tpl.getWidth() / 2),
        y: Math.round(m.point.y + tpl.getHeight() / 2),
        similarity: (typeof m.similarity === "number") ? m.similarity : 0
      });
    }

    // 相似度高的优先，并剔除互相重叠的重复匹配
    list.sort(function (a, b) { return b.similarity - a.similarity; });
    var minDist = Math.min(tpl.getWidth(), tpl.getHeight()) * 0.6;
    var kept = [];
    for (var j = 0; j < list.length; j++) {
      var c = list[j];
      var dup = false;
      for (var k = 0; k < kept.length; k++) {
        var dx = c.x - kept[k].x;
        var dy = c.y - kept[k].y;
        if (Math.sqrt(dx * dx + dy * dy) < minDist) { dup = true; break; }
      }
      if (!dup) kept.push(c);
    }

    // 按“从下往上”排序：y 越大越靠下；同一高度按从右到左
    kept.sort(function (a, b) {
      if (b.y !== a.y) return b.y - a.y;
      return b.x - a.x;
    });
    return kept;
  } catch (e) {
    return [];
  }
}

/**
 * 每隔 pollInterval 毫秒识别一次（单个结果），直到命中或达到最大次数
 * @returns {{x:number, y:number}|null}
 */
function waitFor(key, maxAttempts) {
  for (var i = 1; i <= maxAttempts; i++) {
    if (stopRequested) return null;

    var p = findOnScreen(key);
    if (p) {
      return p;
    }
    if (i < maxAttempts) nap(CONFIG.pollInterval);
  }
  return null;
}

/**
 * 每隔 pollInterval 毫秒识别一次（收集全部匹配），直到至少命中 1 个或达到最大次数
 * @returns {Array<{x:number, y:number, similarity:number}>} 空数组表示未找到
 */
function waitForAll(key, maxAttempts) {
  for (var i = 1; i <= maxAttempts; i++) {
    if (stopRequested) return [];

    var list = findAllOnScreen(key, CONFIG.SELECT_RECIPE_maxMatches || 10);
    if (list.length > 0) {
      return list;
    }
    if (i < maxAttempts) nap(CONFIG.pollInterval);
  }
  return [];
}

/**
 * 步骤 4：先识别 HARVEST_DISH，间隔 step4PollInterval 毫秒后再识别 OPEN_COOKING_POT，如此循环；
 *         每次只识别一张模板，命中任一模板即返回
 * @returns {{key:string, point:{x:number,y:number}, attempt:number}|null} 达到最大次数仍未命中返回 null
 */
function waitForCookOrHarvest(maxAttempts) {
  var order = ["HARVEST_DISH", "OPEN_COOKING_POT"];
  var idx = 0;
  for (var i = 1; i <= maxAttempts; i++) {
    if (stopRequested) return null;
    var key = order[idx];
    idx = (idx + 1) % order.length;
    var p = findOnScreen(key);
    if (p) return { key: key, point: p, attempt: i };
    if (i < maxAttempts) nap(CONFIG.step4PollInterval);
  }
  return null;
}

/* ======================== 配方自动匹配 ======================== */

/** 生成 0~3 的全排列，用于忽略材料顺序的一一配对 */
function genPermutations4() {
  var out = [];
  for (var a = 0; a < 4; a++) {
    for (var b = 0; b < 4; b++) {
      if (b === a) continue;
      for (var c = 0; c < 4; c++) {
        if (c === a || c === b) continue;
        out.push([a, b, c, 6 - a - b - c]);
      }
    }
  }
  return out;
}
var PERMUTATIONS_4 = genPermutations4();

/** 读取屏幕像素 RGB（越界返回黑色） */
function pixelRGB(screen, x, y) {
  x = Math.round(x);
  y = Math.round(y);
  if (x < 0 || y < 0 || x >= screen.getWidth() || y >= screen.getHeight()) return [0, 0, 0];
  var c = images.pixel(screen, x, y);
  return [(c >> 16) & 255, (c >> 8) & 255, c & 255];
}

/** 采样图标区域：灰度 + 色度，降低左右两侧背景色差异带来的影响 */
function sampleIcon(screen, x, y, w, h) {
  var size = CONFIG.recipeMatch.sampleSize;
  var gray = [], chroma = [];
  for (var j = 0; j < size; j++) {
    var sy = y + (j + 0.5) * h / size;
    for (var i = 0; i < size; i++) {
      var rgb = pixelRGB(screen, x + (i + 0.5) * w / size, sy);
      gray.push(0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2]);
      chroma.push(rgb);
    }
  }
  return { gray: gray, chroma: chroma };
}

/** 计算两个材料图标的相似度：灰度相关系数 0.7 + 色度相近度 0.3 */
function iconSimilarity(a, b) {
  var n = a.gray.length, ma = 0, mb = 0;
  for (var i = 0; i < n; i++) { ma += a.gray[i]; mb += b.gray[i]; }
  ma /= n;
  mb /= n;
  var num = 0, da2 = 0, db2 = 0;
  for (var j = 0; j < n; j++) {
    var da = a.gray[j] - ma, db = b.gray[j] - mb;
    num += da * db;
    da2 += da * da;
    db2 += db * db;
  }
  var ncc = num / (Math.sqrt(da2 * db2) + 1e-6);
  var cd = 0;
  for (var k = 0; k < n; k++) {
    var ca = a.chroma[k], cb = b.chroma[k];
    var sa = ca[0] + ca[1] + ca[2] + 1, sb = cb[0] + cb[1] + cb[2] + 1;
    cd += Math.abs(ca[0] / sa - cb[0] / sb) +
      Math.abs(ca[1] / sa - cb[1] / sb) +
      Math.abs(ca[2] / sa - cb[2] / sb);
  }
  cd = cd / n / 2;
  return 0.7 * ncc + 0.3 * (1 - cd);
}

/**
 * 多配方自动匹配：左侧烹饪记录一行 = 一个配方（候选即该行右侧的填充按钮）。
 * 若右侧「烹饪」按钮上方材料已填，则与候选行各自的整行 4 格材料做忽略顺序的一一比对：
 *   - matched：整行完全一致 → 返回该行的填充按钮
 *   - rightOnly：右侧有填充但匹配不到任何整行记录 → 首次记录最下面一行配方且不点填充，
 *     之后的循环点击最下面一行的填充按钮
 *   - empty：右侧完全为空 → 交由手动菜单选择
 */
function matchRecordBySlots(candidates) {
  var cfg = CONFIG.recipeMatch;
  if (!cfg.enabled) return { status: "empty" };
  try {
    var screen = images.captureScreen();
    if (!screen) return { status: "empty" };

    var cook = findInScreen(screen, "CLICK_COOK", CONFIG.threshold);
    if (!cook) return { status: "empty" };

    var sf = screen.getWidth() / CONFIG.refScreenWidth;
    var slotIcons = [];
    for (var s = 0; s < 4; s++) {
      var sx = cook.x + (cfg.slotOffsetX + cfg.slotStrideX * s) * sf;
      var sy = cook.y + cfg.slotOffsetY * sf;
      // 左上角红色减号角标只在已填材料时出现，用于判断该格是否有材料
      var badge = pixelRGB(screen, sx + 6 * sf, sy + 7 * sf);
      if (!(badge[0] > 110 && badge[0] - badge[1] > 50 && badge[0] - badge[2] > 50)) {
        continue;
      }
      slotIcons.push(sampleIcon(screen,
        sx + cfg.iconOffsetX * sf, sy + cfg.iconOffsetY * sf,
        cfg.iconWidth * sf, cfg.iconHeight * sf));
    }
    if (slotIcons.length === 0) return { status: "empty" };
    if (slotIcons.length < 4) return { status: "rightOnly" };

    var bestCandidate = null, bestAvg = 0;
    var half = cfg.recordIconSize * sf / 2;
    for (var c = 0; c < candidates.length; c++) {
      var cand = candidates[c];
      var rowIcons = [];
      for (var col = 0; col < 4; col++) {
        var rx = cand.x + (cfg.recordOffsetX + cfg.recordStrideX * col) * sf;
        var ry = cand.y + cfg.recordOffsetY * sf;
        rowIcons.push(sampleIcon(screen, rx - half, ry - half, half * 2, half * 2));
      }
      // 4 格材料与 4 列记录一一配对（忽略顺序），取最优排列
      for (var p = 0; p < PERMUTATIONS_4.length; p++) {
        var perm = PERMUTATIONS_4[p];
        var sum = 0, min = 1;
        for (var j = 0; j < 4; j++) {
          var sim = iconSimilarity(slotIcons[j], rowIcons[perm[j]]);
          sum += sim;
          if (sim < min) min = sim;
        }
        var avg = sum / 4;
        if (min >= cfg.minSimilarity && avg >= cfg.avgSimilarity && avg > bestAvg) {
          bestAvg = avg;
          bestCandidate = cand;
        }
      }
    }
    if (bestCandidate) return { status: "matched", candidate: bestCandidate };
    return { status: "rightOnly" };
  } catch (e) { return { status: "empty" }; }
}

/** 记录首轮标记的配方（序号从下往上，1 = 最下面），供后续循环复用 */
function markRecipe(point, indexFromBottom, desc) {
  chosenRecipeIndex = indexFromBottom;
  chosenRecipePoint = point;
  chosenRecipeDesc = desc;
  return { point: point, skipFill: false };
}

/**
 * 首轮从多个候选中确定并标记配方（之后循环不再调用本函数，直接复用 chosenRecipePoint）
 * 返回 {point, skipFill}：skipFill=true 表示步骤 2 不点填充按钮（仍继续执行步骤 3、4）
 * - 只有 1 个：直接标记该候选
 * - 有多个：
 *     · 右侧已填且整行匹配到左侧记录 → 标记该记录的填充按钮
 *     · 右侧已填但匹配不到任何记录 → 不点填充，标记最下面一行（序号 1）作为本次配方，继续执行步骤 3
 *     · 右侧为空且已记住序号 → 直接沿用，不再弹窗；
 *       若记住的序号超出当前按钮数量，则改用最上面的按钮并记录警告
 *     · 右侧为空且尚未记住序号 → 弹出单选菜单（选项按屏幕从上到下排列，行号从下往上计：
 *       最下面 = 1，中间 = 2，最上面 = 3），选择后标记并记住；取消菜单则停止脚本
 * @param {string} key 模板键名
 * @param {Array<{x:number, y:number}>} candidates 已按“从下往上”排序的候选列表
 */
function chooseTarget(key, candidates) {
  var n = candidates.length;
  if (n === 1) return markRecipe(candidates[0], 1, "唯一配方（第 1 行）");

  var decision = matchRecordBySlots(candidates);
  if (decision.status === "matched") {
    var matchedIdx = 1;
    for (var i = 0; i < n; i++) {
      if (candidates[i].x === decision.candidate.x && candidates[i].y === decision.candidate.y) {
        matchedIdx = i + 1;
        break;
      }
    }
    return markRecipe(decision.candidate, matchedIdx, "左侧记录匹配第 " + matchedIdx + " 行");
  }
  if (decision.status === "rightOnly") {
    chosenRecipeIndex = 1; // 序号 1 = 最下面
    chosenRecipePoint = candidates[0];
    chosenRecipeDesc = "右侧已填未匹配，使用最下面一行（第 1 行，首轮不点填充）";
    return { point: null, skipFill: true };
  }

  // 已记住序号 → 直接沿用（仅第一轮需要输入）
  if (chosenRecipeIndex !== null) {
    var idx = chosenRecipeIndex;
    if (idx > n) idx = n;
    return markRecipe(candidates[idx - 1], idx, "沿用第 " + idx + " 行");
  }

  var picked = showRecipeSelectMenu(n);
  if (stopRequested || picked === null) return null;
  if (picked < 0) {
    stopScript("已取消选择配方，脚本停止");
  }
  return markRecipe(candidates[picked - 1], picked, "菜单选择第 " + picked + " 行");
}

/**
 * 弹出单选菜单选择配方，返回从下往上的行号（1 = 最下面，n = 最上面）；取消返回 -1，脚本被停止返回 null
 */
function showRecipeSelectMenu(n) {
  var items = [];
  // 菜单按屏幕从上到下展示，与左侧记录视觉顺序一致
  for (var row = n; row >= 1; row--) {
    var label;
    if (row === n) label = "最上面（第 " + row + " 行）";
    else if (row === 1) label = "最下面（第 1 行）";
    else label = "第 " + row + " 行";
    items.push(label);
  }
  if (stopRequested) return null;

  var title = "识别到 " + n + " 个配方按钮，请选择要点击的配方";
  var sel = dialogs.select(title, items);
  if (stopRequested) return null;
  if (typeof sel !== "number" || sel < 0 || sel >= n) return -1;
  // 菜单索引 0 = 最上面（第 n 行），需换算为从下往上的行号
  return n - sel;
}

/** 点击模板中心点 */
function clickAt(key, p) {
  try {
    return !!click(p.x, p.y);
  } catch (e) {
    return false;
  }
}

/* ======================== 每轮流程 ======================== */

/**
 * 步骤 1 探测：按顺序识别 OPEN_COOKING_POT → HARVEST_DISH → SELECT_RECIPE，
 * 决定本轮从哪一步开始（1 / 4 / 2）；返回 step=0 表示三者均未识别到
 */
function detectEntry() {
  var attempts = CONFIG.attempts.START_DETECT;

  var p = waitFor("OPEN_COOKING_POT", attempts);
  if (p) return { step: 1, point: p };
  if (stopRequested) return { step: 0, point: null };

  p = waitFor("HARVEST_DISH", attempts);
  if (p) return { step: 4, point: p };
  if (stopRequested) return { step: 0, point: null };

  p = waitFor("SELECT_RECIPE", attempts);
  if (p) return { step: 2, point: null }; // 步骤 2 需多目标识别，届时重新收集全部候选
  return { step: 0, point: null };
}

function runRound(round) {
  // ---------- 步骤 1：探测入口状态 ----------
  var entry = detectEntry();
  if (stopRequested) return;
  if (entry.step === 0) {
    saveDebugShot("START_DETECT");
    stopScript("未识别到 OPEN_COOKING_POT / HARVEST_DISH / SELECT_RECIPE，脚本停止");
  }

  // ---------- 步骤 1 动作：打开烹饪锅 → 点击 → 休眠 500ms ----------
  if (entry.step === 1) {
    clickAt("OPEN_COOKING_POT", entry.point);
    nap(CONFIG.sleepAfter.OPEN_COOKING_POT);
  }

  // ---------- 步骤 2、3：入口为步骤 1 或 2 时执行 ----------
  if (entry.step <= 2) {
    if (recipeLocked && chosenRecipePoint) {
      // 第二轮起：直接复用第一轮标记的配方位置，不再识别多个配方
      clickAt("SELECT_RECIPE", chosenRecipePoint);
      nap(CONFIG.sleepAfter.SELECT_RECIPE);
    } else {
      // 首轮：识别 SELECT_RECIPE（可能 1~3 个）并标记本次配方
      var list = waitForAll("SELECT_RECIPE", CONFIG.attempts.SELECT_RECIPE);
      if (stopRequested) return;
      if (list.length === 0) {
        saveDebugShot("SELECT_RECIPE");
        stopScript("连续 " + CONFIG.attempts.SELECT_RECIPE + " 次未识别到 SELECT_RECIPE，脚本停止");
      }
      var chosen = chooseTarget("SELECT_RECIPE", list);
      if (stopRequested || !chosen) return;
      recipeLocked = true;
      console.log("开始使用配方: " + chosenRecipeDesc + "，第 " + chosenRecipeIndex + " 行（从下往上）");

      // 首轮未匹配时只记录配方不点填充，其余情况点击选定记录的填充按钮
      if (!chosen.skipFill) {
        clickAt("SELECT_RECIPE", chosen.point);
        nap(CONFIG.sleepAfter.SELECT_RECIPE);
      }
    }
  }

  // ---------- 步骤 3：每 300ms 识别 CLICK_COOK，超过 10 次没有 → 停止脚本 ----------
  if (entry.step <= 2) {
    var p = waitFor("CLICK_COOK", CONFIG.attempts.CLICK_COOK);
    if (stopRequested) return;
    if (!p) {
      saveDebugShot("CLICK_COOK");
      stopScript("连续 " + CONFIG.attempts.CLICK_COOK + " 次未识别到 CLICK_COOK，脚本停止");
    }
    clickAt("CLICK_COOK", p);
    nap(CONFIG.sleepAfter.CLICK_COOK);
  }

  // ---------- 步骤 4：先 HARVEST_DISH，间隔 500ms 后 OPEN_COOKING_POT，交替识别最多 120 次 ----------
  var step4 = waitForCookOrHarvest(CONFIG.attempts.STEP4);
  if (stopRequested) return;
  if (!step4) {
    saveDebugShot("STEP4");
    stopScript("连续 " + CONFIG.attempts.STEP4 + " 次轮换识别未找到 HARVEST_DISH / OPEN_COOKING_POT，脚本停止");
  }
  if (step4.key === "OPEN_COOKING_POT") {
    // 先识别到打开烹饪锅：直接结束本轮，由下一轮步骤 1 处理
    return;
  }
  clickAt("HARVEST_DISH", step4.point);
  nap(CONFIG.sleepAfter.HARVEST_DISH);
}

/* ======================== 初始化 ======================== */

/** 检查无障碍与截屏权限 */
function ensurePermissions() {
  auto(); // 未开启无障碍时会自动引导开启（AutoJs6 行为）

  var granted = true;
  try {
    granted = images.requestScreenCapture();
  } catch (e) { /* ignore */ }
  if (granted === false) {
    throw new Error("未获得截屏权限，无法运行脚本");
  }
  sleep(300);
}

/** 音量上键停止脚本（可选功能，失败不影响主流程） */
function setupStopListener() {
  try {
    events.observeKey();
    events.onKeyDown("volume_up", function () {
      if (!stopRequested) {
        stopRequested = true;
        showToast("检测到音量上键，正在停止脚本…");
      }
    });
  } catch (e) { /* ignore */ }
}

/** 启动倒计时：提示用户切回游戏 */
function startCountdown(ms) {
  if (ms <= 0) return;
  var secs = Math.ceil(ms / 1000);
  for (var s = secs; s > 0; s--) {
    if (stopRequested) return;
    showToast("自动烹饪 " + s + " 秒后开始，请切回游戏");
    nap(1000);
  }
}

/* ======================== 主入口 ======================== */

function main() {
  scriptDir = findRuntimeDir();
  loadTemplates();
  ensurePermissions();
  setupStopListener();
  startCountdown(CONFIG.startDelay);

  console.log("====== 自动烹饪开始 ======");
  showToast("自动烹饪脚本已启动");

  var round = 0;
  var reason = "未知原因";
  while (!stopRequested) {
    round++;
    try {
      runRound(round);
    } catch (e) {
      if (e && e.stopReason) {
        console.error("脚本停止: " + e.stopReason);
        reason = e.stopReason;
      } else {
        console.error("运行异常: " + e + (e && e.stack ? "\n" + e.stack : ""));
        reason = "运行异常，脚本停止: " + e;
      }
      break;
    }
  }
  if (stopRequested) reason = "用户按音量上键停止";

  console.log("====== 自动烹饪结束，共循环 " + round + " 次 ======\n");
  return { round: round, reason: reason, recipe: chosenRecipeDesc };
}

var endInfo = { round: 0, reason: "未知原因", recipe: "" };
try {
  endInfo = main() || endInfo;
} catch (e) {
  console.error("====== 启动失败: " + e + (e && e.stack ? "\n" + e.stack : "") + " ======\n");
  endInfo = { round: 0, reason: "启动失败: " + (e && e.message ? e.message : e), recipe: chosenRecipeDesc };
} finally {
  cleanup(); // 先完成资源清理，避免被结束弹窗阻塞
}

// 清理完成后再显示结束弹窗，弹窗关闭后退出脚本
showEndDialog(endInfo.round, endInfo.reason, endInfo.recipe);
exit(); // 结束脚本（同时释放音量键监听，避免脚本常驻）
