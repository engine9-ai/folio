# Folio
## Product and functional specification

> **Status.** This is the working specification as finalised in the 2 November 2026 product conversation. It supersedes the earlier draft. It remains a living document: where a decision here conflicts with an earlier idea, this document wins. Scope for the first release is in [section 19](#19-version-1-scope-and-deferred-work).
>
> **Changes on 16 December 2026 (client waiting):** only a client message that asks something of the team starts the client-waiting clock (5.7.1). A message may say whether it needs a reply (`reply`), set by a host's model, an agent or a person ("No reply needed"); without it, readers look for a question or a request, and the message that opens the thread counts. A team update that records talking with the client (`client_contact`: a meeting, a call) counts as an answer. `clientThread()` gains `waiting: "none"` (the client wrote last and asked nothing) and `ask`, the message the client waits on.

> **Changes on 19 December 2026 (departments):** a host may say which folder holds its clients' folders, and which top-level folders are internal (3.1.1), so a client need not be a top-level folder. Nothing in the portable format changes.
>
> **Changes on 23 December 2026 (an email goes to whoever is on it):** an email draft's `to` and `cc` may name anyone by address, on the folio's CC list or not (5.7.3). Sending it is what adds people: clients on the email who were not on the list join it, so their answers are theirs; a teammate copied on one email gets that email only. A draft adds nobody. `folio.replyAll()` gives the people on the newest client email, whom a new draft goes to when nobody says. The reason is a rule for all of 5.7: where Folio handles email, it behaves as people expect email to (**Email first**).
>
> **Changes on 19 December 2026 (content):** a folio with no status has a name, **content** (2, 4.3; GUIDE.md "Content: a folio that is not work"). The format is unchanged: no status is still the only marker, with no type or field for it.
>
> **Changes on 17 December 2026 (Backlog is a person's decision):** agents never put a folio in `backlog` on their own judgment, internal and product-feedback folios included (GUIDE.md "Backlog is a decision, made by a person"). A host's agent tools may refuse `backlog` unless the call names the person who decided it; folio-server's `create_folio` and `update_folio` take `decided_by` and note the decision in the folio's conversation.
>
> **Changes on 16 December 2026 (times):** every time in a folio is stored as an ISO 8601 timestamp in UTC, in one canonical form (3.4.1). Times a caller gives must carry their zone; times from other systems are converted to UTC where they come in.
>
> **Changes on 16 December 2026 (new sub-folios start Active):** a folio created inside another starts `active`, as a top-level one does, unless a status is given (one inside a folio with no status still starts with none). Backlog is always a decision (GUIDE.md). A folio created with a description and no one-line `summary` takes the description's first sentence (3.3).
>
> **Changes on 15 December 2026 (the folio's summary):** a folio may carry a **summary** in `summary.json` (5.10): where the work stands, each person's open items with the message they came from, and whether `README.md` is still right. Agents rewrite it whenever they post; a host's model may refresh it after people's updates. It is for the team: like every file, a client never sees it. It takes over the job `CONTEXT.md` was described as doing (3.3), which is now optional longer notes. Messages follow a writing rule: a one-line headline first, and each ask on its own line as "For <name>: …" (5.10.1). `folio.json`'s `summary` stays the one line saying what the folio is.
>
> **Changes on 15 December 2026 (unknown senders):** an email to a folio from someone with no access may be filed there **pending** rather than held elsewhere: in the conversation, but out of the client thread and its timing until a person accepts it (`acceptEmail`, 8.1.4).
>
> **Changes on 14 December 2026 (email addresses):** the email channel (5.7.5) may name `address`, the address the team writes to the client from (`{ "type": "email", "address": "support@example.org" }`), set on the client's folder or the folio and inherited like `name`. Which addresses a deployment has, and each one's rules (the From name, the footer, whether Folio sends or the team sends from its own mailbox, whether a new email to it opens a folio), are the host's; the folio only names one. A folio still has one channel: changing its address changes where its later email comes from, and its older addresses keep reaching it.
>
> **Changes on 11 December 2026 (Cc on client emails):** an email draft may name `cc`, CCs on the folio (client or team) put on the email's Cc line rather than To; the message sent records `cc` beside `to` (5.7.3).
>
> **Changes on 11 December 2026 (client channels):** a folio has a **client channel** (5.7.5): where the conversation with the client happens (email, an Asana task, a Slack thread, ...), set on the client's folder or the folio (`channel`) and inherited, nearest winning; none set is email. Each channel is defined once (`src/channels/<id>.js`): whether its messages have a subject, whether they go to the client contacts or to one place (the task), and how a message for it is written. **One channel, and one task or thread, per folio**: every draft and message of a folio uses them, and work that needs another is a sub-folio. A host delivers to a channel itself (**connected**) or a person or agent posts there and marks the draft sent (**manual**). A draft is written for its folio's channel; a channel without subjects refuses one. `markDraftSent` records the folio's channel and thread (`delivery: { channel, mode: "manual", ref? }`); what the client wrote on a manual channel is copied in with `recordClientReply`, so the client thread and its timing stay whole. Marking a draft sent delivers nothing, so it is not limited to the client approvers (5.7.3).
>
> **Changes on 8 December 2026 (checklists are sub-folios):** checklists are retired (5.9). Each thing to tick off is a sub-folio, usually of type `action`; ticking it is its status (`completed`; unticked is `backlog`, or `active` when reopened). Adding to a checklist is refused with a pointer to sub-folios. Older README checklists are turned into sub-folios with `checklistToFolios`. A sub-folio inherits who can open its folio.
>
> **Changes on 8 December 2026 (no status):** a folio may have **no status** (4.3). It is not on a board and is not counted as work: its readiness is `none`, and it is shown much like a folder that has a conversation, files and sharing. Folio has no separate concept for this (no type, no "tracking"): the status is simply absent from `folio.json`, and people add or remove one. A folio created inside one with no status starts with none. Waiting on the client and the client's answer change only `waiting_on` on such a folio.
>
> **Changes on 1 December 2026 (client answers in sub-folios):** a sub-folio that asks the client something owns that exchange (5.7.4). A draft sent from someone's own mail is marked sent (`markDraftSent`), not left awaiting approval beside a note (5.7.3). Sending a question can set the folio waiting on the client (`waiting_on: "client"`, status Waiting), and the client's answer clears it and reopens the folio, even from Done. A reply that names no folio address finds its folio by its thread or a `[fol-…]` subject tag (8.1.3).
>
> **Changes on 24 November 2026 (email):** an email in `comms/` is a short **record** (`*.email.json`: headers, what the sender wrote without quoted history and signatures, a summary, its attachments), and **the email itself is in `sources/email/`**, with each attachment kept once as a file in `attachments/<email>/` and replaced inside the email by a pointer to it (8.1). The conversation stays small enough to read whole however long a thread or large an attachment. A summary says who wrote it: the person or agent who filed the email, or the host's model (8.1.1). An email can be filed from its fields (`folio.addEmail`) by tools that read mail through an API rather than as messages (8.1.2). Emails filed earlier, as an `.eml` in `comms/`, are still read.
>
> **Decision on 14 November 2026 (language):** Folio says "client" for who the work is for, both the organisation (a top-level folder and its sub-folders) and its people; "account" is not a Folio concept and no `account_id` is stored (2.3).
>
> **Changes on 13 November 2026 (client view):** what a client may see of a folio is defined (5.7.2): the client thread only, with messages kept from the client listed in `comms/hidden.json`. An email forwarded in by the team counts as the client's when the message it forwards came from outside the team.

> **Changes on 11 November 2026 (team and client):** a folio's CC list has **two buckets** (5.7). The **team** (staff, closely integrated partners) hears everything said in the folio, internal notes included; the **client** hears only messages deliberately sent to them, and a message records exactly which client contacts it went to (`to`). A CC is a client unless put on the team. What was sent to the client and what came back from them form the **client thread**, interleaved with the team's conversation but with its own timing: who is waiting on whom, and since when (3.1.2, 5.7.1). `internal` on messages is replaced by `to`.
>
> **Changes on 10 November 2026:** **work is only folios**: work is folios inside folios (**sub-folios**). `ticket` is an ordinary type, nothing special; a sub-folio has no type unless given one. Support for layouts from before 1.0 (`upgradeLayout`, `sources/email/`, `sources/uploads/`) is removed; there are no such folios. On a folio's page the folios inside it are listed in the side column (13.2). **Priority is removed** as a concept. Urgency is in the eye of the beholder; status, target dates, blockers and tags carry what a team needs. A `priority` field written by hand is kept untouched as an unknown field (3.4); Folio does not read, set, validate or show it, and imports do not derive one.
>
> **Changes on 9 November 2026 (CC):** every folio keeps its own **CC list** of people and channels kept informed: email addresses, Slack channels and people, phone numbers for SMS, or any other channel (5.7). The list lives in `folio.json`; **delivering** to it is an optional add-on of each hosting deployment, configured there and never in the folio. A message that comes back from a CC is credited to that person or channel (3.1.2).
>
> **Changes on 7 November 2026:** a content policy (3.7) with [GUIDE.md](GUIDE.md) as its user guide: no credentials, card, bank or Social Security numbers; client contacts are fine, other people's personal data is anonymised; code is referenced, not copied. Data files and logs are summarised, with personal data masked by `@engine9/pii-classifier`, and the originals held in temporary storage (8.4.1). Repository entries may record `references` to releases, pull requests, issues and commits (3.2.1).
>
> **Changes in 1.0 (9 November 2026):** **work is folios inside folios** (5). Type, tags, owner, blockers and readiness are fields of every folio (5.1, 5.2); every change to `folio.json` is recorded (5.4); imports create folios (4.4.1).
>
> **Changes on 6 November 2026:** adding anything to a folio goes through one routing rule owned by the library (8.6), used by drag and drop, uploads, the CLI and email forwarding; email forwarding to a folio's address is in version 1 (8.1); permissions live only in the hosting service (11.1).
>
> **Changes from the draft:** git repository listing is a core part of the folio model (3.2.1); Slack capture is out of version 1; the preview-isolation requirement is kept but its implementation is a tracked TODO; hosting is a single production environment at `folio.engine9.ai`.

**Purpose:** A shared, human-operated workspace for bounded pieces of work, customer communication, feedback, evidence, and deliverables. Folios are understandable and usable by people and by external AI agents.

**Foundational definition:** **A folio is a folder.** Its files are the complete, portable record of the work. The Folio application organises, protects, presents, and updates those files; it does not define their existence.

---

## 1. Product vision

Teams supporting multiple accounts need somewhere to hold the complete context for a piece of work. That work may be a brief support request finished in an afternoon, a website review lasting two weeks, or an ongoing engagement spanning several months. The same workspace should accommodate all three without requiring the account to adopt a heavyweight project-management system.

A folio brings together a description of the work, the work inside it (as folios), relevant correspondence, decisions, files, feedback, deliverables, previews, and references to external tools. People should be able to understand what is happening at a glance, and an authorised agent should be able to examine and update precisely the same record.

A folio is not a chat transcript, a database row, an AI-agent session, or a GitHub repository. Those things may interact with a folio, but none should be necessary to understand it.

### 1.1 Product promises

1. **Portable by design.** Copy a folio folder and its meaningful history comes with it. Its ordinary files can be opened and edited without the Folio service.
2. **Human-led.** Humans own objectives, decisions, priority, approvals, and customer relationships. AI tools assist through well-defined access rather than operating an independent project system.
3. **Outcomes first.** Folios, and folios inside them, are the customer-facing units of work. Fine-grained execution steps may be numerous but need not become folios.
4. **Evidence before inference.** Important claims, feedback, decisions, and status changes can be traced to their original source.
5. **Integration without lock-in.** A folio may connect to many GitHub repositories and MCP services; unavailable integrations do not make its stored content unreadable.
6. **One record, many interfaces.** The browser, file tools, and MCP clients see the same folio content and follow the same access rules.
7. **Appropriate scale.** The system should be as comfortable with one folio and three files as with hundreds of folios inside it and months of correspondence.

### 1.2 Intended users

- **Client managers and support staff** collect requests, communicate status, gather feedback, and coordinate work.
- **Engineers and designers** investigate issues, work across repositories, publish artifacts, and request review.
- **Client stakeholders and invited reviewers** inspect selected work, preview deliverables, and submit feedback.
- **External AI agents** use permitted MCP capabilities to read context, organise evidence, propose changes, or update approved folio files.
- **Platform administrators** manage membership, access, integrations, and operational policy without owning the folio's substantive content.

### 1.3 What Folio is not

Folio is not a full CRM, shared email inbox, issue tracker for every engineering change, general-purpose web host, source-code repository, or native AI chat application. It should integrate with specialised systems without duplicating them unnecessarily.

---

## 2. Language and conceptual model

The application uses clear, stable terminology.

| Term | Definition |
|---|---|
| **Client** | Who the work is for, in both senses: the organisation (a folder: top-level, or one of the clients' folders in a department, 3.1.1; with sub-folders for its parts or sub-accounts) and the people on its side (the client CC list, the client thread, the client view). See 2.3. |
| **Folio** | One self-contained folder. With a status, it represents a bounded body of work; without one, it is content (4.3). |
| **Content** | A folio with no status: something kept and updated rather than finished, such as a guide, a catalogue entry or reference notes. It is never open work (4.3). |
| **Folio type** | Why a folio exists: a project, a request, a bug, a support request, a review... A folio may have no type. `task` is not a folio type (5.8). |
| **Relationship** | A connection between folios, such as blocked by, related, or discovered from. |
| **Execution record** | Optional fine-grained steps, actions, or agent runs undertaken to advance a folio; not a folio itself. |
| **Task** | One run of a well-defined piece of work on an execution platform (an engine9 worker method or flow): a definite name, options and output, in a known environment, that completes or fails within a time window. Run elsewhere; the folio keeps a copy of what was asked and what came of it (5.8). |
| **Source** | Original evidence, such as an email, a Slack discussion, a submitted form, a captured GitHub item, or a document. |
| **Feedback form** | A defined set of questions used to solicit responses about a folio or a particular artifact. |
| **Feedback response** | A preserved answer to a published form. |
| **Artifact** | A deliverable or reviewable output, including documents, images, exports, or static website previews. |
| **Decision** | A consequential choice and the rationale and evidence behind it. |
| **Connection** | An association with a repository, MCP server, Slack context, or other external service. |
| **Preview** | A safe, viewable representation of an artifact or an explicitly linked external deployment. |

The normal hierarchy is:

**Folders → Folios → Folios inside them / Communications / Feedback / Artifacts / Files / Decisions / Sources**

Work is broken down by putting folios inside folios (5). A folio need not contain any if it is being used to collect materials or share a deliverable.

### 2.1 Folio identity

Each folio has a stable identifier, a human-readable title, and optionally a convenient folder name. Its identifier stays the same when the folder is renamed or moved. The folder name is not a permission boundary or a permanent identifier.

A folio sits in a host's folder tree (inside a top-level folder, 3.1.1) *for purposes of hosted access*. Where it sits is not intrinsic to its portable contents. Importing the folder elsewhere should require an explicit new hosting and access decision.

### 2.2 Human-readable language

Prefer labels such as **Open Folio**, **New Folio**, **Waiting on Feedback**, **Preview**, **Decision**, **Related Files**, and **Ready to Work**. Avoid developer-only language in the ordinary customer experience. In particular, a folio of work is not interchangeable with an internal action, command, or agent execution step.

### 2.3 Decision: "Client", not "Account" (14 November 2026)

Folio says **client** for who the work is for, and does not use **account** as a Folio concept. This is an explicit
decision, made after weighing a rename of every "client" to "account" (engine9's usual word).

- **"Account" is too rigid.** In engine9 an account is a hard record with an `account_id`, and a client often has
  several (one parent, many sub-accounts). In Folio the organisation is a folder: one folder for the client (3.1.1),
  sub-folders for its parts or sub-accounts, as deep as needed. Which engine9 account a folder corresponds to is
  implied by the folder, not stored as a hard id; Folio keeps no `account_id`. (If a hard link is ever needed, an
  optional per-folder file holding external ids is the place for it; not built.)
- **"Account" does not read well for people.** Folio needs a word for the people on the other side as much as for
  the organisation: "client waiting", "message client", the client thread, the Client role and access level, the
  client view. "Account waiting" or "Tim is an Account" does not read; "an Account role" sounds like a whole
  organisation, not a person.
- **"Client" does both jobs.** It names the organisation (the client's folder) and its people (the client's
  contacts, what they see, how long they have waited) without a second word. Inside the team, "client" also reads
  correctly for nonprofit and agency work, where the people served are clients of the team.

Where engine9 systems speak of accounts, a client's folder (or one of its sub-folders) is the
corresponding place in Folio. Folio's own deployment still lives in an engine9 account (`E9_ACCOUNT_ID`); that is
hosting, not a Folio concept. Interfaces say "client" for that folder (for example "All clients" when
filtering a person's folios).

---

## 3. The folio as a portable folder

The folio folder is the authority for everything describing the work: identity, title, summary, status, the work inside it, decisions, feedback, correspondence, and artifacts. A service may cache or display these facts, but it cannot replace the files as the source of truth.

### 3.1 Illustrative directory structure

```text
folios/
  customer-portal/
    folio.json
    README.md
    summary.json                 where the work stands and whose move it is (5.10)
    AGENTS.md
    CONTEXT.md

    comms/                       every message, in time order (3.1.2)
      2026-11-02-134100-donate-button-broken-1a2b3c4d.email.json
      2026-11-09-153012-m-r-to-confirm-the-split.comment.json
      2026-11-09-160000-on-track-for-friday.update.json
      2026-11-09-161500-scanned-three-tables.agent.json

    sources/email/               each email itself (8.1)
      2026-11-02-donate-button-broken-1a2b3c4d.eml

    attachments/                 files people add: screenshots, documents, an email's attachments
      2026-11-02-donate-button-broken-1a2b3c4d/screenshot.png

    fix-mobile-redirect/         a folio inside the folio: one piece of the work (5)
      folio.json                 type, status, owner, blockers...
      README.md
      comms/
      attachments/

    decisions/
      DEC-001.json
      DEC-001.md

    feedback/
      forms/
        FORM-001/
          form.json
          versions/
      responses/
        RESPONSE-001.json
      attachments/

    artifacts/
      ART-001/
        artifact.json
        versions/
          001/
            ...files...

    tasks/                       well-defined work run elsewhere, one folder each (5.8)
      create-database/
        task.json                definition, environment, run ids, state, history
        output.json              the (small) result, when kept

    sources/                     references and evidence that are not messages
      data/                      summaries of data files and logs (8.4.1)
      links/
      github/

    notes/
    integrations/
      references.json
    history/
      changes/                   every change to folio.json (5.4)
      intake/
      imports/
    indexes/
```

The outer `folios/` folder is a collection of folio folders. The portable unit is **`customer-portal/` itself**, including all of its descendants (except folios nested inside it, 3.8). Where it sits in a host's folder tree (for example `acme/clients/customer-portal/`) is not part of the folio's own identity or contents.

The directory layout is a convention rather than a rigid empty scaffold. Only `folio.json` and `README.md` are required for a minimal folio. All optional directories can be absent until used. A folio created manually with those two files should be recognisable without a platform-generated database record.

### 3.1.2 Communications and assets

**All back-and-forth about the work lives in one folder, `comms/`**, whatever form it took: emails, comments, status updates, agents' reports, captured chats, and summaries. **The extension says what a message is**, and the name starts with its date and time, so the folder lists in order and a conversation reads top to bottom:

| File | Kind |
|---|---|
| `*.email.json` | An email: who sent it to whom and when, what they wrote, a summary, its attachments, and where the email itself is (8.1). Emails filed before 24 November 2026 are the `*.eml` (or `*.msg`) itself |
| `*.comment.json` | A comment |
| `*.update.json` | A status update |
| `*.agent.json` | What an agent did or found, in its own words |
| `*.chat.json` | A captured chat thread (Slack and the like) |
| `*.test.json` | One test attempt: what was tried, where, what was expected, what happened, and the result |
| `*.summary.md` | A summary that stands in for the messages before its date |

A message file is JSON: `{ "at", "kind", "author": { "type", "id", "name"?, "on_behalf_of"?, "channel"?, "workspace"? }, "via", "text", "attachments"?: [paths], "refs"?: [...], "test"?: {...}, "imported"?, "ref"?, "task"? }`. `task` is the folder of the task (5.8) a message is about.

**Evidence elsewhere: `refs`.** Any message may list records in other systems that it rests on, which the folio does not hold: a queue message, a hit or click id, a platform run, a log line, a ticket. Each is `{ "system", "id"?, "type"?, "url"?, "label"? }`, with a system (`engine9`, `cloudflare-queue`, `luminate`...) and an id, a url or both; at most 20. A ref is a pointer, like a repository listing (3.2.1): nothing is fetched or copied.

**Test attempts: `*.test.json`.** A message of kind `test` records one attempt at testing or reproducing something, so that a run of them reads as a test log: `"test": { "result": "pass" | "fail" | "partial" | "blocked", "tried"?, "url"?, "environment"?, "expected"?, "actual"? }`. `tried` is what was done, `url` where (http or https), `environment` which build, site or account, `expected` and `actual` what should have happened and what did. Its files (screenshots, recordings) are its `attachments`, and its evidence in other systems its `refs`. `text` is a one-line headline and any notes; written without one, it is the result and what was tried ("Fail: a $25 gift on form 15221"). A test attempt is for the team: it never goes to the client.

**A message's own files** go in `attachments/<the message's file name without .<kind>.json>/`. A host that takes the bytes after the message (an upload link) writes the message first, naming the paths its files will have; until they arrive, `validate` warns that they are missing. A message that came in over a channel from one of the folio's CCs (5.7) is credited to it: `author` is `{ "type": "person" | "channel", "channel", "id": <its address>, "name"? }`, and `ref` is the channel's own id for the message (`{ channel, id }`), so a second delivery is not stored twice. A message without `to` is for the **team**: everyone with access, and the CCs on the team list. `"to": ["email:tim@pursuant.com", …]` makes it a message **to the client**: sent to exactly those client CCs (keys as in 5.7), and seen by the team as always. Readers tag each item with its thread (`team` or `client`) and each client item with its direction (`in` from the client, `out` to them); see 5.7.1. Messages are written once and never edited, so they need no locking and never conflict with edits to `folio.json`.

**Files are assets and live apart**, in `attachments/`; a message refers to them by path. Keeping the conversation in one folder of small files makes it easy to read, search, summarise and compress (older messages can be replaced by a `*.summary.md`), without visiting a folder per kind of message.


### 3.1.1 Folders all the way down

There is one kind of container: the folder. A folder **is a folio when it holds a `folio.json`**; otherwise it is an ordinary folder that groups other folders and folios. Folios can hold folios.

```text
acme/                          a top-level folder: one organisation or team (what hosts used to call an account)
  README.md                    optional: what the folder holds
  clients/                     a folder grouping work
    customer-portal/           a folio
      folio.json
      comms/ ...
      phase-2/                 a folio inside a folio
        folio.json
  internal-tools/              a folio directly in the top-level folder
    folio.json
```

The rules (3.8 has the detail):

- **A host's accounts are its top-level folders.** There is no separate account object; membership is access granted on the top-level folder (11.2).
- **Departments and clients.** A host may say what a folder *holds*. One that holds **clients** makes each folder
  directly inside it one client (`Support/accounts` → `Support/accounts/acme`); the top-level folder around it is the
  **department**, and the rest of it is the team's own work. A top-level folder marked **internal** (engineering) has no
  client. With nothing said, a top-level folder is itself one client. This is the host's setting, like access: it is
  not in the portable folder, and it moves with the folder. `Uncategorized` is never a client.
- **Access is granted on folders**, at any depth, and flows down (11.2). A folio needs no permission machinery of its own.
- **Any folder can become a folio** by gaining a `folio.json`, and keeps its contents and any folios inside it.

### 3.1.3 Context on folders

What every folio for a client needs is set once on the client's folder and inherited by every folio inside it, so
agents and new teammates read it instead of hunting for it (`context.js`):

- **`folder.json`** beside a folder's `README.md`: `{ "format": "folio.folder", "connections": [...], "contacts":
  [...], "client_approvers": [...], "channel"?: {...} }`. A connection is a reference, like a folio's (3.2): `type` and `alias`, then
  whatever names it (`account_id`, `url`, `host`, `site`), `role` (`source`, `destination`, `both`, `tool`) and
  `credentials`, which says where a secret lives (a password-manager item, or a Secrets reference `secrets:<vault>/<name>` that a host may show to each person with their own access there), never the secret. A connection of type `secrets` names a Secrets `vault` (and optional `prefix`). Fields named like
  secrets (`password`, `token`, `api_key`...) and values that look like credentials are refused. `contacts` are the
  client's people (`name`, `email`, `role`, `answers`); `client_approvers` are the staff who approve and send client
  messages (5.7.3); `channel` is where the client is talked to (5.7.5), for every folio inside that does not say.
- **`AGENTS.md`** beside it: instructions for agents working on the client's folios.
- **A folio is a folder too**: its `folio.json` takes `connections` and `contacts` of its own (same shapes as
  `folder.json`), for the people on one piece of work who are not on every folio for the client, and an `AGENTS.md`
  beside it. `client_approvers` stay on folders.
- **Inheritance**: the folders above a folio, top first (a folio above it counts, with its own connections and
  contacts); a nearer folder's connection replaces one with the same alias, and the folio's own `connections` win
  over them all. Contacts merge by email (else name), the nearest (the folio's own last) winning; the nearest
  `client_approvers` win.
  `mergeContext()` returns the result with each entry's `from` and the **slots** still unset (engine9 account, MCP
  endpoint, source systems, destination systems, client contacts, client message approvers, agent instructions),
  so a reviewer asks for exactly those at the start.
- An engine9 account is a connection (`{ "type": "engine9", "account_id": ... }`), not a folder named after it:
  the link between a client folder and an account is explicit.

### 3.1.4 The account

Work for an engine9 client is done in one engine9 account, and everything else (where tasks run, which flows
belong to the work, what a tool opens) hangs off it. So every folio has at most one **account**, and every read of
a folio's context says it the same way: `account_id`, with `account` giving `parent_account_id`, the connection's
`alias`, where it was set (`from`) and the `candidates`.

The account is not a second field. It is resolved from the `engine9` connections (`resolveAccount()` in
`context.js`):

1. The engine9 connections set nearest the folio decide: the folio's own, else those of the deepest folder that
   has any.
2. One connection there is the account. Of several, the one marked `"primary": true` is.
3. Otherwise there is no account yet: `account_id` is `null` and `candidates` lists the engine9 connections to
   choose from. A reader asks which one, and records the answer.

Setting the account (`setAccountIn()`; the hosted `set_account` operation) marks that account's engine9
connection `primary` on the folio (or on a folder, for every folio inside), adding the connection when it is not
listed there. A client folder with one engine9 connection needs nothing more: every folio inside has that account.

### 3.2 `folio.json`

`folio.json` is the machine-readable manifest at the folder root. It provides durable information such as:

- Stable folio ID and a title.
- A one-line `summary` of what the folio is (where the work stands is `summary.json`, 5.10), its purpose, and desired outcome. A folio created with a description and no summary takes the description's first sentence (`summaryFromDescription`).
- Lifecycle status, type, owner, target date, tags, and relationships to other folios (5.1).
- Creation and last meaningful update timestamps.
- Optional key dates.
- Optional non-secret repository references, flow references (3.2.2), connection aliases, and related external URLs.
- Optional pointers to noteworthy files or current artifacts.
- A declared folio data-format revision for readers that understand structured fields.

Illustrative manifest:

```json
{
  "format": "folio",
  "format_revision": 1,
  "id": "fol-7k32",
  "title": "Customer portal sign-in improvements",
  "summary": "Investigate authentication reports and review the updated sign-in experience.",
  "status": "active",
  "type": "project",
  "created_at": "2026-11-02T10:00:00Z",
  "updated_at": "2026-11-02T10:00:00Z",
  "tags": ["support", "website"],
  "repositories": [
    {
      "provider": "github",
      "repository": "example/customer-portal",
      "url": "https://github.com/example/customer-portal",
      "purpose": "Portal application",
      "role": "primary",
      "default_branch": "main",
      "added_at": "2026-11-02T10:00:00Z"
    }
  ],
  "connections": [
    { "type": "mcp", "alias": "support-data", "purpose": "Read customer support context" }
  ],
  "contacts": [
    { "name": "Dana Example", "email": "dana@example.org", "role": "Portal product owner", "answers": "sign-in requirements" }
  ]
}
```

The example describes semantics, not a commitment to any particular storage engine or application programming interface. Standard JSON is the sole structured manifest format: no YAML, JSON5, or application-specific binary representation is required.

### 3.2.1 Repository listing (core)

A folio documents the git repositories its work touches, in the `repositories` array of `folio.json`. This is a core feature of the format, not an integration: **a listing is a reference, it works with no GitHub connection, nothing fetches it automatically, and it never stops being readable.** A person (or an agent) records a repository by hand and anyone reading the folder learns where the code lives and why it matters.

Each entry has:

| Field | Required | Meaning |
|---|---|---|
| `provider` | yes | `github`, `gitlab`, `bitbucket` or `git` (any other host). |
| `repository` | GitHub: yes | `owner/name`. For other providers, optional. |
| `url` | non-GitHub: yes | Web or clone URL. Must not embed credentials. |
| `purpose` | no | Why this repository is part of the work, in a sentence. |
| `role` | no | `primary`, `secondary` or `reference` (read only, for context). |
| `default_branch`, `branches` | no | Where to look. Informational. |
| `notes`, `added_at`, `added_by` | no | Free text and provenance. |
| `references` | no | Releases, pull requests, issues, commits, branches or files that matter to the work: `{ kind, url, tag \| number \| sha \| name \| path, added_at, added_by }`. Added when such a link is dropped on the folio. |

Rules:

1. Listing is by reference only. Source code is not copied into the folio (see 8.3).
2. A folio may list any number of repositories, with different roles.
3. Duplicates (same provider and repository, ignoring case) are flagged.
4. Folios and decisions may cite a specific branch, file, commit, pull request, release or issue within a listed repository; the cited repository should be listed.
5. Live state ("connected", "requires authorisation") is computed by a hosting service and is never written into the folio. In the portable library every entry reads as `reference_only`.
6. Material GitHub discussions or issues are captured under `sources/github/` with their live reference, as in 8.3.

### 3.2.2 Flow listing

A folio lists the flows built or changed to do its work, in the `flows` array of `folio.json` (`flows.js`). Like
a repository listing, **an entry is a reference**: the definition lives on the execution platform or in a
repository, never in the folio, and listing a flow runs nothing. Runs of a flow are tasks (5.8).

| Field | Required | Meaning |
|---|---|---|
| `account_id` | yes | The engine9 account the flow belongs to (usually the folio's account, 3.1.4). |
| `flow_id` | one of these | The flow's id on the platform, once it is published there. |
| `source` | one of these | Where the flow's file lives: a path in a repository (`engine9-accounts/<org>/<account>/<dir>/<name>.flow.json5`), `github:<org>/<repo>@<branch>:<path>`, or a URL. Must not embed credentials. |
| `name`, `purpose` | no | What it is called and what it does for this work, in a sentence. |
| `added_at`, `added_by`, `updated_at` | no | Provenance. |

Rules:

1. One entry per flow: the same account with the same `flow_id`, or the same `source`. Adding it again updates
   the entry, which is how a flow recorded by its file while it is being built gains its `flow_id` when it is
   published.
2. A tool that opens flows (engine9 Conductor) builds its link from `account_id` with `flow_id` or `source`,
   and the folio's id. The link is not stored: it is the tool's to form.
3. A run started for a folio carries `folio:<folio id>` in its tag on the platform, so the folio's runs can be
   found there, and is recorded as a task when it matters to the work. A platform that keeps one tag per run
   puts it after its own marker (engine9: `e9-step:folio:<folio id>` for a step-through run).

### 3.3 `README.md`, `CONTEXT.md`, and `AGENTS.md`

- **`README.md`** explains the folio to a person encountering it for the first time: why it exists, what matters, the current outcome, and where important material can be found.
- **`summary.json`**, if present, says where the work stands now, whose move it is and whether `README.md` is still right (5.10). It is how someone resumes after time away.
- **`CONTEXT.md`**, if present, holds longer working notes that do not fit the summary. It is advisory and must not overwrite detailed source records.
- **`AGENTS.md`**, if present, gives agents helpful folio-specific working instructions and conventions. It is not a grant of access and cannot supersede system security or human approvals.

These files should be valuable in an ordinary editor, whether or not the hosting application is available.

### 3.4 File rules and portability

1. All internal references should use stable IDs and relative paths within the folio wherever possible.
2. Documents should use widely understood formats. Structured records use JSON; narrative text should generally use Markdown; original emails retain MIME/EML format; binary artifacts retain their original bytes.
3. A file may reference an external resource, but the reference must clearly identify that resource as external. An external link alone is not a portable copy of its contents.
4. Unknown optional fields should not be discarded merely because an editor does not understand them.
5. Files should remain intelligible if generated indexes or application caches are deleted.
6. Security credentials, session tokens, secret values, and live access grants must never be required inside a folio.
7. Renaming a folder or transferring it to another storage provider should not invalidate its internal records.
8. A folder should be portable without requiring a proprietary export format. ZIP is a convenient transport, not the source of truth.
9. Times follow 3.4.1.

#### 3.4.1 Times

Folios are read and written across time zones, so every time in a folio is stored in **UTC**, as an **ISO 8601** timestamp in one canonical form: `2026-12-15T14:32:17.513Z` (what JavaScript's `toISOString()` writes). Every time field (`created_at`, `updated_at`, a message's `at`, a task's `complete_by`, `start_time` and `end_time`, `added_at`, a summary's `at`) follows this rule, so times sort and compare as text.

- **A day with no time** (`target_date`) is an ISO 8601 calendar date, `YYYY-MM-DD`, that exists.
- **Times given by a person or an agent** (an API argument such as `at`, `complete_by` or a search's `changed_since`) are ISO 8601 with their time zone: `2026-12-15T14:00:00Z` or `2026-12-15T09:00:00-05:00`. A date alone means the start of that day in UTC. A time with no zone is refused: it would mean different instants on different machines. Hosts convert to UTC before storing (`isoTimestamp`).
- **Times from other systems** (an email's `Date` header, an export) are converted to UTC where they come in (`utcTimestamp`); one that names no zone is read as UTC, never as the local time of the machine reading it. An email `Date` header that cannot be read is kept as written in `date_header`, not as `date`.
- **Shown to people**, a time may be given in their own zone, saying which. It is never stored that way.
- Older files with another ISO 8601 form (no milliseconds, an offset) are read as the instant they name; the library writes them back in canonical form the next time it writes that file, and `validateManifest` warns (`manifest_date_utc`).

### 3.5 Portability boundaries

The folder can preserve **content**, but it cannot automatically carry a live identity session, ownership of a GitHub repository, an MCP credential, or permission to view a protected deployment. After import, those integrations may appear as **unconnected** until explicitly authorised again. They must not silently reconnect using somebody else's account.

### 3.6 Provenance and lasting knowledge

If a decision depends on an email, that original email or a faithful retained copy should live in `sources/`. If a customer commented on a website preview, the response should reference the exact preview version shown. Summaries and annotations may make the material easier to navigate, but they cannot be the only surviving record of what was said or reviewed.

### 3.7 Content policy

What a folio holds is shared with everyone who can read it, copied when it is exported, and read by agents. So some things never belong in one. [GUIDE.md](GUIDE.md) explains this for the people and agents using folios; the library enforces it when items are added (8.6) and `validate` reports what got in another way.

1. **No credentials.** Passwords, tokens, API keys, private keys and connection strings with passwords are never stored. A folio says where a credential lives (a password-manager vault and item), never what it is. Key and credential files are refused at intake; credentials in text are replaced with a pointer to the password manager. (This strengthens 3.4(6).) **Links lose their session parameters**: in what people write (messages, test attempts and refs, client drafts, notes), a query parameter that carries someone's login session or a signature (`idb`, `sid`, `jsessionid`, `session`, `token`, `access_token`, `sig`, `X-Amz-Signature` and the like) is taken out of the link and the rest kept, so the link still opens the page for anyone signed in. The interface says which links changed. Emails and files keep their links as received.
2. **No payment, bank or Social Security numbers.** Card numbers, bank account numbers (IBAN) and US Social Security numbers are replaced with a masked form wherever they are added: notes, comments, folio titles, summaries and READMEs, text files. An email carrying one is kept as a text copy without it, and its original is held temporarily (8.4.1). Known test values are not personal data and are kept.
3. **Client contacts are expected; everyone else is anonymised.** The account's own people (who send the emails, attend the meetings) are part of the record. Members, customers, donors and others the client serves are referred to by the client's identifiers. Sample rows and aggregates are fine; full result sets and exports are summarised (8.4.1).
4. **Images are kept as they are.** A screenshot may show personal data; that is accepted.
5. **Code is referenced, not copied.** Repositories are listed (3.2.1), with the releases, pull requests, issues and commits that matter. Samples, snippets in notes and comments, and deliverable artifacts are fine; codebases are not (`.git` and `node_modules` folders are skipped at intake, and `validate` warns about many source files outside `notes/`, `samples/` and `artifacts/`).
6. **Secrets that arrive move out, and a reference stays.** Text that is secret but that no pattern recognises (codes, a password in a sentence) is moved to a secret store by the host and replaced with `[🔒 label](secrets:<vault>/<name>)`, everywhere the folio keeps it: an email's record and the email itself (then a text copy, its held original deleted), a message, a note, README.md or CONTEXT.md. The host stores the secret before the folio is changed. Who can read it is decided by the store (the vault's members), never by the folio. (GUIDE.md "Secrets that arrive in messages".)

Personal data is detected by [`@engine9/pii-classifier`](https://github.com/engine9-ai/pii-classifier), the same classifier for every interface. Detection is heuristic: it errs towards masking, and people remain responsible for what they write.

---

### 3.8 Nested folios

A folio inside a folio is a separate record, as if it sat anywhere else:

- The folio around it does **not** list, search, validate or write the nested folio's files. Its own tools (and the library's `Folio`, given the nested folders or `nested: 'detect'`) see only its own record; the nested folio appears to it as a folder to open.
- A nested folio can be shared, restricted, moved or exported on its own. Exporting the outer folio includes nested folios only if asked.
- Folio's own directories (`comms/`, `attachments/`, `sources/`, `notes/`, `history/`, `indexes/`, `feedback/`, `artifacts/`, `decisions/`, `integrations/`, `samples/`, `tasks/`) never hold nested folios. A `folio.json` filed under them (inside an uploaded folder, say) is just a file.
- Making a folder inside a folio into a folio moves its files out of the outer folio's view, not out of the folder tree.

### 3.9 Trash

Files and folders in a folio are not deleted straight away: they move to the folio's Trash (`trash.js`), as in a
desktop file manager, and can be put back until the Trash is emptied. Each move is one entry,
`.trash/<id>/trash.json` (`{ id, at, by, path, kind: "file" | "folder", files }`), with the files under
`.trash/<id>/files/<old path>`. Restoring puts them back (as "name 2" when the place is taken again); emptying
deletes them for good. `folio.json`, the top-level `README.md`, task records (`tasks/`) and the Trash itself cannot
be moved there; sub-folios are archived or moved like any folio. `.trash/` is left out of file listings, search and
the conversation. Hosts may let anyone who can write to the folio use the Trash, and only people who manage it empty
it. A message or email moved to the Trash leaves the conversation (and the client's timing) until it is put back.

## 4. Folio lifecycle and organisation

### 4.1 Create

A person should be able to create a folio by providing only a title and choosing a folder (a top-level folder, a folder in it, or another folio). The folio's folder is named after its title. Description, dates, repositories, collaborators, and integrations are optional. The system establishes the portable folder and provides a readable starting point.

A folio can also be introduced by importing an existing folder, including one composed outside the Folio application. The product must recognise valid content rather than insisting that it originated in the application. An existing folder becomes a folio by gaining a `folio.json` ("Make Folio"); if it already has one, its identity is kept.

### 4.2 Discover and navigate

People working with many organisations need to find folios by folder, title, status, owner, tags, recent activity, type, readiness, and available context. Lists and search results are *views of folio content*, not independent records that must be maintained manually.

A folio overview should answer: **What is this? What is outstanding? What changed? What needs my attention? Where is the latest deliverable?**

### 4.3 Status and completion

A folio's **status** is, after its title, the most important thing about it. It lives in `folio.json` (`status`) and is the folio's column on its folder's board (13.1.1). The standard statuses, in board order:

| Status | Board column | Meaning |
|---|---|---|
| `draft` | Draft (shown only when used) | Being assembled; not yet real work. |
| `backlog` | Backlog | Recorded, not scheduled. |
| `planned` | Planned | Scheduled to start soon. |
| `active` | Active | Work is proceeding. The default for a new folio, top-level or created inside another. |
| `waiting` | Waiting | Progress depends on an external response or decision. |
| `review` | Review | Delivered for review or approval. |
| `completed` | Completed | The agreed outcome is delivered; records remain accessible. |
| `archived` | Archived (hidden unless asked) | Retained for history and reference, with conspicuous read-only defaults. |

A folio may use a status of its own (a lowercase word such as `blocked-on-legal`); validation warns, and boards show it as an extra column.

A folio may also have **no status**: `status` is absent from its `folio.json`. Such a folio is **content**, not work to be tracked: something kept and updated rather than finished, such as a guide or a catalogue entry. Whether it is current or in use says nothing about its status. It has no board column (boards list it beside the columns, as they list folders), its readiness is `none`, and it is left out of counts of open work. It is otherwise a whole folio, with its conversation, files, CCs, email address and sharing, which suits a hierarchy of documentation or reference material. People **add or remove a status** at any time; hosts and the library take `"none"` (or an empty value) to mean removing it, and `none` is never written as a status. A folio created inside a folio with no status starts with none, unless a status is given; otherwise a sub-folio starts `active`. Sending a client a question on such a folio sets only `waiting_on`, and their answer clears it (5.7.4); neither adds a status.

A folio can be reopened. Closing or archiving a folio must not discard histories, feedback, or artifacts. Moving it between top-level folders is an intentional administrative action involving a fresh permission assessment. `folio.setStatus(status)` changes it; hosts may keep a disposable index of titles and statuses (12.3) and are told of every change through `onManifest`.

### 4.4 Duplicate, move, export, and import

Users should be able to duplicate a folio as a starting point, export it, restore it, or move it. The interface must distinguish **copying the same record** from **creating a new folio based on an existing one**. A copied record retains its identity and history; a new folio created from a template gets a new identity and may omit customer-specific evidence.

Import should flag broken internal references, conflicting folio identities, unavailable external connections, suspicious attachments, and missing original evidence. It should not fabricate missing source material or silently apply permissions embedded in the folder.

#### 4.4.1 Importing work from other tools

An export from another tool becomes **folios inside the folio** it is added to. It is added like anything else (8.6): dropped as a file, pasted as text, or handed over by an agent. The library recognises the export by its shape:

| Format | Recognised by | Becomes |
|---|---|---|
| Asana | Asana's project JSON export or API lists: `{ "data": [item, ...] }`, `{ "data": item }` or `[item, ...]`, where items have `gid` and `name` and Asana's fields (Asana calls them tasks) | One folio per item, of type `action` unless a "Type" field says otherwise (an approval is a `review`). Sub-items go inside their parent's folio, `dependencies` become `blocked_by`, sections and tags become tags, a "Type" field the type, completed items are `completed`, a section like "In progress" or "Waiting" sets the status, `due_on` the target date, the assignee the owner, `notes` (or `html_notes`) the README with the other custom fields (a "Priority" field included, as text) and the Asana link below it, and comments in `stories` the folio's `comms/` |
| Trello | A board export: `{ cards, lists, labels, actions }` | One folio (type `action`) per card: the list and labels become tags, a "Done" list completes it, an archived card is archived, comments go to `comms/` |
| Folio list | `{ "folios": [{ id, title, description, type, status, tags, owner, target_date, parent, blocked_by, comments }] }` | One folio each; `parent` and `blocked_by` refer to other entries by `id` |

- Each imported folio records where it came from in `external` (`{ source, id, url }`). **Importing the same export again skips what was already imported**, so an export can be re-imported after more work was added to it.
- Blockers that would form a loop are left out. Text is scrubbed like any other (3.7). Up to 500 items per import.
- A record of each import (what was created from what) is kept in `history/imports/`. Nothing else from the export is kept; to keep the export itself, add it as a file instead (`as: "file"`).

#### 4.4.2 Merge

Two folios found to be the same work are **merged**: the **source** is brought into the **target** (`merge.js`;
`folio.planMerge(source)`, `folio.merge(source)`; `folio merge <dir> <other dir>`). The target keeps its id, folder
and email address. Planning a merge changes nothing and says what would happen: the merged `folio.json`, the fields
that differ, warnings, the files renamed and the sub-folios moved.

`folio.json`:

| Field | Merged |
|---|---|
| `id`, `title`, `type`, `target_date`, `summary`, `owner`, `outcome` | The target's; the source's only where the target has none. The person merging may pick the title. |
| `status` | The one that is not complete (`completed`, `archived`); of two open ones the more active (`active` > `review` > `waiting` and custom statuses > `planned` > `backlog` > `draft`; the target's on a tie); of two done ones `completed` over `archived`. A folio with no status takes the other's. The person merging may pick another. An open result drops `resolution`. |
| `waiting_on`, `hold` | Kept from either folio while the result is open. |
| `aliases` | The target's, the source's id and the source's aliases. |
| `external` | Both. `external` is one `{ source, id }` or a list of them, so importing again still skips both. |
| `tags`, `links`, `contacts`, `cc`, `repositories`, `flows`, `relationships` | Combined, without duplicates; relationships between the two folios are dropped. |
| `connections` | Combined by alias, the target's winning. Two different engine9 accounts keep the target's (or the one picked), with a warning. |
| `created_at` | The earlier. |

Files: everything in the source is copied to the same path in the target. A file already there with the same bytes is
skipped; otherwise the clashing unit (the file, or a folder directly inside Folio's own folders: an email's
attachments, a task, an artifact, a Trash entry) gets a free name (`name-2`), and the copied messages and records that
name it are pointed at the new path. `README.md`, `CONTEXT.md` and `AGENTS.md` are added to the target's under
"Merged from <title> (<id>)". The source's `folio.json`, those files and its `history/` are kept under
`history/merged/<source id>/`. Sub-folios move into the target with their ids, under a free folder name. The target's
history records one change of type `merged`, and an update in its `comms/` says what came across.

The library leaves the source in place; the host removes it once it points the source's id at the target (a request
for the old id, its email address, and relationships in other folios naming it all reach the target). What reaches
the source while it runs is copied after (`copyLateArrivals`). There is no undo. Folios of different clients may be
merged, after a clear warning: each client's contacts then see the other's thread.

---

## 5. Folios inside folios: the unit of work

There is no separate work-item object. **A piece of work is a folio**, and a folio's work is broken down into **folios inside it** (3.8). A bug report, a support request, a feature, a review, a whole project: each is a folder with a `folio.json`, its own `comms/`, `attachments/` and history, and its own email address and sharing. A piece of the work is a **sub-folio**, with a `type` such as `request`, `bug` or `support`, or none. A small folio may hold no folios at all; a substantial one holds a few, and those may hold their own.

### 5.1 What every folio carries

The fields that matter for tracking work all live in `folio.json`:

| Field | Meaning |
|---|---|
| `id`, `title`, `summary` | Identity and what it is. The folder name follows the title and may change; the id does not. |
| `type` | Why it exists. Suggested: `project`, `action`, `ticket`, `request`, `support`, `bug`, `feature`, `review`, `investigation`, `epic`. Others are allowed (a lowercase word; validation warns), except `task`, which is refused: in Folio a task is a platform run (5.8). Something someone has to do (an action item; what other tools call a task or a to-do) is an **`action`**, and imports map those tools' tasks, cards and to-dos to it. |
| `status` | Its column on the board (4.3); absent when the folio has no status. |
| `tags` | Free-form words for grouping and filtering. |
| `owner`, `target_date` | Who is responsible (an email or a name) and when it is due (`YYYY-MM-DD`). |
| `outcome`, `resolution` | What a good result looks like; why it ended (`completed`, `duplicate`, `declined`, `cannot_reproduce`, `superseded`, `cancelled`, or custom). |
| `waiting_on`, `hold` | What it waits for (an outside response); an explicit manual hold. Kept apart from dependencies so the reasons stay distinguishable. |
| `relationships` | `[{ type, target }]` to other folios, by folio id (5.2). |
| `links` | Evidence elsewhere: `{ type, label, url \| path }`. |
| `external`, `aliases` | Where an imported folio came from (`{ source, id, url }`, or a list of them after a merge), and other identifiers it answers to (the id it had in the tool it came from, or of a folio merged into it). |
| `cc` | People and channels kept informed about this folio (5.7). |

Longer explanation goes in the folio's `README.md`. Status is not inferred from a message's tone; people set them, and every change is attributable (5.4).

### 5.2 Relationships and readiness

Folio adopts the useful concepts of dependency-aware trackers such as Beads, without their storage or orchestration model. Containment is the hierarchy: a folio inside another is part of it. Other relationships point at folio ids, so they survive renames and moves:

| Relationship | Example | Behaviour |
|---|---|---|
| `blocked_by` | "Ship updated flow" is blocked by "Confirm identity behaviour" | An unfinished blocker keeps the folio from being ready. Loops are refused. |
| `related` | Two symptoms share a likely cause | Navigation and context only. |
| `discovered_from` | A mobile defect found while investigating desktop login | Provenance; not a dependency. An import into a folio marks what it created this way. |
| `duplicate_of`, `supersedes` | Two reports describe the same issue | Both records are kept; one is canonical. |

**Readiness** is calculated from the files, never stored:

| State | When |
|---|---|
| `completed` | Status `completed` or `archived`. |
| `blocked` | Any `blocked_by` folio is not completed or archived, or `hold` is set. |
| `draft` | Status `draft`. |
| `waiting` | `waiting_on` is set, or status `waiting` or `review`. |
| `ready` | Status `backlog` or `planned`, with nothing blocking it: someone could usefully start it now. |
| `active` | Any other status (normally `active`). |
| `none` | No status (4.3): not tracked as work. Checked first. |

The **Ready** view lists the folios inside a folio that are ready, each with its reason.

### 5.3 Execution details stay out of the list

An individual folio might take hundreds of low-level actions: reading logs, editing files, running checks, asking agents to investigate. Those are not folios. They go in the folio's `comms/` as agent reports and updates (`*.agent.json`, `*.update.json`), in `notes/`, or in referenced external logs, so the board stays a list of meaningful outcomes. Well-defined runs on an execution platform are recorded as **tasks** (5.8), not as folios.

### 5.4 Change history

Every change to `folio.json` made through the library is recorded in `history/changes/` as one JSON file: `{ at, actor, via, type, changes: { field: { from, to } } }` (`type` is `created`, `updated`, `status`, `related`, ...). Messages need no such record: they are in `comms/` and never edited. Histories are content and travel with the folder.

Direct editing of the files is legitimate. A host should flag changes it cannot attest (a `folio.json` edited outside the library has no matching change record) rather than claim its history covers edits made outside its control.

### 5.5 Interactions

A folio can be created from an email, a feedback response, a document, an artifact annotation, or a discovery made in another folio (`discovered_from`). People update it, comment on it, assign it, attach evidence, add blockers and mark it completed. Closing invites a short update: what changed, how it was verified, what remains open. Reopening is a status change; the record is kept.


### 5.7 CC: people and channels kept informed

Every folio has its own **CC list**, like the CC line of a help-desk case but not tied to email. It names who hears about the folio's conversation, wherever they are:

| Channel | Address | Typed as |
|---|---|---|
| `email` | an email address (a person, or a list) | `tim@pursuant.com`, `Tim Thornburg <tim@pursuant.com>` |
| `slack` | a channel (`#name` or its id) or a person (`@name` or its id), optionally with the `workspace` | `#acme-support`, `@tim`, `slack:C0123ABCD` |
| `sms` | a phone number | `+1 202 555 0142` |
| any other word | whatever that channel uses | `teams:Support`, `whatsapp:+44…` |

It is stored in `folio.json`:

```json
"cc": [
  { "channel": "email", "address": "tim@pursuant.com", "name": "Tim Thornburg", "kind": "person", "audience": "client", "added_at": "…", "added_by": "chris@frakture.com" },
  { "channel": "slack", "address": "#fbcenc-staff", "workspace": "frakture", "kind": "channel", "audience": "team" },
  { "channel": "sms", "address": "+12025550142", "name": "Joe McLaughlin", "kind": "person", "audience": "client" }
]
```

**Email first.** Where Folio handles email, To, Cc, Reply and Reply All mean what they mean in any mail app. People already know those rules, so Folio follows them instead of teaching its own:

- What is on the To and Cc lines is who gets the email. Everyone on it is shown, and nobody is left off silently.
- The CC list **follows from the conversation**. It fills in as people write and are written to, like an address book, and is never something to set up before an email can go.
- When a host's rule and the email habit disagree, change the rule. A warning that explains the difference is the last resort, not the fix.
- Being copied once is not joining. A teammate on one Cc gets that email; hearing everything (the `team` list) is a separate choice.

What email does not decide stays as it is: a person approves every message to the client (5.7.3), internal notes never leave the team, and hosts still hold mail from strangers (8.1.4).

**Two buckets.** Each entry's `audience` puts it on one of two lists:

| Audience | Who | Hears |
|---|---|---|
| `team` | Staff, and partners integrated closely enough to see the working conversation | **Everything**: internal notes, agents' reports, what was sent to the client, the client's replies |
| `client` | The client and other outside contacts | **Only messages deliberately sent to them** (a message's `to`) |

An entry without `audience` is a **client**: the safe side, because telling a client something by accident is worse than a teammate missing a note. Hosts may default people on their own staff domains to the team (folio-server: `TEAM_DOMAINS`). `folio.setCcAudience(key, 'team' | 'client')` moves an entry; `addCc(…, { audience })` changes it when asked for, and never otherwise.

- **Per folio.** A folio inside another has its own list; nothing is inherited. Adding or removing a CC is a change to `folio.json` and recorded like any other (5.4). `folio.addCc()`, `removeCc()` and `ccs()` manage it; duplicates (same channel and address, ignoring case) are not added twice.
- **A reference, not a connection.** Like a repository listing (3.2.1), a CC list works with no integration, and nothing in the folio sends anything. **Delivery is an optional add-on of each hosting deployment**, configured on the host, never in the folio (3.5, 10.3): a copied folio keeps its CC list without gaining the ability to message anyone. Hosts show each entry's live state (delivered on this deployment, or listed only); in the portable library every entry reads as `reference_only`.
- **What a host passes on.** When delivery is set up, each new message in `comms/` (comments, updates, agents' reports, emails filed there) goes to the folio's **team** CCs, and a message with `to` also goes to exactly those **client** CCs; the CC a message came from never gets its own message back. Imported history is not passed on.
- **Internal by default; the client is a deliberate choice.** Most messages are for the team, and writing to a client by accident is embarrassing. A host's composer starts on **Internal note**; **Message client** is a deliberate second choice that names each client contact (those on the newest client email ticked, or all when there is none; any can be changed), and the button names who will get it. Agents never send to the client: they write drafts that a person approves (5.7.3).
- **Replies are credited.** A message that comes back from a CC (a Slack reply, an SMS, an email from a CC'd address) is posted to `comms/` credited to that person or channel (3.1.2) via `folio.receive()`. Only listed CCs may post this way. A reply from a team CC is part of the team's conversation; a reply from a client CC is part of the client thread.

#### 5.7.1 The client thread and its timing

The common case: a request comes in from a client; someone acknowledges it at once; staff are assigned, work it and talk among themselves; the client gets an update now and then; and finally a **solved** message with a summary. The client's experience is the client thread, and its timing matters: a client must not wait too long.

- **What is in it.** Messages sent to the client (`to`): direction `out`. Messages and emails from a client CC, and emails from anyone not on the team (the request that started it, a forwarded complaint): direction `in`. An email that someone on the team forwarded in counts as the client's when the message it forwards came from outside the team (`forwarded: true`, `forwarded_from`): that is how most tickets arrive. An email from the team to people outside it that copies the folio (a reply from someone's own mail) is direction `out` (`by_email`, `to_outside`); a reply that quotes the client's message is told from a forward by its recipients and subject. Hosts may say who else counts as the team (staff domains, and their own intake addresses) so their emails are not taken for the client's.
- **Replied outside Folio.** A client answered by phone, in a meeting or from mail that did not copy the folio: `folio.markRepliedOutside(note, { at })` posts an update with `replied_outside: true`. The note is **required** (what the client was told, how and by whom), because it is the only record later readers have. It stays on the team's side (the client never sees it) but counts as an answer for the timing: `answered_outside` and `last_outside` in `clientThread()`.
- **One conversation.** The client thread is not a separate place: it is interleaved with the team's messages in time order, so the people working the folio always see what the client has been told. Pages mark client messages clearly ("To Tim, Joe", "From Tim") and may filter to the client thread alone.
- **Does it need a reply?** Most of what a client writes in project work answers, informs or delivers; only a message that asks something of the team starts the clock. A message from the client may carry `reply: { expected, ask?, by, at }` (`folio.setReply(path, { expected, ask }, { actor | by, onlyIfMissing })`): set by a host's model when the message is filed (`onlyIfMissing`, so it never overrides a person), by an agent, or by a person ("No reply needed" is `expected: false`). Without one, readers decide from the sender's own words (`expectsReply`, `asksSomething`): a question (a question mark outside links and quoted history) or a request ("can you", "could you"). The message that opens the client thread counts unless said otherwise: a new request waits for an answer whatever its words.
- **Talking with the client counts.** A team update posted with `clientContact` (`client_contact: true`: a meeting, a call, a working session with the client) counts as an answer for the timing, like `replied_outside`, and stays on the team's side.
- **Timing** (`clientThread(items)`, `folio.clientThread()`, `v: 2`): `waiting` is `us` from the first message after our last answer that expects a reply (`ask`: its `path`, `at`, `who`, `name`, `subject` and `text`, the ask in a line when someone gave one, else its summary); `client` when the last word was ours (since then); `none` when the client wrote last and asked nothing. Plus `first_in`, `first_reply` (first response time), `last_in`, `last_out`, `unanswered` (messages expecting a reply), `sent` and `received`. Hosts show it on the folio and its card against a reply target they configure (it may differ by folio type: a support ticket within a day, project work within a few); a folio that is done needs no reply.
- **Closing.** Sending the summary to the client and setting the status are one step in a host's composer ("Send and mark Completed").
- CC addresses are client and account contacts (3.7(3)); they are not secrets, and no credential or token for a channel belongs in the list.

#### 5.7.3 Drafts: a person approves every client message

A message to the client is approved by a person, as a property of the tools rather than a convention agents
remember (`drafts.js`):

- **Drafts.** `folio.draftClientMessage(text, { subject, to })` writes `comms/drafts/<date>-<time>-<slug>.draft.json`
  (`{ kind: "draft", at, author, via, subject?, text, to: "client" | [people], cc?: [people], attachments? }`). A client message
  is an email, so its subject is a field of its own (one line, at most 300 characters), not part of the body; a
  "Subject: ..." first line in the text is lifted out into it, and drafts written that way before are read so. Drafts are seen by the team,
  shown as "Draft awaiting approval", never by the client, and are not part of the conversation or its timing.
  `drafts()`, `editDraft()` and `discardDraft()` manage them.
- **Sending.** `folio.sendDraft(path, { subject?, text?, to? })` posts the draft (with its `subject`) as a message to the people it names,
  credited to the person sending, with `drafted: { by, at }` recording who wrote it, and removes the draft.
- **To and Cc.** An email is addressed like any email. `to` and `cc` name people by CC key, address or `Name
  <address>`, whether or not they are on the folio's CC list; anything else is refused as the draft is written. With
  `to: "client"`, everyone on the client list who is not Cc'd is on To. Someone on both is on To; at least one person
  must be on To, and at least one on the email must be a client. `sendDraft` and `markDraftSent` take `to` and `cc` to
  change them, `editDraft` too (`cc: []` removes it). The message records `to` (every client it reached, Cc'd ones
  included, so the client thread and who may see it read as before) and `cc` (who was on the Cc line).
- **Sending adds people; the list is not set up first.** Clients on the email who are not on the CC list join its client
  list once it is sent (`joined`: their keys), so what they answer is the client's. A teammate who is not on the list
  (the host's `team(channel, address)` rule says who is one) gets that email only: the team list hears everything,
  which one Cc does not ask for. A draft that is not sent, or fails to send, adds nobody.
- **Reply all.** `folio.replyAll({ team, skip })` returns `{ to, cc, added }`: the people on the newest email of the client
  thread, less anyone since taken off the folio, or null when there is none or it was forwarded in. Hosts use it for a
  draft that names nobody, falling back to the client list, so a one-off Cc does not get every later email.
  Whoever wrote that email is always answered, on the folio or not (`added`: their entry): a colleague the client
  brought in joins the client list when someone replies to them.
- **Delivering.** `sendDraft(path, { deliver })`: a host that emails (or otherwise delivers) client messages passes
  `deliver({ subject, text, to, cc, added, attachments })` (`added`: entries of the people not on the CC list yet), called before anything is written. What it returns is kept on the
  message as `delivery` (e.g. `{ channel: "email", state: "sent", message_id, to, cc, sent_at }`); if it throws,
  nothing is recorded and the draft stays, so a message is never shown as sent when it was not.
  `folio.replyContext()` gives the client thread's newest Message-ID, References and subject, for threading.
- **Sent outside Folio (marked sent).** A draft someone posted themselves (on a manual channel, 5.7.5: a comment
  on the Asana task; or from their own mail) is not left "awaiting approval" with a separate note beside it:
  `folio.markDraftSent(path, { at?, how?, note?, channel?, subject?, text?, to? })` records it as the message
  the client was sent, at the time it was posted (`at`, never in the future), with `drafted` as for sendDraft and
  `delivery: { channel, mode: "manual", state: "sent_outside", sent_at, recorded_at, ref?, how?, note? }`, and
  removes the draft. `channel` is the folio's (the host passes it resolved with its folders), and `ref` its thread.
  Nothing is delivered. It is on the client thread (direction `out`), so the timing reads right and a client view
  shows it, because the client did receive it. Hosts do not pass a message with a `delivery` on to client CCs again.
  Messages marked sent before channels carry `delivery.channel: "outside"` and read as manual, channel unknown.
- **Waiting for the answer.** `sendDraft` and `markDraftSent` take `awaitReply`: the message asks the client
  something, so the folio now waits on them (5.7.4).
- **Hosts.** folio-server lets agents only draft (`add_comment` refuses `to_client`). A person sends from the
  folio's page, or tells an agent to with `folio_send_client`, a separate MCP tool teams never allowlist (it sends
  only drafts, so the team has seen the message first). When the client's folder names `client_approvers` (3.1.3),
  only they may send, from the composer or a draft.
- **Marking sent is not sending.** Anyone who may write to the folio, agents included, may mark a draft sent
  (`mark_draft_sent`, an ordinary write), and the client approvers do not restrict it. It delivers nothing: the
  posting itself happened elsewhere, under that person's own access to the channel. Restricting it would only leave
  drafts that were in fact posted "awaiting approval" when the approver forgot to mark them, which misleads whoever
  follows up next (an intern chasing the client should see that the client was already asked).

#### 5.7.4 Waiting on the client, and sub-folios that each ask the client something

Most work is one folio that needs solving and several sub-folios, each of which needs something from the client
(credentials, a field mapping, a sign-off). Each such sub-folio **owns its own exchange with the client**: the
question is sent from it, the answer comes back to it (8.1.3), and its status says whose move it is.

- **Waiting on the client.** `folio.awaitClient()` sets `waiting_on: "client"` and, unless the folio is completed,
  status `waiting`. Sending a client message with `awaitReply` (5.7.3) does it. Readiness reads "Waiting on client."
- **Needs us.** `folio.clientAnswered()`: when the folio was waiting on the client, `waiting_on` is cleared and the
  status goes back to `active`, **even from Completed**: a folio closed before the client answered was closed early, and
  the answer needs someone. A folio not waiting on the client is left alone. Hosts call it when the client thread's
  timing turns to `waiting: "us"` (a client message after the last thing sent to them), whichever way it came in.
- **Completed while waiting.** A host asks before closing a folio that is still waiting on the client ("Close without
  their answer?"). Closing keeps `waiting_on`, so a late answer still reopens it.
- **The parent.** The folio that needs solving does not carry its sub-folios' conversations. Hosts may show, on it,
  which sub-folios wait on the client and which need the team, from each one's `waiting_on`, status and client
  thread timing (not built yet).

#### 5.7.5 Client channels: where the client is talked to

Clients are not all on email. One works in an Asana task, another in a shared Slack channel. Each folio has a
**client channel**, and everything Folio does with the client thread follows it: how drafts are written, who a
message goes to, how it is sent, and how the client's answers get back in.

- **Defined once per channel.** `src/channels/<id>.js` defines a channel: its label, what a message there is called
  (`noun`: email, comment, message), whether it has a `subject`, who a message goes to (`to`: `contacts`, the
  client CCs on the folio, as for email; or `thread`, the one place the folio's `ref` names, as for an Asana task),
  what its links look like (`ref`), how a message for it is written (`format`: greeting, sign-off, markup, rules)
  and the host's skill for composing one (`skill`). Built in: `email`, `asana`, `slack`. To add a channel, add its
  file and list it in `CHANNEL_LIST`; to remove one, take both away. A folio naming a channel that is no longer
  defined keeps working: it reads as that channel with the defaults of `other` (no subject, to its thread).
- **One channel and one thread per folio (a firm rule).** A folio talks to its client in exactly one place: its
  channel, and for a channel with threads (an Asana task, a Slack thread) exactly one thread, its `ref`. The thread
  is part of the folio's settings, never of a message: every draft is written for it, every message is posted to
  it, and nothing names another task per message. Work that needs a second channel or a second task is a
  **sub-folio** with its own. A draft written for another channel than the folio's (the folio was moved from email
  to Asana after it was drafted) is refused when sent or marked sent: it is written again for the folio's channel.
- **Set on the folder, the folio or both.** `channel` in `folder.json` (3.1.3) or `folio.json`: `{ "type": "asana",
  "name": "M+R Asana", "ref": "<the task's link>", "workspace"? }`. `type` is the channel, `name` what the team calls
  this place, `ref` the link to the folio's thread (the task, the Slack thread). The type and name are inherited like
  the rest of the context, nearest winning: a nearer setting of the same type adds to the one above, one of another
  type replaces it. **`ref` is set only on the folio and never inherited**: a folder refuses one, and a folio inside
  another does not take its parent's task. Nothing set anywhere: email.
  An email channel may also name `address`: the address the team writes from (5.7.5.1), inherited like `name`.
  `resolveChannel(layers, own)` (and `mergeContext`'s `channel`) gives the result, with `from`, `label` and the
  definition. `folio.setChannel()` sets a folio's own; null removes it. No credential or token for a channel belongs
  here: like a CC, the channel is a reference, not a connection.
- **Connected or manual.** Whether Folio can deliver to a channel itself is the host's business, never the folio's
  (as for CCs, 5.7). On a **connected** channel the host sends a draft (`sendDraft` with `deliver`) and records what
  it did. On a **manual** channel a person or agent posts the message there with their own access (their own Asana
  login or connector), then marks the draft sent (`markDraftSent`). Email
  is connected on a host that emails clients (folio-server with Gmail), manual otherwise. The post goes to the
  folio's own thread, so marking it sent needs no link: the message records the folio's `ref`. Adding a native
  integration later is a host change: folios, drafts and their history do not change.
- **Drafts are written for the channel.** A draft records its channel (`channel`, absent for email). A channel
  without subjects refuses a subject or a "Subject:" line, so an email is not posted to Asana by mistake. Hosts hand
  agents the channel's `format` and skill when they draft, so an Asana comment has no "Hi Michelle", no sign-off and
  no "reply to this email".
- **Who it goes to.** On a `thread` channel a message to the client goes to the thread: its `to` is
  `["thread:<channel>"]` (`threadKey`), not CC keys, so a folio with no client CCs can still talk to its client.
  On email it goes to the client CCs, as before.
- **The client's answers.** What the client writes on a manual channel is copied in by a person or agent:
  `folio.recordClientReply(text, { from, channel?, at?, ref? })` posts it credited to them (`author: { type: person,
  channel, id, name }`) with `from_client: { channel, recorded_by, recorded_at, ref? }`. It is on the client thread,
  direction `in`, so the timing reads right and a folio waiting on the client reopens (5.7.4). `ref`, the link to
  their message, also stops the same reply being copied in twice.
- **Which address (5.7.5.1).** A host may write to clients from several addresses, each with its own rules: the
  name on From (fixed, or the sender's name with a brand), the footer, whether a reply tag goes on the subject,
  whether the client is linked to the request, whether Folio sends or the team sends from its own mailbox with the
  folio's address on Cc (that copy, when it comes back, is the message, and the draft it matches is cleared), and
  whether a new email to the address with no folio opens one in the sender's client folder. The folio names the
  address (`channel.address`); the addresses and their rules are host configuration, never folio data. Every
  address receives the folio's email (`<local>+<folio-id>@`), so changing a folio's address breaks no thread.
- **A client who also emails** the folio's address still lands on the client thread by the email rules (5.7.1).
  Answering them is a draft on the folio's channel; a conversation that has really moved to email is a change of
  the folio's channel (or a sub-folio), not a message posted somewhere else.

#### 5.7.2 What a client may see

A host may let a client open a folio (a "client view"). What a client sees is the **client thread and nothing else**: the messages sent to them and the ones that came from their side, in time order, with the attachments of the messages sent to them. Never the team's notes, agents' reports, status updates that were not sent to them, the team's CC list, notes, data summaries, tasks or the folio's history.

- `folio.clientComms()` returns exactly that, shaped for a client page (`{ path, at, kind, direction, from, to, subject, text, attachments }`), with emails cleaned of quoted history, signatures and legal notices (`cleanEmailText`). Hosts build client pages from it and from nothing broader. Messages sent to the client carry their author's name (`from`, `staffName`): the client sees who on the team wrote, never their address.
- **Kept from the client.** Some messages the thread rule would show must not be: an email from a third party, a message sent to the wrong folio. `comms/hidden.json` (`{ "paths": [...], "changes": [...] }`) lists the paths in `comms/` kept from the client; `folio.hideFromClient(path, hidden)` changes it. Readers mark those items `hidden_from_client`; they are left out of the client's view and of the client thread's timing, and the team still sees them.

### 5.8 Tasks: well-defined work run elsewhere

Some of the work in a folio is done by **tasks**: standard, well-defined runs on an execution platform, started by an agent or a person while working the folio. Folio's task is **engine9's task**, copied rather than reinvented (the engine9 Task API and its skills, `engine9-ai/skills` `e9-tasks-api` and `e9-dev-tasks`, are the authority for what a task is). "Task" is used loosely in many tools; here it means only this.

**Tasks are hard-defined, never a to-do list.** A task exists only where a platform defines it and runs it. It is not a reminder, a human to-do ("get the groceries", "call the client", "review the copy") or open-ended work ("research this"), even when it is small, and even when a script or agent will do it. If it has no platform definition (a worker path and method, or a flow) to schedule, no run id to look up and no state the platform reports, it is not a task.

**Anything else to be tracked within a folio is a sub-folio** (5): a folio inside the folio, with a type such as `action` (something someone has to do), `request` or `bug`, or none; a status on the board, an owner, blockers, its own conversation and readiness. Small things to tick off are sub-folios too: ticking one off is marking it `completed` (5.9). To keep the word unambiguous, Folio uses "task" for nothing else: `task` is not a folio type (5.1), and what other tools call tasks (Asana tasks, Trello cards, to-dos) are imported as `action` folios. When in doubt, make a sub-folio.

| Use | For |
|---|---|
| A **sub-folio** (often type `action`) | Work people or agents do and track, however small: a thing to tick off, anything with an owner, a date, a blocker or a conversation; follow-ups, research, reviews |
| A **task** (`tasks/`) | A run of a defined worker method or flow on an execution platform, started and finished there |

A task has:

- **A definite name**: one worker method (`path` + `method`, e.g. `@engine9/plugins/e9workers:EchoWorker` + `echo`; engine9's on-demand task) **or** a predefined flow (`flow_id`, its slug or a remote dataflow id, with optional per-step overrides `tasks: [{ task_key, options }]`). Never both.
- **Options**: the input it runs with.
- **An environment** where it runs: a platform and an account, written `engine9/acme`, or `{ platform, account_id, base_url?, connection? }`. `connection` names a `connections` entry in `folio.json` (`{ "type": "engine9", "alias": "acme", "account_id": "acme", "base_url": "https://data.engine9.ai", "purpose": … }`), which is how a folio tells an agent where its tasks run. No credentials, ever (3.7).
- **A state**, in the platform's terms: `PENDING`, `SCHEDULED`, `RUNNING`, `PAUSED`, then one of `COMPLETED`, `FAILED`, `CANCELLED`, `CRASHED`.
- **A time window**: `complete_by` (or `within_minutes` when it is recorded), and optionally `start_after`. A task not finished by then is **overdue**, worked out when read, never stored.
- **An output**: the worker's JSON result, a records count, errors, and `result`, a sentence on what came of it.

**The platform drives; the folio remembers.** The definition, the run, its logs and checkpoints live on the platform. A folio is a secondary record of initiation and tracking: it keeps what was asked, where, by whom, the ids to find the run again (`run: { flow_run_id, task_run_ids, url?, log_link? }`), its state over time and a small copy of the result, so later agents and people can see what was done without access to the platform. Live state (allowed actions, checkpoints, logs) is never copied in; it is looked up there with the run ids. A typical sequence:

1. An agent opens the folio and reads its context: `README.md`, `AGENTS.md`, `connections`, and `tasks/` for tasks already recorded (so the same work is not started twice).
2. It connects to the platform (engine9/acme), schedules the task there, and records it in the folio with its definition, options and run ids (`folio.addTask()`; MCP `add_task`).
3. It waits for the task, polling the platform.
4. It brings the record up to date (`folio.updateTask()`; MCP `update_task`): state, records, result, output. Then it carries on with the folio's work.

A task may be the whole of a folio's work ("Spin up client X" is a folio; Create database and Install plugins are its tasks), its context (a sample run that shows what the data looks like), or one step among many. A folio is not completed automatically when its tasks are; people set the folio's status, or agents when asked (4.3). An agent completes or archives a folio only when a person expressly asks it to.

**On disk**, each task has its own folder in `tasks/`, named after its title, so tasks can later become something richer (even folios) without moving:

```text
tasks/
  create-database/
    task.json
    output.json        optional: the worker's JSON output
```

```json
{
  "format": "folio-task",
  "format_revision": 1,
  "id": "tsk-jzz4ve",
  "title": "Create database",
  "environment": { "platform": "engine9", "account_id": "acme" },
  "kind": "on_demand",
  "path": "@engine9/plugins/e9workers:DatabaseWorker",
  "method": "createDatabase",
  "options": { "region": "us-east" },
  "complete_by": "2026-11-10T14:35:00.000Z",
  "run": { "flow_run_id": "0196f1d0-…", "task_run_ids": ["0196f1d1-…"] },
  "state": { "type": "COMPLETED" },
  "start_time": "2026-11-10T14:06:00.000Z",
  "end_time": "2026-11-10T14:12:00.000Z",
  "records": 1,
  "result": "Database acme_main created in us-east.",
  "output": "output.json",
  "created_at": "2026-11-10T14:05:00.000Z",
  "updated_at": "2026-11-10T14:12:00.000Z",
  "created_by": { "type": "agent", "id": "claude", "on_behalf_of": "sam@example.com" },
  "history": [
    { "at": "2026-11-10T14:05:00.000Z", "state": "PENDING", "note": "recorded" },
    { "at": "2026-11-10T14:06:00.000Z", "state": "RUNNING" },
    { "at": "2026-11-10T14:12:00.000Z", "state": "COMPLETED" }
  ]
}
```

Other optional fields: `summary`, `description`, `tracking_code` (engine9's flow-run tag), `start_after`, `definition_url` (where the definition is documented), `errors: [{ level, message, ts }]`. Rules:

1. **The definition is fixed once recorded.** Updates change what the platform reports (state, run ids, times, records, errors, result, output, summary, `complete_by`); `options` may change only before the task starts (`PENDING` or `PAUSED`), as on engine9. A different definition is a new task. A retried run moving back to `RUNNING` is a state change like any other.
2. **Every change of state is kept** in the task's `history` (who, when, via what, an optional note), with the latest 100 entries.
3. **The conversation says so.** Recording a task and its reaching a final state each post one line to `comms/` (an agent's report, or an update when a person does it) that names the task and its folder (`"task": "tasks/create-database"` on the message), so the timeline shows the work without opening `tasks/`. Intermediate states are kept only in the task.
4. **Output is small.** `output.json` is at most 64 KB; samples and aggregates, never result sets (3.7). Card numbers and credentials are removed from options, output, errors and text. Bigger results stay on the platform.
5. **Listing** (`folio.tasks()`, MCP `list_tasks`) gives each task's state, environment, target, run ids, window and whether it is overdue; the overview counts total, open and overdue tasks. `validate` reports a `task.json` that is not a readable task.

Whether a task should itself be a folio (with its own conversation and sharing) is left open (17); the folder per task keeps that possible.

### 5.9 Checklists are sub-folios

Folio has no checklists. A list of things to tick off ("Confirm the launch date", "Send the DNS request") is a set of **sub-folios**, one per item, usually of type `action`. A one-line item costs a folio title and nothing more, and has room to grow: a description, an owner, a date, a blocker, a conversation, files. Lists of checkboxes kept elsewhere soon needed exactly that.

- **Ticking an item is its status.** Done is `completed` (with `resolution: completed`); not done is any open status: a new one starts `active` (4.3), and unticking a completed one makes it `active`. Hosts may show a checkbox beside each folio inside a folio for this.
- **Sharing comes with it.** A sub-folio is a folder inside its folio, so whoever can open the folio can open it (access flows down; 3.1.1, 11.2), unless it is restricted on purpose.
- **Adding to a checklist is refused**, with a message saying to make sub-folios instead (`CHECKLISTS_RETIRED`; over MCP, `update_checklist` answers with it).

Older folios may still carry a checklist: Markdown checkboxes under a `Checklist` heading in `README.md`.

```markdown
## Checklist

- [x] Confirm launch date with Tim
- [ ] Send DNS change request
```

The library reads one with `folio.checklist()` (`{ items: [{ n, done, text }], done, total }`; items are the `- [ ]`/`- [x]` lines, also `*` or `+`, in the first section headed `Checklist`, outside code fences), and `folio.checklistToFolios({ type: 'action' })` turns it into sub-folios in order: each item's text is the title, ticked items are `completed` and the rest `backlog`, an item a sub-folio already has as its title is not made twice, and the checklist leaves the README (the rest of it is untouched). `folio.checklistItemToFolio(item)` does it for one item. `folio.overview()` lists an unconverted checklist as `legacy_checklist`.

---

### 5.10 The folio's summary

A folio's README says what the work is; its conversation says what happened. Neither says, at a glance, **where the work stands and whose move it is**, and in a folio with a plan, some agent work and a question for a person, the question is the newest thing and the furthest down. The summary says it.

It is `summary.json` at the folio's root:

```json
{
  "state": "All four updates are built and merged to main (0ceabb8). Nothing is deployed yet; Michael runs the deploy by hand.",
  "moves": [
    { "who": "chris@frakture.com", "items": [
        { "text": "Approve or change the 4 departures from the plan", "source": "comms/2026-12-14-155500-all-four-updates-are-built.agent.json" },
        { "text": "Who at the agency keeps the page-to-channel list?", "source": "README.md" } ] },
    { "who": "michael.rader@frakture.com", "items": [ { "text": "Deploy reports/political from main" } ] },
    { "who": "client", "items": [ { "text": "Confirm the launch date" } ] }
  ],
  "readme": { "current": false, "note": "Says only phase 1 is built; all four are now merged.", "answered": ["Is the order right?"] },
  "through": "comms/2026-12-14-180700-merged-to-main.agent.json",
  "seen": 6,
  "by": { "type": "agent", "id": "…", "on_behalf_of": "michael.rader@frakture.com" },
  "at": "2026-12-14T23:07:00.000Z"
}
```

- **`state`** (required): one to three sentences on where the work is now, not what it is (that is `folio.json`'s `summary`).
- **`moves`**: open items grouped by who has to act: an email address, or `"client"` when the work waits on the client. Each item may name its **source**, a message in `comms/` or `README.md`, so a reader can check it. Items that are done are left out.
- **`readme`** (optional): whether `README.md` is still right (`current`), what changed (`note`), and which of its questions have been answered.
- **`through`** and **`seen`**: the newest message it takes into account, and how many there were then. A message after it makes the summary **stale** (`folio.summary()` gives `stale` and `newer`).
- **`by`** and **`at`**: who wrote it (a person, an agent, or a host's model, `{ "type": "model", "id": … }`) and when.

Rules:

1. **It is a view, not evidence.** It never replaces a message, the README or a field of `folio.json`; each item points at its source. Each write replaces the whole summary, and the one replaced is kept in `history/summary/`.
2. **Agents keep it current.** An agent that posts to a folio, or learns something that changes where it stands, rewrites the summary in the same step (`folio.setSummary`, MCP `set_summary`). An agent starting on a folio reads the summary first and brings a stale one up to date.
3. **A host's model may refresh it** after people's updates (a comment, a filed email, the client's reply, a status change), from the summary it has, the messages after `through` and the README, recorded as the model's. It refreshes nothing after an agent's message: the agent should have, and the summary shows as stale until someone does. A model's write never replaces a summary someone else wrote meanwhile (`ifMatch`).
4. **It is checked.** `who` is an email address or `"client"` (a host may require someone on the folio); each `source` is a message in the folio or `README.md`; text is scrubbed (3.7) and clipped.
5. **It is for the team.** Like every file, it is outside what a client may see (5.7.2). A client-facing summary, if one is ever offered, is written separately on purpose.

#### 5.10.1 Writing in a folio

Messages are written so that a reader, or a page, can take in the conversation by its first lines:

- **A headline first.** Every report, update and comment longer than a few lines starts with one sentence on what changed, then a blank line, then the details. Hosts may show only the headline until a message is opened (`messageHeadline`).
- **Asks on their own lines.** Something a person must answer or do is written on its own line as `For <name>: …` (`For the client: …` for the client), answerable in a word or a line. Hosts may count them (`asksIn`). Each also goes in the summary's `moves`.

## 6. Customer feedback and forms

Feedback is both an incoming communication channel and a record of review. It should be possible to ask a group of people specific questions, collect responses, and associate those responses with the work being discussed.

### 6.1 Form creation

Authorised people may create a form attached to a folio. A form may optionally target a particular folio, artifact, or immutable preview version.

The form experience should support a title, description, instructions, optional deadline, confirmation message, and common field types: short text, long text, single choice, multiple choice, rating, yes/no, date, and attachments. Fields may be required or optional. Order and explanatory text should be editable before publication.

The product need not become a general survey builder. Form capabilities should favour clarity, speed, and direct connection to work.

### 6.2 Publishing and versions

A form can be drafted, published, closed, and reopened. Each submitted response remains tied to the exact published form definition the reviewer saw. Editing an already published form may create a new definition revision; it must not reinterpret historical answers.

The form definition and responses belong in the folio's `feedback/` folder. Sharing invitations and their revocation state are access controls, not portable business records.

### 6.3 Respondent experience

A reviewer with appropriate access should receive a simple form with context, clear questions, and an optional link to the artifact or folio under discussion. Reviewers should not need general access to the entire folio simply to submit feedback.

The product should allow authenticated participants and time-limited invitation links. Anonymous public collection is not the default. Each submission should preserve when it was received, which form revision was answered, and any identity information the reviewer voluntarily or authoritatively provided. Avoid requesting personal data unnecessarily.

### 6.4 Triage and follow-through

Submitted feedback enters a review queue where an authorised person can:

- Acknowledge and categorise the response.
- Link it to an existing folio.
- Create a folio from the response.
- Mark it informational, duplicate, accepted, deferred, or declined.
- Attach a note explaining the disposition.
- Associate it with a particular artifact version or page/element when relevant.

A response is evidence, not an instruction to modify the product automatically. Triage may create separate annotations or folios; the original response remains unchanged.

### 6.5 Feedback on a preview

A reviewer might say, “The primary button overlaps the form on mobile.” The response should identify the specific preview version and, when available, the page URL, viewport or device context, and a screenshot or annotated location. Comments must remain understandable if the preview URL later expires.

**Where a report was made.** A report about a page keeps where it was made in `feedback/<id>.json`, a [W3C Web Annotation](https://www.w3.org/TR/annotation-model/): `target.source` is the page URL and `target.selector` lists ways to find the spot again (CSS, text quote, position), empty when only the page is known; `creator` is the reporter, `body` the text. A comment pinned to an element names it with a `CssSelector`, `refinedBy` a `FragmentSelector` (`xywh=percent:x,y,0,0`, where on the element it was made), and a `TextQuoteSelector` with the words the element showed. Folio's own fields go under `folio`: `kind` (`design`, `function`, or `reaction` for a reviewer's verdict on a whole page, with `reaction` `love`, `unsure` or `dislike`; its annotation's `motivation` is `assessing` and its `body` a list: the verdict, then any words), `status`, `message` (the message in `comms/` that carried it), `via`, `reporter` (`signed-in` when Delegate confirmed the reporter, `named-by-portal` when a partner's server named them, `named-by-link` when they used a review link without signing in, so who sent it was not checked), `round` (the review round of the site, when it has them), and the `viewport` and `user_agent` the report came from. It is self-contained, so the record stands when the partner tool that collected it, or the page itself, is gone. folio-server files each report from a site under review as its own folio (type `bug`, or `review` for a reaction; tagged `feedback` and its kind), with the reporter as its client contact and the report as the client's first message (a reporter on the team posts it as a team comment instead).

---

## 7. Artifacts and previews

Artifacts are the things produced, reviewed, or delivered through a folio. They may be finished outputs or intermediate review builds.

Examples include a PDF, an image collection, a research memo, a CSV export, an HTML prototype, a static website build, or a link to an externally hosted staging environment.

### 7.1 Artifact collection

Each artifact should have a stable identity, a name, purpose, type, owner or publisher when known, creation date, optional description, and links to relevant folios and decisions. Its files and non-secret descriptive information belong inside `artifacts/`.

Artifacts should be discoverable by name, type, last update, associated folio, and whether review is requested. Client stakeholders may see a curated artifact view rather than the complete filesystem.

### 7.2 Immutable review versions

When an artifact is published for review, that published state should be preserved. Reviewers and folios can then cite an exact version. New uploads may produce subsequent versions without rewriting what someone previously approved or commented on.

An artifact can carry a review state such as `draft`, `ready_for_review`, `changes_requested`, `approved`, or `superseded`. The approval is meaningful only with respect to a particular artifact version and its intended reviewers.

### 7.3 Preview types

1. **File preview:** an appropriate inline view or download of a document, image, or other safe file type.
2. **Static website preview:** a self-contained HTML/CSS/JS build that can be examined through a protected preview URL and, where technically possible, opened from the exported folder.
3. **External deployment reference:** a link to an already running application, preview site, or environment. This is a convenience, not a self-contained artifact.
4. **Snapshot:** screenshots, a static export, or other retained evidence of an external deployment at a point in time.

Folio does not need to execute arbitrary server-side applications. External dynamic deployments remain the responsibility of their hosting systems.

### 7.4 Sharing and safety

A preview may be made available to selected account members or reviewers via explicit, limited access. A preview grant should cover only the intended artifact and version; it should be revocable and should not confer access to source emails, other folios, or unrelated folio files.

Active website previews can contain untrusted scripts. They must be isolated from authenticated Folio pages and their sessions. **TODO (before previews of untrusted or customer-supplied HTML are enabled):** serve previews from a separate registrable domain, not a subdomain of `engine9.ai`, so that cookies, storage and same-site requests cannot reach the authenticated application. Until that origin exists, static website preview is not offered and file previews are served only as downloads or sandboxed, script-free renderings. A static artifact may have external network dependencies; the product should disclose that such a preview is not entirely self-contained.

### 7.5 Review-to-work journey

From a preview, a reviewer should be able to open the associated feedback form or provide contextual commentary. Once triaged, that feedback can become a folio whose evidence links directly to the preserved version reviewed. The person addressing it can locate the original comment, the build in question, and any subsequent replacement build.

---

## 8. Sources, correspondence, and evidence

Sources provide the original context for work. The product should preserve originals, metadata, and provenance rather than relying solely on AI-generated interpretations.

### 8.1 Email

> **In version 1:** an email reaches a folio in three ways, all filed by the same rule (8.6): **forwarding** it to the folio's intake address (`<folio-id>@<intake domain>`; every folio, including one inside another, has its own), **dragging** it from a desktop mail client (Apple Mail, Outlook, Thunderbird give the browser an `.eml` or `.msg` file), or adding an `.eml` file by hand. The hosting service accepts a forwarded email only from a sender who may write to that folio. A reply that names no folio address is matched to its thread (8.1.3). Not yet: splitting a forwarded wrapper from the original it carries.
>
> **Each email is filed as three things**, so the conversation stays small and the evidence stays whole:
>
> | Where | What |
> |---|---|
> | `comms/<date>-<time>-<subject>-<hash>.email.json` | Its **record** in the conversation (below) |
> | `sources/email/<date>-<subject>-<hash>.eml` | **The email itself**, as received, except that each attachment is replaced by a pointer to its file. Outlook `.msg` files are kept as they are, unread |
> | `attachments/<date>-<subject>-<hash>/<name>` | **Each attachment**, once, byte for byte. A data file among them is summarised in `sources/data/` and held instead (8.4.1). Small inline images (under 32 KB: signature logos, icons) stay inside the email |
>
> A pointer is a standard MIME part, `message/external-body; access-type=local-file; name="attachments/…"`, keeping the attachment's own Content-Type, Content-Disposition and Content-ID and an `X-Folio-Detached` header with its size and SHA-256, so a mail client still lists it and any reader can find it. Everything else in the email (headers, text, HTML) is kept byte for byte. An email whose subject or text carries what 3.7 forbids is kept instead as a **text copy** (its original headers, its readable text scrubbed, an `X-Folio-Copy` header and a list of where each attachment went), and its original is held temporarily (8.4.1).
>
> The record:
>
> ```json
> { "at": "2026-11-02T13:41:00.000Z", "kind": "email",
>   "author": { "type": "email", "id": "pat@customer.example" }, "via": "folio-server/mailbox",
>   "filed_by": { "type": "user", "id": "sam@agency.example" },
>   "headers": { "from", "to", "cc", "subject", "date", "message_id", "in_reply_to", "references" },
>   "forwarded": { "from", "date", "subject" },
>   "text": "What the sender wrote, without quoted history, signatures and legal notices (at most 8,000 characters)",
>   "trimmed": true, "full_chars": 48211,
>   "summary": { "text": "…", "by": { "type": "agent", "id": "…", "on_behalf_of": "sam@agency.example" }, "at": "…" },
>   "attachments": [ { "name": "screenshot.png", "type": "image/png", "size": 61234, "path": "attachments/…/screenshot.png", "inline": true },
>                    { "name": "donors.csv", "type": "text/csv", "size": 90211, "path": "sources/data/…json", "data": true } ],
>   "original": { "path": "sources/email/….eml", "received_size": 1402311, "size": 2981, "copy": "attachments_as_files" } }
> ```
>
> `forwarded` is the header block of a message forwarded inside it; `trimmed` says quoted history or a signature was left out of `text`, and `full_chars` how long the whole readable text is; `original.copy` is absent (kept exactly), `attachments_as_files`, or `text` (with `held`). The date in the names is the email's own `Date`; the hash comes from its `Message-ID` (or its bytes), so a second delivery of the same message is recognised and not stored again (a summary brought with it is still kept, 8.1.1). Messages are written once; an email record's `summary` is the one thing that may change later. Moving the record to the Trash takes the email itself and its attachments with it (3.9). The intake provenance in `history/intake/` records all three paths.
>
> Readers show the record. `folio.email(path)` reads the whole email (its full readable text, quoted history included, and its attachments) for whoever needs it; `folio.emails({ full: true })` does so for every email.

Each folio may receive relevant support emails through an assigned intake address, forwarding rule, or explicit import. Inbound email should be retained as an original message, with useful metadata such as sender, recipients, date, subject, message identifier, thread identity, and attachments.

#### 8.1.1 Summaries

Like a modern inbox, a folio shows an email by its **summary** when it has one, and by what the sender wrote otherwise; the email itself is a click away. A summary is a few plain sentences: what the sender needs or reports, the concrete details (amounts, dates, errors), and what they expect next. For an email that carries a long thread, it covers the thread. It always says who wrote it (`summary.by`):

- **Whoever files the email** may give one (`summary` on `folio.add` or `folio.addEmail`). An agent that has read the thread and knows the folio writes the best summary, and should.
- **A person or agent may write or correct one later** (`folio.setEmailSummary(path, text)`; empty text removes it).
- **A host may summarise emails that arrive without one** (forwarded, dragged in) with its own model, recorded as `{ "type": "model", "id": <model> }`. A host never replaces a summary a person or agent wrote (`onlyIfMissing`).

A summary describes what other people wrote: it is never evidence on its own (3.6), and the email it summarises always stays in the folio.

#### 8.1.2 Emails from mail APIs and agents

Mail tools that are not mail clients (a provider's API, an MCP server, a helpdesk export) usually give an email's **fields**, not the message. `folio.addEmail({ from, to, cc, date, subject, message_id, in_reply_to, references, text, html?, attachments?: [{ name, type, data }], summary? })` writes an RFC 5322 message from them and files it exactly like a forwarded one. Nothing in Folio is specific to one mail provider. When a tool can give the message itself (raw RFC 822, "show original", "download message"), those bytes are better: they keep every header and part. Either way, one email is one message; a thread is filed as its messages, or, when it only needs to be on record, as its latest message (which usually quotes the rest) with a summary of the thread.

Replies and follow-ups should be associated with their existing thread when possible. If an incoming message cannot confidently be assigned to a folio, a human should route it rather than silently filing it under a guessed account. Duplicate delivery should not produce duplicate evidence.

#### 8.1.3 Replies find their folio

A client's answer belongs in the folio that asked (5.7.4), usually a sub-folio. An email addressed to a folio's
intake address goes there. One that names none (the client pressed Reply, not Reply All, so it went only to the
mailbox; someone forwarded it to the bare mailbox) is matched, in this order:

1. **Its thread.** Each Message-ID in its `In-Reply-To` and then its `References` (newest first) is looked up among
   the emails each folio sent (`delivery.message_id`, and the Message-ID Folio made, `<fm.<folio-id>.…@…>`, which
   names the folio itself) and the emails filed in each folio (`headers.message_id`). The first that is known picks
   the folio. Hosts keep that lookup (folio-server: `folio_message_ids` in D1); it can be rebuilt from the folios.
2. **A folio id in the subject**, written `[fol-xxxxxx]` (a host may add one to the subjects it sends; folio-server
   does when `CLIENT_SUBJECT_TAG` is set). A bare id in the text is not enough.

A reply matched this way is filed exactly as if it had been sent to that folio's address: the sender still needs
write access or to be CC'd on that folio, or it is held for a person to route. Nothing matched: held, as before.
An email that does name a folio address goes where it is addressed, even when its thread belongs to another folio.

#### 8.1.4 Email from someone the host cannot place

An email to a folio's address from someone who can neither write to the folio nor is CC'd on it (new staff, a
client's colleague, a person writing from their personal address) may still be filed in that folio, flagged. The host
decides; the folio records it on the email's record:

```json
"unknown_sender": { "reason": "client_domain", "pending": true, "at": "2026-12-15T15:00:00Z" }
```

- **Pending** (`pending: true`): in the conversation, shown as waiting for someone to accept it, but not part of the
  client thread (it neither sets the client waiting nor shows in the client view) and not passed on to CCs. The host
  is told (`onMessage` with `pending: true`).
- **Flagged only** (`pending: false`): filed as usual, marked as from a new sender (someone on the team's own domain).
- **Accepting** (`acceptEmail`) clears `pending` and records `accepted: { by, at }`. Rejecting it is moving it to
  the Trash. What else accepting does (CC the sender, trust them for the client) is the host's.

`reason` is the host's word for why (folio-server: `team_domain`, `client_domain`, `unknown`).

The application may show an email in a readable form and suggest folios to create, but any summary, classification, or proposed folio remains distinct from the original message. Folio is an evidence and coordination record, not necessarily an outbound email client.

### 8.2 Slack

> **Deferred to version 2.** A folio may still record a Slack permalink as a reference.

Folio should optionally reference a Slack conversation or capture selected messages and threads. The context should include participants, dates, original permalink where available, and a clear indication of whether the folder contains a full captured thread or only a selected excerpt.

A single folio may be associated with a dedicated channel, several threads, or no Slack connection at all. Broad harvesting of unrelated channel history is not an assumed product behaviour.

### 8.3 GitHub

A folio may reference one or many GitHub repositories, listed as described in 3.2.1. References may point to branches, files, commits, pull requests, releases, or issues. The service should make these links easy to inspect and attach to folios and decisions.

Repository source code need not be copied into the folio. However, if a GitHub discussion or issue is material to the permanent record, a captured source item should be retained under `sources/github/` along with its live reference. This makes clear what survives an unavailable or renamed repository.

### 8.4 Uploaded and other evidence

People should be able to add documents, screenshots, meeting notes, exports, and customer-provided files. The product should distinguish original uploaded evidence from derived summaries or working copies, and retain enough metadata to explain when and how an item entered the folio.

### 8.4.1 Data files and logs

Exports, query results and logs usually hold other people's personal data and are far larger than anyone reads in a folio. Whatever brings one in (a drop, an upload, an email attachment, an agent), the library summarises it the same way:

- **Recognised by** extension, type or content: CSV, TSV, JSON that is a list of records, JSON Lines, `.log` (and `.txt` files that are plainly logs), Excel workbooks (`.xlsx`, `.xlsm`); `.xls`, `.ods` and Numbers spreadsheets, Parquet, Avro, database files and dumps, and compressed exports are recognised but not read.
- **Workbooks** (`xlsx.js`, no dependency): every sheet with its name, the range it claims and the rows that really hold data (a sheet claiming 3,433 rows with 9 in it says so), its header and fields with personal data found per field, and masked sample rows (`sheets`). A sheet with no personal data and at most 2,000 rows is copied whole into the summary (`content`), so a layout or field map can be read in the folio.
- **Specs.** A workbook with no personal data (up to 10 MB), or any data file added with `as: "spec"` that has none, is kept in `attachments/` with its readable summary beside it in `sources/data/` (`stored.where: "folio"`): layouts and field maps are among the most important files of an integration folio and must not expire. `folio.keepAsSpec(path, original)` does the same later for a file that was held; it is refused when personal data is found unless forced by a person who has checked it, which the summary records (`kept_as_spec`).
- **The summary** is written to `sources/data/<date>-<name>-<hash>.json` (`"kind": "folio.data_summary"`): name, content type, size, SHA-256, submitted at, by and via, record or line count, and per field its inferred type, empty count and up to three example values; up to five sample rows; for logs the first and last timestamps, counts per level and redacted sample lines (first lines, first errors, last lines). Fields where `@engine9/pii-classifier` finds personal data are listed in `pii` and their examples masked; identifier fields are kept; free text is redacted span by span. Large files are counted over their bytes and sampled from the first megabyte, and the summary says so.
- **The original** is handed to the host's temporary storage (`hold`): R2 on the hosted service, a local folder for the CLI. The summary's `stored` says where and until when (`expires_at`). Without temporary storage only the summary is kept, and `stored.where` is `not_kept`. Temporary storage is not part of the folio, and an exported folio does not carry it.
- **Kept as an ordinary file** instead when it is at most 50 records and 64 KB and no personal data is found: a sample result belongs with the evidence. Its provenance record notes the format and counts.
- The same bytes added again are recognised by their hash and not summarised twice.

### 8.5 Source-linked reasoning

A folio, decision, status update, or feedback disposition may cite several sources. The UI should expose those citations with readable labels. Agents should be able to retrieve the underlying evidence to avoid repeating or amplifying an unsupported claim.

---

### 8.6 Adding items: one routing rule

Whatever adds something to a folio (a drag and drop in the browser, an upload, a forwarded email, the CLI, an agent) hands the item to the library's intake (`folio.add(item)`), and **the library decides where it belongs**. Interfaces never choose storage paths themselves, so a folio filled through any of them looks the same.

| Item | Recognised by | Goes to |
|---|---|---|
| Git repository | A GitHub, GitLab or Bitbucket URL (including links to an issue, pull request or file inside one), an `ssh://`/`git@` address, or a URL ending in `.git` | Listed in `folio.json` `repositories` (3.2.1). Already listed: reported, not duplicated. |
| Email | `.eml` / `message/rfc822`, Outlook `.msg`, or text that starts with an email header block | A record in `comms/`, the email itself in `sources/email/`, its attachments in `attachments/<email>/` (3.1.2, 8.1). The same Message-ID again: not filed again. A forward of an email already filed (same sender and subject, and what they wrote is in the forward): not filed again; what the forwarder wrote above it becomes their comment. |
| Other link | Any other URL (also `.webloc` and `.url` shortcut files) | `sources/links/<date>-<site>-<hash>.json`, holding the URL and who added it |
| Text | Dropped, pasted or typed text that is not a URL, an email or JSON | `notes/<date>-<title>.md`, `.html` or `.txt`: **Markdown, HTML or plain text by what it looks like** (below). The title is the first heading, an HTML `<title>`/`<h1>`, or the first line |
| An export from another tool | An Asana or Trello JSON export, or `{ "folios": [...] }`, dropped as a `.json` file or pasted | Folios inside this one (4.4.1) |
| Other JSON | Pasted JSON that is not an export | Filed as a dropped `.json` file would be: a list of records is data, anything else a file |
| Data file or log | CSV, TSV, JSON records, JSON Lines, logs, spreadsheets, dumps (8.4.1) | A summary in `sources/data/`, the original in temporary storage; small files with no personal data are filed as ordinary files |
| Refused | Key and credential files (`.env`, `.pem`, `id_rsa`, `.kdbx`, …) | Not stored (3.7) |
| Comment or update | Text added with `as: "comment"` / `"update"` (interfaces offer this first for short text) | A message in `comms/` (3.1.2) |
| File | Anything else | `attachments/` (8.4), keeping a dropped folder's structure; a name already in use gets a number ("report 2.pdf"). Text files have prohibited content (3.7) removed; images and other binary files keep their bytes |

Where it was dropped refines this:

- **On a folio inside a folio:** everything goes to that folio, by the same rule. Its emails are in its `comms/`, its files in its `attachments/`.
- **On a folder:** files go into that folder. Emails, repositories and links still go to their own places.

**Text formats.** Text is HTML when it is a document (`<!doctype html>`, `<html>`) or mostly markup (starts with a tag and has several); Markdown when it has two or more signs of it (a heading, code fence, table or checklist (`- [ ]`) counts double; links, emphasis, lists, quotes, inline code and rules count once; three or more bullets count too); otherwise plain text. Detection is a guess, so:

- **Before saving**, an interface shows what was detected and offers the other types. An item may carry `as` to choose: `markdown`, `html`, `text` (a note of that type, or a text file given that extension), `json`, `import`, `comment`, `update`, `file` (keep a dropped file as a file, never import it). `name` names a text note's file. `folio.choices(item, { folder })` returns the detected kind and type, where it would go, and the other choices.
- **After saving**, `folio.setTextFormat(path, format)` changes a `.md`, `.html` or `.txt` file to another of those types: the file is renamed, its content kept, and `links` in `folio.json` that point at it follow.

Text added in a folder becomes a file in that folder.

Inside a dropped folder, `.git`, `node_modules` and similar tooling folders are skipped. Text added as a note or comment, and folio titles, summaries and descriptions, have prohibited content (3.7) removed. A link to a release, pull request, issue, commit, branch or file of a repository is recorded in that repository's `references` (3.2.1).

Every stored item except a repository listing (which records `added_by` and `added_at` itself) gets a small provenance record in `history/intake/`: when, by whom, through which interface, its original name and type.

## 9. Decisions, notes, and durable context

A decision is more than a chat message saying that somebody has agreed. It is a deliberate record of an outcome, its rationale, and the evidence considered.

Each decision should capture a title, date, maker or approving group, the choice, rationale, alternatives when useful, consequences, related folios, and supporting sources. Decisions may be superseded or revisited without erasing the original record.

General notes may remain lightweight Markdown documents. `CONTEXT.md` should highlight the current picture without becoming an unstructured dumping ground for every discussion. Important facts should be traceable to folios, decisions, artifacts, or sources.

The system should surface contradictory or stale notes where known. The current context summary is a navigational aid, not an unquestionable authority over original evidence.

---

## 10. Humans, agents, and external connections

### 10.1 Human operation

The primary interface is a human-accessible workspace. People create folios, choose which work matters, review incoming feedback, assign work, share previews, and approve outcomes. External AI agents are supported because they work well with files and standard tools, not because Folio must provide its own conversational AI.

**There is no built-in chatbot, model selector, model-provider integration, or persistent chat product.** People may use Claude, ChatGPT, Cursor, Codex, or other compatible external tools independently.

### 10.2 MCP access to folios

Folio should expose a standard MCP interface through which an authorised external agent can discover accessible folios, read files, understand folios inside folios and their relationships, inspect evidence, and make permitted updates. Agent access must be scoped and revocable.

The expected capabilities include discovering folios, reading a folio overview, browsing files, searching content, listing ready folios, reading change histories, creating or editing folios, recording and updating tasks (5.8), linking evidence, reviewing feedback and listing artifacts. The interface should reflect the same truth as the human interface, with no separate agent-only work store.

Read access should be the default; write access should be explicitly approved. Connection to an agent is not proof of permission to access every folio.

### 10.3 Multiple upstream MCP connections

A folio may describe several named external MCP connections, such as customer documentation, a reporting system, a support platform, or a database. The folder contains intelligible non-secret aliases and purposes. The hosted service determines which actual connection each alias refers to for a particular account and user.

A connection of type `engine9` (or another execution platform) says where the folio's tasks run (5.8). Folio does not run tasks itself: an agent uses its own connection to the platform and records what it did in the folio.

Connections may be read-only, capable of limited changes, or require human confirmation. Exposing a connection through Folio should not silently grant a broad set of powerful tools to every agent that can read the folder. Outbound access is a separate permission decision from incoming agent access.

### 10.4 Repository connections

Multiple GitHub repositories should be supported for a single folio, possibly with different access levels. A repo association should remain meaningful when disconnected; only operations requiring live GitHub access should be unavailable until reauthorised.

### 10.5 Integration state

The interface should clearly distinguish **connected**, **unavailable**, **requires authorisation**, and **reference only**. Disconnection must not delete retained folio records. Exported folders must not include usable account secrets or tokens.

### 10.6 Untrusted content

Emails, form submissions, Slack messages, uploaded files, repository content, and responses from upstream tools are evidence, not privileged instructions. Folio must prevent these materials from taking on authority over access rules, approved actions, or `AGENTS.md` simply because an agent reads them.

---

## 11. Identity, folders, permissions, and sharing

### 11.1 Identity model

The identity ecosystem is **Delegate** for human authentication (reached through `@engine9/core`, which owns the session and roles), **Core** for people and membership infrastructure, and **Core Agent Credentials** for authorising external agents. These capabilities serve the product; they are not part of the portable folio format.

A folio is always hosted inside a top-level folder, which is what a host calls an account: there is no separate account object (3.1.1). The directory must never contain live permission grants as its authority. **In this version a folder holds no permission information at all**: access grants, restricted folders and agent grants live only in the hosting service (`folio-server`'s D1 control plane). Copying or exporting a folder or folio carries none of them.

### 11.2 Roles and access

Access is granted to a person on a **folder path**: a top-level folder, a folder inside it, a folio, or a folio inside a folio. It reaches everything inside that folder.

- **Levels:** none < read < write < manage. Read opens; write edits folio content; manage also shares the folder and creates folders and folios in it.
- **The nearest grant wins.** A grant on a folio overrides one on its folder, in either direction; a grant of `none` keeps out someone the folders above would let in.
- **A restricted folder stops inheritance**: access granted above it does not reach it or anything inside it. Only people granted on it (or deeper) get in. Restricting something keeps the person restricting it in.
- **Membership of an organisation** is access on its top-level folder: managers (manage) and members (write) there reach everything in it unless something is restricted.
- **Platform administrators** create top-level folders and decide who has access to them, without content access from that role.

Suggested role capabilities:

| Role | Typical access |
|---|---|
| Folder manager (manage on a top-level folder: an organisation's administrator) | Manage who has access to the folder and everything in it, create folders and folios, and eligible connections. |
| Folio manager | Manage the folio, the folios inside it, forms, artifacts, invitations, and contributors. |
| Contributor | Read and update authorised folio content. |
| Viewer | Read selected folio content and artifacts without altering them. |
| Reviewer | Access selected preview/form resources and provide feedback, without general folio access. |
| Connected agent | Carry out only approved operations for the authorising person and accessible folios. |

Roles are examples of user-facing capabilities, not instructions to add a second independent identity system. Organisations may refine them, but permissions should be predictable, explainable (the hosting service shows, for each person, the folder their access comes from), and tested at folder and folio boundaries.

### 11.3 Folder and folio restrictions

A member of a top-level folder may have no access to a particular folder or folio, read-only access, or editing access, by a grant on that folder or folio. Broad access higher up does not override an explicit grant or a restriction lower down. Sensitive folders and folios support narrower participant lists by being restricted.

Review links, form invitations, and preview access do not by themselves permit access to correspondence, source files, other artifacts, or other accounts.

### 11.4 Sharing and revocation

A folio manager should be able to share selected content, request feedback, revoke invitations, and inspect relevant access history. Revocation should apply to subsequent hosted access. Already-exported copies or downloaded files cannot be technically revoked; the product must make that limitation clear.

Moving or importing a folder requires new authorisation where it lands. Host-specific permission state should not be copied along as a portable grant.

### 11.5 Privacy and retention

Sources and feedback may contain personal or confidential information. Folder managers need understandable retention, archive, removal, and export policies. Removing access should not be confused with deleting evidence. Permanent deletion may conflict with recordkeeping obligations and should be a deliberate action.

The product should avoid broadly sharing full source evidence when a narrow summary, artifact, or response is sufficient for a reviewer.

---

## 12. Storage and authority boundaries

The hosted environment is Cloudflare, using R2 to hold folio folders and D1 only to enable secure access and the Cloudflare/MCP service features. There is a single production deployment at **`folio.engine9.ai`**; there is no staging environment.

### 12.1 What belongs in folio files

All substantive content must be inside the folio folder, including:

- Folio title, summary, lifecycle state, tags, and portable references.
- Folios inside folios, relationships, comments, change histories, and execution evidence.
- Decisions and rationale.
- Feedback form definitions, submitted answers, and relevant attachments.
- Artifacts, preserved versions, and descriptive metadata.
- Emails, captured Slack/GitHub evidence, documents, and working notes.
- Portable activity and change records necessary to understand what happened.
- Optional local indexes that can be discarded and regenerated without losing meaning.

### 12.2 What the hosted control plane may own

D1 and related hosted identity or credential facilities may hold only information required to **find, protect, and connect** folders, including which folders are folios (an id → path index that can be rebuilt from each `folio.json`), access grants on folder paths, restricted folders, invitation status, agent OAuth grants, and integration credential references.

It should not be the authoritative store for folio fields, relationships, feedback responses, artifact descriptions, decisions, documents, or email bodies. Nor should the product require a content database to reconstruct a valid folio.

Other systems may hold necessary platform security records. Those records do not become the authority for the business content inside a folio.

### 12.3 Search and presentation

Search, boards, filtered lists, summary pages, and activity feeds are conveniences derived from folder content. They should remain accurate if rebuilt from the folio files and must not silently diverge into a second competing record. An index stored inside a folio is optional and disposable.

### 12.4 Editing integrity

Several humans or agents may attempt to update a folio at once. Folio must avoid silent overwrites, give the user a clear conflict outcome, and preserve an attributable history of committed changes. A platform-managed edit should not claim success when only some of its substantive files have changed.

A person editing exported files directly may bypass hosted change tracking. Folio must accept that portability trade-off while distinguishing verified hosted activity from unattributed changes detected upon import or synchronisation.

### 12.5 Filesystem independence

The product should work conceptually whether the folio folder is backed by R2, another object store, or a local filesystem. The hosted service provides controlled access; it does not turn the folder into an inseparable proprietary object.

---

## 13. Human experience and navigation

The interface should be approachable to an account manager while remaining useful to an engineer. It should not require understanding object storage, MCP, or JSON to perform normal work.

### 13.1 Top-level navigation

Recommended labels are **Folders**, **Folios**, and **Connections**. Within a folio, the main sections are **Overview**, **Folios** (board and list), **Feedback**, **Artifacts**, **Files**, **Sources**, and **Decisions**. Some smaller sections can be grouped as needed, but the terminology should stay consistent.

### 13.1.1 Folder board

A folder opens as a **board**, like a kanban board: every folio inside it (at any depth) is a card in the column of its status (4.3); folios with no status are listed beside the columns, like folders. A card shows the title, summary, where it sits below the folder, tags, target date and owner (all from `folio.json`). Dragging a card to another column changes the folio's status in its `folio.json`; dropping files on a card adds them to that folio; each column can add a new folio with that status. Icons and list views remain available, and archived folios are shown on request.

### 13.2 Folio overview

A folio opens as itself, like a case in a help desk or a card on a project board, not as a folder. Its main view shows, on one page:

- Title, state (with the reason when it is blocked, waiting or a draft) and Mark Completed.
- Description and files (attachments and notes).
- The whole conversation from `comms/` (emails, comments, updates, agents' reports) in time order, with a composer that takes text and files.
- A side column: the folios inside it (sub-folios), with a one-line add; details: status, type, owner, target date, tags, what it waits on, **CC** in its two lists, **Team** and **Client** (people and channels, each showing whether this deployment delivers to it, and movable between the lists), its email address, repositories, **tasks** (each with its state, environment and whether it is overdue; 5.8), recent changes and sharing.

Everything is edited in place, and anything dropped on the page is added to the folio. Folios inside a folio are secondary: they show within it, not alongside it in lists of folios or on its folder's board (its card counts them). For a small folio this page should feel simple rather than empty; for a larger one it should offer a concise route to the detail without becoming a dashboard requiring constant maintenance.

### 13.3 Work inside a folio

The folios inside a folio can also be shown on their own (and a folder's folios are shown) as a **board** (13.1.1) or a **list** with Name, Type, Status, State (readiness), Owner and Modified columns, sortable and filterable by tag, plus a Ready view. Opening one shows its own page or a Quick Look panel: status, type, owner, tags, blockers, conversation and files together, with drop and quick add.

### 13.4 Feedback workspace

People can create or edit draft forms, publish them, review responses, and triage submissions. The UI should make it obvious which preview or artifact version a response concerns and whether a folio has been created for it.

### 13.5 Artifact workspace

Artifacts should offer a library view, revision history, preview/share actions, and related folios. Users should be able to see exactly which version a customer reviewed and what has been delivered since.

### 13.6 File view

A file explorer is essential, not merely an administrative escape hatch. People should be able to view the actual folder tree and inspect ordinary Markdown, JSON, and common media files. The product must never conceal essential content behind a UI-only object whose representation is missing from the folder.

### 13.7 Connected agents and integrations

People should be able to see which external agents can access their content, the broad extent of their permissions, and how to revoke access. Connection settings should explain whether a reference is portable, whether a live service is attached, and whether an action requires approval.

---

## 14. Representative workflows

### 14.1 An afternoon support request

An account manager creates a folio called “Broken donation form.” They attach a forwarded support email, mark it an urgent bug, and link the relevant GitHub repository. An engineer investigates through their preferred tools, fixes the problem, attaches the result, and posts a resolution update. The folio is marked completed that afternoon. Its contents remain understandable if copied to a local folder six months later.

### 14.2 A multi-month website refresh

The team creates a folio for the refresh with folios inside it for design, content, and launch readiness. Preview builds are published as artifacts. Reviewers receive links to a preserved preview version and a feedback form. Responses are triaged into folios, blockers are tracked, decisions are recorded, and approved versions remain identifiable. The final folio becomes a durable record of what was requested, reviewed, and delivered.

### 14.3 Work involving several systems

One folio references two GitHub repositories, a read-only support-data MCP connection, and a documentation MCP connection. A person authorises an external agent to inspect the folio and assist with a piece of work. The agent can read the stored evidence and call only approved external tools. It may update folios if granted write access. The folio continues to make sense when those external systems are no longer connected.

### 14.4 Customer feedback becomes accountable work

A customer reviews a new website preview and submits a form noting a mobile layout problem. The submission is retained with its form revision and target artifact version. A human creates a folio from the response inside the design folio, marks it `discovered_from` that work, and assigns it. The fix is demonstrated in a newer artifact version, and the folio can show the entire path from report to resolution.

### 14.5 Importing a folio elsewhere

A completed folio is exported and later imported into another authorised folder or storage environment. Folios inside it, relationships, notes, decisions, feedback, and artifacts remain intact. The receiving administrator grants new access and reconnects any necessary external services. No old access credential is silently transferred.

---

## 15. Experience and quality requirements

These are product expectations, independent of a particular delivery mechanism.

**Clarity.** A nontechnical person should be able to create a folio, read status, request feedback, and review an artifact without learning infrastructure terms.

**Small-work friendliness.** A folio should not require milestones, epics, estimates, sprints, or formal workflows merely to track one issue.

**Scalable organisation.** A folio containing hundreds of folios inside it should still permit filtering, dependency navigation, source tracing, and quick discovery of what is ready or blocked.

**Portability.** A folder can be opened offline, and its substantive content retains its meaning without the Folio service. Missing external integrations are disclosed rather than treated as missing folio data.

**Interoperability.** A capable third-party MCP client can access authorised folios without a built-in model provider, a special chat session, or an agent-specific copy of work state.

**Auditability.** Significant business changes are attributable where known. Unverified direct file edits are not falsely represented as securely audited application actions.

**Safety.** Customers cannot see other accounts' folios by guessing paths or links. Review access is narrower than member access. Untrusted previews and source content do not gain privileged authority.

**Resilience.** Loss of an index, cached view, or hosted integration should not destroy the underlying folio record.

**Accessibility.** Forms, board and list navigation, and previews should use readable labels, keyboard-accessible controls, and accessible interaction patterns. Artifact content itself may require additional accessibility work and should not be falsely certified by the platform.

---

## 16. Product acceptance scenarios

The product should be considered faithful to this specification when the following statements are true:

1. A folio can be created as an ordinary folder with `folio.json` and `README.md` and subsequently recognised by the product.
2. A folio can be exported, opened offline, and understood without access to D1, R2, Delegate, Core, GitHub, Slack, or an MCP server.
3. Folio titles, statuses, the folios inside them, decisions, feedback, artifacts, comments, and substantive history all originate from the folio files rather than a hidden content database.
4. Two different account members can work on the same folio without silently overwriting each other's updates.
5. A folio can hold folios, have blockers, related folios, and discovery history, and its readiness is explained in ordinary language.
6. Hundreds of fine-grained execution steps can be associated with one customer-facing folio without producing hundreds of visible folios.
7. An email or feedback response can become a folio with a traceable link to its retained original evidence.
8. A published feedback response remains associated with the form definition that the respondent answered.
9. Feedback on a preview can identify an immutable artifact version, and reviewers do not need access to unrelated folio contents.
10. Multiple git repositories (GitHub or otherwise) and multiple named MCP connections can be listed in one folio without any live connection, and missing live connections are clearly shown after export/import.
11. An external agent can read and, when explicitly permitted, update the same folio content that humans use, without native Folio chat.
12. Folder-level and folio-level permissions are respected, and revoking a hosted permission removes subsequent hosted access.
13. No usable credentials or hosting-specific permission grants are required inside a portable folio.
14. A simple folio remains simple, while a larger one supports hierarchy, evidence, review, and durable decisions.
15. The application consistently uses **folder**, **folio**, **feedback**, and **artifact** as its principal terms.

---

## 17. Deliberate boundaries and open product choices

The following choices are intentionally left flexible, provided the foundational promises are preserved:

- **How elaborate workflows become.** Additional states and custom fields may be valuable, but they should not complicate the default experience or undermine portable records.
- **How much execution history is shown.** Technical actions may be summarised by default, with detailed records available for audit and diagnosis.
- **How collaboration is expressed.** Comments, mentions, notifications, and review requests may be added without turning Folio into another chat service.
- **How much of an external source is captured.** A live link may suffice for transient context, while consequential evidence needs a retained snapshot or original.
- **Which artifact types receive in-browser previews.** Raw files always remain available; safe rendering is a separate capability.
- **What search experience is offered.** Search can improve considerably without becoming authoritative storage.
- **Whether folios later support templates or reusable practices.** Templates should produce ordinary folio folders, not introduce invisible state or mandatory infrastructure.
- **Whether tasks become folios.** Each task has its own folder in `tasks/` (5.8) so it could later gain a conversation, sharing or folios of its own without moving.

These are areas for product evolution, not reasons to weaken the core folder model.

---

## 18. Governing principle

> **The folder is the product record. Everything else is a way to understand, secure, share, or work with that folder.**

A successful folio stands on its own. The hosted application provides a pleasant human workspace and a reliable bridge to agents and external systems, but the work, evidence, feedback, decisions, and deliverables belong to the folio itself.

---

## 19. Version 1 scope and deferred work

### In version 1

- The portable folio format and the `@engine9/folio` library (validation, folios inside folios, relationships, readiness, change history, repository listing, import checks, search), with examples.
- Hosting at `folio.engine9.ai` on Cloudflare: a folder tree in R2 (top-level folders, folders, folios, folios in folios), a D1 control plane for the folio index and access on folders.
- Sign-in through Delegate via `@engine9/core`; permissions on any folder, subfolder or folio, inherited downwards; conflict-safe editing.
- An MCP endpoint over the same folio content, with scoped, revocable agent access.
- A browser workspace laid out like a Finder window: folio list, the folio's folder, the folios inside it as a board or list (with readiness, type and tags), Quick Look, repositories, files, sharing.
- Drag and drop, paste and upload into a folio, filed by the library's routing rule (8.6): text saved as Markdown, HTML or plain text by detection, with the type chosen before or changed after; Asana, Trello and Folio-list exports imported as folios (4.4.1).
- Email forwarding to a folio's intake address (8.1).
- Things to tick off as sub-folios (5.9): a checkbox beside each folio inside a folio marks it Completed; old README checklists are turned into sub-folios.
- Tasks (5.8): engine9-style task records in `tasks/`, kept by agents over MCP (`add_task`, `update_task`, `list_tasks`, `get_task`) and the library, shown on the folio's page.

### Deferred, and what will be needed

| Item | Status | What it needs |
|---|---|---|
| Email forwarding (8.1) | Built; needs switching on | Cloudflare Email Routing on the intake domain with a catch-all rule sending to the `folio` Worker. **The owner sets this up in the Cloudflare dashboard.** Thread matching for replies and Queues for heavy processing come later. |
| Slack capture (8.2) | Version 2 | A Slack app and workspace authorisation. |
| CC delivery (5.7) | Optional add-on per deployment | The CC list, its UI and crediting of replies are built. Sending to email, Slack or SMS is a separate add-on each deployment configures (folio-server's DEPLOY.md, "CC delivery"). |
| Automated GitHub retrieval | Not planned for v1 | Repository listing (3.2.1) is complete without it. |
| Static website previews (7.3) | Blocked on a TODO | A separate registrable preview domain (see 7.4). |
| Feedback forms, artifacts and decisions in the browser UI | After v1 core | The formats are specified and have examples; the interface follows. |
| Reading spreadsheets, Parquet and compressed exports (8.4.1) | Held and summarised by name only | A parser that runs in Workers within memory limits. |
| Text copies of `.msg` emails (3.7) | `.msg` files are stored unread | An Outlook message parser. |
