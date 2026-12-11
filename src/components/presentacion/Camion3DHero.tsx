// Camión de caja seca hecho con primitivas, girando lentamente. Fondo transparente.
import { useRef } from 'react'
import { Canvas, useFrame } from '@react-three/fiber'
import type { Group } from 'three'

const ROJO = '#C41230'

function Rueda({ x, z }: { x: number; z: number }) {
  return (
    <group position={[x, 0.42, z]} rotation={[Math.PI / 2, 0, 0]}>
      <mesh>
        <cylinderGeometry args={[0.42, 0.42, 0.3, 24]} />
        <meshStandardMaterial color="#1f1f1f" roughness={0.9} />
      </mesh>
      <mesh>
        <cylinderGeometry args={[0.2, 0.2, 0.32, 16]} />
        <meshStandardMaterial color="#bdbdbd" metalness={0.6} roughness={0.4} />
      </mesh>
    </group>
  )
}

function Camion({ animar }: { animar: boolean }) {
  const ref = useRef<Group>(null)
  useFrame((_, dt) => {
    if (animar && ref.current) ref.current.rotation.y += dt * 0.35
  })
  return (
    <group ref={ref} rotation={[0, -0.6, 0]} position={[0, -1.1, 0]}>
      {/* chasis */}
      <mesh position={[0, 0.62, 0]}>
        <boxGeometry args={[6.2, 0.18, 1.5]} />
        <meshStandardMaterial color="#2a2a2a" />
      </mesh>
      {/* caja seca */}
      <mesh position={[-0.7, 1.95, 0]}>
        <boxGeometry args={[4.4, 2.4, 1.9]} />
        <meshStandardMaterial color="#ffffff" roughness={0.55} />
      </mesh>
      {/* franja roja a ambos lados */}
      {[0.96, -0.96].map((z) => (
        <mesh key={z} position={[-0.7, 1.55, z]}>
          <boxGeometry args={[4.4, 0.42, 0.02]} />
          <meshStandardMaterial color={ROJO} />
        </mesh>
      ))}
      {/* cabina */}
      <mesh position={[2.35, 1.45, 0]}>
        <boxGeometry args={[1.35, 1.5, 1.8]} />
        <meshStandardMaterial color="#ffffff" roughness={0.5} />
      </mesh>
      <mesh position={[2.35, 0.95, 0]}>
        <boxGeometry args={[1.37, 0.3, 1.82]} />
        <meshStandardMaterial color={ROJO} />
      </mesh>
      {/* parabrisas y ventanas */}
      <mesh position={[3.03, 1.75, 0]}>
        <boxGeometry args={[0.02, 0.6, 1.5]} />
        <meshStandardMaterial color="#27323d" metalness={0.5} roughness={0.2} />
      </mesh>
      {[0.91, -0.91].map((z) => (
        <mesh key={z} position={[2.5, 1.75, z]}>
          <boxGeometry args={[0.7, 0.55, 0.02]} />
          <meshStandardMaterial color="#27323d" metalness={0.5} roughness={0.2} />
        </mesh>
      ))}
      {/* defensa y faros */}
      <mesh position={[3.05, 0.7, 0]}>
        <boxGeometry args={[0.12, 0.25, 1.8]} />
        <meshStandardMaterial color="#3a3a3a" />
      </mesh>
      {[0.6, -0.6].map((z) => (
        <mesh key={z} position={[3.04, 1.05, z]}>
          <boxGeometry args={[0.03, 0.16, 0.34]} />
          <meshStandardMaterial color="#fff6d6" emissive="#fff0b0" emissiveIntensity={0.6} />
        </mesh>
      ))}
      {/* ruedas */}
      {[2.3, -1.3, -2.3].map((x) => (
        <group key={x}>
          <Rueda x={x} z={0.82} />
          <Rueda x={x} z={-0.82} />
        </group>
      ))}
      {/* sombra de contacto */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.01, 0]}>
        <circleGeometry args={[3.6, 48]} />
        <meshBasicMaterial color="#000000" transparent opacity={0.12} />
      </mesh>
    </group>
  )
}

export default function Camion3DHero({ animar = true }: { animar?: boolean }) {
  return (
    <Canvas
      camera={{ position: [6.5, 3.2, 7.5], fov: 34 }}
      dpr={[1, 2]}
      gl={{ alpha: true, antialias: true }}
      style={{ background: 'transparent' }}
      aria-hidden
    >
      <ambientLight intensity={0.95} />
      <directionalLight position={[6, 9, 5]} intensity={1.6} />
      <directionalLight position={[-6, 4, -4]} intensity={0.5} />
      <Camion animar={animar} />
    </Canvas>
  )
}
