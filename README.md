# Jay Lab

Jay 的数字电源与嵌入式个人作品站。静态页面使用原生 HTML、CSS 和 JavaScript，动态与公开留言板使用 Pages Functions 和 D1。

- [GitHub 仓库](https://github.com/dengxiangjie12138/jay-lab)
- [线上站点 jay12138.pages.dev](https://jay12138.pages.dev/) · Cloudflare Pages 项目 `jay12138`
- 本地双击 `site/index.html` 即可预览静态页面。直接打开本地文件无法登录、发文或读写云端留言。

## 首次部署

在 Cloudflare 的 Workers & Pages 中选择 Create application，在 Make something new 下方点 Continue to Pages，再选 Import an existing Git repository。选择 GitHub 仓库 `dengxiangjie12138/jay-lab`，点击 Begin setup。

| 设置项 | 填写内容 |
| --- | --- |
| Project name | `jay12138` |
| Production branch | `main` |
| Framework preset | None |
| Build command | 留空 |
| Build output directory | `site` |
| Root directory | 保持默认，仓库根目录 |

确认地址后选择 Save and Deploy。Pages 发布 `site/` 中的静态文件，自动编译根目录 `functions/` 中的函数，并从 `wrangler.jsonc` 加载生产环境的数据库绑定。无需上传 ZIP。若找不到仓库，可在 [GitHub 应用设置](https://github.com/settings/installations) 里为 Cloudflare Workers and Pages 添加此仓库的访问权限。

[Cloudflare Pages 官方接入说明](https://developers.cloudflare.com/pages/get-started/git-integration/)

## 站长后台与动态

- [站长登录](https://jay12138.pages.dev/admin) 也可从页面底部进入。只有一个站长账号，无注册入口。访客看动态和留公开留言均无需登录。
- 在「动态」写正文或选图，标题可留空。每条最多 100 字标题、20,000 字正文、3 张图。图片由浏览器压缩为 JPEG，每张不超过 400 KiB，原图请自行保留。内容按纯文本显示。
- 「存为草稿」只给站长看。「发布动态」后，访客在 [动态](https://jay12138.pages.dev/feed) 刷新即可看到最新内容。编辑已发布内容时可以更新或转回草稿。删除会一并移除配图。撤回无法收回访客此前保存的副本。
- 「留言管理」可查看全部、置顶、隐藏、恢复、回复或删除。回复会带有站长标记。隐藏保留原内容，删除会连同回复一起删除。原有留言仍在 `messages` 表，附加状态保存在 `message_meta`。
- 发文、处理留言都直接更新 D1，无需推送 Git。作品集、实验笔记、波形实验室等内容仍按静态文件维护。

### 登录与重设

浏览器在 HTTPS 下使用 Web Crypto 和本站专用盐值派生登录凭证，服务端只将账号摘要、随机盐和凭证校验值写进 D1 的 `admin_owner` 表。不要分享登录请求内容或提交密码、凭证、Cookie、D1 重设语句。`site/assets/key.js` 的派生参数是公开配置，不要单独改动，否则旧密码会失效。

登录会话有效期 7 天，退出后立即失效。共用设备上请主动退出。失败次数按来源地址的摘要进行限制，15 分钟内最多尝试 8 次，登录成功清除计数。`admin_sessions` 仅存会话摘要和有效期等信息，不存原始令牌。`admin_attempts` 保存限流计数，过期记录在后续登录时清理。

忘记密码时无需重建站点。在可信的本机终端进入仓库根目录，用 Node.js 24 运行 `node tools/owner.mjs`。输入需要保留的账号、新密码和确认密码，输入时不回显。在 Cloudflare 进入 D1 → `jay-lab-guestbook` → Console，核对数据库名称，私下粘贴并执行工具给出的 SQL。执行后旧会话全部失效，动态、照片和留言不会改变。单独推送代码不会重设账号。

新环境需先绑定独立的 D1，并通过管理页用任意测试账号尝试一次登录以建立空表，再使用上面的本机工具初始化站长。禁止在测试环境使用生产账号或生产库。公开页面、管理页面与后端分别位于 `site/`、`site/admin.html` 和 `functions/api/` + `lib/`。动态正文在 `posts` 表，压缩图在 `post_photos` 表，后续大量发图时请关注 D1 容量。

## 公开留言板

导航栏「留言板」通往 [公开留言板](https://jay12138.pages.dev/contact)。任何访客都能读写，昵称未经验证，留空时显示为“匿名访客”。不要用留言板传递私人信息。每条最多 500 个 Unicode 码点，每页 10 条，置顶优先，其余按新到旧显示。点击刷新可查看新留言。

- `site/contact.html`、`site/assets/contact.css`、`site/assets/contact.js` 负责页面和交互。用户输入只以纯文本显示。
- `site/_routes.json` 仅让 `/api/messages`、`/api/admin`、`/api/posts` 和 `/api/photo` 进入函数。
- `wrangler.jsonc` 在生产环境把 `jay-lab-guestbook` 绑定为 `DB`。数据库 ID 是资源标识，不是访问凭据。预览分支不绑定生产库。迁移项目时请换用自己的数据库和正式站点地址。
- 数据库首次访问时自动创建 `messages` 表。应用存储留言编号、昵称、正文、提交时间和去重摘要。应用表不保存访客 IP。重新部署不会重置数据库。
- 基础防刷包括隐藏字段、同源校验、10 分钟相同内容去重和全站每分钟最多 12 条。留言直接公开，未设置人工预审。

### 维护与测试

日常管理使用站长后台。如需核查原始记录，在 Cloudflare 进入 Storage & databases → D1 SQLite Database → jay-lab-guestbook → Studio。Console 中可用以下只读查询查看最近 20 条。

```sql
SELECT id, name, body, datetime(createdAt / 1000, 'unixepoch') AS utc
FROM messages ORDER BY id DESC LIMIT 20;
```

本机可使用 Node.js 24 运行 `node --test --test-isolation=none tests/admin.test.mjs tests/messages.test.mjs tests/posts.test.mjs`，测试只使用内存数据库。需要联调网页时，在仓库根目录运行 `npx wrangler pages dev site --d1 DB`，使用终端显示的本地网址。不要为测试绑定远程生产库。

[Pages 数据库绑定说明](https://developers.cloudflare.com/pages/functions/bindings/#d1-databases) · [Pages 路由规则](https://developers.cloudflare.com/pages/functions/routing/)

## 编辑内容

| 文件 | 对应内容 |
| --- | --- |
| `site/index.html` | 首页、作品分类、实验笔记、个人简介 |
| `site/power.html` | 非隔离 DC/DC 项目 |
| `site/firmware.html` | 数字电源控制 |
| `site/slim.html` | 超薄户外电源概念 |
| `site/404.html` | 访问不存在的地址时显示的页面 |
| `site/assets/style.css` | 导航、布局、字体、配色和手机样式 |
| `site/assets/site.js` | 移动端菜单、作品筛选和笔记里的演示链接 |
| `site/assets/scope.js`、`scope.css` | 理想交错 PWM 波形演示与样式 |
| `site/assets/*.webp` | 工作台背景和项目配图 |

新增作品时，复制一个详情页并更新标题、描述、正文和图片。在首页的 `.collection` 中复制一个 `.project`，链接到新页面。分类筛选根据 `.project-cat` 的文字匹配按钮。如有新分类，同步在 `.filters` 中增加同名按钮。详情页底部的“下一件作品”也要指向正确的页面。

## 日常更新

本地预览并检查手机端排版后，在仓库根目录执行以下命令。

```sh
git status
git add -- site functions lib tools tests wrangler.jsonc README.md
git diff --cached --stat
git commit -m "更新个人作品"
git push origin main
```

开启自动部署后，可以在 Pages 的 Deployments 中按提交编号核对部署结果。网站是公开的，只提交可以公开的内容。站内工程配图为 AI 生成示意。
