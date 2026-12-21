import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../site/', import.meta.url));
const files = new Set(readdirSync(root, { recursive: true }).map(name => name.replaceAll('\\', '/')));
const read = name => readFileSync(join(root, name), 'utf8');
const pages = new Map([...files].filter(name => /^[^/]+\.html$/.test(name))
  .map(name => [name, read(name).replace(/<!--[\s\S]*?-->/g, '')]));
const ids = html => new Set([...html.matchAll(/\sid\s*=\s*["']([^"']+)["']/gi)].map(m => m[1]));

// Resolve URLs like the browser without fetching external sites or Pages Functions.
function local(file, raw) {
  const url = new URL(raw, 'https://local.invalid/' + file);
  if (url.origin !== 'https://local.invalid' || url.pathname.startsWith('/api/')) return null;
  let path = decodeURIComponent(url.pathname.slice(1));
  if (!path || path.endsWith('/')) path += 'index.html';
  if (files.has(path + '.html')) path += '.html';
  return { path, fragment: decodeURIComponent(url.hash.slice(1)), raw };
}

function refs(file, html, linksOnly = false) {
  const refs = [];
  for (const [, tag, attrs] of html.matchAll(/<([a-z][\w:-]*)\b([^<>]*)>/gi)) {
    if (linksOnly && tag.toLowerCase() !== 'a') continue;
    for (const [, attr, , raw] of attrs.matchAll(/\s(href|xlink:href|src|poster|action|srcset)\s*=\s*(["'])(.*?)\2/gi)) {
      const urls = attr === 'srcset' ? raw.split(/,\s+/).map(s => s.trim().split(/\s/)[0]) : [raw];
      for (const value of urls) {
        const ref = local(file, value);
        if (ref) refs.push(ref);
      }
    }
  }
  return refs;
}

function requireLinks(file, html, expected) {
  const links = new Set(refs(file, html, true).filter(ref => !ref.raw.startsWith('#')).map(ref => ref.path));
  for (const target of expected) assert.ok(links.has(target), `${file} 缺少指向 ${target} 的链接`);
}

test('本地页面、脚本、样式、图片及 HTML / SVG 片段均可访问', () => {
  const targets = new Map();
  const failures = [];
  for (const [file, html] of pages) {
    for (const { path, fragment, raw } of refs(file, html)) {
      if (!files.has(path)) failures.push(`${file} → ${raw} 缺少文件`);
      else if (fragment && /\.(html|svg)$/i.test(path)) {
        if (!targets.has(path)) targets.set(path, ids(pages.get(path) ?? read(path)));
        if (!targets.get(path).has(fragment)) failures.push(`${file} → ${raw} 缺少锚点`);
      }
    }
  }
  assert.deepEqual(failures, []);
});

test('主导航页的页头提供登录和个人介绍入口，不再引用波形实验室', () => {
  for (const [file, html] of pages) {
    assert.ok(!/波形实验室|#lab(?=["'\s]|$)|\sid=["']lab["']/.test(html), `${file} 仍引用波形实验室`);
    if (!ids(html).has('navigation')) continue;
    const header = [...html.matchAll(/<header\b[^>]*>[\s\S]*?<\/header>/gi)]
      .find(([block]) => ids(block).has('navigation'));
    requireLinks(file, header?.[0] ?? '', ['admin.html', 'about.html']);
  }
});

test('首页提供轮播、精选作品和三篇独立笔记的入口', () => {
  const home = pages.get('index.html');
  const main = home?.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i)?.[1];
  assert.ok(main, '缺少首页主内容');
  assert.ok(/carousel|slide|轮播/i.test(main), '首页缺少轮播');
  assert.ok(/精选|featured/i.test(main), '首页缺少精选作品');
  assert.ok(!/<details\b|\sid=["']about["']/i.test(main), '首页仍包含笔记正文折叠或个人介绍区');
  requireLinks('index.html', home, ['projects.html', 'notes.html']);
  requireLinks('index.html', main, [
    'category-power.html', 'category-embedded.html', 'category-design.html',
    'note-pwm.html', 'note-loss.html', 'note-inductor.html'
  ]);
  const notes = refs('index.html', main, true).filter(ref => /^note-.*\.html$/.test(ref.path));
  assert.ok(new Set(notes.map(ref => ref.path)).size >= 3);
});

test('既有作品详情页继续使用原地址', () => {
  for (const file of ['power.html', 'firmware.html', 'slim.html']) {
    assert.ok(pages.has(file), `缺少原作品页 ${file}`);
  }
});
