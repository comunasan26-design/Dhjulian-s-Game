"use client";

import { type CSSProperties, useEffect, useRef, useState } from "react";
import { Sinete } from "./Art";

/**
 * O sinete das cartas (código da sala e código de skin) em 3D: o mesmo modelo do Meshy do selo da ranqueada
 * (public/tavern/3d/sinete.glb), em pé, desenhado num canvas do tamanho do desenho antigo (150x360). O movimento do
 * carimbo continua no CSS (`.tv-sinete`, `.stamping`, `.done`), que mexe neste elemento; a cera é a de sempre. Sem
 * WebGL (ou enquanto o modelo carrega) fica o desenho 2D.
 */
export function Sinete3D({ className = "", style }: { className?: string; style?: CSSProperties }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [pronto, setPronto] = useState(false);

  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    let vivo = true;
    let limpar = () => {};
    void (async () => {
      const [THREE, { model }, { RoomEnvironment }] = await Promise.all([
        import("three"),
        import("./mesa3d"),
        import("three/examples/jsm/environments/RoomEnvironment.js"),
      ]);
      const stamp = await model("sinete");
      if (!vivo) return;
      const W = 150, H = 360, dpr = Math.min(2, window.devicePixelRatio || 1);
      const r = new THREE.WebGLRenderer({ canvas: c, alpha: true, antialias: true });
      r.setPixelRatio(dpr);
      r.setSize(W, H, false);
      r.outputColorSpace = THREE.SRGBColorSpace;
      r.toneMapping = THREE.ACESFilmicToneMapping;
      r.toneMappingExposure = 1.05;
      const scene = new THREE.Scene();
      const pm = new THREE.PMREMGenerator(r);
      const env = pm.fromScene(new RoomEnvironment(), 0.04).texture;
      pm.dispose();
      scene.environment = env;
      scene.environmentIntensity = 0.45;
      // a luz da mesa do lobby: de trás e da esquerda, quente
      const sol = new THREE.DirectionalLight(0xffe0bc, 2.1);
      sol.position.set(-2, 3, 2.5);
      scene.add(sol, new THREE.AmbientLight(0xffe8d0, 0.25));
      // o modelo vem deitado (z para cima, a face em z = 0): em pé, um pouco virado para a câmera
      const g = new THREE.Group();
      stamp.rotation.x = -Math.PI / 2;
      g.add(stamp);
      g.rotation.set(0.22, -0.35, 0);
      scene.add(g);
      const box = new THREE.Box3().setFromObject(g);
      const size = box.getSize(new THREE.Vector3()), mid = box.getCenter(new THREE.Vector3());
      // câmera ortográfica do tamanho do desenho: o pé do sinete embaixo, como a origem do CSS (75px, 324px)
      const k = Math.max(size.x / (W * 0.92), size.y / (H * 0.86));
      const cam = new THREE.OrthographicCamera((-W / 2) * k, (W / 2) * k, (H / 2) * k, (-H / 2) * k, -1e4, 1e4);
      const pe = (H - 324) * k;
      cam.position.set(mid.x, box.min.y - pe + (H / 2) * k, 1000);
      cam.lookAt(mid.x, box.min.y - pe + (H / 2) * k, 0);
      r.render(scene, cam);
      setPronto(true);
      limpar = () => {
        r.dispose();
        env.dispose();
        (stamp.material as { dispose(): void }).dispose();
      };
    })().catch((e) => console.warn("sinete 3D indisponível:", e));
    return () => {
      vivo = false;
      limpar();
    };
  }, []);

  return (
    <span className={className} style={{ display: "block", width: 150, height: 360, ...style }} aria-hidden>
      <canvas ref={canvas} width={150} height={360} style={{ width: 150, height: 360, display: pronto ? "block" : "none" }} />
      {!pronto && <Sinete style={{ position: "absolute", left: 0, top: 0 }} />}
    </span>
  );
}
