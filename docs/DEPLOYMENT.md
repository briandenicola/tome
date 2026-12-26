# Deployment Guide

This guide covers deploying Tome using Docker, including configuration, volume management, and production best practices.

## Calibre (optional)

Tome runs with or without a Calibre library.

- **Without Calibre**, leave `CALIBRE_DB_PATH` unset and skip the `/calibre` volume. Add books under **Library → Add book**: a title, authors, pages and a cover (an image file or its web address). **Look up** fills the form from the book's ISBN, using Open Library; it's the only time Tome calls a service on the internet, and only when you click it. Sync Calibre and OPDS are hidden or empty.
- **With Calibre**, its books sync as before, with covers from the library and ratings and tags written back to Calibre. You can still add books by hand beside them: they're never orphaned by a sync, and their ratings and tags stay in Tome. Edit a Calibre book's details in Calibre; edit a book added by hand from its page (**Edit details**, **Remove book**). Any book can be removed from Tome, from its page or by selecting books in the library: it goes with its reading history. A Calibre book stays in Calibre, untouched, and Tome stops adding it back, from the Calibre sync or from reading on it in Audiobookshelf or Grimmory (or it sitting on the Kobo shelf); **Settings → Removed Calibre books** lists those, and **Restore** brings one back as a new, unread book.

Covers of books added by hand are kept in `covers/` next to the database (`/app/data/covers`). Tome's backups copy them with the database (see [Database Backups](#database-backups)).

**Note**: With Calibre, Tome needs write access to sync ratings and tags back. You will need to provide an *absolute* path to your Calibre Library folder. Common Calibre library locations:
- **Linux**: `~/Calibre Library/metadata.db`
- **macOS**: `~/Documents/Calibre Library/metadata.db`
- **Windows**: `C:\Users\<username>\Calibre Library\metadata.db`

## Volumes

| Volume Mount | Container Path | Purpose | Required |
|-------------|----------------|---------|----------|
| `/path/to/storage` | `/app/data` | Tome SQLite database, covers of books added by hand, backups, logs | Yes |
| `/path/to/calibre/library` | `/calibre` | Location of your Calibre library | Only with Calibre |

## Docker Deployment Options

Currently, the *only way* to run Tome is through [Docker](https://www.docker.com/). If you're unfamiliar with Docker, I suggest option #1.

### 1. Docker Desktop

[Install Docker Desktop](https://www.docker.com/products/docker-desktop/) and create a container using their GUI, as described in [this article](https://www.educative.io/answers/how-to-create-a-docker-container-in-docker-desktop).

The image is: `ghcr.io/briandenicola/tome:latest`. Fill in the volumes detailed above.

**Image tags:** `latest` and the version (`0.95.2`, `0.95`) are built from `main`, for amd64 (x86) only.

### 2. Docker CLI
After replacing the host volume references, run this from the command line or terminal:

```
docker run -d \
  --name tome \
  -p 3000:3000 \
  -v /path/to/storage:/app/data \
  -v /path/to/calibre/library:/calibre \
  -e PUID=1000 \
  -e PGID=1000 \
  --restart unless-stopped \
  ghcr.io/briandenicola/tome:latest
```

### 3. Preferred: Docker Compose

```
version: '3.8'

services:
  tome:
    image: ghcr.io/briandenicola/tome:latest
    container_name: tome
    ports:
      - "3000:3000"
    environment:
      - AUTH_PASSWORD=hello # remove to disable auth
      # Set PUID/PGID to match your user (run 'id' to find your values)
      - PUID=1000  # Change to your UID
      - PGID=1000  # Change to your GID
    volumes:
      # Persist SQLite database
      - /path/to/storage:/app/data
      # Calibre library
      - /path/to/calibre/folder:/calibre
    restart: unless-stopped
```

**Access the application** at http://localhost:3000. If needed, the `PORT` value in the `.env` can be adjusted to change your local port.


## Environment Variables

| Variable | Default | Description |
|----------|---------|-------------|
| `NODE_ENV` | `production` | Runtime environment |
| `AUTH_PASSWORD` | (none) | Enables authentication when set. Example: `helloworld`. Every page and `/api` route then needs a sign-in or an API token; see [Authentication](#authentication) |
| `AUTH_SECRET` | (made for you) | The secret sign-ins are signed with. Unset, Tome makes one and keeps it in `.auth-secret` next to the database. Changing it, or the password, signs everyone out |
| `CALIBRE_DB_PATH` | (none) | Path to Calibre metadata.db inside container. Recommended: `/calibre/metadata.db`. Leave unset to run without Calibre |
| `AUDIOBOOKSHELF_URL` | (none) | Audiobookshelf's address, e.g. `http://audiobookshelf:80`. With `AUDIOBOOKSHELF_API_KEY`, turns on progress sync from it; see [Reading apps](#reading-apps) |
| `AUDIOBOOKSHELF_API_KEY` | (none) | An API key (or API token) of your Audiobookshelf user |
| `GRIMMORY_URL` | (none) | Grimmory's address, e.g. `http://grimmory:6060`. With the two below, turns on progress sync from it (Kobo progress included) |
| `GRIMMORY_USERNAME` | (none) | Your Grimmory username |
| `GRIMMORY_PASSWORD` | (none) | Your Grimmory password (Grimmory has no API keys) |
| `GRIMMORY_KOBO_SHELF` | `to-read` | Where books on your Grimmory **Kobo** shelf go in Tome: `to-read` (the pile), `read-next` (the end of the queue), or `off`. See [Reading apps](#reading-apps) |
| `SOURCE_SYNC_MINUTES` | `15` | How often Tome reads progress from those apps |
| `PORT` | `3000` | Application port |
| `DATABASE_PATH` | `/app/data/tome.db` | Path to Tome's SQLite database |
| `PUID` | `1001` | User ID to run as (for fixing volume permissions) |
| `PGID` | `1001` | Group ID to run as (for fixing volume permissions) |

## Reading apps

Tome can log your progress from the apps you read in, so you don't type it in: **Audiobookshelf** for audiobooks (and its ebooks), and **Grimmory** for ebooks, which includes what your Kobo syncs to it. Set the variables above and restart Tome; **More → Sync** (`/sync`) shows each app, its last sync, and a **Sync now** button.

- **The first sync** only notes where every book is. Nothing from before is logged, so history you logged by hand isn't doubled. After that, every sync logs the reading since the last one, as a percentage, with the note "Synced from Audiobookshelf" (or Grimmory). Several syncs on one day move that day's entry on rather than adding more.
- **Matching.** Each app book is matched to a Tome book by ISBN, else by title and an author's surname. A book Tome doesn't have is added, with its cover, once there's new reading on it. **More → Sync** lists every match; **Change** points one at another Tome book or adds it as a new book.
- **Finished** in the app marks the book read in Tome, on the day it was finished. Reading it again in the app starts a re-read, once a sync sees the reading move on from the start. Only changing its status in the app (from Read to Reading or Unread, say) doesn't: the book stays read in Tome.
- **Never backwards.** If Tome is already further on (you logged by hand, or the other app is ahead), nothing is logged.
- **Page counts.** Tome needs a book's page count to start it, and counts pages for streaks and stats. Grimmory's books bring theirs. For an audiobook without one, Tome looks up the print edition's page count on Open Library by ISBN, and failing that estimates one from the audiobook's length (about 30 pages an hour), shown as "≈ 412 pages (estimated)". Set the real count on the book's page at any time: the logged progress keeps its percentages and its pages are recounted. A book Tome knows neither the ISBN nor the length of waits ("needs a page count" in Settings) until you set one; its reading is logged on the next sync.
- **The Kobo shelf.** Every Grimmory sync also reads your **Kobo** shelf (the one Grimmory syncs to your Kobo) and puts the books **Tome already has** in its backlog: the to-read pile, or read-next with `GRIMMORY_KOBO_SHELF=read-next`. Matching is by ISBN, else title and an author's surname. Tome never adds a shelf book by itself, so a near-miss can't make a copy: a book it can't match is listed on **More → Sync** under "books on the Kobo shelf Tome couldn't match", where you **Match** it to a Tome book, **Add as new book**, or **Ignore** it; matched and added books go in the backlog. Unmatched books are tried again every sync (say the book reaches Calibre later), and drop off the list if they leave the shelf. Each book is queued **once**: taking it off the Kobo shelf leaves it in Tome, and a book you remove from Tome isn't asked about again. Books you're reading, have finished or dropped, or that are already in the backlog, stay where they are. Set `GRIMMORY_KOBO_SHELF=off` to leave the shelf alone.
- Physical books in Grimmory, podcasts, and books marked DNF in Tome are left alone.

Grimmory has no API keys, so Tome signs in as you with `GRIMMORY_USERNAME` and `GRIMMORY_PASSWORD`, keeps the token in memory, and signs in again only when it expires.

## Life store

The [life store](https://github.com/briandenicola/lifestore) reads Tome through `GET /api/lifestore/records`: every book with reading on it (books only on the to-read pile are left out), each with its reads, review, rating and the progress logged in them, a page at a time (`?page=<token>&limit=<1-500>`, answering `{ records, next }`). In Tome, make a token under **Settings → API tokens** with access **Read**, and paste it into the life store's Tome integration. Nothing in Tome is changed by it.

## AI agents (MCP)

Tome is an [MCP](https://modelcontextprotocol.io) server at `/api/mcp`, so an AI assistant or your own agent can manage your backlog and look back on what you've read. Its tools:

| Tool | Does | Needs |
|------|------|-------|
| `search_books` | Finds books already in Tome (Calibre's included) by title, author or ISBN, with their status and, for books being read, their progress | read |
| `list_backlog` | The read-next queue in order, then the to-read pile | read |
| `list_reading` | The books being read now, with start date, progress (percentage, and page when the book has a page count) and what Audiobookshelf or Grimmory last reported | read |
| `lookup_isbn` | A book's details from Open Library, ready for `add_book` | read |
| `add_book` | Adds a book to to-read (or `status: "read-next"`), with an optional cover URL. If Tome already has a book with that ISBN, or that title by that author, it adds nothing and returns the matches | write |
| `queue_book` | Puts a book Tome has into to-read or read-next. Books being read, finished or dropped are left alone; change those in Tome | write |
| `books_read` | The books finished in a year (`year`, default this year), with start and finish dates, days taken, rating, pages, format and tags, and a summary. The same as the reading report | read |
| `year_review` | A year summed up (`year`, default this year), as on the Year in review page: totals, books per month, highlights, favourites, top authors and tags, formats | read |
| `reading_profile` | Your taste from everything finished in Tome (`since` a year, for recent taste): top authors and tags with their average rating, favourites, least liked, re-reads, dropped books, lengths, formats, books per year | read |
| `search_library` | Searches your whole Grimmory library, read or not, by text and facets (`genre:`, `author:`, `tag:`, `series:`...). Each book has genres, tags, moods, pages and Grimmory's ratings, and `tome`: its status, times read and rating in Tome, or null when Tome doesn't have it. Books already read, being read or dropped are hidden unless `includeRead` | read, Grimmory |
| `library_facets` | The genres, tags, moods, authors and series in Grimmory, with counts: the names `search_library` filters by | read, Grimmory |
| `library_book` | One Grimmory book with its description, and what Tome knows of it | read, Grimmory |
| `series_next` | For the series you've been reading in Tome, the next book in Grimmory you haven't read; `gaps` lists series whose next book isn't in Grimmory | read, Grimmory |

The library tools are for recommendations: an agent can read your taste with `reading_profile` and `series_next`, then look through Grimmory with `search_library`. They need Grimmory set up (see [Reading apps](#reading-apps)) and read it live each time; nothing from the library is copied into Tome. They use Grimmory's `/api/v1/books/page`, `/api/v1/books/facets` and `/api/v1/books/{id}` (Grimmory 3.5), which Grimmory calls unstable, so a Grimmory upgrade can break them before it breaks progress sync. A library book matches a Tome book by sync link, else ISBN, else title and an author's surname.

Make a token under **Settings → API tokens** (Write to add books, Read to only look) and give the client the URL and the header. For Claude Code:

```bash
claude mcp add --transport http tome https://tome.example.com/api/mcp --header "Authorization: Bearer tome_..."
```

Any client that speaks Streamable HTTP and can send a header works the same way. The server answers each request with JSON (no streaming, no sessions). Clients that only sign in with OAuth, such as custom connectors on claude.ai, can't use it yet.

## Authentication

With `AUTH_PASSWORD` set:

- **Signing in** sets a session that lasts 30 days. It is signed with `AUTH_SECRET` (or the secret Tome keeps next to its database) and your password, so it can't be forged, and changing the password signs everyone out.
- **Every page and every `/api` route** needs a signed-in session. The exceptions are signing in and out, and OPDS, which asks e-readers for user `tome` and your password (HTTP Basic auth).
- **Other apps** (the life store, an AI assistant, scripts) use an **API token** from **Settings → API tokens**, sent as `Authorization: Bearer <token>`. A read token can only read (`GET`); a write token can do anything the app can. Tokens can't make or revoke tokens. A token is shown once, when it's made; revoke it there when it's no longer needed.
- **After five wrong passwords** from one address, sign-in waits a minute. Behind a reverse proxy, make sure it sends `X-Forwarded-For`, or every client counts as one.

Without `AUTH_PASSWORD`, Tome asks for no sign-in at all. Don't expose it to the internet that way.

## PUID/PGID Support

Tome supports PUID (User ID) and PGID (Group ID) environment variables to eliminate volume permission issues. This feature allows the container to run with the same user/group IDs as your host system, ensuring seamless file access.

### Finding Your UID/GID

On your host system, run:
```bash
id
```

This will output something like:
```
uid=1000(username) gid=1000(groupname) groups=1000(groupname),...
```

Use the `uid` and `gid` values for PUID and PGID.

### Common PUID/PGID Values

| System | Typical PUID | Typical PGID | Notes |
|--------|---------------|-------|-------|
| Linux (first user) | `1000` | `1000` | Most common on Linux machines |
| Docker default | `1001` | `1001` | Tome's default if not specified |
| Synology | `1026` | `100` | Check your NAS user settings |
| macOS/Windows + Docker Desktop | N/A | N/A | Less critical due to virtualization |

### Configuration Examples

**Docker Compose** (recommended):
```yaml
services:
  tome:
    image: ghcr.io/briandenicola/tome:latest
    environment:
      - PUID=1000
      - PGID=1000
```

**Docker CLI**:
```bash
docker run -d \
  -e PUID=1000 \
  -e PGID=1000 \
  ghcr.io/briandenicola/tome:latest
```

## Database Backups

### Using Built-in Backup Scripts

Tome includes automated backup scripts that work inside the container:

```bash
# Create a timestamped backup
docker exec tome npm run db:backup

# List available backups
docker exec tome npm run db:list-backups

# Restore from backup (interactive)
docker exec -it tome npm run db:restore
```

Backups are stored in `data/backups/` inside the container (part of the `tome-data` volume). Each backup holds the database and, beside it as `covers.backup-<time>/`, the covers of books added by hand. Restoring a backup puts its covers back too; the covers in place before are kept in `data/backups/<date>/covers.before-restore-<time>/`. A backup made before this version has no covers with it, and restoring it leaves the current covers as they are.

## Database Migrations

Tome uses Drizzle ORM for database schema management. The migrations run automatically on container startup (before the app starts).

If needed, you can run migrations manually:

```bash
docker exec -it tome npm run db:migrate
```

**However**, you're encouraged to run backups _before_ manually running migrations:

```bash
docker exec tome npm run db:backup
```
This is done automatically on container startup.

## Common Issues

### Permission Errors

**Recommended Solution**: Use PUID/PGID environment variables (see above). This automatically fixes permissions on container startup.

### Port Conflicts

If port 3000 is already in use on your host, remap your container's **external** port:

**Compose**:
```yaml
ports:
  - "3001:3000"
```
or via **CLI**:
```bash
-p 3001:3000
```

### Calibre Database Not Accessible

Verify the mount path and permissions:

```bash
# Check if file exists inside container
docker exec tome ls -l /calibre/metadata.db

# Verify environment variable
docker exec tome printenv CALIBRE_DB_PATH
```

## Support

For additional help:
- Check [TROUBLESHOOTING.md](./TROUBLESHOOTING.md)
- Review [DATABASE.md](./DATABASE.md) for database operations
- Open an issue on GitHub
