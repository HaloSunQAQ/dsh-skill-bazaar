/**
 * 技能市场 · Host 半
 *
 * 在 DSH 的 Web 服务器上注册 /api/skill-bazaar/* 路由：
 * - 聚合 CherryIN（skills.cherryin.ai）与 skills.sh（www.skills.sh）两个默认源，
 *   支持在面板里增删/启停自定义源（CherryIN 兼容、skills.sh 兼容、GitHub 仓库、自定义 JSON）。
 * - 非中文名称与简介自动翻译成中文（微软 Edge 免密钥翻译，失败回退 MyMemory），结果落盘缓存。
 * - 一键安装：CherryIN 技能下载 zip 解压；skills.sh / GitHub 技能 git clone 后定位
 *   SKILL.md 目录；统一复制到 ~/.agents/skills/<技能名>。
 */
import { mkdirSync, readFileSync, writeFileSync, renameSync, existsSync, readdirSync, rmSync, cpSync, mkdtempSync, statSync } from 'node:fs';
import { join, dirname, basename, resolve, sep } from 'node:path';
import { homedir, tmpdir } from 'node:os';
import { spawn } from 'node:child_process';
import { inflateRawSync, gunzipSync } from 'node:zlib';
import { createHash, randomBytes } from 'node:crypto';

const name = 'dsh-skill-bazaar';
const inject = ['webServer'];

const HOST_ORIGIN = 'http://skill-bazaar.local';

// ---------------------------------------------------------------------------
// 基础工具
// ---------------------------------------------------------------------------

function loadJsonFile(file, fallback) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

function writeJsonAtomic(file, data) {
  const tmp = file + '.tmp-' + process.pid;
  writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
  renameSync(tmp, file);
}

function writeJson(res, code, data) {
  const body = JSON.stringify(data);
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  res.end(body);
}

function readBody(req, limit = 1024 * 1024) {
  return new Promise((resolvePromise, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(new Error('请求体过大'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8');
      if (!text) return resolvePromise({});
      try {
        resolvePromise(JSON.parse(text));
      } catch {
        reject(new Error('请求体不是有效 JSON'));
      }
    });
    req.on('error', reject);
  });
}

async function fetchWithTimeout(url, options = {}, timeout = 15000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function fetchText(url, options = {}, timeout = 15000) {
  const res = await fetchWithTimeout(url, options, timeout);
  if (!res.ok) throw new Error('HTTP ' + res.status + ' ' + url);
  return await res.text();
}

async function fetchJson(url, options = {}, timeout = 15000) {
  const res = await fetchWithTimeout(url, options, timeout);
  if (!res.ok) throw new Error('HTTP ' + res.status + ' ' + url);
  return await res.json();
}

async function fetchBuffer(url, options = {}, timeout = 30000) {
  const res = await fetchWithTimeout(url, options, timeout);
  if (!res.ok) throw new Error('HTTP ' + res.status + ' ' + url);
  return Buffer.from(await res.arrayBuffer());
}

async function mapLimit(items, limit, fn) {
  const results = new Array(items.length);
  let index = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (index < items.length) {
      const current = index++;
      results[current] = await fn(items[current], current);
    }
  });
  await Promise.all(workers);
  return results;
}

function hasCJK(text) {
  return /[\u3400-\u9fff]/.test(text || '');
}

function decodeEntities(text) {
  return String(text || '')
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, num) => String.fromCodePoint(Number(num)))
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

function stripTags(text) {
  return decodeEntities(String(text || '').replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
}

function hashKey(text) {
  return createHash('sha1').update(text).digest('hex');
}

function sanitizeDirName(value) {
  const cleaned = String(value || '')
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '-')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '')
    .trim();
  return cleaned.slice(0, 64) || 'skill-' + Date.now();
}

// ---------------------------------------------------------------------------
// 插件主入口
// ---------------------------------------------------------------------------

export function apply(ctx, config = {}) {
  const dshHome = config.dshHome || process.env.DSH_HOME || join(homedir(), '.dsh');
  const dataDir = join(dshHome, 'skill-bazaar');
  const skillsDir = join(
    config.agentsHome || process.env.DSH_AGENTS_HOME || join(homedir(), '.agents'),
    'skills'
  );
  mkdirSync(dataDir, { recursive: true });
  mkdirSync(skillsDir, { recursive: true });

  const sourcesFile = join(dataDir, 'sources.json');
  const translationFile = join(dataDir, 'translations.json');
  const skillsShDetailFile = join(dataDir, 'skills-sh-details.json');

  if (!existsSync(sourcesFile)) {
    writeJsonAtomic(sourcesFile, {
      sources: [
        {
          id: 'cherryin',
          name: 'CherryIN 技能市场',
          type: 'cherryin',
          baseUrl: 'https://skills.cherryin.ai',
          enabled: true,
          builtin: true
        },
        {
          id: 'skills-sh',
          name: 'skills.sh',
          type: 'skills-sh',
          baseUrl: 'https://www.skills.sh',
          enabled: true,
          builtin: true
        }
      ]
    });
  }

  // 安装目录：用户选择一个文件夹，Host 在其下识别 skills 目录，没有就创建
  const recentTargetsFile = join(dataDir, 'targets.json');

  function getWorkspaceDir() {
    try {
      const sessions = ctx.get?.('sessions', false);
      if (sessions && typeof sessions.list === 'function') {
        const list = sessions.list();
        const active = list.find((s) => s && s.active) || list[0];
        const cwd = active && active.header && active.header.cwd;
        if (typeof cwd === 'string' && cwd.trim() !== '') return cwd;
      }
    } catch {}
    return process.cwd();
  }

  /**
   * 根据用户选择的文件夹，决定技能真正落盘的 skills 目录。
   *
   * 优先遵循已有的目录约定，都不存在时按 Agent Skills 规范创建 `<folder>/.agents/skills`：
   * 1. 选中的文件夹本身就是技能目录（含 SKILL.md）→ 直接用它；
   * 2. 选中的文件夹名就叫 skills → 直接用它（不套娃）；
   * 3. 选中的文件夹名是 .agents → 用它下面的 skills；
   * 4. 它下面已有 skills 目录 → 用 `<folder>/skills`；
   * 5. 它下面已有 .agents 目录 → 用 `<folder>/.agents/skills`；
   * 6. 否则 → 创建 `<folder>/.agents/skills`（工作区/项目根目录的默认约定）。
   */
  function resolveSkillsDir(folder) {
    const root = resolve(String(folder || '').trim());
    if (existsSync(join(root, 'SKILL.md'))) return root;
    if (basename(root).toLowerCase() === 'skills') return root;
    if (basename(root).toLowerCase() === '.agents') return join(root, 'skills');
    if (existsSync(join(root, 'skills'))) return join(root, 'skills');
    if (existsSync(join(root, '.agents'))) return join(root, '.agents', 'skills');
    return join(root, '.agents', 'skills');
  }

  function loadRecentTargets() {
    const data = loadJsonFile(recentTargetsFile, { targets: [] });
    return Array.isArray(data.targets) ? data.targets : [];
  }

  function rememberTarget(folder, skillsDir) {
    const list = loadRecentTargets().filter((t) => t.folder !== folder);
    list.unshift({ folder, skillsDir, at: Date.now() });
    try {
      writeJsonAtomic(recentTargetsFile, { targets: list.slice(0, 12) });
    } catch {}
  }

  function findGitRoot(folder) {
    let current = resolve(String(folder || '').trim());
    while (true) {
      if (existsSync(join(current, '.git'))) return current;
      const parent = dirname(current);
      if (parent === current) return '';
      current = parent;
    }
  }

  function listTargetOptions() {
    const defaultFolder = join(homedir(), '.agents');
    const workspace = getWorkspaceDir();
    return {
      userFolder: defaultFolder,
      userSkillsDir: resolveSkillsDir(defaultFolder),
      workspace,
      workspaceSkillsDir: resolveSkillsDir(workspace),
      workspaceGitRoot: findGitRoot(workspace),
      recent: loadRecentTargets()
    };
  }

  function scanDirs() {
    const dirs = new Set([join(homedir(), '.agents', 'skills')]);
    for (const target of loadRecentTargets()) {
      if (target.skillsDir) dirs.add(target.skillsDir);
    }
    return dirs;
  }

  const translationCache = loadJsonFile(translationFile, {});
  const skillsShDetailCache = loadJsonFile(skillsShDetailFile, {});
  const cherryinCache = new Map();
  const skillsShListCache = new Map();
  const githubCache = new Map();
  const jsonSourceCache = new Map();

  let translationSaveTimer = null;
  let detailSaveTimer = null;

  function scheduleSaveTranslation() {
    if (translationSaveTimer) return;
    translationSaveTimer = setTimeout(() => {
      translationSaveTimer = null;
      try {
        writeJsonAtomic(translationFile, translationCache);
      } catch (err) {
        ctx.logger?.warn?.('[skill-bazaar] 翻译缓存写入失败: ' + err.message);
      }
    }, 1500);
  }

  function scheduleSaveDetail() {
    if (detailSaveTimer) return;
    detailSaveTimer = setTimeout(() => {
      detailSaveTimer = null;
      try {
        writeJsonAtomic(skillsShDetailFile, skillsShDetailCache);
      } catch (err) {
        ctx.logger?.warn?.('[skill-bazaar] 详情缓存写入失败: ' + err.message);
      }
    }, 2000);
  }

  // -------------------------------------------------------------------------
  // 翻译：微软 Edge 批量翻译（免密钥、国内可直连）→ MyMemory → 原文
  // -------------------------------------------------------------------------

  async function microsoftTranslate(texts) {
    const res = await fetchWithTimeout(
      'https://edge.microsoft.com/translate/translatetext?from=en&to=zh-Hans',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(texts)
      },
      20000
    );
    if (!res.ok) throw new Error('微软翻译 HTTP ' + res.status);
    const data = await res.json();
    if (!Array.isArray(data)) throw new Error('微软翻译返回格式异常');
    return data.map(
      (item) => (item && item.translations && item.translations[0] && item.translations[0].text) || ''
    );
  }

  async function myMemoryTranslate(text) {
    const data = await fetchJson(
      'https://api.mymemory.translated.net/get?q=' + encodeURIComponent(text) + '&langpair=en|zh-CN',
      {},
      15000
    );
    const out = data && data.responseData && data.responseData.translatedText;
    if (!out || /MYMEMORY WARNING/i.test(out)) throw new Error('MyMemory 无结果');
    return out;
  }

  async function translateTexts(texts) {
    const result = {};
    const pending = [];
    const seen = new Set();
    for (const raw of texts) {
      const text = String(raw || '').trim();
      if (!text || seen.has(text)) continue;
      seen.add(text);
      if (hasCJK(text)) {
        result[text] = text;
        continue;
      }
      const key = hashKey(text);
      if (translationCache[key]) {
        result[text] = translationCache[key];
        continue;
      }
      pending.push(text);
    }
    if (pending.length === 0) return result;

    const batches = [];
    let current = [];
    let chars = 0;
    for (const text of pending) {
      if (current.length >= 16 || chars + text.length > 4000) {
        batches.push(current);
        current = [];
        chars = 0;
      }
      current.push(text);
      chars += text.length;
    }
    if (current.length) batches.push(current);

    await mapLimit(batches, 4, async (batch) => {
      let translated = null;
      try {
        translated = await microsoftTranslate(batch);
      } catch (err) {
        ctx.logger?.warn?.('[skill-bazaar] 微软翻译失败，尝试 MyMemory: ' + err.message);
      }
      for (let i = 0; i < batch.length; i += 1) {
        const text = batch[i];
        let out = translated && translated[i] ? translated[i] : '';
        if (!out) {
          try {
            out = await myMemoryTranslate(text);
          } catch {
            out = '';
          }
        }
        if (out) {
          result[text] = out;
          translationCache[hashKey(text)] = out;
        } else {
          result[text] = text;
        }
      }
    });
    scheduleSaveTranslation();
    return result;
  }

  // -------------------------------------------------------------------------
  // 源配置
  // -------------------------------------------------------------------------

  function loadSourcesConfig() {
    const data = loadJsonFile(sourcesFile, { sources: [] });
    if (!Array.isArray(data.sources)) data.sources = [];
    return data;
  }

  function saveSourcesConfig(data) {
    writeJsonAtomic(sourcesFile, data);
  }

  function getSource(sourceId) {
    return loadSourcesConfig().sources.find((s) => s.id === sourceId) || null;
  }

  function publicSource(source) {
    return {
      id: source.id,
      name: source.name,
      type: source.type,
      baseUrl: source.baseUrl || '',
      repo: source.repo || '',
      enabled: source.enabled !== false,
      builtin: Boolean(source.builtin)
    };
  }

  // -------------------------------------------------------------------------
  // CherryIN
  // -------------------------------------------------------------------------

  async function fetchCherryinAll(source, force = false) {
    const cached = cherryinCache.get(source.id);
    if (!force && cached && Date.now() - cached.at < 10 * 60 * 1000) return cached.items;
    const items = [];
    for (let offset = 0; offset < 2000; offset += 100) {
      const url = source.baseUrl.replace(/\/$/, '') + '/api/skills?limit=100&offset=' + offset;
      const data = await fetchJson(url, {}, 20000);
      const batch = Array.isArray(data.items) ? data.items : [];
      items.push(...batch);
      if (!data.pagination || !data.pagination.hasMore || batch.length === 0) break;
    }
    cherryinCache.set(source.id, { at: Date.now(), items });
    return items;
  }

  function mapCherryin(source, raw) {
    const nameEn = (raw.name && raw.name.en) || '';
    const nameZh = (raw.name && raw.name.zh) || '';
    const descEn = (raw.description && raw.description.en) || '';
    const descZh = (raw.description && raw.description.zh) || '';
    return {
      source: source.id,
      id: raw.id,
      name: nameEn || nameZh,
      nameZh: hasCJK(nameZh) ? nameZh : '',
      description: descEn || descZh,
      descriptionZh: hasCJK(descZh) ? descZh : '',
      url: raw.sourceUrl || raw.githubRepoUrl || source.baseUrl,
      tags: Array.isArray(raw.tags) ? raw.tags.slice(0, 6) : [],
      installs: Number(raw.downloads) || 0,
      author: raw.author || '',
      domain: raw.domain || '',
      version: raw.version || '',
      downloadUrl: raw.downloadUrl || '',
      repo: '',
      skillId: raw.id
    };
  }

  async function listCherryin(source, q, limit, force) {
    const raws = await fetchCherryinAll(source, force);
    let items = raws.map((raw) => mapCherryin(source, raw));
    if (q) {
      const needle = q.toLowerCase();
      items = items.filter((item) =>
        [item.name, item.nameZh, item.description, item.descriptionZh, item.author, item.domain, ...item.tags]
          .join(' ')
          .toLowerCase()
          .includes(needle)
      );
    }
    items.sort((a, b) => b.installs - a.installs);
    return items.slice(0, limit);
  }

  // -------------------------------------------------------------------------
  // skills.sh
  // -------------------------------------------------------------------------

  function parseSkillsShIndex(html) {
    const items = [];
    const chunks = String(html).split('<a class="group grid');
    for (const chunk of chunks.slice(1)) {
      const hrefMatch = chunk.match(/href="\/([^"/]+\/[^"/]+\/[^"/]+)"/);
      if (!hrefMatch) continue;
      const id = hrefMatch[1];
      const parts = id.split('/');
      if (parts.length !== 3) continue;
      const nameMatch = chunk.match(/<h3[^>]*>([^<]+)<\/h3>/);
      if (!nameMatch) continue;
      const installsMatch = chunk.match(/aria-label="Weekly installs: ([\d,]+)/);
      items.push({
        id,
        owner: parts[0],
        repo: parts[1],
        skillId: parts[2],
        name: decodeEntities(nameMatch[1]).trim(),
        installs: installsMatch ? Number(installsMatch[1].replace(/,/g, '')) : 0
      });
    }
    const seen = new Set();
    return items.filter((item) => {
      if (seen.has(item.id)) return false;
      seen.add(item.id);
      return true;
    });
  }

  function parseSkillsShDetail(html) {
    const text = String(html);
    let desc = '';
    const meta = text.match(/<meta name="description" content="([^"]*)"/);
    if (meta) desc = decodeEntities(meta[1]).replace(/\u2026\s*$/, '').trim();
    const prose = text.match(/class="prose[^"]*"[^>]*>\s*<p>(?:<strong>)?([\s\S]{15,700}?)(?:<\/strong>)?<\/p>/);
    if (prose) {
      const candidate = stripTags(prose[1]);
      if (candidate.length > desc.length) desc = candidate;
    }
    return desc;
  }

  async function fetchSkillsShList(source, force = false) {
    const cached = skillsShListCache.get(source.id);
    if (!force && cached && Date.now() - cached.at < 10 * 60 * 1000) return cached.items;
    const html = await fetchText(source.baseUrl.replace(/\/$/, '') + '/', {}, 25000);
    const items = parseSkillsShIndex(html);
    if (items.length === 0) throw new Error('skills.sh 首页没有解析到技能');
    skillsShListCache.set(source.id, { at: Date.now(), items });
    return items;
  }

  async function fetchSkillsShDetail(source, item) {
    const cacheKey = source.id + ':' + item.id;
    const cached = skillsShDetailCache[cacheKey];
    if (cached && Date.now() - cached.at < 7 * 24 * 60 * 60 * 1000) return cached.description;
    const html = await fetchText(source.baseUrl.replace(/\/$/, '') + '/' + item.id, {}, 20000);
    const description = parseSkillsShDetail(html);
    skillsShDetailCache[cacheKey] = { at: Date.now(), description };
    scheduleSaveDetail();
    return description;
  }

  async function listSkillsSh(source, q, limit, force) {
    let base;
    if (q) {
      const url =
        source.baseUrl.replace(/\/$/, '') +
        '/api/search?q=' +
        encodeURIComponent(q) +
        '&limit=' +
        Math.min(limit * 2, 40);
      const data = await fetchJson(url, {}, 20000);
      base = (Array.isArray(data.skills) ? data.skills : []).map((raw) => ({
        id: raw.id,
        owner: (raw.source || '').split('/')[0],
        repo: (raw.source || '').split('/')[1] || '',
        skillId: raw.skillId || raw.name,
        name: raw.name || raw.skillId,
        installs: Number(raw.installs) || 0
      }));
    } else {
      base = (await fetchSkillsShList(source, force)).slice(0, Math.min(Math.max(limit, 24), 80));
    }
    base = base.slice(0, Math.min(Math.max(limit, 12), 80));

    const withDesc = await mapLimit(base, 6, async (item) => {
      let description = '';
      try {
        description = await fetchSkillsShDetail(source, item);
      } catch {
        description = '';
      }
      return { ...item, description };
    });

    return withDesc.map((item) => ({
      source: source.id,
      id: item.id,
      name: item.name,
      nameZh: '',
      description: item.description || '',
      descriptionZh: '',
      url: source.baseUrl.replace(/\/$/, '') + '/' + item.id,
      tags: [],
      installs: item.installs,
      author: item.owner,
      domain: '',
      version: '',
      downloadUrl: '',
      repo: item.owner + '/' + item.repo,
      skillId: item.skillId
    }));
  }

  // -------------------------------------------------------------------------
  // GitHub 源
  // -------------------------------------------------------------------------

  function parseFrontmatter(text) {
    const result = {};
    const match = String(text).match(/^---\s*\r?\n([\s\S]*?)\r?\n---/);
    if (!match) return result;
    const lines = match[1].split(/\r?\n/);
    for (let i = 0; i < lines.length; i += 1) {
      const kv = lines[i].match(/^([A-Za-z0-9_-]+)\s*:\s*(.*)$/);
      if (!kv) continue;
      const key = kv[1];
      let value = kv[2].trim();
      if (value === '|' || value === '>') {
        const block = [];
        while (i + 1 < lines.length && /^\s{2,}\S/.test(lines[i + 1])) {
          block.push(lines[i + 1].trim());
          i += 1;
        }
        value = block.join(value === '|' ? '\n' : ' ');
      } else if (/^['"].*['"]$/.test(value)) {
        value = value.slice(1, -1);
      }
      result[key] = value;
    }
    return result;
  }

  async function fetchGithubList(source, force = false) {
    const cached = githubCache.get(source.id);
    if (!force && cached && Date.now() - cached.at < 30 * 60 * 1000) return cached.items;
    const repo = source.repo;
    const subPath = (source.path || 'skills').replace(/^\/+|\/+$/g, '');
    const data = await fetchJson(
      'https://api.github.com/repos/' + repo + '/contents/' + subPath,
      { headers: { 'User-Agent': 'dsh-skill-bazaar' } },
      20000
    );
    if (!Array.isArray(data)) throw new Error('GitHub 目录结构异常');
    const dirs = data.filter((entry) => entry.type === 'dir');

    const items = await mapLimit(dirs, 4, async (dir) => {
      try {
        const md = await fetchJson(
          'https://api.github.com/repos/' + repo + '/contents/' + subPath + '/' + dir.name + '/SKILL.md',
          { headers: { 'User-Agent': 'dsh-skill-bazaar' } },
          20000
        );
        const content = Buffer.from(md.content || '', 'base64').toString('utf8');
        const fm = parseFrontmatter(content);
        return { name: fm.name || dir.name, description: fm.description || '', dirName: dir.name };
      } catch {
        return null;
      }
    });

    const list = items.filter(Boolean);
    const mapped = list.map((item) => ({
      source: source.id,
      id: subPath + '/' + item.dirName,
      name: item.name,
      nameZh: '',
      description: item.description,
      descriptionZh: '',
      url: 'https://github.com/' + repo + '/tree/HEAD/' + subPath + '/' + item.dirName,
      tags: [],
      installs: 0,
      author: repo.split('/')[0],
      domain: '',
      version: '',
      downloadUrl: '',
      repo,
      skillId: item.dirName,
      githubDir: subPath + '/' + item.dirName
    }));
    githubCache.set(source.id, { at: Date.now(), items: mapped });
    return mapped;
  }

  async function listGithub(source, q, limit, force) {
    let items = await fetchGithubList(source, force);
    if (q) {
      const needle = q.toLowerCase();
      items = items.filter((item) =>
        [item.name, item.description, item.author].join(' ').toLowerCase().includes(needle)
      );
    }
    return items.slice(0, limit);
  }

  // -------------------------------------------------------------------------
  // 自定义 JSON 源
  // -------------------------------------------------------------------------

  async function fetchJsonSourceList(source, force = false) {
    const cached = jsonSourceCache.get(source.id);
    if (!force && cached && Date.now() - cached.at < 10 * 60 * 1000) return cached.items;
    const url = source.listUrl || source.baseUrl;
    if (!url) throw new Error('自定义源缺少 listUrl');
    const data = await fetchJson(url, {}, 20000);
    const arr = Array.isArray(data) ? data : data.items || data.skills || [];
    if (!Array.isArray(arr)) throw new Error('自定义源返回的不是数组');
    const fields = source.fields || {};
    const pick = (obj, key, fallback) => {
      const field = fields[key] || fallback;
      return field && obj[field] !== undefined ? obj[field] : '';
    };
    const items = arr.map((raw, index) => {
      const itemName = String(pick(raw, 'name', 'name'));
      return {
        source: source.id,
        id: String(pick(raw, 'id', 'id') || itemName || index),
        name: itemName,
        nameZh: '',
        description: String(pick(raw, 'description', 'description')),
        descriptionZh: '',
        url: String(pick(raw, 'url', 'url') || ''),
        tags: Array.isArray(pick(raw, 'tags', 'tags')) ? pick(raw, 'tags', 'tags').slice(0, 6) : [],
        installs: Number(pick(raw, 'installs', 'installs')) || 0,
        author: String(pick(raw, 'author', 'author') || ''),
        domain: '',
        version: '',
        downloadUrl: String(pick(raw, 'downloadUrl', 'downloadUrl') || ''),
        repo: String(pick(raw, 'repo', 'repo') || ''),
        skillId: String(pick(raw, 'skillId', 'skillId') || itemName),
        raw
      };
    });
    jsonSourceCache.set(source.id, { at: Date.now(), items });
    return items;
  }

  async function listJsonSource(source, q, limit, force) {
    let items = await fetchJsonSourceList(source, force);
    if (q) {
      const needle = q.toLowerCase();
      items = items.filter((item) =>
        [item.name, item.description, item.author, ...item.tags].join(' ').toLowerCase().includes(needle)
      );
    }
    return items.slice(0, limit);
  }

  // -------------------------------------------------------------------------
  // 聚合 + 翻译
  // -------------------------------------------------------------------------

  async function listSource(source, q, limit, force) {
    switch (source.type) {
      case 'cherryin':
        return await listCherryin(source, q, limit, force);
      case 'skills-sh':
        return await listSkillsSh(source, q, limit, force);
      case 'github':
        return await listGithub(source, q, limit, force);
      case 'json':
        return await listJsonSource(source, q, limit, force);
      default:
        throw new Error('未知的源类型: ' + source.type);
    }
  }

  async function loadSkills({ sourceId = 'all', q = '', limit = 30, force = false, onlyPackage = false } = {}) {
    const configData = loadSourcesConfig();
    const sources = configData.sources.filter((s) => s.enabled !== false);
    const selected = sourceId === 'all' ? sources : sources.filter((s) => s.id === sourceId);
    const errors = [];
    const groups = await mapLimit(selected, 4, async (source) => {
      try {
        return await listSource(source, q, limit, force);
      } catch (err) {
        errors.push({ source: source.id, name: source.name, message: err.message });
        return [];
      }
    });
    let items = groups.flat().slice(0, limit * Math.max(1, selected.length));

    const texts = [];
    for (const item of items) {
      if (item.nameZh) texts.push(item.nameZh);
      else if (item.name) texts.push(item.name);
      if (item.descriptionZh) texts.push(item.descriptionZh);
      else if (item.description) texts.push(item.description);
    }
    let translated = {};
    try {
      translated = await translateTexts(texts);
    } catch (err) {
      ctx.logger?.warn?.('[skill-bazaar] 批量翻译失败: ' + err.message);
    }
    for (const item of items) {
      if (!item.nameZh && item.name) item.nameZh = translated[item.name] || '';
      if (!item.descriptionZh && item.description) item.descriptionZh = translated[item.description] || '';
    }

    if (onlyPackage) items = items.filter((item) => isPackageItem(item));

    const installed = scanInstalled();
    const installedNames = new Set(installed.map((s) => s.name.toLowerCase()));
    const installedDirs = new Set(installed.map((s) => s.dir.toLowerCase()));
    for (const item of items) {
      item.installed =
        installedDirs.has(sanitizeDirName(item.skillId || item.name).toLowerCase()) ||
        installedNames.has(String(item.skillId || item.name).toLowerCase());
      item.installable = Boolean(item.downloadUrl || item.repo);
    }
    return { items, errors, sources: sources.map(publicSource) };
  }

  /** 技能包判定：描述带“包含 N 个”或标签含 collection。 */
  function isPackageItem(item) {
    const text = String(item.descriptionZh || item.description || '');
    return /包含\s*\d+\s*个/.test(text) || (item.tags || []).includes('collection');
  }

  // -------------------------------------------------------------------------
  // 安装
  // -------------------------------------------------------------------------

  function unzipBuffer(buffer, destDir) {
    const buf = buffer;
    let eocd = -1;
    const min = Math.max(0, buf.length - 22 - 65536);
    for (let i = buf.length - 22; i >= min; i -= 1) {
      if (buf.readUInt32LE(i) === 0x06054b50) {
        eocd = i;
        break;
      }
    }
    if (eocd < 0) throw new Error('不是有效的 zip 文件');
    const count = buf.readUInt16LE(eocd + 10);
    let offset = buf.readUInt32LE(eocd + 16);
    const destRoot = resolve(destDir) + sep;
    for (let n = 0; n < count; n += 1) {
      if (buf.readUInt32LE(offset) !== 0x02014b50) break;
      const method = buf.readUInt16LE(offset + 10);
      const compSize = buf.readUInt32LE(offset + 20);
      const nameLen = buf.readUInt16LE(offset + 28);
      const extraLen = buf.readUInt16LE(offset + 30);
      const commentLen = buf.readUInt16LE(offset + 32);
      const localOffset = buf.readUInt32LE(offset + 42);
      const entryName = buf.toString('utf8', offset + 46, offset + 46 + nameLen);
      offset += 46 + nameLen + extraLen + commentLen;
      if (!entryName || entryName.endsWith('/')) continue;
      const localNameLen = buf.readUInt16LE(localOffset + 26);
      const localExtraLen = buf.readUInt16LE(localOffset + 28);
      const dataStart = localOffset + 30 + localNameLen + localExtraLen;
      const compressed = buf.subarray(dataStart, dataStart + compSize);
      let data;
      if (method === 0) data = compressed;
      else if (method === 8) data = inflateRawSync(compressed);
      else continue;
      const outPath = resolve(destDir, entryName);
      if (!outPath.startsWith(destRoot)) continue;
      mkdirSync(dirname(outPath), { recursive: true });
      writeFileSync(outPath, data);
    }
  }

  function findSkillRoots(rootDir) {
    const found = [];
    const walk = (dir, depth) => {
      if (depth > 6) return;
      let entries;
      try {
        entries = readdirSync(dir, { withFileTypes: true });
      } catch {
        return;
      }
      if (entries.some((e) => e.isFile() && e.name.toLowerCase() === 'skill.md')) {
        found.push({ dir, depth });
      }
      for (const entry of entries) {
        if (entry.isDirectory() && entry.name !== 'node_modules' && entry.name !== '.git') {
          walk(join(dir, entry.name), depth + 1);
        }
      }
    };
    walk(rootDir, 0);
    if (found.length === 0) return [];
    found.sort((a, b) => a.depth - b.depth);
    const roots = [];
    for (const item of found) {
      const resolved = resolve(item.dir);
      if (!roots.some((parent) => resolved.startsWith(resolve(parent) + sep))) {
        roots.push(item.dir);
      }
    }
    return roots;
  }

  function findSkillRoot(rootDir) {
    return findSkillRoots(rootDir)[0] || null;
  }

  function sleep(ms) {
    return new Promise((resolvePromise) => setTimeout(resolvePromise, ms));
  }

  /** 解压 GitHub codeload 的 tar.gz（不需要 git，国内可直连）。 */
  function untarGz(buffer, destDir) {
    const tar = gunzipSync(buffer);
    const root = resolve(destDir) + sep;
    let offset = 0;
    while (offset + 512 <= tar.length) {
      const header = tar.subarray(offset, offset + 512);
      if (header.every((byte) => byte === 0)) break;
      const readStr = (start, length) => {
        let end = start;
        while (end < start + length && tar[end] !== 0) end += 1;
        return tar.toString('utf8', start, end);
      };
      const name = readStr(offset, 100);
      const prefix = readStr(offset + 345, 155);
      const fullName = prefix ? prefix + '/' + name : name;
      const size = parseInt(readStr(offset + 124, 12).trim(), 8) || 0;
      const type = String.fromCharCode(header[156] || 0);
      const dataStart = offset + 512;
      offset = dataStart + Math.ceil(size / 512) * 512;
      if (!fullName || fullName.endsWith('/')) continue;
      if (type === '1' || type === '2' || type === '5') continue;
      const outPath = resolve(destDir, fullName);
      if (!outPath.startsWith(root)) continue;
      mkdirSync(dirname(outPath), { recursive: true });
      writeFileSync(outPath, tar.subarray(dataStart, dataStart + size));
    }
  }

  /**
   * 获取 GitHub 仓库内容：优先 codeload tarball（国内直连更稳），失败回退 git clone。
   */
  async function fetchRepoTree(repo, destDir) {
    try {
      const tar = await fetchBuffer(
        'https://codeload.github.com/' + repo + '/tar.gz/HEAD',
        {},
        180000
      );
      untarGz(tar, destDir);
      return;
    } catch (err) {
      ctx.logger?.warn?.('[skill-bazaar] codeload 失败，回退 git clone: ' + err.message);
      rmSync(destDir, { recursive: true, force: true });
      mkdirSync(destDir, { recursive: true });
      await runCommand(
        'git',
        ['clone', '--depth', '1', '--quiet', 'https://github.com/' + repo + '.git', destDir],
        240000
      );
    }
  }

  /**
   * 安装技能包：一个压缩包/仓库里有多个技能目录（每个含 SKILL.md）时，
   * 把每个技能分别复制到目标目录，而不是只取第一个。
   */
  async function installSkillPackage(roots, force, targetDir) {
    const base = targetDir || skillsDir;
    mkdirSync(base, { recursive: true });
    const plans = [];
    const seen = new Set();
    for (const root of roots) {
      const fm = readSkillFrontmatter(root);
      let name = sanitizeDirName(fm.name || basename(root));
      let index = 2;
      while (seen.has(name)) {
        name = sanitizeDirName((fm.name || basename(root)) + '-' + index);
        index += 1;
      }
      seen.add(name);
      plans.push({ root, name });
    }

    const conflicts = [];
    for (const plan of plans) {
      const target = join(base, plan.name);
      if (!existsSync(target)) continue;
      let isEmpty = false;
      try {
        isEmpty = readdirSync(target).length === 0;
      } catch {
        isEmpty = false;
      }
      if (!isEmpty) conflicts.push(target);
    }
    if (conflicts.length > 0 && !force) {
      return { conflict: true, paths: conflicts, path: base };
    }

    const installed = [];
    for (const plan of plans) {
      const target = join(base, plan.name);
      let lastError = null;
      for (let attempt = 1; attempt <= 3; attempt += 1) {
        try {
          if (existsSync(target)) rmSync(target, { recursive: true, force: true });
          cpSync(plan.root, target, { recursive: true });
          lastError = null;
          break;
        } catch (err) {
          lastError = err;
          try {
            rmSync(target, { recursive: true, force: true });
          } catch {}
          if (attempt < 3) await sleep(250 * attempt);
        }
      }
      if (lastError) throw lastError;
      installed.push({ name: plan.name, path: target });
    }
    return {
      conflict: false,
      path: base,
      package: plans.length > 1,
      skillCount: plans.length,
      installed
    };
  }

  function readSkillFrontmatter(dir) {
    try {
      return parseFrontmatter(readFileSync(join(dir, 'SKILL.md'), 'utf8'));
    } catch {
      return {};
    }
  }

  function scanInstalled() {
    const out = [];
    const seen = new Set();
    const bases = scanDirs();
    for (const base of bases) {
      if (!existsSync(base)) continue;
      let entries;
      try {
        entries = readdirSync(base, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        const key = base + '::' + entry.name;
        if (seen.has(key)) continue;
        seen.add(key);
        const dir = join(base, entry.name);
        if (!existsSync(join(dir, 'SKILL.md'))) continue;
        const fm = readSkillFrontmatter(dir);
        out.push({
          dir: entry.name,
          name: fm.name || entry.name,
          description: fm.description || '',
          target: base
        });
      }
    }
    return out;
  }

  function runCommand(command, args, timeout = 180000) {
    return new Promise((resolvePromise, reject) => {
      const child = spawn(command, args, { windowsHide: true });
      let stdout = '';
      let stderr = '';
      const timer = setTimeout(() => {
        child.kill();
        reject(new Error(command + ' 超时'));
      }, timeout);
      child.stdout.on('data', (d) => {
        stdout += d.toString();
      });
      child.stderr.on('data', (d) => {
        stderr += d.toString();
      });
      child.on('error', (err) => {
        clearTimeout(timer);
        reject(err);
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        if (code === 0) resolvePromise(stdout);
        else reject(new Error((stderr || stdout || command + ' 退出码 ' + code).trim().slice(0, 500)));
      });
    });
  }

  async function copySkillIntoPlace(sourceDir, targetName, force, targetDir) {
    const base = targetDir || skillsDir;
    mkdirSync(base, { recursive: true });
    const target = join(base, targetName);
    let lastError = null;
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      try {
        if (existsSync(target)) {
          let isEmpty = false;
          try {
            isEmpty = readdirSync(target).length === 0;
          } catch {
            isEmpty = false;
          }
          if (!isEmpty && !force) {
            return { conflict: true, path: target };
          }
          rmSync(target, { recursive: true, force: true });
        }
        cpSync(sourceDir, target, { recursive: true });
        return { conflict: false, path: target };
      } catch (err) {
        lastError = err;
        try {
          rmSync(target, { recursive: true, force: true });
        } catch {}
        if (attempt < 3) await sleep(250 * attempt);
      }
    }
    throw lastError;
  }

  async function installSkill(source, skillId, force = false, targetDir) {
    if (!source) throw new Error('源不存在');

    if (source.type === 'cherryin') {
      const raws = await fetchCherryinAll(source);
      const raw = raws.find((r) => r.id === skillId);
      if (!raw) throw new Error('技能不存在');
      const mapped = mapCherryin(source, raw);
      if (!mapped.downloadUrl) throw new Error('该技能没有可下载的安装包');
      const zip = await fetchBuffer(mapped.downloadUrl, {}, 120000);
      const tmp = mkdtempSync(join(tmpdir(), 'skill-bazaar-'));
      try {
        unzipBuffer(zip, tmp);
        const roots = findSkillRoots(tmp);
        if (roots.length === 0) throw new Error('安装包中没有找到 SKILL.md');
        if (roots.length > 1) {
          return installSkillPackage(roots, force, targetDir);
        }
        const root = roots[0];
        const fm = readSkillFrontmatter(root);
        const targetName = sanitizeDirName(
          fm.name || basename(root).replace(/-HEAD$/i, '') || mapped.name
        );
        return copySkillIntoPlace(root, targetName, force, targetDir);
      } finally {
        rmSync(tmp, { recursive: true, force: true });
      }
    }

    if (source.type === 'skills-sh' || source.type === 'github') {
      let repo = '';
      let skillKey = '';
      if (source.type === 'skills-sh') {
        const parts = String(skillId).split('/');
        if (parts.length !== 3) throw new Error('技能标识格式应为 owner/repo/skill');
        repo = parts[0] + '/' + parts[1];
        skillKey = parts[2];
      } else {
        const list = await fetchGithubList(source);
        const item = list.find((s) => s.id === skillId);
        if (!item) throw new Error('技能不存在');
        repo = item.repo;
        skillKey = item.skillId;
      }
      const tmp = mkdtempSync(join(tmpdir(), 'skill-bazaar-'));
      try {
        await fetchRepoTree(repo, tmp);
        const candidates = [];
        const walk = (dir, depth) => {
          if (depth > 6) return;
          let entries;
          try {
            entries = readdirSync(dir, { withFileTypes: true });
          } catch {
            return;
          }
          if (entries.some((e) => e.isFile() && e.name.toLowerCase() === 'skill.md')) candidates.push(dir);
          for (const entry of entries) {
            if (entry.isDirectory() && entry.name !== '.git' && entry.name !== 'node_modules') {
              walk(join(dir, entry.name), depth + 1);
            }
          }
        };
        walk(tmp, 0);
        let chosen = candidates.find((dir) => {
          const fm = readSkillFrontmatter(dir);
          const fmName = String(fm.name || '').toLowerCase();
          const base = basename(dir).toLowerCase();
          return fmName === String(skillKey).toLowerCase() || base === String(skillKey).toLowerCase();
        });
        if (!chosen && candidates.length === 1) chosen = candidates[0];
        if (!chosen) throw new Error('仓库中没有找到技能 ' + skillKey);
        const fm = readSkillFrontmatter(chosen);
        return copySkillIntoPlace(chosen, sanitizeDirName(fm.name || skillKey), force, targetDir);
      } finally {
        rmSync(tmp, { recursive: true, force: true });
      }
    }

    if (source.type === 'json') {
      const items = await fetchJsonSourceList(source);
      const item = items.find((s) => s.id === skillId);
      if (!item) throw new Error('技能不存在');
      if (item.repo) {
        const tmp = mkdtempSync(join(tmpdir(), 'skill-bazaar-'));
        try {
          await fetchRepoTree(item.repo, tmp);
          const roots = findSkillRoots(tmp);
          if (roots.length === 0) throw new Error('仓库中没有找到 SKILL.md');
          if (roots.length > 1) return installSkillPackage(roots, force, targetDir);
          const root = roots[0];
          const fm = readSkillFrontmatter(root);
          return copySkillIntoPlace(root, sanitizeDirName(fm.name || item.skillId), force, targetDir);
        } finally {
          rmSync(tmp, { recursive: true, force: true });
        }
      }
      if (item.downloadUrl) {
        const zip = await fetchBuffer(item.downloadUrl, {}, 120000);
        const tmp = mkdtempSync(join(tmpdir(), 'skill-bazaar-'));
        try {
          unzipBuffer(zip, tmp);
          const roots = findSkillRoots(tmp);
          if (roots.length === 0) throw new Error('安装包中没有找到 SKILL.md');
          if (roots.length > 1) return installSkillPackage(roots, force, targetDir);
          const root = roots[0];
          const fm = readSkillFrontmatter(root);
          return copySkillIntoPlace(root, sanitizeDirName(fm.name || item.skillId), force, targetDir);
        } finally {
          rmSync(tmp, { recursive: true, force: true });
        }
      }
      throw new Error('该技能没有配置安装方式');
    }

    throw new Error('该源不支持安装');
  }

  // -------------------------------------------------------------------------
  // 路由
  // -------------------------------------------------------------------------

  function isLoopback(req) {
    const address = req.socket?.remoteAddress || '';
    return (
      address === '127.0.0.1' ||
      address === '::1' ||
      address === '::ffff:127.0.0.1'
    );
  }

  function guard(req, res, method) {
    if (!isLoopback(req)) {
      writeJson(res, 403, { error: 'forbidden: loopback-only' });
      return false;
    }
    if (req.method !== method) {
      writeJson(res, 405, { error: 'method not allowed: ' + req.method });
      return false;
    }
    return true;
  }

  const routes = [
    {
      kind: 'exact',
      path: '/api/skill-bazaar/sources',
      auth: 'anonymous',
      handler: async (req, res) => {
        if (!isLoopback(req)) return writeJson(res, 403, { error: 'forbidden: loopback-only' });
        try {
          const url = new URL(req.url ?? '/', HOST_ORIGIN);
          const data = loadSourcesConfig();
          if (req.method === 'GET') {
            return writeJson(res, 200, { sources: data.sources.map(publicSource) });
          }
          if (req.method === 'DELETE') {
            const id = url.searchParams.get('id');
            const index = data.sources.findIndex((s) => s.id === id);
            if (index < 0) return writeJson(res, 404, { error: '源不存在' });
            if (data.sources[index].builtin) {
              return writeJson(res, 400, { error: '默认源不能删除，可以停用' });
            }
            data.sources.splice(index, 1);
            saveSourcesConfig(data);
            return writeJson(res, 200, { ok: true });
          }
          if (req.method === 'POST') {
            const body = await readBody(req);
            if (body.id) {
              const existing = data.sources.find((s) => s.id === body.id);
              if (!existing) return writeJson(res, 404, { error: '源不存在' });
              Object.assign(existing, {
                name: body.name || existing.name,
                enabled: body.enabled !== undefined ? Boolean(body.enabled) : existing.enabled
              });
              saveSourcesConfig(data);
              return writeJson(res, 200, { ok: true, source: publicSource(existing) });
            }
            const type = body.type;
            if (!['cherryin', 'skills-sh', 'github', 'json'].includes(type)) {
              return writeJson(res, 400, { error: '不支持的源类型' });
            }
            const sourceName = String(body.name || '').trim();
            if (!sourceName) return writeJson(res, 400, { error: '源名称不能为空' });
            const source = {
              id: 'custom-' + randomBytes(4).toString('hex'),
              name: sourceName,
              type,
              enabled: true,
              builtin: false
            };
            if (type === 'github') {
              source.repo = String(body.repo || '').trim();
              source.path = String(body.path || 'skills').trim();
              if (!/^[^/\s]+\/[^/\s]+$/.test(source.repo)) {
                return writeJson(res, 400, { error: 'GitHub 仓库格式应为 owner/repo' });
              }
            } else if (type === 'json') {
              source.listUrl = String(body.listUrl || '').trim();
              source.fields = body.fields || {};
              if (!source.listUrl) return writeJson(res, 400, { error: '自定义源需要 listUrl' });
            } else {
              source.baseUrl = String(body.baseUrl || '').trim();
              if (!/^https?:\/\//.test(source.baseUrl)) {
                return writeJson(res, 400, { error: '源地址需要以 http(s):// 开头' });
              }
            }
            data.sources.push(source);
            saveSourcesConfig(data);
            return writeJson(res, 200, { ok: true, source: publicSource(source) });
          }
          return writeJson(res, 405, { error: 'method not allowed: ' + req.method });
        } catch (err) {
          writeJson(res, 500, { error: err.message });
        }
      }
    },
    {
      kind: 'exact',
      path: '/api/skill-bazaar/skills',
      auth: 'anonymous',
      handler: async (req, res) => {
        if (!guard(req, res, 'GET')) return;
        try {
          const url = new URL(req.url ?? '/', HOST_ORIGIN);
          const sourceId = url.searchParams.get('source') || 'all';
          const q = (url.searchParams.get('q') || '').trim();
          const limit = Math.min(Math.max(Number(url.searchParams.get('limit')) || 30, 1), 300);
          const force = url.searchParams.get('refresh') === '1';
          const onlyPackage = url.searchParams.get('package') === '1';
          const result = await loadSkills({ sourceId, q, limit, force, onlyPackage });
          writeJson(res, 200, result);
        } catch (err) {
          writeJson(res, 500, { error: err.message });
        }
      }
    },
    {
      kind: 'exact',
      path: '/api/skill-bazaar/skill',
      auth: 'anonymous',
      handler: async (req, res) => {
        if (!guard(req, res, 'GET')) return;
        try {
          const url = new URL(req.url ?? '/', HOST_ORIGIN);
          const sourceId = url.searchParams.get('source');
          const id = url.searchParams.get('id');
          const source = getSource(sourceId);
          if (!source) return writeJson(res, 404, { error: '源不存在' });
          let item;
          if (source.type === 'cherryin') {
            const raws = await fetchCherryinAll(source);
            const raw = raws.find((r) => r.id === id);
            if (raw) item = mapCherryin(source, raw);
          } else if (source.type === 'skills-sh') {
            const parts = String(id).split('/');
            if (parts.length === 3) {
              const [owner, repo, skillId] = parts;
              let description = '';
              let installs = 0;
              try {
                const found = (await fetchSkillsShList(source)).find((s) => s.id === id);
                if (found) installs = found.installs;
              } catch {}
              try {
                description = await fetchSkillsShDetail(source, { id, owner, repo, skillId });
              } catch {}
              item = {
                source: source.id,
                id,
                name: skillId,
                nameZh: '',
                description,
                descriptionZh: '',
                url: source.baseUrl.replace(/\/$/, '') + '/' + id,
                tags: [],
                installs,
                author: owner,
                domain: '',
                version: '',
                downloadUrl: '',
                repo: owner + '/' + repo,
                skillId
              };
            }
          } else if (source.type === 'github') {
            const list = await fetchGithubList(source);
            item = list.find((s) => s.id === id);
          } else if (source.type === 'json') {
            const list = await fetchJsonSourceList(source);
            item = list.find((s) => s.id === id);
          }
          if (!item) return writeJson(res, 404, { error: '技能不存在' });
          if (!item.nameZh && item.name) {
            try {
              const t = await translateTexts([item.name]);
              item.nameZh = t[item.name] || '';
            } catch {}
          }
          if (!item.descriptionZh && item.description) {
            try {
              const t = await translateTexts([item.description]);
              item.descriptionZh = t[item.description] || '';
            } catch {}
          }
          writeJson(res, 200, { item });
        } catch (err) {
          writeJson(res, 500, { error: err.message });
        }
      }
    },
    {
      kind: 'exact',
      path: '/api/skill-bazaar/install',
      auth: 'anonymous',
      handler: async (req, res) => {
        if (!guard(req, res, 'POST')) return;
        try {
          const body = await readBody(req);
          const source = getSource(body.source);
          if (!source) return writeJson(res, 404, { error: '源不存在' });
          const folder = String(body.folder || '').trim() || join(homedir(), '.agents');
          if (existsSync(folder) && !statSync(folder).isDirectory()) {
            return writeJson(res, 400, { error: '所选路径不是文件夹：' + folder });
          }
          const skillsRoot = resolveSkillsDir(folder);
          const result = await installSkill(source, body.id, Boolean(body.force), skillsRoot);
          if (result.conflict) {
            return writeJson(res, 409, {
              conflict: true,
              path: result.path,
              paths: result.paths || [result.path],
              message: '目标目录已存在同名技能，确认覆盖？'
            });
          }
          rememberTarget(folder, skillsRoot);
          return writeJson(res, 200, {
            ok: true,
            path: result.path,
            folder,
            skillsDir: skillsRoot,
            package: Boolean(result.package),
            skillCount: result.skillCount || 1,
            installed: result.installed || null
          });
        } catch (err) {
          writeJson(res, 500, { error: err.message });
        }
      }
    },
    {
      kind: 'exact',
      path: '/api/skill-bazaar/targets',
      auth: 'anonymous',
      handler: async (req, res) => {
        if (!guard(req, res, 'GET')) return;
        try {
          writeJson(res, 200, listTargetOptions());
        } catch (err) {
          writeJson(res, 500, { error: err.message });
        }
      }
    },
    {
      kind: 'exact',
      path: '/api/skill-bazaar/resolve',
      auth: 'anonymous',
      handler: async (req, res) => {
        if (!guard(req, res, 'GET')) return;
        try {
          const url = new URL(req.url ?? '/', HOST_ORIGIN);
          const folder = (url.searchParams.get('folder') || '').trim();
          if (!folder) return writeJson(res, 400, { error: '缺少 folder' });
          const skillsRoot = resolveSkillsDir(folder);
          writeJson(res, 200, {
            folder: resolve(folder),
            skillsDir: skillsRoot,
            exists: existsSync(skillsRoot),
            gitRoot: findGitRoot(folder)
          });
        } catch (err) {
          writeJson(res, 500, { error: err.message });
        }
      }
    },
    {
      kind: 'exact',
      path: '/api/skill-bazaar/installed',
      auth: 'anonymous',
      handler: async (req, res) => {
        if (!guard(req, res, 'GET')) return;
        try {
          writeJson(res, 200, {
            dir: skillsDir,
            dirs: [...scanDirs()],
            workspace: getWorkspaceDir(),
            items: scanInstalled()
          });
        } catch (err) {
          writeJson(res, 500, { error: err.message });
        }
      }
    }
  ];

  ctx.effect(() => {
    const disposers = routes.map((route) => ctx.webServer.register(route));
    return () => {
      for (const dispose of disposers) dispose();
    };
  }, 'skill-bazaar: routes');

  ctx.logger?.info?.('[skill-bazaar] 技能市场已挂载，安装目录：' + skillsDir);
}

export { name, inject };
