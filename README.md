<p align="center"><img src="docs/images/mark.svg" width="94" height="94" alt="ShopHelper order book"></p>
<h1 align="center">ShopHelper · 鲜配助手</h1>
<p align="center"><strong>A bilingual order book for my parents’ fresh produce shop in Malaysia.</strong></p>
<p align="center"><a href="https://kyshophelper.netlify.app/?lang=en">Open the shop</a> · <a href="#try-it-locally">Try it locally</a> · <a href="#how-it-works">Architecture</a> · <a href="README.zh-CN.md">简体中文</a></p>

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

*These screenshots use demonstration data. The live shop requires staff access and saves real orders.*

## Try it locally

Use a fresh checkout with **Node.js 24**. The local walkthrough works without a shop account, database credentials or an AI key.

```sh
npm ci
npm start
```

Open the [English demo](http://127.0.0.1:4173/?lang=en) or the [Chinese demo](http://127.0.0.1:4173/?lang=zh). Use the same address in two tabs to watch picking progress sync.

### Follow one order

1. **Set up a shelf.** In **Settings**, add a zone called *Produce*, a restaurant called *Demo Café* and a product called *Cucumber*. Assign it to Produce, add the Malay alias `timun`, and set the price to **RM 5.00/kg**.
2. **Take the order.** Choose a delivery date. Under **New order**, select Demo Café and paste `timun 2 kg`. Review the match, check it against the message and confirm. If a product is unfamiliar, type part of its name in the review row to find it.
3. **Hand off at the scales.** Tick Cucumber in **Picking list**. The other tab shows that the bag has been picked and still needs a quantity.
4. **Catch a discrepancy.** Enter **1.6 kg**. The app asks you to confirm a **20% shortfall**. Cancel to correct a typo, or accept the weight to charge **RM 8.00**.
5. **Check the PDF.** Open the restaurant’s **PDF**. Under **Delivery notes**, choose a language and one or more dates. Download, print or share the file on a supported device.

In the live shop, an authorized user can finalize a single day, issue a document number and lock the order. Combined PDFs preserve the original language and amount of each finalized note.

## How it works

![Phones connect to a Node.js service on Netlify. The service uses Supabase for records and PDFs and can request extraction from Gemini with consent.](docs/images/architecture.svg)

| Decision | What the shop sees | Implementation |
| --- | --- | --- |
| Read the message | Rules match catalog names, aliases and units first. Staff can opt in to Gemini for unresolved text or a cropped, redacted order image. They review every order before saving. | [Parser](text-order.js) · [Prompt](ai-engine.cjs) · [Review](ai-review.cjs) |
| Share the work | A tick appears immediately and rolls back if saving fails. Active screens check for changes about every two seconds. Unchanged orders stay on the phone, and stale edits are rejected. | [Browser](app.js) · [Order writes](live-orders.cjs) |
| Charge for what left the shop | Restaurant prices take priority. The app converts grams and kilograms, flags differences of **±20% or more** and keeps stricter shop warnings. AI never calculates the bill. | [Quantity checks](supply-warning.cjs) · [Totals](fulfillment.js) |
| Keep the original | Live totals round each line to the cent and the final bill to RM 0.10. The server checks the preview again before issuing a number and verifies the archived PDF by its hash. | [Finalization](finalize.cjs) · [Archive](stored-pdf.cjs) |

The local book uses SQLite for orders and a JSON catalog. Live mode connects to an existing compatible ShopHelper database. Original photos and unsent drafts stay on the recording device. Staff can finish a review manually if extraction fails or quota runs out.

### Verification and deployment

- Run `npm test` for parsing, validation, pricing, permissions, PDFs and recovery.
- The [four-browser check](scripts/verify-four-clients.cjs) exercises simultaneous picks, stale edits, the exact 20% boundary and identical finalized PDFs. Its `--netlify` mode alternates between two local function instances. The [scan check](scripts/verify-cloud-scans.cjs) tests shared quotas and retries. Both use isolated fixtures and require the dependencies listed in their scripts.
- [Setup and deployment](docs/operations.md) covers optional Gemini, Supabase, runtime secrets and local backups.

## Build history and credits

[Competition brief and two-minute demo plan](docs/submission.md)

This edition is part of [ILMUcode · Jom Bina](https://hackathon.ilmu.ai/competitions/2). It builds on my [pre-event ShopHelper prototype](https://github.com/Jxjx426/shopHelper/tree/d62d3edcb25d0214838a8e5b36cab1e3d51cb85c). The shop workflow, extraction prompt, parsing and review rules, database layout, pricing and document conventions come from that work.

During build week I developed the paper-style bilingual interface, connected it to the existing ledger, added explicit quantity checks and tested the workflow across four browser sessions. [Commit history](https://github.com/Jxjx426/KYShopHelper/commits/main/) records the changes. OpenAI Codex assisted development and testing. Google Gemini is the optional extraction provider. PDFs embed [Noto Sans CJK under the SIL Open Font License](assets/pdf-fonts/README.md).
