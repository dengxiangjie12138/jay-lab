# Jay Lab

Jay 的数字电源与嵌入式个人作品站。使用原生 HTML、CSS 和 JavaScript，无需构建或安装依赖。

- [GitHub 仓库](https://github.com/dengxiangjie12138/jay-lab)
- Cloudflare Pages 项目名拟用 `jay12138`。以首次部署分配的实际地址为准。
- 本地双击 `site/index.html` 即可预览。图片和脚本随站点一起发布。

## 首次部署

在 Cloudflare 的 Workers & Pages 中选择 Create application，页面底部进入 Pages，再选 Import an existing Git repository。选择 GitHub 仓库 `dengxiangjie12138/jay-lab`，点击 Begin setup。

| 设置项 | 填写内容 |
| --- | --- |
| Project name | `jay12138` |
| Production branch | `main` |
| Framework preset | None |
| Build command | 留空 |
| Build output directory | `site` |
| Root directory | 保持默认，仓库根目录 |

确认地址后选择 Save and Deploy。Pages 只发布 `site/` 里的内容。项目使用 Pages 的 Git 集成，不需要配置 Wrangler 或上传 ZIP。若找不到仓库，可在 [GitHub 应用设置](https://github.com/settings/installations) 里为 Cloudflare Workers and Pages 添加此仓库的访问权限。

[Cloudflare Pages 官方接入说明](https://developers.cloudflare.com/pages/get-started/git-integration/)

## 日常更新

本地预览并检查手机端排版后，在仓库根目录执行以下命令。

```sh
git status
git add -- site
git diff --cached --stat
git commit -m "更新个人作品"
git push origin main
```

开启自动部署后，可以在 Pages 的 Deployments 中按提交编号核对部署结果。网站是公开的，只提交可以公开的内容。站内工程配图为 AI 生成示意。
