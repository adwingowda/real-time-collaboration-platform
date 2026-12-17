const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');
const multer = require('multer');
const File = require('../models/File');
const Room = require('../models/Room');

const UPLOAD_DIR = path.resolve(__dirname, '..', 'uploads');
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

// Explicit extension-to-MIME allowlist prevents substring bypasses and fixes .txt/.doc/.docx/.avi rejections
const ALLOWED_MIME_BY_EXT = {
  '.jpg': ['image/jpeg', 'image/pjpeg'],
  '.jpeg': ['image/jpeg', 'image/pjpeg'],
  '.png': ['image/png'],
  '.gif': ['image/gif'],
  '.webp': ['image/webp'],
  '.pdf': ['application/pdf'],
  '.txt': ['text/plain'],
  '.csv': ['text/csv', 'application/vnd.ms-excel'],
  '.doc': ['application/msword'],
  '.docx': ['application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
  '.mp4': ['video/mp4'],
  '.webm': ['video/webm'],
  '.mov': ['video/quicktime'],
  '.avi': ['video/x-msvideo', 'video/avi'],
};

const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    fs.mkdirSync(UPLOAD_DIR, { recursive: true });
    cb(null, UPLOAD_DIR);
  },
  filename: (req, file, cb) => {
    const uniqueSuffix = `${Date.now()}-${Math.round(Math.random() * 1e9)}`;
    const safeExt = path.extname(file.originalname).toLowerCase();
    cb(null, `file-${uniqueSuffix}${safeExt}`);
  },
});

const upload = multer({
  storage,
  limits: {
    fileSize: 15 * 1024 * 1024, // 15 MB
  },
  fileFilter: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    const allowedMimes = ALLOWED_MIME_BY_EXT[ext];
    if (allowedMimes && allowedMimes.includes(file.mimetype)) {
      return cb(null, true);
    }
    return cb(new Error('Unsupported file type. Allowed: images, PDF, TXT, CSV, DOC/DOCX, MP4/WEBM/MOV/AVI'));
  },
}).single('file');

const removeDiskFile = (filePath) => {
  if (!filePath) return;
  fs.unlink(filePath, () => {});
};

exports.uploadFile = (req, res) => {
  upload(req, res, async (err) => {
    if (err) {
      return res.status(400).json({
        success: false,
        message: err.message,
      });
    }

    if (!req.file) {
      return res.status(400).json({
        success: false,
        message: 'No file provided',
      });
    }

    try {
      const { roomId } = req.body;
      if (!roomId || !mongoose.isValidObjectId(roomId)) {
        removeDiskFile(req.file.path);
        return res.status(400).json({
          success: false,
          message: 'Valid roomId is required',
        });
      }

      const room = await Room.findById(roomId).select('isActive');
      if (!room || !room.isActive) {
        removeDiskFile(req.file.path);
        return res.status(404).json({
          success: false,
          message: 'Room not found or inactive',
        });
      }

      const file = await File.create({
        filename: req.file.filename,
        originalName: req.file.originalname,
        path: req.file.path,
        size: req.file.size,
        mimetype: req.file.mimetype,
        uploadedBy: req.user.id,
        roomId,
      });

      const populatedFile = await File.findById(file._id)
        .populate('uploadedBy', 'username email avatar');

      const io = req.app.get('io');
      if (io) {
        io.to(roomId).emit('file-uploaded', populatedFile);
      }

      return res.status(201).json({
        success: true,
        file: populatedFile,
      });
    } catch (error) {
      removeDiskFile(req.file.path);
      return res.status(500).json({
        success: false,
        message: 'Error uploading file',
      });
    }
  });
};

exports.getRoomFiles = async (req, res) => {
  try {
    const { roomId } = req.params;
    if (!mongoose.isValidObjectId(roomId)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid room ID',
      });
    }

    const files = await File.find({ roomId })
      .populate('uploadedBy', 'username email avatar')
      .sort({ createdAt: -1 });

    return res.json({
      success: true,
      files,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Error fetching files',
    });
  }
};

exports.downloadFile = async (req, res) => {
  try {
    const { fileId } = req.params;
    if (!mongoose.isValidObjectId(fileId)) {
      return res.status(400).json({ success: false, message: 'Invalid file ID' });
    }

    const file = await File.findById(fileId);
    if (!file) {
      return res.status(404).json({ success: false, message: 'File not found' });
    }

    const resolvedPath = path.resolve(UPLOAD_DIR, path.basename(file.filename));
    if (!resolvedPath.startsWith(UPLOAD_DIR) || !fs.existsSync(resolvedPath)) {
      return res.status(404).json({ success: false, message: 'File missing on server' });
    }

    if (req.query.inline === '1') {
      res.setHeader('Content-Type', file.mimetype);
      res.setHeader('Content-Disposition', `inline; filename="${encodeURIComponent(file.originalName)}"`);
      return res.sendFile(resolvedPath);
    }

    return res.download(resolvedPath, file.originalName);
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Error downloading file' });
  }
};

exports.deleteFile = async (req, res) => {
  try {
    const { fileId } = req.params;
    if (!mongoose.isValidObjectId(fileId)) {
      return res.status(400).json({ success: false, message: 'Invalid file ID' });
    }

    const file = await File.findById(fileId);
    if (!file) {
      return res.status(404).json({ success: false, message: 'File not found' });
    }

    const room = await Room.findById(file.roomId).select('createdBy');
    const isUploader = file.uploadedBy.toString() === req.user.id;
    const isHost = room && room.createdBy.toString() === req.user.id;

    if (!isUploader && !isHost) {
      return res.status(403).json({ success: false, message: 'Not authorized to delete this file' });
    }

    const resolvedPath = path.resolve(UPLOAD_DIR, path.basename(file.filename));
    if (resolvedPath.startsWith(UPLOAD_DIR)) {
      removeDiskFile(resolvedPath);
    }
    await file.deleteOne();

    const io = req.app.get('io');
    if (io) {
      io.to(file.roomId.toString()).emit('file-deleted', { fileId });
    }

    return res.json({ success: true, message: 'File deleted' });
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Error deleting file' });
  }
};
