#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""星图工坊闭环验收入口（旧名 drill_sample_galaxy.py 保留为转调 shim · 2026-12-27）

2026-12-27 起「示例星系（测试）」按钮、`store.generateSampleGalaxy` 与 sample 语义已删除，
本脚本原来的八步断言已整体升级为 CDP 用例 `scripts/tests/cases/test_190_galaxy_workshop_loop.py`
（空世界 → 工坊内存预览零污染 → 用这张一条 undo → 重生成保留手改 / 锁定 / 手建 →
保存重开回显 genParams → 点进单系 3D），并纳入 `run_tests.py` 全量。

因此这里不再保留第二份实现，只做一件事：用同一个用例名转调 run_tests.py，
让旧入口 `npm run test:sample-galaxy` 仍能跑出结果（不静默通过）。

用法：python scripts/tests/drill_sample_galaxy.py
     （等价于 python scripts/tests/run_tests.py test_190_galaxy_workshop_loop）
"""
import os
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
CASE_NAME = 'test_190_galaxy_workshop_loop'


def main():
    return subprocess.call([sys.executable, os.path.join(HERE, 'run_tests.py'), CASE_NAME])


if __name__ == '__main__':
    sys.exit(main())
