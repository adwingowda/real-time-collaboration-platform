const express = require('express');
const {
  createRoom,
  getRooms,
  getRoom,
  joinRoom,
  leaveRoom,
  toggleLock,
  getRoomMessages,
  endRoom,
} = require('../controllers/roomController');
const { protect } = require('../middleware/auth');

const router = express.Router();

router.route('/')
  .post(protect, createRoom)
  .get(protect, getRooms);

router.route('/:id')
  .get(protect, getRoom)
  .delete(protect, endRoom);

router.post('/:id/join', protect, joinRoom);
router.post('/:id/leave', protect, leaveRoom);
router.patch('/:id/lock', protect, toggleLock);
router.get('/:id/messages', protect, getRoomMessages);

module.exports = router;
