window.__ModuleLoader__.load({
  id: 'dsh-skill-bazaar',
  factory: (require) => {
    const React = require('react');
    const e = React.createElement;
    const { useState, useEffect, useRef, useCallback } = React;

    const API = {
      sources: 'api/skill-bazaar/sources',
      skills: 'api/skill-bazaar/skills',
      skill: 'api/skill-bazaar/skill',
      install: 'api/skill-bazaar/install',
      installed: 'api/skill-bazaar/installed',
      targets: 'api/skill-bazaar/targets',
      resolve: 'api/skill-bazaar/resolve'
    };

    async function request(path, options) {
      const res = await fetch(path, options);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const err = new Error(data.error || data.message || 'HTTP ' + res.status);
        err.status = res.status;
        err.data = data;
        throw err;
      }
      return data;
    }

    function sourceLabel(sources, id) {
      const found = sources.find((s) => s.id === id);
      return found ? found.name : id;
    }

    function displayName(item) {
      return item.nameZh && item.nameZh !== item.name ? item.nameZh : item.name || '未命名技能';
    }

    function displayDesc(item) {
      return item.descriptionZh || item.description || '暂无简介';
    }

    // 技能包检测：描述里带"包含 N 个"或标签含 collection 的条目安装时会展开多个技能
    function packageCount(item) {
      const desc = String(item.descriptionZh || item.description || '');
      const match = desc.match(/包含\s*(\d+)\s*个/);
      if (match) return Number(match[1]) || 0;
      if ((item.tags || []).includes('collection')) return -1;
      return 0;
    }

    function packageLabel(item) {
      const count = packageCount(item);
      if (count > 0) return '技能包 · ' + count + ' 个技能';
      if (count < 0) return '技能包';
      return '';
    }

    // -----------------------------------------------------------------------
    // 图标（侧边栏行只画 glyph，shell 负责按钮、标签、提示）
    // -----------------------------------------------------------------------

    function SkillBazaarIcon({ size }) {
      return e(
        'svg',
        {
          viewBox: '0 0 16 16',
          width: size,
          height: size,
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: 1.3,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
          'aria-hidden': 'true'
        },
        e('path', { d: 'M2.5 3.2c1.6-.7 3.2-.7 5.5.4v9.2c-2.3-1.1-3.9-1.1-5.5-.4V3.2z' }),
        e('path', { d: 'M13.5 3.2c-1.6-.7-3.2-.7-5.5.4v9.2c2.3-1.1 3.9-1.1 5.5-.4V3.2z' }),
        e('path', { d: 'M8 3.6v9.2' })
      );
    }

    // -----------------------------------------------------------------------
    // 小组件
    // -----------------------------------------------------------------------

    function Toast({ toast }) {
      if (!toast) return null;
      return e('div', { className: 'sb-toast sb-toast-' + (toast.kind || 'info') }, toast.text);
    }

    function ConfirmDialog({ confirm, onCancel }) {
      if (!confirm) return null;
      return e(
        'div',
        { className: 'sb-overlay', onClick: onCancel },
        e(
          'div',
          { className: 'sb-modal sb-confirm', onClick: (ev) => ev.stopPropagation() },
          e('h3', null, confirm.title),
          e('p', null, confirm.text),
          e(
            'div',
            { className: 'sb-actions' },
            e('button', { className: 'sb-btn sb-ghost', onClick: onCancel }, '取消'),
            e(
              'button',
              {
                className: 'sb-btn sb-danger',
                onClick: () => {
                  const run = confirm.onOk;
                  onCancel();
                  run();
                }
              },
              confirm.okText || '覆盖安装'
            )
          )
        )
      );
    }

    function DetailModal({ detail, sources, busy, onClose, onInstall }) {
      if (!detail) return null;
      const meta = [];
      if (detail.author) meta.push('作者：' + detail.author);
      if (detail.version) meta.push('v' + detail.version);
      if (detail.installs) meta.push('热度 ' + Number(detail.installs).toLocaleString('zh-CN'));
      if (detail.domain) meta.push(detail.domain);
      if (packageCount(detail)) meta.push(packageLabel(detail));
      for (const tag of detail.tags || []) meta.push(tag);
      return e(
        'div',
        { className: 'sb-overlay', onClick: onClose },
        e(
          'div',
          { className: 'sb-modal sb-detail', onClick: (ev) => ev.stopPropagation() },
          e(
            'div',
            { className: 'sb-detail-head' },
            e('div', null,
              e('span', { className: 'sb-source-badge sb-source-' + detail.source }, sourceLabel(sources, detail.source)),
              e('h2', null, displayName(detail)),
              detail.nameZh && detail.nameZh !== detail.name ? e('div', { className: 'sb-sub' }, detail.repo || detail.name) : null
            ),
            e('button', { className: 'sb-icon-btn', onClick: onClose, title: '关闭' }, '✕')
          ),
          e('div', { className: 'sb-detail-desc' }, displayDesc(detail)),
          meta.length ? e('div', { className: 'sb-meta' }, meta.map((m, i) => e('span', { className: 'sb-pill', key: i }, m))) : null,
          e(
            'div',
            { className: 'sb-actions' },
            e(
              'button',
              {
                className: 'sb-btn ' + (detail.installed ? 'sb-installed' : 'sb-primary'),
                disabled: busy,
                onClick: () => onInstall(detail)
              },
              busy ? '安装中…' : detail.installed ? '已安装' : '选择安装位置…'
            ),
            detail.url
              ? e('a', { className: 'sb-btn sb-ghost', href: detail.url, target: '_blank', rel: 'noreferrer' }, '打开源站 ↗')
              : null
          ),
          e('div', { className: 'sb-hint' }, packageCount(detail)
            ? '这是技能包：安装时会展开包内所有子技能，分别写入所选目录。安装完成后新开一个会话即可使用。'
            : '默认安装到 ~/.agents/skills；选择工作区等文件夹时会自动创建其下的 .agents/skills。安装完成后新开一个会话即可使用。')
        )
      );
    }

    function TargetPicker({ item, options, pickDirectory, onCancel, onConfirm }) {
      const userFolder = (options && options.userFolder) || '';
      const userSkillsDir = (options && options.userSkillsDir) || '';
      const workspace = (options && options.workspace) || '';
      const [mode, setMode] = useState(() => {
        try {
          return localStorage.getItem('skill-bazaar-mode') === 'project' ? 'project' : 'user';
        } catch {
          return 'user';
        }
      });
      const [folder, setFolder] = useState(() => {
        try {
          return localStorage.getItem('skill-bazaar-folder') || workspace;
        } catch {
          return workspace;
        }
      });
      const [preview, setPreview] = useState(null);
      const [error, setError] = useState('');
      const [picking, setPicking] = useState(false);

      useEffect(() => {
        if (mode !== 'project') {
          setPreview(null);
          return undefined;
        }
        const value = folder.trim();
        if (!value) {
          setPreview(null);
          return undefined;
        }
        const timer = setTimeout(async () => {
          try {
            const data = await request(API.resolve + '?folder=' + encodeURIComponent(value));
            setPreview(data);
            setError('');
          } catch (err) {
            setPreview(null);
            setError(err.message);
          }
        }, 350);
        return () => clearTimeout(timer);
      }, [folder, mode]);

      async function chooseFolder() {
        if (!pickDirectory) return;
        setPicking(true);
        try {
          const picked = await pickDirectory();
          if (picked) setFolder(picked);
        } catch (err) {
          setError(err.message || String(err));
        } finally {
          setPicking(false);
        }
      }

      function confirm() {
        try {
          localStorage.setItem('skill-bazaar-mode', mode);
        } catch {}
        if (mode === 'user') {
          onConfirm(userFolder || '');
        } else {
          try {
            localStorage.setItem('skill-bazaar-folder', folder.trim());
          } catch {}
          onConfirm(folder.trim());
        }
      }

      const canConfirm = mode === 'user' ? Boolean(userFolder) : Boolean(folder.trim()) && !picking;

      return e(
        'div',
        { className: 'sb-overlay', onClick: onCancel },
        e(
          'div',
          { className: 'sb-modal sb-target-picker', onClick: (ev) => ev.stopPropagation() },
          e(
            'div',
            { className: 'sb-detail-head' },
            e('h2', null, '选择安装位置'),
            e('button', { className: 'sb-icon-btn', onClick: onCancel, title: '关闭' }, '✕')
          ),
          e('div', { className: 'sb-target-sub' }, '「' + displayName(item) + '」安装到哪里？'),
          e(
            'div',
            { className: 'sb-mode-row' },
            e(
              'button',
              {
                className: 'sb-mode' + (mode === 'user' ? ' sb-mode-active' : ''),
                onClick: () => setMode('user')
              },
              e('strong', null, '用户级（全局）'),
              e('span', null, userSkillsDir || '~/.agents/skills'),
              e('em', null, '所有会话都能用，推荐')
            ),
            e(
              'button',
              {
                className: 'sb-mode' + (mode === 'project' ? ' sb-mode-active' : ''),
                onClick: () => setMode('project')
              },
              e('strong', null, '项目级（所选文件夹）'),
              e('span', null, '按会话工作目录加载，仅对应工作区的会话可用'),
              e('em', null, workspace ? '当前工作区：' + workspace : '选择一个文件夹')
            )
          ),
          mode === 'project'
            ? e(
                React.Fragment,
                null,
                e(
                  'div',
                  { className: 'sb-folder-row' },
                  e('input', {
                    className: 'sb-folder-input',
                    value: folder,
                    placeholder: '选择一个项目文件夹，例如 D:\\project',
                    onChange: (ev) => setFolder(ev.target.value)
                  }),
                  e(
                    'button',
                    { className: 'sb-btn sb-ghost', onClick: chooseFolder, disabled: picking || !pickDirectory },
                    picking ? '选择中…' : '选择文件夹…'
                  )
                ),
                e(
                  'div',
                  { className: 'sb-folder-quick' },
                  workspace
                    ? e('button', { className: 'sb-mini-btn', onClick: () => setFolder(workspace) }, '当前工作区')
                    : null
                ),
                preview
                  ? e(
                      'div',
                      { className: 'sb-target-preview' },
                      e('span', null, '将安装到：'),
                      e('code', null, preview.skillsDir),
                      e('span', { className: 'sb-target-state' }, preview.exists ? '（已存在）' : '（将自动创建）')
                    )
                  : null,
                preview && !preview.gitRoot
                  ? e(
                      'div',
                      { className: 'sb-target-warn' },
                      '该文件夹不在 git 仓库内：DSH 按会话工作目录加载项目级技能，只有在「工作区 = 该文件夹」的会话里才会生效。'
                    )
                  : null
              )
            : null,
          error ? e('div', { className: 'sb-target-error' }, error) : null,
          e(
            'div',
            { className: 'sb-actions' },
            e('button', { className: 'sb-btn sb-ghost', onClick: onCancel }, '取消'),
            e('button', { className: 'sb-btn sb-primary', disabled: !canConfirm, onClick: confirm }, '安装')
          )
        )
      );
    }

    function SourceSettings({ sources, onClose, onChanged }) {
      const [form, setForm] = useState({ name: '', type: 'cherryin', baseUrl: '', repo: '', path: 'skills', listUrl: '', fields: '' });
      const [msg, setMsg] = useState(null);
      const [busy, setBusy] = useState(false);

      function update(key, value) {
        setForm((prev) => ({ ...prev, [key]: value }));
      }

      async function addSource(ev) {
        ev.preventDefault();
        setBusy(true);
        setMsg(null);
        try {
          const payload = { name: form.name.trim(), type: form.type };
          if (form.type === 'github') {
            payload.repo = form.repo.trim();
            payload.path = form.path.trim() || 'skills';
          } else if (form.type === 'json') {
            payload.listUrl = form.listUrl.trim();
            try {
              payload.fields = form.fields.trim() ? JSON.parse(form.fields) : {};
            } catch {
              throw new Error('字段映射不是有效的 JSON');
            }
          } else {
            payload.baseUrl = form.baseUrl.trim();
          }
          await request(API.sources, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
          });
          setMsg({ kind: 'ok', text: '已添加' });
          setForm({ name: '', type: 'cherryin', baseUrl: '', repo: '', path: 'skills', listUrl: '', fields: '' });
          onChanged();
        } catch (err) {
          setMsg({ kind: 'err', text: err.message });
        } finally {
          setBusy(false);
        }
      }

      async function toggleSource(source) {
        try {
          await request(API.sources, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ id: source.id, enabled: !source.enabled })
          });
          onChanged();
        } catch (err) {
          setMsg({ kind: 'err', text: err.message });
        }
      }

      async function deleteSource(source) {
        try {
          await request(API.sources + '?id=' + encodeURIComponent(source.id), { method: 'DELETE' });
          onChanged();
        } catch (err) {
          setMsg({ kind: 'err', text: err.message });
        }
      }

      return e(
        'div',
        { className: 'sb-overlay', onClick: onClose },
        e(
          'div',
          { className: 'sb-modal sb-settings', onClick: (ev) => ev.stopPropagation() },
          e(
            'div',
            { className: 'sb-detail-head' },
            e('h2', null, '源管理'),
            e('button', { className: 'sb-icon-btn', onClick: onClose, title: '关闭' }, '✕')
          ),
          e(
            'div',
            { className: 'sb-source-list' },
            sources.map((source) =>
              e(
                'div',
                { className: 'sb-source-row', key: source.id },
                e(
                  'div',
                  { className: 'sb-source-info' },
                  e('strong', null, source.name),
                  e(
                    'span',
                    null,
                    source.type === 'github'
                      ? 'GitHub · ' + (source.repo || '')
                      : source.type === 'json'
                        ? 'JSON · ' + (source.baseUrl || '')
                        : source.type + ' · ' + (source.baseUrl || '')
                  )
                ),
                e(
                  'div',
                  { className: 'sb-source-ops' },
                  e(
                    'button',
                    { className: 'sb-mini-btn' + (source.enabled ? '' : ' sb-off'), onClick: () => toggleSource(source) },
                    source.enabled ? '停用' : '启用'
                  ),
                  source.builtin
                    ? null
                    : e('button', { className: 'sb-mini-btn sb-danger', onClick: () => deleteSource(source) }, '删除')
                )
              )
            )
          ),
          e('div', { className: 'sb-divider' }),
          e('h3', { className: 'sb-section-title' }, '添加自定义源'),
          e(
            'form',
            { className: 'sb-form', onSubmit: addSource },
            e('label', null, '名称', e('input', { value: form.name, onChange: (ev) => update('name', ev.target.value), placeholder: '例如：我的团队技能库', required: true })),
            e(
              'label',
              null,
              '类型',
              e(
                'select',
                { value: form.type, onChange: (ev) => update('type', ev.target.value) },
                e('option', { value: 'cherryin' }, 'CherryIN 兼容（/api/skills 协议）'),
                e('option', { value: 'skills-sh' }, 'skills.sh 兼容（首页 + 搜索 API）'),
                e('option', { value: 'github' }, 'GitHub 仓库（skills/ 目录）'),
                e('option', { value: 'json' }, '自定义 JSON 接口')
              )
            ),
            form.type === 'github'
              ? e(
                  React.Fragment,
                  null,
                  e('label', null, '仓库', e('input', { value: form.repo, onChange: (ev) => update('repo', ev.target.value), placeholder: 'owner/repo' })),
                  e('label', null, '技能目录', e('input', { value: form.path, onChange: (ev) => update('path', ev.target.value), placeholder: 'skills' }))
                )
              : form.type === 'json'
                ? e(
                    React.Fragment,
                    null,
                    e('label', null, '列表接口', e('input', { value: form.listUrl, onChange: (ev) => update('listUrl', ev.target.value), placeholder: 'https://example.com/api/skills' })),
                    e('label', null, '字段映射', e('input', { value: form.fields, onChange: (ev) => update('fields', ev.target.value), placeholder: '{"name":"title","description":"desc"}' }))
                  )
                : e('label', null, '站点地址', e('input', { value: form.baseUrl, onChange: (ev) => update('baseUrl', ev.target.value), placeholder: 'https://example.com' })),
            e(
              'div',
              { className: 'sb-actions' },
              e('button', { type: 'submit', className: 'sb-btn sb-primary', disabled: busy }, busy ? '添加中…' : '添加源'),
              msg ? e('span', { className: 'sb-form-msg sb-' + msg.kind }, msg.text) : null
            )
          ),
          e(
            'div',
            { className: 'sb-hint' },
            '默认源：CherryIN（中文技能市场）与 skills.sh（Vercel 官方技能目录）。两个源均支持无代理直连；简介默认用微软翻译自动转为中文。'
          )
        )
      );
    }

    // -----------------------------------------------------------------------
    // 主页面
    // -----------------------------------------------------------------------

    function SkillBazaarPage({ pickDirectory }) {
      const [sources, setSources] = useState([]);
      const [items, setItems] = useState([]);
      const [errors, setErrors] = useState([]);
      const [loading, setLoading] = useState(false);
      const [query, setQuery] = useState('');
      const [activeSource, setActiveSource] = useState('cherryin');
      const [detail, setDetail] = useState(null);
      const [settingsOpen, setSettingsOpen] = useState(false);
      const [toast, setToast] = useState(null);
      const [confirm, setConfirm] = useState(null);
      const [busyKey, setBusyKey] = useState(null);
      const [onlyPackage, setOnlyPackage] = useState(false);
      const [limit, setLimit] = useState(200);
      const [targetsData, setTargetsData] = useState({ defaultFolder: '', defaultSkillsDir: '', workspace: '', workspaceSkillsDir: '', recent: [] });
      const [targetPicker, setTargetPicker] = useState(null);
      const toastTimer = useRef(null);
      const queryTimer = useRef(null);
      const mounted = useRef(true);

      useEffect(() => {
        mounted.current = true;
        return () => {
          mounted.current = false;
        };
      }, []);

      const showToast = useCallback((text, kind) => {
        if (!mounted.current) return;
        setToast({ text, kind });
        clearTimeout(toastTimer.current);
        toastTimer.current = setTimeout(() => {
          if (mounted.current) setToast(null);
        }, 3600);
      }, []);

      const loadSources = useCallback(async () => {
        try {
          const data = await request(API.sources);
          if (!mounted.current) return;
          const list = data.sources || [];
          setSources(list);
          const enabled = list.filter((s) => s.enabled !== false);
          setActiveSource((prev) => {
            if (enabled.some((s) => s.id === prev)) return prev;
            return enabled.length ? enabled[0].id : prev;
          });
        } catch (err) {
          showToast('源列表加载失败：' + err.message, 'err');
        }
      }, [showToast]);

      const loadTargets = useCallback(async () => {
        try {
          const data = await request(API.targets);
          if (mounted.current) setTargetsData(data);
        } catch {}
      }, []);

      const loadSkills = useCallback(
        async (force) => {
          if (!mounted.current) return;
          setLoading(true);
          try {
            const params = new URLSearchParams({ source: activeSource, limit: String(limit) });
            if (query) params.set('q', query);
            if (onlyPackage) params.set('package', '1');
            if (force) params.set('refresh', '1');
            const data = await request(API.skills + '?' + params.toString());
            if (!mounted.current) return;
            setItems(data.items || []);
            setErrors(data.errors || []);
            if (Array.isArray(data.sources) && data.sources.length) setSources(data.sources);
          } catch (err) {
            if (!mounted.current) return;
            setItems([]);
            setErrors([{ name: '技能市场', message: err.message }]);
          } finally {
            if (mounted.current) setLoading(false);
          }
        },
        [activeSource, query, onlyPackage, limit]
      );

      useEffect(() => {
        loadSources();
        loadTargets();
      }, [loadSources, loadTargets]);

      useEffect(() => {
        clearTimeout(queryTimer.current);
        queryTimer.current = setTimeout(() => loadSkills(false), 300);
        return () => clearTimeout(queryTimer.current);
      }, [loadSkills]);

      async function openDetail(item) {
        setDetail({ ...item, loading: true });
        try {
          const data = await request(
            API.skill + '?source=' + encodeURIComponent(item.source) + '&id=' + encodeURIComponent(item.id)
          );
          if (mounted.current) setDetail({ ...(data.item || item), installed: item.installed });
        } catch (err) {
          if (mounted.current) setDetail({ ...item, loading: false });
          showToast('详情加载失败：' + err.message, 'err');
        }
      }

      function requestInstall(item) {
        setTargetPicker({ item });
        loadTargets();
      }

      async function installItem(item, force, folder) {
        const key = item.source + ':' + item.id;
        setBusyKey(key);
        try {
          const data = await request(API.install, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              source: item.source,
              id: item.id,
              force: Boolean(force),
              folder: folder || ''
            })
          });
          if (!mounted.current) return;
          const packageMessage =
            data.package && data.skillCount > 1
              ? '已安装技能包「' + displayName(item) + '」（' + data.skillCount + ' 个技能）到 ' + data.path
              : '已安装「' + displayName(item) + '」到 ' + data.path;
          showToast(packageMessage, 'ok');
          setItems((prev) =>
            prev.map((it) => (it.source === item.source && it.id === item.id ? { ...it, installed: true } : it))
          );
          setDetail((prev) => (prev && prev.source === item.source && prev.id === item.id ? { ...prev, installed: true } : prev));
          loadTargets();
        } catch (err) {
          if (!mounted.current) return;
          if (err.status === 409 && !force) {
            setConfirm({
              title: '技能已存在',
              text: (() => {
                const paths = (err.data && err.data.paths) || [];
                if (paths.length > 1) {
                  return '有 ' + paths.length + ' 个技能已存在于目标目录，是否覆盖？';
                }
                return (err.data && err.data.message) || '目标目录已存在同名技能，是否覆盖？';
              })(),
              okText: '覆盖安装',
              onOk: () => installItem(item, true, folder)
            });
          } else {
            showToast('安装失败：' + err.message, 'err');
          }
        } finally {
          if (mounted.current) setBusyKey(null);
        }
      }

      function refreshAll() {
        loadSources();
        loadSkills(true);
      }

      const activeSourceName = activeSource === 'all' ? '全部' : sourceLabel(sources, activeSource);

      return e(
        'div',
        { className: 'sb-panel' },
        e(
          'div',
          { className: 'sb-topbar' },
          e(
            'div',
            { className: 'sb-brand' },
            e('div', { className: 'sb-logo' }, '✦'),
            e(
              'div',
              { className: 'sb-brand-text' },
              e('h1', null, '技能市场'),
              e('p', null, '聚合 CherryIN · skills.sh · 自定义源，一键安装到 .agents')
            )
          ),
          e(
            'div',
            { className: 'sb-actions' },
            e(
              'div',
              { className: 'sb-search' },
              e('span', { className: 'sb-search-icon' }, '⌕'),
              e('input', {
                value: query,
                placeholder: '搜索技能，如 pdf、写作、前端设计…',
                onChange: (ev) => setQuery(ev.target.value),
                onKeyDown: (ev) => {
                  if (ev.key === 'Escape') setQuery('');
                }
              })
            ),
            e('button', { className: 'sb-icon-btn', title: '刷新列表', onClick: refreshAll, disabled: loading }, loading ? '…' : '⟳'),
            e('button', { className: 'sb-icon-btn', title: '源管理', onClick: () => setSettingsOpen(true) }, '⚙')
          )
        ),
        e(
          'div',
          { className: 'sb-toolbar' },
          e(
            'div',
            { className: 'sb-chips' },
            sources
              .filter((s) => s.enabled)
              .map((source) =>
                e(
                  'button',
                  {
                    key: source.id,
                    className:
                      'sb-chip' +
                      (activeSource === source.id ? ' sb-active' : '') +
                      (errors.some((x) => x.source === source.id) ? ' sb-err' : ''),
                    onClick: () => setActiveSource(source.id)
                  },
                  e('span', { className: 'sb-dot' }),
                  source.name
                )
              ),
            e(
              'button',
              {
                className: 'sb-chip sb-chip-toggle' + (onlyPackage ? ' sb-active' : ''),
                onClick: () => setOnlyPackage((value) => !value),
                title: '只看技能包（包含多个子技能的合集）'
              },
              e('span', { className: 'sb-dot' }),
              '技能包'
            )
          ),
          e('div', { className: 'sb-stats' }, loading ? '加载中…' : items.length + ' 个技能' + (onlyPackage ? '（技能包）' : '') + ' · ' + activeSourceName)
        ),
        errors.length
          ? e(
              'div',
              { className: 'sb-banner' },
              e('strong', null, '部分源加载失败：'),
              errors.map((err) => err.name + '：' + err.message).join('；')
            )
          : null,
        e(
          'div',
          { className: 'sb-grid' },
          loading
            ? Array.from({ length: 6 }, (_, i) => e('div', { className: 'sb-skeleton', key: i }))
            : items.map((item) =>
                e(
                  'article',
                  {
                    key: item.source + ':' + item.id,
                    className: 'sb-card',
                    onClick: () => openDetail(item)
                  },
                  e(
                    'div',
                    { className: 'sb-card-head' },
                    e(
                      'div',
                      { className: 'sb-card-title' },
                      e('h3', null, displayName(item)),
                      item.nameZh && item.nameZh !== item.name
                        ? e('p', { className: 'sb-orig' }, item.repo || item.name)
                        : null
                    ),
                    e('span', { className: 'sb-source-badge sb-source-' + item.source }, sourceLabel(sources, item.source))
                  ),
                  e('p', { className: 'sb-card-desc' }, displayDesc(item)),
                  packageCount(item)
                    ? e('div', { className: 'sb-package-line' }, e('span', { className: 'sb-package-badge' }, packageLabel(item)))
                    : null,
                  item.tags && item.tags.length
                    ? e(
                        'div',
                        { className: 'sb-tags' },
                        item.tags.slice(0, 4).map((tag, i) => e('span', { className: 'sb-tag', key: i }, tag))
                      )
                    : null,
                  e(
                    'div',
                    { className: 'sb-card-foot' },
                    e(
                      'span',
                      { className: 'sb-metric' },
                      item.installs
                        ? '热度 ' + Number(item.installs).toLocaleString('zh-CN')
                        : item.author || item.domain || ''
                    ),
                    e(
                      'button',
                      {
                        className: 'sb-btn ' + (item.installed ? 'sb-installed' : 'sb-primary'),
                        disabled: busyKey === item.source + ':' + item.id,
                        onClick: (ev) => {
                          ev.stopPropagation();
                          if (item.installed) {
                            showToast('「' + displayName(item) + '」已安装', 'ok');
                            return;
                          }
                          requestInstall(item);
                        }
                      },
                      busyKey === item.source + ':' + item.id ? '安装中…' : item.installed ? '已安装' : '安装'
                    )
                  )
                )
              )
        ),
        !loading && items.length === 0
          ? e(
              'div',
              { className: 'sb-empty' },
              e('div', { className: 'sb-empty-icon' }, '∅'),
              e('p', null, onlyPackage ? '没有找到技能包' : '没有找到匹配的技能')
            )
          : null,
        e(DetailModal, {
          detail,
          sources,
          busy: busyKey === (detail ? detail.source + ':' + detail.id : ''),
          onClose: () => setDetail(null),
          onInstall: (item) => requestInstall(item)
        }),
        targetPicker
          ? e(TargetPicker, {
              item: targetPicker.item,
              options: targetsData,
              pickDirectory,
              onCancel: () => setTargetPicker(null),
              onConfirm: (folder) => {
                const pending = targetPicker.item;
                setTargetPicker(null);
                try {
                  localStorage.setItem('skill-bazaar-folder', folder);
                } catch {}
                installItem(pending, false, folder);
              }
            })
          : null,
        settingsOpen
          ? e(SourceSettings, {
              sources,
              onClose: () => setSettingsOpen(false),
              onChanged: () => {
                loadSources();
                loadSkills(false);
              }
            })
          : null,
        e(ConfirmDialog, {
          confirm,
          onCancel: () => setConfirm(null)
        }),
        e(Toast, { toast })
      );
    }

    // -----------------------------------------------------------------------
    // 注册：侧边栏一行 + 中栏页面
    // -----------------------------------------------------------------------

    const inject = ['slots'];

    function apply(ctx) {
      ctx.effect(() => {
        const slots = ctx.slots;
        const disposers = [];
        const pickDirectory = async () => {
          try {
            const uiWorkspace = ctx.get?.('uiWorkspace', false);
            if (uiWorkspace && typeof uiWorkspace.pickDirectory === 'function') {
              return await uiWorkspace.pickDirectory();
            }
          } catch {}
          return null;
        };
        disposers.push(
          slots.inject('sidebar.panellist', () =>
            slots.register(
              {
                name: 'sidebar.panellist',
                id: 'skill-bazaar',
                order: 40,
                label: () => '技能市场'
              },
              SkillBazaarIcon
            )
          )
        );
        disposers.push(
          slots.inject('main', () =>
            slots.register(
              {
                name: 'main',
                key: 'skill-bazaar',
                inject: () => ({ pickDirectory })
              },
              SkillBazaarPage
            )
          )
        );
        return () => {
          for (const dispose of disposers.splice(0)) dispose();
        };
      }, 'skill-bazaar: ui mounts');
    }

    return { inject, apply };
  },
  meta: () => ({
    stylesheets: {
      'dsh-skill-bazaar.css': {
        text: () =>
          [
            '.sb-panel{height:100%;min-height:0;display:flex;flex-direction:column;background:var(--dsw-alias-bg-base,#0b0d11);color:var(--dsw-alias-label-primary,#e7eaf0);font-family:var(--dsw-font-family,-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif);font-size:13px;overflow:hidden}',
            '.sb-topbar{flex:none;display:flex;align-items:center;justify-content:space-between;gap:16px;padding:14px 22px;border-bottom:1px solid var(--dsw-alias-border-l1,#262c37);flex-wrap:wrap}',
            '.sb-brand{display:flex;align-items:center;gap:11px;min-width:0}',
            '.sb-logo{width:34px;height:34px;border-radius:10px;display:grid;place-items:center;font-size:17px;color:#fff;background:linear-gradient(135deg,#5b8cff,#8b5cf6);flex:none}',
            '.sb-brand-text h1{margin:0;font-size:16px;font-weight:650}',
            '.sb-brand-text p{margin:1px 0 0;font-size:11.5px;color:var(--dsw-alias-label-tertiary,#6b7484)}',
            '.sb-actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap}',
            '.sb-search{display:flex;align-items:center;gap:7px;width:min(380px,42vw);height:34px;padding:0 10px;border:1px solid var(--dsw-alias-border-l1,#262c37);border-radius:9px;background:var(--dsw-specific-input-major,#11141a)}',
            '.sb-search:focus-within{border-color:var(--dsw-alias-state-business-primary,#7aa2ff)}',
            '.sb-search-icon{color:var(--dsw-alias-label-tertiary,#6b7484)}',
            '.sb-search input{flex:1;min-width:0;border:0;outline:0;background:transparent;color:inherit;font-size:13px}',
            '.sb-search input::placeholder{color:var(--dsw-alias-label-tertiary,#6b7484)}',
            '.sb-icon-btn{width:34px;height:34px;display:grid;place-items:center;border:1px solid var(--dsw-alias-border-l1,#262c37);border-radius:9px;background:var(--dsw-specific-input-major,#11141a);color:var(--dsw-alias-label-secondary,#9aa3b2);cursor:pointer;font-size:15px}',
            '.sb-icon-btn:hover{color:var(--dsw-alias-label-primary,#e7eaf0)}',
            '.sb-icon-btn:disabled{opacity:.6;cursor:default}',
            '.sb-toolbar{flex:none;display:flex;align-items:center;justify-content:space-between;gap:14px;padding:12px 22px 6px;flex-wrap:wrap}',
            '.sb-chips{display:flex;gap:8px;flex-wrap:wrap}',
            '.sb-chip{display:inline-flex;align-items:center;gap:6px;height:30px;padding:0 12px;border:1px solid var(--dsw-alias-border-l1,#262c37);border-radius:999px;background:var(--dsw-specific-input-major,#11141a);color:var(--dsw-alias-label-secondary,#9aa3b2);font-size:12.5px;cursor:pointer}',
            '.sb-chip:hover{color:var(--dsw-alias-label-primary,#e7eaf0)}',
            '.sb-chip.sb-active{color:#fff;background:var(--dsw-alias-interactive-bg-hover,rgba(122,162,255,.14));border-color:var(--dsw-alias-state-business-primary,#7aa2ff)}',
            '.sb-chip.sb-chip-toggle{border-style:dashed}',
            '.sb-chip.sb-chip-toggle.sb-active{border-style:solid}',
            '.sb-dot{width:6px;height:6px;border-radius:50%;background:currentColor;opacity:.5}',
            '.sb-chip.sb-err .sb-dot{background:#f87171;opacity:1}',
            '.sb-stats{font-size:11.5px;color:var(--dsw-alias-label-tertiary,#6b7484);white-space:nowrap}',
            '.sb-banner{margin:8px 22px 0;padding:9px 13px;border:1px solid rgba(251,191,36,.35);background:rgba(251,191,36,.12);color:#fde68a;border-radius:9px;font-size:12px}',
            '.sb-grid{flex:1;min-height:0;overflow-y:auto;display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:12px;padding:12px 22px 40px;align-content:start}',
            '.sb-card{display:flex;flex-direction:column;gap:9px;padding:14px 14px 12px;border:1px solid var(--dsw-alias-border-l1,#262c37);border-radius:12px;background:var(--dsw-alias-bg-base,#0b0d11);cursor:pointer;transition:transform .15s,border-color .15s;min-height:170px}',
            '.sb-card:hover{transform:translateY(-2px);border-color:var(--dsw-alias-border-l2,#333b49)}',
            '.sb-card-head{display:flex;align-items:flex-start;justify-content:space-between;gap:8px}',
            '.sb-card-title{min-width:0}',
            '.sb-card-title h3{margin:0;font-size:14px;font-weight:620;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
            '.sb-orig{margin:2px 0 0;font-size:11px;color:var(--dsw-alias-label-tertiary,#6b7484);font-family:var(--dsw-font-family-mono,Consolas,monospace);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
            '.sb-source-badge{flex:none;display:inline-flex;align-items:center;gap:5px;height:20px;padding:0 8px;border-radius:999px;font-size:10.5px;font-family:var(--dsw-font-family-mono,Consolas,monospace);color:var(--dsw-alias-label-secondary,#9aa3b2);background:rgba(255,255,255,.05);border:1px solid var(--dsw-alias-border-l1,#262c37);white-space:nowrap}',
            '.sb-source-badge::before{content:"";width:5px;height:5px;border-radius:50%;background:#7aa2ff}',
            '.sb-source-cherryin::before{background:#f472b6}',
            '.sb-source-skills-sh::before{background:#7aa2ff}',
            '.sb-source-github::before{background:#4ade80}',
            '.sb-card-desc{margin:0;color:var(--dsw-alias-label-secondary,#9aa3b2);font-size:12.5px;line-height:1.6;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden;min-height:60px}',
            '.sb-tags{display:flex;gap:5px;flex-wrap:wrap}',
            '.sb-package-line{display:flex}',
            '.sb-package-badge{display:inline-flex;align-items:center;gap:4px;height:19px;padding:0 7px;border-radius:5px;font-size:10.5px;color:#c4b5fd;background:rgba(139,92,246,.14);border:1px solid rgba(139,92,246,.35);white-space:nowrap}',
            '.sb-tag{font-size:10px;color:var(--dsw-alias-label-tertiary,#6b7484);border:1px solid var(--dsw-alias-border-l1,#262c37);border-radius:4px;padding:0 6px;line-height:17px;background:rgba(255,255,255,.03)}',
            '.sb-card-foot{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-top:auto;padding-top:2px}',
            '.sb-metric{font-size:11px;color:var(--dsw-alias-label-tertiary,#6b7484);font-family:var(--dsw-font-family-mono,Consolas,monospace)}',
            '.sb-btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;height:30px;padding:0 13px;border-radius:8px;border:1px solid var(--dsw-alias-border-l1,#262c37);background:var(--dsw-specific-input-major,#11141a);color:var(--dsw-alias-label-primary,#e7eaf0);font-size:12.5px;font-weight:550;cursor:pointer;text-decoration:none;white-space:nowrap}',
            '.sb-btn:hover{border-color:var(--dsw-alias-border-l2,#333b49)}',
            '.sb-btn:disabled{opacity:.55;cursor:default}',
            '.sb-primary{border-color:rgba(122,162,255,.45);background:rgba(122,162,255,.16);color:#dbe6ff}',
            '.sb-ghost{background:transparent;color:var(--dsw-alias-label-secondary,#9aa3b2)}',
            '.sb-danger{border-color:rgba(248,113,113,.45);background:rgba(248,113,113,.12);color:#fecaca}',
            '.sb-installed{border-color:rgba(74,222,128,.4);background:rgba(74,222,128,.12);color:#4ade80}',
            '.sb-skeleton{height:180px;border-radius:12px;border:1px solid var(--dsw-alias-border-l1,#262c37);background:linear-gradient(90deg,#161a21 25%,#1d222b 37%,#161a21 63%);background-size:400% 100%;animation:sb-shimmer 1.4s ease infinite}',
            '@keyframes sb-shimmer{0%{background-position:100% 0}100%{background-position:-100% 0}}',
            '.sb-empty{flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:6px;color:var(--dsw-alias-label-tertiary,#6b7484)}',
            '.sb-empty-icon{font-size:32px;opacity:.6}',
            '.sb-overlay{position:fixed;inset:0;z-index:80;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.55);backdrop-filter:blur(2px);padding:20px}',
            '.sb-modal{width:min(560px,94vw);max-height:86vh;overflow-y:auto;padding:20px 22px;border:1px solid var(--dsw-alias-border-l2,#333b49);border-radius:16px;background:var(--dsw-alias-bg-base,#0e1116);box-shadow:0 20px 60px rgba(0,0,0,.5)}',
            '.sb-detail-head{display:flex;align-items:flex-start;justify-content:space-between;gap:12px}',
            '.sb-detail-head h2{margin:6px 0 2px;font-size:19px;font-weight:680}',
            '.sb-sub{font-size:11.5px;color:var(--dsw-alias-label-tertiary,#6b7484);font-family:var(--dsw-font-family-mono,Consolas,monospace)}',
            '.sb-detail-desc{margin-top:16px;padding:14px 16px;border:1px solid var(--dsw-alias-border-l1,#262c37);border-radius:11px;background:rgba(255,255,255,.02);font-size:13px;line-height:1.75;white-space:pre-wrap;word-break:break-word;color:var(--dsw-alias-label-primary,#cfd6e2)}',
            '.sb-meta{display:flex;gap:7px;flex-wrap:wrap;margin-top:12px}',
            '.sb-pill{font-size:11px;color:var(--dsw-alias-label-secondary,#9aa3b2);border:1px solid var(--dsw-alias-border-l1,#262c37);border-radius:6px;padding:3px 8px;background:rgba(255,255,255,.03);font-family:var(--dsw-font-family-mono,Consolas,monospace)}',
            '.sb-actions{display:flex;align-items:center;gap:9px;margin-top:16px;flex-wrap:wrap}',
            '.sb-actions .sb-btn{height:36px;font-size:13px}',
            '.sb-hint{margin-top:12px;font-size:11.5px;line-height:1.6;color:var(--dsw-alias-label-tertiary,#6b7484)}',
            '.sb-settings h3{margin:0 0 8px;font-size:13px;font-weight:600;color:var(--dsw-alias-label-secondary,#9aa3b2)}',
            '.sb-source-list{display:flex;flex-direction:column;gap:8px;margin-top:14px}',
            '.sb-source-row{display:flex;align-items:center;gap:10px;padding:10px 12px;border:1px solid var(--dsw-alias-border-l1,#262c37);border-radius:10px;background:rgba(255,255,255,.02)}',
            '.sb-source-info{flex:1;min-width:0}',
            '.sb-source-info strong{display:block;font-size:12.5px}',
            '.sb-source-info span{display:block;font-size:11px;color:var(--dsw-alias-label-tertiary,#6b7484);font-family:var(--dsw-font-family-mono,Consolas,monospace);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
            '.sb-source-ops{display:flex;gap:6px;flex:none}',
            '.sb-mini-btn{height:24px;padding:0 9px;font-size:11px;border-radius:6px;border:1px solid var(--dsw-alias-border-l1,#262c37);background:transparent;color:var(--dsw-alias-label-secondary,#9aa3b2);cursor:pointer}',
            '.sb-mini-btn:hover{color:var(--dsw-alias-label-primary,#e7eaf0)}',
            '.sb-mini-btn.sb-off{color:#fbbf24;border-color:rgba(251,191,36,.4)}',
            '.sb-mini-btn.sb-danger:hover{color:#f87171;border-color:rgba(248,113,113,.5)}',
            '.sb-divider{height:1px;background:var(--dsw-alias-border-l1,#262c37);margin:18px 0}',
            '.sb-form{display:flex;flex-direction:column;gap:9px}',
            '.sb-form label{display:flex;flex-direction:column;gap:4px;font-size:11.5px;color:var(--dsw-alias-label-tertiary,#6b7484)}',
            '.sb-form input,.sb-form select{height:32px;padding:0 9px;border:1px solid var(--dsw-alias-border-l2,#333b49);border-radius:7px;background:var(--dsw-specific-input-major,#11141a);color:inherit;font-size:12.5px;outline:none}',
            '.sb-form input:focus,.sb-form select:focus{border-color:var(--dsw-alias-state-business-primary,#7aa2ff)}',
            '.sb-form-msg{font-size:11.5px}',
            '.sb-form-msg.sb-ok{color:#4ade80}',
            '.sb-form-msg.sb-err{color:#f87171}',
            '.sb-toast{position:fixed;left:50%;bottom:26px;transform:translateX(-50%);z-index:95;max-width:min(540px,90vw);padding:10px 16px;border-radius:10px;border:1px solid var(--dsw-alias-border-l2,#333b49);background:#1b212b;color:var(--dsw-alias-label-primary,#e7eaf0);font-size:12.5px;box-shadow:0 16px 40px rgba(0,0,0,.4);word-break:break-all}',
            '.sb-toast.sb-toast-ok{border-color:rgba(74,222,128,.45);color:#bbf7d0}',
            '.sb-toast.sb-toast-err{border-color:rgba(248,113,113,.5);color:#fecaca}',
            '.sb-confirm{width:min(420px,92vw)}',
            '.sb-confirm h3{margin:0 0 8px;font-size:15px}',
            '.sb-confirm p{margin:0;color:var(--dsw-alias-label-secondary,#9aa3b2);font-size:12.5px;word-break:break-all}',
            '.sb-section-title{margin:0}',
            '.sb-target-picker{width:min(560px,94vw)}',
            '.sb-target-sub{font-size:12px;color:var(--dsw-alias-label-secondary,#9aa3b2);margin-top:4px;line-height:1.6}',
            '.sb-folder-row{display:flex;gap:8px;margin-top:14px}',
            '.sb-folder-input{flex:1;min-width:0;height:34px;padding:0 10px;border:1px solid var(--dsw-alias-border-l2,#333b49);border-radius:8px;background:var(--dsw-specific-input-major,#11141a);color:inherit;font-size:12.5px;outline:none}',
            '.sb-folder-input:focus{border-color:var(--dsw-alias-state-business-primary,#7aa2ff)}',
            '.sb-folder-quick{display:flex;gap:6px;margin-top:8px}',
            '.sb-target-preview{margin-top:12px;display:flex;align-items:center;gap:6px;flex-wrap:wrap;font-size:11.5px;color:var(--dsw-alias-label-secondary,#9aa3b2)}',
            '.sb-mode-row{display:flex;flex-direction:column;gap:8px;margin-top:14px}',
            '.sb-mode{display:flex;flex-direction:column;gap:3px;padding:10px 12px;border:1px solid var(--dsw-alias-border-l1,#262c37);border-radius:10px;background:rgba(255,255,255,.02);color:inherit;cursor:pointer;text-align:left}',
            '.sb-mode:hover{border-color:var(--dsw-alias-border-l2,#333b49)}',
            '.sb-mode.sb-mode-active{border-color:var(--dsw-alias-state-business-primary,#7aa2ff);background:rgba(122,162,255,.1)}',
            '.sb-mode strong{font-size:13px;font-weight:600}',
            '.sb-mode span{font-size:11px;color:var(--dsw-alias-label-tertiary,#6b7484);font-family:var(--dsw-font-family-mono,Consolas,monospace);word-break:break-all}',
            '.sb-mode em{font-size:11px;color:var(--dsw-alias-label-secondary,#9aa3b2);font-style:normal}',
            '.sb-target-warn{margin-top:8px;padding:8px 10px;border:1px solid rgba(251,191,36,.35);background:rgba(251,191,36,.1);border-radius:8px;font-size:11.5px;line-height:1.6;color:#fde68a}',
            '.sb-target-preview code{font-family:var(--dsw-font-family-mono,Consolas,monospace);font-size:11px;background:rgba(255,255,255,.05);border:1px solid var(--dsw-alias-border-l1,#262c37);border-radius:5px;padding:2px 6px;word-break:break-all}',
            '.sb-target-state{color:var(--dsw-alias-label-tertiary,#6b7484)}',
            '.sb-target-error{margin-top:8px;font-size:11.5px;color:#f87171;word-break:break-all}'
          ].join('')
      }
    }
  })
});
