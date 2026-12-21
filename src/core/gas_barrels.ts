// 터지는 가스통 (병맛 업그레이드 S2, 2026-12-21 사용자 승인): 배치·제거. 판정(맞힘·폭발)은 match.ts.
// 배치는 지도와 같은 시드 + 소금으로 서버·화면이 각자 똑같이 만든다(지도처럼 네트워크로 보내지 않음).
// 통은 지도 장애물(원기둥)로 들어가 몸·총알·시야를 막고, 터지면 removeObstacle 로 격자에서 빠진다.
import { createRng } from './rng.ts';
import { addObstacle, buildingAt, isBlocked, removeObstacle, terrainAt, type MapData, type TownKind } from './map.ts';

export interface BarrelsConfig {
  /** 섬 전체 통 수(대략 — 빈 땅을 못 찾으면 줄어듦) */
  count: number;
  /** 한 무더기 최대 통 수 (연쇄 폭발) */
  clusterMax: number;
  /** 통 반지름·높이 (m) */
  r: number;
  h: number;
  /** 체력 — 총알은 머리 피해 × bulletMul 만큼 깎음 */
  hp: number;
  bulletMul: number;
  /** 폭발 반경(m)·가운데 피해(거리만큼 줄어듦)·차·다른 통에 주는 배율 */
  radius: number;
  damage: number;
  vehicleMul: number;
  /** 다른 통에 주는 배율 (붙어 있는 통은 연쇄로 터지게 — 2 면 약 2.5m 안) */
  chainMul: number;
  /** 마을 종류별 뽑힐 무게 */
  townWeight: Partial<Record<TownKind, number>>;
  /** 폭발 한가운데에서 날아가는 높이(m)·수평 속도(m/s) — 멀수록 줄어듦 (S3 크게 날리기, 0 이면 안 날림) */
  launchUp: number;
  launchSpeed: number;
  /** 마을 가운데에서 반지름 × [최소, 최대] */
  ring: [number, number];
  /** 건물·문 앞·바닥 아이템에서 이만큼(m) 떨어진 곳에만 (실내·출입구를 막지 않게) */
  clearM: number;
}

export interface Barrel {
  id: number;
  x: number;
  z: number;
  /** 바닥 높이 */
  y: number;
  hp: number;
  /** map.obstacles 의 인덱스 */
  obs: number;
  alive: boolean;
}

export const BARREL_RNG_SALT = 0x6a5_ba11;

/** 가스통을 놓는다 — 지도 생성 바로 뒤(서버 prepareMatch·화면 시작)에 같은 순서로 불러야 둘이 같다 */
export function spawnBarrels(map: MapData, cfg: BarrelsConfig, seed: number): Barrel[] {
  const out: Barrel[] = [];
  const g = createRng(seed ^ BARREL_RNG_SALT);
  const towns = map.towns.filter((t) => (cfg.townWeight[t.kind] ?? 0) > 0);
  if (!towns.length) return out;
  const total = towns.reduce((s, t) => s + (cfg.townWeight[t.kind] ?? 0), 0);
  let tries = 0;
  while (out.length < cfg.count && tries++ < cfg.count * 20) {
    let pick = g.next() * total;
    let town = towns[0]!;
    for (const t of towns) {
      pick -= cfg.townWeight[t.kind] ?? 0;
      if (pick <= 0) {
        town = t;
        break;
      }
    }
    const a = g.range(0, Math.PI * 2);
    const d = town.r * g.range(cfg.ring[0], cfg.ring[1]);
    const cx = town.x + Math.cos(a) * d;
    const cz = town.z + Math.sin(a) * d;
    const n = 1 + Math.floor(g.next() * cfg.clusterMax);
    // 무더기 간격: 아래 빈 땅 검사(통 둘레 0.3m)를 앞 통이 통과하도록 2r + 0.3 보다 넓게 (RC-137 — 예전 2.4r 은 늘 막혀 무더기가 안 생김)
    const gap = cfg.r * 2 + 0.4;
    for (let k = 0; k < n && out.length < cfg.count; k++) {
      const ka = g.range(0, Math.PI * 2);
      const x = k === 0 ? cx : cx + Math.cos(ka) * gap;
      const z = k === 0 ? cz : cz + Math.sin(ka) * gap;
      // 빈 땅(통 둘레 0.3m 여유)만 — 앞서 놓은 통도 장애물이라 겹치지 않는다
      if (isBlocked(map, x, z, cfg.r + 0.3)) continue;
      // 건물 안·바로 옆, 문 앞, 바닥 아이템 자리는 피한다 (마을 안 빈 땅)
      if (buildingAt(map, x, z, cfg.clearM) >= 0) continue;
      if (map.buildings.some((b) => b.doors.some((d) => Math.hypot(d.ox - x, d.oz - z) < cfg.clearM + 1.5))) continue;
      if (map.lootPoints.some((p) => Math.hypot(p.x - x, p.z - z) < cfg.clearM)) continue;
      const y = terrainAt(map, x, z);
      const id = out.length;
      const obs = addObstacle(map, { type: 'barrel', shape: 'circle', x, z, r: cfg.r, y0: y, h: y + cfg.h, style: 0, barrel: id });
      out.push({ id, x, z, y, hp: cfg.hp, obs, alive: true });
    }
  }
  return out;
}

/** 통이 터져 없어짐 (지도에서 빠짐) */
export function removeBarrel(map: MapData, b: Barrel): void {
  if (!b.alive) return;
  b.alive = false;
  b.hp = 0;
  removeObstacle(map, b.obs);
}
