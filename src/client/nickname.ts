/**
 * 게스트 랜덤 닉네임 🎲 (RC-051, 사용자 확정 2026-12-09).
 * 스타크래프트 유즈맵 '혈압마라톤'식 네이밍 '패턴'만 가져와 우리 게임 소재로 새로 지은 이름들 (원본 이름은 쓰지 않음 — D-007).
 * 이름 길이는 입력칸·서버와 같은 12자(`cleanNickname`) 이하.
 */

/** 패턴별 이름 (gear_design.md §0.4 와 같은 분류) */
export const NICKNAMES: Readonly<Record<string, readonly string[]>> = {
  능력설명: ['줍기만 3시간', '맞으면 도망감', '킬하면 춤춤', '1초당 -1HP', '착지하면 숨음', '붕대 무한리필'],
  기대배신: ['명중할것같냐?', '숨은거맞음?', '불사신(1킬컷)', '저격의신(빗맞음)', '최종보스(아님)', '백발영중'],
  혼잣말: ['자기장만은제발..', '쏘지마요제발...', '총이어딨지???', '여기어디임???', '아직안죽음...'],
  말걸기: ['나 찾지마셈', '온김에 줍고감', '같이살자ㅎㅎ', '뒤에 나야ㅋ', '인사하고 쏨'],
  약한비유: ['종이 방탄복', '물렁감자', '젖은 낙하산', '고무 총알', '솜방망이'],
  유행어: ['갓생 생존자', '킹받는 생존자', '중꺾마', '퇴근하고싶다', '월요병 환자'],
  서열: ['자기장 형', '자기장 동생', '봇 아님', '봇 아님 s2', '숨기 장인', '숨기 장인 2호'],
  비틀기: ['생존자(예정)', '최후의1인(희망)', '수송기 불법탑승', '낙하산 안폄'],
  기호: ['♣붕대♣', '도망^^', '★풀템★', '~숨쉬기~', '???킬', '77!!'],
  사물: ['냉장고', '양배추', '전기장판', '슬리퍼', '리모컨', '고등어'],
};

/** 가끔 붙이는 꼬리 (혈압마라톤 '이름 + 수치' 패턴) */
export const SUFFIXES: readonly string[] = [' 1818점', ' 0킬', ' 15만', ' 99%', ' 3판째', ' 2호기'];

export const MAX_NAME = 12;

const ALL = Object.values(NICKNAMES).flat();

/** rand: 0~1 난수 함수(테스트에서 바꿔 끼움). 4번 중 1번꼴로 꼬리를 붙이고, 12자를 넘으면 꼬리를 뺀다 */
export function randomNickname(rand: () => number = Math.random, avoid = ''): string {
  for (let tries = 0; tries < 5; tries++) {
    const base = ALL[Math.floor(rand() * ALL.length)] ?? '물렁감자';
    let name = base;
    if (rand() < 0.25) {
      const withTail = base + SUFFIXES[Math.floor(rand() * SUFFIXES.length)];
      if (withTail.length <= MAX_NAME) name = withTail;
    }
    if (name !== avoid) return name;
  }
  return ALL[0]!;
}
