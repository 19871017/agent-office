import {useEffect, useLayoutEffect, useRef, useState} from 'react';
import {
  continueRender,
  delayRender,
  Easing,
  Interactive,
  interpolate,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
} from 'remotion';
import * as THREE from 'three';
import {RoomEnvironment} from 'three/examples/jsm/environments/RoomEnvironment.js';
import {GLTFLoader} from 'three/examples/jsm/loaders/GLTFLoader.js';
import {FONT_MONO, FONT_SANS} from '../components/CinemaBackdrop';

export type True3DStudioProps = {
  readonly captionTag: string;
  readonly captionText: string;
};

type PlaceOpts = {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly ry?: number;
  readonly targetW?: number;
  readonly targetH?: number;
  readonly targetD?: number;
  readonly uniform?: boolean;
};

function placeNormalizedGlb(
  parent: THREE.Group,
  template: THREE.Object3D,
  opts: PlaceOpts,
): THREE.Box3 | null {
  const model = template.clone(true);
  const holder = new THREE.Group();
  holder.add(model);
  if (opts.ry) model.rotation.y = opts.ry;
  holder.updateMatrixWorld(true);

  const box = new THREE.Box3().setFromObject(model);
  const size = new THREE.Vector3();
  box.getSize(size);
  if (size.x < 1e-4 || size.y < 1e-4 || size.z < 1e-4) return null;

  if (opts.uniform) {
    const scale = opts.targetH
      ? opts.targetH / size.y
      : opts.targetW
        ? opts.targetW / size.x
        : 1;
    model.scale.multiplyScalar(scale);
  } else {
    model.scale.set(
      model.scale.x * (opts.targetW ? opts.targetW / size.x : 1),
      model.scale.y * (opts.targetH ? opts.targetH / size.y : 1),
      model.scale.z * (opts.targetD ? opts.targetD / size.z : 1),
    );
  }

  holder.updateMatrixWorld(true);
  const sBox = new THREE.Box3().setFromObject(model);
  const center = new THREE.Vector3();
  sBox.getCenter(center);
  model.position.x += opts.x - center.x;
  model.position.y += opts.y - sBox.min.y;
  model.position.z += opts.z - center.z;

  model.traverse((node) => {
    if ((node as THREE.Mesh).isMesh) {
      const mesh = node as THREE.Mesh;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
    }
  });

  parent.add(holder);
  holder.updateMatrixWorld(true);
  return new THREE.Box3().setFromObject(holder);
}

/**
 * 确定性伪随机函数，保证木地板拼花每帧完全一致
 */
function seeded(i: number): number {
  const x = Math.sin(i * 12.9898 + 78.233) * 43758.5453;
  return x - Math.floor(x);
}

function makeWoodPlankTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 1024;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#c89f72';
  ctx.fillRect(0, 0, 1024, 1024);

  const rows = 12;
  const rowH = 1024 / rows;
  const tones = ['#cfa87c', '#c39769', '#d6b288', '#ba8e61', '#cba277'];

  for (let r = 0; r < rows; r++) {
    const y = r * rowH;
    const offset = (r % 2) * 240 + seeded(r * 17) * 90;
    let x = -offset;
    let c = 0;
    while (x < 1024) {
      const plankW = 300 + seeded(r * 31 + c * 7) * 180;
      const col = tones[(r * 3 + c) % tones.length];
      ctx.fillStyle = col;
      ctx.fillRect(x, y, plankW, rowH);

      // 细腻木纹纤维线条
      ctx.strokeStyle = 'rgba(110, 72, 38, 0.11)';
      ctx.lineWidth = 1.4;
      for (let g = 0; g < 6; g++) {
        const gy = y + 10 + ((rowH - 20) / 6) * g + seeded(r * 13 + g) * 6;
        ctx.beginPath();
        ctx.moveTo(x + 6, gy);
        ctx.bezierCurveTo(
          x + plankW * 0.35,
          gy + (seeded(g + c) - 0.5) * 8,
          x + plankW * 0.7,
          gy + (seeded(g + r) - 0.5) * 8,
          x + plankW - 6,
          gy,
        );
        ctx.stroke();
      }

      // 错缝板间暗缝
      ctx.strokeStyle = 'rgba(72, 46, 24, 0.34)';
      ctx.lineWidth = 2.2;
      ctx.strokeRect(x, y, plankW, rowH);
      x += plankW;
      c++;
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(2.2, 1.6);
  return tex;
}

function makeRugTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#ddd7ce';
  ctx.fillRect(0, 0, 512, 512);

  // 编织斜纹肌理
  ctx.strokeStyle = 'rgba(120, 113, 108, 0.14)';
  ctx.lineWidth = 1;
  for (let i = 0; i < 512; i += 6) {
    ctx.beginPath();
    ctx.moveTo(0, i);
    ctx.lineTo(512, i);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i, 512);
    ctx.stroke();
  }

  // 极简现代双重边框
  ctx.strokeStyle = '#9ca3af';
  ctx.lineWidth = 12;
  ctx.strokeRect(24, 24, 464, 464);
  ctx.strokeStyle = '#c49a6c';
  ctx.lineWidth = 4;
  ctx.strokeRect(42, 42, 428, 428);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeCodeScreenTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#070d1c';
  ctx.fillRect(0, 0, 512, 256);

  // 顶栏
  ctx.fillStyle = '#0f172a';
  ctx.fillRect(0, 0, 512, 26);
  ['#ef4444', '#f59e0b', '#22c55e'].forEach((c, i) => {
    ctx.fillStyle = c;
    ctx.beginPath();
    ctx.arc(18 + i * 16, 13, 4.5, 0, Math.PI * 2);
    ctx.fill();
  });

  // 左侧目录栏
  ctx.fillStyle = '#0b1326';
  ctx.fillRect(0, 26, 108, 230);
  for (let i = 0; i < 10; i++) {
    ctx.fillStyle = i === 2 ? '#38bdf8' : '#334155';
    ctx.fillRect(14, 42 + i * 18, 56 + (i % 3) * 10, 7);
  }

  // 代码高亮行
  const cols = ['#7dd3fc', '#c084fc', '#34d399', '#fbbf24', '#e2e8f0'];
  for (let i = 0; i < 11; i++) {
    ctx.fillStyle = cols[i % cols.length];
    ctx.fillRect(128 + (i % 3) * 14, 42 + i * 17, 110 + ((i * 37) % 130), 7);
  }

  // 右下拓扑微型小图
  ctx.fillStyle = 'rgba(15, 23, 42, 0.9)';
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.5)';
  ctx.lineWidth = 2;
  ctx.fillRect(365, 145, 128, 92);
  ctx.strokeRect(365, 145, 128, 92);
  ctx.fillStyle = '#fbbf24';
  ctx.beginPath();
  ctx.arc(429, 168, 7, 0, Math.PI * 2);
  ctx.fill();
  ['#38bdf8', '#10b981', '#a78bfa'].forEach((c, idx) => {
    ctx.fillStyle = c;
    ctx.beginPath();
    ctx.arc(389 + idx * 40, 214, 6, 0, Math.PI * 2);
    ctx.fill();
  });

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeSkylineTexture(isNight: boolean): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;

  const grad = ctx.createLinearGradient(0, 0, 0, 512);
  if (isNight) {
    grad.addColorStop(0, '#071024');
    grad.addColorStop(0.55, '#132447');
    grad.addColorStop(1, '#1e293b');
  } else {
    grad.addColorStop(0, '#5ba4e5');
    grad.addColorStop(0.6, '#bae6fd');
    grad.addColorStop(1, '#fef3c7');
  }
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 512, 512);

  if (isNight) {
    // 微弱星点
    for (let i = 0; i < 36; i++) {
      ctx.fillStyle = `rgba(255,255,255,${0.3 + seeded(i + 9) * 0.6})`;
      ctx.fillRect(seeded(i * 3) * 500, seeded(i * 7) * 240, 2.5, 2.5);
    }
  } else {
    // 日间柔和暖阳光晕
    const sun = ctx.createRadialGradient(380, 110, 10, 380, 110, 140);
    sun.addColorStop(0, 'rgba(255, 250, 220, 0.95)');
    sun.addColorStop(1, 'rgba(255, 250, 220, 0)');
    ctx.fillStyle = sun;
    ctx.fillRect(0, 0, 512, 512);
  }

  // 城市天际线建筑剪影 + 夜间灯光窗户
  const buildings = [
    {x: 10, w: 68, h: 175},
    {x: 84, w: 54, h: 225},
    {x: 145, w: 82, h: 155},
    {x: 232, w: 62, h: 255},
    {x: 300, w: 74, h: 190},
    {x: 382, w: 58, h: 215},
    {x: 446, w: 60, h: 165},
  ];
  buildings.forEach((b, bi) => {
    ctx.fillStyle = isNight ? '#0a1222' : '#7ea5c4';
    ctx.fillRect(b.x, 512 - b.h, b.w, b.h);
    if (isNight) {
      for (let wy = 512 - b.h + 16; wy < 496; wy += 16) {
        for (let wx = b.x + 10; wx < b.x + b.w - 12; wx += 14) {
          if (seeded(bi * 100 + wy + wx) > 0.42) {
            ctx.fillStyle =
              seeded(wx * 3 + wy) > 0.7 ? 'rgba(125,211,252,0.72)' : 'rgba(253,224,71,0.82)';
            ctx.fillRect(wx, wy, 7, 9);
          }
        }
      }
    }
  });

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeClockDialTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#faf7f2';
  ctx.fillRect(0, 0, 512, 512);

  ctx.save();
  ctx.translate(256, 256);
  for (let i = 0; i < 12; i++) {
    ctx.save();
    ctx.rotate((i / 12) * Math.PI * 2);
    const major = i % 3 === 0;
    ctx.fillStyle = major ? '#1e293b' : '#94a3b8';
    ctx.fillRect(major ? -6 : -3, -218, major ? 12 : 6, major ? 34 : 18);
    ctx.restore();
  }
  ctx.restore();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

type SceneRig = {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  hemi: THREE.HemisphereLight;
  sunLight: THREE.DirectionalLight;
  deskLampLight: THREE.PointLight;
  pendantDeskLight: THREE.SpotLight;
  pendantPingLight: THREE.SpotLight;
  loungeFillLight: THREE.PointLight;
  coveLightMat: THREE.MeshStandardMaterial;
  pendantBulbMats: THREE.MeshStandardMaterial[];
  skyDayMat: THREE.MeshBasicMaterial;
  skyNightMat: THREE.MeshBasicMaterial;
  clockHourPivot: THREE.Group;
  clockMinPivot: THREE.Group;
  ball: THREE.Mesh;
  ballShadow: THREE.Mesh;
};

const True3DStudioInner = ({captionTag, captionText}: True3DStudioProps) => {
  const frame = useCurrentFrame();
  const {width, height} = useVideoConfig();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const rigRef = useRef<SceneRig | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let disposed = false;
    const handle = delayRender('Loading L-shaped WebGL studio & 5 GLBs', {
      timeoutInMilliseconds: 30000,
    });

    const renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: false,
      preserveDrawingBuffer: true,
      powerPreference: 'high-performance',
    });
    renderer.setSize(width, height, false);
    renderer.setPixelRatio(1);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#060a14');
    scene.fog = new THREE.Fog('#060a14', 18, 34);

    const pmrem = new THREE.PMREMGenerator(renderer);
    const roomEnv = new RoomEnvironment();
    const envRT = pmrem.fromScene(roomEnv, 0.04);
    roomEnv.dispose();
    scene.environment = envRT.texture;
    scene.environmentIntensity = 0.65;

    const camera = new THREE.PerspectiveCamera(28, width / height, 0.1, 80);

    // 灯光系统
    const hemi = new THREE.HemisphereLight('#e0f2fe', '#334155', 0.95);
    scene.add(hemi);

    const sunLight = new THREE.DirectionalLight('#fff5e6', 2.4);
    sunLight.position.set(4.5, 7.5, 5.2);
    sunLight.castShadow = true;
    sunLight.shadow.mapSize.set(2048, 2048);
    sunLight.shadow.camera.near = 1;
    sunLight.shadow.camera.far = 24;
    sunLight.shadow.camera.left = -5;
    sunLight.shadow.camera.right = 5;
    sunLight.shadow.camera.top = 5;
    sunLight.shadow.camera.bottom = -5;
    sunLight.shadow.bias = -0.0005;
    scene.add(sunLight);

    const deskLampLight = new THREE.PointLight('#ffbf69', 0, 3.6, 1.6);
    deskLampLight.position.set(0.45, 1.08, -1.25);
    scene.add(deskLampLight);

    const loungeFillLight = new THREE.PointLight('#ffd699', 0, 5.2, 1.5);
    loungeFillLight.position.set(-2.0, 2.0, 0.35);
    scene.add(loungeFillLight);

    const pendantDeskLight = new THREE.SpotLight('#ffcf87', 0, 7.5, Math.PI / 3.4, 0.55, 1.2);
    pendantDeskLight.position.set(-0.05, 2.2, -1.22);
    pendantDeskLight.target.position.set(-0.05, 0, -1.22);
    scene.add(pendantDeskLight);
    scene.add(pendantDeskLight.target);

    const pendantPingLight = new THREE.SpotLight('#ffe0a3', 0, 8.0, Math.PI / 3.2, 0.55, 1.2);
    pendantPingLight.position.set(1.98, 2.26, 0.55);
    pendantPingLight.target.position.set(1.98, 0, 0.55);
    scene.add(pendantPingLight);
    scene.add(pendantPingLight.target);

    // 创建纹理资源
    const woodTex = makeWoodPlankTexture();
    const rugTex = makeRugTexture();
    const codeTex = makeCodeScreenTexture();
    const skyDayTex = makeSkylineTexture(false);
    const skyNightTex = makeSkylineTexture(true);
    const dialTex = makeClockDialTexture();

    const studioGroup = new THREE.Group();
    scene.add(studioGroup);

    // 1. 低调深岩灰建筑底座 + 拼接橡木地板
    const baseMat = new THREE.MeshStandardMaterial({
      color: '#111827',
      roughness: 0.58,
      metalness: 0.25,
    });
    const base = new THREE.Mesh(new THREE.BoxGeometry(7.16, 0.32, 4.96), baseMat);
    base.position.set(0, -0.17, 0);
    base.receiveShadow = true;
    studioGroup.add(base);

    const floorMat = new THREE.MeshStandardMaterial({
      map: woodTex,
      roughness: 0.52,
      metalness: 0.04,
    });
    const floor = new THREE.Mesh(new THREE.BoxGeometry(6.8, 0.03, 4.6), floorMat);
    floor.position.set(0, -0.015, 0);
    floor.receiveShadow = true;
    studioGroup.add(floor);

    // 2. 西侧编织休闲地毯
    const rug = new THREE.Mesh(
      new THREE.BoxGeometry(2.35, 0.014, 2.65),
      new THREE.MeshStandardMaterial({map: rugTex, roughness: 0.92, metalness: 0.01}),
    );
    rug.position.set(-2.02, 0.007, 0.3);
    rug.receiveShadow = true;
    studioGroup.add(rug);

    // 3. L 型剖面建筑墙体（暖白哑光艺术灰泥 + 深灰剖面封边）
    const wallMat = new THREE.MeshStandardMaterial({
      color: '#e5dfd5',
      roughness: 0.86,
      metalness: 0.02,
    });
    const capMat = new THREE.MeshStandardMaterial({
      color: '#1e293b',
      roughness: 0.45,
      metalness: 0.3,
    });
    const walnutMat = new THREE.MeshStandardMaterial({
      color: '#6b4932',
      roughness: 0.62,
      metalness: 0.04,
    });
    const frameMetalMat = new THREE.MeshStandardMaterial({
      color: '#1e293b',
      roughness: 0.35,
      metalness: 0.68,
    });
    const brassMat = new THREE.MeshStandardMaterial({
      color: '#d4a359',
      roughness: 0.26,
      metalness: 0.84,
    });

    const addWallBlock = (x: number, y: number, z: number, w: number, h: number, d: number, mat = wallMat) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
      m.position.set(x, y, z);
      m.castShadow = true;
      m.receiveShadow = true;
      studioGroup.add(m);
      return m;
    };

    // 北墙分块构建（留出左窗 x=-2.22 与右窗 x=+2.22 的真实 3D 洞口）
    addWallBlock(0, 1.38, -2.3, 2.74, 2.76, 0.14); // 中央主墙段 [-1.37..1.37]
    addWallBlock(-3.26, 1.38, -2.3, 0.32, 2.76, 0.14); // 左端柱 [-3.42..-3.10]
    addWallBlock(3.26, 1.38, -2.3, 0.32, 2.76, 0.14); // 右端柱 [3.10..3.42]
    addWallBlock(-2.235, 0.41, -2.3, 1.73, 0.82, 0.14); // 左窗台下墙
    addWallBlock(-2.235, 2.51, -2.3, 1.73, 0.50, 0.14); // 左窗顶梁
    addWallBlock(2.235, 0.41, -2.3, 1.73, 0.82, 0.14); // 右窗台下墙
    addWallBlock(2.235, 2.51, -2.3, 1.73, 0.50, 0.14); // 右窗顶梁
    addWallBlock(0, 2.79, -2.3, 6.84, 0.06, 0.18, capMat); // 北墙顶檐封边

    // 西侧左墙（沿 x = -3.40）
    addWallBlock(-3.4, 1.38, 0, 0.14, 2.76, 4.6);
    addWallBlock(-3.4, 2.79, 0, 0.18, 0.06, 4.64, capMat);
    addWallBlock(-3.32, 0.06, 0, 0.04, 0.12, 4.56, capMat); // 西墙踢脚线
    addWallBlock(0, 0.06, -2.22, 6.76, 0.12, 0.04, capMat); // 北墙踢脚线

    // 4. 北墙中央 15 根胡桃木竖条格栅 + 顶部隐藏式洗墙灯槽
    for (let i = -7; i <= 7; i++) {
      addWallBlock(i * 0.17, 1.36, -2.21, 0.06, 2.48, 0.04, walnutMat);
    }
    const coveLightMat = new THREE.MeshStandardMaterial({
      color: '#fde68a',
      emissive: '#fbbf24',
      emissiveIntensity: 0.15,
      roughness: 0.2,
    });
    const coveStrip = new THREE.Mesh(new THREE.BoxGeometry(2.58, 0.04, 0.04), coveLightMat);
    coveStrip.position.set(0, 2.62, -2.19);
    studioGroup.add(coveStrip);

    // 5. 嵌入式双扇落地窗 + 昼夜渐变城市天际线
    const skyDayMat = new THREE.MeshBasicMaterial({map: skyDayTex});
    const skyNightMat = new THREE.MeshBasicMaterial({
      map: skyNightTex,
      transparent: true,
      opacity: 0,
      depthWrite: false,
    });
    for (const wx of [-2.235, 2.235]) {
      const skyD = new THREE.Mesh(new THREE.PlaneGeometry(1.68, 1.44), skyDayMat);
      skyD.position.set(wx, 1.54, -2.35);
      studioGroup.add(skyD);
      const skyN = new THREE.Mesh(new THREE.PlaneGeometry(1.68, 1.44), skyNightMat);
      skyN.position.set(wx, 1.54, -2.342);
      studioGroup.add(skyN);
      // 窗框与十字格栅
      addWallBlock(wx, 0.84, -2.3, 1.73, 0.05, 0.18, frameMetalMat);
      addWallBlock(wx, 2.24, -2.3, 1.73, 0.05, 0.18, frameMetalMat);
      addWallBlock(wx - 0.85, 1.54, -2.3, 0.05, 1.44, 0.18, frameMetalMat);
      addWallBlock(wx + 0.85, 1.54, -2.3, 0.05, 1.44, 0.18, frameMetalMat);
      addWallBlock(wx, 1.54, -2.3, 0.035, 1.4, 0.1, frameMetalMat);
      addWallBlock(wx, 1.54, -2.3, 1.68, 0.035, 0.1, frameMetalMat);
    }

    // 6. 中央胡桃木墙上的真实 3D 黄铜边框挂钟（避开吊灯投影视线）
    const clockGroup = new THREE.Group();
    clockGroup.position.set(0, 1.94, -2.15);
    studioGroup.add(clockGroup);

    const rim = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.28, 0.045, 48), brassMat);
    rim.rotation.x = Math.PI / 2;
    rim.castShadow = true;
    clockGroup.add(rim);

    const dial = new THREE.Mesh(
      new THREE.CircleGeometry(0.25, 48),
      new THREE.MeshStandardMaterial({map: dialTex, roughness: 0.4}),
    );
    dial.position.z = 0.024;
    clockGroup.add(dial);

    const handMat = new THREE.MeshStandardMaterial({color: '#0f172a', roughness: 0.3});
    const clockHourPivot = new THREE.Group();
    clockHourPivot.position.z = 0.03;
    const hHand = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.13, 0.01), handMat);
    hHand.position.y = 0.055;
    clockHourPivot.add(hHand);
    clockGroup.add(clockHourPivot);

    const clockMinPivot = new THREE.Group();
    clockMinPivot.position.z = 0.036;
    const mHand = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.185, 0.01), handMat);
    mHand.position.y = 0.08;
    clockMinPivot.add(mHand);
    clockGroup.add(clockMinPivot);

    const pin = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.02, 20), brassMat);
    pin.rotation.x = Math.PI / 2;
    pin.position.z = 0.038;
    clockGroup.add(pin);

    // 7. 西侧左墙上 2 幅极简几何装饰画
    const artColors = ['#1e3a5f', '#c26d53'];
    [-0.1, 0.95].forEach((az, idx) => {
      const f = addWallBlock(-3.31, 1.56, az, 0.03, 0.72, 0.56, walnutMat);
      f.castShadow = false;
      const canvasArt = new THREE.Mesh(
        new THREE.BoxGeometry(0.012, 0.62, 0.46),
        new THREE.MeshStandardMaterial({color: '#f5f2eb', roughness: 0.8}),
      );
      canvasArt.position.set(-3.29, 1.56, az);
      studioGroup.add(canvasArt);
      const shapeArt = new THREE.Mesh(
        new THREE.CylinderGeometry(0.14, 0.14, 0.014, 32),
        new THREE.MeshStandardMaterial({color: artColors[idx], roughness: 0.65}),
      );
      shapeArt.rotation.z = Math.PI / 2;
      shapeArt.position.set(-3.285, 1.56, az);
      studioGroup.add(shapeArt);
    });

    // 8. 休闲区极简胡桃木小圆边几 + 陶瓷咖啡杯
    const sideTableTop = new THREE.Mesh(
      new THREE.CylinderGeometry(0.28, 0.28, 0.035, 36),
      walnutMat,
    );
    sideTableTop.position.set(-1.68, 0.44, 1.42);
    sideTableTop.castShadow = true;
    sideTableTop.receiveShadow = true;
    studioGroup.add(sideTableTop);
    const sideTableLeg = new THREE.Mesh(
      new THREE.CylinderGeometry(0.035, 0.045, 0.43, 20),
      frameMetalMat,
    );
    sideTableLeg.position.set(-1.68, 0.215, 1.42);
    sideTableLeg.castShadow = true;
    studioGroup.add(sideTableLeg);
    const sideTableBase = new THREE.Mesh(
      new THREE.CylinderGeometry(0.18, 0.18, 0.025, 28),
      frameMetalMat,
    );
    sideTableBase.position.set(-1.68, 0.012, 1.42);
    studioGroup.add(sideTableBase);
    const mug = new THREE.Mesh(
      new THREE.CylinderGeometry(0.045, 0.04, 0.09, 20),
      new THREE.MeshStandardMaterial({color: '#f8fafc', roughness: 0.25}),
    );
    mug.position.set(-1.64, 0.502, 1.4);
    mug.castShadow = true;
    studioGroup.add(mug);

    // 9. 两盏悬吊哑光奶油灯罩 + 黄铜极简吊灯
    const pendantBulbMats: THREE.MeshStandardMaterial[] = [];
    const shadeMat = new THREE.MeshStandardMaterial({
      color: '#f3ede2',
      roughness: 0.42,
      metalness: 0.08,
    });
    const addPendant = (px: number, py: number, pz: number) => {
      const rod = new THREE.Mesh(
        new THREE.CylinderGeometry(0.012, 0.012, 2.95 - py, 16),
        brassMat,
      );
      rod.position.set(px, py + (2.95 - py) / 2, pz);
      studioGroup.add(rod);

      const shade = new THREE.Mesh(
        new THREE.ConeGeometry(0.24, 0.14, 36, 1, false),
        shadeMat,
      );
      shade.position.set(px, py, pz);
      shade.castShadow = true;
      studioGroup.add(shade);

      const bMat = new THREE.MeshStandardMaterial({
        color: '#fef3c7',
        emissive: '#fbbf24',
        emissiveIntensity: 0.2,
        roughness: 0.2,
      });
      pendantBulbMats.push(bMat);
      const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.055, 20, 20), bMat);
      bulb.position.set(px, py - 0.06, pz);
      studioGroup.add(bulb);
    };
    addPendant(-0.05, 2.54, -1.04);
    addPendant(1.98, 2.5, 0.55);

    // 10. 乒乓球动态抛物线小白球
    const ball = new THREE.Mesh(
      new THREE.SphereGeometry(0.042, 24, 24),
      new THREE.MeshStandardMaterial({
        color: '#ffffff',
        emissive: '#fef3c7',
        emissiveIntensity: 0.3,
        roughness: 0.2,
      }),
    );
    ball.castShadow = true;
    studioGroup.add(ball);

    const ballShadow = new THREE.Mesh(
      new THREE.CircleGeometry(0.048, 20),
      new THREE.MeshBasicMaterial({color: '#090d16', transparent: true, opacity: 0.35}),
    );
    ballShadow.rotation.x = -Math.PI / 2;
    ballShadow.position.set(1.98, 0.85, 0.55);
    studioGroup.add(ballShadow);

    rigRef.current = {
      renderer,
      scene,
      camera,
      hemi,
      sunLight,
      deskLampLight,
      pendantDeskLight,
      pendantPingLight,
      loungeFillLight,
      coveLightMat,
      pendantBulbMats,
      skyDayMat,
      skyNightMat,
      clockHourPivot,
      clockMinPivot,
      ball,
      ballShadow,
    };

    const loader = new GLTFLoader();
    const loadOne = (file: string) =>
      new Promise<THREE.Object3D | null>((resolve) => {
        loader.load(
          staticFile(`models/${file}`),
          (gltf) => resolve(gltf.scene || null),
          undefined,
          () => resolve(null),
        );
      });

    Promise.all([
      loadOne('deskSet.glb'),
      loadOne('chairDesk.glb'),
      loadOne('loungeSofaLong.glb'),
      loadOne('pingPongTable.glb'),
      loadOne('pottedPlant.glb'),
    ]).then(([deskSet, chairDesk, sofa, pingpong, plant]) => {
      if (disposed) return;

      if (deskSet) {
        const dBox = placeNormalizedGlb(studioGroup, deskSet, {
          x: -0.05,
          y: 0,
          z: -1.32,
          ry: 0,
          uniform: true,
          targetH: 1.32,
        });
        // 为风格 A 曲面显示器精准贴合发光 AgentOffice 代码屏幕
        if (dBox) {
          const curvedGeo = new THREE.CylinderGeometry(
            2.1,
            2.1,
            0.31,
            32,
            1,
            true,
            Math.PI - 0.19,
            0.38,
          );
          const monitorOverlay = new THREE.Mesh(
            curvedGeo,
            new THREE.MeshBasicMaterial({
              map: codeTex,
              toneMapped: false,
              side: THREE.DoubleSide,
            }),
          );
          // 弧形背对 +Z 凸出，内凹面向前方（ry: 0 使圆弧开口朝向 +Z 座位）
          monitorOverlay.position.set(-0.14, 1.075, 0.65);
          studioGroup.add(monitorOverlay);
        }
      }
      if (chairDesk) {
        placeNormalizedGlb(studioGroup, chairDesk, {
          x: -0.05,
          y: 0,
          z: -0.4,
          ry: Math.PI + 0.22,
          uniform: true,
          targetH: 1.02,
        });
      }
      if (sofa) {
        placeNormalizedGlb(studioGroup, sofa, {
          x: -2.62,
          y: 0,
          z: 0.28,
          ry: Math.PI / 2,
          uniform: true,
          targetH: 0.84,
        });
      }
      if (pingpong) {
        placeNormalizedGlb(studioGroup, pingpong, {
          x: 1.98,
          y: 0,
          z: 0.55,
          ry: -0.14,
          uniform: true,
          targetH: 0.84,
        });
      }
      if (plant) {
        placeNormalizedGlb(studioGroup, plant, {
          x: -2.84,
          y: 0,
          z: -1.72,
          ry: 0.35,
          uniform: true,
          targetH: 1.48,
        });
        placeNormalizedGlb(studioGroup, plant, {
          x: 2.86,
          y: 0,
          z: -1.72,
          ry: -0.75,
          uniform: true,
          targetH: 1.36,
        });
      }

      setReady(true);
      continueRender(handle);
    });

    return () => {
      disposed = true;
      [woodTex, rugTex, codeTex, skyDayTex, skyNightTex, dialTex].forEach((t) => t.dispose());
      envRT.dispose();
      pmrem.dispose();
      renderer.dispose();
      rigRef.current = null;
    };
  }, [width, height]);

  // 昼夜时间推演：13:30 午后明澈斜阳 -> 20:50 暮色暖光自动点亮
  const simulatedHour = interpolate(frame, [10, 168], [13.5, 20.8], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: Easing.bezier(0.35, 0, 0.2, 1),
  });
  const lampsOn = simulatedHour >= 17.5;
  const lampFactor = interpolate(simulatedHour, [17.2, 18.6], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });

  useLayoutEffect(() => {
    const rig = rigRef.current;
    if (!rig || !ready) return;

    // 长焦建筑镜头低角度平稳推镜
    const az = interpolate(frame, [0, 194], [0.44, 0.08], {
      extrapolateLeft: 'clamp',
      extrapolateRight: 'clamp',
      easing: Easing.bezier(0.25, 0.1, 0.25, 1),
    });
    const dist = interpolate(frame, [0, 194], [12.4, 10.6], {
      extrapolateLeft: 'clamp',
      extrapolateRight: 'clamp',
      easing: Easing.bezier(0.22, 1, 0.36, 1),
    });
    const polar = interpolate(frame, [0, 194], [0.38, 0.31], {
      extrapolateLeft: 'clamp',
      extrapolateRight: 'clamp',
    });

    const cx = Math.sin(az) * Math.cos(polar) * dist;
    const cy = 0.65 + Math.sin(polar) * dist;
    const cz = Math.cos(az) * Math.cos(polar) * dist;
    rig.camera.position.set(cx, cy, cz);
    rig.camera.lookAt(-0.15, 0.72, -0.35);

    // 昼夜照明融合
    rig.hemi.intensity = interpolate(lampFactor, [0, 1], [1.05, 0.26]);
    rig.sunLight.intensity = interpolate(lampFactor, [0, 1], [2.45, 0.35]);
    rig.sunLight.color.set(lampFactor > 0.5 ? '#60a5fa' : '#fff5e6');
    rig.scene.environmentIntensity = interpolate(lampFactor, [0, 1], [0.72, 0.28]);

    rig.skyDayMat.opacity = 1 - lampFactor;
    rig.skyNightMat.opacity = lampFactor;

    rig.deskLampLight.intensity = lampFactor * 3.8;
    rig.loungeFillLight.intensity = lampFactor * 4.2;
    rig.pendantDeskLight.intensity = lampFactor * 8.5;
    rig.pendantPingLight.intensity = lampFactor * 8.2;
    rig.coveLightMat.emissiveIntensity = 0.12 + lampFactor * 2.1;
    rig.pendantBulbMats.forEach((m) => {
      m.emissiveIntensity = 0.2 + lampFactor * 2.5;
    });

    // 真实 3D 挂钟指针
    rig.clockHourPivot.rotation.z = -((simulatedHour % 12) / 12) * Math.PI * 2;
    rig.clockMinPivot.rotation.z = -(simulatedHour * Math.PI * 2);

    // 乒乓球对打轨迹（沿 -0.14 rad 球台方向）
    const rallyT = frame * 0.16;
    const localX = Math.sin(rallyT) * 0.72;
    const localZ = Math.cos(rallyT * 0.7) * 0.22;
    const bx = 1.98 + localX * Math.cos(-0.14) + localZ * Math.sin(-0.14);
    const bz = 0.55 - localX * Math.sin(-0.14) + localZ * Math.cos(-0.14);
    const by = 0.87 + Math.abs(Math.cos(rallyT * 2)) * 0.24;
    rig.ball.position.set(bx, by, bz);
    rig.ballShadow.position.set(bx, 0.848, bz);

    rig.renderer.render(rig.scene, rig.camera);
  }, [frame, ready, lampFactor, simulatedHour]);

  const hh = Math.floor(simulatedHour);
  const mm = Math.round((simulatedHour - hh) * 60) % 60;
  const timeText = `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
  const hourDeg = ((simulatedHour % 12) / 12) * 360;
  const minuteDeg = (simulatedHour * 360) % 360;

  return (
    <div style={{position: 'relative', width: '100%', height: '100%', backgroundColor: '#060a14'}}>
      <canvas
        ref={canvasRef}
        width={width}
        height={height}
        style={{display: 'block', width: '100%', height: '100%'}}
      />

      {/* 右上角时钟 + 自动灯光胶囊 */}
      <div
        style={{
          position: 'absolute',
          top: 52,
          right: 72,
          display: 'flex',
          alignItems: 'center',
          gap: 16,
          padding: '12px 24px',
          borderRadius: 999,
          backgroundColor: lampsOn ? 'rgba(120, 53, 15, 0.78)' : 'rgba(15, 23, 42, 0.8)',
          border: lampsOn
            ? '1.5px solid rgba(251, 191, 36, 0.65)'
            : '1.5px solid rgba(56, 189, 248, 0.42)',
          boxShadow: lampsOn ? '0 0 30px rgba(245, 158, 11, 0.35)' : '0 14px 30px rgba(0,0,0,0.4)',
          fontFamily: FONT_SANS,
        }}
      >
        <div
          style={{
            width: 34,
            height: 34,
            borderRadius: 999,
            border: '2px solid #e2e8f0',
            position: 'relative',
            backgroundColor: 'rgba(15,23,42,0.9)',
          }}
        >
          <div
            style={{
              position: 'absolute',
              left: '50%',
              top: '50%',
              width: 2.5,
              height: 10,
              backgroundColor: '#f8fafc',
              borderRadius: 2,
              transformOrigin: '50% 100%',
              translate: '-50% -100%',
              rotate: `${hourDeg}deg`,
            }}
          />
          <div
            style={{
              position: 'absolute',
              left: '50%',
              top: '50%',
              width: 2,
              height: 13,
              backgroundColor: '#fbbf24',
              borderRadius: 2,
              transformOrigin: '50% 100%',
              translate: '-50% -100%',
              rotate: `${minuteDeg}deg`,
            }}
          />
        </div>
        <span style={{fontFamily: FONT_MONO, fontSize: 23, fontWeight: 700, color: '#f8fafc'}}>
          {timeText}
        </span>
        <span style={{fontSize: 19, fontWeight: 600, color: lampsOn ? '#fde68a' : '#7dd3fc'}}>
          {lampsOn ? '💡 暮色暖光自动点亮' : '☀️ 日间自然日光'}
        </span>
      </div>

      {/* 左下角极简字幕条 */}
      <div
        style={{
          position: 'absolute',
          left: 72,
          bottom: 52,
          display: 'flex',
          alignItems: 'center',
          gap: 18,
          padding: '14px 26px',
          borderRadius: 18,
          backgroundColor: 'rgba(7, 11, 22, 0.8)',
          border: '1px solid rgba(148, 163, 184, 0.25)',
          fontFamily: FONT_SANS,
          opacity: interpolate(frame, [8, 26], [0, 1], {
            extrapolateLeft: 'clamp',
            extrapolateRight: 'clamp',
          }),
        }}
      >
        <span
          style={{
            padding: '5px 14px',
            borderRadius: 999,
            backgroundColor: 'rgba(245, 158, 11, 0.2)',
            border: '1px solid rgba(251, 191, 36, 0.5)',
            color: '#fde68a',
            fontFamily: FONT_MONO,
            fontSize: 16,
            fontWeight: 700,
          }}
        >
          {captionTag}
        </span>
        <Interactive.Div
          name="True 3D Studio Caption"
          style={{fontSize: 28, fontWeight: 600, color: '#f8fafc'}}
        >
          {captionText}
        </Interactive.Div>
      </div>
    </div>
  );
};

export const True3DStudioShowcase = Interactive.create({
  Component: True3DStudioInner,
  layout: 'absolute-fill',
  schema: {
    ...Interactive.backgroundSchema,
    captionTag: {type: 'string', default: '03 / WEBGL 3D STUDIO', description: '底部章节标'},
    captionText: {
      type: 'string',
      default: '风格 A 高精 PBR 模型 · 昼夜自动环境光 · 闲暇乒乓球实时对打',
      description: '底部解说字幕',
    },
  },
});
