(() => {
  "use strict";

  const canvas = document.querySelector("#game-canvas");
  const context = canvas?.getContext("2d");

  if (!canvas || !context) {
    throw new Error("Data Courier could not initialize its game canvas.");
  }

  const WIDTH = 960;
  const HEIGHT = 540;
  const ENERGY_CAPACITY = 100;
  const ENERGY_PER_WORLD_UNIT = 0.065;
  const SWITCH_ENERGY_COST = 8;
  const keys = new Set();
  const LEVEL_ONE = {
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
  const START_NODE = LEVEL_ONE.nodes[LEVEL_ONE.startNodeIndex];
  const networkNodes = LEVEL_ONE.nodes;
  const PACKET_NODE_INDICES = LEVEL_ONE.packetNodeIndices;
  const packets = PACKET_NODE_INDICES.map((nodeIndex) => ({ nodeIndex, collected: false }));
  const DELIVERY_NODE_INDEX = LEVEL_ONE.deliveryNodeIndex;
  const networkLinks = LEVEL_ONE.links;
  const PATH_CYCLE_SECONDS = LEVEL_ONE.pathCycleSeconds;
  const PATH_CLOSED_SECONDS = LEVEL_ONE.pathClosedSeconds;
  const dynamicRouteOffsets = LEVEL_ONE.dynamicRouteOffsets;
  const networkObstacles = LEVEL_ONE.obstacles;
  const switches = LEVEL_ONE.switches.map((routeSwitch) => ({
    ...routeSwitch,
    openUntil: 0,
  }));

  function getRouteKey(firstNodeIndex, secondNodeIndex) {
    return firstNodeIndex < secondNodeIndex
      ? `${firstNodeIndex}-${secondNodeIndex}`
      : `${secondNodeIndex}-${firstNodeIndex}`;
  }

  function getRouteStatus(routeKey) {
    const routeSwitch = switches.find((item) => item.routeKey === routeKey);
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

    const cyclePosition = (pathTime + offset) % PATH_CYCLE_SECONDS;
    if (cyclePosition < PATH_CLOSED_SECONDS) {
      return {
        blocked: true,
        reason: "cycle",
        remaining: PATH_CLOSED_SECONDS - cyclePosition,
      };
    }
    return { blocked: false, reason: null, remaining: 0 };
  }

  const nodeConnections = networkNodes.map(() => []);
  for (const [fromIndex, toIndex] of networkLinks) {
    const routeKey = getRouteKey(fromIndex, toIndex);
    nodeConnections[fromIndex].push({ nodeIndex: toIndex, routeKey });
    nodeConnections[toIndex].push({ nodeIndex: fromIndex, routeKey });
  }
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
  let queuedDirection = null;

  let state = "ready";
  let collectedPackets = 0;
  let energy = ENERGY_CAPACITY;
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
      const isAvailable = player.targetNodeIndex === null &&
        !routeStatus.blocked &&
        (fromIndex === player.nodeIndex || toIndex === player.nodeIndex);
      const color = isActive
        ? "108, 247, 189"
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
        context.fillStyle = "#f2ae72";
        context.font = "8px 'DM Mono', monospace";
        context.textAlign = "center";
        context.fillText(
          routeStatus.reason === "switch"
            ? `SWITCH ${routeStatus.switchId}`
            : `WAIT ${Math.ceil(routeStatus.remaining)}s`,
          (linkStart.x + linkEnd.x) / 2,
          (linkStart.y + linkEnd.y) / 2 - 7,
        );
        context.textAlign = "start";
      }

      if (isTemporarilyBlocked && routeStatus.reason === "switch") {
        drawFirewallBarrier(linkStart, linkEnd);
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

  function drawFirewallBarrier(start, end) {
    const midpointX = (start.x + end.x) / 2;
    const midpointY = (start.y + end.y) / 2;
    const angle = Math.atan2(end.y - start.y, end.x - start.x) + Math.PI / 2;

    context.save();
    context.translate(midpointX, midpointY);
    context.rotate(angle);
    context.fillStyle = "#f2ae72";
    context.shadowBlur = 12;
    context.shadowColor = "#f2ae72";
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
    context.fillText("LEVEL 01 / TRAINING ROUTE", 43, 91);
    context.fillText(`ROUTES CYCLE / ${PATH_CYCLE_SECONDS} SEC`, 176, 91);
    context.fillText("ROUTE KEY", 43, HEIGHT - 39);
    context.fillText("ONE PACKET / ONE DELIVERY", WIDTH - 221, HEIGHT - 39);

    context.strokeStyle = "rgba(67, 120, 146, 0.42)";
    context.beginPath();
    context.moveTo(43, 98);
    context.lineTo(153, 98);
    context.moveTo(WIDTH - 213, HEIGHT - 46);
    context.lineTo(WIDTH - 43, HEIGHT - 46);
    context.stroke();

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
    const node = networkNodes[DELIVERY_NODE_INDEX];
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

  function drawHud() {
    context.save();
    context.font = "11px 'DM Mono', monospace";
    context.letterSpacing = "1px";
    const energyRatio = energy / ENERGY_CAPACITY;
    const energyColor = energyRatio > 0.5
      ? "#6cf7bd"
      : energyRatio > 0.2
        ? "#f2ae72"
        : "#ff718f";
    context.fillStyle = "#688197";
    context.fillText("LEVEL 01 / COURIER LINK", 42, 52);
    context.fillStyle = state === "depleted" || (state === "playing" && energyRatio <= 0.2)
      ? "#ff718f"
      : "#6cf7bd";
    context.fillText(
      state === "depleted"
        ? "ENERGY DEPLETED"
        : state === "playing"
          ? energyRatio <= 0.2
            ? "LOW ENERGY"
            : collectedPackets === packets.length
              ? "DELIVER PACKET"
              : switches.some((routeSwitch) => routeSwitch.openUntil > pathTime)
                ? "GATE OPEN"
                : "COLLECT PACKET"
          : state === "over"
          ? "SIGNAL LOST"
          : state === "delivered"
            ? "DELIVERY SENT"
            : "STANDBY",
      42,
      70,
    );
    context.fillStyle = "#688197";
    context.fillText("DATA PACKETS", WIDTH - 155, 52);
    context.fillStyle = collectedPackets === packets.length ? "#6cf7bd" : "#e1caff";
    context.font = "bold 20px 'DM Mono', monospace";
    context.fillText(`${collectedPackets} / ${packets.length}`, WIDTH - 155, 78);

    context.font = "8px 'DM Mono', monospace";
    context.fillStyle = "#688197";
    context.fillText("ENERGY", WIDTH - 155, 101);
    context.strokeStyle = "rgba(91, 126, 149, 0.72)";
    context.strokeRect(WIDTH - 155, 107, 92, 7);
    context.fillStyle = energyColor;
    context.fillRect(WIDTH - 154, 108, 90 * energyRatio, 5);
    context.textAlign = "right";
    context.fillText(`${Math.ceil(energy)}%`, WIDTH - 42, 114);
    context.restore();
  }

  function drawLevelOneIntro() {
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
    context.fillText("LEVEL 01: FIRST DELIVERY", WIDTH / 2, 190);

    context.textAlign = "left";
    context.fillStyle = "#b8cbd9";
    context.font = "12px 'DM Mono', monospace";
    context.fillText("01  FOLLOW THE CONNECTED ROUTE TO THE DATA NODE", 205, 235);
    context.fillText("02  ARRIVE ON THE GLOWING PACKET TO COLLECT IT", 205, 267);
    context.fillText("03  TOUCH SWITCH A TO OPEN THE GATED PATH", 205, 299);
    context.fillText("04  REACH THE TERMINAL TO COMPLETE DELIVERY", 205, 331);

    context.textAlign = "center";
    context.fillStyle = "#f2ae72";
    context.font = "10px 'DM Mono', monospace";
    context.fillText("AMBER PATHS ARE CLOSED. SWITCH A OPENS THE GATE FOR 8 SEC.", WIDTH / 2, 365);
    context.fillStyle = "#ffcf9f";
    context.fillText("ENERGY DRAINS WHILE MOVING. SWITCH A COSTS 8.", WIDTH / 2, 383);
    context.fillStyle = "#7892a7";
    context.fillText("MOVE WITH ARROWS OR WASD", WIDTH / 2, 400);
    context.fillStyle = "#21d7e7";
    context.font = "500 12px 'DM Mono', monospace";
    context.fillText("PRESS SPACE OR ENTER TO BEGIN", WIDTH / 2, 423);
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
    context.fillStyle = "rgba(3, 8, 17, 0.78)";
    context.fillRect(0, 0, WIDTH, HEIGHT);
    context.translate(WIDTH / 2, HEIGHT / 2 - 48);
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
    context.fillStyle = "#e5f7ff";
    context.font = "600 34px 'Space Grotesk', sans-serif";
    context.fillText("DELIVERY CONFIRMED", 0, 92);
    context.fillStyle = "#83a1b7";
    context.font = "13px 'DM Mono', monospace";
    context.fillText("PACKET SECURED  /  LEVEL 01 COMPLETE", 0, 119);
    context.fillStyle = "#6cf7bd";
    context.font = "12px 'DM Mono', monospace";
    context.fillText("PRESS SPACE OR ENTER TO RUN AGAIN", 0, 158);
    context.restore();
  }

  function startGame() {
    collectedPackets = 0;
    energy = ENERGY_CAPACITY;
    deliveryTime = 0;
    pathTime = 0;
    for (const packet of packets) packet.collected = false;
    for (const routeSwitch of switches) routeSwitch.openUntil = 0;
    player.x = START_NODE.x;
    player.y = START_NODE.y;
    player.nodeIndex = networkNodes.findIndex((node) => node.isStart);
    player.targetNodeIndex = null;
    playerTrail.length = 0;
    trailTimer = 0;
    queuedDirection = null;
    state = "playing";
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
    let bestRouteKey = null;
    let bestAlignment = 0.25;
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
      if (alignment > bestAlignment) {
        bestAlignment = alignment;
        bestNodeIndex = connection.nodeIndex;
        bestRouteKey = connection.routeKey;
      }
    }
    return bestNodeIndex !== null && !getRouteStatus(bestRouteKey).blocked
      ? bestNodeIndex
      : null;
  }

  function resolveNodeCollision(nodeIndex) {
    for (const routeSwitch of switches) {
      if (routeSwitch.nodeIndex === nodeIndex) {
        if (energy < SWITCH_ENERGY_COST) {
          energy = 0;
          state = "depleted";
          return;
        }
        energy -= SWITCH_ENERGY_COST;
        routeSwitch.openUntil = pathTime + routeSwitch.openDuration;
      }
    }

    for (const packet of packets) {
      if (!packet.collected && packet.nodeIndex === nodeIndex) {
        packet.collected = true;
        collectedPackets += 1;
      }
    }

    if (
      collectedPackets === packets.length &&
      nodeIndex === DELIVERY_NODE_INDEX
    ) {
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
      if (direction) player.targetNodeIndex = getNextNode(direction);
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
        energy / ENERGY_PER_WORLD_UNIT,
      );
      energy = Math.max(0, energy - travel * ENERGY_PER_WORLD_UNIT);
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

    if (arrivedNodeIndex !== null) resolveNodeCollision(arrivedNodeIndex);
    if (state === "playing" && energy <= 0) state = "depleted";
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

    if (state === "ready") {
      drawLevelOneIntro();
    } else if (state === "over") {
      drawOverlay("LINK LOST", `PACKETS SECURED: ${String(collectedPackets).padStart(3, "0")}`, "PRESS SPACE OR ENTER TO RETRY");
    } else if (state === "delivered") {
      drawDeliveryConfirmation();
    } else if (state === "depleted") {
      drawOverlay("ENERGY DEPLETED", "Courier movement and switch systems are offline.", "PRESS SPACE OR ENTER TO RESTART");
    }
  }

  function frame(timestamp) {
    const delta = Math.min((timestamp - previousTime) / 1000 || 0, 0.05);
    previousTime = timestamp;
    visualTime += delta;
    update(delta);
    render(delta);
    animationId = window.requestAnimationFrame(frame);
  }

  function handleKeyDown(event) {
    const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
    if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", " "].includes(key)) {
      event.preventDefault();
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
