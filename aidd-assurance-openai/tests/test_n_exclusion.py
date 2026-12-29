"""送らない項目の試験（N40）。中身は common/tests/exclusion.py にあり、ADK版でも同じものを動かす。"""

from common.tests.contract import cases  # noqa: F401
from common.tests.exclusion import *  # noqa: F403

from .test_n_contract import edition  # noqa: F401
