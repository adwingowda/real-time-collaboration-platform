import React, { useRef, useState, useEffect, useCallback } from 'react';
import {
  Video,
  VideoOff,
  Mic,
  MicOff,
  MonitorUp,
  MonitorOff,
  Hand,
  Smile,
  Circle,
  Square,
  Subtitles,
  Settings,
  Pin,
  PinOff,
  PhoneOff,
} from 'lucide-react';
import toast from 'react-hot-toast';
import './VideoConference.css';

const ICE_SERVERS = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
  ],
};

const REACTION_EMOJIS = ['👏', '👍', '🔥', '❤️', '😂', '🎉'];

const RemoteVideoTile = ({ peer, isPinned, onTogglePin, isSpeaking, participantInfo }) => {
  const videoRef = useRef(null);

  useEffect(() => {
    if (videoRef.current && peer.stream) {
      videoRef.current.srcObject = peer.stream;
    }
  }, [peer.stream]);

  const hasVideo =
    peer.stream &&
    peer.stream.getVideoTracks().some((t) => t.readyState === 'live' && t.enabled);

  return (
    <div className={`video-tile ${isSpeaking ? 'speaking' : ''} ${isPinned ? 'pinned' : ''}`}>
      <video
        ref={videoRef}
        autoPlay
        playsInline
        style={{ display: hasVideo ? 'block' : 'none' }}
      />
      {!hasVideo && (
        <div className="video-avatar-fallback">
          <div className="avatar-circle">{peer.username?.[0] || 'U'}</div>
          <span>Camera off</span>
        </div>
      )}

      <div className="tile-overlay-top">
        <div className="tile-badges">
          {participantInfo?.handRaised && (
            <span className="tile-badge hand">
              <Hand size={12} /> Hand Raised
            </span>
          )}
          {participantInfo?.isMuted && (
            <span className="tile-badge">
              <MicOff size={12} /> Muted
            </span>
          )}
        </div>
        <button
          type="button"
          className="pin-btn"
          onClick={onTogglePin}
          title={isPinned ? 'Unpin' : 'Pin tile'}
        >
          {isPinned ? <PinOff size={14} /> : <Pin size={14} />}
        </button>
      </div>

      <div className="tile-label">
        <span>{peer.username || 'Participant'}</span>
      </div>
    </div>
  );
};

const VideoConference = ({
  socket,
  user,
  usersInRoom,
  localStream,
  setLocalStream,
  onLeaveMedia,
  onCaptionLine,
  reactions,
}) => {
  const localVideoRef = useRef(null);
  const localStreamRef = useRef(localStream);
  const cameraTrackRef = useRef(null);
  const screenTrackRef = useRef(null);
  const peersRef = useRef(new Map()); // socketId -> { pc, username, userId, stream }
  const pendingCandidatesRef = useRef(new Map()); // socketId -> RTCIceCandidateInit[]
  const recorderRef = useRef(null);
  const recordedChunksRef = useRef([]);
  const recognitionRef = useRef(null);

  const [remotePeers, setRemotePeers] = useState([]);
  const [isMicOn, setIsMicOn] = useState(false);
  const [isCameraOn, setIsCameraOn] = useState(false);
  const [isScreenSharing, setIsScreenSharing] = useState(false);
  const [handRaised, setHandRaised] = useState(false);
  const [showReactions, setShowReactions] = useState(false);
  const [showDevices, setShowDevices] = useState(false);
  const [devices, setDevices] = useState({ cameras: [], mics: [] });
  const [selectedCam, setSelectedCam] = useState('');
  const [selectedMic, setSelectedMic] = useState('');
  const [pinnedId, setPinnedId] = useState(null);
  const [isRecording, setIsRecording] = useState(false);
  const [captionsEnabled, setCaptionsEnabled] = useState(false);
  const [liveCaptions, setLiveCaptions] = useState([]);
  const [speakingIds, setSpeakingIds] = useState(new Set());
  const [mutedSpeakingAlert, setMutedSpeakingAlert] = useState(false);

  useEffect(() => {
    localStreamRef.current = localStream;
    if (localVideoRef.current) {
      localVideoRef.current.srcObject = localStream || null;
    }
  }, [localStream]);

  const emitMediaState = useCallback(
    (overrides = {}) => {
      if (!socket) return;
      socket.emit('media-state-change', {
        isMuted: overrides.isMuted ?? !isMicOn,
        isCameraOff: overrides.isCameraOff ?? !isCameraOn,
        isScreenSharing: overrides.isScreenSharing ?? isScreenSharing,
        handRaised: overrides.handRaised ?? handRaised,
      });
    },
    [socket, isMicOn, isCameraOn, isScreenSharing, handRaised]
  );

  const refreshRemotePeersState = useCallback(() => {
    setRemotePeers(
      Array.from(peersRef.current.entries()).map(([socketId, entry]) => ({
        socketId,
        userId: entry.userId,
        username: entry.username,
        stream: entry.stream,
      }))
    );
  }, []);

  const syncTracksToPeers = useCallback(async (stream) => {
    const entries = Array.from(peersRef.current.entries());
    for (const [targetSocketId, entry] of entries) {
      const { pc } = entry;
      let needsRenegotiation = false;

      if (stream) {
        const videoTrack = stream.getVideoTracks()[0] || null;
        const audioTrack = stream.getAudioTracks()[0] || null;

        const videoSender = pc.getSenders().find((s) => s.track?.kind === 'video');
        if (videoTrack) {
          if (videoSender) {
            await videoSender.replaceTrack(videoTrack);
          } else {
            pc.addTrack(videoTrack, stream);
            needsRenegotiation = true;
          }
        } else if (videoSender) {
          await videoSender.replaceTrack(null);
        }

        const audioSender = pc.getSenders().find((s) => s.track?.kind === 'audio');
        if (audioTrack) {
          if (audioSender) {
            await audioSender.replaceTrack(audioTrack);
          } else {
            pc.addTrack(audioTrack, stream);
            needsRenegotiation = true;
          }
        } else if (audioSender) {
          await audioSender.replaceTrack(null);
        }
      }

      if (needsRenegotiation && socket) {
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        socket.emit('webrtc-offer', { targetSocketId, offer });
      }
    }
  }, [socket]);

  const createPeerConnection = useCallback(
    (targetSocketId, targetUserId, targetUsername) => {
      if (peersRef.current.has(targetSocketId)) {
        return peersRef.current.get(targetSocketId).pc;
      }

      const pc = new RTCPeerConnection(ICE_SERVERS);
      const remoteStream = new MediaStream();

      peersRef.current.set(targetSocketId, {
        pc,
        userId: targetUserId,
        username: targetUsername,
        stream: remoteStream,
      });

      const currentStream = localStreamRef.current;
      if (currentStream) {
        currentStream.getTracks().forEach((track) => pc.addTrack(track, currentStream));
      } else {
        // Ensure we can still receive remote audio/video even if local media is not started
        pc.addTransceiver('video', { direction: 'recvonly' });
        pc.addTransceiver('audio', { direction: 'recvonly' });
      }

      pc.onicecandidate = (event) => {
        if (event.candidate && socket) {
          socket.emit('webrtc-ice-candidate', {
            targetSocketId,
            candidate: event.candidate,
          });
        }
      };

      pc.ontrack = (event) => {
        const entry = peersRef.current.get(targetSocketId);
        if (!entry) return;
        if (event.streams && event.streams[0]) {
          entry.stream = event.streams[0];
        } else {
          entry.stream.addTrack(event.track);
        }
        refreshRemotePeersState();
      };

      pc.onconnectionstatechange = () => {
        if (['failed', 'closed'].includes(pc.connectionState)) {
          pc.close();
          peersRef.current.delete(targetSocketId);
          refreshRemotePeersState();
        }
      };

      refreshRemotePeersState();
      return pc;
    },
    [socket, refreshRemotePeersState]
  );

  // Socket WebRTC signaling + captions + force mute
  useEffect(() => {
    if (!socket) return;

    const handleUserConnected = async (participant) => {
      if (!participant || participant.socketId === socket.id) return;
      try {
        const pc = createPeerConnection(
          participant.socketId,
          participant.userId,
          participant.userData?.username
        );
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        socket.emit('webrtc-offer', {
          targetSocketId: participant.socketId,
          offer,
        });
      } catch (err) {
        console.error('Offer error:', err);
      }
    };

    const handleOffer = async ({ fromSocketId, fromUserId, fromUserData, offer }) => {
      try {
        const pc = createPeerConnection(
          fromSocketId,
          fromUserId,
          fromUserData?.username
        );
        await pc.setRemoteDescription(new RTCSessionDescription(offer));

        const queued = pendingCandidatesRef.current.get(fromSocketId) || [];
        for (const cand of queued) {
          await pc.addIceCandidate(new RTCIceCandidate(cand));
        }
        pendingCandidatesRef.current.delete(fromSocketId);

        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        socket.emit('webrtc-answer', { targetSocketId: fromSocketId, answer });
      } catch (err) {
        console.error('Handle offer error:', err);
      }
    };

    const handleAnswer = async ({ fromSocketId, answer }) => {
      const entry = peersRef.current.get(fromSocketId);
      if (!entry) return;
      try {
        await entry.pc.setRemoteDescription(new RTCSessionDescription(answer));
        const queued = pendingCandidatesRef.current.get(fromSocketId) || [];
        for (const cand of queued) {
          await entry.pc.addIceCandidate(new RTCIceCandidate(cand));
        }
        pendingCandidatesRef.current.delete(fromSocketId);
      } catch (err) {
        console.error('Handle answer error:', err);
      }
    };

    const handleIceCandidate = async ({ fromSocketId, candidate }) => {
      const entry = peersRef.current.get(fromSocketId);
      if (!entry || !entry.pc.remoteDescription) {
        if (!pendingCandidatesRef.current.has(fromSocketId)) {
          pendingCandidatesRef.current.set(fromSocketId, []);
        }
        pendingCandidatesRef.current.get(fromSocketId).push(candidate);
        return;
      }
      try {
        await entry.pc.addIceCandidate(new RTCIceCandidate(candidate));
      } catch (err) {
        console.error('ICE candidate error:', err);
      }
    };

    const handleUserDisconnected = ({ socketId }) => {
      const entry = peersRef.current.get(socketId);
      if (entry) {
        entry.pc.close();
        peersRef.current.delete(socketId);
        pendingCandidatesRef.current.delete(socketId);
        refreshRemotePeersState();
      }
    };

    const handleForceMute = ({ by }) => {
      const stream = localStreamRef.current;
      if (stream) {
        stream.getAudioTracks().forEach((track) => {
          track.enabled = false;
        });
      }
      setIsMicOn(false);
      emitMediaState({ isMuted: true });
      toast(`Muted by host (${by})`, { icon: '🔇' });
    };

    const handleCaptionChunk = (chunk) => {
      setLiveCaptions((prev) => [...prev.slice(-2), chunk]);
      if (chunk.isFinal && onCaptionLine) {
        onCaptionLine(chunk);
      }
    };

    socket.on('user-connected', handleUserConnected);
    socket.on('webrtc-offer', handleOffer);
    socket.on('webrtc-answer', handleAnswer);
    socket.on('webrtc-ice-candidate', handleIceCandidate);
    socket.on('user-disconnected', handleUserDisconnected);
    socket.on('force-mute', handleForceMute);
    socket.on('caption-chunk', handleCaptionChunk);

    return () => {
      socket.off('user-connected', handleUserConnected);
      socket.off('webrtc-offer', handleOffer);
      socket.off('webrtc-answer', handleAnswer);
      socket.off('webrtc-ice-candidate', handleIceCandidate);
      socket.off('user-disconnected', handleUserDisconnected);
      socket.off('force-mute', handleForceMute);
      socket.off('caption-chunk', handleCaptionChunk);
    };
  }, [socket, createPeerConnection, refreshRemotePeersState, emitMediaState, onCaptionLine]);

  // Cleanup all peer connections when unmounting Room
  useEffect(() => {
    const peers = peersRef.current;
    return () => {
      peers.forEach((entry) => entry.pc.close());
      peers.clear();
      if (recognitionRef.current) {
        recognitionRef.current.stop();
      }
    };
  }, []);

  // Active speaker & "talking while muted" detection
  useEffect(() => {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;

    const audioCtx = new AudioCtx();
    const analysers = [];

    const attachStream = (id, stream) => {
      if (!stream || stream.getAudioTracks().length === 0) return;
      try {
        const source = audioCtx.createMediaStreamSource(stream);
        const analyser = audioCtx.createAnalyser();
        analyser.fftSize = 256;
        source.connect(analyser);
        analysers.push({ id, analyser, data: new Uint8Array(analyser.frequencyBinCount) });
      } catch (e) {
        // Ignore streams without active audio context support
      }
    };

    if (localStream) attachStream('local', localStream);
    remotePeers.forEach((peer) => attachStream(peer.userId, peer.stream));

    const timer = setInterval(() => {
      const nextSpeaking = new Set();
      let localActive = false;

      analysers.forEach(({ id, analyser, data }) => {
        analyser.getByteFrequencyData(data);
        const avg = data.reduce((sum, val) => sum + val, 0) / data.length;
        if (avg > 18) {
          if (id === 'local') {
            localActive = true;
            if (isMicOn) nextSpeaking.add(user?.id);
          } else {
            nextSpeaking.add(id);
          }
        }
      });

      setSpeakingIds(nextSpeaking);
      setMutedSpeakingAlert(Boolean(localStream && !isMicOn && localActive));
    }, 250);

    return () => {
      clearInterval(timer);
      audioCtx.close().catch(() => {});
    };
  }, [localStream, remotePeers, isMicOn, user?.id]);

  const loadDevices = async () => {
    try {
      const list = await navigator.mediaDevices.enumerateDevices();
      setDevices({
        cameras: list.filter((d) => d.kind === 'videoinput'),
        mics: list.filter((d) => d.kind === 'audioinput'),
      });
    } catch (err) {
      // Ignore enumeration restrictions
    }
  };

  const startMedia = async (camId = selectedCam, micId = selectedMic) => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: camId ? { deviceId: { exact: camId } } : true,
        audio: micId ? { deviceId: { exact: micId } } : true,
      });
      cameraTrackRef.current = stream.getVideoTracks()[0] || null;
      setLocalStream(stream);
      const hasVideo = Boolean(cameraTrackRef.current);
      const hasAudio = stream.getAudioTracks().length > 0;
      setIsCameraOn(hasVideo);
      setIsMicOn(hasAudio);
      await syncTracksToPeers(stream);
      emitMediaState({ isMuted: !hasAudio, isCameraOff: !hasVideo });
      loadDevices();
    } catch (err) {
      // Graceful fallback to audio-only if camera fails or is unavailable
      try {
        const audioOnly = await navigator.mediaDevices.getUserMedia({ audio: true });
        setLocalStream(audioOnly);
        setIsCameraOn(false);
        setIsMicOn(true);
        await syncTracksToPeers(audioOnly);
        emitMediaState({ isMuted: false, isCameraOff: true });
        toast('Camera unavailable; joined with microphone only', { icon: '🎙️' });
      } catch (audioErr) {
        toast.error('Could not access camera or microphone. Check browser permissions.');
      }
    }
  };

  const stopScreenShare = useCallback(async () => {
    const screenTrack = screenTrackRef.current;
    if (screenTrack) {
      screenTrack.onended = null;
      screenTrack.stop();
      screenTrackRef.current = null;
    }

    const audioTracks = localStreamRef.current ? localStreamRef.current.getAudioTracks() : [];
    const camTrack = cameraTrackRef.current;

    if (camTrack && camTrack.readyState === 'live') {
      const restored = new MediaStream([camTrack, ...audioTracks]);
      setLocalStream(restored);
      setIsCameraOn(camTrack.enabled);
      await syncTracksToPeers(restored);
      emitMediaState({ isScreenSharing: false, isCameraOff: !camTrack.enabled });
    } else if (audioTracks.length > 0) {
      const audioOnly = new MediaStream([...audioTracks]);
      setLocalStream(audioOnly);
      setIsCameraOn(false);
      await syncTracksToPeers(audioOnly);
      emitMediaState({ isScreenSharing: false, isCameraOff: true });
    } else {
      setLocalStream(null);
      setIsCameraOn(false);
      emitMediaState({ isScreenSharing: false, isCameraOff: true });
    }

    setIsScreenSharing(false);
  }, [setLocalStream, syncTracksToPeers, emitMediaState]);

  const toggleScreenShare = async () => {
    if (isScreenSharing) {
      await stopScreenShare();
      return;
    }

    try {
      const screenStream = await navigator.mediaDevices.getDisplayMedia({
        video: true,
        audio: false,
      });
      const screenTrack = screenStream.getVideoTracks()[0];
      if (!screenTrack) return;

      screenTrackRef.current = screenTrack;
      const audioTracks = localStreamRef.current ? localStreamRef.current.getAudioTracks() : [];
      const combinedStream = new MediaStream([screenTrack, ...audioTracks]);

      setLocalStream(combinedStream);
      setIsScreenSharing(true);
      await syncTracksToPeers(combinedStream);
      emitMediaState({ isScreenSharing: true, isCameraOff: false });

      screenTrack.onended = () => {
        stopScreenShare();
      };
    } catch (err) {
      if (err.name !== 'AbortError') {
        toast.error('Screen share cancelled or blocked by browser.');
      }
    }
  };

  const toggleTrack = async (type) => {
    if (!localStreamRef.current) {
      await startMedia();
      return;
    }

    if (type === 'video') {
      if (isScreenSharing) {
        toast('Stop screen sharing before toggling camera');
        return;
      }
      const tracks = localStreamRef.current.getVideoTracks();
      if (tracks.length > 0) {
        tracks[0].enabled = !tracks[0].enabled;
        setIsCameraOn(tracks[0].enabled);
        emitMediaState({ isCameraOff: !tracks[0].enabled });
      }
    } else {
      const tracks = localStreamRef.current.getAudioTracks();
      if (tracks.length > 0) {
        tracks[0].enabled = !tracks[0].enabled;
        setIsMicOn(tracks[0].enabled);
        emitMediaState({ isMuted: !tracks[0].enabled });
      }
    }
  };

  const handleStopMedia = () => {
    if (screenTrackRef.current) {
      screenTrackRef.current.onended = null;
      screenTrackRef.current.stop();
      screenTrackRef.current = null;
    }
    if (cameraTrackRef.current) {
      cameraTrackRef.current.stop();
      cameraTrackRef.current = null;
    }
    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach((t) => t.stop());
    }
    setLocalStream(null);
    setIsCameraOn(false);
    setIsMicOn(false);
    setIsScreenSharing(false);
    emitMediaState({ isMuted: true, isCameraOff: true, isScreenSharing: false });
    if (onLeaveMedia) onLeaveMedia();
  };

  const toggleHandRaise = () => {
    const next = !handRaised;
    setHandRaised(next);
    emitMediaState({ handRaised: next });
  };

  const sendReaction = (emoji) => {
    if (socket) {
      socket.emit('send-reaction', { emoji });
    }
    setShowReactions(false);
  };

  const toggleRecording = () => {
    if (isRecording && recorderRef.current) {
      recorderRef.current.stop();
      setIsRecording(false);
      return;
    }

    const stream = localStreamRef.current;
    if (!stream) {
      toast.error('Start camera or screen share before recording');
      return;
    }

    try {
      recordedChunksRef.current = [];
      const recorder = new MediaRecorder(stream);
      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) recordedChunksRef.current.push(e.data);
      };
      recorder.onstop = () => {
        const blob = new Blob(recordedChunksRef.current, { type: 'video/webm' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `meetpro-recording-${Date.now()}.webm`;
        a.click();
        URL.revokeObjectURL(url);
        toast.success('Recording saved!');
      };
      recorder.start();
      recorderRef.current = recorder;
      setIsRecording(true);
      toast.success('Recording started');
    } catch (err) {
      toast.error('Recording is not supported in this browser');
    }
  };

  const toggleCaptions = () => {
    if (captionsEnabled) {
      recognitionRef.current?.stop();
      recognitionRef.current = null;
      setCaptionsEnabled(false);
      return;
    }

    const SpeechRecognition =
      window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRecognition) {
      toast.error('Live captions require Chrome/Edge Web Speech API');
      return;
    }

    const recognition = new SpeechRecognition();
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.lang = 'en-US';

    recognition.onresult = (event) => {
      const result = event.results[event.results.length - 1];
      const transcript = result[0]?.transcript?.trim();
      if (!transcript) return;

      const chunk = {
        id: `${Date.now()}`,
        userId: user?.id,
        username: user?.username,
        text: transcript,
        isFinal: result.isFinal,
        timestamp: Date.now(),
      };
      setLiveCaptions((prev) => [...prev.slice(-2), chunk]);
      socket?.emit('caption-chunk', { text: transcript, isFinal: result.isFinal });
      if (result.isFinal && onCaptionLine) {
        onCaptionLine(chunk);
      }
    };

    recognition.onerror = () => {
      setCaptionsEnabled(false);
    };

    recognition.start();
    recognitionRef.current = recognition;
    setCaptionsEnabled(true);
    toast.success('Live captions enabled');
  };

  const localHasVideo =
    localStream &&
    localStream.getVideoTracks().some((t) => t.readyState === 'live' && t.enabled);

  const findParticipantInfo = (uid) =>
    usersInRoom.find((u) => u.userId === uid);

  return (
    <div className="video-conference-container">
      <div className="video-stage">
        <div className="video-grid">
          <div
            className={`video-tile ${speakingIds.has(user?.id) ? 'speaking' : ''} ${
              pinnedId === 'local' ? 'pinned' : ''
            }`}
          >
            <video
              ref={localVideoRef}
              autoPlay
              playsInline
              muted
              className={isScreenSharing ? 'screen-video' : ''}
              style={{ display: localHasVideo ? 'block' : 'none' }}
            />
            {!localHasVideo && (
              <div className="video-avatar-fallback">
                <div className="avatar-circle">{user?.username?.[0] || 'Y'}</div>
                <span>{localStream ? 'Camera off' : 'Media inactive'}</span>
              </div>
            )}

            <div className="tile-overlay-top">
              <div className="tile-badges">
                {handRaised && (
                  <span className="tile-badge hand">
                    <Hand size={12} /> Hand Raised
                  </span>
                )}
                {!isMicOn && (
                  <span className="tile-badge">
                    <MicOff size={12} /> Muted
                  </span>
                )}
              </div>
              <button
                type="button"
                className="pin-btn"
                onClick={() => setPinnedId((p) => (p === 'local' ? null : 'local'))}
                title={pinnedId === 'local' ? 'Unpin' : 'Pin tile'}
              >
                {pinnedId === 'local' ? <PinOff size={14} /> : <Pin size={14} />}
              </button>
            </div>

            <div className="tile-label">
              <span>
                {user?.username || 'You'} (You){isScreenSharing ? ' • Screen' : ''}
              </span>
            </div>
          </div>

          {remotePeers.map((peer) => (
            <RemoteVideoTile
              key={peer.socketId}
              peer={peer}
              isPinned={pinnedId === peer.socketId}
              onTogglePin={() =>
                setPinnedId((p) => (p === peer.socketId ? null : peer.socketId))
              }
              isSpeaking={speakingIds.has(peer.userId)}
              participantInfo={findParticipantInfo(peer.userId)}
            />
          ))}
        </div>
      </div>

      {mutedSpeakingAlert && (
        <div className="mute-warning-banner">
          You appear to be speaking while your microphone is muted.
        </div>
      )}

      {(captionsEnabled || liveCaptions.length > 0) && (
        <div className="captions-bar">
          {liveCaptions.length === 0 ? (
            <span>Listening for speech...</span>
          ) : (
            liveCaptions.map((c) => (
              <div key={c.id}>
                <span className="caption-speaker">{c.username}:</span>
                <span>{c.text}</span>
              </div>
            ))
          )}
        </div>
      )}

      {reactions.length > 0 && (
        <div className="floating-reactions">
          {reactions.map((r) => (
            <div key={r.id} className="reaction-pill">
              <span>{r.emoji}</span>
              <span>{r.username}</span>
            </div>
          ))}
        </div>
      )}

      {showDevices && (
        <div className="device-panel">
          <div>
            <label htmlFor="cam-select">Camera</label>
            <select
              id="cam-select"
              value={selectedCam}
              onChange={(e) => {
                setSelectedCam(e.target.value);
                if (localStream) startMedia(e.target.value, selectedMic);
              }}
            >
              <option value="">Default Camera</option>
              {devices.cameras.map((cam) => (
                <option key={cam.deviceId} value={cam.deviceId}>
                  {cam.label || `Camera ${cam.deviceId.slice(0, 6)}`}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="mic-select">Microphone</label>
            <select
              id="mic-select"
              value={selectedMic}
              onChange={(e) => {
                setSelectedMic(e.target.value);
                if (localStream) startMedia(selectedCam, e.target.value);
              }}
            >
              <option value="">Default Microphone</option>
              {devices.mics.map((mic) => (
                <option key={mic.deviceId} value={mic.deviceId}>
                  {mic.label || `Mic ${mic.deviceId.slice(0, 6)}`}
                </option>
              ))}
            </select>
          </div>
        </div>
      )}

      <div className="video-controls-bar">
        {!localStream ? (
          <button type="button" className="ctrl-btn active" onClick={() => startMedia()}>
            <Video size={16} /> Join AV
          </button>
        ) : (
          <>
            <button
              type="button"
              className={`ctrl-btn ${isMicOn ? 'active' : ''}`}
              onClick={() => toggleTrack('audio')}
            >
              {isMicOn ? <Mic size={16} /> : <MicOff size={16} />}
              {isMicOn ? 'Mute' : 'Unmute'}
            </button>

            <button
              type="button"
              className={`ctrl-btn ${isCameraOn ? 'active' : ''}`}
              onClick={() => toggleTrack('video')}
            >
              {isCameraOn ? <Video size={16} /> : <VideoOff size={16} />}
              {isCameraOn ? 'Cam Off' : 'Cam On'}
            </button>

            <button
              type="button"
              className={`ctrl-btn ${isScreenSharing ? 'active' : ''}`}
              onClick={toggleScreenShare}
            >
              {isScreenSharing ? <MonitorOff size={16} /> : <MonitorUp size={16} />}
              {isScreenSharing ? 'Stop Share' : 'Share Screen'}
            </button>

            <button
              type="button"
              className={`ctrl-btn ${isRecording ? 'recording' : ''}`}
              onClick={toggleRecording}
            >
              {isRecording ? <Square size={15} /> : <Circle size={15} />}
              {isRecording ? 'Stop Rec' : 'Record'}
            </button>
          </>
        )}

        <button
          type="button"
          className={`ctrl-btn ${handRaised ? 'active' : ''}`}
          onClick={toggleHandRaise}
        >
          <Hand size={16} /> {handRaised ? 'Lower Hand' : 'Raise Hand'}
        </button>

        <div className="reaction-tray">
          <button
            type="button"
            className="ctrl-btn"
            onClick={() => setShowReactions((prev) => !prev)}
          >
            <Smile size={16} /> React
          </button>
          {showReactions && (
            <div className="reaction-popover">
              {REACTION_EMOJIS.map((emoji) => (
                <button
                  key={emoji}
                  type="button"
                  className="emoji-btn"
                  onClick={() => sendReaction(emoji)}
                >
                  {emoji}
                </button>
              ))}
            </div>
          )}
        </div>

        <button
          type="button"
          className={`ctrl-btn ${captionsEnabled ? 'active' : ''}`}
          onClick={toggleCaptions}
        >
          <Subtitles size={16} /> Captions
        </button>

        <button
          type="button"
          className={`ctrl-btn ${showDevices ? 'active' : ''}`}
          onClick={() => {
            loadDevices();
            setShowDevices((prev) => !prev);
          }}
        >
          <Settings size={16} /> Devices
        </button>

        {localStream && (
          <button type="button" className="ctrl-btn danger" onClick={handleStopMedia}>
            <PhoneOff size={16} /> Stop AV
          </button>
        )}
      </div>
    </div>
  );
};

export default VideoConference;
