# 2.5D 배경 그림 프롬프트 (이미지 생성 AI용)

> 2026-12-09 사용자 결정: ① 첫 화면·대기실의 겹쳐 움직이는 배경 + ② 경기 안 빙 둘러진 지평선, **둘 다** 만든다.
> 아래 코드 블록을 **통째로 복사해서** 이미지 AI에 붙여 넣으면 된다. 블록마다 제외 조건(Avoid)까지 들어 있다.
> 받은 그림은 표의 파일 이름으로 저장해서 주면 된다. 넣을 때 D-005 예외로 기록한다(외부 그림은 사람이 정함).

| # | 파일 이름 | 크기 | 쓰는 곳 |
|---|---|---|---|
| 1 | `bg_layer_sky.png` | 2560×1440 (16:9) | ① 맨 뒤 — 하늘 |
| 2 | `bg_layer_far.png` | 2560×1440 (16:9) | ① 가운데 — 먼 섬·산 (초록 배경) |
| 3 | `bg_layer_near.png` | 2560×1440 (16:9) | ① 맨 앞 — 가까운 땅·소품 (초록 배경) |
| 4 | `bg_horizon_360.png` | 4096×1024 (4:1) | ② 경기 안 지평선 (좌우 이어짐) |

## 받기 전에 확인할 것
- 1~3번은 **같은 장면을 층으로 나눈 것**이다. 시간대(늦은 오후), 빛 방향(왼쪽에서 비침), 화풍(실사풍 유화)이 세 장 모두 같아야 한다. 가능하면 같은 대화에서 이어서 만들고, 1번을 만든 뒤 "같은 화풍과 빛으로" 라고 덧붙인다.
- 2·3번의 배경은 **단색 초록(#00FF00)** 이어야 한다. 그래야 잘라 낼 수 있다. 초록이 섞여 나오면(풀·나무가 초록이라 헷갈릴 때) 배경을 **단색 마젠타(#FF00FF)** 로 바꿔 달라고 하면 된다.
- 4번은 왼쪽 끝과 오른쪽 끝이 이어져야 한다. 조금 어긋나 있어도 괜찮다 — 이어 붙이는 것은 내가 한다.
- PNG 로 받는 게 가장 좋다. 파일이 커도 괜찮다(WebP 로 줄여서 넣는다).
- 실제 국기·군대 표식·로고·글자·다른 게임의 캐릭터가 들어가면 다시 만들어야 한다(D-007).

---

## ① 첫 화면·대기실 배경 (3장)

### 1. 하늘 — `bg_layer_sky.png`
```
Wide cinematic sky over a remote tropical island at late afternoon. Dramatic layered cumulus clouds, warm golden sunlight coming from the left side, a few thin smoke columns rising far away on the horizon line, slight atmospheric haze. Painterly realistic concept art style, like a high-quality oil painting, muted military color palette with warm gold and dusty blue. Only sky and a very thin hazy horizon at the bottom edge — no land details, no people, no aircraft, no text.
Aspect ratio 16:9, 2560x1440.
Avoid: text, watermark, logo, signature, real country flags, real military insignia, characters from other games, UI elements, frame border.
```

### 2. 먼 섬·산 — `bg_layer_far.png`
```
Distant island silhouette seen from a high cliff: rolling jungle hills, a small abandoned coastal town with low concrete buildings, a tall radio tower, and a calm sea in front. Late afternoon golden sunlight coming from the left side, soft atmospheric haze making the far hills lighter. Painterly realistic concept art style, like a high-quality oil painting, muted military color palette, same lighting and style as a dramatic golden-hour sky.
The land must be isolated on a perfectly flat, solid chroma green background (#00FF00) — no sky, no clouds, no gradient in the background. The land occupies the lower half of the image.
Aspect ratio 16:9, 2560x1440. No people, no text.
Avoid: text, watermark, logo, signature, real country flags, real military insignia, characters from other games, UI elements, frame border, sky, clouds.
```

### 3. 가까운 땅·소품 — `bg_layer_near.png`
```
Foreground cliff edge close to the viewer: tall wild grass, a few broken wooden supply crates, a low wall of sandbags, and a rusty oil drum. Everything sits in the bottom third of the image. Late afternoon golden sunlight coming from the left side, strong warm rim light on the grass. Painterly realistic concept art style, like a high-quality oil painting, muted military color palette, same lighting and style as a dramatic golden-hour landscape.
Everything must be isolated on a perfectly flat, solid chroma green background (#00FF00) — no sky, no distant land, no gradient in the background.
Aspect ratio 16:9, 2560x1440. No people, no weapons, no text.
Avoid: text, watermark, logo, signature, real country flags, real military insignia, characters from other games, UI elements, frame border, sky, distant mountains.
```

---

## ② 경기 안 지평선 (1장)

### 4. 빙 둘러진 지평선 — `bg_horizon_360.png`
```
Seamless 360-degree panoramic horizon strip for a video game skybox. Distant ocean with faraway islands, low mountain ridges and a few hazy sea cliffs, all very far away and small. The land sits on a horizon line slightly below the vertical middle of the image and only rises to about one third of the image height. Soft neutral daylight, heavy atmospheric haze so the far land fades smoothly into the sky color. Painterly realistic style, muted natural colors.
The sky above the land must be a plain, flat, light blue color (#BFD4E6) with no clouds and no gradient. Below the horizon: calm sea fading toward the bottom.
The left edge and the right edge must tile seamlessly so the image can wrap around in a full circle.
Aspect ratio 4:1, 4096x1024. No buildings in the foreground, no people, no ships, no text.
Avoid: text, watermark, logo, signature, real country flags, characters from other games, UI elements, frame border, clouds, sun, visible seam.
```

---

## 잘 안 나올 때 덧붙일 말 (복사용)
```
Keep exactly the same painting style, color palette and lighting direction (golden light from the left) as the previous image.
```
```
Make the background a perfectly flat solid color with no shadows, no texture and no gradient.
```
```
Make the left and right edges continue seamlessly into each other, as if the image wraps around a cylinder.
```
