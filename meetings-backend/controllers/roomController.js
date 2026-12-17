const mongoose = require('mongoose');
const Room = require('../models/Room');
const Message = require('../models/Message');

const isValidId = (id) => mongoose.isValidObjectId(id);

exports.createRoom = async (req, res) => {
  try {
    const name = typeof req.body.name === 'string' ? req.body.name.trim() : '';
    const description = typeof req.body.description === 'string' ? req.body.description.trim() : '';

    if (!name) {
      return res.status(400).json({ message: 'Room name is required' });
    }

    const rawMax = Number(req.body.maxParticipants);
    const maxParticipants = Number.isFinite(rawMax)
      ? Math.min(50, Math.max(2, Math.floor(rawMax)))
      : 10;

    const room = await Room.create({
      name,
      description,
      createdBy: req.user.id,
      participants: [{ user: req.user.id }],
      settings: { maxParticipants },
    });

    const populatedRoom = await Room.findById(room._id)
      .populate('createdBy', 'username avatar')
      .populate('participants.user', 'username avatar');

    return res.status(201).json({
      room: {
        ...populatedRoom.toObject(),
        liveCount: 0,
      },
    });
  } catch (error) {
    if (error.name === 'ValidationError') {
      return res.status(400).json({ message: error.message });
    }
    return res.status(500).json({ message: 'Error creating room' });
  }
};

exports.getRooms = async (req, res) => {
  try {
    const rooms = await Room.find({ isActive: true })
      .populate('createdBy', 'username avatar')
      .populate('participants.user', 'username avatar')
      .sort({ createdAt: -1 });

    const getRoomLiveCount = req.app.get('getRoomLiveCount');
    const enrichedRooms = rooms.map((room) => ({
      ...room.toObject(),
      liveCount: getRoomLiveCount ? getRoomLiveCount(room._id.toString()) : 0,
    }));

    return res.json({ rooms: enrichedRooms });
  } catch (error) {
    return res.status(500).json({ message: 'Error fetching rooms' });
  }
};

exports.getRoom = async (req, res) => {
  try {
    if (!isValidId(req.params.id)) {
      return res.status(400).json({ message: 'Invalid room ID' });
    }

    const room = await Room.findById(req.params.id)
      .populate('createdBy', 'username avatar')
      .populate('participants.user', 'username avatar');

    if (!room || !room.isActive) {
      return res.status(404).json({ message: 'Room not found' });
    }

    const getRoomLiveCount = req.app.get('getRoomLiveCount');
    return res.json({
      room: {
        ...room.toObject(),
        liveCount: getRoomLiveCount ? getRoomLiveCount(room._id.toString()) : 0,
      },
    });
  } catch (error) {
    return res.status(500).json({ message: 'Error fetching room' });
  }
};

exports.getRoomMessages = async (req, res) => {
  try {
    if (!isValidId(req.params.id)) {
      return res.status(400).json({ message: 'Invalid room ID' });
    }

    const room = await Room.findById(req.params.id).select('isActive');
    if (!room || !room.isActive) {
      return res.status(404).json({ message: 'Room not found' });
    }

    const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 100));
    const messages = await Message.find({ room: req.params.id })
      .sort({ createdAt: -1 })
      .limit(limit)
      .populate('sender', 'username avatar')
      .populate('file', 'originalName mimetype size')
      .populate({
        path: 'replyTo',
        select: 'text sender',
        populate: { path: 'sender', select: 'username' },
      });

    return res.json({ messages: messages.reverse() });
  } catch (error) {
    return res.status(500).json({ message: 'Error fetching messages' });
  }
};

exports.joinRoom = async (req, res) => {
  try {
    if (!isValidId(req.params.id)) {
      return res.status(400).json({ message: 'Invalid room ID' });
    }

    const room = await Room.findById(req.params.id);
    if (!room || !room.isActive) {
      return res.status(404).json({ message: 'Room not found' });
    }

    const isCreator = room.createdBy.toString() === req.user.id;
    if (room.isLocked && !isCreator) {
      return res.status(403).json({ message: 'This meeting room is locked by the host' });
    }

    const getRoomLiveCount = req.app.get('getRoomLiveCount');
    const liveCount = getRoomLiveCount ? getRoomLiveCount(room._id.toString()) : 0;
    const maxParticipants = room.settings?.maxParticipants || 10;
    if (liveCount >= maxParticipants && !isCreator) {
      return res.status(403).json({ message: 'Room has reached maximum capacity' });
    }

    const isAlreadyParticipant = room.participants.some(
      (p) => p.user && p.user.toString() === req.user.id
    );
    if (!isAlreadyParticipant) {
      room.participants.push({ user: req.user.id });
      await room.save();
    }

    const populatedRoom = await Room.findById(room._id)
      .populate('createdBy', 'username avatar')
      .populate('participants.user', 'username avatar');

    return res.json({ room: populatedRoom });
  } catch (error) {
    return res.status(500).json({ message: 'Error joining room' });
  }
};

exports.leaveRoom = async (req, res) => {
  try {
    if (!isValidId(req.params.id)) {
      return res.status(400).json({ message: 'Invalid room ID' });
    }

    await Room.findByIdAndUpdate(req.params.id, {
      $pull: { participants: { user: req.user.id } },
    });

    return res.json({ message: 'Left room successfully' });
  } catch (error) {
    return res.status(500).json({ message: 'Error leaving room' });
  }
};

exports.toggleLock = async (req, res) => {
  try {
    if (!isValidId(req.params.id)) {
      return res.status(400).json({ message: 'Invalid room ID' });
    }

    const room = await Room.findById(req.params.id);
    if (!room || !room.isActive) {
      return res.status(404).json({ message: 'Room not found' });
    }

    if (room.createdBy.toString() !== req.user.id) {
      return res.status(403).json({ message: 'Only the host can lock or unlock this room' });
    }

    room.isLocked = typeof req.body.isLocked === 'boolean' ? req.body.isLocked : !room.isLocked;
    await room.save();

    const io = req.app.get('io');
    if (io) {
      io.to(room._id.toString()).emit('room-lock-updated', { isLocked: room.isLocked });
    }

    return res.json({ isLocked: room.isLocked });
  } catch (error) {
    return res.status(500).json({ message: 'Error updating room lock' });
  }
};

exports.endRoom = async (req, res) => {
  try {
    if (!isValidId(req.params.id)) {
      return res.status(400).json({ message: 'Invalid room ID' });
    }

    const room = await Room.findById(req.params.id);
    if (!room) {
      return res.status(404).json({ message: 'Room not found' });
    }

    if (room.createdBy.toString() !== req.user.id) {
      return res.status(403).json({ message: 'User not authorized to end this room' });
    }

    room.isActive = false;
    await room.save();

    const io = req.app.get('io');
    const cleanupRoomState = req.app.get('cleanupRoomState');
    if (io) {
      io.to(room._id.toString()).emit('meeting-ended');
    }
    if (cleanupRoomState) {
      cleanupRoomState(room._id.toString());
    }

    return res.json({ message: 'Room ended successfully' });
  } catch (error) {
    return res.status(500).json({ message: 'Error ending room' });
  }
};
