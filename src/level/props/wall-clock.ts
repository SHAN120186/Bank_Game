import * as THREE from 'three';
import { defineProp } from '../LevelBuilder';

export interface WallClockParams {
  /** Diameter. */
  size: number;
  /** Shown time, hours 0-12 (decimal). */
  time: number;
}

/** Round wall clock (front on local +Z); place it on the wall face at the wanted height. */
export default defineProp<WallClockParams>('wallClock', { size: 1.1, time: 9.9 }, (pb, p) => {
  const r = p.size / 2;
  pb.cylinder('ceramic', r, r, 0.05, 0, 0, 0.025, { rotX: Math.PI / 2, segments: 32 });
  pb.geometry('brass', new THREE.TorusGeometry(r, r * 0.09, 8, 36), 0, 0, 0.05);
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    pb.box('blackMetal', r * 0.05, r * (i % 3 === 0 ? 0.2 : 0.1), 0.01, Math.sin(a) * r * 0.8, Math.cos(a) * r * 0.8, 0.055, { rotZ: -a, castShadow: false });
  }
  const hour = ((p.time % 12) / 12) * Math.PI * 2;
  const minute = (p.time % 1) * Math.PI * 2;
  pb.box('blackMetal', r * 0.07, r * 0.5, 0.012, (Math.sin(hour) * r * 0.5) / 2, (Math.cos(hour) * r * 0.5) / 2, 0.065, { rotZ: -hour, castShadow: false });
  pb.box('blackMetal', r * 0.045, r * 0.74, 0.012, (Math.sin(minute) * r * 0.74) / 2, (Math.cos(minute) * r * 0.74) / 2, 0.075, { rotZ: -minute, castShadow: false });
  pb.cylinder('brass', r * 0.07, r * 0.07, 0.03, 0, 0, 0.08, { rotX: Math.PI / 2, segments: 10, castShadow: false });
});
