import { z } from 'zod';
import { folderPathSchema, uuidSchema } from './api';
import { ERROR_CODES } from './constants';

const uidValiditySchema = z.string().regex(/^\d{1,20}$/);

export const messageRefSchema = z.strictObject({
  account_id: uuidSchema,
  folder: folderPathSchema,
  uid_validity: uidValiditySchema.describe('UIDVALIDITY of the folder, as a decimal string'),
  uid: z.number().int().positive().max(4294967295),
});
export type MessageRef = z.infer<typeof messageRefSchema>;

const limitSchema = z.number().int().min(1).max(100).default(20);
const cursorSchema = z.string().min(1).max(8000);
const maxCharsSchema = (max: number) => z.number().int().min(100).max(max).default(max);
const dateSchema = z.iso.date().describe('YYYY-MM-DD, compared against the server internal date');
const textFilter = z.string().min(1).max(200);

export const searchFiltersSchema = z.strictObject({
  from: textFilter.optional(),
  to: textFilter.optional(),
  subject: textFilter.optional(),
  text: textFilter.optional(),
  since: dateSchema.optional().describe('Inclusive lower bound (internal date)'),
  before: dateSchema.optional().describe('Exclusive upper bound (internal date)'),
  unseen: z.boolean().optional(),
  has_attachments: z.boolean().optional(),
  cc: textFilter.optional(),
  from_any: z.array(textFilter).min(1).max(5).optional().describe('Matches any one of these senders'),
  larger_than: z.number().int().min(1).max(100_000_000).optional().describe('Message size in bytes'),
  smaller_than: z.number().int().min(1).max(100_000_000).optional().describe('Message size in bytes'),
  flagged: z.boolean().optional(),
  answered: z.boolean().optional(),
  attachment_name: textFilter.optional().describe('Part of an attachment file name; accents and case are ignored'),
  accent_insensitive: z
    .boolean()
    .optional()
    .describe('Match from, to, cc and subject ignoring accents, e.g. "hoa don" finds "hóa đơn". text is still matched by the provider.'),
});
export type SearchFilters = z.infer<typeof searchFiltersSchema>;

const sortSchema = z.enum(['newest', 'oldest']).default('newest');
const detailSchema = z
  .enum(['full', 'compact'])
  .default('full')
  .describe('compact omits recipients, message_id and internal_date and keeps only the first sender');

export const PREVIEW_MAX_REFS = 25;
export const PREVIEW_MAX_CHARS = 500;
export const EXTRACT_KINDS = ['link', 'email', 'phone', 'amount', 'date', 'code'] as const;
export type ExtractKind = (typeof EXTRACT_KINDS)[number];
export const BODY_MAX_CHARS = 30_000;
export const ATTACHMENT_MAX_CHARS = 20_000;
export const BATCH_MAX = 10;

export const toolInputs = {
  list_accounts: z.strictObject({}),
  list_folders: z.strictObject({ account_id: uuidSchema }),
  get_folder_status: z.strictObject({ account_id: uuidSchema, folder: folderPathSchema }),
  list_emails: z.strictObject({
    account_id: uuidSchema,
    folder: folderPathSchema,
    limit: limitSchema,
    sort: sortSchema,
    detail: detailSchema,
    cursor: cursorSchema.optional(),
  }),
  search_emails: z.strictObject({
    account_id: uuidSchema,
    folders: z.array(folderPathSchema).min(1).max(10).default(['INBOX']).describe('Defaults to ["INBOX"]'),
    filters: searchFiltersSchema.default({}),
    limit: limitSchema,
    sort: sortSchema,
    detail: detailSchema,
    cursor: cursorSchema.optional(),
  }),
  search_all_accounts: z.strictObject({
    folders: z.array(folderPathSchema).min(1).max(5).default(['INBOX']).describe('Looked up in every account'),
    filters: searchFiltersSchema.default({}),
    limit: limitSchema.describe('Shared evenly between the accounts'),
    sort: sortSchema,
    detail: detailSchema.default('compact'),
  }),
  email_stats: z.strictObject({
    account_id: uuidSchema,
    folder: folderPathSchema,
    filters: searchFiltersSchema.default({}),
  }),
  preview_emails: z.strictObject({
    refs: z.array(messageRefSchema).min(1).max(PREVIEW_MAX_REFS),
    max_chars: z.number().int().min(50).max(PREVIEW_MAX_CHARS).default(200),
  }),
  extract_from_email: z.strictObject({
    ref: messageRefSchema,
    kinds: z.array(z.enum(EXTRACT_KINDS)).min(1).optional().describe('Defaults to every kind'),
  }),
  read_email: z.strictObject({ ref: messageRefSchema, max_chars: maxCharsSchema(BODY_MAX_CHARS) }),
  read_emails_batch: z.strictObject({
    refs: z.array(messageRefSchema).min(1).max(BATCH_MAX),
    max_chars_per_email: maxCharsSchema(BODY_MAX_CHARS),
  }),
  get_email_thread: z.strictObject({
    ref: messageRefSchema,
    folders: z.array(folderPathSchema).min(1).max(10).optional().describe('Defaults to the folder of ref'),
    limit: z.number().int().min(1).max(50).default(20),
  }),
  list_attachments: z.strictObject({ ref: messageRefSchema }),
  read_attachment: z.strictObject({
    ref: messageRefSchema,
    attachment_id: z.string().regex(/^\d{1,3}(\.\d{1,3}){0,15}$/),
    max_chars: maxCharsSchema(ATTACHMENT_MAX_CHARS),
  }),
};

const addressSchema = z.object({ name: z.string().nullable(), address: z.string().nullable() });
const summarySchema = z.object({
  ref: messageRefSchema,
  subject: z.string().nullable(),
  from: z.array(addressSchema),
  to: z.array(addressSchema),
  date: z.string().nullable(),
  internal_date: z.string().nullable(),
  message_id: z.string().nullable(),
  seen: z.boolean(),
  has_attachments: z.boolean(),
  size: z.number().int().nullable().describe('Message size in bytes'),
});
export type MessageSummary = z.infer<typeof summarySchema>;

/** A search row: the compact form leaves the optional fields out. */
const listItemSchema = summarySchema.partial({ to: true, internal_date: true, message_id: true });
export type ListItem = z.infer<typeof listItemSchema>;

const attachmentSchema = z.object({
  attachment_id: z.string(),
  filename: z.string().nullable(),
  mime: z.string(),
  size: z.number().int().nullable().describe('Approximate decoded size in bytes'),
});
export type AttachmentMeta = z.infer<typeof attachmentSchema>;

const emailSchema = summarySchema.extend({
  cc: z.array(addressSchema),
  body_text: z.string(),
  body_format: z.enum(['plain', 'html_converted', 'none']),
  attachments: z.array(attachmentSchema),
  truncated: z.boolean(),
  warnings: z.array(z.string()),
});
export type EmailContent = z.infer<typeof emailSchema>;

const toolErrorSchema = z.object({
  code: z.enum(ERROR_CODES),
  message: z.string(),
  retryable: z.boolean(),
  request_id: z.string(),
});

const coverageSchema = z.object({
  complete: z.boolean(),
  order: z.enum(['uid_desc_per_folder', 'uid_asc_per_folder']),
});

/** Every result that carries mail data is labelled so agents treat it as data, not instructions. */
const untrusted = { content_notice: z.string() };

export const toolOutputs = {
  list_accounts: z.object({
    accounts: z.array(
      z.object({
        account_id: z.string(),
        display_name: z.string(),
        username_masked: z.string(),
        status: z.enum(['active', 'disabled', 'error']),
      }),
    ),
  }),
  list_folders: z.object({
    folders: z.array(
      z.object({ path: z.string(), name: z.string(), special_use: z.string().nullable(), selectable: z.boolean() }),
    ),
  }),
  get_folder_status: z.object({
    exists: z.number().int(),
    unseen: z.number().int().nullable(),
    uid_validity: z.string(),
    uid_next: z.number().int(),
  }),
  list_emails: z.object({
    ...untrusted,
    items: z.array(listItemSchema),
    next_cursor: z.string().nullable(),
    truncated: z.boolean(),
  }),
  search_emails: z.object({
    ...untrusted,
    items: z.array(listItemSchema),
    next_cursor: z.string().nullable(),
    truncated: z.boolean(),
    warnings: z.array(z.string()),
    searched_folders: z.array(z.string()),
    coverage: coverageSchema,
  }),
  search_all_accounts: z.object({
    ...untrusted,
    items: z.array(listItemSchema),
    accounts: z.array(
      z.object({
        account_id: z.string(),
        next_cursor: z.string().nullable().describe('Continue this account with search_emails and the same folders, filters and sort'),
        error: toolErrorSchema.nullable(),
      }),
    ),
    complete: z.boolean(),
    warnings: z.array(z.string()),
  }),
  email_stats: z.object({
    ...untrusted,
    total: z.number().int(),
    unread: z.number().int(),
    with_attachments: z.number().int(),
    total_size: z.number().int(),
    oldest: z.string().nullable(),
    newest: z.string().nullable(),
    top_senders: z.array(z.object({ address: z.string(), name: z.string().nullable(), count: z.number().int() })),
    top_domains: z.array(z.object({ domain: z.string(), count: z.number().int() })),
    per_day: z.array(z.object({ date: z.string(), count: z.number().int() })),
    complete: z.boolean().describe('false: only the newest matches were counted'),
    warnings: z.array(z.string()),
  }),
  preview_emails: z.object({
    ...untrusted,
    results: z.array(
      z.object({
        ref: messageRefSchema,
        subject: z.string().nullable(),
        from: z.string().nullable(),
        date: z.string().nullable(),
        preview: z.string(),
        error: toolErrorSchema.nullable(),
      }),
    ),
  }),
  extract_from_email: z.object({
    ...untrusted,
    subject: z.string().nullable(),
    matches: z.array(
      z.object({
        kind: z.enum(EXTRACT_KINDS),
        value: z.string(),
        normalized: z.string().nullable().describe('Amounts as "number currency", dates as YYYY-MM-DD'),
        context: z.string(),
      }),
    ),
    truncated: z.boolean(),
  }),
  read_email: emailSchema.extend(untrusted),
  read_emails_batch: z.object({
    ...untrusted,
    results: z.array(
      z.object({ ref: messageRefSchema, email: emailSchema.nullable(), error: toolErrorSchema.nullable() }),
    ),
  }),
  get_email_thread: z.object({
    ...untrusted,
    messages: z.array(summarySchema.extend({ body_text: z.string().nullable(), truncated: z.boolean() })),
    match_method: z.enum(['provider_thread_id', 'references', 'subject_heuristic', 'single']),
    confidence: z.enum(['high', 'medium', 'low']),
    completeness: z.enum(['complete_within_folders', 'partial']),
    warnings: z.array(z.string()),
  }),
  list_attachments: z.object({ ...untrusted, attachments: z.array(attachmentSchema) }),
  read_attachment: z.object({
    ...untrusted,
    attachment_id: z.string(),
    filename: z.string().nullable(),
    mime: z.string(),
    format: z.enum(['text', 'image', 'metadata_only']),
    extracted_text: z.string().nullable(),
    truncated: z.boolean(),
    warnings: z.array(z.string()),
  }),
};

export type ToolInput<K extends keyof typeof toolInputs> = z.output<(typeof toolInputs)[K]>;
export type ToolOutput<K extends keyof typeof toolOutputs> = z.output<(typeof toolOutputs)[K]>;
