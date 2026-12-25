import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { resolvePaperGeometry } from '../core/cursiveEngine';
import type {
  CalibrationState,
  Magnet,
  MotionSegment,
  PageSlice,
  PaperConfig,
  PreviewColorScheme,
  PreviewVisibility,
  PrinterProfile,
} from '../core/types';

export type CameraPreset = 'iso' | 'top' | 'front' | 'offset';

interface Viewport3DProps {
  printer: PrinterProfile;
  paper: PaperConfig;
  page: PageSlice | null;
  magnets: Magnet[];
  calibration: CalibrationState;
  timeline: MotionSegment[];
  playbackSegIndex: number; // -1 = show all
  penHeadPos: [number, number, number] | null; // bed coords of pen tip
  activePenColor: string;
  colorScheme: PreviewColorScheme;
  visibility: PreviewVisibility;
  visiblePenIds: Set<string>;
  flyaround: boolean;
  cameraPreset: CameraPreset;
  cameraPresetTick: number;
  isPreviewMode: boolean;
  isCalibrating: boolean;
  onStopFlyaround?: () => void;
}

function detectSoftwareGl(): boolean {
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

function createPeiTexture(bedW: number, bedH: number, maxAniso: number): THREE.CanvasTexture {
  const size = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  // Dark textured PEI steel base
  ctx.fillStyle = '#36393e';
  ctx.fillRect(0, 0, size, size);

  // Subtle gold/charcoal PEI speckle grain
  for (let i = 0; i < 24000; i++) {
    const x = Math.random() * size;
    const y = Math.random() * size;
    const lum = 46 + Math.floor(Math.random() * 26);
    ctx.fillStyle = `rgb(${lum + 4}, ${lum + 2}, ${lum})`;
    ctx.fillRect(x, y, 1.5, 1.5);
  }

  // Millimeter grid
  const majorStep = bedW === 256 ? 32 : 30;
  const minorStep = majorStep / 4;
  const pxPerMmX = size / bedW;
  const pxPerMmY = size / bedH;

  ctx.strokeStyle = 'rgba(255,255,255,0.08)';
  ctx.lineWidth = 1;
  for (let mm = minorStep; mm < bedW; mm += minorStep) {
    const x = mm * pxPerMmX;
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, size);
    ctx.stroke();
  }
  for (let mm = minorStep; mm < bedH; mm += minorStep) {
    const y = size - mm * pxPerMmY;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(size, y);
    ctx.stroke();
  }

  ctx.strokeStyle = 'rgba(255,255,255,0.28)';
  ctx.lineWidth = 1.6;
  for (let mm = 0; mm <= bedW; mm += majorStep) {
    const x = mm * pxPerMmX;
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, size);
    ctx.stroke();
  }
  for (let mm = 0; mm <= bedH; mm += majorStep) {
    const y = size - mm * pxPerMmY;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(size, y);
    ctx.stroke();
  }

  // Border frame
  ctx.strokeStyle = 'rgba(255,255,255,0.45)';
  ctx.lineWidth = 4;
  ctx.strokeRect(4, 4, size - 8, size - 8);

  // Axis coordinates along bottom-left
  ctx.fillStyle = 'rgba(255,255,255,0.68)';
  ctx.font = 'bold 20px "JetBrains Mono", monospace';
  ctx.fillText('0,0', 14, size - 16);
  ctx.fillText(`${bedW}`, size - 54, size - 16);
  ctx.fillText(`${bedH}`, 14, 28);

  // Vertical silkscreen label on left edge (like Bambu Textured PEI Plate)
  ctx.save();
  ctx.translate(38, size * 0.56);
  ctx.rotate(Math.PI / 2);
  ctx.fillStyle = 'rgba(226,232,240,0.45)';
  ctx.font = '600 28px "Plus Jakarta Sans", sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('Bambu Textured PEI Plate', 0, 0);
  ctx.restore();

  // Front strip legend
  ctx.fillStyle = 'rgba(226,232,240,0.55)';
  ctx.font = '600 18px "Plus Jakarta Sans", sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('BambuPlot Pen Mode  ·  NO HEATING', size / 2, size - 18);

  // Green plate index 01 at bottom-right
  ctx.fillStyle = '#00ae42';
  ctx.font = '700 32px "Plus Jakarta Sans", sans-serif';
  ctx.textAlign = 'right';
  ctx.fillText('01', size - 18, size - 48);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAniso;
  tex.needsUpdate = true;
  return tex;
}

function createPaperTexture(
  paper: PaperConfig,
  paperW: number,
  paperH: number,
  showGrid: boolean,
  showMargins: boolean,
  maxAniso: number,
): THREE.CanvasTexture {
  const scalePx = 5;
  const wPx = Math.min(1400, Math.max(256, Math.round(paperW * scalePx)));
  const hPx = Math.min(1600, Math.max(256, Math.round(paperH * scalePx)));
  const sx = wPx / paperW;
  const sy = hPx / paperH;

  const canvas = document.createElement('canvas');
  canvas.width = wPx;
  canvas.height = hPx;
  const ctx = canvas.getContext('2d')!;

  // Clean natural white paper sheet
  ctx.fillStyle = '#fcfcfd';
  ctx.fillRect(0, 0, wPx, hPx);

  if (showGrid && paper.gridType !== 'none') {
    const step = Math.max(2, paper.gridStepMm || 5);
    const ox = paper.gridOffsetX;
    const oy = paper.gridOffsetY;

    if (paper.gridType === 'grid') {
      ctx.strokeStyle = 'rgba(71, 134, 210, 0.34)';
      ctx.lineWidth = Math.max(0.8, sx * 0.14);
      for (let x = ox % step; x <= paperW; x += step) {
        if (x < 0) continue;
        ctx.beginPath();
        ctx.moveTo(x * sx, 0);
        ctx.lineTo(x * sx, hPx);
        ctx.stroke();
      }
      for (let y = oy % step; y <= paperH; y += step) {
        if (y < 0) continue;
        const py = hPx - y * sy;
        ctx.beginPath();
        ctx.moveTo(0, py);
        ctx.lineTo(wPx, py);
        ctx.stroke();
      }
      // Classic school notebook red vertical margin line on left
      if (paper.preset === 'school_5mm') {
        const marginX = (paper.margins[3] - 2) * sx;
        ctx.strokeStyle = 'rgba(220, 38, 38, 0.45)';
        ctx.lineWidth = Math.max(1.2, sx * 0.28);
        ctx.beginPath();
        ctx.moveTo(marginX, 0);
        ctx.lineTo(marginX, hPx);
        ctx.stroke();
      }
    } else if (paper.gridType === 'lined') {
      ctx.strokeStyle = 'rgba(71, 134, 210, 0.42)';
      ctx.lineWidth = Math.max(1, sx * 0.18);
      for (let y = oy % step; y <= paperH; y += step) {
        if (y < 0) continue;
        const py = hPx - y * sy;
        ctx.beginPath();
        ctx.moveTo(0, py);
        ctx.lineTo(wPx, py);
        ctx.stroke();
      }
    } else if (paper.gridType === 'dots') {
      ctx.fillStyle = 'rgba(71, 134, 210, 0.48)';
      const r = Math.max(1, sx * 0.22);
      for (let x = ox % step; x <= paperW; x += step) {
        for (let y = oy % step; y <= paperH; y += step) {
          if (x < 0 || y < 0) continue;
          ctx.beginPath();
          ctx.arc(x * sx, hPx - y * sy, r, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }
  }

  // Usable margin guide rectangle
  if (showMargins) {
    const [mt, mr, mb, ml] = paper.margins;
    ctx.save();
    ctx.strokeStyle = 'rgba(0, 174, 66, 0.5)';
    ctx.lineWidth = Math.max(1, sx * 0.22);
    ctx.setLineDash([6, 4]);
    ctx.strokeRect(
      ml * sx,
      mt * sy,
      Math.max(1, paperW - ml - mr) * sx,
      Math.max(1, paperH - mt - mb) * sy,
    );
    ctx.restore();
  }

  // Thin crisp border
  ctx.strokeStyle = 'rgba(30, 41, 59, 0.32)';
  ctx.lineWidth = 2;
  ctx.strokeRect(1, 1, wPx - 2, hPx - 2);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAniso;
  tex.needsUpdate = true;
  return tex;
}

function buildCompositePenHead(penColor: string): {
  group: THREE.Group;
  penBarrel: THREE.Mesh;
  penTip: THREE.Mesh;
  offsetLine: THREE.Line;
  nozzleGroup: THREE.Group;
} {
  const group = new THREE.Group();

  // Primary nozzle carriage (centered at hotend coordinates)
  const nozzleGroup = new THREE.Group();
  const carriageMat = new THREE.MeshStandardMaterial({
    color: 0x2f3338,
    roughness: 0.48,
    metalness: 0.22,
  });
  const shroud = new THREE.Mesh(new THREE.BoxGeometry(28, 30, 26), carriageMat);
  shroud.position.set(0, 22, 0);
  shroud.castShadow = true;
  nozzleGroup.add(shroud);

  // Silver front faceplate inspired by Bambu Lab A1 toolhead
  const plateMat = new THREE.MeshStandardMaterial({
    color: 0xd1d5db,
    roughness: 0.32,
    metalness: 0.72,
  });
  const frontPlate = new THREE.Mesh(new THREE.BoxGeometry(24, 24, 2.5), plateMat);
  frontPlate.position.set(0, 23, 13.5);
  nozzleGroup.add(frontPlate);

  // Green Bambu accent ring on toolhead
  const accentMat = new THREE.MeshStandardMaterial({
    color: 0x00ae42,
    roughness: 0.35,
    metalness: 0.1,
  });
  const accent = new THREE.Mesh(new THREE.BoxGeometry(10, 4, 3), accentMat);
  accent.position.set(0, 15, 14);
  nozzleGroup.add(accent);

  // Brass hotend nozzle cone
  const brassMat = new THREE.MeshStandardMaterial({
    color: 0xd4a04a,
    roughness: 0.25,
    metalness: 0.92,
  });
  const nozzle = new THREE.Mesh(new THREE.ConeGeometry(2.4, 8, 12), brassMat);
  nozzle.rotation.x = Math.PI;
  nozzle.position.set(0, 4, 0);
  nozzleGroup.add(nozzle);

  group.add(nozzleGroup);

  // Pen holder clamp + barrel (placed at penOffset relative to nozzle)
  const clampMat = new THREE.MeshStandardMaterial({
    color: 0x475569,
    roughness: 0.5,
    metalness: 0.3,
  });
  const penBarrelMat = new THREE.MeshStandardMaterial({
    color: 0xe2e8f0,
    roughness: 0.38,
    metalness: 0.15,
  });
  const penBarrel = new THREE.Mesh(new THREE.CylinderGeometry(3.2, 3.0, 52, 16), penBarrelMat);
  penBarrel.position.set(0, 34, 0);
  penBarrel.castShadow = true;
  group.add(penBarrel);

  // Clamp sleeve
  const clamp = new THREE.Mesh(new THREE.CylinderGeometry(4.8, 4.8, 12, 16), clampMat);
  clamp.position.set(0, 26, 0);
  group.add(clamp);

  // Colored ink tip cone
  const tipMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(penColor || '#1e293b'),
    roughness: 0.3,
    metalness: 0.2,
  });
  const penTip = new THREE.Mesh(new THREE.ConeGeometry(3.0, 8, 16), tipMat);
  penTip.rotation.x = Math.PI;
  penTip.position.set(0, 4, 0);
  group.add(penTip);

  // Connecting bracket/offset indicator line between hotend nozzle and pen tip
  const lineGeo = new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(0, 0.8, 0),
    new THREE.Vector3(0, 0.8, 0),
  ]);
  const lineMat = new THREE.LineBasicMaterial({ color: 0x00ae42 });
  const offsetLine = new THREE.Line(lineGeo, lineMat);
  group.add(offsetLine);

  return { group, penBarrel, penTip, offsetLine, nozzleGroup };
}

function disposeGroup(group: THREE.Group) {
  while (group.children.length > 0) {
    const child = group.children[0];
    group.remove(child);
    child.traverse((obj) => {
      if ((obj as THREE.Mesh).geometry) {
        (obj as THREE.Mesh).geometry.dispose();
      }
      const mat = (obj as THREE.Mesh | THREE.Line).material;
      if (mat) {
        if (Array.isArray(mat)) {
          mat.forEach((m) => {
            if ('map' in m && m.map) (m.map as THREE.Texture).dispose();
            m.dispose();
          });
        } else {
          if ('map' in mat && mat.map) (mat.map as THREE.Texture).dispose();
          mat.dispose();
        }
      }
    });
  }
}

export function Viewport3D({
  printer,
  paper,
  page,
  magnets,
  calibration,
  timeline,
  playbackSegIndex,
  penHeadPos,
  activePenColor,
  colorScheme,
  visibility,
  visiblePenIds,
  flyaround,
  cameraPreset,
  cameraPresetTick,
  isPreviewMode,
  isCalibrating,
  onStopFlyaround,
}: Viewport3DProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const sceneRef = useRef<{
    renderer: THREE.WebGLRenderer;
    scene: THREE.Scene;
    camera: THREE.PerspectiveCamera;
    controls: OrbitControls;
    plateGroup: THREE.Group;
    paperGroup: THREE.Group;
    pathsGroup: THREE.Group;
    magnetsGroup: THREE.Group;
    calGroup: THREE.Group;
    toolhead: ReturnType<typeof buildCompositePenHead>;
    maxAniso: number;
    isSoftwareGl: boolean;
    requestRender: () => void;
    transitionGoal: { pos: THREE.Vector3; target: THREE.Vector3 } | null;
    flyaroundRef: boolean;
    bedCenter: THREE.Vector3;
    bedRadius: number;
    onStopFlyaround?: () => void;
  } | null>(null);

  // Sync flyaround callback
  useEffect(() => {
    if (sceneRef.current) {
      sceneRef.current.flyaroundRef = flyaround;
      sceneRef.current.onStopFlyaround = onStopFlyaround;
      sceneRef.current.requestRender();
    }
  }, [flyaround, onStopFlyaround]);

  // Mount Three.js scene once
  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const isSoftwareGl = detectSoftwareGl();
    const renderer = new THREE.WebGLRenderer({
      antialias: !isSoftwareGl,
      powerPreference: 'high-performance',
    });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.setSize(container.clientWidth || 800, container.clientHeight || 600);
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0xe9ebef);
    scene.fog = new THREE.Fog(0xe9ebef, 680, 1450);

    const pmrem = new THREE.PMREMGenerator(renderer);
    scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();

    const maxAniso = renderer.capabilities.getMaxAnisotropy();

    const camera = new THREE.PerspectiveCamera(
      38,
      Math.max(0.2, (container.clientWidth || 800) / Math.max(1, container.clientHeight || 600)),
      1,
      2500,
    );
    camera.position.set(225, 240, 310);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.08;
    controls.maxPolarAngle = Math.PI * 0.485;
    controls.minDistance = 60;
    controls.maxDistance = 850;
    controls.target.set(0, 0, 0);

    // Warm/cool 3-point studio lighting rig
    const hemi = new THREE.HemisphereLight(0xf1f5f9, 0xcbd5e1, 1.05);
    scene.add(hemi);

    const key = new THREE.DirectionalLight(0xfffaf0, 1.65);
    key.position.set(180, 320, 220);
    key.castShadow = !isSoftwareGl;
    if (!isSoftwareGl) {
      key.shadow.mapSize.set(1024, 1024);
      key.shadow.camera.left = -220;
      key.shadow.camera.right = 220;
      key.shadow.camera.top = 220;
      key.shadow.camera.bottom = -220;
      key.shadow.bias = -0.0005;
      key.shadow.normalBias = 0.02;
    }
    scene.add(key);

    const rim = new THREE.DirectionalLight(0xcfe4ff, 0.65);
    rim.position.set(-220, 160, -240);
    scene.add(rim);

    // Subtle studio floor shadow plane
    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(1800, 1800),
      new THREE.MeshStandardMaterial({ color: 0xe3e6eb, roughness: 0.96, metalness: 0.0 }),
    );
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -12;
    floor.receiveShadow = true;
    scene.add(floor);

    const plateGroup = new THREE.Group();
    const paperGroup = new THREE.Group();
    const pathsGroup = new THREE.Group();
    const magnetsGroup = new THREE.Group();
    const calGroup = new THREE.Group();
    scene.add(plateGroup, paperGroup, pathsGroup, magnetsGroup, calGroup);

    const toolhead = buildCompositePenHead('#1e293b');
    scene.add(toolhead.group);

    let frameId = 0;
    let renderBusy = false;
    let renderDirty = false;
    let lastTs = performance.now();

    const afterDraw = (cb: () => void) => {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      const sync = gl.fenceSync?.(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      if (!sync) {
        frameId = window.setTimeout(cb, 80);
        return;
      }
      const poll = () => {
        const st = gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (st === gl.UNSIGNALED) {
          frameId = window.setTimeout(poll, 5);
        } else {
          gl.deleteSync(sync);
          frameId = window.setTimeout(cb, 80);
        }
      };
      frameId = window.setTimeout(poll, 5);
    };

    const requestRender = () => {
      if (renderBusy) {
        renderDirty = true;
        return;
      }
      renderBusy = true;
      frameId = requestAnimationFrame((now) => {
        const dt = Math.min(0.08, Math.max(0.001, (now - lastTs) / 1000));
        lastTs = now;
        renderDirty = false;

        const api = sceneRef.current;
        let keepAnimating = false;
        if (api?.flyaroundRef) {
          const angle = now * 0.00028;
          const r = api.bedRadius;
          camera.position.set(
            Math.cos(angle) * r,
            r * 0.56,
            Math.sin(angle) * r,
          );
          controls.target.lerp(api.bedCenter, 1 - Math.exp(-5 * dt));
          keepAnimating = true;
        } else if (api?.transitionGoal) {
          const k = 1 - Math.exp(-7 * dt);
          camera.position.lerp(api.transitionGoal.pos, k);
          controls.target.lerp(api.transitionGoal.target, k);
          if (
            camera.position.distanceTo(api.transitionGoal.pos) < 0.8 &&
            controls.target.distanceTo(api.transitionGoal.target) < 0.8
          ) {
            camera.position.copy(api.transitionGoal.pos);
            controls.target.copy(api.transitionGoal.target);
            api.transitionGoal = null;
          } else {
            keepAnimating = true;
          }
        }

        controls.update();
        renderer.render(scene, camera);

        const done = () => {
          renderBusy = false;
          if (renderDirty || keepAnimating) requestRender();
        };
        if (isSoftwareGl) afterDraw(done);
        else done();
      });
    };

    controls.addEventListener('change', requestRender);
    controls.addEventListener('start', () => {
      if (sceneRef.current) {
        sceneRef.current.transitionGoal = null;
        if (sceneRef.current.flyaroundRef) {
          sceneRef.current.flyaroundRef = false;
          sceneRef.current.onStopFlyaround?.();
        }
      }
    });

    const onResize = () => {
      if (!container) return;
      const w = container.clientWidth || 800;
      const h = container.clientHeight || 600;
      camera.aspect = w / Math.max(1, h);
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
      requestRender();
    };
    const ro = new ResizeObserver(onResize);
    ro.observe(container);

    const onLost = (e: Event) => e.preventDefault();
    renderer.domElement.addEventListener('webglcontextlost', onLost);

    sceneRef.current = {
      renderer,
      scene,
      camera,
      controls,
      plateGroup,
      paperGroup,
      pathsGroup,
      magnetsGroup,
      calGroup,
      toolhead,
      maxAniso,
      isSoftwareGl,
      requestRender,
      transitionGoal: null,
      flyaroundRef: false,
      bedCenter: new THREE.Vector3(0, 0, 0),
      bedRadius: 340,
    };

    requestRender();

    return () => {
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      ro.disconnect();
      renderer.domElement.removeEventListener('webglcontextlost', onLost);
      disposeGroup(plateGroup);
      disposeGroup(paperGroup);
      disposeGroup(pathsGroup);
      disposeGroup(magnetsGroup);
      disposeGroup(calGroup);
      controls.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
      sceneRef.current = null;
    };
  }, []);

  // Coordinate helper: printer bed (0..bedW, 0..bedH) -> Three.js centered world (x, y, z)
  const bedToWorld = (bx: number, by: number, bz = 0): [number, number, number] => [
    bx - printer.bedWidthMm / 2,
    bz,
    printer.bedHeightMm / 2 - by,
  ];

  // Camera presets
  useEffect(() => {
    const api = sceneRef.current;
    if (!api) return;
    const span = Math.max(printer.bedWidthMm, printer.bedHeightMm);
    api.bedRadius = span * 1.25;
    if (cameraPreset === 'top') {
      api.transitionGoal = {
        pos: new THREE.Vector3(0, span * 1.48, 8),
        target: new THREE.Vector3(0, 0, 0),
      };
    } else if (cameraPreset === 'front') {
      api.transitionGoal = {
        pos: new THREE.Vector3(0, span * 0.55, span * 1.35),
        target: new THREE.Vector3(0, 0, 0),
      };
    } else if (cameraPreset === 'offset') {
      const [wx, wy, wz] = penHeadPos
        ? bedToWorld(penHeadPos[0], penHeadPos[1], penHeadPos[2])
        : [0, 8, 0];
      api.transitionGoal = {
        pos: new THREE.Vector3(wx + 52, wy + 46, wz + 66),
        target: new THREE.Vector3(wx, wy + 4, wz),
      };
    } else {
      api.transitionGoal = {
        pos: new THREE.Vector3(span * 0.72, span * 0.88, span * 1.05),
        target: new THREE.Vector3(0, 0, 0),
      };
    }
    api.requestRender();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cameraPreset, cameraPresetTick, printer.bedWidthMm, printer.bedHeightMm]);

  // Rebuild Textured PEI Plate whenever printer changes
  useEffect(() => {
    const api = sceneRef.current;
    if (!api) return;
    disposeGroup(api.plateGroup);

    const w = printer.bedWidthMm;
    const h = printer.bedHeightMm;
    const peiTex = createPeiTexture(w, h, api.maxAniso);

    // Steel build plate body
    const plateMat = new THREE.MeshStandardMaterial({
      color: 0x3b3f46,
      roughness: 0.65,
      metalness: 0.55,
    });
    const topMat = new THREE.MeshStandardMaterial({
      map: peiTex,
      roughness: 0.72,
      metalness: 0.35,
    });
    const plate = new THREE.Mesh(
      new THREE.BoxGeometry(w, 3, h),
      [plateMat, plateMat, topMat, plateMat, plateMat, plateMat],
    );
    plate.position.set(0, -1.5, 0);
    plate.receiveShadow = true;
    api.plateGroup.add(plate);

    // Heated bed aluminum carrier underneath
    const base = new THREE.Mesh(
      new THREE.BoxGeometry(w - 8, 8, h - 8),
      new THREE.MeshStandardMaterial({ color: 0x202226, roughness: 0.55, metalness: 0.65 }),
    );
    base.position.set(0, -7, 0);
    api.plateGroup.add(base);

    // Front tab handle (signature Bambu plate detail)
    const tab = new THREE.Mesh(
      new THREE.BoxGeometry(58, 2.8, 12),
      new THREE.MeshStandardMaterial({ color: 0x2e3136, roughness: 0.65, metalness: 0.45 }),
    );
    tab.position.set(0, -1.5, h / 2 + 6);
    api.plateGroup.add(tab);

    // RGB origin axis triad at front-left (0, 0)
    const ox = -w / 2;
    const oz = h / 2;
    const mkAxis = (dir: THREE.Vector3, color: number) => {
      const geo = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(ox, 0.8, oz),
        new THREE.Vector3(ox + dir.x * 26, 0.8 + dir.y * 26, oz + dir.z * 26),
      ]);
      return new THREE.Line(geo, new THREE.LineBasicMaterial({ color }));
    };
    api.plateGroup.add(mkAxis(new THREE.Vector3(1, 0, 0), 0xef4444));
    api.plateGroup.add(mkAxis(new THREE.Vector3(0, 0, -1), 0x22c55e));
    api.plateGroup.add(mkAxis(new THREE.Vector3(0, 1, 0), 0x3b82f6));

    api.requestRender();
  }, [printer.bedWidthMm, printer.bedHeightMm]);

  // Rebuild Paper Sheet
  useEffect(() => {
    const api = sceneRef.current;
    if (!api) return;
    disposeGroup(api.paperGroup);

    const geom = resolvePaperGeometry(paper, printer);
    const pw = page?.paperW ?? geom.paperW;
    const ph = page?.paperH ?? geom.paperH;
    const ox = page?.bedOffsetX ?? geom.bedOffsetX;
    const oy = page?.bedOffsetY ?? geom.bedOffsetY;

    const tex = createPaperTexture(
      paper,
      pw,
      ph,
      visibility.grid,
      visibility.paperMargins,
      api.maxAniso,
    );
    const paperMat = new THREE.MeshStandardMaterial({
      map: tex,
      roughness: 0.92,
      metalness: 0.0,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    const sheet = new THREE.Mesh(new THREE.BoxGeometry(pw, 0.25, ph), paperMat);
    const [wx, , wz] = bedToWorld(ox + pw / 2, oy + ph / 2, 0.14);
    sheet.position.set(wx, 0.14, wz);
    sheet.receiveShadow = true;
    api.paperGroup.add(sheet);

    // Highlight overhang if paper exceeds bed (e.g. A4)
    if (pw > printer.bedWidthMm || ph > printer.bedHeightMm) {
      const borderPts = [
        bedToWorld(ox, oy, 0.35),
        bedToWorld(ox + pw, oy, 0.35),
        bedToWorld(ox + pw, oy + ph, 0.35),
        bedToWorld(ox, oy + ph, 0.35),
        bedToWorld(ox, oy, 0.35),
      ].map((p) => new THREE.Vector3(p[0], p[1], p[2]));
      const line = new THREE.Line(
        new THREE.BufferGeometry().setFromPoints(borderPts),
        new THREE.LineBasicMaterial({ color: 0xd97706 }),
      );
      api.paperGroup.add(line);
    }

    api.requestRender();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paper, page, printer.bedWidthMm, printer.bedHeightMm, visibility.grid, visibility.paperMargins]);

  // Rebuild Multi-Color Ink Strokes + Travel + Pauses
  useEffect(() => {
    const api = sceneRef.current;
    if (!api) return;
    disposeGroup(api.pathsGroup);

    const drawY = 0.38;

    // Group drawn line segments by hex color for ultra-fast batched draw calls
    const buckets = new Map<string, number[]>();
    const faintBuckets = new Map<string, number[]>();
    const travelCoords: number[] = [];
    const liftCoords: number[] = [];
    const pausePositions: Array<{ x: number; y: number; z: number; color: number }> = [];

    const pushSeg = (map: Map<string, number[]>, color: string, x1: number, y1: number, z1: number, x2: number, y2: number, z2: number) => {
      let arr = map.get(color);
      if (!arr) {
        arr = [];
        map.set(color, arr);
      }
      arr.push(x1, y1, z1, x2, y2, z2);
    };

    const currentPageNum = page?.pageNumber ?? 1;
    const useTimeline = timeline.length > 0;

    if (useTimeline) {
      const limit = playbackSegIndex >= 0 ? playbackSegIndex : timeline.length - 1;
      for (let i = 0; i < timeline.length; i++) {
        const seg = timeline[i];
        if (seg.pageNumber !== currentPageNum) continue;
        if (seg.kind === 'draw' && !visiblePenIds.has(seg.penId)) continue;

        const isFuture = i > limit;
        const [x1, y1, z1] = bedToWorld(seg.from[0], seg.from[1], drawY);
        const [x2, y2, z2] = bedToWorld(seg.to[0], seg.to[1], drawY);

        if (seg.kind === 'draw') {
          let col = seg.color;
          if (colorScheme === 'move_type') col = '#0284c7';
          else if (colorScheme === 'speed') {
            col = seg.feedMmMin >= 3000 ? '#dc2626' : seg.feedMmMin >= 2000 ? '#00ae42' : '#2563eb';
          }
          if (isFuture && isPreviewMode) {
            pushSeg(faintBuckets, '#cbd5e1', x1, y1, z1, x2, y2, z2);
          } else {
            pushSeg(buckets, col, x1, y1, z1, x2, y2, z2);
          }
        } else if (seg.kind === 'travel' && visibility.travel && (!isFuture || !isPreviewMode)) {
          const ty1 = Math.max(0.55, seg.from[2] - 0.5);
          const ty2 = Math.max(0.55, seg.to[2] - 0.5);
          travelCoords.push(x1, ty1, z1, x2, ty2, z2);
        } else if ((seg.kind === 'lift' || seg.kind === 'lower') && visibility.zLifts && !isFuture) {
          liftCoords.push(
            x1, Math.max(drawY, seg.from[2] - 0.5), z1,
            x2, Math.max(drawY, seg.to[2] - 0.5), z2,
          );
        } else if ((seg.kind === 'pause_color' || seg.kind === 'pause_page') && visibility.pauses) {
          pausePositions.push({
            x: x1,
            y: 6,
            z: z1,
            color: seg.kind === 'pause_page' ? 0xf59e0b : 0x8b5cf6,
          });
        }
      }
    } else if (page) {
      let prevEnd: [number, number] | null = null;
      for (const st of page.strokes) {
        if (!visiblePenIds.has(st.penId)) continue;
        if (prevEnd && visibility.travel) {
          const [tx1, , tz1] = bedToWorld(prevEnd[0], prevEnd[1], 1.2);
          const [tx2, , tz2] = bedToWorld(st.points[0][0], st.points[0][1], 1.2);
          travelCoords.push(tx1, 1.4, tz1, tx2, 1.4, tz2);
        }
        for (let j = 1; j < st.points.length; j++) {
          const [x1, , z1] = bedToWorld(st.points[j - 1][0], st.points[j - 1][1], drawY);
          const [x2, , z2] = bedToWorld(st.points[j][0], st.points[j][1], drawY);
          pushSeg(buckets, st.color, x1, drawY, z1, x2, drawY, z2);
        }
        prevEnd = st.points[st.points.length - 1];
      }
    }

    for (const [col, coords] of faintBuckets.entries()) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(coords, 3));
      const mat = new THREE.LineBasicMaterial({ color: new THREE.Color(col), transparent: true, opacity: 0.32 });
      api.pathsGroup.add(new THREE.LineSegments(geo, mat));
    }
    for (const [col, coords] of buckets.entries()) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(coords, 3));
      const mat = new THREE.LineBasicMaterial({ color: new THREE.Color(col) });
      api.pathsGroup.add(new THREE.LineSegments(geo, mat));
    }
    if (travelCoords.length > 0) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(travelCoords, 3));
      const mat = new THREE.LineBasicMaterial({ color: 0xef4444, transparent: true, opacity: 0.38 });
      api.pathsGroup.add(new THREE.LineSegments(geo, mat));
    }
    if (liftCoords.length > 0) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(liftCoords, 3));
      const mat = new THREE.LineBasicMaterial({ color: 0x06b6d4, transparent: true, opacity: 0.55 });
      api.pathsGroup.add(new THREE.LineSegments(geo, mat));
    }
    for (const pm of pausePositions) {
      const pin = new THREE.Mesh(
        new THREE.OctahedronGeometry(3.2, 0),
        new THREE.MeshStandardMaterial({ color: pm.color, roughness: 0.35, metalness: 0.2 }),
      );
      pin.position.set(pm.x, pm.y, pm.z);
      api.pathsGroup.add(pin);
    }

    api.requestRender();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page, timeline, playbackSegIndex, colorScheme, visibility.travel, visibility.zLifts, visibility.pauses, visiblePenIds, isPreviewMode]);

  // Rebuild 3D Magnets + Clearance Zones
  useEffect(() => {
    const api = sceneRef.current;
    if (!api) return;
    disposeGroup(api.magnetsGroup);
    if (!visibility.magnets) {
      api.requestRender();
      return;
    }

    for (const m of magnets) {
      const [wx, , wz] = bedToWorld(m.x, m.y, 0);
      const thick = Math.max(1.5, m.thicknessMm);
      const col = m.collides ? 0xdc2626 : 0x00ae42;

      const metalMat = new THREE.MeshStandardMaterial({
        color: m.collides ? 0xef4444 : 0xcbd5e1,
        roughness: 0.22,
        metalness: 0.88,
      });

      const body =
        m.shape === 'rect'
          ? new THREE.Mesh(new THREE.BoxGeometry(m.diameterMm, thick, m.heightMm), metalMat)
          : new THREE.Mesh(new THREE.CylinderGeometry(m.diameterMm / 2, m.diameterMm / 2, thick, 24), metalMat);
      body.position.set(wx, 0.25 + thick / 2, wz);
      body.castShadow = true;
      api.magnetsGroup.add(body);

      // Toolhead clearance halo ring
      const clearR = (m.shape === 'rect' ? Math.max(m.diameterMm, m.heightMm) / 2 : m.diameterMm / 2) + printer.toolheadRadiusMm;
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(clearR - 0.8, clearR, 36),
        new THREE.MeshBasicMaterial({
          color: col,
          side: THREE.DoubleSide,
          transparent: true,
          opacity: m.collides ? 0.8 : 0.42,
          depthWrite: false,
        }),
      );
      ring.rotation.x = -Math.PI / 2;
      ring.position.set(wx, 0.45, wz);
      api.magnetsGroup.add(ring);
    }

    api.requestRender();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [magnets, visibility.magnets, printer.toolheadRadiusMm, printer.bedWidthMm, printer.bedHeightMm]);

  // Rebuild 4-Corner Calibration Markers
  useEffect(() => {
    const api = sceneRef.current;
    if (!api) return;
    disposeGroup(api.calGroup);

    if (isCalibrating) {
      for (const pt of calibration.points) {
        const [wx, , wz] = bedToWorld(pt.bedX, pt.bedY, 0.6);
        const isActive = calibration.activeCorner === pt.id;
        const color = isActive ? 0x00ae42 : pt.recorded ? 0x2563eb : 0xf59e0b;
        const pin = new THREE.Mesh(
          new THREE.ConeGeometry(3.4, 10, 12),
          new THREE.MeshStandardMaterial({ color, roughness: 0.35, metalness: 0.2 }),
        );
        pin.rotation.x = Math.PI;
        pin.position.set(wx, 5.5, wz);
        api.calGroup.add(pin);

        const ring = new THREE.Mesh(
          new THREE.RingGeometry(4.2, 5.4, 24),
          new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide }),
        );
        ring.rotation.x = -Math.PI / 2;
        ring.position.set(wx, 0.55, wz);
        api.calGroup.add(ring);
      }

      // Quad connecting recorded calibration points
      const ordered = ['BL', 'BR', 'TR', 'TL']
        .map((id) => calibration.points.find((p) => p.id === id))
        .filter((p): p is NonNullable<typeof p> => Boolean(p));
      if (ordered.length === 4) {
        const pts = [...ordered, ordered[0]].map((p) => {
          const [wx, , wz] = bedToWorld(p.bedX, p.bedY, 0.65);
          return new THREE.Vector3(wx, 0.65, wz);
        });
        api.calGroup.add(
          new THREE.Line(
            new THREE.BufferGeometry().setFromPoints(pts),
            new THREE.LineBasicMaterial({ color: 0x00ae42 }),
          ),
        );
      }
    }

    api.requestRender();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [calibration, isCalibrating, printer.bedWidthMm, printer.bedHeightMm]);

  // Update Animated Printhead + Offset Pen Holder position
  useEffect(() => {
    const api = sceneRef.current;
    if (!api) return;
    const showHead = isPreviewMode || isCalibrating || visibility.hotendOffset;
    api.toolhead.group.visible = showHead;
    if (!showHead) {
      api.requestRender();
      return;
    }

    const pos = penHeadPos ?? [
      isCalibrating ? calibration.virtualX : printer.bedWidthMm / 2,
      isCalibrating ? calibration.virtualY : printer.bedHeightMm / 2,
      isCalibrating ? calibration.virtualZ : printer.zUpMm,
    ];
    const [wx, , wz] = bedToWorld(pos[0], pos[1], 0);
    const liftY = Math.max(0.3, pos[2] - printer.zDownMm * 0.5);

    api.toolhead.group.position.set(wx, liftY, wz);
    // Shift hotend nozzle relative to pen tip by -penOffset (since pen tip is at pos)
    api.toolhead.nozzleGroup.position.set(-printer.penOffset.x, 0, printer.penOffset.y);

    // Update pen tip ink color
    (api.toolhead.penTip.material as THREE.MeshStandardMaterial).color.set(activePenColor || '#1e293b');

    // Update connecting offset line
    const attr = api.toolhead.offsetLine.geometry.getAttribute('position') as THREE.BufferAttribute;
    attr.setXYZ(0, 0, 1.0, 0);
    attr.setXYZ(1, -printer.penOffset.x, 1.0, printer.penOffset.y);
    attr.needsUpdate = true;
    api.toolhead.offsetLine.visible = visibility.hotendOffset;

    api.requestRender();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [penHeadPos, activePenColor, printer.penOffset, printer.zDownMm, printer.zUpMm, isPreviewMode, isCalibrating, visibility.hotendOffset, calibration.virtualX, calibration.virtualY, calibration.virtualZ]);

  return (
    <div ref={mountRef} className="w-full h-full relative select-none" aria-label="3D-стол Bambu Lab A1" />
  );
}
