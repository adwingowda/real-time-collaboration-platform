<div align="center">

# ⚡ MeetPro Studio — Real-Time Collaboration Platform

**HD Multi-User WebRTC Video · Live Vector Whiteboard · Split-Screen Studio · Polls, Files & Live Captions**

<p>
  <img src="https://img.shields.io/badge/React-18.2-61DAFB?style=for-the-badge&logo=react&logoColor=000" alt="React 18" />
  <img src="https://img.shields.io/badge/Node.js-Express_4-339933?style=for-the-badge&logo=nodedotjs&logoColor=fff" alt="Express" />
  <img src="https://img.shields.io/badge/Socket.io-4.8-010101?style=for-the-badge&logo=socketdotio&logoColor=fff" alt="Socket.io" />
  <img src="https://img.shields.io/badge/WebRTC-P2P_Mesh-FF6B6B?style=for-the-badge&logo=webrtc&logoColor=fff" alt="WebRTC" />
  <img src="https://img.shields.io/badge/MongoDB-Mongoose_8-47A248?style=for-the-badge&logo=mongodb&logoColor=fff" alt="MongoDB" />
  <img src="https://img.shields.io/badge/Auth-JWT_Secured-F59E0B?style=for-the-badge&logo=jsonwebtokens&logoColor=000" alt="JWT" />
</p>

[Features](#-feature-matrix) • [Architecture](#-system-architecture) • [Quick Start](#-quick-start) • [API & Socket Reference](#-api--socket-reference) • [Security](#-security-hardening)

</div>

---

## ✨ What Makes MeetPro Different

Most student/demo meeting apps break when you switch tabs, lack real peer-to-peer video, or leave Socket.io wide open. **MeetPro Studio** is engineered as a **persistent multi-pane collaboration workspace**:

- **Conference, Whiteboard, or Split-Screen** — Switch modes freely or run Video + Whiteboard side-by-side without dropping your WebRTC call or wiping your canvas.
- **Zero-Drop Track Switching** — Uses `RTCRtpSender.replaceTrack()` so toggling between Camera and Screen Share happens live inside the existing peer connection.
- **Smart Audio Awareness** — Web Audio API `AnalyserNode` highlights the active speaker with a live ring and warns you if you start talking while muted.
- **1-Click Meeting Artifacts** — Export the whiteboard as a PNG, record the call locally to `.webm`, or download complete Markdown meeting notes (chat + captions + shared files).

---

## 🚀 Feature Matrix

| Module | Capabilities |
| :--- | :--- |
| 🎥 **Multi-User WebRTC** | Peer-to-peer mesh video/audio, STUN ICE negotiation with candidate buffering, `recvonly` transceivers (watch/listen even with no camera), tile pinning, camera & mic device switcher |
| 🖥️ **Screen Sharing & Recording** | Monitor, window, or browser tab sharing with graceful camera restoration + browser-native `MediaRecorder` `.webm` export |
| 🎨 **Collaborative Whiteboard** | Pen, Line, Arrow, Rectangle, Circle, Eraser, stroke widths, normalized `[0..1]` coordinates, `ResizeObserver` persistence, **live multi-user cursors**, late-joiner stroke replay, per-user Undo, PNG export |
| 💬 **Persistent Threaded Chat** | MongoDB-backed history, reply-to message quotes, live typing indicators, unread counter badge, and file-share notifications |
| 📁 **Room File Sharing** | Drag-and-drop Multer uploads (up to 15 MB), strict extension-to-MIME validation, inline image previews, authenticated download & delete |
| 📊 **Live Polls & Reactions** | Real-time room polls with instant percentage progress bars, hand-raise queue, and floating emoji reactions (`👏 👍 🔥 ❤️ 😂 🎉`) |
| 🎙️ **Live Captions & Notes** | Real-time speech-to-text captions via Web Speech API relayed to participants + 1-click `.md` meeting notes export |
| 🛡️ **Host Moderation** | Room lock/unlock toggle, `maxParticipants` capacity enforcement, Mute Individual, Mute All, and End Meeting for everyone |

---

## 🧠 System Architecture

```mermaid
flowchart LR
    subgraph Client["React 18 Studio (meetings-frontend)"]
        Auth["AuthContext + Axios 401 Interceptor"]
        Room["Room Workspace (Video / Whiteboard / Split)"]
        Drawer["Drawer (Chat · People · Files · Polls)"]
    end

    subgraph Server["Node.js + Express + Socket.io (meetings-backend)"]
        REST["REST API (/auth, /rooms, /files)"]
        Multer["Multer Upload Guard + Static Stream"]
        Socket["Authenticated Socket.io Hub"]
        State["Live Room State (Users, Strokes, Polls)"]
    end

    DB[("MongoDB Atlas / Local")]
    Peers["Remote Participants (WebRTC P2P Mesh)"]

    Auth -->|JWT Bearer| REST
    Drawer -->|Multipart Upload| Multer
    REST --> DB
    Room <-->|JWT Handshake| Socket
    Socket --> State
    Socket --> DB
    Room <-->|SDP Offer/Answer & ICE| Socket
    Room <==>|Encrypted Media Streams| Peers
```

---

## 📂 Project Structure

```text
CodeAlpha_realtimecommunication-task3-main/
├── .gitignore
├── README.md
├── meetings-backend/
│   ├── .env.example
│   ├── server.js                  # Express app, security headers, CORS & Socket.io signaling hub
│   ├── config/
│   │   ├── database.js            # Mongoose connection setup
│   │   └── env.js                 # Fail-fast JWT secret & CORS origin helpers
│   ├── middleware/
│   │   ├── auth.js                # JWT verification for REST & Socket.io
│   │   └── rateLimit.js           # In-memory sliding-window rate limiter for auth
│   ├── models/
│   │   ├── User.js                # bcrypt-hashed accounts + online presence
│   │   ├── Room.js                # Room metadata, lock state, maxParticipants settings
│   │   ├── Message.js             # Persistent text/file messages + replyTo threading
│   │   └── File.js                # Uploaded file metadata scoped per room
│   ├── controllers/
│   │   ├── authController.js      # Register, login, profile, logout
│   │   ├── roomController.js      # Room CRUD, join/leave, host lock, messages, live counts
│   │   └── fileController.js      # Auto-mkdir uploads/, MIME allowlist, stream & delete
│   └── routes/
│       ├── auth.js
│       ├── rooms.js
│       └── files.js
└── meetings-frontend/
    ├── .env.example
    ├── public/index.html
    └── src/
        ├── App.js                 # Protected routes + Toaster
        ├── config/api.js          # Centralized API/Socket URLs & 401 session-expiry handler
        ├── contexts/AuthContext.js
        ├── components/
        │   ├── ProtectedRoute.js
        │   ├── VideoConference.js # WebRTC mesh, screen share, recording, captions, speaker ring
        │   ├── Whiteboard.js      # Vector tools, normalized pointer canvas, cursors, PNG export
        │   ├── FilesPanel.js      # Drag-and-drop room file sharing & previews
        │   └── PollsPanel.js      # Live poll creation & real-time voting
        └── pages/
            ├── Login.js / Register.js
            ├── Dashboard.js       # Room creation, quick join by link/ID, live count badges
            └── Room.js            # Multi-pane studio & collapsible collaboration drawer
```

---

## ⚡ Quick Start

### Prerequisites
- **Node.js** v18+ and **npm**
- **MongoDB** (a free [MongoDB Atlas](https://www.mongodb.com/atlas) cluster or local MongoDB Community Server)

### 1. Clone & Configure Environment Variables
```bash
git clone https://github.com/adwingowda/real-time-collaboration-platform.git
cd real-time-collaboration-platform
```

Create `meetings-backend/.env` from `meetings-backend/.env.example`:
```env
NODE_ENV=development
PORT=5000
MONGODB_URI=mongodb://localhost:27017/realtime-app
JWT_SECRET=replace_with_a_long_random_secret_at_least_32_chars
JWT_EXPIRES_IN=2h
CLIENT_URL=http://localhost:3000
```

*(Optional)* Create `meetings-frontend/.env` from `meetings-frontend/.env.example` if your backend runs on a custom host/port:
```env
REACT_APP_API_URL=http://localhost:5000
REACT_APP_SOCKET_URL=http://localhost:5000
```

### 2. Install & Run Backend (Terminal 1)
```bash
cd meetings-backend
npm install
npm run dev
```
> Expect `Server running on port 5000` and `MongoDB Connected`.

### 3. Install & Run Frontend (Terminal 2)
```bash
cd meetings-frontend
npm install
npm start
```
> Opens **`http://localhost:3000`**. To test multi-user WebRTC & whiteboard sync locally, open a second browser or Incognito window and sign in with a second account.

---

## 📡 API & Socket Reference

<details>
<summary><strong>REST API Endpoints (click to expand)</strong></summary>

| Method | Endpoint | Auth | Description |
| :--- | :--- | :---: | :--- |
| `GET` | `/api/health` | — | Server & MongoDB connection state |
| `POST` | `/api/auth/register` | Rate-limited | Register new account & issue JWT |
| `POST` | `/api/auth/login` | Rate-limited | Authenticate user & mark online |
| `GET` | `/api/auth/me` | Bearer | Get current authenticated profile |
| `POST` | `/api/auth/logout` | Bearer | Mark user offline & update `lastSeen` |
| `GET` | `/api/rooms` | Bearer | List active rooms with live Socket counts |
| `POST` | `/api/rooms` | Bearer | Create a new meeting room |
| `GET` | `/api/rooms/:id` | Bearer | Fetch room details & participant list |
| `POST` | `/api/rooms/:id/join` | Bearer | Join room (enforces lock & capacity) |
| `POST` | `/api/rooms/:id/leave` | Bearer | Remove user from room participants |
| `PATCH` | `/api/rooms/:id/lock` | Host only | Lock or unlock room entry |
| `DELETE` | `/api/rooms/:id` | Host only | End meeting & notify room via Socket.io |
| `GET` | `/api/rooms/:id/messages` | Bearer | Fetch room chat history (with replies & files) |
| `POST` | `/api/files/upload` | Bearer | Upload file (`multipart/form-data`, max 15 MB) |
| `GET` | `/api/files/:roomId` | Bearer | List shared files in a room |
| `GET` | `/api/files/download/:fileId` | Bearer / `?token=` | Download or inline-preview (`?inline=1`) file |
| `DELETE` | `/api/files/:fileId` | Uploader / Host | Delete file from disk and database |

</details>

<details>
<summary><strong>Socket.io Real-Time Events (click to expand)</strong></summary>

- **Room Lifecycle:** `join-room`, `leave-room`, `user-connected`, `user-disconnected`, `room-users`, `room-lock-updated`, `end-meeting`, `meeting-ended`, `room-error`
- **WebRTC Signaling:** `webrtc-offer`, `webrtc-answer`, `webrtc-ice-candidate`
- **Media & Moderation:** `media-state-change`, `host-mute-user`, `host-mute-all`, `force-mute`, `send-reaction`, `receive-reaction`, `caption-chunk`
- **Chat & Typing:** `send-message`, `receive-message`, `typing-start`, `typing-stop`, `user-typing`
- **Whiteboard:** `whiteboard-draw`, `whiteboard-history`, `whiteboard-undo`, `whiteboard-clear`, `whiteboard-cursor`
- **Live Polls & Files:** `create-poll`, `vote-poll`, `polls-sync`, `poll-created`, `poll-updated`, `file-uploaded`, `file-deleted`

</details>

---

## 🛡️ Security Hardening

- **No hardcoded secrets:** Missing `JWT_SECRET` fails startup immediately instead of falling back to a default literal.
- **Authenticated WebSockets:** Every Socket.io connection is verified via JWT before entering any room; chat senders and host actions are resolved server-side.
- **Protected Frontend Routing:** Both `/dashboard` and `/room/:id` enforce `ProtectedRoute`, and expired tokens trigger automatic session cleanup via Axios interceptors.
- **Safe File Handling:** Uploads validate both file extension and exact MIME type, resolve safely within `uploads/`, and prevent path traversal.
- **HTTP Hardening:** Origin-restricted CORS, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, and sliding-window auth rate limiting.

---

<div align="center">
  <sub>Built with React, Express, Socket.io, WebRTC & MongoDB · MeetPro Studio</sub>
</div>
