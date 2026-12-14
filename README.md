# dsh-my-system-prompt

给 DeepSeek Harness（dsh）用的**项目级系统提示词**插件：从会话所在项目的根目录读取
`SYSTEM.md` / `SYSTEM.append.md`，替换或扩展该会话的系统提示词。

一个插件、两种模式：

| 文件（项目根或 `.dsh/` 下） | 行为 |
|---|---|
| `.dsh/SYSTEM.md`，其次 `SYSTEM.md` | **替换**：整段系统提示词换成该文件内容（预设自带的 persona、工具指引不再发送，工具目录本身不受影响） |
| `.dsh/SYSTEM.append.md`，其次 `SYSTEM.append.md` | **追加**：保留原有系统提示词，在末尾追加一段 |

两个文件同时存在时，替换优先，追加内容接在替换内容之后（空行分隔）。两个都不存在时，
组装的系统提示词原样通过，预设继续负责它。

## 安装

### 本地目录（开发/自用）

在 **插件** 页用「添加插件」选择本仓库目录，或：

```sh
pnpm add file:/absolute/path/to/dsh-my-system-prompt
```

然后把它加入 profile 的 `dsh.profile.bundles`。用 `plugin_manager` 的 `install_bundle`
（`target` 填本目录的绝对路径）会同时完成这两步。

### npm

```sh
pnpm add dsh-my-system-prompt
```

版本要求：`engines.dsh: ^0.3.0-rc.1`。dsh 0.2.x 请改用
`@someok/dsh-project-system-prompt`。

## 使用

在项目根目录（会话工作目录向上最近的含 `.git` 的目录，找不到就是工作目录本身）放一个文件即可：

```markdown
<!-- .dsh/SYSTEM.append.md -->
这个仓库是 monorepo：
- 包位于 packages/*，每个包有自己的测试命令。
- 改完代码先跑 `pnpm -r --filter <package> test`。

当前模型是 {{model}}，工作目录 {{cwd}}。
```

文件在**每个模型步**重新读取：编辑后下一步生效，删除后下一步恢复预设提示词，不需要重启或新建会话。

### 变量

`{{model}}`、`{{cwd}}`、`{{provider}}` 等由 harness 注册的变量会被替换。规则是**宽松**的：
未知变量名、`{{ 带空格 }}`、`{{a.b}}` 这类写法一律原样保留，绝不会让一次请求失败。
`\{{` 渲染为字面量 `{{`。替换后的值不会被再次扫描。

### Frontmatter

文件可以用 frontmatter 关掉插值（适合写模板或文档）：

```markdown
---
interpolate: false
---
这里写 `{{model}}` 会被原样保留。
```

只有当首行是 `---`、能找到结束的 `---`、且块内每一行都是本插件认识的 `key: value` 时，
该块才会被识别并移除；其它情况（例如 Markdown 分隔线、别的工具的 frontmatter）整块原样留在
提示词里，不会被吞掉。目前认识的键只有 `interpolate`（`true/false/yes/no/on/off/1/0`）。

## 配置

全部可选，写在该插件的行 `config` 里：

```yaml
- id: my-system-prompt
  config:
    overrideFiles: ['.dsh/SYSTEM.md', 'SYSTEM.md']
    appendFiles: ['.dsh/SYSTEM.append.md', 'SYSTEM.append.md']
    rootMarkers: ['.git']
    maxBytes: 1048576
    interpolate: true
    overrideSection: 'project:system'
    appendSection: 'project:system-append'
    overrideOrder: 0
    appendOrder: 9500
```

| 字段 | 默认值 | 说明 |
|---|---|---|
| `overrideFiles` | `['.dsh/SYSTEM.md', 'SYSTEM.md']` | 替换型候选文件，按顺序取第一个可用项 |
| `appendFiles` | `['.dsh/SYSTEM.append.md', 'SYSTEM.append.md']` | 追加型候选文件 |
| `rootMarkers` | `['.git']` | 判定项目根的标记，可用 `['.git', '.hg']` 等 |
| `maxBytes` | `1048576` | 单个文件读取上限，超出部分截断并标注 |
| `interpolate` | `true` | 未写 frontmatter 时的变量插值默认值 |
| `overrideSection` | `project:system` | 替换段的 section 名 |
| `appendSection` | `project:system-append` | 追加段的 section 名 |
| `overrideOrder` | `0` | 替换段排序（与 persona 前缀同位） |
| `appendOrder` | `9500` | 追加段排序：在工具指引之后、persona 后缀（10200）之前 |

配置值非法时插件**激活失败并报出字段名**，不会静默忽略。

## 已知限制

- **预设的 `complete` persona 会盖掉替换模式。** harness 在组装瀑布之后应用
  `complete: true` 的 section（`chat`、`minimal` 预设的 persona 就是这种），所以这些预设下
  `SYSTEM.md` 的替换不会生效。插件会为该会话打一条 warn 日志，追加模式不受影响。
- **只按项目生效**，没有按会话或按子目录的覆盖。
- 替换模式会丢掉预设自带的工具使用指引（工具本身仍在），模型可能因此用得没那么规范；
  多数场景用追加模式即可。
- 项目根发现只看 `rootMarkers`，不支持 `.git` 之外的 VCS 嵌套布局；符号链接按解析后的
  真实路径处理。
- 每个模型步都会读盘（文件很小，未做缓存），编辑即时生效的代价就是这点 I/O。

## 致谢

设计上受 [`@someok/dsh-project-system-prompt`](https://www.npmjs.com/package/@someok/dsh-project-system-prompt) 启发。

## 开发

```sh
node --test        # 21 个用例，纯 Node，无依赖
```

目录：

```
index.js          # 插件入口（name / apply）
lib/config.js     # 配置校验与默认值
lib/files.js      # 项目根发现、限长读取、frontmatter、变量展开
lib/hook.js       # system-prompt/assemble 监听器
cordis.patch.yml  # bundle 行声明
```

发布前检查：

```sh
npm pack --dry-run   # 确认 files 列表
```

## License

MIT
