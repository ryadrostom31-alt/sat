/**
 * Visionneuse 3D interactive Three.js avec rendu à la demande, réflexions RoomEnvironment,
 * arêtes vives, arêtes de bord (rouge), arêtes non-manifold (orange), grille, axes et boîte englobante.
 */

import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import {
  Box,
  ChevronDown,
  ChevronUp,
  Crosshair,
  Grid3x3,
  Maximize2,
  Move3d,
} from 'lucide-react';
import type { PreviewGeometryData, SatUnit } from '../core/mesh/types.ts';
import type { Translations } from './i18n.ts';

interface Viewport3DProps {
  preview: PreviewGeometryData | null;
  bodyType?: 'solid' | 'sheet' | 'mixed';
  unit?: SatUnit;
  darkMode: boolean;
  t: Translations;
  onDropFiles?: (files: FileList) => void;
}

interface ViewFlags {
  shaded: boolean;
  wireframe: boolean;
  edges: boolean;
  boundary: boolean;
  nonManifold: boolean;
  bbox: boolean;
  grid: boolean;
  axes: boolean;
  nurbsSurface: boolean;
  nurbsSeams: boolean;
  nurbsHeatmap: boolean;
}

/**
 * Rampe perceptuelle bleue -> cyan -> vert -> jaune -> rouge pour la carte d'écarts.
 */
function sampleDeviationColor(tNorm: number, out: THREE.Color): void {
  const t = Math.max(0, Math.min(1, tNorm));
  if (t < 0.25) {
    const k = t / 0.25;
    out.setRGB(0.11 + 0.0 * k, 0.31 + 0.42 * k, 0.85 + 0.05 * k);
  } else if (t < 0.5) {
    const k = (t - 0.25) / 0.25;
    out.setRGB(0.11 + 0.11 * k, 0.73 + 0.09 * k, 0.90 - 0.56 * k);
  } else if (t < 0.75) {
    const k = (t - 0.5) / 0.25;
    out.setRGB(0.22 + 0.72 * k, 0.82 - 0.02 * k, 0.34 - 0.24 * k);
  } else {
    const k = (t - 0.75) / 0.25;
    out.setRGB(0.94 - 0.08 * k, 0.80 - 0.65 * k, 0.10 + 0.05 * k);
  }
}

const _box = new THREE.Box3();
const _center = new THREE.Vector3();
const _size = new THREE.Vector3();
const _camGoalPos = new THREE.Vector3();
const _camGoalTarget = new THREE.Vector3();

function detectSoftwareGl(): boolean {
  try {
    const probeCanvas = document.createElement('canvas');
    const gl = probeCanvas.getContext('webgl2') || probeCanvas.getContext('webgl');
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

function disposeObject3D(obj: THREE.Object3D): void {
  obj.traverse((child) => {
    if ('geometry' in child && child.geometry instanceof THREE.BufferGeometry) {
      child.geometry.dispose();
    }
    if ('material' in child) {
      const mat = child.material;
      if (Array.isArray(mat)) {
        mat.forEach((m) => m.dispose());
      } else if (mat instanceof THREE.Material) {
        mat.dispose();
      }
    }
  });
}

export function Viewport3D({ preview, bodyType, unit = 'mm', darkMode, t, onDropFiles }: Viewport3DProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const [contextLost, setContextLost] = useState(false);
  const [dockOpen, setDockOpen] = useState(true);
  const [isDraggingOver, setIsDraggingOver] = useState(false);

  const hasNurbs = preview?.nurbs !== undefined;

  const [flags, setFlags] = useState<ViewFlags>({
    shaded: true,
    wireframe: false,
    edges: true,
    boundary: true,
    nonManifold: true,
    bbox: false,
    grid: true,
    axes: true,
    nurbsSurface: true,
    nurbsSeams: true,
    nurbsHeatmap: false,
  });

  const sceneApiRef = useRef<{
    scene: THREE.Scene;
    camera: THREE.PerspectiveCamera;
    controls: OrbitControls;
    modelGroup: THREE.Group;
    grid: THREE.GridHelper;
    axes: THREE.AxesHelper;
    bboxHelper: THREE.Box3Helper | null;
    meshObj: THREE.Mesh | null;
    wireObj: THREE.LineSegments | null;
    edgesObj: THREE.LineSegments | null;
    boundaryObj: THREE.LineSegments | null;
    nonManifoldObj: THREE.LineSegments | null;
    nurbsMeshObj: THREE.Mesh | null;
    nurbsHeatmapObj: THREE.Mesh | null;
    nurbsSeamsObj: THREE.LineSegments | null;
    requestRender: () => void;
    fitCamera: () => void;
    setTheme: (dark: boolean) => void;
    applyFlags: (f: ViewFlags) => void;
  } | null>(null);

  const flagsRef = useRef<ViewFlags>(flags);
  flagsRef.current = flags;

  // Initialisation unique du contexte WebGL / Three.js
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
    renderer.shadowMap.enabled = false;
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    container.appendChild(renderer.domElement);

    const onContextLost = (e: Event): void => {
      e.preventDefault();
      setContextLost(true);
    };
    const onContextRestored = (): void => {
      setContextLost(false);
    };
    renderer.domElement.addEventListener('webglcontextlost', onContextLost);
    renderer.domElement.addEventListener('webglcontextrestored', onContextRestored);

    const scene = new THREE.Scene();
    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    scene.environment = pmremGenerator.fromScene(new RoomEnvironment(), 0.04).texture;
    pmremGenerator.dispose();

    const width = Math.max(container.clientWidth, 1);
    const height = Math.max(container.clientHeight, 1);
    renderer.setSize(width, height, false);

    const camera = new THREE.PerspectiveCamera(40, width / height, 0.01, 100000);
    camera.position.set(18, 14, 22);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.08;
    controls.screenSpacePanning = true;

    // Éclairage 3 points équilibré (clé chaude + remplissage froid + contour)
    const hemiLight = new THREE.HemisphereLight(0xdbeafe, 0x334155, 0.9);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight(0xfffbeb, 1.8);
    keyLight.position.set(40, 50, 35);
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0xbfdbfe, 0.75);
    rimLight.position.set(-35, 20, -40);
    scene.add(rimLight);

    let grid = new THREE.GridHelper(40, 20, 0x94a3b8, 0xcbd5e1);
    grid.position.y = -0.002;
    scene.add(grid);

    const axes = new THREE.AxesHelper(6);
    scene.add(axes);

    const modelGroup = new THREE.Group();
    scene.add(modelGroup);

    // Rendu à la demande coalescé + synchronisation GPU pour software WebGL
    let frameId = 0;
    let disposed = false;
    let renderBusy = false;
    let renderDirty = false;
    let transitionActive = false;

    const afterDraw = (cb: () => void): void => {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      if (!gl || typeof gl.fenceSync !== 'function') {
        frameId = window.setTimeout(cb, 80);
        return;
      }
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = (): void => {
        if (disposed) {
          if (sync) gl.deleteSync(sync);
          return;
        }
        const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (state === gl.UNSIGNALED) {
          frameId = window.setTimeout(poll, 5);
        } else {
          if (sync) gl.deleteSync(sync);
          frameId = window.setTimeout(cb, 80);
        }
      };
      frameId = window.setTimeout(poll, 5);
    };

    const requestRender = (): void => {
      if (disposed) return;
      if (renderBusy) {
        renderDirty = true;
        return;
      }
      renderBusy = true;
      frameId = requestAnimationFrame(() => {
        if (disposed) return;
        renderDirty = false;

        if (transitionActive) {
          if (isSoftwareGl) {
            camera.position.copy(_camGoalPos);
            controls.target.copy(_camGoalTarget);
            transitionActive = false;
          } else {
            camera.position.lerp(_camGoalPos, 0.22);
            controls.target.lerp(_camGoalTarget, 0.22);
            if (
              camera.position.distanceToSquared(_camGoalPos) < 1e-4 &&
              controls.target.distanceToSquared(_camGoalTarget) < 1e-4
            ) {
              camera.position.copy(_camGoalPos);
              controls.target.copy(_camGoalTarget);
              transitionActive = false;
            } else {
              renderDirty = true;
            }
          }
        }

        controls.update();
        renderer.render(scene, camera);

        const done = (): void => {
          renderBusy = false;
          if (renderDirty && !disposed) requestRender();
        };
        if (isSoftwareGl) afterDraw(done);
        else done();
      });
    };

    controls.addEventListener('change', requestRender);
    controls.addEventListener('start', () => {
      transitionActive = false;
    });

    const fitCamera = (): void => {
      const api = sceneApiRef.current;
      const targetObj = api?.nurbsMeshObj ?? api?.meshObj;
      if (!api || !targetObj) {
        _camGoalTarget.set(0, 0, 0);
        _camGoalPos.set(18, 14, 22);
        transitionActive = true;
        requestRender();
        return;
      }
      _box.setFromObject(targetObj);
      if (_box.isEmpty()) return;
      _box.getCenter(_center);
      _box.getSize(_size);
      const maxDim = Math.max(_size.x, _size.y, _size.z, 1e-3);
      const fovRad = (camera.fov * Math.PI) / 180;
      const dist = (maxDim / (2 * Math.tan(fovRad / 2))) * 1.9;

      camera.near = Math.max(maxDim * 0.0005, 1e-4);
      camera.far = Math.max(maxDim * 120, 500);
      camera.updateProjectionMatrix();

      _camGoalTarget.copy(_center);
      _camGoalPos.set(_center.x + dist * 0.72, _center.y + dist * 0.52, _center.z + dist * 0.78);
      if (isSoftwareGl) {
        camera.position.copy(_camGoalPos);
        controls.target.copy(_camGoalTarget);
        controls.update();
      } else {
        transitionActive = true;
      }
      requestRender();
    };

    const setTheme = (dark: boolean): void => {
      const bgHex = dark ? 0x0f172a : 0xf1f5f9;
      scene.background = new THREE.Color(bgHex);
      scene.fog = new THREE.Fog(bgHex, 180, 1400);
      hemiLight.intensity = dark ? 0.75 : 1.0;

      // Recréer la grille adaptée au contraste du thème
      scene.remove(grid);
      grid.geometry.dispose();
      if (Array.isArray(grid.material)) grid.material.forEach((m) => m.dispose());
      else grid.material.dispose();

      const gridSize = apiRefGridSize();
      grid = new THREE.GridHelper(
        gridSize,
        20,
        dark ? 0x475569 : 0x94a3b8,
        dark ? 0x1e293b : 0xdbe2ea,
      );
      grid.position.y = apiRefGridY();
      grid.visible = flagsRef.current.grid;
      scene.add(grid);
      if (sceneApiRef.current) {
        sceneApiRef.current.grid = grid;
      }

      if (sceneApiRef.current?.meshObj) {
        const mat = sceneApiRef.current.meshObj.material as THREE.MeshStandardMaterial;
        mat.color.setHex(dark ? 0x94a3b8 : 0x64748b);
      }
      if (sceneApiRef.current?.edgesObj) {
        const mat = sceneApiRef.current.edgesObj.material as THREE.LineBasicMaterial;
        mat.color.setHex(dark ? 0xe2e8f0 : 0x0f172a);
      }
      if (sceneApiRef.current?.nurbsMeshObj) {
        const mat = sceneApiRef.current.nurbsMeshObj.material as THREE.MeshPhysicalMaterial;
        mat.color.setHex(dark ? 0xb4c6dc : 0x7a92b0);
      }
      if (sceneApiRef.current?.nurbsSeamsObj) {
        const mat = sceneApiRef.current.nurbsSeamsObj.material as THREE.LineBasicMaterial;
        mat.color.setHex(dark ? 0xe2e8f0 : 0x0f172a);
      }
      requestRender();
    };

    let currentGridSize = 40;
    let currentGridY = -0.002;
    const apiRefGridSize = (): number => currentGridSize;
    const apiRefGridY = (): number => currentGridY;

    const applyFlags = (f: ViewFlags): void => {
      const api = sceneApiRef.current;
      if (!api) return;
      api.grid.visible = f.grid;
      api.axes.visible = f.axes;
      const showingNurbs = api.nurbsMeshObj !== null;
      if (api.nurbsMeshObj) {
        api.nurbsMeshObj.visible = f.nurbsSurface && !f.nurbsHeatmap;
      }
      if (api.nurbsHeatmapObj) {
        api.nurbsHeatmapObj.visible = f.nurbsHeatmap;
      }
      if (api.nurbsSeamsObj) {
        api.nurbsSeamsObj.visible = f.nurbsSeams;
      }
      if (api.meshObj) {
        api.meshObj.visible = showingNurbs ? f.shaded && !f.nurbsSurface && !f.nurbsHeatmap : f.shaded;
      }
      if (api.wireObj) api.wireObj.visible = f.wireframe;
      if (api.edgesObj) {
        api.edgesObj.visible = showingNurbs ? f.edges && !f.nurbsSurface && !f.nurbsHeatmap : f.edges;
      }
      if (api.boundaryObj) api.boundaryObj.visible = f.boundary;
      if (api.nonManifoldObj) api.nonManifoldObj.visible = f.nonManifold;
      if (api.bboxHelper) api.bboxHelper.visible = f.bbox;
      requestRender();
    };

    sceneApiRef.current = {
      scene,
      camera,
      controls,
      modelGroup,
      grid,
      axes,
      bboxHelper: null,
      meshObj: null,
      wireObj: null,
      edgesObj: null,
      boundaryObj: null,
      nonManifoldObj: null,
      nurbsMeshObj: null,
      nurbsHeatmapObj: null,
      nurbsSeamsObj: null,
      requestRender,
      fitCamera,
      setTheme,
      applyFlags,
    };

    // Stocker un setter pour mettre à jour la grille selon la taille de la pièce
    (sceneApiRef.current as { setGridSpec?: (s: number, y: number) => void }).setGridSpec = (
      s: number,
      y: number,
    ) => {
      currentGridSize = s;
      currentGridY = y;
    };

    setTheme(darkMode);
    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }
    requestRender();

    const resizeObserver = new ResizeObserver(() => {
      if (disposed) return;
      const w = Math.max(container.clientWidth, 1);
      const h = Math.max(container.clientHeight, 1);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h, false);
      requestRender();
    });
    resizeObserver.observe(container);

    return () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      resizeObserver.disconnect();
      renderer.domElement.removeEventListener('webglcontextlost', onContextLost);
      renderer.domElement.removeEventListener('webglcontextrestored', onContextRestored);
      controls.dispose();
      disposeObject3D(scene);
      if (scene.environment) scene.environment.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
      sceneApiRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Mise à jour du thème sans recréer le canvas
  useEffect(() => {
    sceneApiRef.current?.setTheme(darkMode);
  }, [darkMode]);

  // Mise à jour de la visibilité des couches
  useEffect(() => {
    sceneApiRef.current?.applyFlags(flags);
  }, [flags]);

  // Chargement d'une nouvelle géométrie d'aperçu
  useEffect(() => {
    const api = sceneApiRef.current;
    if (!api) return;

    // Nettoyage propre des objets précédents
    while (api.modelGroup.children.length > 0) {
      const child = api.modelGroup.children[0];
      api.modelGroup.remove(child);
      disposeObject3D(child);
    }
    if (api.bboxHelper) {
      api.scene.remove(api.bboxHelper);
      disposeObject3D(api.bboxHelper);
      api.bboxHelper = null;
    }
    api.meshObj = null;
    api.wireObj = null;
    api.edgesObj = null;
    api.boundaryObj = null;
    api.nonManifoldObj = null;
    api.nurbsMeshObj = null;
    api.nurbsHeatmapObj = null;
    api.nurbsSeamsObj = null;

    if (!preview || preview.indices.length === 0) {
      api.requestRender();
      return;
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(preview.positions, 3));
    geometry.setAttribute('normal', new THREE.BufferAttribute(preview.normals, 3));
    geometry.setIndex(new THREE.BufferAttribute(preview.indices, 1));
    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();

    const meshMat = new THREE.MeshStandardMaterial({
      color: darkMode ? 0x94a3b8 : 0x64748b,
      metalness: 0.25,
      roughness: 0.42,
      flatShading: true,
      side: bodyType === 'solid' ? THREE.FrontSide : THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: 1,
      polygonOffsetUnits: 1,
    });
    const meshObj = new THREE.Mesh(geometry, meshMat);
    api.modelGroup.add(meshObj);
    api.meshObj = meshObj;

    // Filaire complet (triangles)
    const wireGeo = new THREE.WireframeGeometry(geometry);
    const wireMat = new THREE.LineBasicMaterial({
      color: 0x3b82f6,
      transparent: true,
      opacity: 0.35,
    });
    const wireObj = new THREE.LineSegments(wireGeo, wireMat);
    api.modelGroup.add(wireObj);
    api.wireObj = wireObj;

    // Arêtes vives (angle >= 15°)
    const edgesGeo = new THREE.EdgesGeometry(geometry, 15);
    const edgesMat = new THREE.LineBasicMaterial({
      color: darkMode ? 0xe2e8f0 : 0x0f172a,
      transparent: true,
      opacity: 0.72,
    });
    const edgesObj = new THREE.LineSegments(edgesGeo, edgesMat);
    api.modelGroup.add(edgesObj);
    api.edgesObj = edgesObj;

    // Arêtes de bord (rouge vif)
    if (preview.boundarySegments.length > 0) {
      const bGeo = new THREE.BufferGeometry();
      bGeo.setAttribute('position', new THREE.BufferAttribute(preview.boundarySegments, 3));
      const bMat = new THREE.LineBasicMaterial({ color: 0xdc2626 });
      const bObj = new THREE.LineSegments(bGeo, bMat);
      bObj.renderOrder = 10;
      api.modelGroup.add(bObj);
      api.boundaryObj = bObj;
    }

    // Arêtes non-manifold (orange vif)
    if (preview.nonManifoldSegments.length > 0) {
      const nGeo = new THREE.BufferGeometry();
      nGeo.setAttribute('position', new THREE.BufferAttribute(preview.nonManifoldSegments, 3));
      const nMat = new THREE.LineBasicMaterial({ color: 0xea580c });
      const nObj = new THREE.LineSegments(nGeo, nMat);
      nObj.renderOrder = 11;
      api.modelGroup.add(nObj);
      api.nonManifoldObj = nObj;
    }

    // Surface NURBS lisse + heatmap d'écarts + coutures iso-paramétriques
    if (preview.nurbs && preview.nurbs.indices.length > 0) {
      const nData = preview.nurbs;
      const nGeo = new THREE.BufferGeometry();
      nGeo.setAttribute('position', new THREE.BufferAttribute(nData.positions, 3));
      nGeo.setAttribute('normal', new THREE.BufferAttribute(nData.normals, 3));
      nGeo.setIndex(new THREE.BufferAttribute(nData.indices, 1));
      nGeo.computeBoundingBox();
      nGeo.computeBoundingSphere();

      const nMat = new THREE.MeshPhysicalMaterial({
        color: darkMode ? 0xb4c6dc : 0x7a92b0,
        metalness: 0.18,
        roughness: 0.28,
        clearcoat: 0.35,
        clearcoatRoughness: 0.22,
        side: THREE.FrontSide,
        polygonOffset: true,
        polygonOffsetFactor: 1,
        polygonOffsetUnits: 1,
      });
      const nMesh = new THREE.Mesh(nGeo, nMat);
      api.modelGroup.add(nMesh);
      api.nurbsMeshObj = nMesh;

      // Géométrie dédiée pour la carte thermique d'écarts
      const hGeo = new THREE.BufferGeometry();
      hGeo.setAttribute('position', new THREE.BufferAttribute(nData.positions, 3));
      hGeo.setAttribute('normal', new THREE.BufferAttribute(nData.normals, 3));
      const colors = new Float32Array(nData.positions.length);
      const maxDev = Math.max(nData.maxDeviation, 1e-9);
      const tmpColor = new THREE.Color();
      for (let i = 0; i < nData.deviations.length; i++) {
        sampleDeviationColor(nData.deviations[i] / maxDev, tmpColor);
        colors[i * 3] = tmpColor.r;
        colors[i * 3 + 1] = tmpColor.g;
        colors[i * 3 + 2] = tmpColor.b;
      }
      hGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      hGeo.setIndex(new THREE.BufferAttribute(nData.indices, 1));
      const hMat = new THREE.MeshStandardMaterial({
        vertexColors: true,
        metalness: 0.05,
        roughness: 0.55,
        side: THREE.FrontSide,
        polygonOffset: true,
        polygonOffsetFactor: 1,
        polygonOffsetUnits: 1,
      });
      const hMesh = new THREE.Mesh(hGeo, hMat);
      api.modelGroup.add(hMesh);
      api.nurbsHeatmapObj = hMesh;

      // Coutures des bords de patchs
      if (nData.seamSegments.length > 0) {
        const sGeo = new THREE.BufferGeometry();
        sGeo.setAttribute('position', new THREE.BufferAttribute(nData.seamSegments, 3));
        const sMat = new THREE.LineBasicMaterial({
          color: darkMode ? 0xe2e8f0 : 0x0f172a,
          transparent: true,
          opacity: 0.62,
        });
        const sObj = new THREE.LineSegments(sGeo, sMat);
        sObj.renderOrder = 5;
        api.modelGroup.add(sObj);
        api.nurbsSeamsObj = sObj;
      }
    }

    // Boîte englobante
    const box3 = new THREE.Box3(
      new THREE.Vector3(
        preview.boundingBox.minX,
        preview.boundingBox.minY,
        preview.boundingBox.minZ,
      ),
      new THREE.Vector3(
        preview.boundingBox.maxX,
        preview.boundingBox.maxY,
        preview.boundingBox.maxZ,
      ),
    );
    const bboxHelper = new THREE.Box3Helper(box3, new THREE.Color(0x2563eb));
    api.scene.add(bboxHelper);
    api.bboxHelper = bboxHelper;

    // Ajuste dynamiquement l'échelle de la grille et des axes à la pièce
    const diag = Math.max(preview.boundingBox.diagonal, 1);
    const gridSize = Math.ceil(diag * 2.6);
    const gridY = preview.boundingBox.minY - diag * 0.002;
    const setter = (api as { setGridSpec?: (s: number, y: number) => void }).setGridSpec;
    if (setter) setter(gridSize, gridY);
    api.setTheme(darkMode);
    api.axes.scale.setScalar(Math.max(diag * 0.35, 1));
    api.axes.position.set(
      preview.boundingBox.minX - diag * 0.05,
      gridY,
      preview.boundingBox.minZ - diag * 0.05,
    );

    if (preview.nurbs?.autoHeatmap) {
      const nextFlags: ViewFlags = {
        ...flagsRef.current,
        nurbsHeatmap: true,
        nurbsSurface: false,
        shaded: false,
        nurbsSeams: true,
      };
      flagsRef.current = nextFlags;
      setFlags(nextFlags);
      api.applyFlags(nextFlags);
    } else {
      api.applyFlags(flagsRef.current);
    }
    api.fitCamera();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preview, bodyType]);

  const toggleFlag = (key: keyof ViewFlags): void => {
    setFlags((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const handleDragOver = (e: React.DragEvent): void => {
    e.preventDefault();
    if (!isDraggingOver) setIsDraggingOver(true);
  };

  const handleDragLeave = (): void => {
    setIsDraggingOver(false);
  };

  const handleDrop = (e: React.DragEvent): void => {
    e.preventDefault();
    setIsDraggingOver(false);
    if (e.dataTransfer.files.length > 0 && onDropFiles) {
      onDropFiles(e.dataTransfer.files);
    }
  };

  const dockBtnClass = (active: boolean): string =>
    `px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 ${
      active
        ? 'bg-blue-700 text-white dark:bg-blue-600'
        : 'text-slate-700 dark:text-slate-200 hover:bg-slate-200/80 dark:hover:bg-slate-700/80'
    }`;

  return (
    <div
      className="relative w-full h-full overflow-hidden bg-slate-100 dark:bg-slate-900 select-none"
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      {/* Conteneur WebGL isolé */}
      <div ref={mountRef} className="absolute inset-0" />

      {/* État de glisser-déposer sur le viewport */}
      {isDraggingOver && (
        <div className="pointer-events-none absolute inset-4 z-30 flex items-center justify-center rounded-xl border-2 border-dashed border-blue-600 bg-slate-100/85 dark:bg-slate-900/85">
          <p className="text-sm font-semibold text-blue-700 dark:text-blue-400">
            {t.dropTitle}
          </p>
        </div>
      )}

      {/* État vide lorsque aucun modèle n'est sélectionné */}
      {!preview && !contextLost && (
        <div className="pointer-events-none absolute inset-0 z-10 flex flex-col items-center justify-center px-6 text-center">
          <div className="max-w-sm">
            <Move3d className="mx-auto mb-3 h-9 w-9 text-slate-400 dark:text-slate-500" strokeWidth={1.5} />
            <h2 className="text-base font-semibold text-slate-800 dark:text-slate-100">
              {t.noFileSelected}
            </h2>
            <p className="mt-1.5 text-sm leading-relaxed text-slate-600 dark:text-slate-400">
              {t.noFileSubtitle}
            </p>
          </div>
        </div>
      )}

      {/* Fallback perte de contexte WebGL */}
      {contextLost && (
        <div className="absolute inset-0 z-20 flex flex-col items-center justify-center bg-slate-100 dark:bg-slate-900 px-6 text-center">
          <p className="text-sm font-medium text-slate-800 dark:text-slate-200">
            Contexte WebGL interrompu. La conversion SAT reste entièrement disponible.
          </p>
        </div>
      )}

      {/* Notification discrète en cas de décimation de l'aperçu */}
      {preview?.decimated && (
        <div className="pointer-events-none absolute top-3 left-1/2 z-20 -translate-x-1/2 rounded-md border border-slate-300 dark:border-slate-700 bg-white/95 dark:bg-slate-800/95 px-3 py-1.5 text-xs text-slate-700 dark:text-slate-200">
          {t.decimatedNotice}
        </div>
      )}

      {/* Légende de la carte thermique d'écarts */}
      {hasNurbs && flags.nurbsHeatmap && preview?.nurbs && (
        <div className="pointer-events-none absolute top-3 left-3 z-20 rounded-md border border-slate-300 dark:border-slate-700 bg-white/95 dark:bg-slate-900/95 px-3 py-2 text-xs text-slate-800 dark:text-slate-200">
          <p className="mb-1.5 font-semibold text-[11px]">{t.heatmapLegendTitle}</p>
          <div
            className="h-2.5 w-36 rounded-xs"
            style={{
              background:
                'linear-gradient(90deg, rgb(28,79,217) 0%, rgb(28,186,230) 25%, rgb(56,209,87) 50%, rgb(240,204,26) 75%, rgb(219,38,38) 100%)',
            }}
          />
          <div className="mt-1 flex justify-between font-mono tabular-nums text-[10px] text-slate-600 dark:text-slate-400">
            <span>0 {unit}</span>
            <span>{preview.nurbs.maxDeviation.toFixed(3)} {unit}</span>
          </div>
        </div>
      )}

      {/* Barre de légende discrète des couleurs d'arêtes quand présentes */}
      {preview && (preview.boundarySegments.length > 0 || preview.nonManifoldSegments.length > 0) && (
        <div className="pointer-events-none absolute top-3 right-3 z-20 flex items-center gap-3 rounded-md border border-slate-200 dark:border-slate-700 bg-white/92 dark:bg-slate-900/92 px-2.5 py-1 text-xs text-slate-700 dark:text-slate-300">
          {preview.boundarySegments.length > 0 && (
            <span className="flex items-center gap-1.5 whitespace-nowrap">
              <span className="inline-block h-0.5 w-3 bg-red-600" aria-hidden="true" />
              {t.viewBoundary}
            </span>
          )}
          {preview.nonManifoldSegments.length > 0 && (
            <span className="flex items-center gap-1.5 whitespace-nowrap">
              <span className="inline-block h-0.5 w-3 bg-orange-600" aria-hidden="true" />
              {t.viewNonManifold}
            </span>
          )}
        </div>
      )}

      {/* Dock inférieur consolidé et repliable (sans backdrop-filter sur WebGL) */}
      <div className="pointer-events-none absolute bottom-4 left-1/2 z-20 flex -translate-x-1/2 flex-col items-center gap-1.5 max-w-[96%]">
        <button
          type="button"
          onClick={() => setDockOpen((v) => !v)}
          aria-expanded={dockOpen}
          className="pointer-events-auto flex items-center gap-1 rounded-md border border-slate-300 dark:border-slate-700 bg-white/95 dark:bg-slate-900/95 px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
        >
          {dockOpen ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronUp className="h-3.5 w-3.5" />}
          {dockOpen ? t.hideToolbar : t.showToolbar}
        </button>

        {dockOpen && (
          <div
            role="toolbar"
            aria-label="Contrôles de la vue 3D"
            className="pointer-events-auto flex flex-wrap items-center justify-center gap-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white/95 dark:bg-slate-900/95 p-1.5 shadow-sm"
          >
            {hasNurbs ? (
              <>
                <button
                  type="button"
                  onClick={() =>
                    setFlags((prev) => ({
                      ...prev,
                      nurbsSurface: true,
                      nurbsHeatmap: false,
                      shaded: false,
                    }))
                  }
                  className={dockBtnClass(flags.nurbsSurface && !flags.nurbsHeatmap)}
                >
                  <Box className="h-3.5 w-3.5" />
                  {t.viewNurbsSmooth}
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setFlags((prev) => ({
                      ...prev,
                      nurbsHeatmap: !prev.nurbsHeatmap,
                      nurbsSurface: prev.nurbsHeatmap ? true : false,
                      shaded: false,
                    }))
                  }
                  className={dockBtnClass(flags.nurbsHeatmap)}
                >
                  {t.viewHeatmap}
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setFlags((prev) => ({
                      ...prev,
                      nurbsSurface: false,
                      nurbsHeatmap: false,
                      shaded: true,
                      edges: true,
                    }))
                  }
                  className={dockBtnClass(!flags.nurbsSurface && !flags.nurbsHeatmap && flags.shaded)}
                >
                  {t.viewInputMesh}
                </button>
                <button
                  type="button"
                  onClick={() => toggleFlag('nurbsSeams')}
                  className={dockBtnClass(flags.nurbsSeams)}
                >
                  {t.viewSeams}
                </button>
                <button
                  type="button"
                  onClick={() => toggleFlag('wireframe')}
                  className={dockBtnClass(flags.wireframe)}
                >
                  {t.viewWireframe}
                </button>
              </>
            ) : (
              <>
                <button type="button" onClick={() => toggleFlag('shaded')} className={dockBtnClass(flags.shaded)}>
                  <Box className="h-3.5 w-3.5" />
                  {t.viewShaded}
                </button>
                <button type="button" onClick={() => toggleFlag('wireframe')} className={dockBtnClass(flags.wireframe)}>
                  {t.viewWireframe}
                </button>
                <button type="button" onClick={() => toggleFlag('edges')} className={dockBtnClass(flags.edges)}>
                  {t.viewEdges}
                </button>
                <button type="button" onClick={() => toggleFlag('boundary')} className={dockBtnClass(flags.boundary)}>
                  <span className="h-2 w-2 rounded-xs bg-red-600" aria-hidden="true" />
                  {t.viewBoundary}
                </button>
                <button type="button" onClick={() => toggleFlag('nonManifold')} className={dockBtnClass(flags.nonManifold)}>
                  <span className="h-2 w-2 rounded-xs bg-orange-600" aria-hidden="true" />
                  {t.viewNonManifold}
                </button>
              </>
            )}
            <div className="mx-0.5 h-4 w-px bg-slate-200 dark:bg-slate-700" aria-hidden="true" />
            <button type="button" onClick={() => toggleFlag('bbox')} className={dockBtnClass(flags.bbox)}>
              <Maximize2 className="h-3.5 w-3.5" />
              {t.viewBbox}
            </button>
            <button type="button" onClick={() => toggleFlag('grid')} className={dockBtnClass(flags.grid)}>
              <Grid3x3 className="h-3.5 w-3.5" />
              {t.viewGrid}
            </button>
            <button type="button" onClick={() => toggleFlag('axes')} className={dockBtnClass(flags.axes)}>
              {t.viewAxes}
            </button>
            <div className="mx-0.5 h-4 w-px bg-slate-200 dark:bg-slate-700" aria-hidden="true" />
            <button
              type="button"
              onClick={() => sceneApiRef.current?.fitCamera()}
              className={dockBtnClass(false)}
              title={t.viewReset}
            >
              <Crosshair className="h-3.5 w-3.5" />
              {t.viewReset}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
