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
const PERFECT_TOLERANCE = 0.22;
const STREAK_MILESTONE = 3;
const SIZE_BONUS_PER_MILESTONE = 0.12;

const scoreElement = document.getElementById("score");
const instructionsElement = document.getElementById("instructions");
const resultsElement = document.getElementById("results");
const streakElement = document.getElementById("streak");
const streakNextElement = document.getElementById("streak-next");
const streakToastElement = document.getElementById("streak-toast");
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
  if (streakNextElement) {
    const remaining = STREAK_MILESTONE - (perfectStreak % STREAK_MILESTONE || 0);
    streakNextElement.innerText = `/ ${remaining === STREAK_MILESTONE && perfectStreak > 0 ? STREAK_MILESTONE : remaining}`;
  }
}

function celebrateStreak() {
  if (streakToastElement) {
    streakToastElement.textContent = `✦ ${streakMilestone * STREAK_MILESTONE} PERFECT`;
    streakToastElement.classList.remove("show");
    void streakToastElement.offsetWidth;
    streakToastElement.classList.add("show");
  }

  // Always show a clear milestone highlight. Reduced-motion devices get a
  // static highlight; other devices get a short glow + a few tiny sparkles.
  const card = document.getElementById("streak-card");
  if (!card) return;
  card.classList.remove("streak-celebrate");
  void card.offsetWidth; // restart the effect even on consecutive milestones
  card.classList.add("streak-celebrate");
  card.addEventListener("animationend", () => card.classList.remove("streak-celebrate"), { once: true });

  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const rect = card.getBoundingClientRect();
  const centerX = rect.left + rect.width / 2;
  const centerY = rect.top + rect.height / 2;
  for (let i = 0; i < 6; i += 1) {
    const particle = document.createElement("span");
    const angle = (Math.PI * 2 * i) / 6;
    const distance = 24 + (i % 3) * 8;
    particle.className = "sparkle";
    particle.style.left = `${centerX}px`;
    particle.style.top = `${centerY}px`;
    particle.style.setProperty("--dx", `${Math.cos(angle) * distance}px`);
    particle.style.setProperty("--dy", `${Math.sin(angle) * distance}px`);
    document.body.appendChild(particle);
    particle.addEventListener("animationend", () => particle.remove(), { once: true });
  }
}

function registerPlacement(isPerfect) {
  if (!isPerfect) {
    perfectStreak = 0;
    streakMilestone = 0;
    streakSizeBonus = 0;
    const card = document.getElementById("streak-card");
    if (card) card.classList.remove("streak-celebrate");
    updateStreakUI();
    return 0;
  }

  perfectStreak += 1;
  const newMilestone = Math.floor(perfectStreak / STREAK_MILESTONE);
  if (newMilestone > streakMilestone) {
    streakMilestone = newMilestone;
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
    // Mobile GPUs spend less time on anti-aliasing and render fewer pixels.
    antialias: !isMobile,
    powerPreference: isMobile ? "low-power" : "high-performance"
  });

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
  resetStreak();

  if (instructionsElement) instructionsElement.style.display = "none";
  if (resultsElement) resultsElement.style.display = "none";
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
  const color = new THREE.Color(`hsl(${30 + stack.length * 4}, 100%, 50%)`);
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
  const isPerfect = Math.abs(delta) <= PERFECT_TOLERANCE;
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
  const nextWidth = Math.min(originalBoxSize, topLayer.width + (isPerfect ? bonus : 0));
  const nextDepth = Math.min(originalBoxSize, topLayer.depth + (isPerfect ? bonus : 0));

  if (scoreElement) scoreElement.innerText = String(stack.length - 1);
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

    const boxShouldMove =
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
