<p align="center"><img src="docs/images/mark.svg" width="94" height="94" alt="鲜配助手纸本单簿"></p>
<h1 align="center">鲜配助手 · ShopHelper</h1>
<p align="center"><strong>给爸妈在马来西亚经营的鲜货店做的一本中英双语送货单簿。</strong></p>
<p align="center"><a href="https://kyshophelper-demo.netlify.app/?lang=zh"><strong>在线体验</strong></a> · <a href="docs/samples/delivery-zh.pdf">送货单样本</a> · <a href="#系统架构">系统架构</a> · <a href="README.md">English</a></p>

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

## 试着配一张单

[打开演示版](https://kyshophelper-demo.netlify.app/?lang=zh)就有样本订单，无需登录。改动只保存在当前浏览器，随时可以重置。

1. 打开今天的「全店配货」，拿到 Kopi Corner 的黄瓜（Cucumber）后打勾。
2. 餐馆订了 **2 kg**，试着填入实供 **1.6 kg**。系统会提醒少了 20%。确认后，按每公斤 RM 5.00 计算，这一项收 **RM 8.00**。
3. 打开「送货单」，选择 Kopi Corner，预览中文或英文 PDF。再勾选昨天，就能把两天的单据合成一份。

**试一下截图识别。** 打开「接新单 → 截图 → 载入样图 → 在此设备识别」，或者选择餐馆后上传自己的虚构订单。[Tesseract.js](https://github.com/naptha/tesseract.js) 在浏览器里读取英文和简体中文印刷体。请核对结果后再确认。选择预填样单会跳过识别。

演示站启用 Gemini 时，也可在同意后使用有额度限制的云端识别。请只用虚构资料。跨设备同步和正式编号保留在店铺版。

## 餐馆收到的送货单

这是店铺版开出的一张样本单。黄瓜按实供重量收费，青柠缺货不计价，餐馆可以逐项核对。

[![Kopi Corner 送货单，列出订购、实供、单价和金额，舍入后合计 RM 33.50](docs/images/delivery-zh.png)](docs/samples/delivery-zh.pdf)

[中文 PDF](docs/samples/delivery-zh.pdf) · [English PDF](docs/samples/delivery.pdf)

## 系统架构

![手机通过 Netlify 上的 Node.js 服务读写 Supabase 账本和文件。经同意后，服务可调用 Gemini 识别订单。](docs/images/architecture-zh.svg)

| 环节 | 店员看到的结果 | 代码 |
| --- | --- | --- |
| 读单 | 先用商品目录、别名和单位匹配。经店员同意后，Gemini 可以协助识别待核对文字，或裁剪、遮盖后的订单图片。每单都要人工核对才入账。 | [文字解析](text-order.js) · [提示词](ai-engine.cjs) · [核对规则](ai-review.cjs) |
| 多人配货 | 勾选立即显示，保存失败会撤回并提示。前台页面约每两秒检查更新，订单没变就不重复下载。多人修改同一项时，系统会拦截过期操作。 | [页面](app.js) · [订单写入](live-orders.cjs) |
| 按实供计价 | 优先采用餐馆专价，自动换算克和公斤。数量相差达到 **±20%** 时要求确认，也保留店内更严格的提醒。金额由程序计算。 | [差异检查](supply-warning.cjs) · [计价](fulfillment.js) |
| 保存原件 | 正式账本逐项算到分，总额舍入到 RM 0.10。定稿前再次核对预览版本，存档时通过文件摘要校验 PDF。 | [正式定稿](finalize.cjs) · [原件存档](stored-pdf.cjs) |

---

本版参加 [ILMUcode · Jom Bina](https://hackathon.ilmu.ai/competitions/2)，沿用我的[赛前 ShopHelper 原型](https://github.com/Jxjx426/shopHelper/tree/d62d3edcb25d0214838a8e5b36cab1e3d51cb85c)中的店铺流程、识别与核对逻辑、数据库结构、计价和单据规范。

[安装、验证与来源](docs/operations.zh-CN.md) · [比赛提交指南](docs/submission.md)
