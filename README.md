# Jay Lab

Jay 的数字电源与嵌入式个人作品站。静态页面使用原生 HTML、CSS 和 JavaScript，公开留言板使用 Pages Functions 和 D1。

- [GitHub 仓库](https://github.com/dengxiangjie12138/jay-lab)
- [线上站点 jay12138.pages.dev](https://jay12138.pages.dev/) · Cloudflare Pages 项目 `jay12138`
- 本地双击 `site/index.html` 即可预览静态页面。直接打开本地文件无法读写云端留言。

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

## 公开留言板

导航栏「联系我」通往 [公开留言板](https://jay12138.pages.dev/contact)。任何访客都能读写，昵称未经验证，留空时显示为“匿名访客”。不要用留言板传递私人信息。每条最多 500 个 Unicode 码点，每页 10 条，按新到旧显示。点击刷新可查看新留言。

- `site/contact.html`、`site/assets/contact.css`、`site/assets/contact.js` 负责页面和交互。用户输入只以纯文本显示。
- `site/_routes.json` 只让 `/api/messages` 进入函数。对应后端文件是仓库根目录的 `functions/api/messages.js`。
- `wrangler.jsonc` 在生产环境把 `jay-lab-guestbook` 绑定为 `DB`。数据库 ID 是资源标识，不是访问凭据。预览分支不绑定生产库。迁移项目时请换用自己的数据库和正式站点地址。
- 数据库首次访问时自动创建 `messages` 表。应用存储留言编号、昵称、正文、提交时间和去重摘要。应用表不保存访客 IP。重新部署不会重置数据库。
- 基础防刷包括隐藏字段、同源校验、10 分钟相同内容去重和全站每分钟最多 12 条。留言直接公开，未设置人工预审。

### 维护与测试

在 Cloudflare 进入 Storage & databases → D1 SQLite Database → jay-lab-guestbook → Studio，在 `messages` 表中按 `id` 核对留言后可处理垃圾内容。网站没有暴露公开的删除接口。Console 中可用以下只读查询查看最近 20 条。

```sql
SELECT id, name, body, datetime(createdAt / 1000, 'unixepoch') AS utc
FROM messages ORDER BY id DESC LIMIT 20;
```

本机可使用 Node.js 24 运行 `node --test tests/messages.test.mjs`，测试只使用内存数据库。需要联调网页时，在仓库根目录运行 `npx wrangler pages dev site --d1 DB`，使用终端显示的本地网址。不要为测试绑定远程生产库。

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
git add -- site functions tests wrangler.jsonc README.md
git diff --cached --stat
git commit -m "更新个人作品"
git push origin main
```

开启自动部署后，可以在 Pages 的 Deployments 中按提交编号核对部署结果。网站是公开的，只提交可以公开的内容。站内工程配图为 AI 生成示意。
