import type { SearchObject } from 'imapflow';
import type { MessageSummary, SearchFilters } from '@mailgateway/contracts';
import { sha256, type TokenSealer } from '../../infrastructure/crypto/keys';
import { AppError } from '../../shared/errors';
import { foldText } from '../../shared/text';
import type { ReadOnlyImapConnection } from '../imap/connection';
import { analyzeStructure } from '../imap/structure';
import { SUMMARY_QUERY, toSummary } from './summary';

const CURSOR_TTL_MS = 15 * 60_000;
const CANDIDATE_BUDGET = 5000;
const CHUNK_BUDGET = 60;
const FIRST_CHUNK = 500;
const MAX_CHUNK = 5000;
/** Messages fetched at once, and how many are fetched when some will be dropped by a local filter. */
const MAX_BATCH = 500;
const FILTERED_BATCH = 100;

interface Position {
  /** UIDVALIDITY when the snapshot was taken. */
  v: string;
  /** UIDs not yet examined: lo..hi inclusive. */
  lo: number;
  hi: number;
}
interface CursorState {
  k: string;
  q: string;
  s: Position[];
  i: number;
  x: number;
}

export interface SearchRequest {
  /** Principal, account revision, folders and filters the cursor is bound to. */
  binding: { keyId: string; accountId: string; revision: number; tool: string };
  folders: string[];
  filters: SearchFilters;
  limit: number;
  sort?: 'newest' | 'oldest' | undefined;
  cursor?: string | undefined;
  /** How many messages this call may examine; smaller when several accounts share one request. */
  budget?: { candidates: number; chunks: number } | undefined;
}

export interface SearchResult {
  items: MessageSummary[];
  next_cursor: string | null;
  warnings: string[];
}

function toCriteria(filters: SearchFilters): SearchObject {
  const criteria: SearchObject = {};
  // With accent_insensitive the header fields are matched here instead of by the provider.
  if (!filters.accent_insensitive) {
    if (filters.from) criteria.from = filters.from;
    if (filters.to) criteria.to = filters.to;
    if (filters.cc) criteria.cc = filters.cc;
    if (filters.subject) criteria.subject = filters.subject;
    if (filters.from_any?.length === 1 && !filters.from) criteria.from = filters.from_any[0]!;
    else if (filters.from_any) criteria.or = filters.from_any.map((from) => ({ from }));
  }
  if (filters.text) criteria.text = filters.text;
  if (filters.since) criteria.since = new Date(`${filters.since}T00:00:00Z`);
  if (filters.before) criteria.before = new Date(`${filters.before}T00:00:00Z`);
  if (filters.unseen !== undefined) criteria.seen = !filters.unseen;
  if (filters.flagged !== undefined) criteria.flagged = filters.flagged;
  if (filters.answered !== undefined) criteria.answered = filters.answered;
  if (filters.larger_than) criteria.larger = filters.larger_than;
  if (filters.smaller_than) criteria.smaller = filters.smaller_than;
  return criteria;
}

/** Conditions IMAP cannot express; null when the provider's answer is already exact. */
function localFilter(filters: SearchFilters): ((summary: MessageSummary, structure: unknown) => boolean) | null {
  const tests: ((summary: MessageSummary, structure: unknown) => boolean)[] = [];
  const { has_attachments: attachments, attachment_name: fileName } = filters;
  if (attachments !== undefined) tests.push((summary) => summary.has_attachments === attachments);
  if (fileName) {
    const wanted = foldText(fileName);
    tests.push((_summary, structure) =>
      analyzeStructure(structure as Parameters<typeof analyzeStructure>[0]).attachments.some((a) =>
        foldText(a.filename ?? '').includes(wanted),
      ),
    );
  }
  if (filters.accent_insensitive) {
    const text = (list: MessageSummary['from']) => foldText(list.map((a) => `${a.name ?? ''} ${a.address ?? ''}`).join(' '));
    const contains = (value: string | undefined, haystack: (summary: MessageSummary) => string) => {
      if (!value) return;
      const wanted = foldText(value);
      tests.push((summary) => haystack(summary).includes(wanted));
    };
    contains(filters.from, (s) => text(s.from));
    contains(filters.to, (s) => text(s.to));
    contains(filters.subject, (s) => foldText(s.subject ?? ''));
    if (filters.cc) {
      // Summaries carry no cc list, so this one stays with the provider.
      throw new AppError('VALIDATION_ERROR', 'cc cannot be combined with accent_insensitive');
    }
    const any = filters.from_any?.map(foldText);
    if (any) tests.push((summary) => any.some((wanted) => text(summary.from).includes(wanted)));
  }
  return tests.length ? (summary, structure) => tests.every((test) => test(summary, structure)) : null;
}

function openCursor(sealer: TokenSealer, cursor: string, key: string, query: string): CursorState {
  const invalid = () => new AppError('CURSOR_INVALID', 'The cursor is invalid or expired; start a new search');
  let state: CursorState;
  try {
    state = sealer.openJson(cursor) as CursorState;
  } catch {
    throw invalid();
  }
  if (state.k !== key || state.q !== query || state.x < Date.now()) throw invalid();
  return state;
}

/**
 * Walks each folder through bounded UID ranges, newest or oldest first. The whole mailbox is never
 * listed; when the budget runs out the caller gets a cursor and partial coverage.
 */
export async function searchMessages(
  connection: ReadOnlyImapConnection,
  sealer: TokenSealer,
  request: SearchRequest,
  signal: AbortSignal,
): Promise<SearchResult> {
  const { binding, folders, filters, limit } = request;
  const oldest = request.sort === 'oldest';
  const budget = request.budget ?? { candidates: CANDIDATE_BUDGET, chunks: CHUNK_BUDGET };
  const criteria = toCriteria(filters);
  const keep = localFilter(filters);
  const query = sha256(
    JSON.stringify([binding.tool, binding.accountId, binding.revision, folders, filters, oldest]),
  );
  let state: CursorState;
  if (request.cursor) {
    state = openCursor(sealer, request.cursor, binding.keyId, query);
  } else {
    const positions: Position[] = [];
    for (const folder of folders) {
      const status = await connection.status(folder);
      positions.push({ v: status.uidValidity, lo: 1, hi: status.uidNext - 1 });
    }
    state = { k: binding.keyId, q: query, s: positions, i: 0, x: Date.now() + CURSOR_TTL_MS };
  }

  const items: MessageSummary[] = [];
  const warnings: string[] = [];
  let candidates = 0;
  let chunks = 0;
  const exhausted = () => candidates >= budget.candidates || chunks >= budget.chunks;
  const done = (position: Position) => position.lo > position.hi;

  while (state.i < folders.length && items.length < limit && !exhausted()) {
    const position = state.s[state.i]!;
    const folder = folders[state.i]!;
    if (done(position)) {
      state.i += 1;
      continue;
    }
    await connection.withMailbox(folder, async (mailbox) => {
      if (mailbox.uidValidity !== position.v) {
        throw new AppError('CURSOR_INVALID', 'The folder was rebuilt on the server; start a new search');
      }
      if (mailbox.exists === 0) {
        position.hi = 0;
        return;
      }
      let width = FIRST_CHUNK;
      while (!done(position) && items.length < limit && !exhausted()) {
        signal.throwIfAborted();
        const low = oldest ? position.lo : Math.max(position.lo, position.hi - width + 1);
        const high = oldest ? Math.min(position.hi, position.lo + width - 1) : position.hi;
        const found = (await mailbox.search({ ...criteria, uid: `${low}:${high}` }))
          .filter((uid) => uid >= low && uid <= high)
          .sort((a, b) => (oldest ? a - b : b - a));
        chunks += 1;
        let examined = 0;
        while (examined < found.length && items.length < limit && candidates < budget.candidates) {
          const size = keep ? FILTERED_BATCH : Math.min(limit - items.length, MAX_BATCH);
          const batch = found.slice(examined, examined + Math.min(size, budget.candidates - candidates));
          candidates += batch.length;
          const fetched = new Map((await mailbox.fetch(batch, SUMMARY_QUERY)).map((m) => [m.uid, m]));
          for (const uid of batch) {
            if (items.length >= limit) break;
            examined += 1;
            if (oldest) position.lo = uid + 1;
            else position.hi = uid - 1;
            const message = fetched.get(uid);
            if (!message) continue;
            const summary = toSummary(binding.accountId, folder, position.v, message);
            if (keep && !keep(summary, message.bodyStructure)) continue;
            items.push(summary);
          }
        }
        if (examined >= found.length) {
          if (oldest) position.lo = high + 1;
          else position.hi = low - 1;
        }
        width = Math.min(width * 2, MAX_CHUNK);
      }
    });
    if (done(position)) state.i += 1;
  }

  const remaining = state.s.slice(state.i).some((position) => !done(position));
  if (remaining && items.length < limit && exhausted()) {
    warnings.push('SEARCH_BUDGET_REACHED: results are partial; continue with next_cursor or narrow the filters');
  }
  const headerText = filters.from || filters.to || filters.cc || filters.subject || filters.from_any;
  if (filters.text || (headerText && !filters.accent_insensitive)) {
    warnings.push('Text matching is performed by the mail provider and may differ for non-ASCII text');
  }
  // Pages that span folders read as one timeline.
  if (folders.length > 1) items.sort(byDate(oldest));
  state.x = Date.now() + CURSOR_TTL_MS;
  return { items, next_cursor: remaining ? sealer.sealJson(state) : null, warnings };
}

export const byDate = (oldest: boolean) => (a: { internal_date: string | null }, b: { internal_date: string | null }) =>
  (oldest ? 1 : -1) * (a.internal_date ?? '').localeCompare(b.internal_date ?? '');
