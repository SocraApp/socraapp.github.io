import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

export async function mountSculpture(container, motion) {
  const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true });
  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, .1, 16);
  const repaired = container.dataset.sculpture === 'kintsugi';

  renderer.setClearColor(0, 0);
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.65));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = .91;
  renderer.domElement.setAttribute('aria-hidden', 'true');

  let model;
  try {
    const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
    model = (await loader.loadAsync(`/assets/home/${container.dataset.sculpture}.glb`)).scene;
  } catch (error) {
    renderer.dispose();
    throw error;
  }

  if (repaired) {
    const generator = new THREE.PMREMGenerator(renderer);
    const room = new RoomEnvironment();
    scene.environment = generator.fromScene(room, .05).texture;
    scene.environmentIntensity = .31;
    room.dispose();
    generator.dispose();
  }

  const key = new THREE.DirectionalLight(repaired ? 0xffdfb8 : 0xffebd9, 2.2);
  key.position.set(-1.62, 2.2, 1.55);
  const rim = new THREE.DirectionalLight(0xe4ebff, 1.08);
  rim.position.set(1.3, 1.7, -.15);
  const fill = new THREE.HemisphereLight(0xe7e3dc, 0x515057, .44);
  scene.add(model, key, rim, fill);

  const posterHeight = .97;
  const posterRatio = 1050 / 1180;
  let visible = true;
  let lost = false;
  let requested = false;

  function render() {
    requested = false;
    if (!visible || !motion.matches || lost) return;
    renderer.render(scene, camera);
    container.setAttribute('data-live', '');
  }

  function requestRender() {
    if (requested || !visible || lost) return;
    requested = true;
    requestAnimationFrame(render);
  }

  function resize() {
    const { clientWidth: width, clientHeight: height } = container;
    if (!width || !height) return;
    const ratio = width / height;
    const viewHeight = posterHeight * Math.max(1, posterRatio / ratio);
    const viewWidth = ratio * viewHeight;
    camera.left = -viewWidth + posterHeight * posterRatio / 2;
    camera.right = posterHeight * posterRatio / 2;
    camera.bottom = -posterHeight / 2;
    camera.top = viewHeight - posterHeight / 2;
    camera.position.z = 4;
    camera.updateProjectionMatrix();
    renderer.setSize(width, height, false);
    requestRender();
  }

  container.append(renderer.domElement);
  new ResizeObserver(resize).observe(container);
  new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    requestRender();
  }).observe(container);
  resize();

  renderer.domElement.addEventListener('webglcontextlost', event => {
    event.preventDefault();
    lost = true;
    container.removeAttribute('data-live');
  });
  renderer.domElement.addEventListener('webglcontextrestored', () => {
    lost = false;
    requestRender();
  });

  window.addEventListener('pointermove', event => {
    if (event.pointerType !== 'mouse' || !motion.matches || !visible) return;
    model.rotation.y = (event.clientX / innerWidth - .5) * .12;
    model.rotation.x = (event.clientY / innerHeight - .5) * .06;
    requestRender();
  }, { passive: true });

  motion.addEventListener('change', () => {
    if (motion.matches) requestRender();
    else container.removeAttribute('data-live');
  });
}
