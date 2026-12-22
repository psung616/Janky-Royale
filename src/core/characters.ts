/**
 * 고를 수 있는 캐릭터 11명 (RC-173): 얼굴·머리·남녀만 정한다 — 옷(스킨)과 따로라 누구나 모든 옷을 입는다. 능력치 없음, 무료.
 * 서버는 여기 있는 id 인지만 검사하고, 그림은 화면이 `src/client/faces.ts` FACES[body][face] 로 그린다.
 * id 는 계정에 저장되므로 바꾸거나 지우지 말 것(순서를 바꾸고 싶으면 face 번호만 고친다).
 */
export interface CharacterDef {
  /** 화면에 보이는 이름 (머리 모양) */
  name: string;
  body: 'male' | 'female';
  /** 그 몸의 얼굴 목록에서 몇 번째 */
  face: number;
}

export const CHARACTERS: Readonly<Record<string, CharacterDef>> = {
  m1: { name: '넘긴 머리', body: 'male', face: 0 },
  m2: { name: '뾰족 머리', body: 'male', face: 1 },
  m3: { name: '곱슬머리', body: 'male', face: 2 },
  m4: { name: '짧은 머리', body: 'male', face: 3 },
  m5: { name: '가르마', body: 'male', face: 4 },
  m6: { name: '모히칸', body: 'male', face: 5 },
  f1: { name: '단발', body: 'female', face: 0 },
  f2: { name: '포니테일', body: 'female', face: 1 },
  f3: { name: '긴 머리', body: 'female', face: 2 },
  f4: { name: '올림머리', body: 'female', face: 3 },
  f5: { name: '숏컷', body: 'female', face: 4 },
};

/** 없는 id(빈 문자열·옛 값·잘못 온 값)면 undefined */
export const characterOf = (id: string | undefined): CharacterDef | undefined => (id !== undefined && Object.hasOwn(CHARACTERS, id) ? CHARACTERS[id] : undefined);
