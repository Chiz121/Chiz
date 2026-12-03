(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.createRoomJoinSound = factory();
})(typeof globalThis === "object" ? globalThis : this, function () {
  const notes = [
    { frequency: 660, at: 0, duration: 0.13 },
    { frequency: 880, at: 0.11, duration: 0.16 },
    { frequency: 990, at: 0.24, duration: 0.19 }
  ];

  function createRoomJoinSound({ getSettings, getAudioContext, isDeaf, onBlocked, onPlayed, onError }) {
    let room = null;
    const peers = new Set();

    function setRoom(name, snapshotPeers = []) {
      room = typeof name === "string" ? name : null;
      peers.clear();
      if (room && Array.isArray(snapshotPeers)) {
        snapshotPeers.forEach(peer => {
          if (peer && typeof peer.id === "string") peers.add(peer.id);
        });
      }
    }

    function play() {
      const settings = getSettings() || {};
      const volume = Math.max(0, Math.min(30, Number(settings.joinChimeVolume) || 0));
      const outputVolume = Math.max(0, Math.min(100, Number(settings.vol) || 0));
      if (volume === 0 || outputVolume === 0 || isDeaf()) return false;

      const audio = getAudioContext();
      if (!audio || audio.state !== "running" || !audio.destination) {
        if (onBlocked) onBlocked();
        return false;
      }

      const level = Math.min(0.025, volume / 30 * 0.025 * outputVolume / 100);
      const startAt = audio.currentTime;
      try {
        notes.forEach(note => {
          const oscillator = audio.createOscillator();
          const gain = audio.createGain();
          const start = startAt + note.at;
          oscillator.type = "sine";
          oscillator.frequency.setValueAtTime(note.frequency, start);
          gain.gain.setValueAtTime(0.0001, start);
          gain.gain.exponentialRampToValueAtTime(level, start + 0.015);
          gain.gain.exponentialRampToValueAtTime(0.0001, start + note.duration);
          oscillator.connect(gain);
          gain.connect(audio.destination);
          oscillator.start(start);
          oscillator.stop(start + note.duration + 0.01);
        });
      } catch (error) {
        if (onError) onError(error);
        return false;
      }
      if (onPlayed) onPlayed();
      return true;
    }

    return {
      setRoom,
      handleJoin(message, selfId) {
        if (!message || message.room !== room || typeof message.id !== "string" || message.id === selfId || peers.has(message.id))
          return false;
        peers.add(message.id);
        const settings = getSettings() || {};
        if (message.reconnected === true || settings.joinChime !== true) return false;
        return play();
      },
      handleLeave(message) {
        if (message && message.room === room && typeof message.id === "string") peers.delete(message.id);
      },
      playPreview: play
    };
  }

  return createRoomJoinSound;
});
