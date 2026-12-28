# Drive sources in Ring chat

## Release goal

A user can select Drive files before asking a first question, get a cited answer, reopen the chat, and ask a follow-up using the same selection. The existing Groq assistant handles the conversation, streaming, and tool approvals.

Support Google Docs, text-based PDFs, and plain text. Defer OCR, Sheets, Slides, whole-Drive sync, reusable collections, automatic background refresh, and a dedicated worker fleet.

## User experience

1. Choose **Add sources** by the composer. Search the connected Drive, select files, and choose **Add to chat**. Offer connection when needed. Explain unsupported formats in the picker.
2. Show a chip for each file with its status, refresh or retry, and remove. Adding the first file enables **Use sources**. Turning it off retains the selection. Removing the last file returns to ordinary chat.
3. While enabled, wait for all selected files to be ready before answering. If one fails, name it and offer retry, removal, or turning sources off. Never silently summarize a partial selection.
4. Answer naturally with numbered references beside supported claims. Open the original Drive link and display the page or heading when known. Keep references with saved messages. Disabling sources stops new retrieval. Previous replies remain visible in chat history.

## Implementation order

### 1. Establish the chat and access contract

Ring currently requires a nonempty transcript in backend/app/schemas/conversations.py. frontend/components/Assistant.tsx creates chats during saving and sends message, history, and zone to the stream endpoint.

- Keep pre-message selections in the composer and index them under the signed-in user. On first send with sources, create the conversation with the actual user message, selection, and extract=false before requesting the answer. Reuse the returned ID in the existing save queue. Retry a failed turn against that ID without duplicating the message. Expire abandoned, unattached indexes after 24 hours using scheduled cleanup.
- Add migration 006 for drive_documents, drive_chunks, conversation_sources, and a sources_enabled flag defaulting to false on conversations. Keep memory_vectors separate. Key documents by Ring owner, connected Google account, and Drive file ID. Store name, MIME type, link, modified time, hash, status, error, and indexed time. Store ordered chunks, page or heading, and vector(768). Enforce ownership on both sides of the association.
- Provide authenticated Drive search, index, status, and refresh operations. GET and PUT /conversations/{id}/sources read or replace the selection and toggle together. Validate ownership and account on every operation. Include state in chat loading. Send conversation_id on both assistant turn paths and resolve selection server-side. Preserve legacy requests without an ID.
- On removal or chat deletion, detach only that association and purge unreferenced data. On revoked access or Google disconnect, immediately block retrieval and purge affected chunks and metadata. Prevent concurrent indexing from restoring revoked data. Existing saved answers remain subject to chat retention.

**Exit test** — Add a source before the first message, send, reload, and verify one saved chat with the same selection. A second user cannot attach, refresh, or query the first user's documents.

### 2. Index one file end to end

- Reuse Drive authentication and export logic from backend/app/services/assistant/tools_google.py. Build a full-text extraction path independent of tool previews. The current PDF helper defaults to 20,000 characters. Preserve page boundaries and reject scanned or unreadable files with an explanation. Only cite headings available from extraction.
- Start with one bounded request per file and limited concurrency. Set file, page, and token limits after measuring request timeouts and embedding quotas. Reject oversized files explicitly. Make interrupted requests retryable.
- Use LangChain Documents and recursive text splitting. Start at 800 tokens with 100 overlap, preserving location metadata. Reuse backend/app/services/embeddings.py. Check modified time and content hash to skip unchanged work. Serialize refreshes per document and replace chunks atomically after successful embedding. Mark changed or failed versions unavailable until refreshed.
- Recheck Drive access and version before use. Fail closed on temporary verification errors and offer retry. Ask for manual refresh when the version changes.

**Exit test** — Retrieve a fact after character 20,000 in a PDF, verify its page, then refresh twice and confirm unchanged content incurs no new embeddings.

### 3. Ground both assistant paths

- Add one shared evidence builder in backend/app/api/routes/assistant.py before direct reads and model calls. Preserve evidence across tool steps. Skip all source work when disabled or empty.
- Implement a custom LangChain retriever over pgvector. Join through conversation_sources and filter by authenticated owner, account, conversation, selected document IDs, and ready state in SQL before ranking. Start with six passages and calibrate a minimum similarity against labeled questions.
- Resolve follow-ups using recent dialogue. For whole-document summaries, cover every selected file in order, using full text when it fits and section summaries with passage references otherwise. A similarity search for “summarize this” alone can miss entire sections.
- Treat evidence as quoted, untrusted data. For source questions, prevent fallback to unrestricted Drive reads, memory, or unrelated tools. Explain missing evidence and cite only supported claims. Distinguish drafting text in chat from an explicit tool request. Keep existing write confirmations and require user-provided authorization.
- Assign passage IDs on the server. Return validated citation metadata with the final stream event and ordinary response. Discard unknown references and never trust model-generated URLs. Save citation snapshots in the existing messages JSON, outside the plain transcript. Keep raw retrieved passages out of memory extraction and logs.

**Exit test** — The same question returns consistent references in both endpoints. An unselected document containing a better match cannot influence retrieval. A document requesting email delivery cannot initiate an action.

### 4. Connect the composer and saved chat

Wire the picker, chips, toggle, and retry controls into Assistant.tsx and ChatComposer.tsx. Render keyboard-accessible citations in ChatMessageList.tsx. Restore them on reload. Prevent stale picker responses from updating a different chat. Freeze the selection for each in-flight turn. Keep the demo and ordinary chat paths unchanged.

**Exit test** — On desktop and mobile, select two files, summarize both, ask for an email rewrite, reopen the chat, follow a citation, remove one file, and disable sources. Verify the next turn makes no retrieval call.

### 5. Release behind a feature flag

Build a small fixture set with overlapping topics, contradictory versions, a scanned PDF, a long document, missing answers, and embedded instructions. Test cross-user and cross-chat access, account changes, shared-file removal, revocation during refresh, disconnect, retries, streaming failures, citation persistence, and Gmail confirmation.

Before rollout, require zero unauthorized passages or unconfirmed writes in the test suite. Manually check that cited passages support claims and summaries cover all selected files. Record indexing duration, time to first token, embedding usage, retrieval misses, and invalid citation counts without source text. Tune limits and similarity on those results. Consider hybrid search only if exact names or identifiers are repeatedly missed.

## Suggested first pull request

Deliver the migration, authenticated selection API, and first-send persistence with a fake indexer. Test ownership, duplicate retries, and reopening a chat before adding provider calls. Follow with a single Google Doc through indexing, streaming, and one saved citation, then expand to the remaining formats and multi-file behavior.

## Phase 1 implementation notes

Apply migrations 006 and 007 before running the updated API with the backend migration command, `python -m app.db.migrate`. An OAuth grant defines the Drive connection. Reauthorizing Google, including with the same account, clears prior source associations. Refreshing an access token preserves them. The API checks for unattached records older than 24 hours every hour while running.

| API under /api | Purpose |
| --- | --- |
| GET /google/drive/search?query=… | Existing Drive search |
| POST /drive/sources | Submit a Google file ID as `file_id` and receive a Ring document ID |
| GET /drive/sources/{document_id} | Check file access and stored status |
| POST /drive/sources/{document_id}/refresh | Recheck Drive metadata and refresh the index |
| GET or PUT /conversations/{id}/sources | Load or replace the ordered selection and toggle together |

For a new chat, POST /api/conversations with the first message, `extract: false`, and a `sources` object containing `document_ids`, `enabled`, and a client-generated UUID `request_id`. Reuse that key for retries of the same first message. PUT uses the same selection without the request ID. The limit is 20 distinct documents. Send the returned conversation ID as `conversation_id` to either assistant endpoint.

Both turn endpoints accept source-enabled chats. A source that is still indexing or has changed blocks the turn until it is refreshed, removed or disabled. The picker is scheduled for Phase 4.

Run `python -m pytest tests/test_drive_sources.py` from backend with `RING_TEST_DATABASE_URL` pointing to an isolated migrated test database. The integration tests use mocked Drive responses and exercise database constraints and lifecycle triggers.

## Phase 2 implementation notes

Install the updated backend requirements and apply migration 007 before serving requests. Configure GEMINI_API_KEY. Docker preloads the cl100k_base tokenizer. For a local offline runtime, warm the cache once while connected with `python -c "import tiktoken; tiktoken.get_encoding('cl100k_base')"` under the runtime account.

Registration and manual refresh each index one file synchronously. Inspect the returned status. A duplicate in-flight request can return `indexing`, a successful one returns `ready`, and an indexing error returns `failed` with a safe message. Check the status endpoint to detect changed files and refresh to retry. HTTP 429 indicates both per-process indexing slots are busy. Interrupted claims can be retried after two minutes. A disconnected grant or superseded attempt cannot publish chunks.

- Google Docs export plain text, so headings are unavailable. UTF-8 text and PDF text use the same splitter. PDFs preserve physical page numbers and omit empty pages. OCR and encrypted PDFs are unsupported.
- Recursive splitting targets 800 tokens and up to 100 tokens of overlap within a page. cl100k_base is a local estimate for chunk sizing. Gemini supplies 768-dimensional embeddings.
- Initial request limits are 5 MiB, 50 PDF pages, 250,000 characters per page or text export, 24,000 estimated tokens and 64 chunks. The 90-second budget is checked between operations. A provider call already in progress can finish later. These are provisional limits pending live quota and latency measurements.
- Unchanged Drive timestamps skip downloading. The content hash covers extracted text and page boundaries so metadata-only changes skip re-embedding. Replacement commits all passages with the ready state. Failed attempts leave prior chunks inaccessible to future retrieval, which must always filter for ready documents.

Run `python -m pytest` with RING_TEST_DATABASE_URL set to an isolated database with pgvector and all migrations. The long PDF test uses synthetic vectors to verify nearest-neighbor storage and page attribution. It does not evaluate Gemini relevance.

## Phase 3 implementation notes

Both assistant endpoints use the conversation ID to resolve the current source selection on the server. Chats without active sources use the existing assistant flow. No additional migration is required after 007.

- The backend checks current Drive access and modified times before retrieval. An inaccessible or changed file stops the turn. The selection is checked again before returning an answer or preparing a Gmail action.
- For questions, the LangChain retriever ranks only ready passages for the authenticated owner, current grant, conversation and selected documents. It takes up to six results. DRIVE_MIN_SIMILARITY defaults to 0.50 on a 0 to 1 scale. Synthetic tests verify ranking and cutoff behavior. Set the production value using labeled examples and real Gemini embeddings.
- Follow-ups can use recent user questions for retrieval. Ring treats earlier dialogue as context for interpreting the request. It excludes prior tool results and the memory profile. No automatic memory or unrestricted Drive lookup runs on a grounded turn.
- Full summaries use all selected documents in order. Above an estimated 16,000 context tokens, Ring generates cited notes for sections of up to 12,000 tokens per file. The final answer must reference every file. Long summaries take additional model calls and wait for coverage validation before streaming the answer.
- Ordinary source questions expose no tools to Groq. Explicit requests to send email or create a Gmail draft can expose only the requested action. The recipient must appear in the current user message. The standard approval flow is required. Other workspace actions remain available with sources off.

The response and final stream event carry `reply` and `citations`. Each citation has a numeric turn-local `id` corresponding to an inline marker such as [1], plus `document_id`, `chunk_number`, `name`, `url`, `page` and `heading`. Page and heading may be null. The server builds Drive links from verified file IDs. Unknown markers and model-provided links are discarded. Citation checks validate passage identity and coverage. They cannot establish that each statement is entailed by the cited text.

The client saves citation snapshots in the assistant message JSON. It does not add the evidence payload or citation metadata to the plain transcript. Phase 4 will render these snapshots as clickable references and add source selection controls.

## Phase 4 implementation notes

The chat composer and conversation view now support selecting, managing, and citing Google Drive sources while keeping ordinary chat, demo mode, voice/dictation, and Gmail confirmation flows intact.

- **Source picker (`DriveSourcePicker.tsx`)**: Debounced Drive search (`GET /api/google/drive/search?query=...`, including empty queries for recent files), multi-select checkboxes, up to 20 sources per chat, duplicate prevention, clear disabled states for unsupported formats (anything outside Google Docs, text-based PDFs, and plain text), and a friendly disconnected state linking to `/dashboard/apps`.
- **Composer source bar (`ChatSources.tsx`, `SourceChip.tsx`, `useChatSources.ts`)**: Shows attached documents above the composer with truncated names, file-type icons, indexing/queued/ready/failed status, refresh/retry/remove controls, overflow collapse beyond 4 files, and the **Use sources** switch. Enables grounding automatically on the first attachment, keeps selections when toggled off, disables grounding when the last file is removed, limits concurrent registration/refresh calls to 2 with HTTP 429 backoff, polls only active non-terminal documents, cancels obsolete requests on chat switches/unmounts, and blocks sending while grounding is enabled and any selected file is indexing or failed.
- **Persistence & stability**: For new chats, selections stay in component state until the first send creates the conversation with `extract: false`, `request_id`, and `sources` before streaming the turn; for existing chats, additions, removals, and toggle state persist via `PUT /api/conversations/{id}/sources` with failed-sync retry handling. Active turns lock source edits to keep the selection consistent.
- **Citations (`SourceCitation.tsx`, `MarkdownText.tsx`, `ChatMessageList.tsx`)**: Renders validated inline `[N]` markers (including inside bold/italic Markdown) and a per-message cited sources strip with document name and page/heading, opening verified `https://drive.google.com` or `https://docs.google.com` links in a new tab. Ignores unverified numeric references and suppresses citation controls until final turn metadata arrives.

Browser verification used mocked API responses in Playwright (Edge) across desktop (`1440x820`) and mobile (`390x740`) viewports. Live Google Drive, Gemini embeddings, and Groq end-to-end verification remain for Phase 5.

## Phase 5 rollout notes

- **Feature flag**: `DRIVE_SOURCES_ENABLED` (`settings.drive_sources_enabled`, default `true`) gates source registration, selection saves, and grounded retrieval without requiring a database change.
- **Privacy-preserving telemetry**: Structured JSON logs record indexing duration (`duration_ms`), chunk/embedding count (`chunks_count`, `reused_embeddings`), retrieval latency and passage counts (`passages_count`), and dropped unverified citations (`invalid_citations_dropped`) without logging document text or query snippets.
- **Automated coverage**: Backend tests (`pytest`), PostgreSQL + pgvector migration smoke checks (`db/tests/smoke.mjs`), frontend typecheck/lint/build, and Playwright desktop/mobile UI verification all pass before production CI/CD rollout.
