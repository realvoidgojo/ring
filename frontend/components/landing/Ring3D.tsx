"use client";

import { Canvas, useFrame } from "@react-three/fiber";
import { useRef } from "react";
import * as THREE from "three";
import { Float, MeshDistortMaterial, MeshWobbleMaterial } from "@react-three/drei";

function RotatingRing() {
  const meshRef = useRef<THREE.Mesh>(null);

  useFrame((state) => {
    if (meshRef.current) {
      meshRef.current.rotation.x = state.clock.getElapsedTime() * 0.5;
      meshRef.current.rotation.y = state.clock.getElapsedTime() * 0.8;
    }
  });

  return (
    <group>
      <mesh ref={meshRef}>
        <torusGeometry args={[8, 0.4, 32, 100]} />
        <meshStandardMaterial
          color="#00b29c"
          emissive="#00b29c"
          emissiveIntensity={4}
          roughness={0}
          metalness={1}
        />
      </mesh>
      
      {/* Outer glow ring */}
      <mesh rotation={[Math.PI / 2, 0, 0]}>
        <torusGeometry args={[8.5, 0.05, 16, 100]} />
        <MeshWobbleMaterial
          color="#00b29c"
          speed={2}
          factor={0.1}
          transparent
          opacity={0.5}
        />
      </mesh>

      {/* Subtle particle field inside */}
      <points>
        <bufferGeometry>
          <bufferAttribute
            attach="attributes-position"
            count={100}
            array={new Float32Array(300).map(() => (Math.random() - 0.5) * 15)}
            itemSize={3}
          />
        </bufferGeometry>
        <pointsMaterial size={0.05} color="#00b29c" transparent opacity={0.5} />
      </points>
    </group>
  );
}

export default function Ring3D() {
  return (
    <div className="w-full h-full min-h-[300px]">
      <Canvas camera={{ position: [0, 0, 20], fov: 45 }} gl={{ antialias: true }}>
        <ambientLight intensity={0.5} />
        <pointLight position={[10, 10, 10]} intensity={1.5} color="#00b29c" />
        <spotLight position={[-10, 10, 10]} angle={0.15} penumbra={1} intensity={2} color="#ffffff" />
        
        <Float speed={3} rotationIntensity={1.5} floatIntensity={2}>
          <RotatingRing />
        </Float>
      </Canvas>
    </div>
  );
}
