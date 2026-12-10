/**
 * 어드민 화면의 설정 설명표 (RC-037). 경로 → 이름·도움말·범위.
 * 여기 없는 값도 화면에 자동으로 나온다(키 이름 그대로) — data/*.json 에 값을 더하면 바로 편집 가능.
 * 이름을 붙이려면 여기에 한 줄 더하면 된다. '*' 는 아무 키(무기 id 등), 배열 번호에도 맞는다.
 */

export interface FieldMeta {
  label: string;
  help?: string;
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
  /** 처음에 접어 둘 묶음 */
  collapsed?: boolean;
  /** 이 화면에서 숨김 (다른 탭에서 다룸) */
  hidden?: boolean;
}

const M: Record<string, FieldMeta> = {
  // ---------- 경기 ----------
  'match.tickRate': { label: '서버 틱', unit: '회/초', help: '1초에 게임을 몇 번 계산할지. 화면 예측과 맞물려 있어 바꾸면 재배포' },
  'match.snapshotRate': { label: '상태 전송', unit: '회/초', help: '화면에 상태를 보내는 횟수' },
  'match.maxPlayers': { label: '경기 인원 (사람 + 봇)', unit: '명', min: 2, max: 100, step: 1, help: '모든 경기에 똑같이 적용(전역). 사람이 모자란 만큼 봇으로 채움 — 예: 50 이고 사람 3명이면 봇 47명. 다음 경기부터 적용' },
  'match.maxRooms': { label: '동시 방 수 최대', unit: '개', min: 1, max: 10, step: 1, help: '서버 전체(전역). 동시에 돌릴 수 있는 경기 수 — 방마다 봇이 따로 돌아 서버가 무거워짐(Render 무료 서버는 3 추천). 꽉 차면 새로 온 사람은 곧 끝날 방에서 다음 판을 기다림. 새 방을 만들 때부터 적용' },
  'match.fillWithBots': { label: '빈 자리를 봇으로 채우기' },
  'match.endWhenHumansOut': { label: '사람이 모두 탈락하면 바로 끝내기' },
  'match.lobbyCountdownSec': { label: '대기실 대기 시간', unit: '초', min: 3, max: 300, step: 1 },
  'match.readyCountdownSec': { label: '모두 준비 후 시작까지', unit: '초', min: 1, max: 30, step: 1 },
  'match.postMatchSec': { label: '결과 화면 시간', unit: '초', min: 3, max: 60, step: 1 },
  'match.map': { label: '섬 만들기', help: '서버와 화면이 같은 시드로 같은 섬을 만든다 — 바꾸면 재배포', collapsed: true },
  'match.map.size': { label: '섬 크기', unit: 'm' },
  'match.map.towns': { label: '마을 수' },
  'match.map.trees': { label: '나무 수' },
  'match.map.rocks': { label: '바위 수' },
  'match.map.crates': { label: '상자 수' },
  'match.plane': { label: '수송기', collapsed: true },
  'match.plane.altitude': { label: '비행 고도', unit: 'm' },
  'match.plane.speed': { label: '비행 속도', unit: 'm/s' },
  'match.player': { label: '플레이어 몸', help: '화면이 내 이동을 미리 계산(예측)하는 값 — 바꾸면 재배포', collapsed: true },
  'match.player.maxHp': { label: '최대 체력' },
  'match.player.walkSpeed': { label: '걷기 속도', unit: 'm/s', min: 1, max: 15, step: 0.1 },
  'match.player.sprintSpeed': { label: '달리기 속도', unit: 'm/s', min: 1, max: 25, step: 0.1 },
  'match.player.healingSpeed': { label: '회복 중 속도', unit: 'm/s' },
  'match.player.jumpSpeed': { label: '점프 힘', unit: 'm/s' },
  'match.player.gravity': { label: '중력', unit: 'm/s²' },
  'match.player.hitbox': { label: '피격 부위 (머리·몸통·팔·다리)', help: '캡슐 굵기와 부위 배율 — 서버 판정과 화면 조준점이 같이 씀, 바꾸면 재배포 (RC-056)', collapsed: true },
  'match.player.hitbox.headRadius': { label: '머리 반지름', unit: 'm', min: 0.05, max: 0.4, step: 0.01 },
  'match.player.hitbox.torsoRadius': { label: '몸통 반지름', unit: 'm', min: 0.05, max: 0.5, step: 0.01 },
  'match.player.hitbox.armRadius': { label: '팔 반지름', unit: 'm', min: 0.03, max: 0.3, step: 0.01 },
  'match.player.hitbox.legRadius': { label: '다리 반지름', unit: 'm', min: 0.03, max: 0.3, step: 0.01 },
  'match.player.hitbox.zones': { label: '부위 배율 (머리 피해에 곱함)' },
  'match.player.hitbox.zones.head': { label: '머리', unit: '×', min: 0, max: 3, step: 0.05 },
  'match.player.hitbox.zones.torso': { label: '몸통', unit: '×', min: 0, max: 3, step: 0.05 },
  'match.player.hitbox.zones.arm': { label: '팔', unit: '×', min: 0, max: 3, step: 0.05 },
  'match.player.hitbox.zones.leg': { label: '다리', unit: '×', min: 0, max: 3, step: 0.05 },
  'match.player.pickupRange': { label: '줍기 거리', unit: 'm' },
  'match.player.pickupSec': { label: '줍는 시간', unit: '초', min: 0, max: 3, step: 0.05, help: '0 이면 바로 (RC-058)' },
  'match.player.pickupMoveMul': { label: '줍는 동안 이동 속도', unit: '×', min: 0, max: 1, step: 0.05 },
  'match.player.strafeSpeedMul': { label: '옆으로 걸을 때 속도', unit: '×', min: 0.3, max: 1, step: 0.05 },
  'match.player.backSpeedMul': { label: '뒤로 걸을 때 속도', unit: '×', min: 0.3, max: 1, step: 0.05 },
  'match.player.sprintAngleDeg': { label: '달리기 되는 앞쪽 각도', unit: '°', min: 10, max: 180, step: 5 },
  'match.player.postures': { label: '자세 (앉기 C · 엎드리기 Z)', help: '서버 판정과 화면 예측이 같이 씀 — 바꾸면 재배포 (RC-054)', collapsed: true },
  'match.player.postures.crouch': { label: '앉기' },
  'match.player.postures.prone': { label: '엎드리기' },
  'match.player.postures.*.speed': { label: '이동 속도', unit: 'm/s', min: 0.3, max: 6, step: 0.1 },
  'match.player.postures.*.eyeHeight': { label: '눈높이 (총알이 나가는 높이)', unit: 'm', min: 0.1, max: 1.8, step: 0.05 },
  'match.player.postures.*.height': { label: '몸 높이 (화면 조준·판정 거르기)', unit: 'm', min: 0.2, max: 1.8, step: 0.05 },
  'match.player.postures.*.spreadMul': { label: '탄 퍼짐 배율', unit: '×', min: 0.1, max: 2, step: 0.05 },
  'match.player.postures.*.footstepMul': { label: '발소리 크기', unit: '×', min: 0, max: 1, step: 0.05 },
  'match.player.postures.*.enterSec': { label: '바꾸는 시간 (그동안 사격 불가)', unit: '초', min: 0, max: 2, step: 0.05 },
  'match.player.postures.proneStandSec': { label: '엎드림에서 일어서는 시간', unit: '초', min: 0, max: 2, step: 0.05 },
  'match.lagComp': { label: '지연 보정 (인터넷 너머 사격)', help: '쏜 사람이 보던 시점으로 되돌려 판정 — 화면 보간도 interpSec 를 씀, 재배포 (RC-059)', collapsed: true },
  'match.lagComp.maxRewindSec': { label: '최대 되돌림', unit: '초', min: 0, max: 1, step: 0.01 },
  'match.lagComp.interpSec': { label: '화면 보간 시간', unit: '초', min: 0.05, max: 0.3, step: 0.01, help: '다른 사람을 이만큼 과거로 그림' },
  'match.lagComp.interpMaxSec': { label: '화면 보간 최대', unit: '초', min: 0.05, max: 1, step: 0.01, help: '수신이 흔들리면 보간을 이만큼까지 자동으로 늘림 (RC-079)' },
  'match.lagComp.slackSec': { label: '핑 위 여유', unit: '초', min: 0, max: 0.3, step: 0.01 },
  'match.lagComp.historySec': { label: '위치 기록 길이', unit: '초', min: 0.1, max: 2, step: 0.05, help: '최대 되돌림보다 길어야 함' },
  'match.features': { label: '기능 스위치', help: '단계별로 만드는 기능을 켜고 끔 (gear_design §10) — 화면도 읽으므로 재배포', collapsed: true },
  'match.features.postures': { label: '앉기·엎드리기 켜기' },
  'match.features.supplyDrop': { label: 'UFO 보급상자 켜기', help: 'G 단계(RC-072): 정해진 자기장 대기 단계마다 다음 안전지대 안에 UFO 가 상자를 내려 줌' },
  'match.supplyDrop': { label: 'UFO 보급상자', help: '서버만 읽음 → 바로 적용(다음 UFO 부터)', collapsed: true },
  'match.supplyDrop.phases': { label: '오는 단계', help: '자기장 단계 번호(2부터) 목록 — 그 단계 기다림이 시작될 때 출발' },
  'match.supplyDrop.heightM': { label: '떠 있는 높이', unit: 'm', min: 30, max: 400, step: 10 },
  'match.supplyDrop.approachSec': { label: '날아오는 시간', unit: '초', min: 1, max: 30, step: 1 },
  'match.supplyDrop.descendSpeed': { label: '상자 내려오는 속도', unit: 'm/s', min: 1, max: 30, step: 0.5 },
  'match.supplyDrop.alienChance': { label: '외계 총 확률', min: 0, max: 1, step: 0.05, help: '나머지는 희귀 특성 총 (장비 기능이 켜져 있을 때만)' },
  'match.supplyDrop.botRange': { label: '봇이 가지러 가는 거리', unit: 'm', min: 0, max: 500, step: 10 },
  'match.supplyDrop.botMinHp': { label: '봇이 가지러 가는 최소 체력', min: 0, max: 100, step: 5 },
  'match.features.gear': { label: '병맛 장비 켜기', help: 'B·C·D 단계(RC-062·064·065): 장비 특성과 효과(총·근접·주먹 접두사, 헬멧·조끼·신발)·자리마다 꾸러미·총 옆 탄약 1~2·총 주우면 탄약 자동 줍기' },
  gear: { label: '병맛 장비' },
  'gear.rarities': { label: '등급', help: '이름·색 — 화면도 씀(재배포)', collapsed: true },
  'gear.limits': { label: '한도', help: '장비마다 정상 비율 최소·꽝 비율 최대 (저장 때 검사)' },
  'gear.limits.minNormalShare': { label: '정상 비율 최소', min: 0, max: 1, step: 0.01 },
  'gear.limits.maxDudShare': { label: '꽝 비율 최대(미만)', min: 0, max: 1, step: 0.001 },
  'gear.loot': { label: '파밍 꾸러미', help: '서버만 씀 — 다음 경기부터' },
  'gear.loot.bundleCountWeights': { label: '자리마다 덤 0·1·2개 무게' },
  'gear.loot.bundleWeights': { label: '덤으로 나오는 것 (종류:id → 무게)' },
  'gear.loot.bundleScatter': { label: '덤 흩어짐', unit: 'm', min: 0, step: 0.05 },
  'gear.loot.ammoWithWeapon': { label: '총 옆 탄약 묶음 [최소, 최대]' },
  'gear.loot.ammoNearM': { label: '총 옆 탄약 거리', unit: 'm', min: 0.1, step: 0.1 },
  'gear.loot.autoAmmoRange': { label: '총 주울 때 탄약 자동 줍기 거리', unit: 'm', min: 0.1, step: 0.1 },
  'gear.loot.perPlayer': { label: '1인당 목표 (어기면 서버 경고)' },
  'gear.helmets': { label: '헬멧 (바닥 표시)', help: '이름·색 — 화면도 씀(재배포)', collapsed: true },
  'gear.shoes': { label: '신발 (바닥 표시)', help: '이름·색 — 화면도 씀(재배포)', collapsed: true },
  'gear.traits.*.name': { label: '이름(접두사)' },
  'gear.traits.*.desc': { label: '한 줄 설명' },
  'gear.traits.*.rarity': { label: '등급', help: 'normal 정상 · silly 병맛 · rare 희귀 · dud 꽝' },
  'gear.traits.*.on': { label: '붙는 장비', help: 'gun 총 · melee 근접 · fist 주먹' },
  'gear.traits.*.refs': { label: '붙는 장비 id 제한' },
  'gear.traits.*.weight': { label: '나오는 무게', min: 0, step: 0.1 },
  'gear.traits.*.effects': { label: '효과', help: '효과 부품 조합 (gear_design §4.4) — 새 부품 이름은 코드가 있어야 함' },
  'gear.traits': { label: '특성', help: '이름·설명·등급 = 재배포, 무게·효과 = 다음 경기. 효과는 RC-064 부터 실제로 적용', collapsed: true },
  'match.zone': { label: '자기장' },
  'match.zone.startRadius': { label: '처음 반경', unit: 'm', help: '화면이 시작할 때 그리는 값 — 재배포' },
  'match.zone.firstRevealSec': { label: '첫 안전 구역 공개', unit: '초 뒤' },
  'match.zone.phases': { label: '단계', help: '단계마다 기다림 → 줄어듦. 반경은 단계마다 작아져야 함' },
  'match.zone.phases.*.waitSec': { label: '기다림', unit: '초', min: 0, step: 1 },
  'match.zone.phases.*.shrinkSec': { label: '줄어드는 시간', unit: '초', min: 1, step: 1 },
  'match.zone.phases.*.radius': { label: '목표 반경', unit: 'm', min: 0, step: 1 },
  'match.zone.phases.*.dps': { label: '밖에 있으면 초당 피해', min: 0, step: 0.5 },

  // ---------- 아이템 ----------
  'items.weapons': { label: '총' },
  'items.weapons.*.name': { label: '이름' },
  'items.weapons.*.ammo': { label: '탄 종류', help: 'light · heavy · shell' },
  'items.weapons.*.headDamage': { label: '머리 한 발 피해', min: 0, step: 1, help: '몸통·팔·다리는 여기에 부위 배율을 곱함 (경기 탭 → 플레이어 몸 → 피격 부위)' },
  'items.weapons.*.headshotKill': { label: '머리 맞으면 한 방 처치 (헬멧 없을 때)' },
  'items.weapons.*.drawSec': { label: '꺼내는 시간', unit: '초', min: 0, max: 3, step: 0.05, help: '줍거나 바꿔 든 뒤 이만큼 지나야 쏨 (RC-058)' },
  'items.weapons.*.pellets': { label: '한 번에 나가는 탄 수', min: 1, step: 1 },
  'items.weapons.*.interval': { label: '발사 간격', unit: '초', min: 0.02, step: 0.01 },
  'items.weapons.*.mag': { label: '탄창', unit: '발', min: 1, step: 1 },
  'items.weapons.*.reload': { label: '장전 시간', unit: '초', min: 0.1, step: 0.1 },
  'items.weapons.*.spread': { label: '탄 퍼짐', unit: 'rad', min: 0, step: 0.005 },
  'items.weapons.*.range': { label: '사거리', unit: 'm', min: 1, step: 1 },
  'items.weapons.*.auto': { label: '연사' },
  'items.weapons.*.color': { label: '색' },
  'items.melee': { label: '근접 무기' },
  'items.melee.*.name': { label: '이름' },
  'items.melee.*.damage': { label: '피해', min: 0, step: 1 },
  'items.melee.*.interval': { label: '누르고 있을 때 휘두르기 간격', unit: '초', min: 0.1, step: 0.05 },
  'items.melee.*.tapInterval': { label: '클릭 연타 최소 간격', unit: '초', min: 0.05, step: 0.01, help: '클릭할 때마다 바로 휘두름. 이 간격보다 빨리 누르면 1방까지 저장했다가 나감 (RC-055)' },
  'items.melee.*.range': { label: '닿는 거리', unit: 'm', min: 0.5, step: 0.1 },
  'items.melee.*.arc': { label: '판정 각도', unit: 'rad', min: 0.1, step: 0.1 },
  'items.melee.*.color': { label: '색' },
  'items.ammo': { label: '탄약', collapsed: true },
  'items.ammo.*.name': { label: '이름' },
  'items.ammo.*.pickup': { label: '한 번에 줍는 양', min: 1, step: 1 },
  'items.ammo.*.color': { label: '색' },
  'items.armor': { label: '방어구', collapsed: true },
  'items.armor.*.name': { label: '이름' },
  'items.armor.*.level': { label: '등급', step: 1 },
  'items.armor.*.reduction': { label: '피해 감소', min: 0, max: 0.95, step: 0.05, unit: '비율' },
  'items.armor.*.color': { label: '색' },
  'items.heals': { label: '회복약', collapsed: true },
  'items.heals.*.name': { label: '이름' },
  'items.heals.*.heal': { label: '회복량', min: 0, step: 1 },
  'items.heals.*.maxHp': { label: '여기까지만 회복', min: 1, step: 1 },
  'items.heals.*.time': { label: '쓰는 시간', unit: '초', min: 0.5, step: 0.5 },
  'items.heals.*.color': { label: '색' },
  'items.spawnWeights': { label: '바닥에 나오는 비율', help: '숫자가 클수록 자주 나옴 (상대 비율)' },
  'items.ammoWithWeapon': { label: '총과 함께 나오는 탄창 수' },

  // ---------- 봇 ----------
  'bots.thinkInterval': { label: '생각 간격', unit: '초', min: 0.05, max: 2, step: 0.05, help: '짧을수록 빠르게 판단(서버 부담 조금 늘어남)' },
  'bots.viewRange': { label: '시야 거리', unit: 'm', min: 5, max: 200, step: 1 },
  'bots.reactionSec': { label: '반응 시간', unit: '초', min: 0, max: 3, step: 0.05, help: '적을 본 뒤 쏘기까지. 클수록 쉬움' },
  'bots.aimErrorRad': { label: '조준 오차', unit: 'rad', min: 0, max: 0.6, step: 0.01, help: '클수록 덜 맞힘 = 쉬움' },
  'bots.meleeTapSec': { label: '근접 클릭 간격', unit: '초', min: 0, max: 1, step: 0.05, help: '봇이 주먹·근접 무기를 사람처럼 연타하는 간격(실력에 따라 ×0.5~1.5). 0 = 누르고 있기(0.45초마다) — RC-073' },
  'bots.settleSec': { label: '조준 자리 잡는 시간', unit: '초', min: 0, max: 3, step: 0.05, help: '총을 새로 들거나 새 적을 보면 이 시간 동안 조준이 흔들림 (RC-058)' },
  'bots.settleAimMul': { label: '처음 조준 오차 배율', unit: '×', min: 1, max: 6, step: 0.1 },
  'bots.lootSearchRange': { label: '아이템 찾는 거리', unit: 'm', min: 5, max: 200, step: 1 },
  'bots.healBelowHp': { label: '이 체력보다 낮으면 회복', min: 1, max: 100, step: 1 },
  'bots.jumpWindow': { label: '수송기에서 뛰어내리는 구간', help: '경로의 몇 %~몇 % 사이 (0~1)' },
  'bots.stuckSec': { label: '막혔다고 볼 시간', unit: '초', min: 0.2, step: 0.1 },
  'bots.namePrefix': { label: '봇 이름 앞글자' },
  // 두뇌 관련은 '봇 두뇌' 탭에서
  'match.audio': { label: '배경음악', hidden: true },
  'bots.brainShare': { label: '두뇌 봇 비율', hidden: true },
  'bots.skillAimSpread': { label: '실력 폭', hidden: true },
  'bots.brainTuning': { label: '두뇌 손잡이', hidden: true },
  'bots.types': { label: '봇 유형', hidden: true },
  'bots.training': { label: '학습 설정', hidden: true },

  // ---------- 경제 ----------
  'economy.currency': { label: '화폐', collapsed: true },
  'economy.currency.name': { label: '이름' },
  'economy.currency.icon': { label: '아이콘' },
  'economy.signupCoins': { label: '가입하면 주는 코인', min: 0, step: 1 },
  'economy.rewards': { label: '경기 보상' },
  'economy.rewards.participation': { label: '참가 보상', min: 0, step: 1 },
  'economy.rewards.perKill': { label: '처치마다', min: 0, step: 1 },
  'economy.rewards.maxKills': { label: '처치 보상 최대 횟수', min: 0, step: 1 },
  'economy.rewards.minSurviveSec': { label: '이만큼 버텨야 보상', unit: '초', min: 0, step: 1 },
  'economy.rewards.placementBonus': { label: '순위 보상', help: '위에서부터 처음 맞는 하나. top 은 오름차순' },
  'economy.rewards.placementBonus.*.top': { label: '이 순위 안', step: 1 },
  'economy.rewards.placementBonus.*.coins': { label: '코인', step: 1 },
  'economy.defaultSkin': { label: '기본 스킨 id' },
  'economy.skins': { label: '스킨', help: '목록·가격은 상점 화면에도 들어가 있어 재배포', collapsed: true },
  'economy.skins.*.price': { label: '가격', min: 0, step: 10 },
  'economy.skins.*.name': { label: '이름' },
  'economy.skins.*.desc': { label: '설명' },
};

/** 'a.b.c' 경로의 설명. 정확한 경로 → '*' 경로 순으로 찾는다 */
export function metaFor(path: string[]): FieldMeta | undefined {
  const exact = M[path.join('.')];
  if (exact) return exact;
  for (const [pat, meta] of Object.entries(M)) {
    const ps = pat.split('.');
    if (ps.length === path.length && ps.every((p, i) => p === '*' || p === path[i])) return meta;
  }
  return undefined;
}

/** 두뇌 행동 이름 (화면용) */
export const ACTION_LABELS: Record<string, string> = {
  fight: '교전',
  charge: '돌격',
  flee: '후퇴',
  loot: '루팅',
  zone: '자기장 이동',
  heal: '회복',
  reload: '장전',
  roam: '배회',
  crouch: '앉아서 싸우기',
  prone: '엎드려 버티기',
};

export const ACTION_HELP: Record<string, string> = {
  fight: '거리를 유지하며 좌우로 움직이고 쏜다',
  charge: '적에게 곧장 달려든다(맨손이면 근접 공격)',
  flee: '적에게서 멀어진다(적이 없으면 안전 구역 가운데로)',
  loot: '가까운 필요한 아이템으로',
  zone: '다음 안전 구역 안으로',
  heal: '위험해도 회복약을 쓴다',
  reload: '탄창이 덜 비어도 장전',
  roam: '안전 구역 안을 돌아다닌다',
  crouch: '앉은 채 조금씩 움직이며 쏜다(적이 없으면 앉아서 숨는다) — RC-073',
  prone: '엎드려 제자리에서 쏜다(적이 없으면 엎드려 숨는다) — RC-073',
};

export const TRAIT_LABELS: Record<string, string> = { aggression: '공격성', caution: '신중함' };

/** 두뇌 입력 이름 (화면용, 순서 = BRAIN_INPUTS) */
export const INPUT_LABELS: Record<string, string> = {
  hp: '내 체력',
  armor: '방어구 등급',
  hasGun: '쓸 수 있는 총',
  gunRange: '총 사거리',
  ammo: '남은 탄',
  mag: '탄창',
  hasMelee: '근접 무기',
  heals: '회복약 개수',
  canHeal: '지금 회복 가능',
  enemySeen: '적이 보임',
  enemyDist: '적과의 거리',
  enemyRangeRatio: '사거리 대비 적 거리',
  enemyHasGun: '적이 총을 가짐',
  enemyHp: '적 체력',
  nearbyEnemies: '주변 적 수',
  hurt: '방금 맞음',
  outsideZone: '자기장 밖 정도',
  outsideNextZone: '다음 자기장 밖 정도',
  zoneUrgency: '자기장 급함',
  zoneDps: '자기장 피해',
  aliveRatio: '남은 인원 비율',
  lootNear: '근처 아이템',
  busy: '장전·회복 중',
  indoor: '건물 안',
  aggression: '성격: 공격성',
  caution: '성격: 신중함',
  skill: '성격: 실력',
  helmet: '헬멧 머리 보호',
  myDamage: '내 총 피해 배율',
  gunRisk: '내 총 위험(고장·탄 걸림)',
  moveSpeed: '장비 이동 배율',
  myPose: '내 자세',
  enemyPose: '적 자세',
};

/** 학습 목표 설명 (봇 유형·학습 탭) */
export const GOAL_FIELDS: { key: 'placement' | 'kills' | 'damage' | 'zoneDeath' | 'minEngage'; label: string; help: string; max: number; step: number; fmt: (v: number) => string }[] = [
  { key: 'placement', label: '오래 살아남기', help: '순위가 높을수록 점수', max: 2, step: 0.05, fmt: (v) => v.toFixed(2) },
  { key: 'kills', label: '처치', help: '처치 1번당 점수', max: 2, step: 0.05, fmt: (v) => v.toFixed(2) },
  { key: 'damage', label: '딜', help: '피해 100 당 점수 = 값 × 100', max: 0.02, step: 0.001, fmt: (v) => `${(v * 100).toFixed(1)} / 100딜` },
  { key: 'zoneDeath', label: '자기장 사망 벌점', help: '자기장에 죽으면 빼는 점수', max: 2, step: 0.05, fmt: (v) => `−${v.toFixed(2)}` },
  { key: 'minEngage', label: '최소 교전 비율', help: '적이 보일 때 이보다 덜 싸우는 두뇌는 고르지 않음', max: 1, step: 0.05, fmt: (v) => `${Math.round(v * 100)}%` },
];
