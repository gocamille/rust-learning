# Rust Learning System

A self-directed Rust learning system with spaced repetition, AI mentorship, and curated reference materials. Built following [Block's MCP Playbook](https://engineering.block.xyz/blog/blocks-playbook-for-designing-mcp-servers) for optimal AI integration.

## Overview

This system helps you learn Rust by:
- **Studying real codebases** with AI-guided explanations
- **Tracking concept mastery** with spaced repetition scheduling
- **Quizzing you** on concepts due for review
- **Maintaining context** across learning sessions
- **Referencing curated books** synced locally as markdown

```
┌─────────────────────────────────────────────────────────────────┐
│                        AI Client                                │
│              (Claude Desktop / Claude Code)                     │
└─────────────────────────┬───────────────────────────────────────┘
                          │ MCP Protocol
                          ▼
┌─────────────────────────────────────────────────────────────────┐
│                    MCP Server v3.0.0                            │
│              (rust-learning-mcp)                                │
│                                                                 │
│  Tools (4 workflow-oriented):                                   │
│  • start_session     • record_review                            │
│  • log_learning      • query                                    │
│                                                                 │
│  Resources:                                                     │
│  • rust-learning://references/{source}/{chapter}                │
│                                                                 │
│  Prompts:                                                       │
│  • mentor            (Rust learning mentor behavior)            │
└─────────────────────────┬───────────────────────────────────────┘
                          │ File I/O
                          ▼
┌─────────────────────────────────────────────────────────────────┐
│                    Local Files                                  │
│                                                                 │
│  ~/rust-learning/                                               │
│  ├── state.json      # Learning progress (JSON format)          │
│  ├── MENTOR.md       # AI behavior instructions                 │
│  ├── references/     # Synced books & documentation             │
│  └── sessions/       # Detailed session logs                    │
└─────────────────────────────────────────────────────────────────┘
```

## Quickstart

### 1. Install Dependencies

```bash
# Python dependencies (for reference sync)
python3 -m pip install requests beautifulsoup4 markdownify pymupdf

# Node dependencies (for MCP server)
cd ~/rust-learning/mcp-server
npm install
npm run build
```

### 2. Sync Reference Materials

```bash
cd ~/rust-learning
python3 scripts/sync-rust-references.py
```

This downloads and converts 11 reference sources (~213 chapters) to local markdown.

### 3. Configure Your AI Client

#### Claude Desktop

Add to `~/Library/Application Support/Claude/claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "rust-learning": {
      "command": "/path/to/node",
      "args": ["/Users/YOUR_USERNAME/rust-learning/mcp-server/dist/index.js"]
    }
  }
}
```

> **Note:** Use the full path to `node`. Find it with `which node`.

#### Claude Code

Add to `~/.claude/settings.json`:

```json
{
  "mcpServers": {
    "rust-learning": {
      "command": "/path/to/node",
      "args": ["/Users/YOUR_USERNAME/rust-learning/mcp-server/dist/index.js"]
    }
  }
}
```

Slash commands are also available:

```bash
cp ~/rust-learning/commands/*.md ~/.claude/commands/
```

### 4. Start Learning

**Claude Desktop:**
> "Start a Rust learning session"

**Claude Code:**
```
/learn @path/to/some/rust/file.rs "understand error handling"
```

## Architecture

### Design Principles

Following [Block's MCP Playbook](https://engineering.block.xyz/blog/blocks-playbook-for-designing-mcp-servers):

1. **Workflow-first, not API-mirroring** — 4 tools instead of 12 CRUD operations
2. **Single risk level per tool** — Read-only tools separate from write tools
3. **Token budget management** — All outputs capped, large files rejected (>400KB)
4. **MCP Resources for data** — References exposed as browsable resources
5. **MCP Prompts for behavior** — Mentor prompt as a first-class prompt

### Components

| Component | Purpose | Location |
|-----------|---------|----------|
| **MCP Server** | Exposes learning tools via Model Context Protocol | `mcp-server/` |
| **State File** | Tracks concepts, flashcards, mastery levels (JSON) | `state.json` |
| **Mentor Prompt** | Defines AI teaching behavior | `MENTOR.md` |
| **References** | Curated Rust books as markdown | `references/` |
| **Session Logs** | Detailed records of each session | `sessions/` |
| **Slash Commands** | Quick actions for Claude Code | `commands/` |
| **Sync Script** | Downloads and converts references | `scripts/` |

### State Management

Learning state is stored in `state.json`:

```json
{
  "version": 1,
  "lastUpdated": "2024-01-20",
  "concepts": [
    {
      "id": "ownership-borrowing",
      "name": "Ownership & Borrowing",
      "mastery": "exposed",
      "firstSeen": "2024-01-15",
      "lastReviewed": "2024-01-20",
      "timesReviewed": 3,
      "reviewDue": "2024-01-28",
      "notes": "Understood move semantics, need more practice"
    }
  ],
  "flashcards": [
    {
      "id": "a1b2c3d4",
      "question": "What happens when you assign a String to another variable?",
      "answer": "Ownership moves. The original variable becomes invalid.",
      "source": "effective-rust",
      "interval": 4,
      "ease": "normal",
      "reviewDue": "2024-01-24"
    }
  ],
  "codebasesStudied": [...],
  "sessionLog": [...]
}
```

### Spaced Repetition Algorithm

Review intervals use exponential backoff:
- **Interval** = 2^(times_reviewed) days, capped at 30
- **Pass**: times_reviewed += 1, schedule next review
- **Partial**: same interval, note the gap
- **Fail**: reset to 0, demote mastery if internalized

Flashcard intervals adjust by ease:
- **Easy**: interval × 2.5
- **Normal**: interval × 2
- **Hard**: interval × 1.5

## MCP API Reference

### Tools (4 total)

#### `start_session` (read-only)

Initialize a learning session. Returns focused summary, not full state.

**Parameters:** none

**Returns:**
```json
{
  "summary": {
    "totalConcepts": 18,
    "conceptsByMastery": { "notStarted": 10, "exposed": 6, "internalized": 2 },
    "totalFlashcards": 15
  },
  "dueReviews": {
    "count": 3,
    "concepts": [{ "id": "...", "name": "...", "mastery": "..." }],
    "flashcards": [{ "id": "...", "question": "..." }]
  },
  "recentSessions": ["2024-01-20: tokio - async runtime"],
  "hint": "You have reviews due. Consider reviewing before learning new material."
}
```

#### `record_review` (write)

Record a review result for a concept or flashcard.

**Parameters:**
```json
// For concepts:
{ "type": "concept", "id": "ownership-borrowing", "result": "pass" }

// For flashcards:
{ "type": "flashcard", "id": "a1b2c3d4", "ease": "normal" }
```

**Returns:** Next review date, updated mastery/interval

#### `log_learning` (write)

Log a completed learning session. Optionally creates flashcards.

**Parameters:**
```json
{
  "codebase": "tokio",
  "topic": "async runtime internals",
  "summary": "Learned about task scheduling and work stealing",
  "conceptsCovered": ["async-await", "futures"],
  "newFlashcards": [
    { "question": "What is work stealing?", "answer": "..." }
  ]
}
```

**Returns:** Session file path, flashcard IDs created

#### `query` (read-only)

Paginated, filtered queries on learning state.

**Parameters:**
```json
{
  "target": "concepts",           // concepts | flashcards | due | summary
  "filter": {
    "mastery": "exposed",         // optional
    "dueOnly": true               // optional
  },
  "pagination": {
    "offset": 0,
    "limit": 20                   // max 50
  }
}
```

**Returns:** Paginated results with total count

### Resources

References are exposed as MCP Resources, not tools.

**List resources:**
```
rust-learning://references/effective-rust/01-preface.md
rust-learning://references/rust-for-rustaceans/02-types.md
...
```

**Size limit:** Files > 400KB are rejected with actionable error message.

### Prompts

#### `mentor`

Returns the Rust learning mentor prompt from `MENTOR.md`.

**Usage:** Request this prompt at conversation start to establish learning context.

## Usage Patterns

### Claude Desktop

Claude Desktop works entirely through MCP tools. No file system access.

**Start a session:**
> "Start a Rust learning session"

Claude calls `start_session` and receives your progress summary and due reviews.

**Study code:**
> "Help me understand this Rust code: [paste code]"

**Review due concepts:**
> "Quiz me on what's due for review"

Claude calls `query` with `target: "due"`, then uses `record_review` for each.

**End session:**
> "Reflect on this session and log what we learned"

Claude calls `log_learning` to record progress and create flashcards.

### Claude Code (CLI)

Claude Code has both MCP tools AND file system access.

**Slash commands:**

| Command | Purpose |
|---------|---------|
| `/learn` | Start interactive lesson with code |
| `/review` | Quiz on due concepts/flashcards |
| `/reflect` | Update state from conversation |
| `/improve` | Suggest MENTOR.md improvements |

**Direct file references:**
```
/learn @src/main.rs "understand the async runtime setup"
```

**Full workflow:**
```
> /learn @tokio/src/runtime/scheduler/multi_thread/mod.rs "understand work stealing"

[Interactive lesson happens]

> /reflect

[State updated, session logged]
```

### Other MCP Clients

Any MCP-compatible client can use the tools. Minimal workflow:

1. `start_session` — Get context at conversation start
2. Read resources as needed — `rust-learning://references/...`
3. `log_learning` — Persist learning at conversation end

## Reference Sources

### Synced Sources (11 total)

| Source | Type | Focus |
|--------|------|-------|
| **effective-rust** | mdBook | Idiomatic patterns, pitfalls |
| **rust-design-patterns** | mdBook | Idioms, patterns, anti-patterns |
| **rust-api-guidelines** | mdBook | Library design conventions |
| **rust-atomics-and-locks** | mdBook | Concurrency, memory ordering |
| **async-book** | mdBook | Futures, async/await |
| **rustonomicon** | mdBook | Unsafe Rust, FFI |
| **rust-macros** | mdBook | Declarative & procedural macros |
| **apollo-rust-best-practices** | GitHub | Team conventions |
| **rust-in-action** | PDF | Systems concepts, projects |
| **rust-for-rustaceans** | PDF | Advanced techniques |
| **black-hat-rust** | PDF | Security, offensive tooling |

### Adding New Sources

Edit `scripts/sync-rust-references.py` and add to the appropriate list:

```python
MDBOOK_SOURCES = [
    {
        "name": "my-new-book",
        "url": "https://example.com/book/",
        "description": "Description here"
    },
    ...
]
```

Then re-run the sync script.

## Directory Structure

```
~/rust-learning/
├── README.md                    # This file
├── MENTOR.md                    # AI mentor behavior definition
├── state.json                   # Learning state (JSON format)
│
├── references/                  # Synced reference materials
│   ├── INDEX.md                 # Master index of all sources
│   ├── effective-rust/
│   │   ├── _meta.json           # Source metadata
│   │   ├── 01-preface.md
│   │   └── ...
│   └── ...
│
├── sessions/                    # Detailed session logs
│   └── {codebase}/
│       └── {date}-{topic}.md
│
├── commands/                    # Claude Code slash commands
│   ├── learn.md
│   ├── review.md
│   ├── reflect.md
│   └── improve.md
│
├── scripts/
│   ├── sync-rust-references.py  # Reference sync script
│   └── migrate-state.js         # Migrate state.md → state.json
│
└── mcp-server/                  # MCP server v3.0.0
    ├── package.json
    ├── tsconfig.json
    ├── vitest.config.ts
    ├── src/
    │   ├── index.ts             # Entry point
    │   ├── server.ts            # MCP server setup
    │   ├── tools.ts             # 4 workflow tools
    │   ├── types/               # TypeScript types
    │   ├── schemas/             # Zod validation
    │   └── services/            # Business logic
    └── dist/
        └── index.js             # Compiled server
```

## Configuration

### Environment Variables

| Variable | Default | Description |
|----------|---------|-------------|
| `RUST_LEARNING_DIR` | `~/rust-learning` | Base directory for all files |
| `MAX_INTERVAL_DAYS` | `30` | Maximum review interval |
| `MAX_OUTPUT_TOKENS` | `8000` | Token budget for tool outputs |
| `LOG_LEVEL` | `info` | Logging level (debug, info, warn, error) |

### Customization

**Modifying the Mentor Behavior:**
Edit `MENTOR.md` to change teaching style, commands, or lesson structure.

**Adding Concepts:**
Use the `log_learning` tool with `conceptsCovered` to mark concepts as exposed, or edit `state.json` directly.

**Extending the Server:**
See `mcp-server/src/tools.ts` for tool implementations. After changes:
```bash
cd mcp-server && npm run build
```

## Troubleshooting

### MCP Server Won't Connect

1. **Check node path:** Claude Desktop needs the full path to node
   ```bash
   which node
   # Use this path in your config
   ```

2. **Test the server manually:**
   ```bash
   echo '{"jsonrpc":"2.0","method":"tools/list","id":1}' | \
     /path/to/node ~/rust-learning/mcp-server/dist/index.js
   ```

3. **Check for build errors:**
   ```bash
   cd ~/rust-learning/mcp-server
   npm run build
   npm test
   ```

### Migrating from v2.0 (state.md → state.json)

If you have an existing `state.md` file:

```bash
cd ~/rust-learning
node scripts/migrate-state.js
```

This converts your markdown state to JSON format.

### State File Issues

The state file is now JSON. If you see parse errors:

1. Check `state.json` for valid JSON syntax
2. Run `npm test` in `mcp-server/` to verify schemas
3. Restore from backup or delete to regenerate defaults

### Reference Too Large

Files > 400KB are rejected per [Block's playbook](https://engineering.block.xyz/blog/blocks-playbook-for-designing-mcp-servers). Options:

1. Request a specific section using the `query` tool
2. Use shell commands to extract portions: `head -n 500 file.md`
3. The error message includes the file size and limit

## Development

```bash
cd mcp-server

# Install dependencies
npm install

# Build
npm run build

# Run tests (60 tests)
npm test

# Watch mode
npm run dev

# Type check
npm run typecheck
```

## License

Personal learning tool. Reference materials retain their original licenses.
