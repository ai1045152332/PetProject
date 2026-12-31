---
name: city-grid-run-release
description: 「城格跑」微信小程序的多人协作预览与体验版发布入口。当团队成员说「预览城格跑」「打开城格跑小程序」「发布/更新体验版」「拿体验版二维码」「把城格跑跑起来」「城格跑发版前检查」时使用。覆盖从 Git 同步源码、静态校验、WorkBuddy 应用卡预览、绑定已有小程序（wx6382f5355b8ef851）到发布体验版与取码的完整流程，以及权限、认证备案与后端前置条件排查。
agent_created: true
---

# 城格跑 · 预览与体验版发布

本 Skill 面向已获微信公众平台「开发者」权限的团队成员，让每个人在自己的 WorkBuddy 里都能独立完成**代码同步 → 静态校验 → 预览 → 发布体验版 → 取码**。

## 项目坐标

| 项 | 值 |
| --- | --- |
| 工程目录（仓库内相对路径） | `miniapps/city-grid-run` |
| 微信 AppID | `wx6382f5355b8ef851`（已写在 `project.config.json`） |
| 代码仓库 | `git@github.com:ai1045152332/PetProject.git` |
| 管理员账号下的应用卡标识 | `wbapp_W0tBCiU0bW5ytuW2J0fVqq`（名称「城格跑」） |
| 技术形态 | **微信小程序**（`app.js` / `app.json`），不是小游戏 |

**两条重要边界：**
1. WorkBuddy 应用卡绑定的是**各自本机的工程目录**，不会共享文件。多人代码同步一律走 Git，不要把本机路径发给别人让他直接打开。
2. 本工程是小程序，**不要**使用 `minigame-dev-helper` 的 `preview start` / `release upload` / `device preview`（那是 `game.js`+`game.json` 小游戏专用，对这个工程无效）。

## 当前 AppID（`wx6382f5355b8ef851`）用在哪里

**唯一真源是 `miniapps/city-grid-run/project.config.json` 第 16 行的 `appid`。** 全仓库搜索该 AppID，实际引用如下：

| 位置 | 文件 / 系统 | 作用 | 是否参与运行/发布 |
| --- | --- | --- | --- |
| 工程配置 | `miniapps/city-grid-run/project.config.json:16` | 微信开发者工具导入与编译、上传开发版、真机预览的账号标识；WorkBuddy 绑定小程序后也会以此为准写回 | ✅ 核心 |
| 校验脚本 | `docs/city-grid-run-release/scripts/check.sh` | 读取 `project.config.json` 的 `appid`，检查非空且不为 `touristappid`；**不校验是否等于 `wx6382f5355b8ef851`**，误改成其他真实 AppID 时仍会通过，需人工核对 | ✅ 校验 |
| 本 Skill | `docs/city-grid-run-release/SKILL.md`（description、项目坐标表、绑定步骤共 3 处） | 记录与绑定指引 | 📄 文档 |
| 本地备份 | `.workbuddy/backup/project.config.json:25` | 历史备份副本 | ❌ 不参与 |
| 项目日志 | `.workbuddy/memory/2026-12-26.md` | 工作记录 | ❌ 不参与 |

**仓库之外还需要用到同一个 AppID 的地方：**

1. **微信公众平台 `mp.weixin.qq.com`**：成员管理、微信认证与小程序备案、地理位置接口权限、用户隐私保护指引、request 合法域名 `https://aiping.fun` 都挂在 `wx6382f5355b8ef851` 这个账号下。
2. **WorkBuddy 预览面板「分享 / Share」→ 绑定已有小程序**：扫码绑定的是 `wx6382f5355b8ef851`。注意与 WorkBuddy 应用卡标识 `wbapp_W0tBCiU0bW5ytuW2J0fVqq` 区分——后者只是 WorkBuddy 的本地应用 locator，不是微信 AppID。
3. **PetServer 后端环境变量 `PETSERVER_CITY_GRID_APP_ID`**（`PetServer/cmd/server/deps.go:196`），与 `PETSERVER_CITY_GRID_APP_SECRET` 一起注入 `CityGridService`；在 `PetServer/internal/service/city_grid_service.go:69` 请求 `https://api.weixin.qq.com/sns/jscode2session` 时用 `appid + secret + js_code` 换取 openid / session_key。当前线上环境变量已按新 AppID 配置，Secret 只保存在服务器 `/opt/petserver/petserver.env`。
4. **微信开发者工具**：若用它打开工程，会读取 `project.config.json` 的 `appid`；登录的微信需是该小程序的成员/开发者。

小程序端 `utils/api.js` 只把 `wx.login()` 拿到的 `code` 发给 `/api/city-grid/login`，**源码里不直接出现 AppID**，AppID 由后端持有。

> 若要更换 AppID，必须同步改 3 处：`project.config.json`、PetServer 的 `PETSERVER_CITY_GRID_APP_ID`（及对应 SECRET）、WorkBuddy 分享面板的绑定；否则前端编译的账号与后端换 openid 的账号不一致，登录会失败。

## 如何启用

把整个 `docs/city-grid-run-release/` 目录复制到自己机器的 `~/.workbuddy/skills/city-grid-run-release/`（重启 WorkBuddy 或刷新技能列表），之后直接说「预览城格跑」/「发布城格跑体验版」即可自动触发；也可以不安装，直接在对话里引用 `docs/city-grid-run-release/SKILL.md` 让 WorkBuddy 按它执行。

## 第 0 步：先确认三件事

- 本机是否能 `git clone` 仓库（没有权限找管理员加仓库协作者）；
- 自己在微信公众平台 `mp.weixin.qq.com` 的角色：**开发者**还是**运营者/管理员**（决定能否独立绑定与发布体验版，见「权限排查」）；
- 本次目标是「本地预览」还是「发体验版给手机扫码」。

## 第 1 步：同步源码

```bash
git clone git@github.com:ai1045152332/PetProject.git
cd PetProject/miniapps/city-grid-run
git pull --ff-only
```

已有仓库时直接 `git pull --ff-only`。有本地未提交改动先stash/提交，不要强行覆盖。

## 第 2 步：发版前静态校验（必跑）

```bash
bash docs/city-grid-run-release/scripts/check.sh
```

脚本会检查：全部 JSON 可解析、`app.json` 声明的每个页面 js/wxml/wxss/json 四件套齐全、WXSS 大括号平衡、WXML 标签闭合、全部 JS 通过 `node --check`、`appid` 不是空或 `touristappid`。

出现任何 `FAIL` 先修复再往下走；预览能打开不代表原生编译一定通过。

## 第 3 步：WorkBuddy 内注册并预览

1. 加载 `mini-program-development` skill，按其流程调用 `workbuddy_sites_deploy`：
   - `directory`：本机 `.../PetProject/miniapps/city-grid-run` 的**绝对路径**；
   - `appName`：`城格跑`；
   - `domainPrefix`：`city-territory-run`（若提示占用可换一个）；
   - `appId`：若自己的账号能访问团队共享应用卡则传 `wbapp_W0tBCiU0bW5ytuW2J0fVqq`；否则**不传 `appId`**，新建一张属于自己的应用卡，不要复用别人账号下的 locator。
2. 用 `present_files` 打开返回的 `genieFilePath`（`.genie` 文件），右侧预览面板出现地图页即成功。
3. 不要对小程序源文件逐张调用 `present_files`，只交付 `.genie` 应用卡。

> 此时 `deployed: false`：这只是**应用注册与本地预览**，还不是微信体验版，别人扫不到。

## 第 4 步：绑定已有小程序并发布体验版

1. 在预览面板右上角点「分享 / Share」打开分享面板（分享图标在刷新和「…」左边）。
2. 选择「**绑定已有小程序**」，用微信扫码授权绑定 `wx6382f5355b8ef851`。
3. 在面板的「**体验版**」那一行点「发布」。
4. 发布成功后该行显示「已发布」；鼠标悬停行最右侧的二维码图标，可「复制」或「下载」小程序码，手机微信扫码即可打开体验版。
5. 也可在「设置 > 数据管理 > 应用」里下载已发布小程序的小程序码（未发布的应用没有此入口）。预览面板里的模拟手机**不是**扫码入口。

**改完代码如何更新体验版**：代码不会自动同步。先 `git pull --ff-only` → 跑第 2 步校验 → 在分享面板点「更新」重新发布（或重新打开应用卡触发重新编译）→ 重新取二维码。

发布体验版时更新 `utils/config.js` 的 `APP_BUILD_VERSION`。「我的」页面会显示该版本号，正式版优先显示微信提供的版本号。

**更换绑定**：分享面板点「解绑」后重新绑定。

## 权限与受限排查

| 现象 | 原因 | 处理 |
| --- | --- | --- |
| 分享面板绑定/发布提示无权限 | 当前微信账号只有「开发者」角色，绑定小程序与发布版本属于「开发管理」权限，需要**运营者或管理员** | 请管理员/运营者扫码完成一次绑定或点「发布」；也可由开发者在微信开发者工具上传开发版，管理员在 mp 后台「管理 → 版本管理」将其设为体验版 |
| 「由于小程序违规，分享功能暂时无法使用」 | 账号未完成微信认证/备案，微信对分享能力的账号级限制，**与代码无关** | 管理员在 `mp.weixin.qq.com` 完成微信认证与小程序备案后自动解除 |
| 扫码打开体验版提示无权限 | 体验者未在名单中 | 管理员在「管理 → 成员管理 → 体验成员」添加其微信号；项目成员/开发者通常可直接打开体验版 |
| 真机点「确认授权并登录」报「城格跑服务暂不可用」 | 后端 `https://aiping.fun/api/city-grid/*` 返回 503：PetServer 未部署带 `CityGridService` 的版本，或缺 `PETSERVER_CITY_GRID_APP_ID/SECRET`；小程序后台也未把 `https://aiping.fun` 加入 request 合法域名 | 找管理员部署后端并配置环境变量、补合法域名。测试模式免登录、走本地存储，可先行体验，不依赖后端 |
| 原生 `<map>` 不显示 | 手机预览需要腾讯位置服务 `TMAP_SUBKEY` 与地理位置接口权限 | 检查 `utils/config.js` 的 `TMAP_SUBKEY`、mp 后台「开发管理 → 接口设置」的地理位置权限及「用户隐私保护指引」中的位置信息声明；无原生地图能力时工程会自动降级为视图格子 |

## 红线

- **不要提交审核或发布正式版**，除非管理员/运营者明确要求；本 Skill 只负责体验版。
- **不要改 `project.config.json` 的 `appid`**，不要改成 `touristappid` 或空值。
- 密钥类配置（如 `TMAP_SUBKEY` 及后端密钥）**不要提交到公开仓库**。
- 项目删除策略为**伪删除（软删除）**，新增删除逻辑时保留数据、仅置 `deleted` 标记，不物理删除。
- 后端与小程序备案/认证属于账号侧前置条件，修复不了时如实报告，不要声称体验版已可用。

## 可选：用微信开发者工具做真机调试

若需要在 IDE 里编译、模拟器预览或真机调试，加载 `mini-program-development` skill 并按其「微信开发者工具与真机调试」分支执行：IDE 打开的是应用卡对应的那个工程目录，且需在 IDE「设置 → 安全设置」中开启服务端口。IDE 是应用卡之外的补充通道，不替代应用卡。
