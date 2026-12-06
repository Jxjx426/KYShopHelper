# 店铺操作与维护

[中文首页](../README.zh-CN.md) · [English](../README.md)

[公开演示版](https://kyshophelper-demo.netlify.app/?lang=zh)使用浏览器内的样本订单，可以重置。请勿分享正式店员账号。

## 更新评委演示站

运行 `npm ci` 后，用 `node scripts/stage-demo.cjs <仓库外的新目录>` 准备独立部署。进入该目录运行 `npm ci --ignore-scripts` 和 `netlify deploy --site kyshophelper-demo --no-build`。核对预览后加 `--prod` 发布。只发布公开页面和演示识别函数，不复制正式站配置。

本机 OCR 使用 Tesseract.js 和中英文字库，无需密钥。若要启用 Gemini，请用独立且未启用计费的 Google 项目，只在演示站服务端设置密钥 `DEMO_GEMINI_API_KEY` 和 `DEMO_GEMINI_FREE_TIER_CONFIRMED=true` 后重新部署。接口只在 Netlify Blobs 保存限额标记，不保存图片和识别结果。全站每分钟最多 3 次，每天 20 次，每个来源每天 6 次，按美国太平洋时间换日。

安装 Chrome 和 Playwright 后，运行 `node scripts/verify-demo.cjs https://kyshophelper-demo.netlify.app/`，用全新浏览器会话检查免登录访问、配货、差异提醒、送货单及重置。运行 `node scripts/capture-delivery.cjs` 可用模拟订单重新生成首页截图和样单。

以下命令在仓库根目录执行。演示和测试请使用独立目录，避免修改正式店铺。

## 本机试用

### 正式账本与本机试单

配置正式数据库后，这台电脑可以有两个独立入口。日常营业请打开 [正式账本](http://127.0.0.1:4174/)，使用 ShopHelper 1.0 的店员或店主账号登录。确认订单、修改目录或配货会直接写入旧店 Supabase 的 `shop_private` 表。两版共享同一份记录。已有订单需要明确确认追加，已经开始配货或定稿的订单不能追加。两版沿用同一个正式单号序列。截图原件仍保存在录单浏览器，正式库保存核对后的文字和来源行号。

[本机试单](http://127.0.0.1:4173/) 保留原来的浏览器资料和 SQLite 订单。两个入口有各自的草稿与订单。以下本机备份命令只备份本机试单，正式账本沿用旧店备份。

在另一台电脑启用时，用 Node.js 24 执行 `npm ci`，在私有 `.env.local` 配置同一项目的 `DATABASE_URL`、`SUPABASE_URL`、`SHOP_DB_CA_FILE=assets/supabase-ca.crt` 和 `KYSHOP_LIVE_PORT=4174`，然后运行 `npm start`。核对证书与项目匹配。正式入口仅绑定本机回环地址，使用旧版账号权限，和下方独立的本地团队模式互斥。部署到公网需要另行配置 HTTPS。正式读写适配以赛前 ShopHelper d62d3ed 的表结构、登录、权限、价格、审核和事务规则为依据。

使用 Node.js 24，首次在项目文件夹运行 `npm ci` 安装依赖，随后运行 `npm start`，打开 <http://127.0.0.1:4173>。双击 `index.html` 可预览界面。本机服务提供截图、店铺设置和带目录的接单。

点「接新单」，选餐馆并粘贴收到的订单消息。按原文行号核对商品、数量和单位，排除无需配货的行，再点「确认订单」。也可以切换到「手动填写」逐项录入。回到单簿，点餐馆右侧的「去配货」逐项勾货。文字单的配货页可展开「原消息」查看。底部的「全店配货」列出同一天各家餐馆的货。右上角可换送货日期。

打开单簿时，浏览器会把已有订单按原编号同步到服务端的 `.private/orders.sqlite`。旧单需要在原设备、原浏览器和原网址打开一次才能同步。已勾选的旧单可以填写实供数量和价格。「历史订单」按送货日期查找。截图原件和未确认草稿仍在录单设备的浏览器里。

### 配货与送货单

按餐馆或「全店配货」进入货区。拿到货先勾选，称重后再填实供数量和价格。勾选只代表已拿货。实供与订购相差达到 20%（包括正负 20%）需要再次确认，旧店更严格的重量提醒也会保留。公斤与克会先换算，件数与重量无法直接比较。按公斤计价的商品也可填克。缺货项计零，误操作可撤销。每行金额按实供换算后四舍五入到分，再合计。同一天同一家餐馆的多张本机订单会一起显示。

当天的单可直接点餐馆旁的「PDF」。跨日时打开「送货单」，选餐馆、勾日期，再选中文或英文。多天按日期从早到晚合成一份 PDF，每天另起一页，保留各自金额。点预览页可放大，核对后可下载或打印。支持文件分享的手机浏览器还会显示「分享」，可在系统菜单选择 WhatsApp 和收件人。其他设备可下载后作为文件发送。

正式账本未定稿的单会标「草稿」。英文版优先使用商品英文名，缺少英文名时保留原名。已定稿的单沿用原件语言和编号。若原件存放在 Supabase Storage，服务端需配置旧店的 `SUPABASE_SERVICE_ROLE_KEY` 和对应的 `SUPABASE_STORAGE_BUCKET`（默认 `shop-private`）。请勿将密钥放入浏览器或提交到仓库。

有定稿权限的账号可打开正式账本的单日草稿，在 PDF 预览里点「定稿」。逐项核对后确认，系统会分配单号、保存原件并锁定订单。多日合订前请分别定稿。本机试单不会分配正式单号。

### Netlify 正式站

发布目录为 `dist`，只复制公开页面和 PDF 查看器。函数使用与本机正式入口相同的数据库与登录权限。按 `netlify.toml` 构建，配置上文的数据库、证书和存储变量，以及下方 Gemini 变量。无需上传本机试单、签名密钥或备份。部署后请使用独立店员账号登录，配货页面前台约每两秒同步一次。请留意托管请求用量。

本项目部署时采用单次发布的运行时变量。每次重新部署都需要再次配置。Netlify CLI 的 `--secret-env` 用于数据库连接、Storage 服务端密钥和 Gemini 密钥，`--env` 用于服务地址、存储桶、证书相对路径、模型和额度设置。值从本机私有配置安全传入，避免写入代码、终端历史、构建日志或公开网页。仅上传公开目录及函数包。

正式账本的 AI 识别会在首次请求时建立私有表 `shop_private.ky2_scan_attempts`，在多个函数实例间共享缓存、重试状态和额度记录。新版计算额度时计入旧版调用，旧版不会反向计入新版调用。两版同时使用时请留意总额度。

### 本机局域网试用

默认服务只接受本机连接。多设备模式需要各台设备都信任的 HTTPS 证书和可访问的主机名。在私有目录放入 `cert.pem`、`key.pem` 和 `team.json`。账号文件以用户名为键，每个值含 `role` 和 `password`。至少一个账号角色为 `owner`，其余可用 `staff`，每人单独设置至少 12 个字符的密码。仅在准备好共享时，在本机 `.env.local` 设置 `KYSHOP_TEAM=https://你的主机名:4173` 并重启。该模式在局域网接口监听，各设备打开同一 HTTPS 地址并登录。店员可接单、查看订单和价格、配货及打印，店主另可修改目录。浏览器每两秒检查进度，同一行有冲突时需刷新核对。

### 备份与恢复

先在各录单浏览器打开单簿完成同步，暂停录单和修改设置。以下命令在项目目录运行，每次使用新的目标目录。

```powershell
node backup.cjs backup .private .private/backup-20261204
node backup.cjs restore .private/backup-20261204 .private/restored-20261204
```

备份包含商品目录与服务端订单、价格和配货状态。恢复后可通过 `KYSHOP_DATA_DIR` 指向恢复目录，重启服务并用新的浏览器配置核对。原图、浏览器草稿、识别缓存、账号与证书各自保存在原位置。团队模式启用前需另行配置账号与证书。

### 截图和文字识别

在「接新单」选「截图」，选餐馆并上传静态 PNG、JPG 或 WebP，最多 5 MiB。可以裁剪表格、遮盖私人信息，并在发送前查看处理后的范围。核对时可展开原图，修改数量或单位、排除空行，也可以手动补行。确认入单后，从配货单展开「原始截图」仍可对照。草稿和原图保存在本机浏览器。

文字单先按本地规则整理。仍有疑问时，点「识别待核对行」，同意后才把相应原文行发给 Gemini。截图发送处理后的图。遇到断线、限额或识别结果不完整，可保留已核对的行，继续手填。核对并确认后才会建立配货单。

要使用 Gemini，请先为这家店的 Google 项目创建 API key。[Google AI Studio 密钥页](https://aistudio.google.com/apikey)

在项目目录的 `.env.local` 中，把 key 填在 `GEMINI_API_KEY=` 后面。确认这个 Google 项目未启用计费后，再把 `GEMINI_FREE_TIER_CONFIRMED` 从 `false` 改为 `true`。保存文件并重启本机服务。新电脑可用以下两行创建该文件。

```dotenv
GEMINI_API_KEY=
GEMINI_FREE_TIER_CONFIRMED=false
```

`npm start` 和 `node serve.cjs` 都会读取此文件，已有的环境变量优先。Git 会忽略 `.env.local`。缺少 key 时仍可用本地文字规则或对照图片手动核单。

模型沿用旧版的 `gemini-3.1-flash-lite`。本机试单服务将识别缓存、请求记录和配额冷却保存在 `.private/recognition.sqlite`。本机默认每分钟最多 3 次、每天最多 20 次，按旧版的太平洋时区计算。

右上角的「EN / 中文」可随时切换界面语言，浏览器会记住选择。演示时可直接打开 [English order book](http://127.0.0.1:4173/?lang=en)。英文界面优先显示目录中已填写的英文品名；餐馆和货区沿用店里的名称。订单原文、识别请求、价格和保存的单位独立于界面语言。

### 店铺资料

右上角进入「设置」。在「商品」展开货区，或直接搜索中英文品名和别名。点商品行可修改货区、单位和默认价。在「餐馆」维护名称和别名，在「货区」调整分区和排序。「餐馆专价」按餐馆展开，点商品行可修改该计价单位的专价。手动接单选好商品和单位后会显示适用价格，保存时保留当时的价格。

本机目录保存在 `.private/catalog.json`。用旧版店主导出的完整 Stage 3 业务备份，运行 `node import-legacy.cjs "<备份文件路径>"` 即可导入目录。备份原件保存在 `.private/backups/`，带有旧订单、图片和送货单。纸本版当前直接使用其中的餐馆、货区、商品、单位和价格。目录和备份仅供本机使用，Git 忽略整个 `.private/`。新电脑需要单独迁移这份私有资料。

## 代码来源

文字解析、识别请求、审核规则和图片缩放适配自 [ShopHelper 原型 d62d3ed](https://github.com/Jxjx426/shopHelper/tree/d62d3edcb25d0214838a8e5b36cab1e3d51cb85c)。相关实现见原型的 [订单解析](https://github.com/Jxjx426/shopHelper/blob/d62d3edcb25d0214838a8e5b36cab1e3d51cb85c/src/lib/extraction.ts)、[识别请求](https://github.com/Jxjx426/shopHelper/blob/d62d3edcb25d0214838a8e5b36cab1e3d51cb85c/src/lib/gemini.server.ts) 和 [导入服务](https://github.com/Jxjx426/shopHelper/blob/d62d3edcb25d0214838a8e5b36cab1e3d51cb85c/src/lib/imports.server.ts)。PDF 字体及许可见 [字体说明](../assets/pdf-fonts/README.md)。

赛前原型也提供了店铺流程、数据库结构、计价与单据规范。比赛开发周内，我制作了纸本风格的双语界面，接通原有账本，增加实供差异检查，并用四个独立浏览器会话验证协作流程。具体改动见[提交记录](https://github.com/Jxjx426/KYShopHelper/commits/main/)。开发与测试使用 OpenAI Codex 协助，订单识别可选用 Google Gemini。

## 验证

安装 Chrome 并确保 Node 能加载 Playwright 后，运行 `node scripts/verify-dates.cjs` 检查日期选择和跨月合订。加上 `--screenshots` 可用模拟订单重新生成首页三张手机截图。运行 `node scripts/capture-delivery.cjs` 可在本机用虚构订单重新生成中英文送货单预览截图与 PDF 样本，并逐字节核对下载文件。

运行 `npm test` 执行 `tests/` 下的自动测试，覆盖订单审核、配货、定价、PDF、权限和备份恢复。真实手写订单的识别效果需用脱敏样本另行验证。

多设备和云端验证脚本需要独立测试数据库，依赖及配置见各脚本开头。先运行 `node scripts/build-site.cjs` 生成发布目录，再用 `node scripts/verify-four-clients.cjs` 检查多端同步、冲突、权限与定稿。用 `node scripts/verify-four-clients.cjs --netlify` 在本机模拟两个函数实例，用 `node scripts/verify-cloud-scans.cjs` 检查跨实例识别。
