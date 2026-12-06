<p align="center"><img src="docs/images/mark.svg" width="94" height="94" alt="ShopHelper order book"></p>
<h1 align="center">ShopHelper · 鲜配助手</h1>
<p align="center"><strong>A bilingual order book for my parents’ fresh produce shop in Malaysia.</strong></p>
<p align="center"><a href="https://kyshophelper-demo.netlify.app/?lang=en"><strong>Try the live demo</strong></a> · <a href="docs/samples/delivery.pdf">Sample PDF</a> · <a href="#how-it-works">Architecture</a> · <a href="README.zh-CN.md">简体中文</a></p>

## Why I built it

When I covered a shift at my parents’ shop, Dad sent me a picking list on WhatsApp. Two items on the same shelf could be far apart on the list, so I kept walking back across the shop. At the scales, we still had to copy the weights and work out what each restaurant owed.

ShopHelper gives the family one list arranged by **where the food is kept**. Someone can tick a bag as picked, someone else can weigh it, and the person preparing the delivery note can see exactly what to charge.

<table>
<tr><th>Track restaurant orders</th><th>Pick and weigh</th><th>Prepare the delivery note</th></tr>
<tr>
<td><img src="docs/images/orders.png" width="255" alt="Restaurant orders in the mobile order book"></td>
<td><img src="docs/images/picking.png" width="255" alt="Shared picking list with separate checkboxes and delivered quantities"></td>
<td><img src="docs/images/notes.png" width="255" alt="Calendar with three dates selected for a combined PDF"></td>
</tr>
</table>

## Try one order

[Open the demo](https://kyshophelper-demo.netlify.app/?lang=en) without signing in. It comes with sample orders. Changes stay in this browser. Use **Reset** to start again.

1. Open today’s **Picking list**. Tick **Cucumber** for **Kopi Corner** when you pick it up.
2. Enter **1.6 kg** against the **2 kg** order. Confirm the 20% shortfall. At RM 5.00/kg, the restaurant pays **RM 8.00** for the cucumbers.
3. Open **Delivery notes**, choose Kopi Corner and preview the PDF in English or Chinese. Select yesterday as well to combine both days.

**Try photo recognition.** Open **New order → Photo → Load sample photo → Read on this device**, or select a restaurant and upload a fictional order. The browser reads printed English and Simplified Chinese with [Tesseract.js](https://github.com/naptha/tesseract.js). Check the extracted rows before confirming. The separate prepared sample skips recognition.

When enabled, Gemini is an optional cloud scan with a limited quota. It requires consent. Use fictional data only. Shared picking across devices and official numbering remain in the shop edition.

## What the restaurant receives

This sample from the shop’s PDF viewer shows a full order with a short delivery and an out-of-stock item. The restaurant can check each charge against the weight delivered.

[![Sample delivery note for Kopi Corner showing ordered and delivered quantities, rates and a rounded total of RM 33.50](docs/images/delivery.png)](docs/samples/delivery.pdf)

[English PDF](docs/samples/delivery.pdf) · [中文 PDF](docs/samples/delivery-zh.pdf)

## How it works

![Phones connect to a Node.js service on Netlify. The service uses Supabase for records and PDFs and can request extraction from Gemini with consent.](docs/images/architecture.svg)

| Decision | What the shop sees | Implementation |
| --- | --- | --- |
| Read the message | Rules match catalog names, aliases and units first. Staff can opt in to Gemini for unresolved text or a cropped, redacted order image. They review every order before saving. | [Parser](text-order.js) · [Prompt](ai-engine.cjs) · [Review](ai-review.cjs) |
| Share the work | A tick appears immediately and rolls back if saving fails. Active screens check for changes about every two seconds. Unchanged orders stay on the phone, and stale edits are rejected. | [Browser](app.js) · [Order writes](live-orders.cjs) |
| Charge for what left the shop | Restaurant prices take priority. The app converts grams and kilograms, flags differences of **±20% or more** and keeps stricter shop warnings. AI never calculates the bill. | [Quantity checks](supply-warning.cjs) · [Totals](fulfillment.js) |
| Keep the original | Live totals round each line to the cent and the final bill to RM 0.10. The server checks the preview again before issuing a number and verifies the archived PDF by its hash. | [Finalization](finalize.cjs) · [Archive](stored-pdf.cjs) |

---

Built for [ILMUcode · Jom Bina](https://hackathon.ilmu.ai/competitions/2). This edition reuses the workflow, extraction and review logic, database design, pricing and PDF conventions from my [pre-event ShopHelper prototype](https://github.com/Jxjx426/shopHelper/tree/d62d3edcb25d0214838a8e5b36cab1e3d51cb85c).

[Setup, tests and credits](docs/operations.md) · [Submission guide](docs/submission.md)
