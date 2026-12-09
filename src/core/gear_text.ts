/**
 * 병맛 장비 효과 문장 (F 단계, RC-070 — gear_design §8.3): 효과 수치(GearEffects)에서 문장을 자동으로 만든다.
 * 수치를 바꾸면 문장도 바뀐다 — 손으로 쓰지 않는다. 화면(인벤토리 설명 카드)이 쓰고, 테스트로 확인한다
 */
import { NO_EFFECTS, type GearEffects } from './gear.ts';

const pct = (mul: number): string => {
  const v = Math.round((mul - 1) * 100);
  return `${v > 0 ? '+' : ''}${v}%`;
};
/** 효과음 이름 (hitSound·soundOverride 값 → 화면 문장) */
const SOUND_NAMES: Record<string, string> = { ding: '땡!', party: '빰빠레', ouch: '아야!', boing: '뿅', plead: '살려 주세요' };
const num = (v: number): string => String(Math.round(v * 100) / 100);
const range = (r: [number, number]): string => (r[0] === r[1] ? num(r[0]) : `${num(r[0])}~${num(r[1])}`);

/** 배율 문장: 1 이면 없음 */
function mul(out: string[], v: number, label: string): void {
  if (Math.abs(v - 1) > 1e-9) out.push(`${label} ${pct(v)}`);
}

/** 효과 문장 목록 (효과가 없으면 빈 목록). slot = 'heal' 이면 쓰는 시간도, 'ammo' 면 '다음 탄창' 이라는 범위를 맨 앞에 */
export function describeEffects(e: Readonly<GearEffects>, slot?: string): string[] {
  const o: string[] = [];
  const d = NO_EFFECTS;
  // 총·근접
  if (e.fixedDamage !== null) o.push(`피해가 늘 ${num(e.fixedDamage)}`);
  mul(o, e.damageMul, '피해');
  if (e.randomDamage) o.push(`피해가 매번 ×${num(e.randomDamage[0])}~×${num(e.randomDamage[1])}`);
  mul(o, e.firstMagDamageMul, '첫 탄창 피해');
  mul(o, e.afterFirstMagDamageMul, '두 번째 탄창부터 피해');
  if (e.headAlways) o.push('어디를 맞혀도 머리 판정');
  if (e.intervalMul !== d.intervalMul) o.push(`연사 간격 ${pct(e.intervalMul)}`);
  mul(o, e.magMul, '탄창 크기');
  mul(o, e.reloadMul, '장전 시간');
  mul(o, e.spreadMul, '탄 퍼짐');
  mul(o, e.rangeMul, '사거리');
  if (e.bloomPerShot > 0) o.push(`연사할수록 탄 퍼짐 +${Math.round(e.bloomPerShot * 100)}%씩 (쉬면 줄어듦)`);
  if (e.infiniteAmmo) o.push('탄약이 줄지 않음');
  if (e.jamEvery) o.push(`${range(e.jamEvery)}발마다 탄 걸림 (${num(e.jamFixSec)}초 동안 못 쏨)`);
  if (e.breakAfterMags) o.push(`탄창 ${range(e.breakAfterMags)}개를 쓰면 고장`);
  if (e.breakAfterHits > 0) o.push(`${e.breakAfterHits}번 맞히면 부러짐`);
  if (e.useDelaySec > 0) o.push(`주운 뒤 ${num(e.useDelaySec)}초 동안 못 씀`);
  if (e.magDrainPerSec > 0) o.push(`들고 있으면 1초에 ${num(e.magDrainPerSec)}발씩 샘`);
  if (e.refillOnKill) o.push('처치하면 탄창이 가득 참');
  if (e.revealOnHitSec > 0) o.push(`맞힌 적이 ${num(e.revealOnHitSec)}초 동안 보임`);
  if (e.loudMul !== 1) o.push(`소리가 ${num(e.loudMul)}배 멀리 들림`);
  mul(o, e.holdSpeedMul, '들고 있을 때 이동 속도');
  if (e.knockbackM > 0) o.push(`맞히면 ${num(e.knockbackM)}m 밀어냄`);
  if (e.swapOnHitChance > 0) o.push(`맞히면 ${Math.round(e.swapOnHitChance * 100)}% 확률로 자리 바꾸기`);
  if (e.cannotFire) o.push('쏠 수 없음 (전시용)');
  if (e.reverseFire) o.push('총알이 뒤로 나감');
  if (e.soundOverride) o.push(`총소리가 '${SOUND_NAMES[e.soundOverride] ?? e.soundOverride}'`);
  if (e.teleportOnPickup > 0) o.push(`주운 뒤 ${num(e.teleportOnPickup)}초 뒤 자기장 안으로 순간이동`);
  // 헬멧·조끼·신발
  if (e.headReduction > 0) o.push(`머리 피해 −${Math.round(e.headReduction * 100)}%`);
  if (e.torsoReduction > 0) o.push(`몸통 피해 −${Math.round(e.torsoReduction * 100)}%`);
  if (e.negateHits > 0) o.push(`처음 ${e.negateHits}발은 몸통 피해 0 (다 쓰면 사라짐)`);
  if (e.armorBreakAfterHits > 0) o.push(`${e.armorBreakAfterHits}번 맞으면 찢어짐`);
  if (e.hitSound) o.push(`맞으면 '${SOUND_NAMES[e.hitSound] ?? e.hitSound}' 소리 (모두에게 들림)`);
  mul(o, e.torsoTakenMul, '받는 몸통 피해');
  mul(o, e.limbTakenMul, '받는 팔·다리 피해');
  mul(o, e.damageTakenMul, '받는 피해');
  if (e.hearMul !== 1) o.push(`발소리를 ${num(e.hearMul)}배 멀리서 들음`);
  if (e.glow) o.push('반짝반짝 빛남 (멀리서도 보임)');
  mul(o, e.moveMul, '이동 속도');
  mul(o, e.jumpMul, '점프 높이');
  if (e.burstMul > 1 && e.burstSec > 0) o.push(`달리면 ${num(e.burstSec)}초 동안 속도 ×${num(e.burstMul)} (재충전 ${num(e.burstCooldownSec)}초)`);
  if (e.slideRate > 0) o.push('멈춰도 조금 미끄러짐');
  if (e.randomSpeed) o.push(`신을 때마다 이동 속도 ×${num(e.randomSpeed[0])}~×${num(e.randomSpeed[1])}`);
  mul(o, e.footstepMul, '발소리');
  if (e.healPer100m > 0) o.push(`100m 걸을 때마다 체력 +${num(e.healPer100m)}`);
  // 회복
  if (e.onlyBelowHp > 0) o.push(`체력 ${num(e.onlyBelowHp)} 이하일 때만`);
  if (e.healAmount > 0) o.push(`체력 +${num(e.healAmount)}${e.healMaxHp < 100 ? ` (최대 ${num(e.healMaxHp)}까지)` : ''}`);
  if (e.hotPerSec > 0 && e.hotSec > 0) o.push(`${num(e.hotSec)}초 동안 1초에 체력 +${num(e.hotPerSec)} (움직여도 됨)`);
  if (e.buffSec > 0) o.push(`${num(e.buffSec)}초 동안 이동 속도 ${pct(e.buffMoveMul)}`);
  if (e.afterSec > 0) o.push(`끝나면 ${num(e.afterSec)}초 동안 이동 속도 ${pct(e.afterMoveMul)}`);
  if (e.stillOnly) o.push('쓰는 동안 움직이면 취소');
  if (e.tintScreen) o.push('쓰는 동안 화면이 초록색');
  // 탄약 (다음 장전 탄창 하나)
  if (e.misfireChance > 0) o.push(`${Math.round(e.misfireChance * 100)}% 확률로 불발`);
  if (e.tracer) o.push('궤적이 밝게 보임');
  mul(o, e.ammoAmountMul, '묶음 탄 수');
  if (e.shotsPerFire > 1) o.push(`한 번에 ${e.shotsPerFire}발씩 (탄도 ${e.shotsPerFire}발)`);
  if (e.confetti) o.push('맞으면 색종이');
  if (e.armorPierce) o.push('헬멧·조끼를 무시');
  if (slot === 'heal' && o.length) o.push(`쓰는 시간 ${num(e.useSec)}초`);
  if (slot === 'ammo' && o.length) o.unshift('장전한 탄창 하나에만:');
  return o;
}
