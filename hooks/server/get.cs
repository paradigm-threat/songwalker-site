import { pinnedPrefix } from '@relay/web-assets';

// Static tip park: serve built HTML at clean URLs (Vite / marketing dist).
// Do not wrap apex in CleverScript SSR shell — the tip HTML is the prerender.
function relPathOf(ctx) {
  try {
    var rel = ctx.relPath;
    if (typeof rel === 'string') return rel;
  } catch (e) {}
  try {
    var p = ctx.path;
    if (typeof p === 'string') return p;
  } catch (e) {}
  return '';
}

function normalizeRel(rel) {
  if (typeof rel !== 'string') return '';
  if (rel.length === 0) return '';
  if (rel.charAt(0) === '/') rel = rel.slice(1);
  if (rel.length > 1 && rel.charAt(rel.length - 1) === '/') {
    rel = rel.slice(0, rel.length - 1);
  }
  return rel;
}

function htmlRepoPath(rel) {
  rel = normalizeRel(rel);
  if (rel === '' || rel === 'index.html') return 'index.html';
  if (rel === 'forest' || rel === 'forest/index.html') return 'forest/index.html';
  if (rel === 'extension' || rel === 'extension/index.html') return 'extension/index.html';
  if (rel === 'dev' || rel === 'dev/index.html') return 'dev/index.html';
  if (rel === 'chat' || rel === 'try' || rel === 'w' || rel === 'trees') {
    if (rel === 'trees') return 'forest/index.html';
    return 'index.html';
  }
  return null;
}

export default function run(ctx, next) {
  try {
    if (typeof pinnedPrefix === 'function') {
      pinnedPrefix();
    }
  } catch (e) {}

  var mapped = htmlRepoPath(relPathOf(ctx));
  if (mapped !== null) {
    return {
      status: 200,
      contentType: 'text/html; charset=utf-8',
      repoPath: mapped,
    };
  }

  return next();
}
