import * as THREE from 'three';

const vertex = /* glsl */ `
uniform sampler2D uDepth;
uniform vec2 uShift;
uniform vec2 uCrop;
uniform vec2 uOrigin;
varying vec2 vPhoto;

void main() {
  vPhoto = uOrigin + uv * uCrop;
  float z = pow(texture2D(uDepth, vPhoto).r, 1.25);
  vec2 relief = position.xy * (1.018 + .023 * z) + uShift * (.96 * z - .08);
  gl_Position = vec4(relief, .44 - z * .82, 1.);
}
`;

const fragment = /* glsl */ `
uniform sampler2D uPhoto;
uniform sampler2D uGold;
uniform float uGlow;
varying vec2 vPhoto;

void main() {
  vec3 color = texture2D(uPhoto, vPhoto).rgb;
  float light = texture2D(uGold, vPhoto).a * uGlow;
  color += vec3(1., .34, .051) * light;
  gl_FragColor = vec4(color, 1.);
  #include <colorspace_fragment>
}
`;

export async function mountDepthCamera(container, motion) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'default' });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.55));
  renderer.setClearColor(0x121110);
  renderer.domElement.className = 'depth-camera';
  renderer.domElement.setAttribute('aria-hidden', 'true');

  const poster = container.querySelector('img');
  const gold = container.querySelector('.fault-glow');
  const loader = new THREE.TextureLoader();
  const neutral = new THREE.DataTexture(new Uint8Array([0, 0, 0, 0]), 1, 1);
  neutral.needsUpdate = true;

  let textures;
  try {
    textures = await Promise.all([
      loader.loadAsync(poster.currentSrc || poster.src),
      loader.loadAsync(container.dataset.depth),
      gold ? loader.loadAsync(gold.currentSrc || gold.src) : neutral
    ]);
  } catch (error) {
    renderer.dispose();
    throw error;
  }
  const [photo, depth, goldMask] = textures;
  photo.colorSpace = THREE.SRGBColorSpace;
  photo.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy());
  const scene = new THREE.Scene();
  const camera = new THREE.Camera();
  const target = new THREE.Vector2();
  const shift = new THREE.Vector2();
  const material = new THREE.ShaderMaterial({
    uniforms: {
      uPhoto: { value: photo },
      uDepth: { value: depth },
      uGold: { value: goldMask },
      uGlow: { value: 0 },
      uShift: { value: shift },
      uCrop: { value: new THREE.Vector2(1, 1) },
      uOrigin: { value: new THREE.Vector2() }
    },
    vertexShader: vertex,
    fragmentShader: fragment
  });
  const sheet = new THREE.Mesh(new THREE.PlaneGeometry(2, 2, 144, 84), material);
  sheet.frustumCulled = false;
  scene.add(sheet);
  container.prepend(renderer.domElement);

  let task = 0;
  let present = true;
  let lost = false;
  let last = performance.now();

  function render(now) {
    task = 0;
    if (!present || lost || !motion.matches || document.hidden) return;
    const damping = 1 - Math.exp(-Math.min(now - last, 32) / 90);
    last = now;
    shift.lerp(target, damping);
    if (gold) {
      const wave = (1 - Math.cos(now * .0015)) * .5;
      const flicker = .5 + .5 * Math.cos(now * .0043 + 1.6 * Math.sin(now * .002));
      material.uniforms.uGlow.value = .13 + wave * .58 + wave * flicker * .25;
    }
    renderer.render(scene, camera);
    container.setAttribute('data-live', '');
    if (gold || shift.distanceToSquared(target) > .0000001) requestFrame();
  }

  function requestFrame() {
    if (!task && present && !lost && motion.matches && !document.hidden) task = requestAnimationFrame(render);
  }

  function resize() {
    const { clientWidth: width, clientHeight: height } = container;
    if (!width || !height) return;
    const aspect = photo.image.width / photo.image.height;
    const fullWidth = Math.max(width, height * aspect);
    const fullHeight = fullWidth / aspect;
    const crop = material.uniforms.uCrop.value.set(width / fullWidth, height / fullHeight);
    const position = Number(getComputedStyle(container).getPropertyValue('--plate-position'));
    material.uniforms.uOrigin.value.set((1 - crop.x) * position, (1 - crop.y) * .5);
    renderer.setSize(width, height, false);
    requestFrame();
  }

  new ResizeObserver(resize).observe(container);
  new IntersectionObserver(([entry]) => {
    present = entry.isIntersecting;
    requestFrame();
  }).observe(container);
  resize();

  renderer.domElement.addEventListener('webglcontextlost', event => {
    event.preventDefault();
    lost = true;
    container.removeAttribute('data-live');
  });
  renderer.domElement.addEventListener('webglcontextrestored', () => {
    lost = false;
    requestFrame();
  });

  window.addEventListener('pointermove', event => {
    if (event.pointerType !== 'mouse' || !present) return;
    target.set((event.clientX / innerWidth - .5) * -.052, (event.clientY / innerHeight - .5) * .030);
    requestFrame();
  }, { passive: true });

  document.documentElement.addEventListener('pointerleave', () => {
    target.set(0, 0);
    requestFrame();
  });
  document.addEventListener('visibilitychange', requestFrame);
  motion.addEventListener('change', () => {
    if (motion.matches) requestFrame();
    else container.removeAttribute('data-live');
  });
}
