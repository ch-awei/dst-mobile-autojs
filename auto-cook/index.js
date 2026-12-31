/**
 * 饥困荒野 · 自动烹饪（AutoJs6，单文件本地脚本）
 * ====================================================================
 * 本文件为单文件本地脚本，直接本地运行；需与本目录下 4 张模板图片放在一起。
 * ====================================================================
 * 环境要求:
 *   - AutoJs6 6.8.x（插件中心确认已启用 OpenCV 插件）
 *   - 已授予无障碍服务（点击操作依赖）
 *   - 首次运行会申请截屏权限，请点击“立即开始/允许”
 *
 * 运行步骤:
 *   1. 将本脚本与 4 张模板图片放在同一目录，例如 /sdcard/脚本/auto-cook/；
 *      脚本只从自身所在目录查找模板图片，找不到会直接停止并提示
 *   2. 用 AutoJs6 打开本脚本点击运行 → 按提示切回游戏（默认 3 秒倒计时后开始识别）
 *   3. 运行中可按 音量上键 停止脚本（可选方式，不影响正常流程）
 *
 * 执行流程（单循环状态机）:
 *   每次循环调用通用阶段识别 recognizeStage()：截屏一次后按 STAGE_ORDER 顺序依次匹配模板，
 *   判断当前处于哪个阶段，再执行对应操作：
 *     - HARVEST_DISH（收获料理）     → 点击 → 休眠 2000ms
 *     - OPEN_COOKING_POT（打开烹饪锅）→ 点击 → 休眠 600ms
 *     - CLICK_COOK（点击烹饪）       → 点击 → 休眠 600ms
 *     - SELECT_RECIPE（选取烹饪配方）→ 保持原逻辑（优先级最低）：
 *         · 只识别到 1 个 → 直接点击
 *         · 识别到 2~3 个 → 弹出单选菜单由用户选择其中一个（选项按屏幕从上到下排列）
 *         · 首次选择后缓存配方（坐标 + 从下往上的行号），之后的循环均复用缓存配方
 *         · 取消选择 → 停止整个脚本
 *       点击后休眠 600ms
 *   处理完当前阶段后继续下一轮识别，循环往复，直到用户按音量上键停止或发生异常。
 *   四种模板都没识别到时，休眠 pollInterval 后继续识别；连续 maxNoStage（120）次都未命中
 *   任何阶段时，保存截图并停止脚本。
 *   同一屏幕同时命中多个模板时，按 STAGE_ORDER 的先后顺序决定执行哪一个。
 *
 * 模板说明:
 *   open_cooking_pot.png / select_recipe.png / click_cook.png / harvest_dish.png
 *   是从 2622×1206 的横屏截图中 1:1 裁剪的，运行时直接从脚本同目录读取。
 *   若运行设备屏幕宽度不是 2622，脚本会自动按比例缩放模板（见 CONFIG.refScreenWidth）。
 * ====================================================================
 */

var CONFIG = {
  // 模板相似度阈值（0~1），越大越严格。
  threshold: 0.95,
  // 未识别到任何阶段时的轮询间隔（毫秒）
  pollInterval: 500,
  // 连续未识别到任何阶段时，每隔多少次打印一次日志（避免刷屏）
  noStageLogEvery: 20,
  // 连续多少次未识别到任何阶段（四种模板都未命中）后停止脚本
  maxNoStage: 120,
  // 可选：限定识别区域 [x, y, width, height]（屏幕像素），如 [0, 0, 1311, 603]；null 表示全屏
  region: null,
  // 各阶段点击后的休眠时间（毫秒）
  sleepAfter: {
    OPEN_COOKING_POT: 600,
    CLICK_COOK: 600,
    HARVEST_DISH: 2000,
    SELECT_RECIPE: 600
  },
  // 启动倒计时（毫秒）：留出时间从 AutoJs6 切回游戏
  startDelay: 3000,
  // 模板基准屏幕宽度（裁剪模板时的截屏宽度），用于分辨率不一致时自动缩放模板
  refScreenWidth: 2622,
  // 运行异常时自动保存一张截图到脚本目录的 debug/ 下方便排查
  saveDebugShot: true
};

var TEMPLATE_FILES = {
  OPEN_COOKING_POT: "open_cooking_pot.png",
  SELECT_RECIPE: "select_recipe.png",
  CLICK_COOK: "click_cook.png",
  HARVEST_DISH: "harvest_dish.png"
};

// 通用阶段识别的优先级顺序：同一画面同时命中多个模板时，排在前面的先执行
var STAGE_ORDER = ["HARVEST_DISH", "OPEN_COOKING_POT", "CLICK_COOK", "SELECT_RECIPE"];

var scriptDir = null;           // 脚本所在目录
var templates = {};             // 原始模板图片
var scaledTemplates = null;     // 屏幕宽度与基准不同时的等比缩放模板
var scaledForWidth = 0;         // 已按哪个屏幕宽度生成过缩放模板
var stopRequested = false;      // 用户按音量键请求停止
var chosenRecipePoint = null;   // 用户选定/唯一识别到的填充按钮坐标
var chosenRecipeIndex = null;   // 选定按钮从下往上的行号（1 = 最下面），用于位置变化时重新定位
var chosenRecipeDesc = "";      // 填充按钮来源说明（用于日志与结束弹窗）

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

/** 脚本结束时显示汇总模态弹窗（执行次数、收获次数、结束原因、使用配方）；弹窗不可用时回退 Toast */
function showEndDialog(actions, harvests, reason, recipe) {
  var text = "共执行操作：" + actions + " 次\n" +
             "收获料理：" + harvests + " 次\n" +
             "结束原因：" + reason + "\n" +
             "使用配方：" + (recipe || "未选择");
  try {
    dialogs.alert("自动烹饪已结束", text);
  } catch (e) {
    toast(text);
  }
}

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

/** 获取脚本所在目录：仅取当前工作目录与脚本源路径所在目录；找不到返回 null */
function resolveScriptDir() {
  var candidates = [];
  function add(dir) {
    dir = normalizePath(dir);
    if (dir && candidates.indexOf(dir) < 0) candidates.push(dir);
  }
  try { add(files.cwd()); } catch (e) { /* ignore */ }
  try {
    var src = engines.myEngine().source;
    if (src && typeof src === "string" && src.indexOf("\n") < 0 && src.length < 512) {
      var p = normalizePath(src);
      var i = Math.max(p.lastIndexOf("/"), p.lastIndexOf("\\"));
      if (i > 0) add(p.substring(0, i));
    }
  } catch (e) { /* ignore */ }

  for (var j = 0; j < candidates.length; j++) {
    try {
      if (files.exists(candidates[j]) && files.isDir(candidates[j])) return candidates[j];
    } catch (e) { /* ignore */ }
  }
  return null;
}

/** 从脚本所在目录读取并缓存全部模板图片；缺失则抛错停止脚本 */
function loadTemplates(dir) {
  var failed = [];
  for (var key in TEMPLATE_FILES) {
    var fileName = TEMPLATE_FILES[key];
    var path = files.join(dir, fileName);
    var img = null;
    try {
      if (files.exists(path)) img = images.read(path);
    } catch (e) { img = null; }

    if (!img) {
      failed.push(fileName);
      continue;
    }
    templates[key] = img;
  }

  if (failed.length > 0) {
    throw new Error("模板图片加载失败: " + failed.join(", ") +
      "（请确保模板图片与脚本放在同一目录: " + dir + "）");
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

/** 运行异常时保存一张当前屏幕截图，便于排查识别不到的原因 */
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
function findInScreen(screen, key) {
  prepareTemplatesForWidth(screen.getWidth());
  var tpl = getTemplate(key);
  var option = { threshold: CONFIG.threshold };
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
 * 截屏并查找指定模板的全部匹配位置（用于屏幕上同时出现多个填充按钮的情况）
 * @param {string} key 模板键名
 * @returns {Array<{x:number, y:number}>} 已去重，按“从下往上”排序（索引 0 = 最下面）
 */
function findAllOnScreen(key) {
  try {
    var screen = images.captureScreen();
    if (!screen) {
      return [];
    }

    prepareTemplatesForWidth(screen.getWidth());
    var tpl = getTemplate(key);

    // 填充按钮最多 3 个
    var option = { threshold: CONFIG.threshold, max: 3 };
    if (CONFIG.region) option.region = CONFIG.region;

    var result = images.matchTemplate(screen, tpl, option);
    var matches = (result && result.matches) ? result.matches : [];

    // 统一转换为模板中心点，并剔除互相重叠的重复匹配
    var kept = [];
    var minDist = Math.min(tpl.getWidth(), tpl.getHeight()) * 0.6;
    for (var i = 0; i < matches.length; i++) {
      var m = matches[i];
      if (!m || !m.point) continue;
      var c = {
        x: Math.round(m.point.x + tpl.getWidth() / 2),
        y: Math.round(m.point.y + tpl.getHeight() / 2)
      };
      var dup = false;
      for (var j = 0; j < kept.length; j++) {
        var dx = c.x - kept[j].x;
        var dy = c.y - kept[j].y;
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
 * 通用阶段识别：截屏一次，按 STAGE_ORDER 顺序依次匹配 4 张模板，命中即返回
 * @returns {{key:string, point:{x:number, y:number}}|null} 未命中任何模板返回 null
 */
function recognizeStage() {
  if (stopRequested) return null;

  var screen = null;
  try {
    screen = images.captureScreen();
  } catch (e) {
    screen = null;
  }
  if (!screen) return null;

  for (var i = 0; i < STAGE_ORDER.length; i++) {
    var key = STAGE_ORDER[i];
    var point = null;
    try {
      point = findInScreen(screen, key);
    } catch (e) {
      point = null;
    }
    if (point) {
      return { key: key, point: point };
    }
  }
  return null;
}

/** 点击模板中心点 */
function clickPoint(p) {
  try {
    return !!click(p.x, p.y);
  } catch (e) {
    return false;
  }
}

/* ======================== 填充按钮选择 ======================== */

/**
 * 从识别到的填充按钮中确定本次要点击的按钮：
 * - 只有 1 个：直接使用
 * - 2~3 个：弹出单选菜单由用户选择（选项按屏幕从上到下排列）
 * - 取消选择：返回 null（调用方停止脚本）
 * @param {Array<{x:number, y:number}>} candidates 已按“从下往上”排序的候选列表
 * @returns {{point:{x:number,y:number}, indexFromBottom:number, desc:string}|null}
 */
function chooseFillButton(candidates) {
  var n = candidates.length;
  if (n === 1) {
    return { point: candidates[0], indexFromBottom: 1, desc: "唯一填充按钮" };
  }

  // 菜单按屏幕从上到下展示（候选按从下往上排序，需倒序）
  var items = [];
  for (var i = n - 1; i >= 0; i--) {
    var label;
    if (i === n - 1) label = "最上面（第 " + n + " 行）";
    else if (i === 0) label = "最下面（第 1 行）";
    else label = "第 " + (i + 1) + " 行";
    items.push(label);
  }
  if (stopRequested) return null;

  var title = "识别到 " + n + " 个填充按钮，请选择要点击的按钮";
  var sel = dialogs.select(title, items);
  if (stopRequested) return null;
  if (typeof sel !== "number" || sel < 0 || sel >= n) return null;
  // 菜单索引 0 = 最上面（第 n 行），换算为从下往上的行号
  var rowFromBottom = n - sel;
  return {
    point: candidates[rowFromBottom - 1],
    indexFromBottom: rowFromBottom,
    desc: "手动选择第 " + rowFromBottom + " 行（从下往上）"
  };
}

/**
 * 非首轮：根据本轮重新识别到的填充按钮，找回首次选定的那个按钮的本轮坐标
 * （界面重排/开启动画导致旧坐标失效时也能点中当前实际存在的按钮）
 */
function pickChosenFillButton(candidates) {
  if (candidates.length === 1) return candidates[0];

  // 优先取最接近首次记录坐标的按钮（布局未变时就是同一个）
  var best = null, bestDist = Infinity;
  for (var i = 0; i < candidates.length; i++) {
    var dx = candidates[i].x - chosenRecipePoint.x;
    var dy = candidates[i].y - chosenRecipePoint.y;
    var d = Math.sqrt(dx * dx + dy * dy);
    if (d < bestDist) { bestDist = d; best = candidates[i]; }
  }
  if (bestDist <= 80) return best;

  // 坐标对不上（列表重排）则按首次选择的行号取当前对应按钮
  if (chosenRecipeIndex !== null && chosenRecipeIndex <= candidates.length) {
    console.warn("填充按钮位置变化，按首次行号 " + chosenRecipeIndex + " 重新定位");
    return candidates[chosenRecipeIndex - 1];
  }
  return best;
}

/* ======================== 阶段处理 ======================== */

/**
 * SELECT_RECIPE 阶段：保持原逻辑不变
 * - 首次：1 个直接点击；2~3 个弹菜单选择并缓存配方（坐标 + 从下往上的行号）
 * - 之后：以缓存配方为准，在当前候选中找回对应按钮并点击
 * 点击后休眠 500ms
 * @returns {boolean} 是否执行了点击
 */
function handleSelectRecipe() {
  var list = findAllOnScreen("SELECT_RECIPE");
  if (stopRequested) return false;
  if (list.length === 0) {
    // 识别到后界面又变化了，稍等后由下一轮重新识别
    nap(CONFIG.pollInterval);
    return false;
  }

  var target;
  if (!chosenRecipePoint) {
    // 首次：识别到的按钮（1 个直接用，2~3 个弹菜单选择）
    var chosen = chooseFillButton(list);
    if (stopRequested) return false;
    if (!chosen) stopScript("已取消选择填充按钮，脚本停止");
    chosenRecipePoint = chosen.point;
    chosenRecipeIndex = chosen.indexFromBottom;
    chosenRecipeDesc = chosen.desc;
    target = chosen.point;
    console.log("使用填充按钮: " + chosenRecipeDesc);
  } else {
    // 后续循环：以缓存的配方为准，在当前候选中找回对应按钮
    target = pickChosenFillButton(list);
    chosenRecipePoint = target;
  }

  if (!clickPoint(target)) console.warn("填充按钮点击失败: " + target.x + "," + target.y);
  console.log("阶段: SELECT_RECIPE -> 点击填充按钮 (" + target.x + "," + target.y + ")");
  nap(CONFIG.sleepAfter.SELECT_RECIPE);
  return true;
}

/**
 * 执行单个阶段对应的操作
 * @param {{key:string, point:{x:number, y:number}}} stage 识别结果
 * @param {{actions:number, harvests:number}} stats 统计信息
 */
function handleStage(stage, stats) {
  var key = stage.key;
  var p = stage.point;

  if (key === "OPEN_COOKING_POT") {
    clickPoint(p);
    stats.actions++;
    console.log("阶段: OPEN_COOKING_POT -> 点击打开烹饪锅 (" + p.x + "," + p.y + ")");
    nap(CONFIG.sleepAfter.OPEN_COOKING_POT);
    return;
  }

  if (key === "CLICK_COOK") {
    clickPoint(p);
    stats.actions++;
    console.log("阶段: CLICK_COOK -> 点击烹饪 (" + p.x + "," + p.y + ")");
    nap(CONFIG.sleepAfter.CLICK_COOK);
    return;
  }

  if (key === "HARVEST_DISH") {
    clickPoint(p);
    stats.actions++;
    stats.harvests++;
    console.log("阶段: HARVEST_DISH -> 点击收获料理 (" + p.x + "," + p.y + ")");
    nap(CONFIG.sleepAfter.HARVEST_DISH);
    return;
  }

  if (key === "SELECT_RECIPE") {
    if (handleSelectRecipe()) stats.actions++;
  }
}

/* ======================== 主循环 ======================== */

/**
 * 单循环状态机：识别当前阶段 → 执行对应操作 → 继续识别，直到用户停止或发生异常
 * @param {{actions:number, harvests:number}} stats 统计信息
 */
function runLoop(stats) {
  var missCount = 0;

  while (!stopRequested) {
    var stage = recognizeStage();
    if (stopRequested) break;

    if (!stage) {
      missCount++;
      if (missCount % CONFIG.noStageLogEvery === 0) {
        console.warn("未识别到任何烹饪阶段（已连续 " + missCount + " 次）");
      }
      if (missCount >= CONFIG.maxNoStage) {
        saveDebugShot("NO_STAGE");
        stopScript("连续 " + CONFIG.maxNoStage + " 次未识别到任何烹饪阶段，脚本停止");
      }
      nap(CONFIG.pollInterval);
      continue;
    }

    if (missCount > 0) {
      console.log("恢复识别（此前连续未识别 " + missCount + " 次）");
      missCount = 0;
    }
    handleStage(stage, stats);
  }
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
        toast("检测到音量上键，正在停止脚本…");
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
    toast("自动烹饪 " + s + " 秒后开始，请切回游戏");
    nap(1000);
  }
}

/* ======================== 主入口 ======================== */

function main() {
  scriptDir = resolveScriptDir();
  if (!scriptDir) {
    throw new Error("无法确定脚本所在目录，请确保脚本与模板图片放在同一目录后重试");
  }
  loadTemplates(scriptDir);
  ensurePermissions();
  setupStopListener();
  startCountdown(CONFIG.startDelay);

  console.log("====== 自动烹饪开始 ======");
  toast("自动烹饪脚本已启动");

  var stats = { actions: 0, harvests: 0 };
  var reason = "未知原因";
  try {
    runLoop(stats);
  } catch (e) {
    if (e && e.stopReason) {
      console.error("脚本停止: " + e.stopReason);
      reason = e.stopReason;
    } else {
      console.error("运行异常: " + e + (e && e.stack ? "\n" + e.stack : ""));
      reason = "运行异常，脚本停止: " + e;
    }
  }
  if (stopRequested) reason = "用户按音量上键停止";

  console.log("====== 自动烹饪结束，共执行 " + stats.actions +
    " 次操作，收获 " + stats.harvests + " 次 ======\n");
  return { actions: stats.actions, harvests: stats.harvests, reason: reason, recipe: chosenRecipeDesc };
}

var endInfo = { actions: 0, harvests: 0, reason: "未知原因", recipe: "" };
try {
  endInfo = main() || endInfo;
} catch (e) {
  console.error("====== 启动失败: " + e + (e && e.stack ? "\n" + e.stack : "") + " ======\n");
  endInfo = { actions: 0, harvests: 0, reason: "启动失败: " + (e && e.message ? e.message : e), recipe: chosenRecipeDesc };
} finally {
  cleanup(); // 先完成资源清理，避免被结束弹窗阻塞
}

// 清理完成后再显示结束弹窗，弹窗关闭后退出脚本
showEndDialog(endInfo.actions, endInfo.harvests, endInfo.reason, endInfo.recipe);
exit(); // 结束脚本（同时释放音量键监听，避免脚本常驻）
