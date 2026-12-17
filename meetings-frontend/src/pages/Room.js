import React, { useState, useEffect, useRef, useCallback } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import io from 'socket.io-client';
import {
  Video,
  PenTool,
  Columns,
  MessageSquare,
  Users,
  FolderOpen,
  BarChart2,
  Share2,
  Lock,
  Unlock,
  PhoneOff,
  Send,
  PanelRightClose,
  PanelRightOpen,
  FileDown,
  MicOff,
  Hand,
  Reply,
  X,
  VolumeX,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { useAuth } from '../contexts/AuthContext';
import { apiClient, SOCKET_URL } from '../config/api';
import Whiteboard from '../components/Whiteboard';
import VideoConference from '../components/VideoConference';
import FilesPanel from '../components/FilesPanel';
import PollsPanel from '../components/PollsPanel';
import './Room.css';

const Room = () => {
  const { id: roomId } = useParams();
  const { user } = useAuth();
  const navigate = useNavigate();

  const [roomDetails, setRoomDetails] = useState(null);
  const [stageMode, setStageMode] = useState('video'); // 'video' | 'whiteboard' | 'split'
  const [drawerOpen, setDrawerOpen] = useState(true);
  const [drawerTab, setDrawerTab] = useState('chat'); // 'chat' | 'users' | 'files' | 'polls'
  const [unreadCount, setUnreadCount] = useState(0);

  const [messages, setMessages] = useState([]);
  const [usersInRoom, setUsersInRoom] = useState([]);
  const [files, setFiles] = useState([]);
  const [polls, setPolls] = useState([]);
  const [typingUsers, setTypingUsers] = useState({});
  const [replyTo, setReplyTo] = useState(null);
  const [newMessage, setNewMessage] = useState('');
  const [reactions, setReactions] = useState([]);
  const [captionTranscript, setCaptionTranscript] = useState([]);

  const [localStream, setLocalStream] = useState(null);
  const [socketInstance, setSocketInstance] = useState(null);

  const localStreamRef = useRef(null);
  const typingTimeoutRef = useRef(null);
  const messagesEndRef = useRef(null);
  const drawerOpenRef = useRef(drawerOpen);
  const drawerTabRef = useRef(drawerTab);

  useEffect(() => {
    localStreamRef.current = localStream;
  }, [localStream]);

  useEffect(() => {
    drawerOpenRef.current = drawerOpen;
    drawerTabRef.current = drawerTab;
    if (drawerOpen && drawerTab === 'chat') {
      setUnreadCount(0);
    }
  }, [drawerOpen, drawerTab]);

  useEffect(() => {
    if (!user) return;

    let cancelled = false;

    const loadRoom = async () => {
      try {
        await apiClient.post(`/rooms/${roomId}/join`);
        const [roomRes, messagesRes, filesRes] = await Promise.all([
          apiClient.get(`/rooms/${roomId}`),
          apiClient.get(`/rooms/${roomId}/messages`),
          apiClient.get(`/files/${roomId}`),
        ]);
        if (cancelled) return;
        setRoomDetails(roomRes.data.room);
        setMessages(messagesRes.data.messages || []);
        setFiles(filesRes.data.files || []);
      } catch (error) {
        if (!cancelled) {
          toast.error(error.response?.data?.message || 'Unable to enter room');
          navigate('/dashboard');
        }
      }
    };

    loadRoom();

    const token = localStorage.getItem('token');
    const socket = io(SOCKET_URL, {
      auth: { token },
    });
    setSocketInstance(socket);

    socket.on('connect', () => {
      socket.emit('join-room', roomId, { isMuted: true, isCameraOff: true });
    });

    socket.on('connect_error', (err) => {
      toast.error(err.message || 'Real-time connection failed');
    });

    socket.on('room-error', ({ message }) => {
      toast.error(message || 'Room error');
      navigate('/dashboard');
    });

    socket.on('receive-message', (message) => {
      setMessages((prev) => [...prev, message]);
      if (!drawerOpenRef.current || drawerTabRef.current !== 'chat') {
        setUnreadCount((c) => c + 1);
      }
    });

    socket.on('room-users', (users) => {
      setUsersInRoom(users || []);
    });

    socket.on('user-typing', ({ userId, username, isTyping }) => {
      if (userId === user.id) return;
      setTypingUsers((prev) => {
        const next = { ...prev };
        if (isTyping) next[userId] = username;
        else delete next[userId];
        return next;
      });
    });

    socket.on('file-uploaded', (file) => {
      setFiles((prev) => [file, ...prev]);
    });

    socket.on('file-deleted', ({ fileId }) => {
      setFiles((prev) => prev.filter((f) => f._id !== fileId));
    });

    socket.on('polls-sync', (syncedPolls) => {
      setPolls(syncedPolls || []);
    });

    socket.on('poll-created', (poll) => {
      setPolls((prev) => [poll, ...prev]);
      toast(`New poll: ${poll.question}`, { icon: '📊' });
    });

    socket.on('poll-updated', (updatedPoll) => {
      setPolls((prev) => prev.map((p) => (p.id === updatedPoll.id ? updatedPoll : p)));
    });

    socket.on('receive-reaction', (reaction) => {
      setReactions((prev) => [...prev.slice(-6), reaction]);
      setTimeout(() => {
        setReactions((prev) => prev.filter((r) => r.id !== reaction.id));
      }, 2800);
    });

    socket.on('room-lock-updated', ({ isLocked }) => {
      setRoomDetails((prev) => (prev ? { ...prev, isLocked } : prev));
      toast(isLocked ? 'Room locked by host' : 'Room unlocked by host');
    });

    socket.on('meeting-ended', () => {
      toast('The host has ended the meeting.');
      navigate('/dashboard');
    });

    return () => {
      cancelled = true;
      if (localStreamRef.current) {
        localStreamRef.current.getTracks().forEach((track) => track.stop());
      }
      socket.emit('leave-room');
      socket.disconnect();
      apiClient.post(`/rooms/${roomId}/leave`).catch(() => {});
    };
  }, [roomId, user, navigate]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  const handleTyping = (value) => {
    setNewMessage(value);
    if (!socketInstance) return;
    socketInstance.emit('typing-start');
    clearTimeout(typingTimeoutRef.current);
    typingTimeoutRef.current = setTimeout(() => {
      socketInstance.emit('typing-stop');
    }, 1200);
  };

  const handleSendMessage = (e) => {
    e.preventDefault();
    if (!newMessage.trim() || !socketInstance) return;
    socketInstance.emit('send-message', {
      text: newMessage.trim(),
      replyTo: replyTo?._id || null,
    });
    socketInstance.emit('typing-stop');
    setNewMessage('');
    setReplyTo(null);
  };

  const handleToggleLock = async () => {
    try {
      const response = await apiClient.patch(`/rooms/${roomId}/lock`);
      setRoomDetails((prev) => (prev ? { ...prev, isLocked: response.data.isLocked } : prev));
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to update lock');
    }
  };

  const handleEndMeeting = async () => {
    if (!window.confirm('End this meeting for all participants?')) return;
    try {
      await apiClient.delete(`/rooms/${roomId}`);
      navigate('/dashboard');
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to end meeting');
    }
  };

  const handleLeaveRoom = () => {
    navigate('/dashboard');
  };

  const handleCopyLink = () => {
    navigator.clipboard.writeText(window.location.href);
    toast.success('Meeting link copied!');
  };

  const handleCaptionLine = useCallback((chunk) => {
    setCaptionTranscript((prev) => [...prev, chunk]);
  }, []);

  const handleExportNotes = () => {
    const lines = [
      `# Meeting Notes: ${roomDetails?.name || roomId}`,
      `Exported: ${new Date().toLocaleString()}`,
      '',
      '## Chat Log',
      ...messages.map(
        (m) =>
          `- **${m.sender?.username || 'User'}** (${new Date(m.createdAt).toLocaleTimeString()}): ${
            m.text
          }`
      ),
      '',
      '## Live Captions Transcript',
      ...(captionTranscript.length > 0
        ? captionTranscript.map((c) => `- **${c.username}**: ${c.text}`)
        : ['- No captions recorded in this session.']),
      '',
      '## Shared Files',
      ...(files.length > 0
        ? files.map((f) => `- ${f.originalName} (uploaded by ${f.uploadedBy?.username || 'User'})`)
        : ['- No files uploaded.']),
    ];

    const blob = new Blob([lines.join('\n')], { type: 'text/markdown' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `meeting-notes-${roomId}.md`;
    a.click();
    URL.revokeObjectURL(url);
    toast.success('Meeting notes exported!');
  };

  const isHost = Boolean(roomDetails && user && roomDetails.createdBy?._id === user.id);
  const typingNames = Object.values(typingUsers);

  return (
    <div className="room-shell">
      <header className="room-header">
        <div className="room-title-area">
          <h2>{roomDetails?.name || 'Meeting Room'}</h2>
          <span className="room-pill">
            <Users size={12} /> {usersInRoom.length}
          </span>
          {roomDetails?.isLocked && (
            <span className="room-pill locked">
              <Lock size={12} /> Locked
            </span>
          )}
        </div>

        <div className="stage-switcher">
          <button
            type="button"
            className={stageMode === 'video' ? 'active' : ''}
            onClick={() => setStageMode('video')}
          >
            <Video size={14} /> Conference
          </button>
          <button
            type="button"
            className={stageMode === 'whiteboard' ? 'active' : ''}
            onClick={() => setStageMode('whiteboard')}
          >
            <PenTool size={14} /> Whiteboard
          </button>
          <button
            type="button"
            className={stageMode === 'split' ? 'active' : ''}
            onClick={() => setStageMode('split')}
          >
            <Columns size={14} /> Split
          </button>
        </div>

        <div className="room-header-actions">
          <button type="button" className="hdr-btn" onClick={handleCopyLink}>
            <Share2 size={14} /> Invite
          </button>
          <button type="button" className="hdr-btn" onClick={handleExportNotes}>
            <FileDown size={14} /> Notes
          </button>
          {isHost && (
            <>
              <button type="button" className="hdr-btn" onClick={handleToggleLock}>
                {roomDetails?.isLocked ? <Unlock size={14} /> : <Lock size={14} />}
                {roomDetails?.isLocked ? 'Unlock' : 'Lock'}
              </button>
              <button type="button" className="hdr-btn danger" onClick={handleEndMeeting}>
                End All
              </button>
            </>
          )}
          <button
            type="button"
            className={`hdr-btn ${drawerOpen ? 'active' : ''}`}
            onClick={() => setDrawerOpen((prev) => !prev)}
          >
            {drawerOpen ? <PanelRightClose size={14} /> : <PanelRightOpen size={14} />}
            Panel
            {!drawerOpen && unreadCount > 0 && (
              <span className="badge-count">{unreadCount}</span>
            )}
          </button>
          <button type="button" className="hdr-btn danger" onClick={handleLeaveRoom}>
            <PhoneOff size={14} /> Leave
          </button>
        </div>
      </header>

      <div className="room-workspace">
        <div className="room-stage">
          <div className={`stage-pane ${stageMode === 'whiteboard' ? 'hidden' : ''}`}>
            <VideoConference
              socket={socketInstance}
              user={user}
              usersInRoom={usersInRoom}
              localStream={localStream}
              setLocalStream={setLocalStream}
              onCaptionLine={handleCaptionLine}
              reactions={reactions}
            />
          </div>
          <div
            className={`stage-pane ${stageMode === 'video' ? 'hidden' : ''} ${
              stageMode === 'split' ? 'split-right' : ''
            }`}
          >
            {socketInstance && <Whiteboard socket={socketInstance} roomId={roomId} />}
          </div>
        </div>

        {drawerOpen && (
          <aside className="room-drawer">
            <div className="drawer-tabs">
              <button
                type="button"
                className={drawerTab === 'chat' ? 'active' : ''}
                onClick={() => setDrawerTab('chat')}
              >
                <MessageSquare size={14} /> Chat
              </button>
              <button
                type="button"
                className={drawerTab === 'users' ? 'active' : ''}
                onClick={() => setDrawerTab('users')}
              >
                <Users size={14} /> People ({usersInRoom.length})
              </button>
              <button
                type="button"
                className={drawerTab === 'files' ? 'active' : ''}
                onClick={() => setDrawerTab('files')}
              >
                <FolderOpen size={14} /> Files ({files.length})
              </button>
              <button
                type="button"
                className={drawerTab === 'polls' ? 'active' : ''}
                onClick={() => setDrawerTab('polls')}
              >
                <BarChart2 size={14} /> Polls
              </button>
            </div>

            <div className="drawer-body">
              {drawerTab === 'chat' && (
                <>
                  <div className="chat-messages-list">
                    {messages.map((msg) => {
                      const isSelf = msg.sender?._id === user?.id;
                      return (
                        <div key={msg._id} className={`message-bubble ${isSelf ? 'self' : ''}`}>
                          <div className="message-meta">
                            <span className="message-sender">
                              {msg.sender?.username || 'Deleted user'}
                            </span>
                            <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
                              <span>{new Date(msg.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                              <button
                                type="button"
                                className="reply-action-btn"
                                onClick={() => setReplyTo(msg)}
                                title="Reply"
                              >
                                <Reply size={12} />
                              </button>
                            </div>
                          </div>
                          {msg.replyTo && (
                            <div className="message-reply-quote">
                              <strong>{msg.replyTo.sender?.username || 'User'}:</strong>{' '}
                              {msg.replyTo.text}
                            </div>
                          )}
                          <p className="message-text">{msg.text}</p>
                        </div>
                      );
                    })}
                    <div ref={messagesEndRef} />
                  </div>

                  {typingNames.length > 0 && (
                    <div className="typing-bar">
                      {typingNames.join(', ')} {typingNames.length === 1 ? 'is' : 'are'} typing...
                    </div>
                  )}

                  {replyTo && (
                    <div className="reply-banner">
                      <span>
                        Replying to <strong>{replyTo.sender?.username}</strong>
                      </span>
                      <button type="button" onClick={() => setReplyTo(null)}>
                        <X size={14} />
                      </button>
                    </div>
                  )}

                  <form className="chat-input-form" onSubmit={handleSendMessage}>
                    <input
                      type="text"
                      placeholder="Message everyone..."
                      value={newMessage}
                      onChange={(e) => handleTyping(e.target.value)}
                      required
                      autoComplete="off"
                    />
                    <button type="submit" className="chat-send-btn" title="Send">
                      <Send size={15} />
                    </button>
                  </form>
                </>
              )}

              {drawerTab === 'users' && (
                <div className="sidebar-panel">
                  {isHost && usersInRoom.length > 1 && (
                    <button
                      type="button"
                      className="panel-primary-btn"
                      onClick={() => socketInstance?.emit('host-mute-all')}
                    >
                      <VolumeX size={15} /> Mute All Participants
                    </button>
                  )}

                  <div className="panel-list">
                    {usersInRoom.map((u) => (
                      <div key={u.userId} className="participant-row">
                        <div className="participant-name">
                          <span>{u.userData?.username || 'Participant'}</span>
                          {u.isHost && <span className="host-tag">Host</span>}
                          {u.userId === user?.id && <span className="host-tag">You</span>}
                        </div>
                        <div className="participant-status">
                          {u.handRaised && <Hand size={14} color="#f59e0b" />}
                          {u.isMuted && <MicOff size={14} />}
                          {isHost && u.userId !== user?.id && (
                            <button
                              type="button"
                              className="icon-btn"
                              onClick={() =>
                                socketInstance?.emit('host-mute-user', { targetUserId: u.userId })
                              }
                              title="Mute participant"
                            >
                              <VolumeX size={13} />
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {drawerTab === 'files' && (
                <FilesPanel
                  roomId={roomId}
                  files={files}
                  user={user}
                  isHost={isHost}
                  socket={socketInstance}
                />
              )}

              {drawerTab === 'polls' && (
                <PollsPanel polls={polls} user={user} socket={socketInstance} />
              )}
            </div>
          </aside>
        )}
      </div>
    </div>
  );
};

export default Room;
