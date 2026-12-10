/**
 * 3인칭 숄더뷰 카메라 기본값 (RC-026) — 카메라 수치는 모두 여기 한 곳.
 * 시야각·거리·어깨 오프셋은 설정 메뉴에서 사용자가 바꿀 수 있다(settings.ts camera). 단위: 도·미터·초.
 * three.js 의 fov 는 세로 시야각이다(16:9 에서 세로 55° ≈ 가로 85°).
 */
export const CAMERA = {
  /** 세로 시야각 (평소) */
  fov: 55,
  /** 달릴 때 더하는 시야각 */
  sprintFovAdd: 5,
  /** 가로 시야각 상한 — 화면이 가로로 아주 길면(휴대폰) 세로 fov 를 줄여 원근 과장을 막는다.
   *  RC-102: 100 → 120 — 100 이면 PC 브라우저 창(약 2:1)에서 설정 62° 이상이 모두 같은 값으로 잘렸다 */
  maxHorizontalFov: 120,
  /** 가로 시야각 하한 — 세로 화면(휴대폰 세로, RC-047)에서 옆이 너무 좁아지지 않게 세로 fov 를 넓힌다 */
  minHorizontalFov: 60,
  /** 그때 세로 fov 상한 (너무 넓으면 위아래가 휘어 보임) */
  maxVerticalFov: 90,
  /** 캐릭터 뒤 거리 */
  distance: 2.6,
  /** 회전 중심 높이(발 기준) — 어깨~머리 */
  height: 1.65,
  /** 오른쪽 어깨 오프셋 (어깨 전환하면 왼쪽). RC-028: 0.6 → 0.7 (캐릭터 중심이 화면 왼쪽 1/3 선) */
  shoulder: 0.7,
  /** 카메라를 회전 중심보다 더 올리는 높이 — 바라보는 방향은 그대로라 조준점은 맞고 캐릭터만 화면 아래로 (RC-028) */
  lift: 0.2,

  /** 휴대폰 세로 화면(가로 < 세로, RC-057): 캐릭터가 화면을 덜 가리게 조금 멀리·덜 옆으로, 조준할 때도 너무 붙지 않게 */
  portraitDistanceMul: 1.25,
  portraitShoulderMul: 0.6,
  portraitAimDistance: 2.1,

  /** 우클릭 조준 */
  aimFov: 40,
  aimDistance: 1.4,
  aimShoulder: 0.55,

  /** 전환 속도(1/초, 클수록 빠름): 시야각·거리 / 어깨 좌우 / 벽에서 다시 멀어질 때 / 벽에 막혀 당길 때 */
  blendRate: 10,
  shoulderRate: 12,
  returnRate: 4,
  pullRate: 18,

  /** 벽 충돌: 벽 앞 여유, 두께 탐색 반지름(광선 5개), 최소 거리, 땅 위 최소 높이 */
  wallMargin: 0.2,
  probeRadius: 0.2,
  minDistance: 0.6,
  groundClearance: 0.2,
  /** 카메라가 fadeStart 보다 가까워지면 내 캐릭터가 서서히 투명해져 fadeEnd 에서 fadeOpacity */
  fadeStart: 1.2,
  fadeEnd: 0.6,
  fadeOpacity: 0.3,
  /** 벽에 막혀 많이 당겨질수록 어깨 오프셋을 더해 캐릭터가 조준점에서 비켜나게 (최대 추가 m) */
  closeShoulderAdd: 0.2,

  /** 조준점 보정: 맞은 지점이 이보다 가까우면 카메라 광선 위 nearAimPoint 지점을 목표로 */
  nearAimFallback: 0.5,
  nearAimPoint: 3,

  /** 1인칭 가로 시야각 (RC-102): 설정이 기본(fov 55)일 때 가로 100°, 설정 1° 마다 +1.2°, 달리기 +8° */
  firstPersonHFov: 100,
  firstPersonHFovPerDeg: 1.2,
  firstPersonSprintHAdd: 8,
  /** 조준(ADS, RC-103) 가로 시야각 — 약 1.8배 확대 */
  adsHFov: 62,
  /** 카메라 near: 1인칭은 손이 벽에 잘리지 않게 아주 가깝게, 3인칭은 기본 */
  firstPersonNear: 0.03,
  thirdPersonNear: 0.1,

  /** 수송기·낙하 궤도 카메라 (RC-029): 비행기/캐릭터를 가운데 두고 둘레를 돈다 — 거리(m), 위아래 각 범위·기본 내려다보는 각(rad) */
  planeOrbitDistance: 30,
  airOrbitDistance: 11,
  orbitPitch: [-1.3, 0.45] as const,
  orbitPitchOffset: -0.3,
  airOrbitMinPitch: -0.9,
  /** 설정 메뉴 범위 */
  limits: {
    fov: [45, 70],
    distance: [1.8, 3.5],
    shoulder: [0.3, 0.9],
    lift: [0, 0.5],
  },
  /** 왼쪽·오른쪽 어깨 시점 기본 키 (RC-029: Q 왼쪽, E 오른쪽) */
  shoulderKey: 'KeyQ',
  shoulderRightKey: 'KeyE',
} as const;
