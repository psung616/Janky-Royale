"""
2.5D 배경 그림 변환 (RC-055). 사용자가 이미지 AI 로 만든 원본 PNG 4장 → public/images/bg/*.webp
  python3 scripts/make_bg_layers.py <원본 폴더>
원본 폴더에 bg_layer_sky.png · bg_layer_far.png · bg_layer_near.png · bg_horizon_360.png (docs/design/bg_image_prompts.md 의 이름).
개발 도구일 뿐 게임 의존성이 아님 — Pillow·numpy 가 있는 파이썬에서 한 번 돌린다.
"""
import sys
import numpy as np
from PIL import Image, ImageFilter

SRC = sys.argv[1] if len(sys.argv) > 1 else '.'
OUT = 'public/images/bg/'
HORIZON = np.array([0xCF, 0xE4, 0xF2], np.float32)  # src/client/sky.ts HORIZON (안개 색)과 같게


def key_green(src: str, out: str) -> None:
    """초록 배경 빼기: 초록 우세도(g - max(r,b))로 투명도, 가장자리 색은 배경을 빼서 되돌리고 초록 번짐을 누른다"""
    a = np.asarray(Image.open(src).convert('RGB')).astype(np.float32)
    K = a[5:120, :].reshape(-1, 3).mean(0)  # 배경색 = 맨 위 띠 평균
    r, g, b = a[..., 0], a[..., 1], a[..., 2]
    dom = g - np.maximum(r, b)
    kd = K[1] - max(K[0], K[2])
    alpha = np.clip((kd * 0.85 - dom) / (kd * 0.85 - 45), 0, 1)
    F = np.clip((a - (1 - alpha)[..., None] * K) / np.maximum(alpha, 1e-3)[..., None], 0, 255)
    fr, fg, fb = F[..., 0], F[..., 1], F[..., 2]
    fg = np.minimum(fg, np.maximum(fr, fb) + 3.0)  # 그림의 숲은 g - max(r,b) ≤ 2 — 그보다 초록이면 번짐
    fg = np.where(alpha < 0.95, np.minimum(fg, (fr + fb) / 2 + 10), fg)  # 반투명 가장자리가 연두로 뜨지 않게
    A = Image.fromarray((alpha * 255).astype(np.uint8)).filter(ImageFilter.MinFilter(3)).filter(ImageFilter.GaussianBlur(0.7))
    im = Image.fromarray(np.stack([fr, fg, fb], -1).astype(np.uint8)).convert('RGBA')
    im.putalpha(A)
    im.save(out, quality=86, method=6)


def horizon_band(src: str, out: str, y0: int = 396, y1: int = 458, contrast: float = 1.45) -> None:
    """파노라마에서 땅 띠(y0~y1, 원본 2508×627 기준)만 잘라 하늘을 투명하게, 하늘 색을 게임 안개 색으로 옮긴다"""
    a = np.asarray(Image.open(src).convert('RGB')).astype(np.float32)
    sky = a[20:200].reshape(-1, 3).mean(0)
    band = a[y0:y1]
    d = np.sqrt(((band - sky) ** 2).sum(2))
    alpha = np.clip((d - 3) / 12, 0, 1) * np.clip((y1 - np.arange(y0, y1)) / 10.0, 0, 1)[:, None]
    rgb = np.clip(HORIZON + (band - sky) * contrast, 0, 255)
    im = Image.fromarray(np.dstack([rgb, alpha * 255]).astype(np.uint8), 'RGBA')
    im.resize((2048, round(im.height * 2048 / im.width)), Image.LANCZOS).save(out, quality=88, method=6)


Image.open(f'{SRC}/bg_layer_sky.png').convert('RGB').save(OUT + 'title_sky.webp', quality=84, method=6)
key_green(f'{SRC}/bg_layer_far.png', OUT + 'title_far.webp')
key_green(f'{SRC}/bg_layer_near.png', OUT + 'title_near.webp')
horizon_band(f'{SRC}/bg_horizon_360.png', OUT + 'horizon_band.webp')
print('완료:', OUT)
