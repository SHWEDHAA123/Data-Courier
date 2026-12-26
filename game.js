(() => {
  "use strict";

  const canvas = document.querySelector("#game-canvas");
  const context = canvas?.getContext("2d");
  const restartButton = document.querySelector("#restart-button");

  if (!canvas || !context || !restartButton) {
    throw new Error("Data Courier could not initialize its game canvas and controls.");
  }

  const WIDTH = 960;
  const HEIGHT = 540;
  const DELIVERY_SCORE = 1000;
  const TIME_SCORE_PER_SECOND = 10;
  const MAX_ENERGY_SCORE = 500;
  const keys = new Set();
  const LEVEL_ONE = {
    countdownSeconds: 60,
    energyCapacity: 100,
    energyPerWorldUnit: 0.065,
    switchEnergyCost: 8,
    startNodeIndex: 0,
    nodes: [
      { x: 120, y: 360, label: "START", isStart: true },
      { x: 330, y: 360, label: "GATE" },
      { x: 540, y: 360, label: "DATA" },
      { x: 750, y: 360, label: "RELAY" },
      { x: 830, y: 180 },
      { x: 330, y: 170 },
    ],
    links: [[0, 1], [1, 2], [2, 3], [3, 4], [1, 5]],
    packetNodeIndices: [2],
    deliveryNodeIndex: 4,
    pathCycleSeconds: 8,
    pathClosedSeconds: 2,
    dynamicRouteOffsets: new Map([["1-2", 0]]),
    obstacles: [],
    switches: [{ id: "A", nodeIndex: 5, routeKey: "1-2", openDuration: 8 }],
  };
  const LEVEL_TWO = {
    countdownSeconds: 90,
    energyCapacity: 88,
    energyPerWorldUnit: 0.045,
    switchEnergyCost: 6,
    startNodeIndex: 0,
    nodes: [
      { x: 90, y: 420, label: "START", isStart: true },
      { x: 250, y: 420, label: "NORTH" },
      { x: 410, y: 420 },
      { x: 570, y: 420, label: "CACHE A" },
      { x: 730, y: 420, label: "JUNCTION" },
      { x: 730, y: 250 },
      { x: 570, y: 250, label: "CACHE B" },
      { x: 410, y: 250, label: "UPLINK" },
      { x: 250, y: 250, label: "BYPASS" },
      { x: 90, y: 250 },
    ],
    links: [
      [0, 1], [1, 2], [2, 3], [3, 4], [4, 5],
      [5, 6], [6, 7], [7, 8], [8, 9], [7, 9],
      [1, 8], [3, 6], [4, 7],
    ],
    packetNodeIndices: [3, 6],
    deliveryNodeIndex: 9,
    pathCycleSeconds: 10,
    pathClosedSeconds: 3,
    dynamicRouteOffsets: new Map([["3-4", 1], ["5-6", 4]]),
    obstacles: [
      { routeKey: "1-8" },
      { routeKey: "3-6" },
      { routeKey: "4-7" },
      { routeKey: "7-8" },
    ],
    switches: [
      { id: "A", nodeIndex: 2, routeKey: "2-3", openDuration: 18 },
      { id: "B", nodeIndex: 5, routeKey: "7-9", openDuration: 18 },
    ],
  };
  const START_NODE = LEVEL_ONE.nodes[LEVEL_ONE.startNodeIndex];
  let currentLevel = LEVEL_ONE;
  let currentLevelNumber = 1;
  let networkNodes = LEVEL_ONE.nodes;
  let packets = LEVEL_ONE.packetNodeIndices.map((nodeIndex) => ({ nodeIndex, collected: false }));
  let deliveryNodeIndex = LEVEL_ONE.deliveryNodeIndex;
  let networkLinks = LEVEL_ONE.links;
  let pathCycleSeconds = LEVEL_ONE.pathCycleSeconds;
  let pathClosedSeconds = LEVEL_ONE.pathClosedSeconds;
  let dynamicRouteOffsets = LEVEL_ONE.dynamicRouteOffsets;
  let networkObstacles = LEVEL_ONE.obstacles;
  let switches = LEVEL_ONE.switches.map((routeSwitch) => ({
    ...routeSwitch,
    openUntil: 0,
  }));
  let energyCapacity = LEVEL_ONE.energyCapacity;
  let energyPerWorldUnit = LEVEL_ONE.energyPerWorldUnit;
  let switchEnergyCost = LEVEL_ONE.switchEnergyCost;

  function getRouteKey(firstNodeIndex, secondNodeIndex) {
    return firstNodeIndex < secondNodeIndex
      ? `${firstNodeIndex}-${secondNodeIndex}`
      : `${secondNodeIndex}-${firstNodeIndex}`;
  }

  function getRouteStatus(routeKey) {
    const routeSwitch = switches.find((item) => item.routeKey === routeKey);
    if (networkObstacles.some((obstacle) => obstacle.routeKey === routeKey)) {
      return { blocked: true, reason: "obstacle", remaining: 0 };
    }

    if (routeSwitch && routeSwitch.openUntil > pathTime) {
      return {
        blocked: false,
        reason: "switchOpen",
        remaining: routeSwitch.openUntil - pathTime,
        switchId: routeSwitch.id,
      };
    }

    const offset = dynamicRouteOffsets.get(routeKey);
    if (offset === undefined) {
      return routeSwitch
        ? {
          blocked: true,
          reason: "switch",
          remaining: 0,
          switchId: routeSwitch.id,
          switchNodeIndex: routeSwitch.nodeIndex,
        }
        : { blocked: false, reason: null, remaining: 0 };
    }

    const cyclePosition = (pathTime + offset) % pathCycleSeconds;
    if (cyclePosition < pathClosedSeconds) {
      return {
        blocked: true,
        reason: "cycle",
        remaining: pathClosedSeconds - cyclePosition,
      };
    }
    return { blocked: false, reason: null, remaining: 0 };
  }

  let nodeConnections = [];
  const particles = Array.from({ length: 85 }, () => ({
    x: Math.random() * WIDTH,
    y: Math.random() * HEIGHT,
    size: Math.random() * 1.8 + 0.4,
    speed: Math.random() * 22 + 10,
    alpha: Math.random() * 0.55 + 0.15,
  }));
  const player = {
    ...START_NODE,
    radius: 17,
    speed: 300,
    nodeIndex: networkNodes.findIndex((node) => node.isStart),
    targetNodeIndex: null,
  };
  const playerTrail = [];
  const effectParticles = [];
  let queuedDirection = null;
  let audioContext = null;
  let masterGain = null;
  let audioEnabled = true;
  let lastBlockedFeedbackTime = -Infinity;

  let state = "ready";
  let collectedPackets = 0;
  let score = 0;
  let lastLevelScore = 0;
  let energy = energyCapacity;
  let remainingTime = LEVEL_ONE.countdownSeconds;
  let deliveryTime = 0;
  let visualTime = 0;
  let pathTime = 0;
  let trailTimer = 0;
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

  function startAmbientMusic() {
    const filter = audioContext.createBiquadFilter();
    const musicGain = audioContext.createGain();
    filter.type = "lowpass";
    filter.frequency.value = 520;
    musicGain.gain.value = 0.024;
    filter.connect(musicGain);
    musicGain.connect(masterGain);

    for (const [index, frequency] of [110, 130.81, 164.81, 220].entries()) {
      const oscillator = audioContext.createOscillator();
      const voiceGain = audioContext.createGain();
      oscillator.type = index % 2 === 0 ? "sine" : "triangle";
      oscillator.frequency.value = frequency;
      voiceGain.gain.value = 0.3;
      oscillator.connect(voiceGain);
      voiceGain.connect(filter);
      oscillator.start();
    }

    const swell = audioContext.createOscillator();
    const swellGain = audioContext.createGain();
    swell.frequency.value = 0.08;
    swellGain.gain.value = 0.008;
    swell.connect(swellGain);
    swellGain.connect(musicGain.gain);
    swell.start();
  }

  function initializeAudio() {
    if (!audioEnabled) return;
    if (!audioContext) {
      if (typeof window.AudioContext !== "function") {
        console.warn("Web Audio API is unavailable; game audio is disabled.");
        audioEnabled = false;
        return;
      }

      try {
        audioContext = new window.AudioContext();
        masterGain = audioContext.createGain();
        masterGain.gain.value = 0.32;
        masterGain.connect(audioContext.destination);
        startAmbientMusic();
      } catch (error) {
        console.error("Data Courier audio initialization failed.", error);
        audioContext = null;
        masterGain = null;
        audioEnabled = false;
        return;
      }
    }

    if (audioContext.state === "suspended") {
      audioContext.resume().catch((error) => {
        console.error("Data Courier audio could not resume.", error);
      });
    }
  }

  function setAudioEnabled(enabled) {
    audioEnabled = enabled;
    if (audioEnabled) {
      initializeAudio();
      if (audioContext && masterGain) {
        masterGain.gain.setTargetAtTime(0.32, audioContext.currentTime, 0.04);
      }
    } else if (audioContext && masterGain) {
      masterGain.gain.setValueAtTime(0, audioContext.currentTime);
      if (audioContext.state === "running") {
        const contextToSuspend = audioContext;
        contextToSuspend.suspend().then(() => {
          if (audioEnabled && !document.hidden && contextToSuspend.state === "suspended") {
            return contextToSuspend.resume();
          }
        }).catch((error) => {
          console.error("Data Courier audio could not suspend.", error);
        });
      }
    }
  }

  function playTone(startFrequency, endFrequency, duration, volume, delay = 0, type = "sine") {
    if (!audioEnabled || !audioContext || !masterGain) return;

    const startsAt = audioContext.currentTime + delay;
    const oscillator = audioContext.createOscillator();
    const gain = audioContext.createGain();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(startFrequency, startsAt);
    if (endFrequency !== startFrequency) {
      oscillator.frequency.exponentialRampToValueAtTime(endFrequency, startsAt + duration);
    }
    gain.gain.setValueAtTime(0.0001, startsAt);
    gain.gain.exponentialRampToValueAtTime(volume, startsAt + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, startsAt + duration);
    oscillator.connect(gain);
    gain.connect(masterGain);
    oscillator.start(startsAt);
    oscillator.stop(startsAt + duration + 0.02);
  }

  function playSoundEffect(effect) {
    if (!audioEnabled || !audioContext) return;

    if (effect === "move") {
      playTone(420, 560, 0.07, 0.035);
    } else if (effect === "packet") {
      playTone(660, 880, 0.13, 0.07);
      playTone(990, 1320, 0.2, 0.055, 0.08);
    } else if (effect === "switch") {
      playTone(300, 520, 0.2, 0.06, 0, "triangle");
      playTone(620, 880, 0.24, 0.05, 0.07);
    } else if (effect === "blocked") {
      playTone(180, 125, 0.12, 0.045, 0, "triangle");
    } else if (effect === "delivery") {
      playTone(523.25, 523.25, 0.38, 0.055);
      playTone(659.25, 659.25, 0.42, 0.05, 0.08);
      playTone(783.99, 783.99, 0.5, 0.045, 0.16);
    }
  }

  function spawnEffectParticles(x, y, color, count) {
    for (let index = 0; index < count; index += 1) {
      if (effectParticles.length >= 48) effectParticles.shift();
      const angle = Math.random() * Math.PI * 2;
      const speed = 35 + Math.random() * 95;
      const life = 0.35 + Math.random() * 0.45;
      effectParticles.push({
        x,
        y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        life,
        maxLife: life,
        size: 1 + Math.random() * 2.2,
        color,
      });
    }
  }

  function updateEffectParticles(delta) {
    for (let index = effectParticles.length - 1; index >= 0; index -= 1) {
      const particle = effectParticles[index];
      particle.life -= delta;
      if (particle.life <= 0) {
        effectParticles.splice(index, 1);
        continue;
      }
      particle.x += particle.vx * delta;
      particle.y += particle.vy * delta;
      particle.vx *= Math.max(0, 1 - delta * 2.5);
      particle.vy *= Math.max(0, 1 - delta * 2.5);
    }
  }

  function drawEffectParticles() {
    context.save();
    for (const particle of effectParticles) {
      const opacity = particle.life / particle.maxLife;
      context.globalAlpha = opacity;
      context.fillStyle = particle.color;
      context.shadowBlur = 9 * opacity;
      context.shadowColor = particle.color;
      context.beginPath();
      context.arc(particle.x, particle.y, particle.size * opacity, 0, Math.PI * 2);
      context.fill();
    }
    context.restore();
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
    const gridOffset = (visualTime * 16) % 42;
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

  function drawNetwork() {
    context.save();
    for (let index = 0; index < networkLinks.length; index += 1) {
      const [fromIndex, toIndex] = networkLinks[index];
      const linkStart = networkNodes[fromIndex];
      const linkEnd = networkNodes[toIndex];
      const routeKey = getRouteKey(fromIndex, toIndex);
      const isActive = player.targetNodeIndex !== null && (
        fromIndex === player.nodeIndex && toIndex === player.targetNodeIndex ||
        toIndex === player.nodeIndex && fromIndex === player.targetNodeIndex
      );
      const routeStatus = getRouteStatus(routeKey);
      const isTemporarilyBlocked = routeStatus.blocked && !isActive;
      const isObstacle = routeStatus.reason === "obstacle";
      const isAvailable = player.targetNodeIndex === null &&
        !routeStatus.blocked &&
        (fromIndex === player.nodeIndex || toIndex === player.nodeIndex);
      const color = isActive
        ? "108, 247, 189"
        : isObstacle
          ? "255, 113, 143"
        : isTemporarilyBlocked
          ? "242, 174, 114"
        : isAvailable
          ? "33, 215, 231"
          : "63, 91, 112";
      const opacity = isActive || isTemporarilyBlocked
        ? 0.92
        : isAvailable
          ? 0.72
          : 0.2;

      if (isActive || isAvailable || isTemporarilyBlocked) {
        context.strokeStyle = `rgba(${color}, ${isActive || isTemporarilyBlocked ? 0.14 : 0.1})`;
        context.lineWidth = isActive ? 9 : isTemporarilyBlocked ? 5 : 6;
        context.beginPath();
        context.moveTo(linkStart.x, linkStart.y);
        context.lineTo(linkEnd.x, linkEnd.y);
        context.stroke();
      }

      context.strokeStyle = `rgba(${color}, ${opacity})`;
      context.lineWidth = isActive ? 2.5 : isTemporarilyBlocked ? 1.7 : isAvailable ? 1.8 : 1;
      context.setLineDash(isTemporarilyBlocked ? [5, 5] : []);
      context.beginPath();
      context.moveTo(linkStart.x, linkStart.y);
      context.lineTo(linkEnd.x, linkEnd.y);
      context.stroke();
      context.setLineDash([]);

      if (
        isTemporarilyBlocked &&
        player.targetNodeIndex === null &&
        (fromIndex === player.nodeIndex || toIndex === player.nodeIndex)
      ) {
        context.fillStyle = isObstacle ? "#ff718f" : "#f2ae72";
        context.font = "8px 'DM Mono', monospace";
        context.textAlign = "center";
        context.fillText(
          routeStatus.reason === "switch"
            ? `SWITCH ${routeStatus.switchId}`
            : isObstacle
              ? "OBSTACLE"
              : `WAIT ${Math.ceil(routeStatus.remaining)}s`,
          (linkStart.x + linkEnd.x) / 2,
          (linkStart.y + linkEnd.y) / 2 - 7,
        );
        context.textAlign = "start";
      }

      if (isTemporarilyBlocked && (routeStatus.reason === "switch" || isObstacle)) {
        drawFirewallBarrier(linkStart, linkEnd, isObstacle ? "#ff718f" : "#f2ae72");
      }

      if (isActive) {
        const from = networkNodes[player.nodeIndex];
        const to = networkNodes[player.targetNodeIndex];
        const progress = (visualTime * 0.8) % 1;
        const pulseX = from.x + (to.x - from.x) * progress;
        const pulseY = from.y + (to.y - from.y) * progress;
        context.fillStyle = "#eafff6";
        context.shadowBlur = 13;
        context.shadowColor = "#6cf7bd";
        context.beginPath();
        context.arc(pulseX, pulseY, 2.5, 0, Math.PI * 2);
        context.fill();
        context.shadowBlur = 0;
      }
    }

    for (let index = 0; index < networkNodes.length; index += 1) {
      const node = networkNodes[index];
      const pulse = (Math.sin(visualTime * 2.2 + index * 0.9) + 1) / 2;
      const isCurrent = index === player.nodeIndex;
      const isTarget = index === player.targetNodeIndex;
      const connection = player.targetNodeIndex === null
        ? nodeConnections[player.nodeIndex].find((edge) => edge.nodeIndex === index)
        : null;
      const routeStatus = connection ? getRouteStatus(connection.routeKey) : null;
      const isBlocked = routeStatus && routeStatus.blocked;
      const isAvailable = Boolean(connection) && !isBlocked;
      const color = isCurrent || isTarget
        ? "#6cf7bd"
        : isBlocked
          ? "#f2ae72"
        : isAvailable
          ? "#21d7e7"
          : node.isStart || index % 3 === 0
            ? "#a887ff"
            : "#21d7e7";
      const nodeSize = isCurrent || isTarget || isBlocked ? 9 : isAvailable ? 7 : 5 + pulse * 2;
      const nodeOpacity = isCurrent || isTarget
        ? 0.68
        : isBlocked
          ? 0.56
          : isAvailable
            ? 0.42
            : 0.18 + pulse * 0.2;
      context.strokeStyle = `rgba(111, 200, 220, ${nodeOpacity})`;
      context.beginPath();
      context.arc(node.x, node.y, nodeSize + pulse * 2, 0, Math.PI * 2);
      context.stroke();
      context.fillStyle = color;
      context.shadowBlur = (isCurrent || isTarget ? 18 : isBlocked ? 15 : isAvailable ? 13 : 7) + pulse * 4;
      context.shadowColor = color;
      context.beginPath();
      context.arc(node.x, node.y, isCurrent || isTarget ? 3 : 2.1, 0, Math.PI * 2);
      context.fill();
      context.shadowBlur = 0;

      if (node.label) {
        context.fillStyle = isCurrent || isTarget
          ? "rgba(190, 255, 227, 0.9)"
          : "rgba(132, 167, 190, 0.55)";
        context.font = "8px 'DM Mono', monospace";
        const labelX = node.label === "DATA" ? node.x - 16 : node.x + 10;
        const labelY = node.label === "DATA" ? node.y - 20 : node.y - 7;
        context.fillText(node.label, labelX, labelY);
      }
    }
    context.restore();
  }

  function drawFirewallBarrier(start, end, color = "#f2ae72") {
    const midpointX = (start.x + end.x) / 2;
    const midpointY = (start.y + end.y) / 2;
    const angle = Math.atan2(end.y - start.y, end.x - start.x) + Math.PI / 2;

    context.save();
    context.translate(midpointX, midpointY);
    context.rotate(angle);
    context.fillStyle = color;
    context.shadowBlur = 12;
    context.shadowColor = color;
    context.fillRect(-10, -2, 20, 4);
    context.fillRect(-8, -5, 3, 10);
    context.fillRect(5, -5, 3, 10);
    context.restore();
  }

  function drawSwitches() {
    for (const routeSwitch of switches) {
      const node = networkNodes[routeSwitch.nodeIndex];
      const remaining = Math.max(0, routeSwitch.openUntil - pathTime);
      const isActive = remaining > 0;
      const color = isActive ? "#6cf7bd" : "#f2ae72";

      context.save();
      context.translate(node.x, node.y);
      context.strokeStyle = color;
      context.fillStyle = "rgba(8, 18, 29, 0.96)";
      context.lineWidth = 1.5;
      context.shadowBlur = 12;
      context.shadowColor = color;
      context.beginPath();
      context.arc(0, 0, 12, 0, Math.PI * 2);
      context.fill();
      context.stroke();
      context.shadowBlur = 0;

      context.fillStyle = color;
      context.fillRect(-6, -2, 12, 4);
      context.beginPath();
      context.arc(isActive ? 4 : -4, 0, 3, 0, Math.PI * 2);
      context.fill();

      context.textAlign = "center";
      context.font = "8px 'DM Mono', monospace";
      context.fillStyle = color;
      context.fillText(`SW-${routeSwitch.id}`, 0, 23);
      context.fillStyle = "#9bb0c2";
      context.fillText(
        isActive ? `OPEN ${Math.ceil(remaining)}s` : "TOUCH",
        0,
        32,
      );
      context.restore();
    }
  }

  function drawInterface() {
    context.save();
    context.font = "8px 'DM Mono', monospace";
    context.letterSpacing = "1px";
    context.fillStyle = "rgba(117, 153, 177, 0.6)";
    context.fillText("ROUTE KEY", 43, HEIGHT - 39);

    context.lineWidth = 2;
    context.strokeStyle = "#6cf7bd";
    context.beginPath();
    context.moveTo(105, HEIGHT - 42);
    context.lineTo(123, HEIGHT - 42);
    context.stroke();
    context.fillStyle = "rgba(190, 255, 227, 0.78)";
    context.fillText("ACTIVE", 129, HEIGHT - 39);

    context.strokeStyle = "#21d7e7";
    context.beginPath();
    context.moveTo(184, HEIGHT - 42);
    context.lineTo(202, HEIGHT - 42);
    context.stroke();
    context.fillStyle = "rgba(151, 221, 231, 0.72)";
    context.fillText("OPEN", 208, HEIGHT - 39);

    context.strokeStyle = "rgba(92, 123, 145, 0.48)";
    context.beginPath();
    context.moveTo(252, HEIGHT - 42);
    context.lineTo(270, HEIGHT - 42);
    context.stroke();
    context.fillStyle = "rgba(117, 153, 177, 0.55)";
    context.fillText("INACTIVE", 276, HEIGHT - 39);

    context.strokeStyle = "#f2ae72";
    context.setLineDash([3, 3]);
    context.beginPath();
    context.moveTo(348, HEIGHT - 42);
    context.lineTo(366, HEIGHT - 42);
    context.stroke();
    context.setLineDash([]);
    context.fillStyle = "rgba(242, 174, 114, 0.82)";
    context.fillText("BLOCKED", 372, HEIGHT - 39);

    const bars = 12;
    for (let index = 0; index < bars; index += 1) {
      const active = ((index * 7 + Math.floor(visualTime * 3)) % bars) < 7;
      const height = 3 + (index % 4) * 2;
      context.fillStyle = active ? "rgba(33, 215, 231, 0.58)" : "rgba(74, 109, 127, 0.24)";
      context.fillRect(WIDTH - 42 - index * 7, HEIGHT - 38 - height, 3, height);
    }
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

  function drawPlayerTrail() {
    context.save();
    for (const echo of playerTrail) {
      const alpha = echo.life / 0.28;
      context.fillStyle = `rgba(33, 215, 231, ${alpha * 0.42})`;
      context.shadowBlur = 10 * alpha;
      context.shadowColor = "#21d7e7";
      context.beginPath();
      context.arc(echo.x, echo.y, 2 + alpha * 2, 0, Math.PI * 2);
      context.fill();
    }
    context.restore();
  }

  function drawPlayerPacket() {
    const pulse = 0.72 + Math.sin(visualTime * 5) * 0.16;
    const bob = Math.sin(visualTime * 2.7) * 1.5;
    context.save();
    context.translate(player.x, player.y + bob);
    context.rotate(Math.sin(visualTime * 1.5) * 0.035);
    context.shadowBlur = 23;
    context.shadowColor = "#21d7e7";
    context.fillStyle = `rgba(8, 30, 43, ${pulse})`;
    context.beginPath();
    context.moveTo(-10, -17);
    context.lineTo(10, -17);
    context.lineTo(17, -10);
    context.lineTo(17, 10);
    context.lineTo(10, 17);
    context.lineTo(-10, 17);
    context.lineTo(-17, 10);
    context.lineTo(-17, -10);
    context.closePath();
    context.fill();

    context.shadowBlur = 0;
    context.strokeStyle = `rgba(108, 247, 189, ${pulse})`;
    context.lineWidth = 1.5;
    context.stroke();

    const coreGradient = context.createLinearGradient(-9, -9, 9, 9);
    coreGradient.addColorStop(0, "rgba(33, 215, 231, 0.84)");
    coreGradient.addColorStop(1, "rgba(108, 247, 189, 0.38)");
    context.fillStyle = coreGradient;
    context.beginPath();
    context.moveTo(0, -10);
    context.lineTo(10, 0);
    context.lineTo(0, 10);
    context.lineTo(-10, 0);
    context.closePath();
    context.fill();

    context.strokeStyle = "rgba(230, 255, 255, 0.95)";
    context.lineWidth = 1;
    context.beginPath();
    context.moveTo(-4, -1);
    context.lineTo(-1, -4);
    context.lineTo(4, -4);
    context.moveTo(-4, 2);
    context.lineTo(-1, 5);
    context.lineTo(4, 5);
    context.stroke();

    context.fillStyle = "#e8ffff";
    context.shadowBlur = 10;
    context.shadowColor = "#6cf7bd";
    context.beginPath();
    context.arc(0, 0, 1.8 + (pulse - 0.72) * 3, 0, Math.PI * 2);
    context.fill();

    context.shadowBlur = 0;
    context.strokeStyle = "rgba(108, 247, 189, 0.68)";
    context.lineWidth = 1;
    for (const side of [-1, 1]) {
      context.beginPath();
      context.moveTo(side * 13, -5);
      context.lineTo(side * 20, -5);
      context.moveTo(side * 13, 5);
      context.lineTo(side * 20, 5);
      context.stroke();
    }
    context.restore();
  }

  function drawPacket(packet) {
    const node = networkNodes[packet.nodeIndex];
    const bob = Math.sin(visualTime * 2.8 + packet.nodeIndex) * 2;
    const pulse = (Math.sin(visualTime * 3.2 + packet.nodeIndex) + 1) / 2;
    context.save();
    context.translate(node.x, node.y + bob);
    context.strokeStyle = `rgba(194, 170, 255, ${0.34 + pulse * 0.26})`;
    context.lineWidth = 1;
    context.beginPath();
    context.arc(0, 0, 13 + pulse * 2, 0, Math.PI * 2);
    context.stroke();

    context.rotate(Math.PI / 4);
    context.shadowBlur = 19;
    context.shadowColor = "#a887ff";
    context.fillStyle = "rgba(35, 25, 67, 0.88)";
    context.fillRect(-8, -8, 16, 16);
    context.strokeStyle = "#c2aaff";
    context.lineWidth = 1.8;
    context.strokeRect(-8, -8, 16, 16);
    context.fillStyle = "rgba(168, 135, 255, 0.28)";
    context.fillRect(-4, -4, 8, 8);
    context.shadowBlur = 0;
    context.fillStyle = "#f3edff";
    context.fillRect(-1, -3, 2, 6);
    context.fillRect(-3, -1, 6, 2);
    context.restore();
  }

  function drawTerminal() {
    const node = networkNodes[deliveryNodeIndex];
    const unlocked = collectedPackets === packets.length;
    const color = unlocked ? "#6cf7bd" : "#f2ae72";
    const pulse = (Math.sin(visualTime * 3) + 1) / 2;

    context.save();
    context.translate(node.x, node.y);
    context.strokeStyle = unlocked
      ? `rgba(108, 247, 189, ${0.24 + pulse * 0.32})`
      : `rgba(242, 174, 114, ${0.2 + pulse * 0.22})`;
    context.lineWidth = 1;
    context.beginPath();
    context.arc(0, 0, 22 + pulse * 2, 0, Math.PI * 2);
    context.stroke();

    context.rotate(visualTime * (unlocked ? 0.22 : 0.1));
    context.setLineDash([3, 5]);
    context.strokeStyle = color;
    context.globalAlpha = 0.42 + pulse * 0.28;
    context.beginPath();
    context.arc(0, 0, 18, 0, Math.PI * 2);
    context.stroke();
    context.setLineDash([]);
    context.globalAlpha = 1;
    context.rotate(-visualTime * (unlocked ? 0.22 : 0.1));

    context.shadowBlur = 15;
    context.shadowColor = color;
    context.fillStyle = "rgba(8, 18, 29, 0.96)";
    context.strokeStyle = color;
    context.lineWidth = 1.5;
    context.fillRect(-12, -12, 24, 24);
    context.strokeRect(-12, -12, 24, 24);
    context.shadowBlur = 0;

    context.fillStyle = color;
    context.fillRect(-6, -6, 12, 2);
    context.fillRect(-6, -1, 8, 2);
    context.fillRect(-6, 4, 12, 2);
    context.fillStyle = "#dceaf5";
    context.font = "8px 'DM Mono', monospace";
    context.textAlign = "center";
    context.fillText("DELIVERY", 0, -27);
    context.fillText(unlocked ? "READY" : "LOCKED", 0, 34);
    context.restore();
  }

  function drawHudCard(x, label, value, detail, accent, progress = null) {
    const y = 24;
    const width = 142;
    const height = 68;
    const contentX = x + 12;

    context.save();
    context.fillStyle = "rgba(5, 14, 25, 0.92)";
    context.fillRect(x, y, width, height);
    context.strokeStyle = "rgba(78, 118, 143, 0.52)";
    context.lineWidth = 1;
    context.strokeRect(x + 0.5, y + 0.5, width - 1, height - 1);
    context.fillStyle = accent;
    context.fillRect(x, y, 2, height);

    context.textAlign = "left";
    context.letterSpacing = "1px";
    context.font = "8px 'DM Mono', monospace";
    context.fillStyle = "#91a9bc";
    context.fillText(label, contentX, y + 15);
    context.letterSpacing = "0";
    context.font = "bold 17px 'DM Mono', monospace";
    context.fillStyle = "#e5f7ff";
    context.fillText(value, contentX, y + 36);
    context.font = "8px 'DM Mono', monospace";
    context.fillStyle = "#7892a7";
    context.fillText(detail, contentX, y + 51);

    if (progress !== null) {
      const barX = contentX;
      const barY = y + 58;
      const barWidth = width - 24;
      context.fillStyle = "rgba(87, 118, 139, 0.26)";
      context.fillRect(barX, barY, barWidth, 4);
      context.fillStyle = accent;
      context.fillRect(barX, barY, barWidth * Math.max(0, Math.min(progress, 1)), 4);
    }
    context.restore();
  }

  function drawHud() {
    const margin = 34;
    const gap = 8;
    const cardWidth = 142;
    const energyRatio = energy / energyCapacity;
    const timerRatio = remainingTime / currentLevel.countdownSeconds;
    const timeColor = remainingTime <= 10
      ? "#ff718f"
      : remainingTime <= 30
        ? "#f2ae72"
        : "#6cf7bd";
    const energyColor = energyRatio > 0.5
      ? "#6cf7bd"
      : energyRatio > 0.2
        ? "#f2ae72"
        : "#ff718f";
    const deliveryReady = collectedPackets === packets.length;
    const deliveryProgress = state === "delivered"
      ? 1
      : (collectedPackets / packets.length) * 0.85;
    const cards = [
      [
        "LEVEL",
        `LEVEL 0${currentLevelNumber}`,
        currentLevelNumber === 1 ? "TRAINING / 8 SEC CYCLE" : "SPLIT SIGNAL / 10 SEC",
        "#21d7e7",
        null,
      ],
      ["TOTAL SCORE", score.toLocaleString("en-US"), "CAMPAIGN POINTS", "#a887ff", null],
      ["TIME REMAINING", formatCountdown(remainingTime), "COUNTDOWN", timeColor, timerRatio],
      [
        "ENERGY REMAINING",
        `${Math.ceil(energy)} / ${energyCapacity}`,
        "RESERVE",
        energyColor,
        energyRatio,
      ],
      [
        "PACKETS COLLECTED",
        `${collectedPackets} / ${packets.length}`,
        "DATA MANIFEST",
        collectedPackets === packets.length ? "#6cf7bd" : "#c2aaff",
        collectedPackets / packets.length,
      ],
      [
        "DELIVERY PROGRESS",
        state === "delivered" ? "SENT" : deliveryReady ? "READY" : "LOCKED",
        state === "delivered" ? "LEVEL COMPLETE" : deliveryReady ? "REACH TERMINAL" : "SECURE ALL PACKETS",
        state === "delivered" ? "#6cf7bd" : deliveryReady ? "#21d7e7" : "#f2ae72",
        deliveryProgress,
      ],
    ];

    cards.forEach((card, index) => {
      const x = margin + index * (cardWidth + gap);
      drawHudCard(x, card[0], card[1], card[2], card[3], card[4]);
    });
  }

  function formatCountdown(secondsRemaining) {
    const totalSeconds = Math.max(0, Math.ceil(secondsRemaining));
    const minutes = String(Math.floor(totalSeconds / 60)).padStart(2, "0");
    const seconds = String(totalSeconds % 60).padStart(2, "0");
    return `${minutes}:${seconds}`;
  }

  function drawLevelIntro() {
    context.save();
    context.fillStyle = "rgba(3, 8, 17, 0.78)";
    context.fillRect(0, 0, WIDTH, HEIGHT);
    context.fillStyle = "rgba(8, 18, 30, 0.96)";
    context.fillRect(130, 96, 700, 348);
    context.strokeStyle = "rgba(33, 215, 231, 0.72)";
    context.lineWidth = 1;
    context.strokeRect(130.5, 96.5, 699, 347);
    context.fillStyle = "#21d7e7";
    context.fillRect(130, 96, 44, 2);

    context.textAlign = "center";
    context.fillStyle = "#6cf7bd";
    context.font = "10px 'DM Mono', monospace";
    context.letterSpacing = "2px";
    context.fillText("G0452  /  COURIER TRAINING", WIDTH / 2, 139);
    context.fillStyle = "#e5f7ff";
    context.font = "600 34px 'Space Grotesk', sans-serif";
    context.letterSpacing = "0";
    context.fillText(
      currentLevelNumber === 1 ? "LEVEL 01: FIRST DELIVERY" : "LEVEL 02: SPLIT SIGNAL",
      WIDTH / 2,
      190,
    );

    context.textAlign = "left";
    context.fillStyle = "#b8cbd9";
    context.font = "12px 'DM Mono', monospace";
    const instructions = currentLevelNumber === 1
      ? [
        "01  FOLLOW THE CONNECTED ROUTE TO THE DATA NODE",
        "02  ARRIVE ON THE GLOWING PACKET TO COLLECT IT",
        "03  TOUCH SWITCH A TO OPEN THE GATED PATH",
        "04  REACH THE TERMINAL TO COMPLETE DELIVERY",
      ]
      : [
        "01  COLLECT BOTH CACHES BEFORE REACHING THE TERMINAL",
        "02  TOUCH SWITCH A TO OPEN THE ROUTE TO CACHE A",
        "03  SWITCH B OPENS THE FINAL GATE NEAR THE UPLINK",
        "04  RED FIREWALLS BLOCK SHORTCUTS; WAIT OUT CYCLE GATES",
      ];
    instructions.forEach((instruction, index) => {
      context.fillText(instruction, 205, 235 + index * 32);
    });

    context.textAlign = "center";
    context.fillStyle = "#f2ae72";
    context.font = "10px 'DM Mono', monospace";
    context.fillText(
      currentLevelNumber === 1
        ? "AMBER PATHS ARE CLOSED. SWITCH A OPENS THE GATE FOR 8 SEC."
        : "CYCLE GATES CLOSE FOR 3 OF EVERY 10 SECONDS.",
      WIDTH / 2,
      350,
    );
    context.fillStyle = "#ffcf9f";
    context.fillText(
      `${energyCapacity} ENERGY. MOVEMENT DRAINS IT; EACH SWITCH COSTS ${switchEnergyCost}.`,
      WIDTH / 2,
      366,
    );
    context.fillStyle = "#ffcf9f";
    context.fillText(
      `TIME LIMIT: ${currentLevel.countdownSeconds} SECONDS. DELIVER BEFORE IT EXPIRES.`,
      WIDTH / 2,
      382,
    );
    context.fillStyle = "#b8cbd9";
    context.fillText(
      "SCORE: +1,000 DELIVERY, +10/SEC LEFT, UP TO +500 FOR ENERGY.",
      WIDTH / 2,
      398,
    );
    context.fillStyle = "#7892a7";
    context.fillText("MOVE WITH ARROWS OR WASD", WIDTH / 2, 414);
    context.fillStyle = "#21d7e7";
    context.font = "500 12px 'DM Mono', monospace";
    context.fillText(
      currentLevelNumber === 1
        ? "PRESS SPACE OR ENTER TO BEGIN"
        : "PLAN THE ROUTE. PRESS SPACE OR ENTER TO DEPLOY",
      WIDTH / 2,
      431,
    );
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

  function drawDeliveryConfirmation() {
    const age = Math.max(0, visualTime - deliveryTime);
    const reveal = Math.min(age / 0.5, 1);
    const pulse = 0.94 + Math.sin(age * 4) * 0.04;

    context.save();
    context.fillStyle = "rgba(3, 8, 17, 0.82)";
    context.fillRect(0, 0, WIDTH, HEIGHT);

    context.fillStyle = "rgba(7, 18, 30, 0.98)";
    context.fillRect(130, 86, 700, 368);
    context.strokeStyle = "rgba(108, 247, 189, 0.72)";
    context.lineWidth = 1;
    context.strokeRect(130.5, 86.5, 699, 367);
    context.fillStyle = "#6cf7bd";
    context.fillRect(130, 86, 46, 2);

    context.textAlign = "center";
    context.fillStyle = "#6cf7bd";
    context.font = "9px 'DM Mono', monospace";
    context.letterSpacing = "2px";
    context.fillText("SECURE UPLINK / TRANSMISSION ACCEPTED", WIDTH / 2, 124);

    context.translate(WIDTH / 2, HEIGHT / 2 - 85);
    context.scale(0.72 + reveal * 0.28, 0.72 + reveal * 0.28);
    context.globalAlpha = reveal;
    context.strokeStyle = `rgba(108, 247, 189, ${0.48 + pulse * 0.32})`;
    context.lineWidth = 1.5;
    context.beginPath();
    context.arc(0, 0, 34 + Math.sin(age * 3) * 2, 0, Math.PI * 2);
    context.stroke();
    context.save();
    context.rotate(age * 0.5);
    context.setLineDash([4, 7]);
    context.beginPath();
    context.arc(0, 0, 43, 0, Math.PI * 2);
    context.stroke();
    context.restore();

    context.strokeStyle = "#b8ffdc";
    context.lineWidth = 4;
    context.lineCap = "round";
    context.lineJoin = "round";
    context.beginPath();
    context.moveTo(-14, 0);
    context.lineTo(-4, 10);
    context.lineTo(16, -13);
    context.stroke();

    context.globalAlpha = reveal;
    context.textAlign = "center";
    context.letterSpacing = "0";
    context.fillStyle = "#e5f7ff";
    context.font = "600 32px 'Space Grotesk', sans-serif";
    context.fillText("DELIVERY CONFIRMED", 0, 100);
    context.fillStyle = "#83a1b7";
    context.font = "12px 'DM Mono', monospace";
    context.fillText(
      currentLevelNumber === 1
        ? `LEVEL 01 COMPLETE  /  ${collectedPackets} OF ${packets.length} PACKETS DELIVERED`
        : "CAMPAIGN COMPLETE  /  ALL PACKETS DELIVERED",
      0,
      129,
    );
    context.fillStyle = "#c2aaff";
    context.font = "11px 'DM Mono', monospace";
    context.fillText(
      `LEVEL SCORE +${lastLevelScore.toLocaleString("en-US")}  /  CAMPAIGN TOTAL ${score.toLocaleString("en-US")}`,
      0,
      157,
    );
    context.fillStyle = "#83a1b7";
    context.fillText(
      `TIME ${formatCountdown(remainingTime)}  /  ENERGY ${Math.ceil(energy)} OF ${energyCapacity}`,
      0,
      181,
    );
    context.fillStyle = "#6cf7bd";
    context.font = "500 12px 'DM Mono', monospace";
    context.fillText(
      currentLevelNumber === 1
        ? "SPACE OR ENTER  /  CONTINUE TO LEVEL 02"
        : "SPACE OR ENTER  /  START A NEW CAMPAIGN",
      0,
      211,
    );
    context.restore();
  }

  function drawFailureScreen() {
    const failedByTime = state === "timedOut";
    const title = failedByTime ? "TIME EXPIRED" : "ENERGY DEPLETED";
    const explanation = failedByTime
      ? "The countdown reached zero before delivery."
      : "Energy reserves ran out before delivery.";

    context.save();
    context.fillStyle = "rgba(3, 8, 17, 0.84)";
    context.fillRect(0, 0, WIDTH, HEIGHT);
    context.fillStyle = "rgba(13, 17, 29, 0.98)";
    context.fillRect(150, 104, 660, 332);
    context.strokeStyle = "rgba(255, 113, 143, 0.75)";
    context.lineWidth = 1;
    context.strokeRect(150.5, 104.5, 659, 331);
    context.fillStyle = "#ff718f";
    context.fillRect(150, 104, 46, 2);

    context.textAlign = "center";
    context.fillStyle = "#ff718f";
    context.font = "9px 'DM Mono', monospace";
    context.letterSpacing = "2px";
    context.fillText(`COURIER RUN FAILED  /  LEVEL 0${currentLevelNumber}`, WIDTH / 2, 147);
    context.letterSpacing = "0";
    context.fillStyle = "#fff0f3";
    context.font = "600 40px 'Space Grotesk', sans-serif";
    context.fillText(title, WIDTH / 2, 220);
    context.fillStyle = "#b8cbd9";
    context.font = "13px 'DM Mono', monospace";
    context.fillText(explanation, WIDTH / 2, 256);
    context.fillStyle = "#e5f7ff";
    context.font = "11px 'DM Mono', monospace";
    context.fillText(
      `PACKETS SECURED  ${collectedPackets} / ${packets.length}`,
      WIDTH / 2,
      295,
    );
    context.fillStyle = "#83a1b7";
    context.fillText(
      `TIME ${formatCountdown(remainingTime)}  /  ENERGY ${Math.ceil(energy)} OF ${energyCapacity}`,
      WIDTH / 2,
      321,
    );
    context.fillText(`CAMPAIGN SCORE  ${score.toLocaleString("en-US")}`, WIDTH / 2, 346);
    context.fillStyle = "#ffcfda";
    context.font = "500 12px 'DM Mono', monospace";
    context.fillText(
      `SPACE OR ENTER  /  RETRY LEVEL 0${currentLevelNumber}`,
      WIDTH / 2,
      397,
    );
    context.restore();
  }

  function resetLevelState() {
    collectedPackets = 0;
    energy = energyCapacity;
    remainingTime = currentLevel.countdownSeconds;
    deliveryTime = 0;
    pathTime = 0;
    for (const packet of packets) packet.collected = false;
    for (const routeSwitch of switches) routeSwitch.openUntil = 0;
    const startNode = networkNodes[currentLevel.startNodeIndex];
    player.x = startNode.x;
    player.y = startNode.y;
    player.nodeIndex = currentLevel.startNodeIndex;
    player.targetNodeIndex = null;
    playerTrail.length = 0;
    effectParticles.length = 0;
    trailTimer = 0;
    queuedDirection = null;
  }

  function configureLevel(levelNumber) {
    currentLevelNumber = levelNumber;
    currentLevel = levelNumber === 1 ? LEVEL_ONE : LEVEL_TWO;
    networkNodes = currentLevel.nodes;
    packets = currentLevel.packetNodeIndices.map((nodeIndex) => ({
      nodeIndex,
      collected: false,
    }));
    deliveryNodeIndex = currentLevel.deliveryNodeIndex;
    networkLinks = currentLevel.links;
    pathCycleSeconds = currentLevel.pathCycleSeconds;
    pathClosedSeconds = currentLevel.pathClosedSeconds;
    dynamicRouteOffsets = currentLevel.dynamicRouteOffsets;
    networkObstacles = currentLevel.obstacles;
    switches = currentLevel.switches.map((routeSwitch) => ({
      ...routeSwitch,
      openUntil: 0,
    }));
    energyCapacity = currentLevel.energyCapacity;
    energyPerWorldUnit = currentLevel.energyPerWorldUnit;
    switchEnergyCost = currentLevel.switchEnergyCost;
    nodeConnections = networkNodes.map(() => []);
    for (const [fromIndex, toIndex] of networkLinks) {
      const routeKey = getRouteKey(fromIndex, toIndex);
      nodeConnections[fromIndex].push({ nodeIndex: toIndex, routeKey });
      nodeConnections[toIndex].push({ nodeIndex: fromIndex, routeKey });
    }
    resetLevelState();
    state = "ready";
  }

  function startGame() {
    resetLevelState();
    lastLevelScore = 0;
    state = "playing";
    initializeAudio();
  }

  function restartCurrentLevel() {
    if (state === "delivered") {
      score = Math.max(0, score - lastLevelScore);
    }
    keys.clear();
    startGame();
    canvas.focus();
  }

  function calculateDeliveryScore() {
    const timeBonus = Math.floor(remainingTime) * TIME_SCORE_PER_SECOND;
    const energyBonus = Math.round((energy / energyCapacity) * MAX_ENERGY_SCORE);
    return DELIVERY_SCORE + timeBonus + energyBonus;
  }

  function getHeldDirection() {
    const horizontal = Number(keys.has("ArrowRight") || keys.has("d")) -
      Number(keys.has("ArrowLeft") || keys.has("a"));
    const vertical = Number(keys.has("ArrowDown") || keys.has("s")) -
      Number(keys.has("ArrowUp") || keys.has("w"));
    const length = Math.hypot(horizontal, vertical);
    return length === 0 ? null : { x: horizontal / length, y: vertical / length };
  }

  function getNextNode(direction) {
    let bestNodeIndex = null;
    let bestAlignment = 0.25;
    let bestBlockedConnection = null;
    let bestBlockedAlignment = 0.25;
    for (const connection of nodeConnections[player.nodeIndex]) {
      const candidate = networkNodes[connection.nodeIndex];
      if (
        candidate.x < player.radius ||
        candidate.x > WIDTH - player.radius ||
        candidate.y < player.radius ||
        candidate.y > HEIGHT - player.radius
      ) {
        continue;
      }
      const dx = candidate.x - player.x;
      const dy = candidate.y - player.y;
      const alignment = (dx * direction.x + dy * direction.y) / Math.hypot(dx, dy);
      if (getRouteStatus(connection.routeKey).blocked) {
        if (alignment > bestBlockedAlignment) {
          bestBlockedAlignment = alignment;
          bestBlockedConnection = { candidate, routeKey: connection.routeKey };
        }
        continue;
      }
      if (alignment > bestAlignment) {
        bestAlignment = alignment;
        bestNodeIndex = connection.nodeIndex;
      }
    }
    if (bestBlockedConnection && bestBlockedAlignment > bestAlignment) {
      if (visualTime - lastBlockedFeedbackTime >= 0.35) {
        const status = getRouteStatus(bestBlockedConnection.routeKey);
        const node = bestBlockedConnection.candidate;
        const color = status.reason === "obstacle" ? "#ff718f" : "#f2ae72";
        spawnEffectParticles((player.x + node.x) / 2, (player.y + node.y) / 2, color, 6);
        playSoundEffect("blocked");
        lastBlockedFeedbackTime = visualTime;
      }
      return null;
    }
    return bestNodeIndex;
  }

  function resolveNodeCollision(nodeIndex) {
    for (const routeSwitch of switches) {
      if (routeSwitch.nodeIndex === nodeIndex) {
        if (energy < switchEnergyCost) {
          energy = 0;
          state = "depleted";
          return;
        }
        energy -= switchEnergyCost;
        routeSwitch.openUntil = pathTime + routeSwitch.openDuration;
        const node = networkNodes[nodeIndex];
        spawnEffectParticles(node.x, node.y, "#6cf7bd", 16);
        playSoundEffect("switch");
      }
    }

    for (const packet of packets) {
      if (!packet.collected && packet.nodeIndex === nodeIndex) {
        packet.collected = true;
        collectedPackets += 1;
        const node = networkNodes[nodeIndex];
        spawnEffectParticles(node.x, node.y, "#c2aaff", 22);
        playSoundEffect("packet");
      }
    }

    if (
      collectedPackets === packets.length &&
      nodeIndex === deliveryNodeIndex
    ) {
      lastLevelScore = calculateDeliveryScore();
      score += lastLevelScore;
      const node = networkNodes[nodeIndex];
      spawnEffectParticles(node.x, node.y, "#6cf7bd", 42);
      playSoundEffect("delivery");
      state = "delivered";
      deliveryTime = visualTime;
    }
  }

  function update(delta) {
    if (state !== "playing") return;
    pathTime += delta;
    trailTimer -= delta;

    for (let index = playerTrail.length - 1; index >= 0; index -= 1) {
      playerTrail[index].life -= delta;
      if (playerTrail[index].life <= 0) playerTrail.splice(index, 1);
    }

    if (player.targetNodeIndex === null) {
      const direction = queuedDirection || getHeldDirection();
      queuedDirection = null;
      if (direction) {
        const nextNodeIndex = getNextNode(direction);
        if (nextNodeIndex !== null) {
          player.targetNodeIndex = nextNodeIndex;
          playSoundEffect("move");
        }
      }
    }

    let moving = false;
    let arrivedNodeIndex = null;
    if (player.targetNodeIndex !== null) {
      const target = networkNodes[player.targetNodeIndex];
      const dx = target.x - player.x;
      const dy = target.y - player.y;
      const distance = Math.hypot(dx, dy);
      const travel = Math.min(
        player.speed * delta,
        distance,
        energy / energyPerWorldUnit,
      );
      energy = Math.max(0, energy - travel * energyPerWorldUnit);
      moving = travel > 0;
      if (distance <= travel) {
        player.x = target.x;
        player.y = target.y;
        player.nodeIndex = player.targetNodeIndex;
        player.targetNodeIndex = null;
        arrivedNodeIndex = player.nodeIndex;
      } else {
        player.x += (dx / distance) * travel;
        player.y += (dy / distance) * travel;
      }
      if (energy <= 0 && player.targetNodeIndex !== null) state = "depleted";
    }

    if (moving && trailTimer <= 0) {
      playerTrail.push({ x: player.x, y: player.y, life: 0.28 });
      if (playerTrail.length > 20) playerTrail.shift();
      trailTimer = 0.035;
    }

    if (arrivedNodeIndex !== null) {
      const node = networkNodes[arrivedNodeIndex];
      spawnEffectParticles(node.x, node.y, "#21d7e7", 5);
      resolveNodeCollision(arrivedNodeIndex);
    }
    if (state === "playing" && energy <= 0) state = "depleted";
    if (state === "playing") {
      remainingTime = Math.max(0, remainingTime - delta);
      if (remainingTime === 0) state = "timedOut";
    }
  }

  function render(delta) {
    drawBackground(delta);
    drawNetwork();
    drawSwitches();
    drawTerminal();
    drawInterface();
    drawFrame();
    drawHud();
    for (const packet of packets) {
      if (!packet.collected) drawPacket(packet);
    }
    drawPlayerTrail();
    drawPlayerPacket();

    if (state === "delivered") {
      drawDeliveryConfirmation();
      drawEffectParticles();
    } else {
      drawEffectParticles();
      if (state === "ready") {
        drawLevelIntro();
      } else if (state === "over") {
        drawOverlay("LINK LOST", `PACKETS SECURED: ${String(collectedPackets).padStart(3, "0")}`, "PRESS SPACE OR ENTER TO RETRY");
      } else if (state === "depleted" || state === "timedOut") {
        drawFailureScreen();
      }
    }
  }

  function frame(timestamp) {
    const delta = Math.min((timestamp - previousTime) / 1000 || 0, 0.05);
    previousTime = timestamp;
    visualTime += delta;
    update(delta);
    updateEffectParticles(delta);
    render(delta);
    animationId = window.requestAnimationFrame(frame);
  }

  function handleKeyDown(event) {
    if (
      event.target === restartButton &&
      (event.key === " " || event.key === "Enter")
    ) {
      return;
    }

    const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
    if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", " "].includes(key)) {
      event.preventDefault();
    }
    if (key === "m") {
      event.preventDefault();
      setAudioEnabled(!audioEnabled);
      return;
    }

    const directionByKey = {
      ArrowUp: { x: 0, y: -1 },
      ArrowDown: { x: 0, y: 1 },
      ArrowLeft: { x: -1, y: 0 },
      ArrowRight: { x: 1, y: 0 },
      w: { x: 0, y: -1 },
      s: { x: 0, y: 1 },
      a: { x: -1, y: 0 },
      d: { x: 1, y: 0 },
    };
    if (directionByKey[key]) queuedDirection = directionByKey[key];

    if ((key === " " || key === "Enter") && state !== "playing") {
      if (state === "delivered") {
        if (currentLevelNumber === 1) {
          configureLevel(2);
        } else {
          score = 0;
          lastLevelScore = 0;
          configureLevel(1);
        }
      } else {
        startGame();
      }
      return;
    }
    keys.add(key);
  }

  function handleKeyUp(event) {
    const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
    keys.delete(key);
  }

  function handleVisibilityChange() {
    if (document.hidden) {
      keys.clear();
      if (audioContext && audioContext.state === "running") {
        const contextToSuspend = audioContext;
        contextToSuspend.suspend().then(() => {
          if (audioEnabled && !document.hidden && contextToSuspend.state === "suspended") {
            return contextToSuspend.resume();
          }
        }).catch((error) => {
          console.error("Data Courier audio could not suspend.", error);
        });
      }
    } else if (audioEnabled && audioContext && audioContext.state === "suspended") {
      audioContext.resume().catch((error) => {
        console.error("Data Courier audio could not resume.", error);
      });
    }
  }

  window.addEventListener("resize", resizeCanvas);
  window.addEventListener("keydown", handleKeyDown);
  window.addEventListener("keyup", handleKeyUp);
  document.addEventListener("visibilitychange", handleVisibilityChange);
  restartButton.addEventListener("click", restartCurrentLevel);
  configureLevel(1);
  resizeCanvas();
  animationId = window.requestAnimationFrame(frame);

  window.addEventListener("pagehide", () => {
    window.cancelAnimationFrame(animationId);
    if (audioContext && audioContext.state !== "closed") {
      audioContext.close().catch((error) => {
        console.error("Data Courier audio could not close.", error);
      });
    }
  }, { once: true });
})();
