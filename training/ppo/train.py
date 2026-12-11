"""봇 두뇌 PPO 강화학습 (RC-109, playtest_fix_plan ⑤b) — 개발 PC 전용 도구, 게임 의존성 아님.

Node 작업자(scripts/rl_env.ts)가 진짜 게임 규칙으로 경기를 돌리고, 여기서는 PyTorch(CPU)로 PPO 업데이트만 한다.
  - 정책 = 게임과 같은 MLP(입력 35 → 32 → 32 → 행동 10, ReLU) — 결과를 그대로 data/bot_brain.json 형식으로 내보낸다
  - 출발점 = 지금 data/bot_brain.json (따뜻한 시작), 가치망은 따로(35 → 64 → 64 → 1)
  - 한 판 = 학습 봇 반(확률로 뽑기) + 규칙 봇 반, 경험은 이진 파일로 받는다
  - 처음 보는 시드(bench 와 같은 700001~)를 자리 바꿔 두 번씩 돌려 지금 두뇌보다 점수가 높을 때만 저장한다

실행(저장소 맨 위에서):
  python training/ppo/train.py --iters 60 --workers 6            # 학습 → 나아지면 data/bot_brain.json 교체
  python training/ppo/train.py --iters 2 --matches 2 --no-save     # 빠른 확인
"""
from __future__ import annotations

import argparse
import json
import math
import os
import queue
import subprocess
import sys
import threading
import time
from pathlib import Path

import torch
from torch import nn

ROOT = Path(__file__).resolve().parents[2]
RUN_DIR = ROOT / "training" / "ppo" / "runs"

# 보상 무게 — rl_env.ts RewardCfg (hurt·death·outside 는 음수)
# 기본(RC-111) = 평가 점수 botScore 를 시간에 나눈 것: 한 판 보상의 합(할인 없이) = 그 봇의 botScore
#   순위 점수 (n−순위)/(n−1) = 내가 빠지기 전에 탈락한 인원/(n−1) → 남이 빠질 때마다 0.4×(0.5+신중함)/(n−1)
#   처치 0.4×(0.5+공격성) · 준 피해 0.004/1 · 받은 피해·죽음·자기장 밖 벌점 없음(순위 점수에 이미 들어 있음)
# RC-109 첫 실험의 손으로 정한 보상: --reward damage=0.01 --reward hurt=-0.005 --reward kill=0.5 --reward death=-0.5 --reward survive=4 --reward outside=-0.02 --reward persona=0
REWARD = {"damage": 0.004, "hurt": 0.0, "kill": 0.4, "death": 0.0, "survive": 0.4, "outside": 0.0, "persona": 1.0}


# ---------------------------------------------------------------- Node 작업자
class Worker:
    def __init__(self) -> None:
        node = "node.exe" if os.name == "nt" else "node"
        self.p = subprocess.Popen(
            [node, "scripts/rl_env.ts"], cwd=ROOT, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
            text=True, encoding="utf-8", bufsize=1,
        )

    def ask(self, msg: dict) -> dict:
        assert self.p.stdin and self.p.stdout
        self.p.stdin.write(json.dumps(msg) + "\n")
        self.p.stdin.flush()
        line = self.p.stdout.readline()
        if not line:
            raise RuntimeError("Node 작업자가 끝나 버림")
        res = json.loads(line)
        if not res.get("ok"):
            raise RuntimeError(res.get("error"))
        return res

    def close(self) -> None:
        try:
            self.ask_nowait({"cmd": "quit"})
        except Exception:
            pass
        try:
            self.p.wait(timeout=10)
        except subprocess.TimeoutExpired:
            self.p.kill()

    def ask_nowait(self, msg: dict) -> None:
        assert self.p.stdin
        self.p.stdin.write(json.dumps(msg) + "\n")
        self.p.stdin.flush()


class Pool:
    def __init__(self, n: int) -> None:
        self.free: queue.Queue[Worker] = queue.Queue()
        self.all = [Worker() for _ in range(n)]
        for w in self.all:
            self.free.put(w)

    def map(self, msgs: list[dict]) -> list[dict]:
        out: list[dict | None] = [None] * len(msgs)
        errors: list[BaseException] = []

        def run(i: int, m: dict) -> None:
            w = self.free.get()
            try:
                out[i] = w.ask(m)
            except BaseException as e:  # noqa: BLE001 — 아래에서 다시 던짐
                errors.append(e)
            finally:
                self.free.put(w)

        ts = [threading.Thread(target=run, args=(i, m)) for i, m in enumerate(msgs)]
        for t in ts:
            t.start()
        for t in ts:
            t.join()
        if errors:
            raise errors[0]
        return out  # type: ignore[return-value]

    def close(self) -> None:
        for w in self.all:
            w.close()


# ---------------------------------------------------------------- 두뇌 ⇄ torch
def load_brain(path: Path) -> dict:
    return json.loads(path.read_text(encoding="utf-8"))


class Actor(nn.Module):
    """게임 bot_brain.ts forward 와 같은 계산: 은닉층 ReLU, 마지막 층은 그대로(행동 점수)"""

    def __init__(self, brain: dict) -> None:
        super().__init__()
        self.layers = nn.ModuleList()
        for L in brain["layers"]:
            lin = nn.Linear(L["inSize"], L["outSize"])
            with torch.no_grad():
                # 게임은 w[o*inSize+i] (행 우선) = torch Linear.weight[o, i]
                lin.weight.copy_(torch.tensor(L["w"], dtype=torch.float32).view(L["outSize"], L["inSize"]))
                lin.bias.copy_(torch.tensor(L["b"], dtype=torch.float32))
            self.layers.append(lin)

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        for i, lin in enumerate(self.layers):
            x = lin(x)
            if i < len(self.layers) - 1:
                x = torch.relu(x)
        return x


def export_brain(actor: Actor, template: dict, note: str) -> dict:
    layers = []
    for lin in actor.layers:
        w = lin.weight.detach().reshape(-1).tolist()
        b = lin.bias.detach().tolist()
        layers.append({
            "inSize": lin.in_features, "outSize": lin.out_features,
            "w": [round(v, 5) for v in w], "b": [round(v, 5) for v in b],
        })
    return {"version": template["version"], "inputs": template["inputs"], "actions": template["actions"], "layers": layers, "note": note}


def write_brain(path: Path, brain: dict) -> None:
    path.write_text(json.dumps(brain, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8", newline="\n")


# ---------------------------------------------------------------- 경험
def load_rollout(path: Path, obs_n: int) -> dict[str, torch.Tensor]:
    raw = path.read_bytes()
    width = obs_n + 5
    t = torch.frombuffer(bytearray(raw), dtype=torch.float32).view(-1, width)
    return {"obs": t[:, :obs_n].clone(), "act": t[:, obs_n].long(), "logp": t[:, obs_n + 1].clone(),
            "rew": t[:, obs_n + 2].clone(), "done": t[:, obs_n + 3].clone(), "bot": t[:, obs_n + 4].long()}


def gae(rew: torch.Tensor, val: torch.Tensor, done: torch.Tensor, bot: torch.Tensor, gamma: float, lam: float) -> torch.Tensor:
    """봇마다 시간 순서(파일 안 순서 그대로)로 GAE. 마지막 줄은 끝(done=1)"""
    adv = torch.zeros_like(rew)
    for b in bot.unique().tolist():
        idx = (bot == b).nonzero().squeeze(1)
        r, v, d = rew[idx].tolist(), val[idx].tolist(), done[idx].tolist()
        a = [0.0] * len(r)
        last = 0.0
        for k in range(len(r) - 1, -1, -1):
            term = d[k] > 0 or k == len(r) - 1
            nv = 0.0 if term else v[k + 1]
            delta = r[k] + gamma * nv - v[k]
            last = delta + (0.0 if term else gamma * lam * last)
            a[k] = last
        adv[idx] = torch.tensor(a, dtype=torch.float32)
    return adv


# ---------------------------------------------------------------- 평가
def evaluate(pool: Pool, brain_path: Path, seeds: list[int]) -> dict[str, float]:
    pool.map([{"cmd": "forget"} for _ in pool.all])
    # 시드마다 자리를 맞바꿔 두 번 — 착지 운 지우기 (자리 하나만 보면 같은 두뇌도 ±0.1 흔들림)
    res = pool.map([{"cmd": "eval", "brain": str(brain_path), "seed": s, "flip": f} for s in seeds for f in (False, True)])
    nb = sum(r["nb"] for r in res)
    nr = sum(r["nr"] for r in res)
    return {
        "brain": sum(r["brainScore"] for r in res) / nb, "rule": sum(r["ruleScore"] for r in res) / nr,
        "place": sum(r["brainPlace"] for r in res) / nb, "rulePlace": sum(r["rulePlace"] for r in res) / nr,
        "kills": sum(r["brainKills"] for r in res) / nb,
    }


def fmt_eval(e: dict[str, float]) -> str:
    return f"점수 {e['brain']:.3f} vs 규칙 {e['rule']:.3f} · 순위 {e['place']:.1f} vs {e['rulePlace']:.1f} · 처치 {e['kills']:.2f}"


# ---------------------------------------------------------------- 학습
def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--iters", type=int, default=60)
    ap.add_argument("--matches", type=int, default=12, help="반복마다 판 수")
    ap.add_argument("--workers", type=int, default=6)
    ap.add_argument("--eval-every", type=int, default=10)
    ap.add_argument("--eval-seeds", type=int, default=24)
    ap.add_argument("--warmup", type=int, default=2, help="처음 몇 반복은 가치망만 학습(정책 그대로)")
    ap.add_argument("--lr", type=float, default=3e-4)
    ap.add_argument("--vlr", type=float, default=1e-3)
    ap.add_argument("--epochs", type=int, default=4)
    ap.add_argument("--batch", type=int, default=4096)
    ap.add_argument("--clip", type=float, default=0.2)
    ap.add_argument("--ent", type=float, default=0.0, help="엔트로피 보너스 — 0.2초마다 다시 고르므로 무작위가 커지면 싸우다 도망가다를 반복해 학습이 흐려짐")
    ap.add_argument("--kl", type=float, default=0.02, help="이만큼 넘게 바뀌면 그 반복 업데이트 멈춤")
    ap.add_argument("--anchor", type=float, default=0.0,
                    help="출발 두뇌에 붙잡아 두는 세기: 손실 += anchor × KL(출발 두뇌 ‖ 지금 두뇌) — 순위가 좋은 기존 판단에서 멀리 흐르지 않게(RC-112)")
    ap.add_argument("--gamma", type=float, default=0.995)
    ap.add_argument("--lam", type=float, default=0.95)
    ap.add_argument("--seed", type=int, default=1)
    ap.add_argument("--start", default="data/bot_brain.json")
    ap.add_argument("--out", default="data/bot_brain.json")
    ap.add_argument("--no-save", action="store_true")
    ap.add_argument("--max-place-drop", type=float, default=0.5,
                    help="평균 순위가 출발점보다 이만큼 넘게 나빠진 후보는 점수가 높아도 고르지 않음 — 처치만 노리고 일찍 죽는 두뇌 방지(RC-073 1차·RC-111 run4)")
    ap.add_argument("--reward", action="append", default=[], help="보상 무게 바꾸기 예: --reward survive=3")
    args = ap.parse_args()
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")  # Windows 콘솔 기본(cp949)은 일부 기호를 못 씀

    for kv in args.reward:
        k, v = kv.split("=")
        if k not in REWARD:
            raise SystemExit(f"모르는 보상 {k} (있는 것: {', '.join(REWARD)})")
        REWARD[k] = float(v)
    print(f"[보상] {REWARD} · γ {args.gamma} · 앵커 {args.anchor} · 순위 조건 {args.max_place_drop}", flush=True)
    torch.manual_seed(args.seed)
    torch.set_num_threads(max(1, (os.cpu_count() or 4) - args.workers))
    RUN_DIR.mkdir(parents=True, exist_ok=True)
    template = load_brain(ROOT / args.start)
    obs_n = len(template["inputs"])
    actor = Actor(template)
    anchor_net = Actor(template)  # 출발 두뇌 그대로(학습 안 함) — --anchor 용
    for prm in anchor_net.parameters():
        prm.requires_grad_(False)
    critic = nn.Sequential(nn.Linear(obs_n, 64), nn.Tanh(), nn.Linear(64, 64), nn.Tanh(), nn.Linear(64, 1))
    opt_a = torch.optim.Adam(actor.parameters(), lr=args.lr)
    opt_c = torch.optim.Adam(critic.parameters(), lr=args.vlr)

    pool = Pool(args.workers)
    eval_seeds = [700001 + k for k in range(args.eval_seeds)]
    t0 = time.time()
    try:
        start_path = RUN_DIR / "start.json"
        write_brain(start_path, template)
        base = evaluate(pool, start_path, eval_seeds)
        print(f"[출발점] {fmt_eval(base)}  ({time.time() - t0:.0f}s)", flush=True)
        best = {"score": base["brain"], "iter": 0, "eval": base, "brain": template}

        for it in range(1, args.iters + 1):
            ti = time.time()
            cur = RUN_DIR / f"iter_{it}.json"
            write_brain(cur, export_brain(actor, template, f"PPO 반복 {it}"))
            # 학습 시드 = 1,000,000 + seed×100,000 + … — 평가 시드(700001~·확인용 800001~)와 겹치지 않게
            seeds = [1_000_000 + args.seed * 100_000 + it * args.matches + k for k in range(args.matches)]
            outs = [RUN_DIR / f"roll_{k}.bin" for k in range(args.matches)]
            stats = pool.map([{"cmd": "rollout", "brain": str(cur), "seed": s, "out": str(o), "reward": REWARD} for s, o in zip(seeds, outs)])

            parts = []
            for k, o in enumerate(outs):
                d = load_rollout(o, obs_n)
                d["bot"] = d["bot"] + k * 1000  # 판마다 봇 번호를 다르게
                parts.append(d)
            data = {key: torch.cat([p[key] for p in parts]) for key in parts[0]}
            with torch.no_grad():
                val = critic(data["obs"]).squeeze(1)
            adv = gae(data["rew"], val, data["done"], data["bot"], args.gamma, args.lam)
            ret = adv + val
            n = len(adv)
            adv_n = (adv - adv.mean()) / (adv.std() + 1e-8)

            train_actor = it > args.warmup
            kls, clips, ents, vls = [], [], [], []
            stop = False
            for _ in range(args.epochs):
                perm = torch.randperm(n)
                for s in range(0, n, args.batch):
                    mb = perm[s:s + args.batch]
                    o = data["obs"][mb]
                    v = critic(o).squeeze(1)
                    vloss = ((v - ret[mb]) ** 2).mean()
                    opt_c.zero_grad()
                    vloss.backward()
                    nn.utils.clip_grad_norm_(critic.parameters(), 1.0)
                    opt_c.step()
                    vls.append(vloss.item())
                    if not train_actor or stop:
                        continue
                    logits = actor(o)
                    dist = torch.distributions.Categorical(logits=logits)
                    logp = dist.log_prob(data["act"][mb])
                    ratio = torch.exp(logp - data["logp"][mb])
                    a = adv_n[mb]
                    ploss = -torch.min(ratio * a, torch.clamp(ratio, 1 - args.clip, 1 + args.clip) * a).mean()
                    ent = dist.entropy().mean()
                    loss = ploss - args.ent * ent
                    if args.anchor > 0:
                        with torch.no_grad():
                            p0 = torch.softmax(anchor_net(o), dim=1)
                        akl = (p0 * (torch.log(p0 + 1e-8) - torch.log_softmax(logits, dim=1))).sum(1).mean()
                        loss = loss + args.anchor * akl
                    opt_a.zero_grad()
                    loss.backward()
                    nn.utils.clip_grad_norm_(actor.parameters(), 0.5)
                    opt_a.step()
                    with torch.no_grad():
                        kl = float((data["logp"][mb] - logp).mean())
                    kls.append(kl)
                    clips.append(float(((ratio - 1).abs() > args.clip).float().mean()))
                    ents.append(float(ent))
                    if kl > args.kl:
                        stop = True
            mean = lambda xs: sum(xs) / len(xs) if xs else float("nan")  # noqa: E731
            ep_ret = float(data["rew"].sum()) / len(data["bot"].unique())
            place = mean([s["place"] for s in stats])
            kills = mean([s["kills"] for s in stats])
            mode = "정책+가치" if train_actor else "가치만"
            print(f"[{it:3d}] {mode} 경험 {n} · 판당 보상 {ep_ret:.2f} · 순위 {place:.1f} · 처치 {kills:.2f} · "
                  f"KL {mean(kls):.4f} · clip {mean(clips):.2f} · 엔트로피 {mean(ents):.2f} · 가치 손실 {mean(vls):.4f}{' · KL 멈춤' if stop else ''}"
                  f"  ({time.time() - ti:.0f}s)", flush=True)

            if it % args.eval_every == 0 or it == args.iters:
                cand = export_brain(actor, template, f"PPO 반복 {it}")
                cp = RUN_DIR / f"eval_{it}.json"
                write_brain(cp, cand)
                e = evaluate(pool, cp, eval_seeds)
                place_ok = e["place"] <= base["place"] + args.max_place_drop
                better = place_ok and e["brain"] > best["score"]
                print(f"   ↳ 평가 {fmt_eval(e)}{'  ★ 지금까지 최고' if better else ''}{'' if place_ok else '  — 순위가 출발점보다 나빠 제외'}", flush=True)
                if better:
                    best = {"score": e["brain"], "iter": it, "eval": e, "brain": cand}

        mins = (time.time() - t0) / 60
        if best["iter"] == 0:
            print(f"출발점보다 나은 후보 없음 — 저장 안 함 ({mins:.0f}분)")
            return
        e = best["eval"]
        note = (f"PPO 강화학습 {time.strftime('%Y-%m-%d')} · 출발 {args.start} · 반복 {best['iter']}/{args.iters}(판 {args.matches}) · "
                f"처음 보는 {args.eval_seeds}판: 점수 {e['brain']:.3f} vs 규칙 {e['rule']:.3f}, 순위 {e['place']:.1f} vs {e['rulePlace']:.1f} "
                f"(출발점 {base['brain']:.3f})")
        best["brain"]["note"] = note
        write_brain(RUN_DIR / "best.json", best["brain"])
        print(f"최고: 반복 {best['iter']} — {fmt_eval(e)} ({mins:.0f}분)")
        if args.no_save:
            print(f"--no-save: {RUN_DIR / 'best.json'} 에만 저장")
        else:
            write_brain(ROOT / args.out, best["brain"])
            print(f"저장: {args.out}")
    finally:
        pool.close()


if __name__ == "__main__":
    sys.exit(main())
