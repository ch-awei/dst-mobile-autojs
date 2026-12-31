/**
 * 饥困荒野 · 自动烹饪 —— 远程加载启动器（AutoJs6）
 * ====================================================================
 * 作用:
 *   本脚本只负责从 GitHub 仓库拉取远程主脚本 main.js，
 *   缓存到本地目录（脚本同级的 .remote-auto-cook/），然后执行远程主脚本。
 *   若该缓存目录无法创建，则回退为直接缓存到启动入口脚本的同目录。
 *   4 张模板图片不再缓存到本地，由 main.js 运行时直接从远程 URL 加载到内存。
 *   远程主脚本更新后，重新运行本启动器即可自动获取最新版本，无需手动拷贝。
 *
 * 远程文件（分支 main）:
 *   auto-cook/main.js
 *   （模板图片 open_cooking_pot.png / select_recipe.png / click_cook.png /
 *     harvest_dish.png 由 main.js 通过 images.load(url) 从仓库直接读取）
 *
 * 运行方式:
 *   - 将本 index.js 放到 AutoJs6 可访问的位置直接运行（无需同目录放模板图片）
 *   - 首次运行需要联网下载主脚本；之后若网络失败会自动使用本地缓存
 *   - 环境要求与主脚本一致：AutoJs6 6.8.x + OpenCV 插件 + 无障碍 + 截屏权限
 *
 * 自定义远程地址:
 *   修改下方 CONFIG 中的 owner / repo / branch 或 mirrors 即可（支持镜像加速）。
 * ====================================================================
 */

var CONFIG = {
  owner: "ch-awei",
  repo: "dst-mobile-autojs",
  branch: "main",
  // 远程脚本所在仓库子目录
  remoteDir: "auto-cook",
  // 远程主脚本文件名
  mainFile: "main.js",
  // 需要同步到本地的远程文件（仅主脚本；模板图片由 main.js 运行时从网络加载）
  files: [
    "main.js"
  ],
  // 远程地址镜像列表，按顺序尝试，前一个失败自动换下一个
  mirrors: [
    "https://raw.githubusercontent.com/{owner}/{repo}/{branch}/{remoteDir}/",
    "https://cdn.jsdelivr.net/gh/{owner}/{repo}@{branch}/{remoteDir}/"
  ],
  // 单个文件的下载超时（毫秒）
  timeout: 15000,
  // 本地缓存目录名（位于启动器脚本同级目录下）
  cacheDirName: ".remote-auto-cook"
};

/* ======================== 基础工具 ======================== */

function log(msg) {
  try { console.log("[远程启动器] " + msg); } catch (e) { /* ignore */ }
}

function showTip(msg) {
  try { toast(msg); } catch (e) { /* ignore */ }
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

function dirnameOf(p) {
  p = normalizePath(p);
  if (!p) return null;
  var i = Math.max(p.lastIndexOf("/"), p.lastIndexOf("\\"));
  return i > 0 ? p.substring(0, i) : null;
}

/** 获取启动器脚本所在目录 */
function getLauncherDir() {
  var candidates = [];
  try {
    var src = engines.myEngine().source;
    if (src && typeof src === "string") candidates.push(dirnameOf(src));
  } catch (e) { /* ignore */ }
  try {
    candidates.push(normalizePath(files.cwd()));
  } catch (e) { /* ignore */ }
  for (var i = 0; i < candidates.length; i++) {
    var dir = candidates[i];
    if (dir && files.exists(dir)) return dir;
  }
  // 兜底：外置存储常见脚本目录
  var roots = [];
  try { roots.push(normalizePath(files.getSdcardPath())); } catch (e) { /* ignore */ }
  roots.push("/sdcard", "/storage/emulated/0");
  for (var j = 0; j < roots.length; j++) {
    if (roots[j] && files.exists(roots[j])) {
      return files.join(roots[j], "脚本", "auto-cook");
    }
  }
  return "/sdcard/脚本/auto-cook";
}

/** 生成某个镜像下指定文件的完整 URL */
function buildUrl(mirror, file) {
  var base = mirror
    .replace(/\{owner\}/g, CONFIG.owner)
    .replace(/\{repo\}/g, CONFIG.repo)
    .replace(/\{branch\}/g, CONFIG.branch)
    .replace(/\{remoteDir\}/g, CONFIG.remoteDir);
  if (base.charAt(base.length - 1) !== "/") base += "/";
  return base + file;
}

/** 下载单个文件的字节内容，依次尝试全部镜像；失败返回 null */
function downloadBytes(file) {
  var errors = [];
  for (var i = 0; i < CONFIG.mirrors.length; i++) {
    var url = buildUrl(CONFIG.mirrors[i], file);
    try {
      log("下载 " + url);
      var res = http.get(url, {
        timeout: CONFIG.timeout,
        headers: { "User-Agent": "AutoJs6" }
      });
      if (!res) {
        errors.push("无响应");
        continue;
      }
      var code = res.statusCode;
      if (code !== 200) {
        errors.push("HTTP " + code);
        continue;
      }
      var bytes = res.body ? res.body.bytes() : null;
      if (!bytes || bytes.length === 0) {
        errors.push("内容为空");
        continue;
      }
      return bytes;
    } catch (e) {
      errors.push(String(e && e.message ? e.message : e));
    }
  }
  log("下载失败 " + file + " -> " + errors.join("; "));
  return null;
}

/** 写入文件（先写临时文件再替换，避免损坏已有缓存） */
function saveFile(dest, bytes) {
  var tmp = dest + ".tmp";
  files.writeBytes(tmp, bytes);
  if (files.exists(dest)) {
    try { files.remove(dest); } catch (e) { /* ignore */ }
  }
  var renamed = false;
  try { renamed = !!files.rename(tmp, dest); } catch (e) { renamed = false; }
  if (!renamed) {
    files.writeBytes(dest, bytes);
    try { files.remove(tmp); } catch (e2) { /* ignore */ }
  }
}

/**
 * 确保目录本身存在。
 * 注意 files.ensureDir(path) 的语义是“确保 path 所在目录存在”（相当于取父目录），
 * 传入目录路径时必须追加 "/"，否则会漏建最后一级目录。
 */
function ensureDirExists(dir) {
  if (!dir) throw new Error("无效目录路径");
  try {
    if (files.exists(dir)) {
      if (!files.isDir(dir)) throw new Error("路径已存在但不是目录: " + dir);
      return;
    }
    files.ensureDir(dir + "/");
    if (!files.exists(dir)) {
      // 兜底：通过 Java File 递归创建
      try {
        var f = new java.io.File(dir);
        if (!f.exists()) f.mkdirs();
      } catch (e) { /* ignore */ }
    }
  } catch (e) {
    if (e && String(e.message || e).indexOf("路径已存在但不是目录") >= 0) throw e;
    log("创建目录异常 " + dir + ": " + e);
  }
  if (!files.exists(dir) || !files.isDir(dir)) {
    throw new Error("无法创建缓存目录: " + dir);
  }
}

/** 校验缓存目录中的文件是否可用 */
function hasCachedFile(path) {
  try {
    if (!files.isFile(path)) return false;
    return files.getSize(path) > 0;
  } catch (e) {
    return false;
  }
}

/* ======================== 同步与启动 ======================== */

/**
 * 确定缓存目录：优先使用启动器同级的 .remote-auto-cook/；
 * 若该目录无法创建，则回退为启动入口脚本所在目录本身。
 */
function resolveCacheDir(launcherDir) {
  var preferred = files.join(launcherDir, CONFIG.cacheDirName);
  try {
    ensureDirExists(preferred);
    return { dir: preferred, fallback: false };
  } catch (e) {
    log("无法创建缓存目录 " + preferred + " (" + (e && e.message ? e.message : e) +
      ")，回退为启动入口同目录: " + launcherDir);
    ensureDirExists(launcherDir);
    return { dir: launcherDir, fallback: true };
  }
}

/**
 * 拉取全部远程文件到本地缓存。
 * 已是最新时覆盖更新；个别文件下载失败时回退到旧缓存；主脚本缺失则抛错。
 */
function syncRemoteCode(cacheDir) {
  ensureDirExists(cacheDir);

  var failed = [];
  var updated = 0;

  for (var i = 0; i < CONFIG.files.length; i++) {
    var name = CONFIG.files[i];
    var dest = files.join(cacheDir, name);
    var bytes = null;
    try { bytes = downloadBytes(name); } catch (e) { bytes = null; }

    if (bytes) {
      try {
        saveFile(dest, bytes);
        updated++;
        log("已更新 " + name + " (" + bytes.length + " 字节)");
      } catch (e) {
        failed.push(name);
        log("写入失败 " + name + ": " + e);
      }
    } else if (hasCachedFile(dest)) {
      log("使用本地缓存 " + name);
    } else {
      failed.push(name);
    }
  }

  var mainPath = files.join(cacheDir, CONFIG.mainFile);
  if (!hasCachedFile(mainPath)) {
    throw new Error("远程主脚本下载失败且无本地缓存，" +
      "请检查网络后重试（仓库: " + CONFIG.owner + "/" + CONFIG.repo + "@" + CONFIG.branch + "）");
  }

  log("同步完成: 更新 " + updated + " 个文件" +
    (failed.length ? "，失败 " + failed.join(",") : ""));
  return { mainPath: mainPath, updated: updated };
}

function main() {
  var launcherDir = getLauncherDir();
  log("启动器目录: " + launcherDir);
  var cacheInfo = resolveCacheDir(launcherDir);
  var cacheDir = cacheInfo.dir;
  log("缓存目录: " + cacheDir + (cacheInfo.fallback ? "（回退：启动入口同目录）" : ""));

  var result = syncRemoteCode(cacheDir);

  if (cacheInfo.fallback) {
    showTip("无法创建缓存目录，已缓存到脚本同目录");
  } else if (result.updated === CONFIG.files.length) {
    showTip("远程脚本已更新，正在启动…");
  }

  log("执行远程主脚本: " + result.mainPath);
  try {
    engines.execScriptFile(result.mainPath);
  } catch (e) {
    // 兼容部分环境 execScriptFile 签名差异：直接读取代码执行
    log("execScriptFile 失败，改用 execScript: " + e);
    var code = files.read(result.mainPath);
    if (!code) throw new Error("读取远程主脚本失败: " + result.mainPath);
    engines.execScript(code, CONFIG.mainFile, {
      path: result.mainPath,
      argv: [cacheDir]
    });
  }
}

try {
  main();
} catch (e) {
  console.error("[远程启动器] 启动失败: " + e + (e && e.stack ? "\n" + e.stack : ""));
  try {
    dialogs.alert("自动烹饪启动失败", String(e && e.message ? e.message : e));
  } catch (e2) {
    showTip("自动烹饪启动失败: " + e);
  }
}
