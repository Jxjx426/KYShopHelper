<p align="center"><img src="docs/images/mark.svg" width="94" height="94" alt="鲜配助手纸本单簿"></p>
<h1 align="center">鲜配助手 · ShopHelper</h1>
<p align="center"><strong>给爸妈在马来西亚经营的鲜货店做的一本中英双语送货单簿。</strong></p>
<p align="center"><a href="https://kyshophelper.netlify.app/?lang=zh">打开店铺</a> · <a href="#本机体验">本机体验</a> · <a href="#系统架构">系统架构</a> · <a href="README.md">English</a></p>

## 为什么做这个项目

有一天我到店里帮忙，爸爸把配货清单用 WhatsApp 发给我。清单没有按货架位置排列，我又不熟悉店里的摆放，只好来回跑。等菜拿齐了，还要逐样称重、抄单、算钱。

现在一家人可以看同一张**按货区排列**的清单。拿到菜的人先打勾，负责称重的人接着填实供，最后开单的人就知道每家餐馆该付多少钱。

<table>
<tr><th>按日期查订单</th><th>拿货与称重</th><th>整理送货单</th></tr>
<tr>
<td><img src="docs/images/orders-zh.png" width="255" alt="按餐馆显示订单的手机画面"></td>
<td><img src="docs/images/picking-zh.png" width="255" alt="拿货勾选与实供数量分开记录"></td>
<td><img src="docs/images/notes-zh.png" width="255" alt="在日历上勾选三天合订送货单"></td>
</tr>
</table>

*截图使用演示资料。正式店铺需要店员账号，操作会写入真实账本。*

## 本机体验

使用一份刚下载的项目代码，安装 **Node.js 24** 后运行以下命令。本机演示无需店员账号、数据库密码或 AI 密钥。

```sh
npm ci
npm start
```

打开[中文单簿](http://127.0.0.1:4173/?lang=zh)或[英文单簿](http://127.0.0.1:4173/?lang=en)。可以同时打开两个标签页，观察配货进度同步。

### 跟着一张订单走一遍

1. **准备资料。** 在「设置」新增货区「蔬菜」、餐馆「示例茶室」和商品「黄瓜」。把黄瓜放进蔬菜区，加上马来文别名 `timun`，价格设为 **RM 5.00/kg**。
2. **接单。** 选送货日期，点「接新单」，选示例茶室，贴上 `timun 2 kg`。对照原文核对后确认入单。如果有商品没有匹配到，可以在该行输入部分品名查找。
3. **交给称重的人。** 在「全店配货」勾选黄瓜。另一个页面会显示已经拿货，还需要填实供。
4. **核对差异。** 输入 **1.6 kg**，系统会提醒实供比订购少了 **20%**。如果输错可以取消。确认后，这一项应收 **RM 8.00**。
5. **看送货单。** 点餐馆旁的「PDF」查看当天单据。「送货单」页可以选语言、勾一天或多天，再下载、打印，或在支持文件分享的设备上转发。

正式账本中，有权限的店员可以为单日订单定稿。系统会分配正式单号并锁定订单。多日合订会保留每份正式单的原语言和金额。

## 系统架构

![手机通过 Netlify 上的 Node.js 服务读写 Supabase 账本和文件。经同意后，服务可调用 Gemini 识别订单。](docs/images/architecture-zh.svg)

| 环节 | 店员看到的结果 | 代码 |
| --- | --- | --- |
| 读单 | 先用商品目录、别名和单位匹配。经店员同意后，Gemini 可以协助识别待核对文字，或裁剪、遮盖后的订单图片。每单都要人工核对才入账。 | [文字解析](text-order.js) · [提示词](ai-engine.cjs) · [核对规则](ai-review.cjs) |
| 多人配货 | 勾选立即显示，保存失败会撤回并提示。前台页面约每两秒检查更新，订单没变就不重复下载。多人修改同一项时，系统会拦截过期操作。 | [页面](app.js) · [订单写入](live-orders.cjs) |
| 按实供计价 | 优先采用餐馆专价，自动换算克和公斤。数量相差达到 **±20%** 时要求确认，也保留店内更严格的提醒。金额由程序计算。 | [差异检查](supply-warning.cjs) · [计价](fulfillment.js) |
| 保存原件 | 正式账本逐项算到分，总额舍入到 RM 0.10。定稿前再次核对预览版本，存档时通过文件摘要校验 PDF。 | [正式定稿](finalize.cjs) · [原件存档](stored-pdf.cjs) |

本机试单使用 SQLite 保存订单，用 JSON 保存目录。正式版接入已有的兼容 ShopHelper 数据库。原始照片和未发送的草稿留在录单设备。识别失败或额度用完时，仍可手动完成核对。

### 验证与部署

- 运行 `npm test` 核对解析、审核、计价、权限、PDF 与恢复逻辑。
- [四浏览器验证](scripts/verify-four-clients.cjs)覆盖多人勾选、过期修改拦截、恰好 20% 的差异提示及定稿 PDF 一致性。`--netlify` 模式在两个本机函数实例之间交替发送请求。[识别验证](scripts/verify-cloud-scans.cjs)检查共享额度和重试。两项验证均使用隔离测试资料，所需依赖见脚本开头。
- [店铺操作与维护](docs/operations.zh-CN.md)介绍 Gemini、Supabase、部署密钥和本机备份。

## 开发经历与来源

[比赛交件要求与两分钟演示安排](docs/submission.md)

这个版本用于 [ILMUcode · Jom Bina](https://hackathon.ilmu.ai/competitions/2)。项目沿用我在赛前开发的 [ShopHelper 原型](https://github.com/Jxjx426/shopHelper/tree/d62d3edcb25d0214838a8e5b36cab1e3d51cb85c)，包括店铺流程、识别提示词、解析与核对规则、数据库结构、计价和单据规范。

比赛开发周内，我制作了纸本风格的双语界面，接通原有账本，增加实供差异检查，并用四个独立浏览器会话验证协作流程。具体改动见[提交记录](https://github.com/Jxjx426/KYShopHelper/commits/main/)。开发与测试使用 OpenAI Codex 协助。订单识别可选用 Google Gemini。PDF 嵌入的 [Noto Sans CJK 字体采用 SIL 开放字体许可](assets/pdf-fonts/README.md)。
