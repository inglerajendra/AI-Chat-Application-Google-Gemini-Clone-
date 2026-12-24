# Google Gemini Clone (React + Express + PostgreSQL)

Full-stack AI chat application inspired by Google Gemini, built with React, Vite, Context API, Express.js, PostgreSQL, and the Google Gemini API.

## Features

- **Server-side Gemini API proxy** (`/api/chat`) — keeps `GEMINI_API_KEY` exclusively on the server (never bundled into client JS)
- **Persistent chat history** with Express.js + PostgreSQL (`pg` connection pooling, parameterized SQL, cascading deletes)
- **Anonymous browser sessions** — unique UUID per browser stored in `localStorage` (`x-session-id` header), strictly enforced on every backend route
- **Conversation management** — auto-generated titles from the first prompt, load previous chats, inline rename, delete with confirmation
- **Multimodal attachments** — PNG, JPG, JPEG, WEBP images, PDF documents, and text files (TXT, MD, CSV, JSON) with frontend + backend validation
- **Voice input** — Web Speech API with English (`en-US`) and Hindi (`hi-IN`) support
- **Theme system** — Light, Dark, and System Default modes with `localStorage` persistence and no theme flash on load
- **Auth-ready avatar** — reusable `UserAvatar` component ready for future Google OAuth `photoURL`

## Tech Stack

- **Frontend:** React 19, Vite 7, Context API, React Markdown, CSS variables
- **Backend:** Node.js, Express 5, `pg` (PostgreSQL), `node:https` Gemini proxy
- **Database:** PostgreSQL 13+ (`gen_random_uuid()`)

## Prerequisites

- Node.js 18+ (tested with Node 24)
- PostgreSQL 13+ running locally or in the cloud
- A Google AI Studio API key

## Setup Instructions

### 1. Install Dependencies

```bash
npm install
```

### 2. Create the PostgreSQL Database

Connect to PostgreSQL (via `psql`, pgAdmin, etc.) and create a database:

```sql
CREATE DATABASE gemini_clone;
```

### 3. Configure Environment Variables

Copy `.env.example` to `.env` and fill in your credentials (never commit `.env`):

```bash
cp .env.example .env
```

```env
GEMINI_API_KEY=your_gemini_api_key_here
GEMINI_MODEL=gemini-3.5-flash-lite
DATABASE_URL=postgresql://postgres:your_password_here@localhost:5432/gemini_clone
```

Alternatively, you can provide `PGHOST`, `PGPORT`, `PGDATABASE`, `PGUSER`, `PGPASSWORD`, and optional `PGSSL=true` instead of `DATABASE_URL`.

### 4. Initialize Database Schema

Run the idempotent migration script to create the `conversations` and `messages` tables and indexes:

```bash
npm run db:init
```

Schema file: `server/db/schema.sql`.

### 5. Run the Application

**Development** (Vite + integrated Express `/api` middleware):

```bash
npm run dev
```

**Production**:

```bash
npm run build
npm run start
```

The production server serves the built frontend and all `/api/*` endpoints on `http://localhost:3001` (or `PORT` from `.env`).

## REST API Endpoints

All `/api/conversations` endpoints require a valid UUID `x-session-id` header and enforce session ownership.

| Method | Endpoint | Description |
| ------ | -------- | ----------- |
| `GET` | `/api/health` | Server health and configuration flags |
| `POST` | `/api/chat` | Proxy chat & multimodal requests to Gemini |
| `POST` | `/api/conversations` | Create a new conversation |
| `GET` | `/api/conversations` | List conversations for the session |
| `GET` | `/api/conversations/:id` | Get a conversation with all messages |
| `PATCH` | `/api/conversations/:id` | Rename a conversation |
| `DELETE` | `/api/conversations/:id` | Delete a conversation and cascade its messages |
| `POST` | `/api/conversations/:id/messages` | Save one or more messages (`user` / `assistant`) |

## Scripts

- `npm run dev` — Start development server
- `npm run build` — Build frontend bundle to `dist/`
- `npm run start` — Start standalone Express production server
- `npm run db:init` — Create PostgreSQL tables and indexes
- `npm run lint` — Run ESLint
