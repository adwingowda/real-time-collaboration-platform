const express = require('express');
const {
  uploadFile,
  getRoomFiles,
  downloadFile,
  deleteFile,
} = require('../controllers/fileController');
const { protect } = require('../middleware/auth');

const router = express.Router();

router.post('/upload', protect, uploadFile);
router.get('/download/:fileId', protect, downloadFile);
router.delete('/:fileId', protect, deleteFile);
router.get('/:roomId', protect, getRoomFiles);

module.exports = router;
