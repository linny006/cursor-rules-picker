#!/usr/bin/env node
// cursor-rules-picker — pick + install a .cursorrules / .cursor/rules for your project.
// Source data: github.com/linny006/cursor-rules-live (live-indexed, refreshed every 15min).
// No external dependencies. Works on Node 18+.

'use strict';

const https = require('https');
const fs = require('fs');
const path = require('path');
const readline = require('readline');

const DATA_URL = 'https://raw.githubusercontent.com/linny006/cursor-rules-live/master/data/items.json';
const VERSION = '0.1.0';

// ── ANSI colors (no chalk dep) ─────────────────────────────────────
const C = {
  reset: '\x1b[0m', bold: '\x1b[1m', dim: '\x1b[2m',
  red: '\x1b[31m', green: '\x1b[32m', yellow: '\x1b[33m',
  blue: '\x1b[34m', cyan: '\x1b[36m', gray: '\x1b[90m',
};
const isTTY = process.stdout.isTTY;
const c = (color, text) => isTTY ? `${C[color]}${text}${C.reset}` : text;

// ── HTTP fetch (no axios / undici dep) ─────────────────────────────
function fetchJSON(url) {
  return new Promise((resolve, reject) => {
    https.get(url, { headers: { 'User-Agent': `cursor-rules-picker/${VERSION}` } }, (res) => {
      if (res.statusCode !== 200) {
        reject(new Error(`HTTP ${res.statusCode} fetching ${url}`));
        return;
      }
      let body = '';
      res.on('data', (chunk) => body += chunk);
      res.on('end', () => {
        try { resolve(JSON.parse(body)); }
        catch (e) { reject(new Error(`Invalid JSON from ${url}: ${e.message}`)); }
      });
    }).on('error', reject);
  });
}

// ── Project context detection ──────────────────────────────────────
function detectStack() {
  const stack = { lang: null, frameworks: [], hints: [] };
  const cwd = process.cwd();

  // package.json
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(cwd, 'package.json'), 'utf8'));
    const deps = { ...pkg.dependencies, ...pkg.devDependencies };
    if (deps.typescript || fs.existsSync(path.join(cwd, 'tsconfig.json'))) {
      stack.lang = 'TypeScript';
    } else {
      stack.lang = 'JavaScript';
    }
    if (deps.next) stack.frameworks.push('Next.js');
    if (deps.react && !deps.next) stack.frameworks.push('React');
    if (deps.vue) stack.frameworks.push('Vue');
    if (deps.svelte || deps['@sveltejs/kit']) stack.frameworks.push('Svelte');
    if (deps.astro) stack.frameworks.push('Astro');
    if (deps.tailwindcss) stack.frameworks.push('Tailwind CSS');
    if (deps['shadcn-ui'] || deps['@shadcn/ui']) stack.frameworks.push('shadcn/ui');
    if (deps.express) stack.frameworks.push('Express');
    if (deps.nestjs || deps['@nestjs/core']) stack.frameworks.push('NestJS');
    if (deps.fastify) stack.frameworks.push('Fastify');
    if (deps.electron) stack.frameworks.push('Electron');
    if (deps.prisma || deps['@prisma/client']) stack.frameworks.push('Prisma');
    if (deps.drizzle || deps['drizzle-orm']) stack.frameworks.push('Drizzle');
    stack.hints.push('package.json');
  } catch (_) { /* not a JS project */ }

  // Python
  if (fs.existsSync(path.join(cwd, 'pyproject.toml')) || fs.existsSync(path.join(cwd, 'requirements.txt'))) {
    stack.lang = stack.lang || 'Python';
    stack.hints.push('pyproject.toml');
    try {
      const py = fs.readFileSync(path.join(cwd, 'pyproject.toml'), 'utf8');
      if (/fastapi/i.test(py)) stack.frameworks.push('FastAPI');
      if (/django/i.test(py)) stack.frameworks.push('Django');
      if (/flask/i.test(py)) stack.frameworks.push('Flask');
    } catch (_) {}
  }
  // Rust
  if (fs.existsSync(path.join(cwd, 'Cargo.toml'))) {
    stack.lang = stack.lang || 'Rust';
    stack.hints.push('Cargo.toml');
  }
  // Go
  if (fs.existsSync(path.join(cwd, 'go.mod'))) {
    stack.lang = stack.lang || 'Go';
    stack.hints.push('go.mod');
  }

  return stack;
}

// ── Match scoring ─────────────────────────────────────────────────
function score(item, stack) {
  let s = 0;
  const text = `${item.name || ''} ${item.description || ''}`.toLowerCase();
  if (stack.lang && item.language === stack.lang) s += 30;
  if (stack.lang && text.includes(stack.lang.toLowerCase())) s += 5;
  for (const fw of stack.frameworks) {
    if (text.includes(fw.toLowerCase().replace(/\.|\s|\//g, ''))) s += 15;
    if (text.includes(fw.toLowerCase())) s += 10;
  }
  // Has actual rules content available (huge bonus)
  if (item.cursorrules && item.cursorrules.content) s += 50;
  // Star credibility
  s += Math.min(Math.log10((item.stars || 0) + 1) * 5, 20);
  return s;
}

// ── Interactive prompt ────────────────────────────────────────────
function prompt(question) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) => rl.question(question, (answer) => { rl.close(); resolve(answer); }));
}

// ── Write the rules file ──────────────────────────────────────────
function install(item, format = 'cursorrules') {
  const cwd = process.cwd();
  const cr = item.cursorrules;
  if (!cr || !cr.content) {
    console.log(c('red', '\n✗ This item has no extractable rules content. Visit the source repo instead:'));
    console.log(`  ${item.url}`);
    return false;
  }

  if (cr.path === 'cursorrules.json' || cr.format === 'json') {
    const target = path.join(cwd, 'cursorrules.json');
    if (fs.existsSync(target)) {
      console.log(c('yellow', `⚠ ${target} exists — backing up to cursorrules.json.bak`));
      fs.renameSync(target, target + '.bak');
    }
    fs.writeFileSync(target, cr.content);
    console.log(c('green', `✓ Wrote cursorrules.json (${cr.content.length} chars)`));
  } else if (cr.format === 'mdc') {
    const dir = path.join(cwd, '.cursor', 'rules');
    fs.mkdirSync(dir, { recursive: true });
    const filename = (cr.path && cr.path.split('/').pop()) || 'imported-rule.mdc';
    const target = path.join(dir, filename);
    if (fs.existsSync(target)) {
      console.log(c('yellow', `⚠ ${target} exists — backing up to ${filename}.bak`));
      fs.renameSync(target, target + '.bak');
    }
    fs.writeFileSync(target, cr.content);
    console.log(c('green', `✓ Wrote .cursor/rules/${filename} (${cr.content.length} chars)`));
  } else {
    const target = path.join(cwd, '.cursorrules');
    if (fs.existsSync(target)) {
      console.log(c('yellow', `⚠ .cursorrules exists — backing up to .cursorrules.bak`));
      fs.renameSync(target, target + '.bak');
    }
    fs.writeFileSync(target, cr.content);
    console.log(c('green', `✓ Wrote .cursorrules (${cr.content.length} chars)`));
  }
  return true;
}

// ── Main ─────────────────────────────────────────────────────────
async function main() {
  console.log(c('bold', `\n🎯 cursor-rules-picker v${VERSION}`));
  console.log(c('dim', `   Pick a high-quality .cursorrules for your project.`));
  console.log(c('dim', `   Data: github.com/linny006/cursor-rules-live (refreshed every 15min)\n`));

  // 1. Detect stack
  process.stdout.write(c('cyan', '🔍 Detecting project context... '));
  const stack = detectStack();
  console.log(c('green', '✓'));
  if (stack.lang) {
    console.log(`   ${c('dim', 'Language:')} ${stack.lang}`);
  }
  if (stack.frameworks.length) {
    console.log(`   ${c('dim', 'Frameworks:')} ${stack.frameworks.join(', ')}`);
  }
  if (!stack.lang && !stack.frameworks.length) {
    console.log(c('dim', `   (no obvious project markers found in ${process.cwd()})`));
  }
  console.log();

  // 2. Fetch index
  process.stdout.write(c('cyan', '📚 Loading cursor rules library... '));
  let items;
  try {
    items = await fetchJSON(DATA_URL);
  } catch (e) {
    console.log(c('red', '✗'));
    console.error(c('red', `Failed: ${e.message}`));
    process.exit(1);
  }
  const withContent = items.filter(i => i.cursorrules && i.cursorrules.content);
  console.log(c('green', `✓ ${items.length} indexed (${withContent.length} have extractable content)`));
  console.log();

  // 3. Rank
  const scored = items
    .map(i => ({ item: i, s: score(i, stack) }))
    .sort((a, b) => b.s - a.s)
    .slice(0, 8);

  if (!scored.length || scored[0].s === 0) {
    console.log(c('yellow', '⚠ No matches found. Try in a project directory with package.json.'));
    process.exit(1);
  }

  console.log(c('bold', '⭐ Top matches for your stack:\n'));
  scored.forEach(({ item, s }, i) => {
    const num = c('cyan', `  ${i + 1}.`);
    const name = c('bold', item.name);
    const stars = c('yellow', `⭐${item.stars || 0}`);
    const lang = c('gray', `[${item.language || '-'}]`);
    const hasContent = item.cursorrules && item.cursorrules.content ? c('green', ' ●') : c('dim', ' ○');
    console.log(`${num} ${name} ${stars} ${lang}${hasContent}`);
    const desc = (item.description || '').slice(0, 100);
    if (desc) console.log(`     ${c('dim', desc)}`);
  });
  console.log(c('dim', `\n  ● = rules content fetchable    ○ = visit source repo manually`));

  // 4. User picks
  console.log();
  const answer = (await prompt(c('bold', `Pick a rule [1-${scored.length}, q to quit]: `))).trim().toLowerCase();
  if (!answer || answer === 'q') {
    console.log(c('dim', 'Quit.'));
    process.exit(0);
  }
  const idx = parseInt(answer, 10) - 1;
  if (isNaN(idx) || idx < 0 || idx >= scored.length) {
    console.log(c('red', '✗ Invalid selection.'));
    process.exit(1);
  }
  const picked = scored[idx].item;

  // 5. Install
  console.log();
  console.log(c('cyan', `📥 Installing ${picked.name}...`));
  const ok = install(picked);
  if (!ok) process.exit(1);

  console.log();
  console.log(c('bold', 'Next steps:'));
  console.log(`  • Open Cursor — the rule is picked up automatically`);
  console.log(`  • Customize: edit the file in your project root`);
  console.log(`  • Switch rules: ${c('cyan', 'npx github:linny006/cursor-rules-picker')}`);
  console.log(`  • Source repo: ${c('cyan', picked.url)}`);
  console.log();
}

main().catch((e) => {
  console.error(c('red', `\nUnexpected error: ${e.message}`));
  if (process.env.DEBUG) console.error(e.stack);
  process.exit(1);
});
