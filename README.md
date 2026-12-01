> [!NOTE]
> **A fork of [masonfox/tome](https://github.com/masonfox/tome)**, by Mason Fox. It adds a signed-in API with API tokens, books without Calibre, progress from Audiobookshelf and Grimmory (Kobo), and a feed for the [life store](https://github.com/briandenicola/lifestore). The image is `ghcr.io/briandenicola/tome`.

<div align="center">

# 📚 Tome

**Tome** is a self-hosted book tracking web application that integrates directly with Calibre's database to provide reading progress tracking, status management, and streak functionality.

[🚀 Get Started](#get-started) • [📦 Original project](https://github.com/masonfox/tome)

<p align="center">
  <img src="./docs/assets/dashboard.png" alt="BookLore Demo" width="800px" style="border-radius: 10px; box-shadow: 0 4px 6px rgba(0,0,0,0.1);" />
</p>

<details> <summary>Additional Screenshots</summary>

**Library**
![Library UI](./docs/assets/library.png)

**Book Detail**
![Book UI](./docs/assets/book-detail.png)

**Shelves**
![Shelves UI](./docs/assets/shelves.png)

**Shelf**
![Shelf UI](./docs/assets/shelf.png)

**Series**
![Series UI](./docs/assets/series.png)

**Journal**
![Journal UI](./docs/assets/journal.png)

**Streak**
![Streak UI](./docs/assets/streak.png)

**Goals**
![Goals UI](./docs/assets/goals.png)

**Tag Manager**
![Tag Manager UI](./docs/assets/tags.png)

</details>

<br>

[![Release](https://img.shields.io/github/v/release/briandenicola/tome?color=4c6ef5&style=for-the-badge&logo=github)](https://github.com/briandenicola/tome/releases) [![License](https://img.shields.io/github/license/briandenicola/tome?color=fab005&style=for-the-badge)](LICENSE)

Tome was written by [Mason Fox](https://github.com/masonfox); support the original work [here](https://www.buymeacoffee.com/masonfox).

---

</div>

## What is Tome?

Tome is a local-first book tracking application that gives you durable ownership of your reading history. It tracks reading progress, sessions, and streaks for books in your Calibre library, books you add by hand (on an e-reader, an audiobook, or on the shelf), or both—without requiring cloud services.

Your reading data lives locally, under your control, and survives platform changes forever.

## Features

- 🔗 **Calibre Integration (optional)**: Integrates directly with Calibre, automatically syncing your library
- 🔎 **Life store feed**: a read-only feed of your reading for the [life store](https://github.com/briandenicola/lifestore)
- 🤖 **MCP server for AI agents**: agents can search your library, add books to your backlog and queue them, and recommend what to read next from your Grimmory library and your reading history ([docs](docs/DEPLOYMENT.md#ai-agents-mcp))
- 🎧 **Progress from your reading apps**: Audiobookshelf and Grimmory (with its Kobo sync) progress is logged for you
- ➕ **Books without Calibre**: Add books by hand with a cover upload or URL; fill the details from an ISBN with one click (Open Library)
- 📖 **Reading Progress Tracking**: Track page-based or percentage-based progress with history
- 📈 **Enhanced Reading Streaks**: Daily streak tracking with configurable goals and analytics
- ▶️ **Book Status Management**: Organize books by reading status (To Read, Read Next, Reading, Read, and DNF). Supports rereads while preserving previous reading sessions.
- 🏷️ **Robust [Tag Management](https://github.com/masonfox/tome/discussions/225)**: Easily remove a tag from many books in a single click, merge multiple tags into one, and bulk delete tags.
- 📊 **Statistics Dashboard**: Comprehensive reading statistics
- 🥇 **Annual goals**: Set and track annual reading goals
- 🌐 **OPDS Catalog** - [OPDS](https://opds.io/) support to download books on the go with Tome enhancements ([docs](https://github.com/masonfox/tome/wiki/OPDS))
- 🪛 **Self-Hosted**: Full control over your data with no external dependencies

## Get Started

### Production Deployment

For detailed production deployment instructions, see [the deployment guide](./docs/DEPLOYMENT.md).

### Local Development

```bash
# Install dependencies
bun install

# Configure environment
cp .env.example .env
# Edit .env: set CALIBRE_DB_PATH to your Calibre library, or remove it to run without Calibre

# Run database migrations
npm run db:migrate

# (Optionally) run DB seeder
npm run db:seed

# Start development server
bun run dev
```

Visit [http://localhost:3000](http://localhost:3000) and sync your Calibre library from the Library page.

## ⚠️ Calibre Safety

Tome reads from and writes to Calibre's `metadata.db`. **Concurrent writes** (for example, editing tags or ratings in Tome while Calibre is running) can lead to database locks or unpredictable results. **Read-only access is safe!**

## Roadmap
This fork's changes are in its [releases](https://github.com/briandenicola/tome/releases) and pull requests. Report problems with it as [issues here](https://github.com/briandenicola/tome/issues), not upstream. The original project's roadmap and discussions are at [masonfox/tome](https://github.com/masonfox/tome).

## Documentation

Comprehensive documentation is available in the [`/docs`](./docs) directory:

- **[Documentation Index](./docs/README.md)** - Complete guide to all documentation
- **[Deployment Guide](./docs/DEPLOYMENT.md)** - Docker deployment, migrations, and production setup
- **[Database Management](./docs/DATABASE.md)** - Schema management, backups, and maintenance
- **[Troubleshooting](./docs/TROUBLESHOOTING.md)** - Common issues and solutions
- **[Architecture](./docs/ARCHITECTURE.md)** - System architecture and patterns
- **[Testing Guide](./__tests__/README.md)** - Testing patterns and best practices


## Contributing

Contributions are welcome! Before contributing, please:

1. Read the [Architecture Documentation](./docs/ARCHITECTURE.md) to understand the system design
2. Review the [Constitution](./.specify/memory/constitution.md) for project principles
3. Check the [Testing Guide](./__tests__/README.md) for testing best practices
4. Ensure all tests pass: `npm test`

## License

MIT

## Acknowledgments

Built with a focus on local-first architecture, durable data ownership, and seamless Calibre integration.
