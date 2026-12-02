window.createRoomActivities = function ({ send, getRoom, getMe, getRole, toast }) {
  const $ = id => document.getElementById(id);
  const formWatch = $("activityWatchForm"), watchPanel = $("activityWatch");
  const board = $("activityBoard"), context = board.getContext("2d");
  let roomName = null, strokes = [], poll = null, plan = null, note = null, participants = [];
  let watch = null, watchVideo = null, watchCount = 0, activeStroke = null, pendingStrokes = [];
  let lastTimeSent = 0, applyingWatchState = false;
  const colors = ["#e8336f", "#2f7fd1", "#8a5cf5", "#e08a1e", "#1fa37a", "#ffffff"];
  const safeName = () => String((getMe() && getMe().name) || "Katılımcı").slice(0, 20);
  const currentRole = () => getRole();

  function drawStroke(stroke) {
    if (!stroke || !Array.isArray(stroke.points) || stroke.points.length < 2) return;
    context.strokeStyle = colors.includes(stroke.color) ? stroke.color : colors[0];
    context.lineWidth = 3;
    context.lineCap = "round";
    context.lineJoin = "round";
    context.beginPath();
    stroke.points.forEach((point, index) => {
      const x = point.x * board.width, y = point.y * board.height;
      if (index === 0) context.moveTo(x, y); else context.lineTo(x, y);
    });
    context.stroke();
  }
  function renderBoard() {
    context.clearRect(0, 0, board.width, board.height);
    strokes.forEach(drawStroke);
    pendingStrokes.forEach(drawStroke);
    if (activeStroke) drawStroke(activeStroke);
    $("activityDrawClear").hidden = !roomName || !["owner", "moderator"].includes(currentRole());
  }
  function renderParticipants() {
    const names = participants.map(person => person.name).filter(Boolean).slice(0, 8);
    const listening = watch ? " · izlemeye katılan: " + watchCount : "";
    $("activityParticipants").textContent = names.length
      ? "Odada: " + names.join(", ") + listening
      : (roomName ? "Katılımcı durumu yükleniyor." : "Bir odaya katılınca çizim/oylama açılır.") + listening;
  }
  function renderPoll() {
    const root = $("activityPoll");
    root.replaceChildren();
    if (!poll) return;
    const wrapper = document.createElement("section");
    wrapper.className = "activity-poll";
    const question = document.createElement("b");
    question.textContent = poll.question;
    wrapper.append(question);
    poll.options.forEach((option, index) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "activity-choice";
      button.textContent = option + " · " + (Number(poll.counts && poll.counts[index]) || 0);
      button.disabled = poll.closed === true;
      button.setAttribute("aria-pressed", String(poll.myVote === index));
      button.onclick = () => send({ t: "activity-poll-vote", pollId: poll.id, option: index });
      wrapper.append(button);
    });
    const status = document.createElement("span");
    status.className = "activity-meta";
    status.textContent = poll.closed ? "Anket kapalı" : "Bir katılımcı bir oy kullanabilir; seçimini değiştirebilirsin.";
    wrapper.append(status);
    if (!poll.closed && (poll.creator === safeName() || ["owner", "moderator"].includes(currentRole()))) {
      const close = document.createElement("button");
      close.type = "button";
      close.textContent = "Anketi kapat";
      close.onclick = () => send({ t: "activity-poll-close", pollId: poll.id });
      wrapper.append(close);
    }
    root.append(wrapper);
  }
  function renderPlan() {
    const root = $("activityPlan");
    root.replaceChildren();
    if (!plan) return;
    const card = document.createElement("section");
    card.className = "activity-plan";
    const title = document.createElement("b");
    title.textContent = "📌 " + plan.title;
    const text = document.createElement("span");
    text.textContent = plan.text || "Oda planı duyurusu";
    const meta = document.createElement("span");
    meta.className = "activity-meta";
    meta.textContent = "Duyuran: " + plan.author + " · " + new Date(plan.createdAt).toLocaleString();
    card.append(title, text, meta);
    if (plan.author === safeName() || ["owner", "moderator"].includes(currentRole())) {
      const dismiss = document.createElement("button");
      dismiss.type = "button";
      dismiss.textContent = "Kartı kaldır";
      dismiss.onclick = () => send({ t: "activity-plan-dismiss", planId: plan.id });
      card.append(dismiss);
    }
    root.append(card);
  }
  function renderNote() {
    const root = $("activityNote");
    root.replaceChildren();
    if (!note) {
      $("activityNoteTitle").value = "";
      $("activityNoteText").value = "";
      return;
    }
    const title = document.createElement("b");
    title.textContent = note.title || "Ortak not";
    const text = document.createElement("p");
    text.textContent = note.text;
    const meta = document.createElement("span");
    meta.className = "activity-meta";
    meta.textContent = "Oluşturan: " + note.createdBy + " · Son düzenleyen: " + note.updatedBy + " · " + new Date(note.updatedAt).toLocaleString();
    root.append(title, text, meta);
    if (document.activeElement !== $("activityNoteTitle")) $("activityNoteTitle").value = note.title;
    if (document.activeElement !== $("activityNoteText")) $("activityNoteText").value = note.text;
  }
  function emitWatchState(action) {
    if (!watch || !watchVideo || watch.hostId !== (getMe() && getMe().id)) return;
    send({ t: "watch-control", state: { action, currentTime: Math.max(0, Math.min(86400, watchVideo.currentTime || 0)) } });
  }
  function applyWatchState(state) {
    if (!state || !watchVideo || watch.hostId === (getMe() && getMe().id)) return;
    applyingWatchState = true;
    if (Number.isFinite(state.currentTime) && Math.abs(watchVideo.currentTime - state.currentTime) > 1.5) {
      try { watchVideo.currentTime = state.currentTime; } catch {}
    }
    const operation = state.paused === false ? watchVideo.play() : Promise.resolve(watchVideo.pause());
    Promise.resolve(operation).catch(() => toast("Video oynatılamadı; kaynağın yayın/CORS politikası engelliyor olabilir.")).finally(() => {
      setTimeout(() => { applyingWatchState = false; }, 0);
    });
  }
  function renderWatch() {
    watchPanel.replaceChildren();
    watchVideo = null;
    if (!watch) {
      const idle = document.createElement("span");
      idle.className = "activity-meta";
      idle.textContent = roomName ? "Bir oda üyesi izinli bir video bağlantısı paylaşabilir." : "Bir odaya katıl.";
      watchPanel.append(idle);
      renderParticipants();
      return;
    }
    const isHost = watch.hostId === (getMe() && getMe().id);
    const info = document.createElement("p");
    info.className = "activity-meta";
    info.textContent = "Oynatma sahibi: " + watch.hostName + (watch.sourceHost ? " · kaynak: " + watch.sourceHost : "") + (isHost ? " (kontrol sende)" : "");
    watchPanel.append(info);
    if (!watch.consented && !isHost) {
      const ask = document.createElement("p");
      ask.className = "activity-help";
      ask.textContent = "Paylaşılan video bağlantısını açmak için onay ver. Video kontrolü oda sahibinde kalır.";
      const allow = document.createElement("button");
      allow.type = "button";
      allow.textContent = "İzlemeye katıl";
      allow.onclick = () => send({ t: "watch-consent", allow: true });
      const decline = document.createElement("button");
      decline.type = "button";
      decline.textContent = "Reddet";
      decline.onclick = () => send({ t: "watch-consent", allow: false });
      watchPanel.append(ask, allow, decline);
      renderParticipants();
      return;
    }
    const video = document.createElement("video");
    video.src = watch.url;
    video.controls = isHost;
    video.playsInline = true;
    video.preload = "metadata";
    video.setAttribute("aria-label", isHost ? "Birlikte izlenen video, kontrol sende" : "Birlikte izlenen video");
    if (isHost) {
      video.addEventListener("play", () => { if (!applyingWatchState) emitWatchState("play"); });
      video.addEventListener("pause", () => { if (!applyingWatchState) emitWatchState("pause"); });
      video.addEventListener("seeked", () => { if (!applyingWatchState) emitWatchState("seek"); });
      video.addEventListener("timeupdate", () => {
        const now = Date.now();
        if (!applyingWatchState && now - lastTimeSent >= 1500) { lastTimeSent = now; emitWatchState("time"); }
      });
    } else video.addEventListener("loadedmetadata", () => applyWatchState(watch.state));
    watchVideo = video;
    watchPanel.append(video);
    if (watch.state && !isHost) applyWatchState(watch.state);
    if (isHost) {
      const stop = document.createElement("button");
      stop.type = "button";
      stop.textContent = "İzlemeyi bitir";
      stop.onclick = () => send({ t: "watch-stop" });
      watchPanel.append(stop);
    } else {
      const revoke = document.createElement("button");
      revoke.type = "button";
      revoke.textContent = "İzlemeden ayrıl";
      revoke.onclick = () => send({ t: "watch-consent", allow: false });
      watchPanel.append(revoke);
    }
    renderParticipants();
  }
  function setRoom(nextRoom) {
    roomName = nextRoom || null;
    strokes = [];
    poll = null;
    plan = null;
    note = null;
    participants = [];
    pendingStrokes = [];
    watch = null;
    watchCount = 0;
    if (roomName) send({ t: "activity-sync" });
    renderBoard(); renderPoll(); renderPlan(); renderNote(); renderWatch(); renderParticipants();
  }
  function handle(message) {
    if (!message || message.room !== roomName) return false;
    if (message.t === "activity-sync") {
      strokes = Array.isArray(message.strokes) ? message.strokes.slice(-100) : [];
      poll = message.poll || null;
      plan = message.plan || null;
      note = message.note || null;
      participants = Array.isArray(message.participants) ? message.participants : [];
      renderBoard(); renderPoll(); renderPlan(); renderNote(); renderParticipants();
      return true;
    }
    if (message.t === "activity-presence") {
      participants = Array.isArray(message.participants) ? message.participants : [];
      renderParticipants();
      return true;
    }
    if (message.t === "activity-draw") {
      if (message.stroke && message.stroke.clientId)
        pendingStrokes = pendingStrokes.filter(stroke => stroke.clientId !== message.stroke.clientId);
      if (message.stroke) strokes.push(message.stroke);
      strokes = strokes.slice(-100);
      renderBoard();
      return true;
    }
    if (message.t === "activity-draw-clear") { strokes = []; pendingStrokes = []; renderBoard(); return true; }
    if (message.t === "activity-note") { note = message.note || null; renderNote(); return true; }
    if (message.t === "activity-plan") { plan = message.plan || null; renderPlan(); return true; }
    if (message.t === "watch-session") {
      watch = { url: message.url, hostId: message.hostId, hostName: message.hostName, consented: message.consented === true, state: message.state };
      renderWatch();
      return true;
    }
    if (message.t === "watch-control") { applyWatchState(message.state); return true; }
    if (message.t === "watch-participants") { watchCount = Number(message.count) || 0; renderParticipants(); return true; }
    if (message.t === "watch-ended") { watch = null; watchCount = 0; renderWatch(); return true; }
    return false;
  }

  formWatch.addEventListener("submit", event => {
    event.preventDefault();
    if (!getRoom()) return toast("Birlikte izlemek için önce odaya katıl.");
    send({ t: "watch-start", url: $("activityWatchUrl").value.trim() });
    $("activityWatchUrl").value = "";
  });
  $("activityPollForm").addEventListener("submit", event => {
    event.preventDefault();
    const options = $("activityPollOptions").value.split(/\r?\n/).map(option => option.trim()).filter(Boolean);
    send({ t: "activity-poll-create", question: $("activityPollQuestion").value, options });
    $("activityPollQuestion").value = "";
    $("activityPollOptions").value = "";
  });
  $("activityPlanForm").addEventListener("submit", event => {
    event.preventDefault();
    send({ t: "activity-plan", title: $("activityPlanTitle").value, text: $("activityPlanText").value });
    $("activityPlanTitle").value = "";
    $("activityPlanText").value = "";
  });
  $("activityNoteForm").addEventListener("submit", event => {
    event.preventDefault();
    send({ t: "activity-note", title: $("activityNoteTitle").value, text: $("activityNoteText").value });
  });
  $("activityDrawClear").addEventListener("click", () => send({ t: "activity-draw-clear" }));
  board.addEventListener("pointerdown", event => {
    if (!roomName) return toast("Çizim için önce bir odaya katıl.");
    const bounds = board.getBoundingClientRect();
    const point = { x: Math.max(0, Math.min(1, (event.clientX - bounds.left) / bounds.width)), y: Math.max(0, Math.min(1, (event.clientY - bounds.top) / bounds.height)) };
    activeStroke = { color: colors[0], points: [point] };
    board.setPointerCapture(event.pointerId);
  });
  board.addEventListener("pointermove", event => {
    if (!activeStroke || activeStroke.points.length >= 120) return;
    const bounds = board.getBoundingClientRect();
    activeStroke.points.push({
      x: Math.max(0, Math.min(1, (event.clientX - bounds.left) / bounds.width)),
      y: Math.max(0, Math.min(1, (event.clientY - bounds.top) / bounds.height))
    });
    renderBoard();
  });
  const finishStroke = () => {
    if (!activeStroke) return;
    if (activeStroke.points.length > 1 && roomName) {
      const pending = { ...activeStroke, clientId: Array.from(crypto.getRandomValues(new Uint8Array(8)), byte => byte.toString(16).padStart(2, "0")).join("") };
      pendingStrokes.push(pending);
      send({ t: "activity-draw", stroke: pending });
    }
    activeStroke = null;
    renderBoard();
  };
  board.addEventListener("pointerup", finishStroke);
  board.addEventListener("pointercancel", finishStroke);
  renderBoard(); renderWatch();
  return { setRoom, handle };
};
