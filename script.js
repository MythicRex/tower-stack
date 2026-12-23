window.focus();

let camera, scene, renderer;
let world;
let lastTime;
let stack;
let overhangs;
const boxHeight = 1;
const originalBoxSize = 3;
let autopilot;
let gameEnded;
let gameStarted;
let robotPrecision;

/* ---------- Streak system ----------
 * A "perfect" drop lands within PERFECT_THRESHOLD of perfectly aligned.
 * It is forgiving (and the moving block glows gold in the window), so
 * streaks are something you can aim for, not luck.
 * Every 3 perfect drops in a row = 1 streak tier. Each tier grows the
 * block back (both axes), a little more for each higher tier, up to a cap.
 * An imperfect drop resets the counters silently: no popup, no shake,
 * no sound, no animation — the HUD pill simply snaps back.
 */
const PERFECT_THRESHOLD = 0.25;
const PERFECTS_PER_STREAK = 3;
const MAX_BOX_SIZE = originalBoxSize + 0.6;
let perfectCombo = 0;    // consecutive perfect drops right now
let streakLevel = 0;     // tiers earned by the current combo (floor(combo/3))
let maxStreak = 0;       // best streak tier this run (for the results card)
let totalPerfects = 0;   // perfect drops this run
let bestScore = 0;

const scoreElement = document.getElementById("score");
const bestScoreElement = document.getElementById("bestScore");
const instructionsElement = document.getElementById("instructions");
const resultsElement = document.getElementById("results");
const streakPillElement = document.getElementById("streakPill");
const streakLabelElement = document.getElementById("streakLabel");
const streakPipsElement = document.getElementById("streakPips");
const hintBarElement = document.getElementById("hintBar");
const perfectLabelElement = document.getElementById("perfectLabel");
const sparkCanvas = document.getElementById("sparkCanvas");
const sparkCtx = sparkCanvas ? sparkCanvas.getContext("2d") : null;
const prefersReducedMotion = window.matchMedia &&
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

function loadBestScore() {
  try { bestScore = parseInt(window.localStorage.getItem("towerStackBest"), 10) || 0; }
  catch (e) { bestScore = 0; }
  if (bestScoreElement) bestScoreElement.innerText = String(bestScore);
}

function saveBestScore(score) {
  if (score <= bestScore) return;
  bestScore = score;
  if (bestScoreElement) bestScoreElement.innerText = String(bestScore);
  try { window.localStorage.setItem("towerStackBest", String(bestScore)); } catch (e) {}
}

/* ---------- Streak HUD ---------- */
function updateStreakHUD() {
  streakLevel = perfectCombo >= PERFECTS_PER_STREAK
    ? Math.floor(perfectCombo / PERFECTS_PER_STREAK)
    : 0;

  if (streakPillElement) {
    streakPillElement.classList.toggle("active", streakLevel > 0);
  }
  if (streakLabelElement) {
    if (streakLevel > 0) streakLabelElement.innerText = "Streak ×" + streakLevel;
    else if (perfectCombo > 0) streakLabelElement.innerText = "Perfect ×" + perfectCombo;
    else streakLabelElement.innerText = "Streak";
  }
  if (streakPipsElement) {
    const filled = perfectCombo % PERFECTS_PER_STREAK;
    Array.prototype.forEach.call(streakPipsElement.children, function (pip, i) {
      pip.classList.toggle("on", i < filled || streakLevel > 0);
    });
  }
}

/* Silent by design: counters reset, HUD snaps back. No sparks, no label, no sound. */
function resetStreakSilently() {
  perfectCombo = 0;
  updateStreakHUD();
}

function setRobotPrecision() {
  robotPrecision = Math.random() * 1 - 0.5;
}

function getViewportSize() {
  const viewport = window.visualViewport;
  return {
    width: Math.max(1, Math.round(viewport ? viewport.width : window.innerWidth)),
    height: Math.max(1, Math.round(viewport ? viewport.height : window.innerHeight))
  };
}

function resizeGame() {
  if (!camera || !renderer) return;

  const { width: viewportWidth, height: viewportHeight } = getViewportSize();
  const aspect = viewportWidth / viewportHeight;

  const worldWidth = 10;
  const worldHeight = worldWidth / aspect;

  camera.left = -worldWidth / 2;
  camera.right = worldWidth / 2;
  camera.top = worldHeight / 2;
  camera.bottom = -worldHeight / 2;
  camera.updateProjectionMatrix();

  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(viewportWidth, viewportHeight, false);
  resizeSparkCanvas();

  renderer.render(scene, camera);
}

function init() {
  autopilot = false;
  gameEnded = false;
  gameStarted = false; /* block stays parked behind the start card until Play */
  lastTime = 0;
  stack = [];
  overhangs = [];
  perfectCombo = 0;
  streakLevel = 0;
  maxStreak = 0;
  totalPerfects = 0;
  setRobotPrecision();
  loadBestScore();
  updateStreakHUD();

  world = new CANNON.World();
  world.gravity.set(0, -10, 0);
  world.broadphase = new CANNON.NaiveBroadphase();
  world.solver.iterations = 40;

  const { width: viewportWidth, height: viewportHeight } = getViewportSize();
  const aspect = viewportWidth / viewportHeight;
  const worldWidth = 10;
  const worldHeight = worldWidth / aspect;

  camera = new THREE.OrthographicCamera(
    -worldWidth / 2,
    worldWidth / 2,
    worldHeight / 2,
    -worldHeight / 2,
    0,
    100
  );

  camera.position.set(4, 4, 4);
  camera.lookAt(0, 0, 0);

  scene = new THREE.Scene();

  addLayer(0, 0, originalBoxSize, originalBoxSize);
  addLayer(-10, 0, originalBoxSize, originalBoxSize, "x");

  const ambientLight = new THREE.AmbientLight(0xffffff, 0.6);
  scene.add(ambientLight);

  const dirLight = new THREE.DirectionalLight(0xffffff, 0.6);
  dirLight.position.set(10, 20, 0);
  scene.add(dirLight);

  renderer = new THREE.WebGLRenderer({
    antialias: true,
    alpha: true,
    powerPreference: "high-performance"
  });
  renderer.setClearColor(0x000000, 0);

  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(viewportWidth, viewportHeight, false);
  document.body.appendChild(renderer.domElement);

  renderer.setAnimationLoop(animation);
  resizeGame();
}

function startGame() {
  autopilot = false;
  gameEnded = false;
  gameStarted = true;
  lastTime = 0;
  stack = [];
  overhangs = [];
  perfectCombo = 0;
  maxStreak = 0;
  totalPerfects = 0;
  setRobotPrecision();
  updateStreakHUD();

  if (instructionsElement) instructionsElement.style.display = "none";
  if (resultsElement) resultsElement.style.display = "none";
  if (scoreElement) scoreElement.innerText = "0";
  document.body.classList.add("playing");
  if (hintBarElement) hintBarElement.classList.remove("hidden");

  while (world.bodies.length > 0) {
    world.remove(world.bodies[0]);
  }
  stopSparks();

  if (scene) {
    while (scene.children.find((c) => c.type === "Mesh")) {
      const mesh = scene.children.find((c) => c.type === "Mesh");
      scene.remove(mesh);
      if (mesh.geometry) mesh.geometry.dispose();
      if (mesh.material) mesh.material.dispose();
    }

    addLayer(0, 0, originalBoxSize, originalBoxSize);
    addLayer(-10, 0, originalBoxSize, originalBoxSize, "x");
  }

  if (camera) {
    camera.position.set(4, 4, 4);
    camera.lookAt(0, 0, 0);
    resizeGame();
  }
}

function addLayer(x, z, width, depth, direction) {
  const y = boxHeight * stack.length;
  const layer = generateBox(x, y, z, width, depth, false);
  layer.direction = direction;
  stack.push(layer);
}

function addOverhang(x, z, width, depth) {
  const y = boxHeight * (stack.length - 1);
  const overhang = generateBox(x, y, z, width, depth, true);
  overhangs.push(overhang);
}

function generateBox(x, y, z, width, depth, falls) {
  const geometry = new THREE.BoxGeometry(width, boxHeight, depth);
  const color = new THREE.Color(`hsl(${30 + stack.length * 4}, 85%, 56%)`);
  const material = new THREE.MeshLambertMaterial({ color });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.set(x, y, z);
  scene.add(mesh);

  const shape = new CANNON.Box(
    new CANNON.Vec3(width / 2, boxHeight / 2, depth / 2)
  );

  let mass = falls ? 5 : 0;
  mass *= width / originalBoxSize;
  mass *= depth / originalBoxSize;

  const body = new CANNON.Body({ mass, shape });
  body.position.set(x, y, z);
  world.addBody(body);

  return {
    threejs: mesh,
    cannonjs: body,
    width,
    depth,
    baseWidth: width,
    baseDepth: depth
  };
}

function cutBox(topLayer, overlap, size, delta) {
  const direction = topLayer.direction;
  const newWidth = direction === "x" ? overlap : topLayer.width;
  const newDepth = direction === "z" ? overlap : topLayer.depth;

  topLayer.width = newWidth;
  topLayer.depth = newDepth;

  topLayer.threejs.scale[direction] = overlap / size;
  topLayer.threejs.position[direction] -= delta / 2;
  topLayer.cannonjs.position[direction] -= delta / 2;

  const shape = new CANNON.Box(
    new CANNON.Vec3(newWidth / 2, boxHeight / 2, newDepth / 2)
  );

  topLayer.cannonjs.shapes = [];
  topLayer.cannonjs.addShape(shape);
}

/* Grow a placed block back after a streak (both axes, capped). */
function growBox(layer, amount) {
  const newWidth = Math.min(MAX_BOX_SIZE, layer.width + amount);
  const newDepth = Math.min(MAX_BOX_SIZE, layer.depth + amount);
  if (newWidth === layer.width && newDepth === layer.depth) return;

  layer.width = newWidth;
  layer.depth = newDepth;
  layer.threejs.scale.x = newWidth / layer.baseWidth;
  layer.threejs.scale.z = newDepth / layer.baseDepth;

  const shape = new CANNON.Box(
    new CANNON.Vec3(newWidth / 2, boxHeight / 2, newDepth / 2)
  );
  layer.cannonjs.shapes = [];
  layer.cannonjs.addShape(shape);
}

/*
 * One shared input handler for desktop + mobile.
 * Pointer events cover mouse, touch and pen. Space and R are separate.
 * Buttons (Play / Play again) let the same pointerdown bubble through,
 * so one tap = one action; their click handler is time-guarded below.
 */
let lastPointerActionAt = 0;

function eventHandler() {
  if (!autopilot && stack.length === 2 && !gameEnded &&
      instructionsElement && instructionsElement.style.display !== "none") {
    startGame();
    return;
  }

  if (gameEnded) {
    startGame();
    return;
  }

  splitBlockAndAddNextOneIfOverlaps();
}

function handlePointerDown(event) {
  if (event.pointerType === "mouse" && event.button !== 0) return;
  event.preventDefault();
  lastPointerActionAt = Date.now();
  eventHandler();
}

window.addEventListener("pointerdown", handlePointerDown, { passive: false });

window.addEventListener("keydown", function (event) {
  if (event.key === " ") {
    event.preventDefault();
    lastPointerActionAt = Date.now();
    eventHandler();
    return;
  }
  if (event.key === "R" || event.key === "r") {
    event.preventDefault();
    startGame();
  }
});

/* Keyboard-only activation of Play / Play again (Enter fires click, not pointerdown). */
["playBtn", "restartBtn"].forEach(function (id) {
  const btn = document.getElementById(id);
  if (!btn) return;
  btn.addEventListener("click", function () {
    if (Date.now() - lastPointerActionAt > 450) eventHandler();
  });
});

function splitBlockAndAddNextOneIfOverlaps() {
  if (gameEnded) return;

  const topLayer = stack[stack.length - 1];
  const previousLayer = stack[stack.length - 2];

  const direction = topLayer.direction;
  const size = direction === "x" ? topLayer.width : topLayer.depth;

  const delta =
    topLayer.threejs.position[direction] -
    previousLayer.threejs.position[direction];

  const overhangSize = Math.abs(delta);
  const overlap = size - overhangSize;
  const isPerfect = Math.abs(delta) <= PERFECT_THRESHOLD;

  if (overlap > 0) {
    let streakTierEarned = 0;

    if (isPerfect) {
      /* Snap perfectly flush: nothing is cut, no overhang falls. */
      topLayer.threejs.position[direction] = previousLayer.threejs.position[direction];
      topLayer.cannonjs.position[direction] = previousLayer.cannonjs.position[direction];

      perfectCombo++;
      totalPerfects++;
      updateStreakHUD();

      if (perfectCombo % PERFECTS_PER_STREAK === 0) {
        streakTierEarned = streakLevel;
        maxStreak = Math.max(maxStreak, streakTierEarned);
        /* Bigger reward for each higher tier: 0.12, 0.18, 0.24, … (capped in growBox). */
        growBox(topLayer, Math.min(0.36, 0.12 + (streakTierEarned - 1) * 0.06));
      }
    } else {
      /* Imperfect: streak ends here — silently, by design. */
      resetStreakSilently();

      cutBox(topLayer, overlap, size, delta);

      const overhangShift =
        (overlap / 2 + overhangSize / 2) * Math.sign(delta);

      const overhangX =
        direction === "x"
          ? topLayer.threejs.position.x + overhangShift
          : topLayer.threejs.position.x;

      const overhangZ =
        direction === "z"
          ? topLayer.threejs.position.z + overhangShift
          : topLayer.threejs.position.z;

      const overhangWidth =
        direction === "x" ? overhangSize : topLayer.width;

      const overhangDepth =
        direction === "z" ? overhangSize : topLayer.depth;

      addOverhang(overhangX, overhangZ, overhangWidth, overhangDepth);
    }

    /* Clear the perfect-window glow from the now-stationary block. */
    if (topLayer.threejs.material) topLayer.threejs.material.emissive.setHex(0x000000);

    const nextX =
      direction === "x" ? topLayer.threejs.position.x : -10;

    const nextZ =
      direction === "z" ? topLayer.threejs.position.z : -10;

    const newWidth = topLayer.width;
    const newDepth = topLayer.depth;
    const nextDirection = direction === "x" ? "z" : "x";

    const score = stack.length - 1;
    if (scoreElement) scoreElement.innerText = String(score);
    saveBestScore(score);
    if (hintBarElement) hintBarElement.classList.add("hidden");

    addLayer(nextX, nextZ, newWidth, newDepth, nextDirection);

    /* Non-blocking feedback only, after the block is safely placed. */
    if (isPerfect) {
      spawnFeedback(topLayer, streakTierEarned);
    }
  } else {
    missedTheSpot();
  }
}

function missedTheSpot() {
  if (gameEnded) return;

  const topLayer = stack[stack.length - 1];

  addOverhang(
    topLayer.threejs.position.x,
    topLayer.threejs.position.z,
    topLayer.width,
    topLayer.depth
  );

  world.remove(topLayer.cannonjs);
  scene.remove(topLayer.threejs);

  if (topLayer.threejs.geometry) topLayer.threejs.geometry.dispose();
  if (topLayer.threejs.material) topLayer.threejs.material.dispose();

  gameEnded = true;
  gameStarted = false;
  document.body.classList.remove("playing");
  resetStreakSilently(); /* streak ending on a miss is silent too */
  if (hintBarElement) hintBarElement.classList.add("hidden");

  if (resultsElement && !autopilot) {
    const finalScore = Math.max(0, stack.length - 2);
    saveBestScore(finalScore);
    const el = (id) => document.getElementById(id);
    if (el("finalScore")) el("finalScore").innerText = String(finalScore);
    if (el("finalBest")) el("finalBest").innerText = String(bestScore);
    if (el("finalStreak")) el("finalStreak").innerText = "×" + maxStreak;
    if (el("finalPerfects")) el("finalPerfects").innerText = String(totalPerfects);
    if (el("finalLine")) {
      el("finalLine").innerText =
        maxStreak >= 3 ? "Super streak — that tower grew beautifully." :
        maxStreak >= 1 ? "You built a streak and grew your tower back." :
        totalPerfects >= 2 ? "So close to a streak. One more perfect…" :
        "Tip: drop while the block glows gold for a perfect.";
    }
    resultsElement.style.display = "flex";
  }
}

function animation(time) {
  if (lastTime) {
    const timePassed = time - lastTime;
    const speed = 0.008;

    const topLayer = stack[stack.length - 1];
    const previousLayer = stack[stack.length - 2];

    const boxShouldMove =
      gameStarted &&
      !gameEnded &&
      (!autopilot ||
        (autopilot &&
          topLayer.threejs.position[topLayer.direction] <
            previousLayer.threejs.position[topLayer.direction] +
              robotPrecision));

    if (boxShouldMove) {
      topLayer.threejs.position[topLayer.direction] +=
        speed * timePassed;

      topLayer.cannonjs.position[topLayer.direction] +=
        speed * timePassed;

      /* Gold glow = inside the perfect window. This is what makes streaks aimable. */
      if (topLayer.threejs.material && topLayer.threejs.material.emissive) {
        const gap = Math.abs(
          topLayer.threejs.position[topLayer.direction] -
          previousLayer.threejs.position[topLayer.direction]
        );
        topLayer.threejs.material.emissive.setHex(
          gap <= PERFECT_THRESHOLD ? 0x8a5f00 : 0x000000
        );
      }

      if (topLayer.threejs.position[topLayer.direction] > 10) {
        missedTheSpot();
      }
    } else if (autopilot) {
      splitBlockAndAddNextOneIfOverlaps();
      setRobotPrecision();
    }

    if (
      camera.position.y <
      boxHeight * (stack.length - 2) + 4
    ) {
      camera.position.y += speed * timePassed;
    }

    updatePhysics(timePassed);
    renderer.render(scene, camera);
  }

  lastTime = time;
}

function updatePhysics(timePassed) {
  world.step(timePassed / 1000);

  overhangs.forEach((element) => {
    element.threejs.position.copy(element.cannonjs.position);
    element.threejs.quaternion.copy(element.cannonjs.quaternion);
  });
}

/* ---------- Spark feedback (perfects & streaks only; never blocks input) ---------- */
let sparkParticles = [];
let sparkRing = null;
let sparkRafId = null;
let sparkLastAt = 0;

function resizeSparkCanvas() {
  if (!sparkCanvas || !sparkCtx) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const { width, height } = getViewportSize();
  sparkCanvas.width = Math.round(width * dpr);
  sparkCanvas.height = Math.round(height * dpr);
  sparkCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
}

function projectToScreen(worldPos) {
  const v = new THREE.Vector3(worldPos.x, worldPos.y + boxHeight / 2, worldPos.z);
  v.project(camera);
  const { width, height } = getViewportSize();
  return {
    x: (v.x * 0.5 + 0.5) * width,
    y: (-v.y * 0.5 + 0.5) * height
  };
}

function spawnFeedback(layer, streakTierEarned) {
  if (prefersReducedMotion || !sparkCanvas || !sparkCtx || !camera) return;

  const isStreak = streakTierEarned > 0;
  const p = projectToScreen(layer.threejs.position);
  const colors = isStreak
    ? ["#ffc857", "#ff8a3d", "#fff3cf", "#ffffff"]
    : ["#5eead4", "#ffffff", "#ffe9b0"];
  const count = isStreak ? 30 : 12;

  for (let i = 0; i < count; i++) {
    const angle = Math.random() * Math.PI * 2;
    const power = (isStreak ? 0.10 : 0.06) + Math.random() * (isStreak ? 0.22 : 0.12);
    sparkParticles.push({
      x: p.x, y: p.y,
      vx: Math.cos(angle) * power,
      vy: Math.sin(angle) * power - 0.14,
      life: 1,
      decay: 0.018 + Math.random() * 0.02,
      size: isStreak ? 2 + Math.random() * 2.4 : 1.5 + Math.random() * 1.8,
      color: colors[(Math.random() * colors.length) | 0]
    });
  }
  if (isStreak) sparkRing = { x: p.x, y: p.y, r: 8, alpha: 0.9 };

  showPerfectLabel(isStreak ? "✦ Streak ×" + streakTierEarned : "Perfect", p, isStreak);
  startSparkLoop();
}

function showPerfectLabel(text, point, isStreak) {
  if (!perfectLabelElement) return;
  const { width, height } = getViewportSize();
  const x = Math.min(Math.max(point.x, 80), Math.max(80, width - 80));
  const y = Math.min(Math.max(point.y, 96), Math.max(96, height - 110));
  perfectLabelElement.innerText = text;
  perfectLabelElement.style.left = x + "px";
  perfectLabelElement.style.top = y + "px";
  perfectLabelElement.classList.remove("show", "streak");
  void perfectLabelElement.offsetWidth; /* restart the animation */
  if (isStreak) perfectLabelElement.classList.add("streak");
  perfectLabelElement.classList.add("show");
}

function startSparkLoop() {
  if (sparkRafId !== null) return;
  sparkLastAt = performance.now();
  const step = (now) => {
    const dt = Math.min(50, now - sparkLastAt);
    sparkLastAt = now;
    drawSparks(dt);
    if (sparkParticles.length || sparkRing) {
      sparkRafId = requestAnimationFrame(step);
    } else {
      sparkRafId = null;
      stopSparks();
    }
  };
  sparkRafId = requestAnimationFrame(step);
}

function drawSparks(dt) {
  if (!sparkCtx) return;
  const { width, height } = getViewportSize();
  sparkCtx.clearRect(0, 0, width, height);

  if (sparkRing) {
    sparkRing.r += 0.16 * dt;
    sparkRing.alpha -= 0.0022 * dt;
    if (sparkRing.alpha <= 0) {
      sparkRing = null;
    } else {
      sparkCtx.beginPath();
      sparkCtx.arc(sparkRing.x, sparkRing.y, sparkRing.r, 0, Math.PI * 2);
      sparkCtx.strokeStyle = "rgba(255, 200, 87, " + sparkRing.alpha.toFixed(3) + ")";
      sparkCtx.lineWidth = 2.5;
      sparkCtx.stroke();
    }
  }

  sparkParticles = sparkParticles.filter((pt) => pt.life > 0);
  sparkParticles.forEach((pt) => {
    pt.x += pt.vx * dt;
    pt.y += pt.vy * dt;
    pt.vy += 0.00045 * dt;
    pt.life -= pt.decay * (dt / 16.7);
    sparkCtx.globalAlpha = Math.max(0, pt.life);
    sparkCtx.fillStyle = pt.color;
    sparkCtx.beginPath();
    sparkCtx.arc(pt.x, pt.y, pt.size, 0, Math.PI * 2);
    sparkCtx.fill();
  });
  sparkCtx.globalAlpha = 1;
}

function stopSparks() {
  if (sparkRafId !== null) cancelAnimationFrame(sparkRafId);
  sparkRafId = null;
  sparkParticles = [];
  sparkRing = null;
  if (sparkCtx) {
    const { width, height } = getViewportSize();
    sparkCtx.clearRect(0, 0, width, height);
  }
  if (perfectLabelElement) perfectLabelElement.classList.remove("show", "streak");
}

/*
 * Fully responsive camera + renderer.
 */
function handleResize() {
  resizeGame();
}

window.addEventListener("resize", handleResize);
window.addEventListener("orientationchange", () => {
  setTimeout(handleResize, 100);
});

if (window.visualViewport) {
  window.visualViewport.addEventListener("resize", handleResize);
}

(function initWatermark() {
  var el = document.getElementById("watermark");
  if (!el) return;
  var enc = [0x1a, 0x37, 0x3b, 0x28, 0x2f, 0x2e, 0x33, 0x74, 0x3f, 0x22, 0x3f];
  var key = 0x5a;
  var text = "";
  for (var i = 0; i < enc.length; i++) {
    text += String.fromCharCode(enc[i] ^ key);
  }
  el.textContent = text;
})();

init();
