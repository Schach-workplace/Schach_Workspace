#!/usr/bin/env node
// Finds the usual ways in which mobile screens drift away from the design.
// Use: node <this file> <mobile source folder> [--changed]   (--changed: only files changed in git)
// It reads files and prints findings. It changes nothing. Exit code 1 when something was found.
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, realpathSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

const root = process.argv[2];
if (!root || root.startsWith('--')) {
  console.error('Use: node check-ui.mjs <mobile source folder> [--changed]');
  process.exit(2);
}
const SKIP = new Set(['node_modules', '.git', '.expo', 'ios', 'android', 'dist', 'build', 'coverage', '__tests__', '__mocks__', '.claude', '.agents']);
const walk = (d) =>
  readdirSync(d, { withFileTypes: true }).flatMap((e) => (SKIP.has(e.name) ? [] : e.isDirectory() ? walk(join(d, e.name)) : /\.(tsx|jsx|ts|js)$/.test(e.name) && e.isFile() ? [join(d, e.name)] : []));
let files = walk(realpathSync(resolve(root)));
if (process.argv.includes('--changed')) {
  const git = (...a) => execFileSync('git', ['-C', root, '-c', 'core.quotepath=off', ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).split('\n').filter(Boolean);
  try {
    const top = realpathSync(git('rev-parse', '--show-toplevel')[0]);
    let known;
    try {
      known = git('diff', '--name-only', 'HEAD');
    } catch {
      known = git('ls-files', '--full-name'); // no commit yet: every file is new
    }
    const changed = new Set([...known, ...git('ls-files', '--others', '--exclude-standard', '--full-name')].map((f) => resolve(top, f)));
    files = files.filter((f) => changed.has(f));
  } catch {
    console.log('No git here, so all files are checked.');
  }
}
// The theme is the one place where raw values belong.
const isTheme = (f) => /(theme|tokens|colou?rs?|palette)\b[^/\\]*\.(ts|js|tsx)$/i.test(f) || /[/\\](theme|tokens)[/\\]/i.test(f);

const RULES = [
  ['colour typed into the screen, take it from the theme', /(['"`])#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})\1|\brgba?\(/i],
  ['text that cannot grow, remove allowFontScaling={false}', /allowFontScaling\s*[=:]\s*\{?\s*false/],
  ['text growth limited below 200%', /maxFontSizeMultiplier\s*[=:]\s*\{?\s*(?:0|1(?:\.\d+)?)\b(?!\d)/],
  ['text smaller than 14', /fontSize\s*:\s*(?:[1-9]|1[0-3])(?:\.\d+)?\s*[,}\s]/],
  ['dark mode, the app is light only', /useColorScheme\s*\(|colorScheme\s*===?\s*['"]dark['"]/],
  ['capitals for whole words, use sentence case', /textTransform\s*:\s*['"]uppercase['"]/],
  ['system alert, use the message card or a sheet', /\bAlert\.alert\s*\(/],
  ['other icon set, use lucide-react-native', /from\s+['"](?:@expo\/vector-icons|react-native-vector-icons)/],
];
const out = [];
for (const f of files) {
  const src = readFileSync(f, 'utf8');
  const add = (n, why, l) => out.push([relative(process.cwd(), f), n, why, l.trim().slice(0, 90)]);
  if (!isTheme(f))
    src.split('\n').forEach((l, i) => {
      if (/^\s*(\/\/|\*|\/\*)/.test(l) || /check-ui-ok/.test(l)) return;
      for (const [why, re, ok] of RULES) if (re.test(l) && !ok?.(l)) add(i + 1, why, l);
    });
  // a press area that holds only an icon needs a spoken label
  for (const m of src.matchAll(/<(Pressable|TouchableOpacity|TouchableHighlight)\b([\s\S]*?)<\/\1>/g)) {
    const open = m[2];
    if (!/<(\w*Text|Label)\b/.test(open) && !/accessibilityLabel|aria-label/.test(open) && /<[A-Z]\w*[^>]*\bsize=/.test(open)) add(src.slice(0, m.index).split('\n').length, 'icon-only button without accessibilityLabel', m[0].split('\n')[0]);
  }
}
if (!out.length) console.log(`No findings in ${files.length} files.`);
else {
  const by = new Map();
  for (const [f, n, why, l] of out) by.set(why, [...(by.get(why) ?? []), `  ${f}:${n}  ${l}`]);
  for (const [why, l] of by) console.log(`\n${why} (${l.length})\n${l.slice(0, 40).join('\n')}${l.length > 40 ? `\n  and ${l.length - 40} more` : ''}`);
  console.log(`\n${out.length} findings in ${files.length} files. A line that is right as it is can carry the comment check-ui-ok with the reason.`);
  process.exitCode = 1;
}
