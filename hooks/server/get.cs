import { readFile } from '@relay/git';
import { pinnedPrefix } from '@relay/web-assets';

// Static tip park: browser HTML navigations get the built tip HTML (prerender).
// try_site_shell_for_root uses this return when content-type is HTML.
function relPathOf(ctx) {
  try {
    var rel = ctx.relPath;
    if (typeof rel === "string") return rel;
  } catch (e) {}
  try {
    var p = ctx.path;
    if (typeof p === "string") return p;
  } catch (e) {}
  return "";
}

function normalizeRel(rel) {
  if (typeof rel !== "string") return "";
  if (rel.length === 0) return "";
  if (rel.charAt(0) === "/") rel = rel.slice(1);
  while (rel.length > 1 && rel.charAt(rel.length - 1) === "/") {
    rel = rel.slice(0, rel.length - 1);
  }
  return rel;
}

function htmlTipPath(rel) {
  rel = normalizeRel(rel);
  if (rel === "" || rel === "index.html") return "index.html";
  if (rel === "forest" || rel === "forest/index.html") return "forest/index.html";
  if (rel === "extension" || rel === "extension/index.html") return "extension/index.html";
  if (rel === "dev" || rel === "dev/index.html") return "dev/index.html";
  if (rel === "chat" || rel === "try" || rel === "w") return "index.html";
  if (rel === "trees") return "forest/index.html";
  return null;
}

export default function run(ctx, next) {
  try {
    if (typeof pinnedPrefix === "function") {
      pinnedPrefix();
    }
  } catch (e) {}

  var tip = htmlTipPath(relPathOf(ctx));
  if (tip !== null) {
    var body = null;
    try {
      body = readFile(tip);
    } catch (e) {
      body = null;
    }
    if (typeof body === "string" && body.length > 0) {
      return {
        kind: "file",
        contentType: "text/html; charset=utf-8",
        bodyUtf8: body
      };
    }
  }

  return next();
}

