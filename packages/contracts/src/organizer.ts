import { z } from "zod";

const uuid = z.string().uuid();
const isoInstant = z.string().datetime({ offset: true });
const tag = z.string().trim().toLowerCase().min(1).max(40);

// ---------- notes ----------

export const noteCreateSchema = z.object({
  title: z.string().trim().max(200).nullable().optional(),
  content: z.string().trim().min(1).max(20_000),
  tags: z.array(tag).max(20).optional(),
});

export const noteUpdateSchema = noteCreateSchema
  .partial()
  .extend({ pinned: z.boolean().optional(), archived: z.boolean().optional(), version: z.number().int().positive() });

export const noteListQuerySchema = z.object({
  q: z.string().trim().min(1).max(200).optional(),
  tag: tag.optional(),
  archived: z.enum(["true", "false"]).default("false"),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  cursor: z.string().max(300).optional(),
});

export const noteSchema = z.object({
  id: uuid,
  title: z.string().nullable(),
  content: z.string(),
  tags: z.array(z.string()),
  pinned: z.boolean(),
  archived: z.boolean(),
  version: z.number().int(),
  created_at: z.string(),
  updated_at: z.string(),
});

// ---------- tasks ----------

export const taskCreateSchema = z.object({
  title: z.string().trim().min(1).max(300),
  description: z.string().trim().max(5000).nullable().optional(),
  due_at: isoInstant.nullable().optional(),
  timezone: z.string().max(64).optional(),
});

export const taskUpdateSchema = taskCreateSchema
  .partial()
  .extend({ status: z.enum(["open", "done", "cancelled"]).optional(), version: z.number().int().positive() });

export const taskListQuerySchema = z.object({
  status: z.enum(["open", "done", "cancelled"]).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(100),
});

export const taskSchema = z.object({
  id: uuid,
  title: z.string(),
  description: z.string().nullable(),
  status: z.enum(["open", "done", "cancelled"]),
  due_at: z.string().nullable(),
  timezone: z.string().nullable(),
  completed_at: z.string().nullable(),
  version: z.number().int(),
  created_at: z.string(),
});

// ---------- reminders ----------

export const reminderCreateSchema = z.object({
  title: z.string().trim().min(1).max(300),
  scheduled_at: isoInstant,
  timezone: z.string().max(64).optional(),
  /** Subset of RRULE: FREQ=DAILY|WEEKLY|MONTHLY|YEARLY with optional INTERVAL. */
  recurrence_rule: z.string().max(60).nullable().optional(),
  task_id: uuid.nullable().optional(),
});

export const reminderUpdateSchema = reminderCreateSchema
  .omit({ task_id: true })
  .partial()
  .extend({ version: z.number().int().positive() });

export const reminderListQuerySchema = z.object({
  status: z.enum(["active", "completed", "cancelled"]).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(100),
});

export const reminderSchema = z.object({
  id: uuid,
  task_id: uuid.nullable(),
  title: z.string(),
  scheduled_at: z.string(),
  timezone: z.string(),
  recurrence_rule: z.string().nullable(),
  next_fire_at: z.string().nullable(),
  last_fired_at: z.string().nullable(),
  status: z.enum(["active", "completed", "cancelled"]),
  version: z.number().int(),
});

/** Reminders that could not be delivered on WhatsApp are shown in the dashboard instead. */
export const reminderInboxItemSchema = z.object({
  id: uuid,
  reminder_id: uuid,
  title: z.string(),
  fire_at: z.string(),
});

export const notePageSchema = z.object({ items: z.array(noteSchema), next_cursor: z.string().nullable() });

export type NoteCreate = z.infer<typeof noteCreateSchema>;
export type NoteUpdate = z.infer<typeof noteUpdateSchema>;
export type NoteListQuery = z.infer<typeof noteListQuerySchema>;
export type Note = z.infer<typeof noteSchema>;
export type TaskCreate = z.infer<typeof taskCreateSchema>;
export type TaskUpdate = z.infer<typeof taskUpdateSchema>;
export type TaskListQuery = z.infer<typeof taskListQuerySchema>;
export type Task = z.infer<typeof taskSchema>;
export type ReminderCreate = z.infer<typeof reminderCreateSchema>;
export type ReminderUpdate = z.infer<typeof reminderUpdateSchema>;
export type ReminderListQuery = z.infer<typeof reminderListQuerySchema>;
export type Reminder = z.infer<typeof reminderSchema>;
export type ReminderInboxItem = z.infer<typeof reminderInboxItemSchema>;

/** An inbound WhatsApp message that did not finish cleanly. */
export const processedMessageSchema = z.object({
  id: uuid,
  received_at: z.string(),
  message_type: z.string(),
  status: z.string(),
  error: z.string().nullable(),
  preview: z.string().nullable(),
});
export const processedMessageListSchema = z.array(processedMessageSchema);
export const reminderListSchema = z.array(reminderSchema);
export const reminderInboxListSchema = z.array(reminderInboxItemSchema);
export const taskListSchema = z.array(taskSchema);
export type ProcessedMessage = z.infer<typeof processedMessageSchema>;

// ---------- search ----------

export const searchRequestSchema = z.object({
  q: z.string().trim().min(2).max(200),
  types: z.array(z.enum(["notes", "tasks", "expenses", "income", "documents"])).min(1).optional(),
  limit: z.number().int().min(1).max(20).default(5),
});

export const searchResultSchema = z.object({
  type: z.enum(["note", "task", "expense", "income", "document"]),
  id: uuid,
  title: z.string(),
  snippet: z.string().nullable(),
  /** Calendar date or ISO timestamp, whichever the record uses. */
  date: z.string().nullable(),
});
export const searchResponseSchema = z.object({ results: z.array(searchResultSchema) });
export type SearchRequest = z.infer<typeof searchRequestSchema>;
export type SearchResult = z.infer<typeof searchResultSchema>;

// ---------- document vault ----------

export const DOCUMENT_TYPES = ["id", "warranty", "invoice", "contract", "medical", "tax", "other"] as const;

export const documentSchema = z.object({
  id: z.string().uuid(),
  title: z.string(),
  filename: z.string().nullable(),
  mime_type: z.string(),
  size_bytes: z.number().int(),
  document_type: z.enum(DOCUMENT_TYPES).nullable(),
  expiry_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
  /** Who set the expiry date: the user, or the model reading the file (worth a second look). */
  expiry_source: z.enum(["user", "ai"]).nullable(),
  analysis_status: z.enum(["pending", "done", "failed", "skipped"]),
  created_at: z.string(),
});

export const documentListSchema = z.array(documentSchema);

export const documentUpdateSchema = z
  .object({
    title: z.string().trim().min(1).max(200),
    document_type: z.enum(DOCUMENT_TYPES).nullable(),
    expiry_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, "nothing to update");

export const documentListQuerySchema = z.object({
  q: z.string().trim().min(1).max(100).optional(),
  type: z.enum(DOCUMENT_TYPES).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

/** What the model may return for a document. Dates and types are validated again before anything is stored. */
export const documentAnalysisSchema = z.object({
  document_type: z.enum(DOCUMENT_TYPES).nullable(),
  title: z.string().trim().max(200).nullable().transform((v) => v || null),
  expiry_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
  expiry_confidence: z.number().min(0).max(1).default(0),
  extracted_text: z.string().nullable().transform((v) => (v ? v.slice(0, 20_000) : null)),
});

export type DocumentRecord = z.infer<typeof documentSchema>;
export type DocumentAnalysis = z.infer<typeof documentAnalysisSchema>;

/** Something deleted in the last 30 days that can still be restored. */
export const trashItemSchema = z.object({
  kind: z.enum(["expense", "income", "note", "task", "document"]),
  id: uuid,
  label: z.string(),
  deleted_at: z.string(),
  purge_after: z.string(),
});
export const trashListSchema = z.object({ items: z.array(trashItemSchema) });
export type TrashItem = z.infer<typeof trashItemSchema>;
