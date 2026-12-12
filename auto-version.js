(function () {
  var REPO = "sanigupat/narisurakkha";
  var API_URL = "https://api.github.com/repos/" + REPO + "/releases/latest";
  var CACHE_KEY = "ns_gh_release_v1";
  var CACHE_TTL_MS = 60 * 1000;

  var currentVer = "v4.8";
  var currentSize = "12.1 MB";

  function normalizeTag(tag) {
    if (!tag) return null;
    var clean = String(tag).trim().replace(/^v/i, "");
    if (!clean) return null;
    return { tag: "v" + clean, num: clean };
  }

  function formatSize(bytes) {
    if (!bytes || isNaN(bytes) || bytes <= 0) return null;
    var mb = (bytes / 1048576).toFixed(1);
    return { text: mb + " MB", compact: mb + "MB" };
  }

  function updateJsonLd(verNum, sizeCompact, apkUrl) {
    var scripts = document.querySelectorAll('script[type="application/ld+json"]');
    for (var i = 0; i < scripts.length; i++) {
      try {
        var data = JSON.parse(scripts[i].textContent);
        var nodes = Array.isArray(data["@graph"]) ? data["@graph"] : [data];
        var changed = false;
        for (var j = 0; j < nodes.length; j++) {
          var item = nodes[j];
          if (item && item["@type"] === "SoftwareApplication") {
            if (verNum) { item.softwareVersion = verNum; changed = true; }
            if (sizeCompact) { item.fileSize = sizeCompact; changed = true; }
            if (apkUrl) { item.downloadUrl = apkUrl; changed = true; }
          }
        }
        if (changed) {
          scripts[i].textContent = JSON.stringify(data, null, 2);
        }
      } catch (e) {}
    }
  }

  function applyRelease(rel) {
    if (!rel || !rel.tag) return;
    var oldVer = currentVer;
    var newVer = rel.tag;
    var newSize = rel.sizeText || currentSize;
    var newCompact = rel.sizeCompact || newSize.replace(/\s+/g, "");
    var apkUrl = rel.apkUrl || "";

    window.__NS_VERSION__ = newVer;
    window.__NS_SIZE__ = newSize;

    if (apkUrl) {
      var links = document.querySelectorAll("a[href]");
      for (var i = 0; i < links.length; i++) {
        var href = links[i].getAttribute("href") || "";
        if (/github\.com\/sanigupat\/[^/]+\/releases\/.*\.apk/i.test(href)) {
          links[i].setAttribute("href", apkUrl);
        }
      }
    }

    if (document.body) {
      var walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, null);
      var node;
      while ((node = walker.nextNode())) {
        var p = node.parentElement;
        if (!p) continue;
        var tag = p.tagName;
        if (tag === "SCRIPT" || tag === "STYLE" || tag === "NOSCRIPT" || tag === "TEXTAREA") continue;
        var val = node.nodeValue;
        if (!val) continue;
        var trimmed = val.trim();
        var next = val;

        if (/^v\d+\.\d+(?:\.\d+)?$/.test(trimmed)) {
          next = val.replace(trimmed, newVer);
        } else if (oldVer && next.indexOf(oldVer) !== -1) {
          next = next.split(oldVer).join(newVer);
        }

        if (newSize && /(Size:|সাইজ:)\s*\d+(?:\.\d+)?\s*MB/i.test(next)) {
          next = next.replace(/((?:Size:|সাইজ:)\s*)\d+(?:\.\d+)?\s*MB/i, "$1" + newSize);
        }

        if (next !== val) node.nodeValue = next;
      }
    }

    currentVer = newVer;
    currentSize = newSize;

    if (typeof window.__NS_REAPPLY_LANG__ === "function") {
      window.__NS_REAPPLY_LANG__();
    }

    updateJsonLd(rel.num, newCompact, apkUrl);
  }

  function readCache() {
    try {
      var raw = localStorage.getItem(CACHE_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch (e) {
      return null;
    }
  }

  function writeCache(rel) {
    try {
      localStorage.setItem(CACHE_KEY, JSON.stringify(rel));
    } catch (e) {}
  }

  function fetchLatest() {
    fetch(API_URL, { headers: { Accept: "application/vnd.github+json" } })
      .then(function (res) {
        if (!res.ok) throw new Error("HTTP " + res.status);
        return res.json();
      })
      .then(function (data) {
        var ver = normalizeTag(data && data.tag_name);
        if (!ver) return;

        var assets = (data && Array.isArray(data.assets)) ? data.assets : [];
        var apk = null;
        for (var i = 0; i < assets.length; i++) {
          if (assets[i] && assets[i].name && /\.apk$/i.test(assets[i].name)) {
            apk = assets[i];
            break;
          }
        }

        var sizeObj = apk ? formatSize(apk.size) : null;
        var rel = {
          tag: ver.tag,
          num: ver.num,
          sizeText: sizeObj ? sizeObj.text : currentSize,
          sizeCompact: sizeObj ? sizeObj.compact : currentSize.replace(/\s+/g, ""),
          apkUrl: (apk && apk.browser_download_url) ? apk.browser_download_url : "",
          ts: Date.now()
        };

        writeCache(rel);
        applyRelease(rel);
      })
      .catch(function () {});
  }

  function init() {
    var force = /[?&]refresh=1\b/.test(window.location.search);
    var cached = readCache();
    if (cached && cached.tag) {
      applyRelease(cached);
    }
    if (force || !cached || !cached.ts || (Date.now() - cached.ts > CACHE_TTL_MS)) {
      if (document.readyState === "complete") {
        fetchLatest();
      } else {
        window.addEventListener("load", function () { fetchLatest(); }, { once: true });
      }
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
