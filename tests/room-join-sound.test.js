const assert = require("node:assert/strict");
const test = require("node:test");
const createRoomJoinSound = require("../public/room-join-sound.js");

function fakeAudio(state = "running") {
  const oscillators = [], gains = [];
  const audio = {
    state, currentTime: 10, destination: {},
    createOscillator() {
      const oscillator = {
        frequency: { setValueAtTime() {} },
        connect() {}, start() {}, stop() {}
      };
      oscillators.push(oscillator);
      return oscillator;
    },
    createGain() {
      const gain = {
        values: [],
        gain: {
          setValueAtTime(value) { gain.values.push(value); },
          exponentialRampToValueAtTime(value) { gain.values.push(value); }
        },
        connect() {}
      };
      gains.push(gain);
      return gain;
    }
  };
  return { audio, oscillators, gains };
}

test("plays once for a real remote join, not a snapshot, reconnect, self, or stale room", () => {
  const fake = fakeAudio();
  let plays = 0;
  const settings = { joinChime: true, joinChimeVolume: 8, vol: 100 };
  const sound = createRoomJoinSound({
    getSettings: () => settings,
    getAudioContext: () => fake.audio,
    isDeaf: () => false,
    onPlayed: () => { plays++; }
  });
  sound.setRoom("Lounge", [{ id: "snapshot-peer" }]);

  assert.equal(sound.handleJoin({ room: "Lounge", id: "snapshot-peer" }, "self"), false);
  assert.equal(sound.handleJoin({ room: "Other", id: "new-peer" }, "self"), false);
  assert.equal(sound.handleJoin({ room: "Lounge", id: "self" }, "self"), false);
  assert.equal(sound.handleJoin({ room: "Lounge", id: "resumed", reconnected: true }, "self"), false);
  assert.equal(sound.handleJoin({ room: "Lounge", id: "new-peer" }, "self"), true);
  assert.equal(sound.handleJoin({ room: "Lounge", id: "new-peer" }, "self"), false);
  assert.equal(plays, 1);
  assert.equal(fake.oscillators.length, 3);
});

test("honors the off toggle, volume limits, output level, and autoplay permission", () => {
  const fake = fakeAudio("suspended");
  let blocked = 0;
  const settings = { joinChime: false, joinChimeVolume: 8, vol: 100 };
  const sound = createRoomJoinSound({
    getSettings: () => settings,
    getAudioContext: () => fake.audio,
    isDeaf: () => false,
    onBlocked: () => { blocked++; }
  });
  sound.setRoom("Lounge");

  assert.equal(sound.handleJoin({ room: "Lounge", id: "off-peer" }, "self"), false);
  settings.joinChime = true;
  settings.joinChimeVolume = 0;
  assert.equal(sound.playPreview(), false);
  settings.joinChimeVolume = 8;
  assert.equal(sound.handleJoin({ room: "Lounge", id: "locked-peer" }, "self"), false);
  assert.equal(blocked, 1);
  assert.equal(fake.oscillators.length, 0);

  fake.audio.state = "running";
  assert.equal(sound.playPreview(), true);
  const defaultLevel = Math.max(...fake.gains[0].values);
  settings.joinChimeVolume = 16;
  settings.vol = 50;
  assert.equal(sound.playPreview(), true);
  const adjustedLevel = Math.max(...fake.gains[3].values);
  assert.equal(adjustedLevel, defaultLevel);
});
