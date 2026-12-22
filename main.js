import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { createSceneSound, sceneAt, scenes, spinSpeed } from './scenes.js';

const view = document.querySelector('#view');
const status = document.querySelector('#status');
const spin = document.querySelector('#spin');
const reset = document.querySelector('#reset');
const sound = document.querySelector('#sound');
const sceneTitle = document.querySelector('#scene-title');
const tiltAngle = THREE.MathUtils.degToRad(-25);
const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
const soundPreferenceKey = 'shushu-sound';

async function start() {
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.domElement.setAttribute('aria-label', '回転できるSHUSHU easyのボトル');
  view.prepend(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(scenes[0].color);
  const nextColor = scene.background.clone();
  const studio = new RoomEnvironment();
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(studio, 0.04).texture;
  scene.environmentIntensity = 0.85;
  studio.dispose();
  pmrem.dispose();

  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const gltf = await loader.loadAsync(
    new URL(`${import.meta.env.BASE_URL}bottle.glb`, window.location.href).href,
  );
  const bottle = gltf.scene;
  const bounds = new THREE.Box3().setFromObject(bottle);
  const center = bounds.getCenter(new THREE.Vector3());
  const height = bounds.getSize(new THREE.Vector3()).y;
  if (!Number.isFinite(height) || height <= 0) throw new Error('Invalid bottle bounds');

  const tilted = new THREE.Group();
  tilted.rotation.z = tiltAngle;
  const turntable = new THREE.Group();
  bottle.position.sub(center);
  turntable.add(bottle);
  tilted.add(turntable);
  scene.add(tilted);

  const camera = new THREE.PerspectiveCamera(32, 1, height * .025, height * 50);
  camera.position.set(0, height * .15, height * 2.45);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enablePan = false;
  controls.enableDamping = true;
  controls.minDistance = height * .45;
  controls.maxDistance = height * 5;
  controls.target.set(0, 0, 0);
  controls.update();
  controls.saveState();

  const resize = () => {
    const width = view.clientWidth;
    const height = view.clientHeight;
    if (!width || !height) return;
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    renderer.setSize(width, height, false);
  };
  new ResizeObserver(resize).observe(view);
  resize();

  let spinning = false;
  const audioSupported = typeof window.AudioContext === 'function';
  let soundOn = audioSupported;
  let audioReady = false;
  try {
    if (localStorage.getItem(soundPreferenceKey) === 'off') soundOn = false;
  } catch {
    // The viewer can still play when storage is unavailable.
  }
  let sceneIndex = -1;
  let grab = null;
  let orbiting = false;
  let orbitCoasting = false;
  let lastAzimuth = controls.getAzimuthalAngle();
  let cameraYaw = 0;
  let sceneYaw = 0;
  const music = createSceneSound();

  function syncSound() {
    if (!soundOn || !audioReady || (!spinning && !grab && !orbiting && !orbitCoasting) || document.hidden) {
      music.stop();
      return;
    }
    const { index, elapsed } = sceneAt(sceneYaw);
    music.play(scenes[index], elapsed);
  }

  function updateScene() {
    const { index } = sceneAt(sceneYaw);
    if (index === sceneIndex) return false;
    sceneIndex = index;
    const item = scenes[index];
    nextColor.set(item.color);
    document.body.style.setProperty('--scene-ink', item.ink);
    sceneTitle.textContent = `${String(index + 1).padStart(2, '0')} / ${scenes.length}　${item.title}`;
    syncSound();
    return true;
  }

  function updateViewingAngle() {
    const before = sceneAt(sceneYaw).sector;
    sceneYaw = turntable.rotation.y - cameraYaw;
    const crossings = Math.abs(sceneAt(sceneYaw).sector - before);
    if (!crossings) return;
    updateScene();
    if (soundOn && audioReady && !document.hidden) music.click(crossings);
  }

  controls.addEventListener('start', () => { orbiting = true; });
  controls.addEventListener('end', () => {
    orbiting = false;
    if (!spinning && !grab && !orbitCoasting) music.stop();
  });

  const canvas = renderer.domElement;
  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  canvas.addEventListener('pointerdown', (event) => {
    if (!event.isPrimary || event.button !== 0 || event.pointerType === 'touch') return;
    const rect = canvas.getBoundingClientRect();
    pointer.set(
      2 * (event.clientX - rect.left) / rect.width - 1,
      1 - 2 * (event.clientY - rect.top) / rect.height,
    );
    camera.updateMatrixWorld();
    bottle.updateWorldMatrix(true, true);
    raycaster.setFromCamera(pointer, camera);
    if (!raycaster.intersectObject(bottle, true).length) return;

    event.preventDefault();
    event.stopImmediatePropagation();
    grab = {
      id: event.pointerId,
      x: event.clientX,
      radiansPerPixel: 2 * Math.PI / THREE.MathUtils.clamp(rect.width * .6, 360, 600),
    };
    canvas.setPointerCapture(event.pointerId);
    canvas.classList.add('grabbing');
  }, { capture: true });
  canvas.addEventListener('pointermove', (event) => {
    if (grab?.id !== event.pointerId) return;
    event.stopImmediatePropagation();
    const horizontal = event.clientX - grab.x;
    grab.x = event.clientX;
    if (horizontal) {
      turntable.rotation.y += horizontal * grab.radiansPerPixel;
      updateViewingAngle();
    }
  }, { capture: true });

  function finishGrab(event) {
    if (grab?.id !== event.pointerId) return;
    event.stopImmediatePropagation();
    grab = null;
    canvas.classList.remove('grabbing');
    syncSound();
  }
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    canvas.addEventListener(type, finishGrab, { capture: true });
  }

  function setSpin(active) {
    spinning = active;
    spin.setAttribute('aria-pressed', String(active));
    spin.textContent = active ? '回転を止める' : '自動回転';
    syncSound();
  }

  spin.addEventListener('click', () => setSpin(!spinning));
  reset.addEventListener('click', () => {
    turntable.rotation.y = 0;
    const damping = controls.enableDamping;
    controls.enableDamping = false;
    controls.update();
    controls.reset();
    controls.enableDamping = damping;
    lastAzimuth = controls.getAzimuthalAngle();
    cameraYaw = 0;
    sceneYaw = 0;
    orbitCoasting = false;
    if (!updateScene()) syncSound();
  });
  function updateSoundButton() {
    sound.setAttribute('aria-pressed', String(soundOn));
    sound.textContent = soundOn ? (audioReady ? '音をオフ' : '音を開始') : '音をオン';
  }

  async function enableSound() {
    if (!soundOn || audioReady) return;
    try {
      await music.enable();
      // Autoplay and the first gesture may both resolve the same resume request.
      if (audioReady) return;
      audioReady = true;
      music.setAudible(soundOn);
      updateSoundButton();
      syncSound();
    } catch (error) {
      if (soundOn && !audioReady) sound.textContent = '音を再試行';
      console.warn(error);
    }
  }

  sound.addEventListener('click', () => {
    if (soundOn && !audioReady) {
      void enableSound();
      return;
    }
    soundOn = !soundOn;
    try { localStorage.setItem(soundPreferenceKey, soundOn ? 'on' : 'off'); } catch {}
    updateSoundButton();
    music.setAudible(soundOn);
    if (soundOn && !audioReady) void enableSound();
    else syncSound();
  });
  for (const type of ['pointerdown', 'pointerup', 'keydown', 'click']) {
    document.addEventListener(type, (event) => {
      if (event.isTrusted && !sound.contains(event.target)) void enableSound();
    }, { capture: true });
  }
  document.addEventListener('visibilitychange', syncSound);
  reduceMotion.addEventListener('change', ({ matches }) => setSpin(!matches));
  setSpin(!reduceMotion.matches);
  updateScene();
  const clock = new THREE.Timer();
  clock.connect(document);
  renderer.setAnimationLoop((time) => {
    clock.update(time);
    const delta = Math.min(clock.getDelta(), 0.1);
    if (spinning && !grab && !orbiting) turntable.rotation.y += spinSpeed * delta;
    controls.update(delta);

    // OrbitControls wraps at ±π. Keep a continuous horizontal angle, and
    // exclude camera elevation so looking up or down doesn't select a scene.
    const azimuth = controls.getAzimuthalAngle();
    const change = azimuth - lastAzimuth;
    const yawDelta = Math.atan2(Math.sin(change), Math.cos(change));
    lastAzimuth = azimuth;
    const wasCoasting = orbitCoasting;
    orbitCoasting = Math.abs(yawDelta) > 1e-6;
    if (orbitCoasting) cameraYaw += yawDelta;
    updateViewingAngle();
    if (wasCoasting && !orbitCoasting && !spinning && !grab && !orbiting) music.stop();

    const fade = grab || orbiting || orbitCoasting ? .045 : .16;
    scene.background.lerp(nextColor, reduceMotion.matches ? 1 : 1 - Math.exp(-delta / fade));
    document.body.style.setProperty('--scene-color', `#${scene.background.getHexString()}`);
    renderer.render(scene, camera);
  });
  status.hidden = true;
  spin.disabled = false;
  reset.disabled = false;
  sound.disabled = !audioSupported;
  updateSoundButton();
  void enableSound();
}

const gate = document.querySelector('#gate');
const gateForm = document.querySelector('#gate-form');
const gatePassword = document.querySelector('#gate-password');
const gateError = document.querySelector('#gate-error');
const gateKey = 'shushu-preview-unlocked';

function openPreview() {
  gate.hidden = true;
  for (const element of document.querySelectorAll('header, #view, footer')) element.inert = false;
  start().catch((error) => {
    status.textContent = '3Dモデルを表示できませんでした。WebGLに対応したブラウザで再読み込みしてください。';
    console.error(error);
  });
}

gateForm.addEventListener('submit', (event) => {
  event.preventDefault();
  // The preview prompt does not provide server-side access control.
  if (gatePassword.value !== '0123') {
    gateError.textContent = 'パスワードが違います。';
    gatePassword.setAttribute('aria-invalid', 'true');
    gatePassword.focus();
    gatePassword.select();
    return;
  }
  gatePassword.value = '';
  try { sessionStorage.setItem(gateKey, 'yes'); } catch {}
  openPreview();
});

let unlocked = false;
try { unlocked = sessionStorage.getItem(gateKey) === 'yes'; } catch {}
if (unlocked) openPreview();
else {
  gateForm.querySelector('button').disabled = false;
  gatePassword.focus();
}
