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
  /** 가로 시야각 상한 — 화면이 가로로 아주 길면(휴대폰) 세로 fov 를 줄여 원근 과장을 막는다 */
  maxHorizontalFov: 100,
  /** 캐릭터 뒤 거리 */
  distance: 2.6,
  /** 회전 중심 높이(발 기준) — 어깨~머리 */
  height: 1.65,
  /** 오른쪽 어깨 오프셋 (어깨 전환하면 왼쪽) */
  shoulder: 0.6,

  /** 우클릭 조준 */
  aimFov: 40,
  aimDistance: 1.4,
  aimShoulder: 0.45,

  /** 전환 속도(1/초, 클수록 빠름): 시야각·거리 / 어깨 좌우 / 벽에서 다시 멀어질 때 */
  blendRate: 10,
  shoulderRate: 12,
  returnRate: 4,

  /** 벽 충돌: 벽 앞 여유, 두께 탐색 반지름(광선 5개), 최소 거리, 땅 위 최소 높이 */
  wallMargin: 0.2,
  probeRadius: 0.2,
  minDistance: 0.35,
  groundClearance: 0.2,
  /** 카메라가 이만큼보다 가까워지면 내 캐릭터를 반투명하게 */
  fadeDistance: 0.8,
  fadeOpacity: 0.3,

  /** 조준점 보정: 맞은 지점이 이보다 가까우면 카메라 광선 위 nearAimPoint 지점을 목표로 */
  nearAimFallback: 0.5,
  nearAimPoint: 3,

  /** 1인칭 시야각 (기존 값 유지) */
  firstPersonFov: 72,
  firstPersonSprintFov: 80,

  /** 설정 메뉴 범위 */
  limits: {
    fov: [45, 70],
    distance: [1.8, 3.5],
    shoulder: [0.3, 0.9],
  },
  /** 어깨 좌우 전환 기본 키 */
  shoulderKey: 'KeyQ',
} as const;
