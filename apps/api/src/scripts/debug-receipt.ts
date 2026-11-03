import { readFileSync } from "node:fs";
import { receiptModelOutputSchema, toReceiptExtraction } from "@munshi/contracts";
import { completeJson } from "../modules/ai/openai.client";
import { receiptMessages } from "../modules/ai/openai.services";

/** Dev helper: prints the model's raw receipt JSON and what our parsing makes of it. Usage: debug-receipt <image> */
async function main() {
  const path = process.argv[2]!;
  const out = await completeJson(receiptMessages({ image: readFileSync(path), mime: "image/png", caption: null, categories: ["Groceries", "Food", "Other"], today: "2026-11-04", timezone: "Asia/Karachi", defaultCurrency: "PKR" }));
  console.log("RAW:", JSON.stringify(out.json));
  const parsed = receiptModelOutputSchema.safeParse(out.json);
  if (!parsed.success) return console.log("SCHEMA ERRORS:", JSON.stringify(parsed.error.issues.map((i) => ({ path: i.path.join("."), code: i.code, msg: i.message })), null, 1));
  console.log("EXTRACTION:", JSON.stringify(toReceiptExtraction(parsed.data, "PKR")));
}
main().catch((e) => (console.error(e instanceof Error ? e.message : e), process.exit(1)));
