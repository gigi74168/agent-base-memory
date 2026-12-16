// Visionneuse 3D d'Agent Base Memory : three.js (MIT) + ses chargeurs glTF, OBJ, STL, 3MF, PLY.
// Construite dans public/vendor/viewer3d.js par scripts/build-editors.mjs. Tout se passe dans le navigateur.
import {
  Scene, PerspectiveCamera, WebGLRenderer, HemisphereLight, DirectionalLight, AmbientLight, Box3, Vector3, Mesh,
  MeshStandardMaterial, Group, GridHelper, Color, SRGBColorSpace, ACESFilmicToneMapping, DoubleSide, Points, PointsMaterial,
} from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js';
import { MTLLoader } from 'three/examples/jsm/loaders/MTLLoader.js';
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js';
import { PLYLoader } from 'three/examples/jsm/loaders/PLYLoader.js';
import { ThreeMFLoader } from 'three/examples/jsm/loaders/3MFLoader.js';

export const FORMATS = ['glb', 'gltf', 'obj', 'stl', '3mf', 'ply'];

function plain(color) {
  return new MeshStandardMaterial({ color, metalness: 0.1, roughness: 0.55, side: DoubleSide });
}

async function exists(url) {
  try { return (await fetch(url, { method: 'HEAD', credentials: 'same-origin' })).ok; } catch { return false; }
}

// Charge le modèle et renvoie un Object3D. url : adresse du fichier ; ext : extension en minuscules.
async function loadModel(url, ext, color) {
  if (ext === 'glb' || ext === 'gltf') return (await new GLTFLoader().loadAsync(url)).scene;
  if (ext === 'obj') {
    const loader = new OBJLoader();
    const mtl = url.replace(/\.obj$/i, '.mtl');
    if (await exists(mtl)) {
      const materials = await new MTLLoader().setResourcePath(url.slice(0, url.lastIndexOf('/') + 1)).loadAsync(mtl).catch(() => null);
      if (materials) { materials.preload(); loader.setMaterials(materials); }
    }
    const obj = await loader.loadAsync(url);
    if (!loader.materials) obj.traverse((o) => { if (o.isMesh) o.material = plain(color); });
    return obj;
  }
  if (ext === 'stl') {
    const geo = await new STLLoader().loadAsync(url);
    geo.computeVertexNormals();
    const mesh = new Mesh(geo, geo.hasColors ? new MeshStandardMaterial({ vertexColors: true, roughness: 0.55 }) : plain(color));
    mesh.rotation.x = -Math.PI / 2; // les imprimantes 3D ont l'axe Z vers le haut
    return mesh;
  }
  if (ext === '3mf') {
    const group = await new ThreeMFLoader().loadAsync(url);
    group.rotation.x = -Math.PI / 2;
    group.traverse((o) => { if (o.isMesh && !o.material?.map && !o.geometry.attributes.color) o.material = plain(o.material?.color?.getHex?.() ?? color); });
    return group;
  }
  if (ext === 'ply') {
    const geo = await new PLYLoader().loadAsync(url);
    if (!geo.index) {
      // nuage de points
      return new Points(geo, new PointsMaterial({ size: 0.01, vertexColors: !!geo.attributes.color, color: geo.attributes.color ? 0xffffff : color }));
    }
    geo.computeVertexNormals();
    return new Mesh(geo, geo.attributes.color ? new MeshStandardMaterial({ vertexColors: true, roughness: 0.55 }) : plain(color));
  }
  throw new Error(`format non pris en charge : .${ext}`);
}

// Crée la visionneuse dans container. Renvoie { ready, reset(), setAutoRotate(b), info, destroy() }.
export function createViewer(container, url, ext, { color = 0xa78bfa, background = null, autoRotate = true } = {}) {
  const scene = new Scene();
  if (background) scene.background = new Color(background);
  const camera = new PerspectiveCamera(45, 1, 0.01, 1e7);
  const renderer = new WebGLRenderer({ antialias: true, alpha: !background, preserveDrawingBuffer: false });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.outputColorSpace = SRGBColorSpace;
  renderer.toneMapping = ACESFilmicToneMapping;
  renderer.domElement.style.display = 'block';
  renderer.domElement.style.width = '100%';
  renderer.domElement.style.height = '100%';
  renderer.domElement.style.touchAction = 'none';
  container.append(renderer.domElement);

  scene.add(new HemisphereLight(0xffffff, 0x444466, 1.4));
  scene.add(new AmbientLight(0xffffff, 0.25));
  const sun = new DirectionalLight(0xffffff, 2.2);
  sun.position.set(3, 5, 4);
  scene.add(sun);
  const back = new DirectionalLight(0xffffff, 0.8);
  back.position.set(-4, 2, -3);
  scene.add(back);

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.autoRotate = autoRotate;
  controls.autoRotateSpeed = 1.2;
  controls.addEventListener('start', () => { controls.autoRotate = false; });

  const root = new Group();
  scene.add(root);
  const home = { pos: new Vector3(0, 0, 3), target: new Vector3() };
  const info = { triangles: 0, size: null };

  const resize = () => {
    const w = container.clientWidth || 300;
    const h = container.clientHeight || 300;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  };
  const ro = new ResizeObserver(resize);
  ro.observe(container);
  resize();

  let raf = 0;
  let alive = true;
  const tick = () => {
    if (!alive) return;
    raf = requestAnimationFrame(tick);
    controls.update();
    renderer.render(scene, camera);
  };
  tick();

  function frame(obj) {
    const box = new Box3().setFromObject(obj);
    const size = box.getSize(new Vector3());
    const center = box.getCenter(new Vector3());
    obj.position.sub(center); // centre le modèle
    const radius = Math.max(size.x, size.y, size.z) * 0.5 || 1;
    const dist = radius / Math.sin((camera.fov * Math.PI) / 360) * 1.15;
    home.pos.set(dist * 0.75, dist * 0.5, dist * 0.9);
    home.target.set(0, 0, 0);
    camera.near = dist / 1000;
    camera.far = dist * 1000;
    camera.updateProjectionMatrix();
    const grid = new GridHelper(radius * 4, 20, 0x888888, 0x444444);
    grid.position.y = -size.y / 2;
    grid.material.transparent = true;
    grid.material.opacity = 0.25;
    scene.add(grid);
    info.size = { x: size.x, y: size.y, z: size.z };
    reset();
  }

  function reset() {
    camera.position.copy(home.pos);
    controls.target.copy(home.target);
    controls.update();
  }

  const ready = loadModel(url, ext, color).then((obj) => {
    if (!alive) return info;
    root.add(obj);
    obj.traverse((o) => {
      if (!o.isMesh) return;
      const g = o.geometry;
      info.triangles += g.index ? g.index.count / 3 : (g.attributes.position?.count || 0) / 3;
    });
    info.triangles = Math.round(info.triangles);
    let points = 0;
    obj.traverse((o) => { if (o.isPoints || o.isLine) points += o.geometry?.attributes.position?.count || 0; });
    if (!info.triangles && !points) throw new Error('aucune forme trouvée dans le fichier');
    frame(root);
    return info;
  });

  return {
    ready,
    info,
    reset,
    setAutoRotate(on) { controls.autoRotate = !!on; },
    get autoRotate() { return controls.autoRotate; },
    destroy() {
      alive = false;
      cancelAnimationFrame(raf);
      ro.disconnect();
      controls.dispose();
      scene.traverse((o) => {
        o.geometry?.dispose?.();
        const mats = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
        for (const m of mats) { for (const v of Object.values(m)) if (v?.isTexture) v.dispose(); m.dispose?.(); }
      });
      renderer.dispose();
      renderer.forceContextLoss?.();
      renderer.domElement.remove();
    },
  };
}
