#!/usr/bin/env node
// スキルの構造を検査する。判断の中身ではなく、壊れた参照と索引のずれを見る。
//   1. skills/<name>/SKILL.md の frontmatter に name と description があり、name がディレクトリ名と一致する
//   2. 本文が指す同梱パス（references/ assets/ と相対リンク）が実在する
//      scripts/ と evals/ は対象プロジェクトのパスとして書かれることが多いので見ない
//   3. omakase のプレイブック索引と playbooks/*.md が一致する
//   4. 本文の無い見出しが無い（「## 手順」の直後が、同じか上位の見出し）
//   5. omakase から参照グラフで到達できないスキルが無い（索引に載るだけでは実行されない）
//   6. 存在しない `principle-*` を参照していない
//   7. README のプレイブック数が実数と一致する
//   8. スキルとプレイブックの本文が `hc` を直接呼んでいない（subagent-ctl の動詞を使う）
//   9. always-pause の 4 項目が単一文言に統一されている
//  10. 原則は索引に載るだけでなく、プレイブック・スキルから呼ばれている
// 壊れていれば exit 1。

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SKILLS = join(ROOT, "skills");
const BUNDLED = /(?:^|[^\w/-])((?:references|assets)\/[A-Za-z0-9._/-]+)/g;
const LINK = /\]\(([^)\s>]+)\)/g;

const errors = [];
const fail = (message) => errors.push(message);

const entries = (dir) => readdirSync(dir).sort();
const isDir = (path) => statSync(path).isDirectory();
const skillNames = entries(SKILLS).filter((name) => isDir(join(SKILLS, name)) && existsSync(join(SKILLS, name, "SKILL.md")));

function frontmatter(text) {
  const match = text.match(/^---\n([\s\S]*?)\n---/);
  if (!match) return null;
  const fields = {};
  for (const line of match[1].split("\n")) {
    const kv = line.match(/^([a-z-]+):\s*(.*)$/);
    if (kv) fields[kv[1]] = kv[2].replace(/^"|"$/g, "");
  }
  return fields;
}

function markdownFiles(dir) {
  const found = [];
  for (const name of entries(dir)) {
    const path = join(dir, name);
    if (isDir(path)) found.push(...markdownFiles(path));
    else if (name.endsWith(".md")) found.push(path);
  }
  return found;
}

// 参照は、ファイル自身の位置 → スキルのルート → リポジトリのルートの順に解決する。
function resolves(token, file, skillRoot) {
  const trimmed = token.replace(/[.,;:]+$/, "");
  for (const candidate of [trimmed, token]) {
    for (const base of [dirname(file), skillRoot, ROOT]) {
      if (existsSync(join(base, candidate))) return true;
    }
  }
  return false;
}

for (const name of skillNames) {
  const skillRoot = join(SKILLS, name);
  const skillFile = join(skillRoot, "SKILL.md");
  const text = readFileSync(skillFile, "utf8");
  const fields = frontmatter(text);

  if (!fields) fail(`${name}: frontmatter が無い`);
  if (fields && !fields.name) fail(`${name}: frontmatter に name が無い`);
  if (fields && !fields.description) fail(`${name}: frontmatter に description が無い`);
  if (fields?.name && fields.name !== name) fail(`${name}: name "${fields.name}" がディレクトリ名と違う`);

  for (const file of markdownFiles(skillRoot)) {
    const text = readFileSync(file, "utf8");
    const tokens = [...text.matchAll(BUNDLED)].map((match) => match[1]);
    const links = [...text.matchAll(LINK)].map((match) => match[1]).filter((link) => !/^(?:https?:|#|\/)/.test(link));
    for (const token of [...tokens, ...links]) {
      if (!resolves(token, file, skillRoot)) fail(`${relative(ROOT, file)}: 参照先が無い ${token}`);
    }

    const lines = text.split("\n");
    lines.forEach((line, at) => {
      const heading = line.match(/^(#{2,6}) (.+)$/);
      if (!heading) return;
      const next = lines.slice(at + 1).find((candidate) => candidate.trim());
      const nextHeading = next?.match(/^(#{1,6}) /);
      if (!next || (nextHeading && nextHeading[1].length <= heading[1].length)) {
        fail(`${relative(ROOT, file)}:${at + 1}: 見出し「${heading[2]}」の本文が無い`);
      }
    });
  }
}

const playbookDir = join(SKILLS, "omakase", "playbooks");
const playbooks = entries(playbookDir).filter((name) => name.endsWith(".md")).map((name) => name.slice(0, -3));
const index = readFileSync(join(SKILLS, "omakase", "SKILL.md"), "utf8").split("\n## Playbooks")[1] ?? "";
const listed = new Set(
  index
    .split("\n")
    .map((line) => line.match(/^\|\s*([a-z0-9][a-z0-9-]*)\s*\|/)?.[1])
    .filter(Boolean),
);
for (const name of playbooks) if (!listed.has(name)) fail(`omakase の索引に無いプレイブック: ${name}`);
for (const name of listed) if (!playbooks.includes(name)) fail(`索引にあるが実ファイルが無いプレイブック: ${name}`);

// README は人が読むもので、実行時にエージェントは開かない。数えない。
const contents = skillNames.flatMap((name) => markdownFiles(join(SKILLS, name))).map((file) => [file, readFileSync(file, "utf8")]);
// 参照グラフを張る: A が B の名前を言及していれば A→B。omakase から到達できないスキルは実行経路が無い。
const mentionRegex = (name) => new RegExp(`(?<![a-z0-9-])${name}(?![a-z0-9-])`);
const refsFrom = new Map(skillNames.map((name) => [name, new Set()]));
for (const name of skillNames) {
  const own = `${join(SKILLS, name)}/`;
  const ownTexts = contents.filter(([file]) => file.startsWith(own)).map(([, text]) => text);
  for (const other of skillNames) {
    if (other === name) continue;
    if (ownTexts.some((text) => mentionRegex(other).test(text))) refsFrom.get(name).add(other);
  }
}
const reachable = new Set(["omakase"]);
const queue = ["omakase"];
while (queue.length) {
  const cur = queue.shift();
  for (const next of refsFrom.get(cur) ?? []) {
    if (!reachable.has(next)) {
      reachable.add(next);
      queue.push(next);
    }
  }
}
for (const name of skillNames) {
  if (!reachable.has(name)) fail(`${name}: omakase から参照グラフで到達できない（実行経路が無い）`);
}

// 存在しない原則を参照すると、読むべきファイルが無いまま判断させることになる。
const principles = new Set(skillNames.filter((name) => name.startsWith("principle-")));
for (const [file, text] of contents) {
  for (const [, ref] of text.matchAll(/`(principle-[a-z0-9-]+)`/g)) {
    if (!principles.has(ref)) fail(`${relative(ROOT, file)}: 存在しない原則 ${ref}`);
  }
}
// 原則は索引（omakase/SKILL.md）に載るだけでは実行されない。プレイブックか他スキルから呼ばれる必要がある。
for (const name of principles) {
  const own = `${join(SKILLS, name)}/`;
  const invoked = contents.some(
    ([file, text]) => !file.startsWith(own) && file !== join(SKILLS, "omakase", "SKILL.md") && mentionRegex(name).test(text),
  );
  if (!invoked) fail(`${name}: 索引に載るだけで、プレイブック・スキルから呼ばれていない`);
}

// hc を直接呼ぶと、実行基盤を差し替えたときに呼び出し側も直すことになる。subagent-ctl は実装を持つ場所なので除く。
const HC_CALL = /\bhc (?:run|send|wait|read|keys|get|ls|interrupt|kill)\b/;
for (const [file, text] of contents) {
  if (file.startsWith(join(SKILLS, "subagent-ctl"))) continue;
  if (HC_CALL.test(text)) fail(`${relative(ROOT, file)}: hc を直接呼んでいる。subagent-ctl の動詞を使う`);
}

// always-pause の 4 項目（元に戻せない操作と関係者の外への連絡）は 1 つの文言に統一する。データ削除を列挙するファイルは、必ず 4 項目すべてを基準文言で書く。
const ALWAYS_PAUSE = "共有ブランチへの force-push、デプロイ、データ削除、実行の関係者の外にいる相手への連絡";
for (const [file, text] of contents) {
  if (text.includes("データ削除") && !text.includes(ALWAYS_PAUSE)) {
    fail(`${relative(ROOT, file)}: always-pause の 4 項目が基準文言と一致しない`);
  }
}

// README は人が読むが、プレイブックの件数だけは実数と合わせる。2 回ずれている。
const readme = readFileSync(join(ROOT, "README.md"), "utf8");
for (const match of readme.matchAll(/プレイブック (\d+) 種|(\d+) 種類のプレイブック/g)) {
  const declared = Number(match[1] ?? match[2]);
  if (declared !== playbooks.length) fail(`README.md: プレイブック数を ${declared} と書いているが実数は ${playbooks.length}`);
}
for (const match of readme.matchAll(/principle-\* × (\d+)/g)) {
  const declared = Number(match[1]);
  if (declared !== principles.size) fail(`README.md: 原則数を ${declared} と書いているが実数は ${principles.size}`);
}

if (errors.length) {
  for (const message of errors) console.error(`ERROR: ${message}`);
  process.exit(1);
}
console.log(`check-skills: ok (${skillNames.length} skills, ${playbooks.length} playbooks)`);
