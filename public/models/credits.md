# 외부 3D 모델 출처 (D-005 개정 — 출처·라이선스 기록)

| 파일 | 원본 | 만든 이 | 라이선스 | 받은 날 | 고친 것 |
|---|---|---|---|---|---|
| `body_male.glb` | Universal Base Characters [Standard] — `Superhero_Male_FullBody.gltf` | Quaternius (quaternius.com, quaternius.itch.io/universal-base-characters) | **CC0 1.0** (퍼블릭 도메인 — 묶음 안 `License_Standard.txt`) | 2026-12-22 | `scripts/make_body_glb.ts` 로 위치·법선·뼈 무게만 남김(UV·정점 색·그림 뺌) + 멀리 볼 때 쓸 줄인 삼각형 목록 2개(LOD, RC-156) |
| `body_female.glb` | 같은 묶음 — `Superhero_Female_FullBody.gltf` | Quaternius | **CC0 1.0** | 2026-12-22 | 같음 |

- 원본 zip(122MB)은 저장소에 넣지 않는다. 다시 만들 땐 위 주소에서 무료판(Standard)을 받아 `node scripts/make_body_glb.ts <원본 .gltf> public/models/body_male.glb`
- 출처 표기 의무는 없지만(CC0) 고마움으로 남긴다. 다른 게임의 에셋·복제품은 넣지 않는다(D-007)
