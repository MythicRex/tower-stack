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
let robotPrecision;
let perfectStreak = 0;
let streakMilestone = 0;
let streakSizeBonus = 0;
let bestStreak = 0;
const STREAK_MILESTONE = 3;
const SIZE_BONUS_PER_MILESTONE = 0.12;

// Perfect window scales a little with block size: generous on big early
// blocks (so a 3-in-a-row streak is genuinely reachable), with a floor
// late-game so small blocks stay fair. Placement still snaps to centre.
function getPerfectTolerance(size) {
  return Math.min(0.30, Math.max(0.20, size * 0.10));
}

const scoreElement = document.getElementById("score");
const instructionsElement = document.getElementById("instructions");
const resultsElement = document.getElementById("results");
const streakElement = document.getElementById("streak");
const streakPipsElement = document.getElementById("streak-pips");
const streakSizeTagElement = document.getElementById("streak-size-tag");
const streakToastElement = document.getElementById("streak-toast");
const streakBurstElement = document.getElementById("streak-burst");
const gameTipElement = document.getElementById("game-tip");
const resultStreakElement = document.getElementById("result-streak");
const bestStreakElement = document.getElementById("best-streak");
const finalScoreElement = document.getElementById("final-score");
const startButton = document.getElementById("start-button");
const restartButton = document.getElementById("restart-button");

init();

function setRobotPrecision() {
  robotPrecision = Math.random() * 1 - 0.5;
}

function resetStreak() {
  perfectStreak = 0;
  streakMilestone = 0;
  streakSizeBonus = 0;
  const card = document.getElementById("streak-card");
  if (card) card.classList.remove("streak-celebrate");
  updateStreakUI();
}

function updateStreakUI() {
  if (streakElement) streakElement.innerText = String(perfectStreak);

  // Instant pip/tag update — no transition — so a broken streak resets
  // silently with zero animation (by design).
  const progress = perfectStreak === 0 ? 0 : (perfectStreak % STREAK_MILESTONE || STREAK_MILESTONE);
  if (streakPipsElement) {
    Array.from(streakPipsElement.children).forEach((pip, index) => {
      pip.classList.toggle("filled", index < progress);
    });
  }
  if (streakSizeTagElement) {
    if (streakSizeBonus > 0) {
      streakSizeTagElement.hidden = false;
      streakSizeTagElement.innerText = `SIZE +${Math.round((streakSizeBonus / originalBoxSize) * 100)}%`;
    } else {
      streakSizeTagElement.hidden = true;
    }
  }
}

function celebrateStreak() {
  if (streakToastElement) {
    streakToastElement.textContent = `✦ ${streakMilestone * STREAK_MILESTONE} PERFECT · SIZE UP`;
    streakToastElement.classList.remove("show");
    void streakToastElement.offsetWidth;
    streakToastElement.classList.add("show");
  }

  // HUD card glow (subtle) ...
  const card = document.getElementById("streak-card");
  if (card) {
    card.classList.remove("streak-celebrate");
    void card.offsetWidth; // restart the effect even on consecutive milestones
    card.classList.add("streak-celebrate");
    card.addEventListener("animationend", () => card.classList.remove("streak-celebrate"), { once: true });
  }

  // ... plus the main celebration: a halo + expanding rings in the middle
  // of the screen, BEHIND the tower (the burst layer is z-index 0, the
  // canvas is z-index 1, so blocks occlude its centre). It is fully
  // non-interactive (pointer-events: none) and lasts ~1s. Reduced-motion
  // devices skip the sparkle particles below and CSS hides the burst.
  if (streakBurstElement) {
    streakBurstElement.classList.remove("show");
    void streakBurstElement.offsetWidth; // restart on consecutive milestones
    streakBurstElement.classList.add("show");
    clearTimeout(streakBurstElement._burstTimer);
    streakBurstElement._burstTimer = setTimeout(() => streakBurstElement.classList.remove("show"), 1150);
  }

  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  // Tiny diamond sparkles radiating from screen centre, behind the tower.
  const centerX = window.innerWidth / 2;
  const centerY = Math.round(window.innerHeight * 0.46);
  for (let i = 0; i < 14; i += 1) {
    const particle = document.createElement("span");
    const angle = (Math.PI * 2 * i) / 14 + (i % 2) * 0.22;
    const distance = 56 + (i % 4) * 24;
    const particleSize = 4 + (i % 3) * 2;
    particle.className = "burst-sparkle";
    particle.style.width = `${particleSize}px`;
    particle.style.height = `${particleSize}px`;
    particle.style.left = `${centerX - particleSize / 2}px`;
    particle.style.top = `${centerY - particleSize / 2}px`;
    particle.style.setProperty("--dx", `${Math.cos(angle) * distance}px`);
    particle.style.setProperty("--dy", `${Math.sin(angle) * distance}px`);
    document.body.appendChild(particle);
    particle.addEventListener("animationend", () => particle.remove(), { once: true });
  }
}

function registerPlacement(isPerfect) {
  if (!isPerfect) {
    // Streak ended: reset silently — no burst, toast, sparkle, shake or flash.
    // updateStreakUI only swaps numbers/pips instantly.
    perfectStreak = 0;
    streakMilestone = 0;
    streakSizeBonus = 0;
    const card = document.getElementById("streak-card");
    if (card) card.classList.remove("streak-celebrate");
    updateStreakUI();
    return 0;
  }

  perfectStreak += 1;
  if (perfectStreak > bestStreak) bestStreak = perfectStreak;
  const newMilestone = Math.floor(perfectStreak / STREAK_MILESTONE);
  if (newMilestone > streakMilestone) {
    streakMilestone = newMilestone;
    // Bigger streak = bigger regrowth per perfect placement:
    // streak 3 -> +0.12, 6 -> +0.24, 9 -> +0.36, 12+ -> +0.48 (capped).
    streakSizeBonus = Math.min(0.48, streakMilestone * SIZE_BONUS_PER_MILESTONE);
    celebrateStreak();
  }
  updateStreakUI();
  return streakSizeBonus;
}

function getViewportSize() {
  // Use the visual viewport when available. This behaves better on mobile
  // browsers where the address bar changes the visible height.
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

  // Keep the game world readable on portrait and landscape screens.
  const worldWidth = 10;
  const worldHeight = worldWidth / aspect;

  camera.left = -worldWidth / 2;
  camera.right = worldWidth / 2;
  camera.top = worldHeight / 2;
  camera.bottom = -worldHeight / 2;
  camera.updateProjectionMatrix();

  const isMobile = window.matchMedia("(max-width: 768px), (pointer: coarse)").matches;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, isMobile ? 1.35 : 2));
  renderer.setSize(viewportWidth, viewportHeight, false);

  renderer.render(scene, camera);
}

function init() {
  // Start with the instruction overlay visible.
  autopilot = false;
  gameEnded = false;
  lastTime = 0;
  stack = [];
  overhangs = [];
  setRobotPrecision();
  resetStreak();

  world = new CANNON.World();
  world.gravity.set(0, -10, 0);
  world.broadphase = new CANNON.NaiveBroadphase();
  world.solver.iterations = window.matchMedia("(max-width: 768px), (pointer: coarse)").matches ? 12 : 24;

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

  const isMobile = window.matchMedia("(max-width: 768px), (pointer: coarse)").matches;
  renderer = new THREE.WebGLRenderer({
    // Transparent canvas lets the CSS aurora gradient show through.
    // Mobile GPUs spend less time on anti-aliasing and render fewer pixels.
    alpha: true,
    antialias: !isMobile,
    powerPreference: isMobile ? "low-power" : "high-performance"
  });
  renderer.setClearColor(0x000000, 0);

  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, isMobile ? 1.35 : 2));
  renderer.setSize(viewportWidth, viewportHeight, false);
  document.body.appendChild(renderer.domElement);

  renderer.setAnimationLoop(animation);
  resizeGame();
}

function startGame() {
  autopilot = false;
  gameEnded = false;
  lastTime = 0;
  stack = [];
  overhangs = [];
  setRobotPrecision();
  bestStreak = 0;
  resetStreak();

  if (instructionsElement) instructionsElement.style.display = "none";
  if (resultsElement) resultsElement.style.display = "none";
  if (gameTipElement) gameTipElement.classList.remove("tip-hidden");
  if (resultStreakElement) resultStreakElement.hidden = true;
  if (scoreElement) scoreElement.innerText = "0";
  if (finalScoreElement) finalScoreElement.innerText = "0";

  while (world.bodies.length > 0) {
    world.remove(world.bodies[0]);
  }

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
  // Teal -> blue -> violet -> magenta drift as the tower grows.
  const color = new THREE.Color(`hsl(${168 + ((stack.length * 3) % 150)}, 82%, 58%)`);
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
    depth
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

/*
 * One shared input handler for desktop + mobile.
 * Pointer events are supported by modern browsers and cover mouse,
 * touch and pen. Space and R are handled separately below.
 */
function eventHandler() {
  // First tap/click starts the game.
  if (!autopilot && stack.length === 2 && !gameEnded &&
      instructionsElement && instructionsElement.style.display !== "none") {
    startGame();
    return;
  }

  // IMPORTANT: tapping/clicking after losing now restarts the game.
  if (gameEnded) {
    startGame();
    return;
  }

  splitBlockAndAddNextOneIfOverlaps();
}

function handlePointerDown(event) {
  // Ignore secondary mouse buttons.
  if (event.pointerType === "mouse" && event.button !== 0) return;

  if (event.target.closest && event.target.closest("button")) return;
  event.preventDefault();
  eventHandler();
}

// Pointer events work on mobile, desktop and tablets.
window.addEventListener("pointerdown", handlePointerDown, { passive: false });

if (startButton) startButton.addEventListener("click", (event) => {
  event.stopPropagation();
  startGame();
});
if (restartButton) restartButton.addEventListener("click", (event) => {
  event.stopPropagation();
  startGame();
});

window.addEventListener("keydown", function (event) {
  if (event.key === " ") {
    event.preventDefault();
    eventHandler();
    return;
  }

  if (event.key === "R" || event.key === "r") {
    event.preventDefault();
    startGame();
  }
});

function splitBlockAndAddNextOneIfOverlaps() {
  if (gameEnded) return;

  const topLayer = stack[stack.length - 1];
  const previousLayer = stack[stack.length - 2];
  const direction = topLayer.direction;
  const size = direction === "x" ? topLayer.width : topLayer.depth;
  let delta = topLayer.threejs.position[direction] - previousLayer.threejs.position[direction];
  const isPerfect = Math.abs(delta) <= getPerfectTolerance(size);
  const bonus = registerPlacement(isPerfect);

  // A near-centre placement snaps cleanly into place. Every third perfect
  // placement gives the next block a small size recovery, capped at its base size.
  if (isPerfect) {
    topLayer.threejs.position[direction] = previousLayer.threejs.position[direction];
    topLayer.cannonjs.position[direction] = previousLayer.cannonjs.position[direction];
    delta = 0;
  } else {
    const overlap = size - Math.abs(delta);
    if (overlap <= 0) {
      missedTheSpot();
      return;
    }
    cutBox(topLayer, overlap, size, delta);

    const overhangShift = (overlap / 2 + Math.abs(delta) / 2) * Math.sign(delta);
    const overhangX = direction === "x" ? topLayer.threejs.position.x + overhangShift : topLayer.threejs.position.x;
    const overhangZ = direction === "z" ? topLayer.threejs.position.z + overhangShift : topLayer.threejs.position.z;
    const overhangWidth = direction === "x" ? Math.abs(delta) : topLayer.width;
    const overhangDepth = direction === "z" ? Math.abs(delta) : topLayer.depth;
    addOverhang(overhangX, overhangZ, overhangWidth, overhangDepth);
  }

  const nextX = direction === "x" ? topLayer.threejs.position.x : -10;
  const nextZ = direction === "z" ? topLayer.threejs.position.z : -10;
  const nextDirection = direction === "x" ? "z" : "x";

  // Streak reward: grow only the axis the next block moves (and will be
  // cut) on, so it never sticks out sideways beyond the layer below.
  // The amount grows with the streak (see registerPlacement), capped
  // at the original block size.
  let nextWidth = topLayer.width;
  let nextDepth = topLayer.depth;
  if (isPerfect && bonus > 0) {
    if (nextDirection === "x") {
      nextWidth = Math.min(originalBoxSize, nextWidth + bonus);
    } else {
      nextDepth = Math.min(originalBoxSize, nextDepth + bonus);
    }
  }

  if (scoreElement) scoreElement.innerText = String(stack.length - 1);
  if (gameTipElement) gameTipElement.classList.add("tip-hidden");
  addLayer(nextX, nextZ, nextWidth, nextDepth, nextDirection);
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
  if (finalScoreElement) finalScoreElement.innerText = String(Math.max(0, stack.length - 2));
  if (resultStreakElement) resultStreakElement.hidden = bestStreak <= 0;
  if (bestStreakElement) bestStreakElement.innerText = String(bestStreak);

  if (resultsElement && !autopilot) {
    resultsElement.style.display = "flex";
  }
}

function animation(time) {
  if (lastTime) {
    const timePassed = time - lastTime;
    const speed = 0.008;

    const topLayer = stack[stack.length - 1];
    const previousLayer = stack[stack.length - 2];

    // Hold the block still behind the start dialog instead of letting it
    // slide past and end the game before the player presses Start.
    const instructionsVisible =
      instructionsElement && instructionsElement.style.display !== "none";

    const boxShouldMove =
      !gameEnded &&
      !instructionsVisible &&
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

/*
 * Fully responsive camera + renderer.
 * Runs when the phone rotates, browser bars change size,
 * desktop window is resized, or visual viewport changes.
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
