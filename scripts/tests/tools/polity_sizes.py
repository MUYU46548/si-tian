#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""polity_sizes.py —— 读一份 `.sitian`，报**势力规模分布**（2026-12-09）。

为什么需要它：验收场景要判“世界档能不能读出大国/小国”，而这件事的量化口径是
势力规模的分布形状（最大/中位/基尼/Top10 占比）。没有这个读数，
“读不出来”就只能靠眼睛说，下一轮谁也没法复核。

用法：
  python scripts/tests/tools/polity_sizes.py --project build/province-gen/scene.sitian
  python scripts/tests/tools/polity_sizes.py --project <f> --json      # 只出机器可读的一份
  python scripts/tests/tools/polity_sizes.py --demo                    # 不读项目，看幂律对照

判据口径（卡“势力规模幂律”的完成判据用它）：最大势力 ≥ 100 省、基尼 ≥ 0.50。
"""
import json
import os
import sys


def arg(name, default):
    a = sys.argv[1:]
    return a[a.index('--' + name) + 1] if ('--' + name) in a and a.index('--' + name) + 1 < len(a) else default


def gini(vals):
    v = sorted(vals)
    n = len(v)
    if n == 0 or sum(v) == 0:
        return None
    cum = 0
    for i, x in enumerate(v, 1):
        cum += i * x
    return (2 * cum) / (n * sum(v)) - (n + 1) / n


def stats(vals):
    vals = sorted(vals, reverse=True)
    n = len(vals)
    tot = sum(vals)
    if not n:
        return None
    return {
        'polities': n,
        'provinces': tot,
        'max': vals[0],
        'median': vals[n // 2],
        'min': vals[-1],
        'mean': round(tot / n, 1),
        'top10Share': round(100.0 * sum(vals[:10]) / tot, 1),
        'top10pctShare': round(100.0 * sum(vals[:max(1, n // 10)]) / tot, 1),
        'gini': round(gini(vals), 3),
        'small12': sum(1 for v in vals if v <= 2),
        'buckets': {
            '1': sum(1 for v in vals if v == 1),
            '2-4': sum(1 for v in vals if 2 <= v <= 4),
            '5-9': sum(1 for v in vals if 5 <= v <= 9),
            '10-19': sum(1 for v in vals if 10 <= v <= 19),
            '20-49': sum(1 for v in vals if 20 <= v <= 49),
            '50-99': sum(1 for v in vals if 50 <= v <= 99),
            '100+': sum(1 for v in vals if v >= 100),
        },
    }


def demo():
    """不读项目：同一批 300 势力 / 2494 省，按不同 α 抽 Pareto 权重，看分布会长什么样。"""
    import random
    print('幂律对照（示例，不是目标值）：')
    for alpha in (2.4, 2.0, 1.8, 1.6):
        random.seed(7)
        w = [random.paretovariate(alpha - 1) for _ in range(300)]
        s = sum(w)
        counts = [max(1, int(round(2494 * (x / s)))) for x in sorted(w, reverse=True)]
        st = stats(counts)
        print('  α=%.1f  最大 %4d（%.0f%% 世界）/ 中位 %3d / 1–2 省 %3d 个 / Top10 占 %.0f%% / 基尼 %.2f'
              % (alpha, st['max'], 100.0 * st['max'] / st['provinces'], st['median'],
                 st['small12'], st['top10Share'], st['gini']))


def main():
    n = len(sys.argv[1:])
    if '--demo' in sys.argv[1:] or not n:
        demo()
        return 0
    project = arg('project', os.path.join('build', 'province-gen', 'scene.sitian'))
    if not os.path.isfile(project):
        print('项目不存在：%s' % project)
        return 1
    with open(project, 'r', encoding='utf-8') as f:
        j = json.load(f)
    scenarios = ((j.get('scenarios') or {}).get('scenarios') or {})
    out = {}
    for key, scen in scenarios.items():
        own = (scen or {}).get('ownership') or {}
        if not own:
            continue
        agg = {}
        for _pid, pol in own.items():
            agg[pol] = agg.get(pol, 0) + 1
        out[key] = stats(list(agg.values()))
    if not out:
        print('这份项目里没有 ownership（没有剧本归属），读不到势力规模')
        return 2
    if '--json' in sys.argv[1:]:
        print(json.dumps(out, ensure_ascii=False, indent=1))
        return 0
    for key, st in out.items():
        print('剧本 %r：势力 %d / 省 %d' % (key, st['polities'], st['provinces']))
        print('  最大 %d / 中位 %d / 最小 %d / 平均 %.1f' % (st['max'], st['median'], st['min'], st['mean']))
        print('  Top10 势力占 %.1f%% 的省；Top10%% 势力占 %.1f%%' % (st['top10Share'], st['top10pctShare']))
        print('  基尼 %.3f' % st['gini'])
        print('  分布：' + ' / '.join('%s 省: %d 个' % (k, v) for k, v in st['buckets'].items()))
    return 0


if __name__ == '__main__':
    sys.exit(main())
