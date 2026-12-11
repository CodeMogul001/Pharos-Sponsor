import React, {useEffect, useRef, useState} from 'react';
import * as THREE from 'three';
import {RoomEnvironment} from 'three/examples/jsm/environments/RoomEnvironment.js';

const MIDNIGHT_BG_HEX = '#030819';
const MIDNIGHT_GRID_COLOR = 0x416efc;
const MIDNIGHT_FOG_DENSITY = 0.042;

interface PharosThreeBackgroundProps {
  paused: boolean;
  lastOutcome: 'approved' | 'rejected' | null;
}

// Pre-allocated math helpers outside render loop (zero GC)
const _targetCoreColor = new THREE.Color();
const _dummy = new THREE.Object3D();

export const PharosThreeBackground: React.FC<PharosThreeBackgroundProps> = ({
  paused,
  lastOutcome,
}) => {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const [contextLost, setContextLost] = useState(false);

  const stateRef = useRef({
    paused,
    lastOutcome,
    pointerX: 0,
    pointerY: 0,
  });

  useEffect(() => {
    stateRef.current.paused = paused;
    stateRef.current.lastOutcome = lastOutcome;
  }, [paused, lastOutcome]);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    // Software WebGL detection via renderer string
    const isSoftwareGl = (() => {
      try {
        const probe = document.createElement('canvas');
        const gl = probe.getContext('webgl2');
        if (!gl) return true;
        const ext = gl.getExtension('WEBGL_debug_renderer_info');
        const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
        const gpu = String(gl.getParameter(param));
        gl.getExtension('WEBGL_lose_context')?.loseContext();
        return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
      } catch {
        return true;
      }
    })();

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: !isSoftwareGl,
        powerPreference: 'high-performance',
        alpha: false,
      });
    } catch {
      setContextLost(true);
      return;
    }

    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.15;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(container.clientWidth || window.innerWidth, container.clientHeight || window.innerHeight);
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    const canvas = renderer.domElement;
    canvas.style.display = 'block';
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    container.appendChild(canvas);

    const onContextLost = (e: Event) => {
      e.preventDefault();
      setContextLost(true);
    };
    const onContextRestored = () => {
      setContextLost(false);
    };
    canvas.addEventListener('webglcontextlost', onContextLost);
    canvas.addEventListener('webglcontextrestored', onContextRestored);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(MIDNIGHT_BG_HEX);
    scene.fog = new THREE.FogExp2(MIDNIGHT_BG_HEX, MIDNIGHT_FOG_DENSITY);

    const width = container.clientWidth || window.innerWidth;
    const height = container.clientHeight || window.innerHeight;
    const camera = new THREE.PerspectiveCamera(42, width / height, 0.1, 100);
    camera.position.set(-2.6, 2.4, 9.2);
    camera.lookAt(1.8, 0.2, 0);

    // Studio environment reflection via RoomEnvironment
    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    const roomEnv = new RoomEnvironment();
    const envRT = pmremGenerator.fromScene(roomEnv, 0.04);
    scene.environment = envRT.texture;
    roomEnv.dispose();
    pmremGenerator.dispose();

    // 3-Point Warm/Cool Studio Lighting
    const hemiLight = new THREE.HemisphereLight(0x6ee2fe, 0x030819, 0.85);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight(0xfff5e8, 2.2);
    keyLight.position.set(6, 9, 6);
    keyLight.castShadow = !isSoftwareGl;
    keyLight.shadow.mapSize.set(1024, 1024);
    keyLight.shadow.camera.left = -6;
    keyLight.shadow.camera.right = 6;
    keyLight.shadow.camera.top = 6;
    keyLight.shadow.camera.bottom = -6;
    keyLight.shadow.bias = -0.0005;
    keyLight.shadow.normalBias = 0.02;
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x416efc, 1.8);
    rimLight.position.set(-6, 3, -5);
    scene.add(rimLight);

    const accentPoint = new THREE.PointLight(0x6ee2fe, 3.2, 16, 1.8);
    accentPoint.position.set(2.4, 1.2, 2.2);
    scene.add(accentPoint);

    // Track disposable geometries & materials
    const disposables: {dispose: () => void}[] = [envRT];
    const track = <T extends {dispose: () => void}>(item: T): T => {
      disposables.push(item);
      return item;
    };

    // =========================================================================
    // Composite 9-Part Pharos Sponsorship Relay Monument
    // =========================================================================
    const monument = new THREE.Group();
    monument.position.set(2.8, -1.35, -0.8);
    scene.add(monument);

    const darkTitaniumMat = track(
      new THREE.MeshStandardMaterial({
        color: 0x0d193d,
        metalness: 0.88,
        roughness: 0.28,
      })
    );
    const brushedSilverMat = track(
      new THREE.MeshPhysicalMaterial({
        color: 0xcbd8eb,
        metalness: 0.92,
        roughness: 0.16,
        clearcoat: 0.4,
      })
    );
    const laserBlueMat = track(
      new THREE.MeshStandardMaterial({
        color: 0x416efc,
        emissive: 0x16329e,
        emissiveIntensity: 0.45,
        metalness: 0.72,
        roughness: 0.2,
      })
    );
    const ladyBlueMat = track(
      new THREE.MeshStandardMaterial({
        color: 0x7b5efc,
        emissive: 0x3b229c,
        emissiveIntensity: 0.4,
        metalness: 0.75,
        roughness: 0.22,
      })
    );
    const electroMat = track(
      new THREE.MeshStandardMaterial({
        color: 0x6ee2fe,
        emissive: 0x2299cc,
        emissiveIntensity: 0.65,
        metalness: 0.45,
        roughness: 0.18,
      })
    );
    const crystalCoreMat = track(
      new THREE.MeshPhysicalMaterial({
        color: 0x6ee2fe,
        emissive: 0x416efc,
        emissiveIntensity: 0.55,
        metalness: 0.05,
        roughness: 0.06,
        clearcoat: 1.0,
        clearcoatRoughness: 0.08,
        ior: 1.65,
        thickness: 1.4,
        attenuationColor: new THREE.Color(0x6ee2fe),
        transmission: isSoftwareGl ? 0 : 0.86,
        transparent: true,
        opacity: isSoftwareGl ? 0.72 : 1,
      })
    );

    // 1. Beveled octagonal base plinth (ExtrudeGeometry)
    const octShape = new THREE.Shape();
    const octRadius = 2.05;
    for (let i = 0; i < 8; i++) {
      const angle = (i / 8) * Math.PI * 2 + Math.PI / 8;
      const x = Math.cos(angle) * octRadius;
      const y = Math.sin(angle) * octRadius;
      if (i === 0) octShape.moveTo(x, y);
      else octShape.lineTo(x, y);
    }
    octShape.closePath();

    const plinthGeo = track(
      new THREE.ExtrudeGeometry(octShape, {
        depth: 0.24,
        bevelEnabled: true,
        bevelThickness: 0.06,
        bevelSize: 0.07,
        bevelSegments: 2,
      })
    );
    plinthGeo.rotateX(-Math.PI / 2);
    const plinth = new THREE.Mesh(plinthGeo, darkTitaniumMat);
    plinth.position.y = 0.06;
    plinth.receiveShadow = true;
    plinth.castShadow = true;
    monument.add(plinth);

    // 2. Lathe stator pedestal column
    const lathePts = [
      new THREE.Vector2(0.0, 0.0),
      new THREE.Vector2(1.35, 0.0),
      new THREE.Vector2(1.22, 0.18),
      new THREE.Vector2(0.92, 0.24),
      new THREE.Vector2(0.86, 0.52),
      new THREE.Vector2(1.06, 0.62),
      new THREE.Vector2(0.62, 0.78),
      new THREE.Vector2(0.0, 0.78),
    ];
    const statorGeo = track(new THREE.LatheGeometry(lathePts, 32));
    const stator = new THREE.Mesh(statorGeo, brushedSilverMat);
    stator.position.y = 0.3;
    stator.castShadow = true;
    stator.receiveShadow = true;
    monument.add(stator);

    // 3. Laser Blue collar ring
    const collarGeo = track(new THREE.CylinderGeometry(0.98, 1.04, 0.12, 32));
    const collar = new THREE.Mesh(collarGeo, laserBlueMat);
    collar.position.y = 0.88;
    monument.add(collar);

    // 4. Three architectural struts around the core
    const strutGeo = track(new THREE.BoxGeometry(0.11, 1.65, 0.16));
    for (let i = 0; i < 3; i++) {
      const angle = (i / 3) * Math.PI * 2;
      const strut = new THREE.Mesh(strutGeo, darkTitaniumMat);
      strut.position.set(Math.cos(angle) * 1.18, 1.85, Math.sin(angle) * 1.18);
      strut.rotation.y = -angle;
      strut.rotation.z = 0.18;
      strut.castShadow = true;
      monument.add(strut);
    }

    // 5. Floating crystalline Policy Core
    const coreGroup = new THREE.Group();
    coreGroup.position.set(0, 2.05, 0);
    monument.add(coreGroup);

    const corePrismGeo = track(new THREE.IcosahedronGeometry(0.66, 0));
    const corePrism = new THREE.Mesh(corePrismGeo, crystalCoreMat);
    corePrism.castShadow = true;
    coreGroup.add(corePrism);

    const innerFacetGeo = track(new THREE.OctahedronGeometry(0.32, 0));
    const innerFacet = new THREE.Mesh(innerFacetGeo, electroMat);
    coreGroup.add(innerFacet);

    // 6. Three concentric orbital gimbal rings
    const ringOuterGeo = track(new THREE.TorusGeometry(1.58, 0.036, 14, 72));
    const ringOuter = new THREE.Mesh(ringOuterGeo, laserBlueMat);
    ringOuter.rotation.x = Math.PI * 0.36;
    coreGroup.add(ringOuter);

    const ringMidGeo = track(new THREE.TorusGeometry(1.26, 0.028, 14, 64));
    const ringMid = new THREE.Mesh(ringMidGeo, ladyBlueMat);
    ringMid.rotation.y = Math.PI * 0.25;
    ringMid.rotation.x = -Math.PI * 0.22;
    coreGroup.add(ringMid);

    const ringInnerGeo = track(new THREE.TorusGeometry(0.98, 0.022, 12, 56));
    const ringInner = new THREE.Mesh(ringInnerGeo, electroMat);
    ringInner.rotation.z = Math.PI * 0.3;
    coreGroup.add(ringInner);

    // 7. Grounded floor rings & soft contact shadow (with polygonOffset to avoid Z-fighting)
    const floorRingMat = track(
      new THREE.MeshBasicMaterial({
        color: MIDNIGHT_GRID_COLOR,
        transparent: true,
        opacity: 0.22,
        side: THREE.DoubleSide,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
      })
    );
    const floorRing1Geo = track(new THREE.RingGeometry(2.35, 2.39, 64));
    floorRing1Geo.rotateX(-Math.PI / 2);
    const floorRing1 = new THREE.Mesh(floorRing1Geo, floorRingMat);
    floorRing1.position.y = 0.02;
    monument.add(floorRing1);

    const floorRing2Geo = track(new THREE.RingGeometry(3.2, 3.23, 64));
    floorRing2Geo.rotateX(-Math.PI / 2);
    const floorRing2 = new THREE.Mesh(floorRing2Geo, floorRingMat);
    floorRing2.position.y = 0.02;
    monument.add(floorRing2);

    // 8. Instanced orbital relay packets (56 micro-nodes)
    const packetCount = 56;
    const packetGeo = track(new THREE.OctahedronGeometry(0.065, 0));
    const packetMat = track(
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        emissive: 0x416efc,
        emissiveIntensity: 0.4,
        metalness: 0.6,
        roughness: 0.25,
      })
    );
    const packets = new THREE.InstancedMesh(packetGeo, packetMat, packetCount);
    packets.frustumCulled = false;

    const packetColors = [
      new THREE.Color(0x6ee2fe),
      new THREE.Color(0x416efc),
      new THREE.Color(0x7b5efc),
      new THREE.Color(0x0097ff),
    ];
    const packetOrbitData = Array.from({length: packetCount}, (_, i) => ({
      radius: 2.0 + (i % 7) * 0.42,
      speed: (0.16 + (i % 5) * 0.05) * (i % 2 === 0 ? 1 : -1),
      phase: (i / packetCount) * Math.PI * 2,
      yOffset: ((i % 9) - 4) * 0.42,
      scale: 0.75 + (i % 4) * 0.16,
    }));

    for (let i = 0; i < packetCount; i++) {
      packets.setColorAt(i, packetColors[i % packetColors.length]);
    }
    if (packets.instanceColor) packets.instanceColor.needsUpdate = true;
    packets.computeBoundingSphere();
    monument.add(packets);

    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }

    // Subtle pointer parallax
    const handlePointerMove = (e: PointerEvent) => {
      const nx = (e.clientX / Math.max(window.innerWidth, 1)) * 2 - 1;
      const ny = (e.clientY / Math.max(window.innerHeight, 1)) * 2 - 1;
      stateRef.current.pointerX = nx;
      stateRef.current.pointerY = ny;
    };
    window.addEventListener('pointermove', handlePointerMove, {passive: true});

    const handleResize = () => {
      if (!mountRef.current) return;
      const w = mountRef.current.clientWidth || window.innerWidth;
      const h = mountRef.current.clientHeight || window.innerHeight;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };
    window.addEventListener('resize', handleResize);

    let frameId = 0;
    let disposed = false;
    const clock = new THREE.Clock();

    function afterDraw(cb: () => void) {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      const sync = gl.fenceSync ? gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0) : null;
      gl.flush();
      if (!sync) {
        frameId = window.setTimeout(cb, 80);
        return;
      }
      const poll = () => {
        if (disposed) {
          gl.deleteSync(sync);
          return;
        }
        const status = gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (status === gl.UNSIGNALED) {
          frameId = window.setTimeout(poll, 5);
        } else {
          gl.deleteSync(sync);
          frameId = window.setTimeout(cb, 80);
        }
      };
      frameId = window.setTimeout(poll, 5);
    }

    function updateScene(delta: number, elapsed: number) {
      const current = stateRef.current;

      // Update policy core accent from active / paused / last simulation result
      if (current.paused) {
        _targetCoreColor.setHex(0xd97706);
      } else if (current.lastOutcome === 'rejected') {
        _targetCoreColor.setHex(0xef4444);
      } else if (current.lastOutcome === 'approved') {
        _targetCoreColor.setHex(0x6ee2fe);
      } else {
        _targetCoreColor.setHex(0x416efc);
      }
      crystalCoreMat.emissive.lerp(_targetCoreColor, 1 - Math.exp(-4 * delta));
      accentPoint.color.lerp(_targetCoreColor, 1 - Math.exp(-4 * delta));

      if (!prefersReducedMotion) {
        const speedMul = current.paused ? 0.18 : 1.0;
        coreGroup.position.y = 2.05 + Math.sin(elapsed * 1.1) * 0.09;
        corePrism.rotation.y += delta * 0.35 * speedMul;
        corePrism.rotation.x += delta * 0.18 * speedMul;
        innerFacet.rotation.y -= delta * 0.55 * speedMul;

        ringOuter.rotation.z += delta * 0.22 * speedMul;
        ringMid.rotation.x += delta * 0.28 * speedMul;
        ringInner.rotation.y += delta * 0.4 * speedMul;

        // Smooth camera parallax damping
        const targetCamX = -2.6 + current.pointerX * 0.35;
        const targetCamY = 2.4 - current.pointerY * 0.22;
        camera.position.x = THREE.MathUtils.damp(camera.position.x, targetCamX, 3.5, delta);
        camera.position.y = THREE.MathUtils.damp(camera.position.y, targetCamY, 3.5, delta);
        camera.lookAt(1.6, 0.25, 0);

        // Update instanced orbital packets
        for (let i = 0; i < packetCount; i++) {
          const item = packetOrbitData[i];
          const angle = item.phase + elapsed * item.speed * speedMul;
          _dummy.position.set(
            Math.cos(angle) * item.radius,
            2.0 + item.yOffset + Math.sin(elapsed * 0.9 + item.phase) * 0.14,
            Math.sin(angle) * item.radius
          );
          _dummy.rotation.set(angle, angle * 0.7, 0);
          _dummy.scale.setScalar(item.scale);
          _dummy.updateMatrix();
          packets.setMatrixAt(i, _dummy.matrix);
        }
        packets.instanceMatrix.needsUpdate = true;
      }
    }

    function tick() {
      if (disposed) return;
      const delta = Math.min(clock.getDelta(), 0.1);
      const elapsed = clock.getElapsedTime();

      updateScene(delta, elapsed);
      renderer.render(scene, camera);

      if (prefersReducedMotion) {
        // Render once on reduced motion unless preset changes
        frameId = window.setTimeout(() => {
          if (!disposed) tick();
        }, 350);
      } else if (isSoftwareGl) {
        afterDraw(tick);
      } else {
        frameId = requestAnimationFrame(tick);
      }
    }

    tick();

    return () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('resize', handleResize);
      canvas.removeEventListener('webglcontextlost', onContextLost);
      canvas.removeEventListener('webglcontextrestored', onContextRestored);

      for (const item of disposables) {
        item.dispose();
      }
      renderer.dispose();
      if (canvas.parentNode === container) {
        container.removeChild(canvas);
      }
    };
  }, []);

  return (
    <div
      ref={mountRef}
      aria-hidden="true"
      className="fixed inset-0 z-0 pointer-events-none overflow-hidden"
      style={{
        background: contextLost
          ? `radial-gradient(circle at 75% 35%, rgba(65, 110, 252, 0.22), ${MIDNIGHT_BG_HEX} 65%)`
          : MIDNIGHT_BG_HEX,
      }}
    />
  );
};
