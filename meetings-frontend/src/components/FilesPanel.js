import React, { useState, useRef } from 'react';
import { Upload, Download, Trash2, FileText, Image as ImageIcon } from 'lucide-react';
import toast from 'react-hot-toast';
import { apiClient, API_BASE_URL } from '../config/api';

const formatBytes = (bytes) => {
  if (!bytes) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};

const FilesPanel = ({ roomId, files, user, isHost, socket }) => {
  const [uploading, setUploading] = useState(false);
  const fileInputRef = useRef(null);
  const token = localStorage.getItem('token');

  const handleUpload = async (fileObj) => {
    if (!fileObj) return;
    const formData = new FormData();
    formData.append('file', fileObj);
    formData.append('roomId', roomId);

    setUploading(true);
    try {
      const response = await apiClient.post('/files/upload', formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      toast.success(`Uploaded ${fileObj.name}`);
      if (socket && response.data?.file) {
        socket.emit('send-message', {
          text: `Shared file: ${fileObj.name}`,
          type: 'file',
          fileId: response.data.file._id,
        });
      }
    } catch (err) {
      toast.error(err.response?.data?.message || 'File upload failed');
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleDelete = async (fileId) => {
    try {
      await apiClient.delete(`/files/${fileId}`);
      toast.success('File deleted');
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to delete file');
    }
  };

  return (
    <div className="sidebar-panel">
      <div
        className="upload-dropzone"
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          const dropped = e.dataTransfer.files?.[0];
          if (dropped) handleUpload(dropped);
        }}
        onClick={() => fileInputRef.current?.click()}
      >
        <Upload size={18} />
        <span>{uploading ? 'Uploading...' : 'Click or drag a file to share (max 15MB)'}</span>
        <input
          ref={fileInputRef}
          type="file"
          hidden
          onChange={(e) => handleUpload(e.target.files?.[0])}
        />
      </div>

      <div className="panel-list">
        {files.length === 0 ? (
          <p className="empty-hint">No files shared in this room yet.</p>
        ) : (
          files.map((f) => {
            const isImage = f.mimetype?.startsWith('image/');
            const canDelete = isHost || f.uploadedBy?._id === user?.id;
            const downloadUrl = `${API_BASE_URL}/api/files/download/${f._id}?token=${encodeURIComponent(
              token || ''
            )}`;

            return (
              <div key={f._id} className="file-item-card">
                {isImage && (
                  <img
                    src={`${downloadUrl}&inline=1`}
                    alt={f.originalName}
                    className="file-preview-thumb"
                  />
                )}
                <div className="file-item-info">
                  <div className="file-item-title">
                    {isImage ? <ImageIcon size={14} /> : <FileText size={14} />}
                    <span title={f.originalName}>{f.originalName}</span>
                  </div>
                  <span className="file-item-meta">
                    {formatBytes(f.size)} • {f.uploadedBy?.username || 'User'}
                  </span>
                </div>
                <div className="file-item-actions">
                  <a
                    href={downloadUrl}
                    download={f.originalName}
                    className="icon-btn"
                    title="Download"
                  >
                    <Download size={14} />
                  </a>
                  {canDelete && (
                    <button
                      type="button"
                      className="icon-btn danger"
                      onClick={() => handleDelete(f._id)}
                      title="Delete file"
                    >
                      <Trash2 size={14} />
                    </button>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
};

export default FilesPanel;
