(() => {
  "use strict";

  const canvas = document.querySelector("#game-canvas");
  const context = canvas?.getContext("2d");

  if (!canvas || !context) {
    throw new Error("Data Courier could not initialize its game canvas.");
  }

  const WIDTH = 960;
  const HEIGHT = 540;
  const keys = new Set();
  const packets = [];
  const particles = Array.from({ length: 85 }, () => ({
    x: Math.random() * WIDTH,
    y: Math.random() * HEIGHT,
    size: Math.random() * 1.8 + 0.4,
    speed: Math.random() * 22 + 10,
    alpha: Math.random() * 0.55 + 0.15,
  }));
  const player = { x: WIDTH / 2, y: HEIGHT * 0.72, radius: 13, speed: 270 };

  let state = "ready";
  let score = 0;
  let elapsed = 0;
  let spawnTimer = 0;
  let previousTime = 0;
  let animationId = 0;
  let pixelRatio = 1;

  function resizeCanvas() {
    const bounds = canvas.getBoundingClientRect();
    pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(bounds.width * pixelRatio);
    canvas.height = Math.round(bounds.height * pixelRatio);
    context.setTransform(
      (canvas.width / WIDTH),
      0,
      0,
      (canvas.height / HEIGHT),
      0,
      0,
    );
  }

  function drawBackground(delta) {
    const gradient = context.createLinearGradient(0, 0, WIDTH, HEIGHT);
    gradient.addColorStop(0, "#091522");
    gradient.addColorStop(0.52, "#0a1020");
    gradient.addColorStop(1, "#101126");
    context.fillStyle = gradient;
    context.fillRect(0, 0, WIDTH, HEIGHT);

    context.save();
    context.strokeStyle = "rgba(55, 114, 145, 0.12)";
    context.lineWidth = 1;
    const gridOffset = (elapsed * 16) % 42;
    for (let x = 0; x <= WIDTH; x += 42) {
      context.beginPath();
      context.moveTo(x, 0);
      context.lineTo(x, HEIGHT);
      context.stroke();
    }
    for (let y = -42 + gridOffset; y <= HEIGHT; y += 42) {
      context.beginPath();
      context.moveTo(0, y);
      context.lineTo(WIDTH, y);
      context.stroke();
    }

    for (const particle of particles) {
      particle.y += particle.speed * delta;
      if (particle.y > HEIGHT) {
        particle.y = 0;
        particle.x = Math.random() * WIDTH;
      }
      context.fillStyle = `rgba(94, 224, 240, ${particle.alpha})`;
      context.fillRect(particle.x, particle.y, particle.size, particle.size);
    }
    context.restore();

    context.save();
    const glow = context.createRadialGradient(WIDTH / 2, HEIGHT / 2, 20, WIDTH / 2, HEIGHT / 2, 460);
    glow.addColorStop(0, "rgba(16, 86, 116, 0.08)");
    glow.addColorStop(1, "rgba(3, 7, 16, 0.62)");
    context.fillStyle = glow;
    context.fillRect(0, 0, WIDTH, HEIGHT);
    context.restore();
  }

  function drawFrame() {
    context.strokeStyle = "rgba(44, 104, 132, 0.38)";
    context.lineWidth = 1;
    context.strokeRect(18.5, 18.5, WIDTH - 37, HEIGHT - 37);
    context.fillStyle = "#21d7e7";
    for (const [x, y, sx, sy] of [
      [18, 18, 1, 1],
      [WIDTH - 18, 18, -1, 1],
      [18, HEIGHT - 18, 1, -1],
      [WIDTH - 18, HEIGHT - 18, -1, -1],
    ]) {
      context.fillRect(x, y, 13 * sx, sy);
      context.fillRect(x, y, sx, 13 * sy);
    }
  }

  function drawShip() {
    const pulse = 0.65 + Math.sin(elapsed * 8) * 0.16;
    context.save();
    context.translate(player.x, player.y);
    context.shadowBlur = 20;
    context.shadowColor = "#21d7e7";
    context.fillStyle = `rgba(33, 215, 231, ${pulse})`;
    context.beginPath();
    context.moveTo(0, -17);
    context.lineTo(13, 12);
    context.lineTo(0, 7);
    context.lineTo(-13, 12);
    context.closePath();
    context.fill();
    context.shadowBlur = 0;
    context.fillStyle = "#e7ffff";
    context.beginPath();
    context.moveTo(0, -8);
    context.lineTo(4, 4);
    context.lineTo(-4, 4);
    context.closePath();
    context.fill();
    context.fillStyle = "rgba(255, 113, 143, 0.8)";
    context.fillRect(-3, 13, 2, 6 + Math.random() * 5);
    context.fillRect(1, 13, 2, 6 + Math.random() * 5);
    context.restore();
  }

  function drawPacket(packet) {
    context.save();
    context.translate(packet.x, packet.y);
    context.rotate(Math.PI / 4);
    context.shadowBlur = 16;
    context.shadowColor = "#a887ff";
    context.strokeStyle = "#c2aaff";
    context.lineWidth = 2;
    context.strokeRect(-8, -8, 16, 16);
    context.fillStyle = "rgba(168, 135, 255, 0.28)";
    context.fillRect(-4, -4, 8, 8);
    context.restore();
  }

  function drawHud() {
    context.save();
    context.font = "11px 'DM Mono', monospace";
    context.letterSpacing = "1px";
    context.fillStyle = "#688197";
    context.fillText("COURIER LINK", 42, 52);
    context.fillStyle = "#6cf7bd";
    context.fillText(state === "playing" ? "ACTIVE" : state === "over" ? "SIGNAL LOST" : "STANDBY", 42, 70);
    context.fillStyle = "#688197";
    context.fillText("DATA SECURED", WIDTH - 155, 52);
    context.fillStyle = "#e1caff";
    context.font = "bold 20px 'DM Mono', monospace";
    context.fillText(String(score).padStart(3, "0"), WIDTH - 155, 78);
    context.restore();
  }

  function drawOverlay(title, subtitle, action) {
    context.save();
    context.fillStyle = "rgba(4, 9, 18, 0.62)";
    context.fillRect(0, 0, WIDTH, HEIGHT);
    context.textAlign = "center";
    context.shadowBlur = 28;
    context.shadowColor = "rgba(33, 215, 231, 0.35)";
    context.fillStyle = "#e5f7ff";
    context.font = "600 48px 'Space Grotesk', sans-serif";
    context.fillText(title, WIDTH / 2, HEIGHT / 2 - 30);
    context.shadowBlur = 0;
    context.fillStyle = "#83a1b7";
    context.font = "14px 'DM Mono', monospace";
    context.fillText(subtitle, WIDTH / 2, HEIGHT / 2 + 8);
    context.fillStyle = "#21d7e7";
    context.font = "500 12px 'DM Mono', monospace";
    context.fillText(action, WIDTH / 2, HEIGHT / 2 + 53);
    context.restore();
  }

  function startGame() {
    score = 0;
    elapsed = 0;
    spawnTimer = 0;
    packets.length = 0;
    player.x = WIDTH / 2;
    player.y = HEIGHT * 0.72;
    state = "playing";
  }

  function update(delta) {
    if (state !== "playing") return;
    elapsed += delta;

    const horizontal = Number(keys.has("ArrowRight") || keys.has("d")) -
      Number(keys.has("ArrowLeft") || keys.has("a"));
    const vertical = Number(keys.has("ArrowDown") || keys.has("s")) -
      Number(keys.has("ArrowUp") || keys.has("w"));
    const length = Math.hypot(horizontal, vertical) || 1;
    player.x = Math.max(50, Math.min(WIDTH - 50, player.x + (horizontal / length) * player.speed * delta));
    player.y = Math.max(105, Math.min(HEIGHT - 55, player.y + (vertical / length) * player.speed * delta));

    spawnTimer -= delta;
    if (spawnTimer <= 0) {
      packets.push({ x: 70 + Math.random() * (WIDTH - 140), y: -15, speed: 105 + Math.random() * 55 });
      spawnTimer = Math.max(0.42, 1.1 - elapsed * 0.012);
    }

    for (let index = packets.length - 1; index >= 0; index -= 1) {
      const packet = packets[index];
      packet.y += packet.speed * delta;
      if (Math.hypot(packet.x - player.x, packet.y - player.y) < player.radius + 9) {
        score += 1;
        packets.splice(index, 1);
      } else if (packet.y > HEIGHT + 20) {
        packets.splice(index, 1);
      }
    }
  }

  function render(delta) {
    drawBackground(delta);
    drawFrame();
    drawHud();
    for (const packet of packets) drawPacket(packet);
    drawShip();

    if (state === "ready") {
      drawOverlay("DATA COURIER", "The network is waiting for its runner.", "PRESS SPACE OR ENTER TO DEPLOY");
    } else if (state === "over") {
      drawOverlay("LINK LOST", `PACKETS SECURED: ${String(score).padStart(3, "0")}`, "PRESS SPACE OR ENTER TO RETRY");
    }
  }

  function frame(timestamp) {
    const delta = Math.min((timestamp - previousTime) / 1000 || 0, 0.05);
    previousTime = timestamp;
    update(delta);
    render(delta);
    animationId = window.requestAnimationFrame(frame);
  }

  function handleKeyDown(event) {
    const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
    if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", " "].includes(key)) {
      event.preventDefault();
    }

    if ((key === " " || key === "Enter") && state !== "playing") {
      startGame();
      return;
    }
    keys.add(key);
  }

  function handleKeyUp(event) {
    const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
    keys.delete(key);
  }

  function handleVisibilityChange() {
    if (document.hidden) keys.clear();
  }

  window.addEventListener("resize", resizeCanvas);
  window.addEventListener("keydown", handleKeyDown);
  window.addEventListener("keyup", handleKeyUp);
  document.addEventListener("visibilitychange", handleVisibilityChange);
  resizeCanvas();
  animationId = window.requestAnimationFrame(frame);

  window.addEventListener("pagehide", () => {
    window.cancelAnimationFrame(animationId);
  }, { once: true });
})();
