"use client";
import { useEffect, useRef } from "react";
import * as THREE from "three";

/**
 * A receipt tape that feeds through two rollers in an S-curve, with invoices printed on it
 * and getting stamped PAID as they go by. Built with three.js; draws one still frame for
 * people who prefer reduced motion, and pauses when off screen.
 */

const ROWS: [string, string, string, boolean][] = [
  ["KP/26-27/0092", "Indus Hardware", "1,12,100", true],
  ["KP/26-27/0103", "Godavari Bottling", "2,23,846", true],
  ["KP/26-27/0105", "Kalinga Agro", "2,58,892", false],
  ["KP/26-27/0096", "Neelkanth Pharma", "2,01,376", true],
  ["KP/26-27/0119", "Indus Hardware", "61,950", false],
  ["KP/26-27/0137", "Chettinad Home", "65,608", true],
  ["KP/26-27/0130", "Coastal Spice Co", "64,546", true],
  ["KP/26-27/0146", "Vindhya Paper", "3,04,300", true],
];

function paperTexture(maxAnisotropy: number) {
  const W = 512, H = 2048;
  const c = document.createElement("canvas");
  c.width = W; c.height = H;
  const g = c.getContext("2d")!;
  g.fillStyle = "#eef0ea";
  g.fillRect(0, 0, W, H);
  // faint paper grain
  for (let i = 0; i < 2600; i++) {
    g.fillStyle = `rgba(0,0,0,${Math.random() * 0.035})`;
    g.fillRect(Math.random() * W, Math.random() * H, 1.5, 1.5);
  }
  const mono = "ui-monospace, 'Geist Mono', Menlo, Consolas, monospace";
  const block = H / ROWS.length;
  ROWS.forEach(([num, who, amt, paid], i) => {
    const y = i * block;
    g.fillStyle = "#1b1f19";
    g.font = `500 26px ${mono}`;
    g.fillText("INVOICE", 40, y + 62);
    g.textAlign = "right";
    g.fillText(num, W - 40, y + 62);
    g.textAlign = "left";
    g.fillStyle = "#5b6258";
    g.font = `22px ${mono}`;
    g.fillText(who, 40, y + 104);
    for (let l = 0; l < 3; l++) {
      g.fillStyle = "#c9cdc4";
      g.fillRect(40, y + 130 + l * 22, 200 + ((i * 37 + l * 53) % 160), 8);
    }
    g.fillStyle = "#1b1f19";
    g.font = `500 34px ${mono}`;
    g.textAlign = "right";
    g.fillText(`₹${amt}`, W - 40, y + 210);
    g.textAlign = "left";
    // perforation
    g.strokeStyle = "#b9beb3";
    g.setLineDash([8, 8]);
    g.lineWidth = 2;
    g.beginPath(); g.moveTo(24, y + block - 2); g.lineTo(W - 24, y + block - 2); g.stroke();
    g.setLineDash([]);
    if (paid) {
      g.save();
      g.translate(W - 150, y + 140);
      g.rotate(-0.22);
      g.strokeStyle = "#1fae6f";
      g.fillStyle = "#1fae6f";
      g.lineWidth = 5;
      g.strokeRect(-78, -32, 156, 64);
      g.font = `600 40px ${mono}`;
      g.textAlign = "center";
      g.textBaseline = "middle";
      g.fillText("PAID", 0, 2);
      g.restore();
    }
  });
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = maxAnisotropy;
  return tex;
}

/** A flat ribbon that follows a curve lying in the XY plane, `width` deep along Z. */
function ribbon(curve: THREE.Curve<THREE.Vector3>, width: number, segments: number) {
  const pos: number[] = [], uv: number[] = [], idx: number[] = [];
  const lengths = curve.getLengths(segments);
  const total = lengths[lengths.length - 1] ?? 0;
  for (let i = 0; i <= segments; i++) {
    const p = curve.getPointAt(i / segments);
    const v = (i / segments) * total;
    pos.push(p.x, p.y, -width / 2, p.x, p.y, width / 2);
    uv.push(0, -v, 1, -v);
    if (i < segments) {
      const a = i * 2;
      idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return { geo, length: total };
}

function arc(cx: number, cy: number, r: number, from: number, to: number, steps: number) {
  const out: THREE.Vector3[] = [];
  for (let i = 0; i <= steps; i++) {
    const a = THREE.MathUtils.degToRad(from + ((to - from) * i) / steps);
    out.push(new THREE.Vector3(cx + r * Math.cos(a), cy + r * Math.sin(a), 0));
  }
  return out;
}

function roller(radius: number, length: number) {
  const group = new THREE.Group();
  const metal = new THREE.MeshStandardMaterial({ color: 0x3a3f39, metalness: 0.75, roughness: 0.32 });
  const mint = new THREE.MeshStandardMaterial({ color: 0x3ddc97, metalness: 0.2, roughness: 0.35, emissive: 0x0d4a30, emissiveIntensity: 0.6 });
  const core = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, length, 64), metal);
  core.rotation.x = Math.PI / 2;
  group.add(core);
  for (const side of [-1, 1]) {
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(radius * 1.18, radius * 1.18, 0.16, 64), mint);
    cap.rotation.x = Math.PI / 2;
    cap.position.z = side * (length / 2 + 0.08);
    group.add(cap);
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(radius * 0.38, radius * 0.38, 0.2, 32), metal);
    hub.rotation.x = Math.PI / 2;
    hub.position.z = side * (length / 2 + 0.18);
    group.add(hub);
  }
  return group;
}

export function InvoiceTape({ className, style }: { className?: string; style?: React.CSSProperties }) {
  const host = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: "low-power" });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.domElement.setAttribute("aria-hidden", "true");
    renderer.domElement.style.display = "block";
    el.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(32, 1, 0.1, 100);
    const camHome = new THREE.Vector3(5.2, 1.6, 11);
    camera.position.copy(camHome);

    scene.add(new THREE.AmbientLight(0xffffff, 0.35));
    const key = new THREE.DirectionalLight(0xffffff, 2.4);
    key.position.set(6, 8, 7);
    scene.add(key);
    const rim = new THREE.PointLight(0x3ddc97, 30, 20);
    rim.position.set(-4, -2, 3);
    scene.add(rim);

    // S-curve: in from the top, over roller A, under roller B, out at the bottom.
    const rA = 0.62, rB = 0.62, gap = 0.035;
    const A = new THREE.Vector2(0.75, 1.25), B = new THREE.Vector2(-0.75, -1.25);
    // Roller A is wrapped clockwise (150° round to -150°), roller B anticlockwise (30° round to 330°).
    const pts = [
      new THREE.Vector3(-1.4, 5.2, 0),
      ...arc(A.x, A.y, rA + gap, 150, -150, 14),
      ...arc(B.x, B.y, rB + gap, 30, 330, 14),
      new THREE.Vector3(1.4, -5.2, 0),
    ];
    const curve = new THREE.CatmullRomCurve3(pts, false, "centripetal");

    const width = 1.5;
    const tex = paperTexture(renderer.capabilities.getMaxAnisotropy());
    const { geo } = ribbon(curve, width, 600);
    const texLength = width * 4; // texture is 1:4, so one copy covers 4 widths of tape
    tex.repeat.set(1, 1 / texLength);
    const paper = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ map: tex, roughness: 0.85, side: THREE.DoubleSide }));

    const rollerA = roller(rA, width + 0.1);
    rollerA.position.set(A.x, A.y, 0);
    const rollerB = roller(rB, width + 0.1);
    rollerB.position.set(B.x, B.y, 0);

    const group = new THREE.Group();
    group.add(paper, rollerA, rollerB);
    group.rotation.set(-0.08, -0.5, -0.12);
    scene.add(group);

    const pointer = new THREE.Vector2();
    const onPointer = (e: PointerEvent) => {
      const r = el.getBoundingClientRect();
      pointer.set(((e.clientX - r.left) / r.width) * 2 - 1, ((e.clientY - r.top) / r.height) * 2 - 1);
    };
    window.addEventListener("pointermove", onPointer);

    const resize = () => {
      const w = el.clientWidth, h = el.clientHeight;
      if (!w || !h) return;
      renderer.setSize(w, h, false);
      renderer.domElement.style.width = "100%";
      renderer.domElement.style.height = "100%";
      camera.aspect = w / h;
      // keep the whole S in frame on narrow screens
      camera.position.z = camHome.z * Math.max(1, 0.75 / camera.aspect);
      camera.updateProjectionMatrix();
      if (reduce) draw();
    };
    const ro = new ResizeObserver(resize);
    ro.observe(el);

    const speed = 0.55; // world units of tape per second
    let visible = true, raf = 0, last = performance.now();
    const target = new THREE.Vector3(0, 0, 0);

    function draw() {
      camera.lookAt(target);
      renderer.render(scene, camera);
    }
    function frame(now: number) {
      raf = requestAnimationFrame(frame);
      if (!visible || document.hidden) { last = now; return; }
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      tex.offset.y += (speed * dt) / texLength;
      const spin = speed * dt;
      rollerA.rotation.z -= spin / rA;
      rollerB.rotation.z += spin / rB;
      camera.position.x += (camHome.x + pointer.x * 0.9 - camera.position.x) * 0.04;
      camera.position.y += (camHome.y - pointer.y * 0.6 - camera.position.y) * 0.04;
      draw();
    }

    const io = new IntersectionObserver(([entry]) => { visible = entry?.isIntersecting ?? true; });
    io.observe(el);
    resize();
    if (reduce) draw(); else raf = requestAnimationFrame(frame);

    return () => {
      cancelAnimationFrame(raf);
      io.disconnect();
      ro.disconnect();
      window.removeEventListener("pointermove", onPointer);
      scene.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.geometry) m.geometry.dispose();
        const mat = m.material as THREE.Material | THREE.Material[] | undefined;
        if (Array.isArray(mat)) mat.forEach((x) => x.dispose()); else mat?.dispose();
      });
      tex.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    };
  }, []);

  return <div ref={host} className={className} style={style} />;
}
