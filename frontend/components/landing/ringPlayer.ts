import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";

// Softbox reflections in view space. The crown and rims are measured in the
// band’s local frame so the lettering stays legible while the band tilts.
function sterling(inlay: THREE.Texture) {
  return new THREE.ShaderMaterial({
    uniforms: { inlay: { value: inlay } },
    vertexShader: `
      varying vec2 st;
      varying vec3 n;
      varying float crown;
      void main() {
        st = uv;
        n = normalMatrix * normal;
        crown = normal.y;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
      }
    `,
    fragmentShader: `
      uniform sampler2D inlay;
      varying vec2 st;
      varying vec3 n;
      varying float crown;

      float strip(float x, float width) {
        return exp(-x*x/(width*width));
      }
      void main() {
        vec3 normal = normalize(n);
        vec3 r = reflect(vec3(0.,0.,-1.), normal);
        float edge = abs(crown);
        float rim = pow(1. - max(normal.z, 0.), 3.);
        float silver = .024 + .14 * edge + .15 * rim;
        silver += (.22 + .92 * strip(r.x - .24, .66)) * strip(edge - .75, .17);
        silver += .82 * strip(r.x + .78, .11) * strip(r.y - .38, .44);
        silver += .75 * strip(r.y - .82, .14) * strip(r.x - .3, .38);
        silver += .48 * strip(r.y + .7, .22) * smoothstep(.2,.7,edge);
        silver += .64 * strip(edge - .98, .038);
        vec3 ink = texture2D(inlay, st).rgb;
        vec3 metal = vec3(.95, .98, 1.) * silver;
        gl_FragColor = vec4(metal * (1. - ink.g) + ink * 1.6, 1.);
        #include <colorspace_fragment>
      }
    `,
  });
}

export async function createPlayer(canvas: HTMLCanvasElement, hero: HTMLElement) {
  const gl = canvas.getContext("webgl2", { alpha: true, antialias: true });
  if (!gl) throw new Error("WebGL unavailable");
  const { scene } = await new GLTFLoader().loadAsync("/memory.glb");
  const band = scene.children[0] as THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
  const inlay = band.material.emissiveMap;
  if (!inlay) throw new Error("Missing inscription");
  const renderer = new THREE.WebGLRenderer({ canvas, context: gl, alpha: true, antialias: true });
  const camera = new THREE.OrthographicCamera(-1.125, 1.125, 1.125, -1.125, .1, 10);
  camera.position.z = 6;
  const stage = new THREE.Scene();
  const material = sterling(inlay);
  const ring = new THREE.Mesh(band.geometry, material);
  stage.add(ring);
  const poster = canvas.parentElement!.querySelector("img")!;
  const resize = new ResizeObserver(() => {
    const size = Math.ceil(canvas.clientWidth * Math.min(Math.max(2, devicePixelRatio), 3));
    renderer.setSize(size, size, false);
  });
  resize.observe(canvas);

  const cursor = new THREE.Vector2();
  const tilt = new THREE.Vector2();
  function point(e: PointerEvent) {
    const box = hero.getBoundingClientRect();
    cursor.set((e.clientX - box.left) / box.width * 2 - 1, (e.clientY - box.top) / box.height * 2 - 1);
  }
  function reset() {
    cursor.set(0, 0);
  }

  let time = 0;
  let last = 0;
  function frame(now: number) {
    const dt = Math.min((now - last) / 1000, .05);
    last = now;
    time += dt;
    tilt.lerp(cursor, 1 - Math.exp(-6 * dt));
    ring.rotation.set(
      .59 + .13 * Math.sin(time * .73) + tilt.y * .42,
      time * Math.PI / 12.5 + tilt.x * 1.2,
      -.42 + .15 * Math.sin(time * .52) + tilt.x * .48,
      "ZXY"
    );
    renderer.render(stage, camera);
    if (canvas.style.opacity !== "1") {
      canvas.style.opacity = "1";
      poster.style.visibility = "hidden";
    }
  }

  function setActive(active: boolean) {
    renderer.setAnimationLoop(active ? frame : null);
    if (active) {
      hero.addEventListener("pointermove", point);
      hero.addEventListener("pointerleave", reset);
    } else {
      hero.removeEventListener("pointermove", point);
      hero.removeEventListener("pointerleave", reset);
      canvas.style.opacity = "0";
      poster.style.visibility = "visible";
    }
  }
  function lost() {
    setActive(false);
  }
  canvas.addEventListener("webglcontextlost", lost);
  return {
    setActive,
    dispose() {
      setActive(false);
      canvas.removeEventListener("webglcontextlost", lost);
      resize.disconnect();
      inlay.dispose();
      band.geometry.dispose();
      band.material.dispose();
      material.dispose();
      renderer.dispose();
    },
  };
}
