import React, { useState, useEffect, useCallback } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Video,
  Plus,
  LogOut,
  Users,
  Lock,
  Copy,
  Trash2,
  Search,
  ArrowRight,
  RefreshCw,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { useAuth } from '../contexts/AuthContext';
import { apiClient } from '../config/api';
import './Dashboard.css';

const Dashboard = () => {
  const [rooms, setRooms] = useState([]);
  const [newRoomName, setNewRoomName] = useState('');
  const [newRoomDesc, setNewRoomDesc] = useState('');
  const [joinInput, setJoinInput] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const { user, logout } = useAuth();
  const navigate = useNavigate();

  const fetchRooms = useCallback(async () => {
    try {
      const response = await apiClient.get('/rooms');
      setRooms(response.data.rooms || []);
    } catch (err) {
      toast.error('Failed to load rooms');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchRooms();
  }, [fetchRooms]);

  const handleLogout = async () => {
    await logout();
    navigate('/login');
  };

  const handleCreateRoom = async (e) => {
    e.preventDefault();
    if (!newRoomName.trim()) return;
    try {
      const response = await apiClient.post('/rooms', {
        name: newRoomName.trim(),
        description: newRoomDesc.trim(),
      });
      setRooms((prev) => [response.data.room, ...prev]);
      setNewRoomName('');
      setNewRoomDesc('');
      toast.success('Meeting room created!');
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to create room');
    }
  };

  const handleJoinById = (e) => {
    e.preventDefault();
    const raw = joinInput.trim();
    if (!raw) return;
    const extractedId = raw.includes('/room/') ? raw.split('/room/').pop().split(/[?#]/)[0] : raw;
    navigate(`/room/${extractedId}`);
  };

  const handleEndRoom = async (roomId) => {
    if (!window.confirm('End this room for all participants?')) return;
    try {
      await apiClient.delete(`/rooms/${roomId}`);
      setRooms((prev) => prev.filter((room) => room._id !== roomId));
      toast.success('Room ended');
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to end room');
    }
  };

  const handleCopyInvite = (roomId) => {
    const link = `${window.location.origin}/room/${roomId}`;
    navigator.clipboard.writeText(link);
    toast.success('Invite link copied!');
  };

  const filteredRooms = rooms.filter((room) => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return true;
    return (
      room.name?.toLowerCase().includes(q) ||
      room.description?.toLowerCase().includes(q) ||
      room.createdBy?.username?.toLowerCase().includes(q)
    );
  });

  if (loading) {
    return (
      <div className="protected-loading-screen">
        <div className="protected-loading-card">
          <div className="spinner" />
          <p>Loading rooms...</p>
        </div>
      </div>
    );
  }

  return (
    <div className="dashboard-page-wrapper">
      <header className="dashboard-header">
        <div className="dashboard-brand">
          <div className="brand-icon">
            <Video size={20} />
          </div>
          <h1>MeetPro Studio</h1>
        </div>

        <div className="header-user-actions">
          <div className="user-pill">
            <span className="user-dot" />
            <span>{user?.username || 'Member'}</span>
          </div>
          <button type="button" onClick={handleLogout} className="logout-btn">
            <LogOut size={15} /> Logout
          </button>
        </div>
      </header>

      <main className="dashboard-main-content">
        <section className="dashboard-controls-grid">
          <div className="panel-card">
            <h2>
              <Plus size={17} /> Create a Meeting Room
            </h2>
            <form onSubmit={handleCreateRoom} className="create-room-form">
              <input
                type="text"
                value={newRoomName}
                onChange={(e) => setNewRoomName(e.target.value)}
                placeholder="Room name (e.g. Sprint Standup)"
                maxLength={100}
                required
              />
              <input
                type="text"
                value={newRoomDesc}
                onChange={(e) => setNewRoomDesc(e.target.value)}
                placeholder="Optional topic or agenda"
                maxLength={200}
              />
              <button type="submit" className="primary-btn">
                <Plus size={16} /> Create
              </button>
            </form>
          </div>

          <div className="panel-card">
            <h2>
              <ArrowRight size={17} /> Quick Join by Link or ID
            </h2>
            <form onSubmit={handleJoinById} className="create-room-form">
              <input
                type="text"
                value={joinInput}
                onChange={(e) => setJoinInput(e.target.value)}
                placeholder="Paste room link or room ID"
                required
              />
              <button type="submit" className="primary-btn">
                Join
              </button>
            </form>
          </div>
        </section>

        <div className="rooms-toolbar">
          <h2>Active Rooms ({filteredRooms.length})</h2>
          <div style={{ display: 'flex', gap: '0.6rem', alignItems: 'center' }}>
            <div className="search-box">
              <Search size={15} />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search rooms or hosts..."
              />
            </div>
            <button
              type="button"
              className="ghost-icon-btn"
              onClick={fetchRooms}
              title="Refresh rooms"
            >
              <RefreshCw size={15} />
            </button>
          </div>
        </div>

        {filteredRooms.length > 0 ? (
          <div className="rooms-grid">
            {filteredRooms.map((room) => {
              const isOwner = user && room.createdBy?._id === user.id;
              return (
                <div className="room-card" key={room._id}>
                  <div className="room-card-header">
                    <h3>{room.name}</h3>
                    {room.isLocked && (
                      <span className="meta-chip locked">
                        <Lock size={12} /> Locked
                      </span>
                    )}
                  </div>

                  {room.description && <p className="room-desc">{room.description}</p>}

                  <div className="room-meta-row">
                    <span className="meta-chip">
                      Host: {room.createdBy?.username || 'Unknown'}
                    </span>
                    <span className="meta-chip live">
                      <Users size={12} /> {room.liveCount ?? 0} live
                    </span>
                  </div>

                  <div className="room-card-actions">
                    <Link to={`/room/${room._id}`} className="join-btn">
                      <Video size={15} /> Join Room
                    </Link>
                    <button
                      type="button"
                      className="ghost-icon-btn"
                      onClick={() => handleCopyInvite(room._id)}
                      title="Copy invite link"
                    >
                      <Copy size={15} />
                    </button>
                    {isOwner && (
                      <button
                        type="button"
                        className="ghost-icon-btn danger"
                        onClick={() => handleEndRoom(room._id)}
                        title="End room"
                      >
                        <Trash2 size={15} />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="empty-dashboard-container">
            <h3>No Active Rooms Found</h3>
            <p>Create a new collaboration room above to start a meeting.</p>
            <ul className="features-list">
              <li>
                <strong>Multi-User WebRTC Video</strong>
                Peer-to-peer HD video, audio, device switcher, active speaker ring, and screen share.
              </li>
              <li>
                <strong>Collaborative Whiteboard</strong>
                Real-time shapes, freehand, live remote cursors, undo, and PNG export.
              </li>
              <li>
                <strong>Live Captions &amp; Recording</strong>
                Browser speech-to-text captions, local recording, and exportable Markdown notes.
              </li>
              <li>
                <strong>Chat, Polls &amp; File Sharing</strong>
                Persistent chat with replies, typing status, instant polls, and 15MB room file sharing.
              </li>
            </ul>
          </div>
        )}
      </main>
    </div>
  );
};

export default Dashboard;
