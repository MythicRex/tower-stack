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

const scoreElement = document.getElementById("score");
const instructionsElement = document.getElementById("instructions");
const resultsElement = document.getElementById("results");

init();

function setRobotPrecision() {
  robotPrecision = Math.random() * 1 - 0.5;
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

  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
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
    powerPreference: "high-performance"
  });

  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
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

  if (instructionsElement) instructionsElement.style.display = "none";
  if (resultsElement) resultsElement.style.display = "none";
  if (scoreElement) scoreElement.innerText = "0";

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

  event.preventDefault();
  eventHandler();
}

// Pointer events work on mobile, desktop and tablets.
window.addEventListener("pointerdown", handlePointerDown, { passive: false });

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

  const delta =
    topLayer.threejs.position[direction] -
    previousLayer.threejs.position[direction];

  const overhangSize = Math.abs(delta);
  const overlap = size - overhangSize;

  if (overlap > 0) {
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

    const nextX =
      direction === "x" ? topLayer.threejs.position.x : -10;

    const nextZ =
      direction === "z" ? topLayer.threejs.position.z : -10;

    const newWidth = topLayer.width;
    const newDepth = topLayer.depth;
    const nextDirection = direction === "x" ? "z" : "x";

    if (scoreElement) scoreElement.innerText = String(stack.length - 1);

    addLayer(nextX, nextZ, newWidth, newDepth, nextDirection);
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
