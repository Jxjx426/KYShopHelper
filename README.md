<p align="center"><img src="docs/images/mark.svg" width="94" height="94" alt="ShopHelper order book"></p>
<h1 align="center">ShopHelper · 鲜配助手</h1>
<p align="center"><strong>A bilingual order book for my parents’ fresh produce shop in Malaysia.</strong></p>
<p align="center"><a href="https://kyshophelper-demo.netlify.app/?lang=en"><strong>Try the live demo</strong></a> · <a href="docs/samples/delivery.pdf">Sample PDF</a> · <a href="#how-it-works">Architecture</a> · <a href="README.zh-CN.md">简体中文</a></p>

A mobile web app for restaurant orders, produce picking, weighing, and delivery documents, built for a small fresh-food shop.

Turn restaurant messages and screenshots into reviewed orders, pick items by zone or restaurant, then calculate charges from the quantities actually supplied and generate Chinese or English PDFs. The app is designed for Chinese-speaking users, with large buttons, simple lists, adjustable text sizes, and separate accounts for four people working together.

**Text / screenshot → Human review → Picking → Supplied quantities → Order List**

## Why I built it

My parents raised us by running a small shop selling vegetables and fish. Growing up, I knew they worked hard to support the family, leaving early and coming home late. But I did not really understand what their work involved. A few weeks ago, my dad mentioned that an employee would be taking a day off and the shop would be short-staffed. I was on a school break, so I offered to help for a day. That day gave me the idea for this project.

I experienced the whole process: reading restaurant orders, picking items, weighing them, and writing bills by hand. There was a lot of copying, checking, and calculating. My dad typed the picking list on his phone and sent it to me on WhatsApp. The items were not arranged in any particular order, and because I did not know where everything was kept, I had to search from one end of the shop to the other. Handwritten bills also left room for calculation mistakes.

I wanted to bring these tasks together in a simple phone app so my parents could spend less time copying orders and calculating bills, and everyone could check orders together more easily. The number of features matters less to me than whether they can pick up their phones and understand what to do—especially when the shop is busy. I hope it saves them a little time and makes their work a little easier.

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

## Daily workflow

1. **Set up the shop:** Add zones, products, units, standard prices, and restaurants. Configure restaurant-specific prices, English product names, and staff permissions as needed.
2. **Enter an order:** Select the delivery date and restaurant, then enter items manually, paste text, or upload a screenshot.
3. **Review and confirm:** Compare products, quantities, and units against the original text or image. Until confirmed, the import remains a draft and creates no picking tasks.
4. **Pick items:** Check each item or explicitly mark a shortage. The ordered item list locks once picking starts.
5. **Confirm supplied quantities:** Enter actual weights or counts, resolve missing prices, and review quantity-difference prompts.
6. **Finalize the document:** Review the order, generate the document, and choose Chinese or English for previewing, downloading, or manual sharing.

Order history supports copying orders, viewing older document versions, and merging PDFs by date. Deleted orders can be restored. Revising a finalized document preserves the previous version rather than overwriting the original archive.

## Quantity and pricing rules

- **Checking a picking box does not confirm the supplied quantity.** A blank quantity does not mean zero or a shortage.
- Restaurant-specific prices take priority over standard prices. Missing prices require pricing; a zero price is valid.
- Confirmed orders retain price snapshots. Editing a product's price does not automatically change old orders. Refreshing a price on an unfinalized item requires an explicit action.
- Only `g` and `kg` convert automatically. Packs, boxes, pieces, and other units follow configured rules; the app does not guess their weights.
- Decimal calculations run on the server. Each line rounds to RM 0.01, the lines are added, and the order total rounds to the nearest RM 0.10.
- PDFs display the final total. Subtotals and rounding adjustments remain stored internally. Date-range summaries add each document's saved final amount without rounding the sum again.
- Finalized documents retain independent snapshots and original PDFs. New documents also freeze their English product names when finalized.

Examples: `2.08 kg × RM 6.00/kg = RM 12.48`; `300 g × RM 10.00/kg = RM 3.00`. An order totaling `RM 103.25` rounds to `RM 103.30`.

## AI imports and data protection

AI is optional. Manual order entry and review remain available without Gemini configured.

- Rules and saved aliases handle straightforward text first. When a product has exactly one configured ordering unit, the app may fill in an omitted unit and flag this during review.
- Gemini handles unresolved text or explicitly requested extraction. Refreshing, picking, weighing, billing, and PDF generation do not trigger Gemini calls.
- Screenshot extraction reads product and quantity cells from the same table row and supports mixed Chinese, English, and Malay. For example, `pkt` maps to packs and `pcs` to pieces.
- Clearly blank quantity cells go into a separate “not ordered” section for review. Unreadable, conflicting, or missing information requires human attention; products, quantities, and prices are never invented.
- API failures or quota exhaustion preserve the draft and allow manual entry. There are no unlimited automatic retries or automatic switches to paid providers.
- Saved extraction results and manual corrections are reused to avoid unnecessary calls. Screenshots support PNG, JPEG, and WebP up to 5MB per upload; very long images need to be split into sections.

The configured model is `gemini-3.1-flash-lite`, called through a server-side `OrderExtractionProvider` interface. The provider can be replaced after verifying a replacement's capabilities and costs.

**Free-tier data use:** Inputs and outputs sent to Gemini's unpaid service may be used to improve products or models and may undergo human review. Remove phone numbers, personal information, and confidential content before sending. Use manual entry for orders that should not be shared externally. The app displays a data-use notice before extraction and keeps the source image in the shop's private storage for review.

## Tech & Credits
- **Development:** Built using **ILMUcode**
- **Framework & Database:** Next.js, Supabase (third-party services)
- **AI Recognition:** Google Gemini API (third-party service for reading multi-language order screenshots)
