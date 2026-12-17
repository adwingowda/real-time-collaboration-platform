require('dotenv').config();
const express = require('express');
const http = require('http');
const socketIo = require('socket.io');
const mongoose = require('mongoose');
const cors = require('cors');
const crypto = require('crypto');

const connectDB = require('./config/database');
const { getClientOrigins, getJwtSecret } = require('./config/env');
const { authenticateToken } = require('./middleware/auth');
const authRoutes = require('./routes/auth');
const roomRoutes = require('./routes/rooms');
const fileRoutes = require('./routes/files');
const Message = require('./models/Message');
const Room = require('./models/Room');
const User = require('./models/User');

// Validate critical secrets at startup
getJwtSecret();

const app = express();
const server = http.createServer(app);
const allowedOrigins = getClientOrigins();

const corsOptions = {
  origin: (origin, callback) => {
    if (!origin || allowedOrigins.includes(origin)) {
      return callback(null, true);
    }
    return callback(new Error('Origin not allowed by CORS'));
  },
  credentials: true,
};

const io = socketIo(server, {
  cors: {
    origin: allowedOrigins,
    methods: ['GET', 'POST', 'PATCH', 'DELETE'],
    credentials: true,
  },
});

app.use(cors(corsOptions));
app.use(express.json({ limit: '1mb' }));
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  next();
});

connectDB();

// Per-room real-time state maps
const roomParticipants = new Map(); // roomId -> Map<userId, participantState>
const socketToRoom = new Map(); // socketId -> { roomId, userId }
const userActiveSockets = new Map(); // userId -> Set<socketId>
const roomWhiteboardStrokes = new Map(); // roomId -> Array<stroke>
const roomPolls = new Map(); // roomId -> Array<poll>

const getRoomParticipantsList = (roomId) => {
  const map = roomParticipants.get(roomId);
  return map ? Array.from(map.values()) : [];
};

const getRoomLiveCount = (roomId) => {
  const map = roomParticipants.get(roomId);
  return map ? map.size : 0;
};

const cleanupRoomState = (roomId) => {
  roomParticipants.delete(roomId);
  roomWhiteboardStrokes.delete(roomId);
  roomPolls.delete(roomId);
};

app.set('io', io);
app.set('getRoomLiveCount', getRoomLiveCount);
app.set('cleanupRoomState', cleanupRoomState);

app.get('/api/health', (req, res) => {
  res.json({ ok: true, dbState: mongoose.connection.readyState });
});

app.use('/api/auth', authRoutes);
app.use('/api/rooms', roomRoutes);
app.use('/api/files', fileRoutes);

// Authenticate every Socket.io connection via JWT
io.use(async (socket, next) => {
  try {
    const token =
      socket.handshake.auth?.token ||
      socket.handshake.headers?.authorization?.replace(/^Bearer\s+/i, '');

    if (!token) {
      return next(new Error('Authentication required'));
    }

    const user = await authenticateToken(token);
    socket.user = {
      id: user._id.toString(),
      username: user.username,
      avatar: user.avatar || '',
    };
    return next();
  } catch (error) {
    return next(new Error('Invalid authentication token'));
  }
});

const removeSocketFromCurrentRoom = async (socket) => {
  const membership = socketToRoom.get(socket.id);
  if (!membership) return;

  const { roomId, userId } = membership;
  socketToRoom.delete(socket.id);
  socket.leave(roomId);

  const participantsMap = roomParticipants.get(roomId);
  if (participantsMap) {
    const existing = participantsMap.get(userId);
    if (existing && existing.socketId === socket.id) {
      participantsMap.delete(userId);
      io.to(roomId).emit('user-disconnected', { userId, socketId: socket.id });
      io.to(roomId).emit('room-users', getRoomParticipantsList(roomId));
    }
    if (participantsMap.size === 0) {
      roomParticipants.delete(roomId);
    }
  }
};

io.on('connection', (socket) => {
  const userId = socket.user.id;
  if (!userActiveSockets.has(userId)) {
    userActiveSockets.set(userId, new Set());
  }
  userActiveSockets.get(userId).add(socket.id);

  socket.on('join-room', async (roomId, mediaState = {}) => {
    try {
      if (!mongoose.isValidObjectId(roomId)) {
        return socket.emit('room-error', { message: 'Invalid room ID' });
      }

      const room = await Room.findById(roomId).select('isActive isLocked createdBy settings');
      if (!room || !room.isActive) {
        return socket.emit('room-error', { message: 'Room not found or has ended' });
      }

      const isHost = room.createdBy.toString() === userId;
      if (room.isLocked && !isHost) {
        return socket.emit('room-error', { message: 'This room is locked by the host' });
      }

      if (!roomParticipants.has(roomId)) {
        roomParticipants.set(roomId, new Map());
      }
      const participantsMap = roomParticipants.get(roomId);
      const maxParticipants = room.settings?.maxParticipants || 10;

      if (!participantsMap.has(userId) && participantsMap.size >= maxParticipants && !isHost) {
        return socket.emit('room-error', { message: 'Room is at full capacity' });
      }

      await removeSocketFromCurrentRoom(socket);

      // If user reconnected from another tab, notify peers to close the stale socket peer connection
      const prevEntry = participantsMap.get(userId);
      if (prevEntry && prevEntry.socketId !== socket.id) {
        io.to(roomId).emit('user-disconnected', { userId, socketId: prevEntry.socketId });
      }

      const participant = {
        userId,
        socketId: socket.id,
        userData: {
          username: socket.user.username,
          avatar: socket.user.avatar,
        },
        isHost,
        handRaised: false,
        isMuted: mediaState.isMuted ?? true,
        isCameraOff: mediaState.isCameraOff ?? true,
        isScreenSharing: false,
      };

      participantsMap.set(userId, participant);
      socketToRoom.set(socket.id, { roomId, userId });
      socket.join(roomId);

      await User.findByIdAndUpdate(userId, { isOnline: true, lastSeen: Date.now() });

      // Send existing state to the newly joined user
      socket.emit('whiteboard-history', roomWhiteboardStrokes.get(roomId) || []);
      socket.emit('polls-sync', roomPolls.get(roomId) || []);
      socket.to(roomId).emit('user-connected', participant);
      io.to(roomId).emit('room-users', getRoomParticipantsList(roomId));
    } catch (error) {
      console.error('Error joining room:', error);
      socket.emit('room-error', { message: 'Failed to join room' });
    }
  });

  socket.on('leave-room', async () => {
    await removeSocketFromCurrentRoom(socket);
  });

  // Chat messages (sender always comes from verified socket.user)
  socket.on('send-message', async (data) => {
    try {
      const membership = socketToRoom.get(socket.id);
      if (!membership) return;

      const text = typeof data?.text === 'string' ? data.text.trim() : '';
      const type = ['text', 'file', 'system'].includes(data?.type) ? data.type : 'text';
      if (!text) return;

      const messagePayload = {
        text,
        type,
        sender: userId,
        room: membership.roomId,
      };

      if (data?.fileId && mongoose.isValidObjectId(data.fileId)) {
        messagePayload.file = data.fileId;
      }
      if (data?.replyTo && mongoose.isValidObjectId(data.replyTo)) {
        messagePayload.replyTo = data.replyTo;
      }

      const message = await Message.create(messagePayload);
      const populatedMessage = await Message.findById(message._id)
        .populate('sender', 'username avatar')
        .populate('file', 'originalName mimetype size')
        .populate({
          path: 'replyTo',
          select: 'text sender',
          populate: { path: 'sender', select: 'username' },
        });

      io.to(membership.roomId).emit('receive-message', populatedMessage);
    } catch (error) {
      console.error('Error saving message:', error);
    }
  });

  // Typing indicators
  socket.on('typing-start', () => {
    const membership = socketToRoom.get(socket.id);
    if (!membership) return;
    socket.to(membership.roomId).emit('user-typing', {
      userId,
      username: socket.user.username,
      isTyping: true,
    });
  });

  socket.on('typing-stop', () => {
    const membership = socketToRoom.get(socket.id);
    if (!membership) return;
    socket.to(membership.roomId).emit('user-typing', {
      userId,
      username: socket.user.username,
      isTyping: false,
    });
  });

  // Participant media state & hand raise
  socket.on('media-state-change', (state = {}) => {
    const membership = socketToRoom.get(socket.id);
    if (!membership) return;
    const participantsMap = roomParticipants.get(membership.roomId);
    const participant = participantsMap?.get(userId);
    if (!participant) return;

    if (typeof state.isMuted === 'boolean') participant.isMuted = state.isMuted;
    if (typeof state.isCameraOff === 'boolean') participant.isCameraOff = state.isCameraOff;
    if (typeof state.isScreenSharing === 'boolean') participant.isScreenSharing = state.isScreenSharing;
    if (typeof state.handRaised === 'boolean') participant.handRaised = state.handRaised;

    io.to(membership.roomId).emit('room-users', getRoomParticipantsList(membership.roomId));
  });

  // Live emoji reactions
  socket.on('send-reaction', ({ emoji }) => {
    const membership = socketToRoom.get(socket.id);
    if (!membership || typeof emoji !== 'string' || emoji.length > 16) return;
    io.to(membership.roomId).emit('receive-reaction', {
      id: crypto.randomUUID(),
      userId,
      username: socket.user.username,
      emoji,
    });
  });

  // Host moderation controls
  socket.on('host-mute-user', async ({ targetUserId }) => {
    const membership = socketToRoom.get(socket.id);
    if (!membership) return;
    const room = await Room.findById(membership.roomId).select('createdBy');
    if (!room || room.createdBy.toString() !== userId) return;

    const target = roomParticipants.get(membership.roomId)?.get(targetUserId);
    if (target) {
      io.to(target.socketId).emit('force-mute', { by: socket.user.username });
    }
  });

  socket.on('host-mute-all', async () => {
    const membership = socketToRoom.get(socket.id);
    if (!membership) return;
    const room = await Room.findById(membership.roomId).select('createdBy');
    if (!room || room.createdBy.toString() !== userId) return;

    socket.to(membership.roomId).emit('force-mute', { by: socket.user.username });
  });

  // WebRTC Peer-to-Peer Signaling (routed directly by socketId)
  socket.on('webrtc-offer', ({ targetSocketId, offer }) => {
    if (!targetSocketId || !offer) return;
    io.to(targetSocketId).emit('webrtc-offer', {
      fromSocketId: socket.id,
      fromUserId: userId,
      fromUserData: socket.user,
      offer,
    });
  });

  socket.on('webrtc-answer', ({ targetSocketId, answer }) => {
    if (!targetSocketId || !answer) return;
    io.to(targetSocketId).emit('webrtc-answer', {
      fromSocketId: socket.id,
      fromUserId: userId,
      answer,
    });
  });

  socket.on('webrtc-ice-candidate', ({ targetSocketId, candidate }) => {
    if (!targetSocketId || !candidate) return;
    io.to(targetSocketId).emit('webrtc-ice-candidate', {
      fromSocketId: socket.id,
      fromUserId: userId,
      candidate,
    });
  });

  // Collaborative Whiteboard Sync + History + Undo + Live Cursors
  socket.on('whiteboard-draw', (stroke) => {
    const membership = socketToRoom.get(socket.id);
    if (!membership || !stroke) return;

    const enrichedStroke = {
      ...stroke,
      authorId: userId,
      strokeId: stroke.strokeId || crypto.randomUUID(),
    };

    if (!roomWhiteboardStrokes.has(membership.roomId)) {
      roomWhiteboardStrokes.set(membership.roomId, []);
    }
    const strokes = roomWhiteboardStrokes.get(membership.roomId);
    strokes.push(enrichedStroke);
    if (strokes.length > 5000) {
      strokes.shift();
    }

    socket.to(membership.roomId).emit('whiteboard-draw', enrichedStroke);
  });

  socket.on('whiteboard-undo', () => {
    const membership = socketToRoom.get(socket.id);
    if (!membership) return;
    const strokes = roomWhiteboardStrokes.get(membership.roomId);
    if (!strokes || strokes.length === 0) return;

    // Remove the latest stroke batch belonging to this user
    let targetBatchId = null;
    for (let i = strokes.length - 1; i >= 0; i -= 1) {
      if (strokes[i].authorId === userId) {
        targetBatchId = strokes[i].batchId || strokes[i].strokeId;
        break;
      }
    }
    if (!targetBatchId) return;

    const remaining = strokes.filter(
      (s) => (s.batchId || s.strokeId) !== targetBatchId
    );
    roomWhiteboardStrokes.set(membership.roomId, remaining);
    io.to(membership.roomId).emit('whiteboard-history', remaining);
  });

  socket.on('whiteboard-clear', () => {
    const membership = socketToRoom.get(socket.id);
    if (!membership) return;
    roomWhiteboardStrokes.set(membership.roomId, []);
    io.to(membership.roomId).emit('whiteboard-clear');
  });

  socket.on('whiteboard-cursor', ({ x, y }) => {
    const membership = socketToRoom.get(socket.id);
    if (!membership) return;
    socket.volatile.to(membership.roomId).emit('whiteboard-cursor', {
      userId,
      username: socket.user.username,
      x,
      y,
    });
  });

  // Live Polls
  socket.on('create-poll', ({ question, options }) => {
    const membership = socketToRoom.get(socket.id);
    if (!membership || typeof question !== 'string' || !Array.isArray(options)) return;

    const cleanQuestion = question.trim();
    const cleanOptions = options
      .map((opt) => (typeof opt === 'string' ? opt.trim() : ''))
      .filter(Boolean)
      .slice(0, 6);

    if (!cleanQuestion || cleanOptions.length < 2) return;

    const poll = {
      id: crypto.randomUUID(),
      question: cleanQuestion,
      createdBy: socket.user.username,
      createdAt: Date.now(),
      options: cleanOptions.map((text, index) => ({
        id: `opt-${index}`,
        text,
        voters: [],
      })),
    };

    if (!roomPolls.has(membership.roomId)) {
      roomPolls.set(membership.roomId, []);
    }
    roomPolls.get(membership.roomId).unshift(poll);
    io.to(membership.roomId).emit('poll-created', poll);
  });

  socket.on('vote-poll', ({ pollId, optionId }) => {
    const membership = socketToRoom.get(socket.id);
    if (!membership) return;
    const polls = roomPolls.get(membership.roomId);
    const poll = polls?.find((p) => p.id === pollId);
    if (!poll) return;

    poll.options.forEach((opt) => {
      opt.voters = opt.voters.filter((voterId) => voterId !== userId);
      if (opt.id === optionId) {
        opt.voters.push(userId);
      }
    });

    io.to(membership.roomId).emit('poll-updated', poll);
  });

  // Live Speech-to-Text Captions Relay
  socket.on('caption-chunk', ({ text, isFinal }) => {
    const membership = socketToRoom.get(socket.id);
    if (!membership || typeof text !== 'string' || !text.trim()) return;
    socket.to(membership.roomId).emit('caption-chunk', {
      id: crypto.randomUUID(),
      userId,
      username: socket.user.username,
      text: text.trim().slice(0, 500),
      isFinal: Boolean(isFinal),
      timestamp: Date.now(),
    });
  });

  // Host-verified end meeting
  socket.on('end-meeting', async (roomId) => {
    try {
      if (!mongoose.isValidObjectId(roomId)) return;
      const room = await Room.findById(roomId);
      if (!room || room.createdBy.toString() !== userId) return;

      room.isActive = false;
      await room.save();
      io.to(roomId).emit('meeting-ended');
      cleanupRoomState(roomId);
    } catch (error) {
      console.error('Error ending meeting:', error);
    }
  });

  socket.on('disconnect', async () => {
    await removeSocketFromCurrentRoom(socket);

    const sockets = userActiveSockets.get(userId);
    if (sockets) {
      sockets.delete(socket.id);
      if (sockets.size === 0) {
        userActiveSockets.delete(userId);
        await User.findByIdAndUpdate(userId, {
          isOnline: false,
          lastSeen: Date.now(),
        }).catch(() => {});
      }
    }
  });
});

const PORT = process.env.PORT || 5000;
server.listen(PORT, () => console.log(`Server running on port ${PORT}`));
