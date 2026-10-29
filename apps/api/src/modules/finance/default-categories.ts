import type { Pool } from "@munshi/db";

export const DEFAULT_EXPENSE_CATEGORIES = [
  "Groceries", "Dining", "Fuel", "Transport", "Utilities", "Rent", "Health",
  "Shopping", "Entertainment", "Education", "Travel", "Other",
];
export const DEFAULT_INCOME_CATEGORIES = ["Salary", "Freelance", "Business", "Refund", "Other"];

/** Runs once for a new user; users can rename, archive or add categories afterwards. */
export async function seedDefaultCategories(pool: Pool, userId: string): Promise<void> {
  await pool.query(
    `INSERT INTO categories (user_id, name, kind, created_by)
     SELECT $1, name, kind, 'system' FROM (
       SELECT unnest($2::text[]) AS name, 'expense' AS kind
       UNION ALL
       SELECT unnest($3::text[]), 'income'
     ) c
     ON CONFLICT DO NOTHING`,
    [userId, DEFAULT_EXPENSE_CATEGORIES, DEFAULT_INCOME_CATEGORIES],
  );
}
